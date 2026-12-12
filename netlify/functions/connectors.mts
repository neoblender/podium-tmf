import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import {
  canAccessStudy,
  ensureTmfTables,
  getCurrentUser,
  hashToken,
  jsonResponse,
} from "./_lib/auth.mts";

const VAULT_STORE_NAME = "podium-tmf-worm-vault";
const ALLOWED_EXTENSIONS = /\.(pdf|docx|doc|txt|csv|json|md|png|jpg|jpeg)$/i;

interface CloudCandidateFile {
  cloudItemId: string;
  fileName: string;
  sourcePath: string;
  mimeType: string;
  byteLength: number;
  modifiedAtUtc: string;
  sha256: string;
  extractedText: string;
  bytesBase64: string;
  wormStored: boolean;
}

function extractReadableTextFromBytes(fileName: string, bytes: Buffer): string {
  const low = fileName.toLowerCase();
  if (low.endsWith(".txt") || low.endsWith(".csv") || low.endsWith(".json") || low.endsWith(".md")) {
    return bytes.toString("utf8").slice(0, 14000);
  }
  const latin = bytes.subarray(0, 260000).toString("latin1");
  const chunks = latin.match(/[A-Za-z0-9.,:;()/#@&'"_\-\s]{6,}/g) || [];
  const cleaned = chunks
    .map((c) => c.trim())
    .filter((c) => /[A-Za-z]{3,}/.test(c) && !/^(obj|endobj|stream|endstream|xref|FlateDecode)$/i.test(c))
    .slice(0, 180)
    .join(" ");
  return cleaned.length > 40
    ? cleaned.slice(0, 14000)
    : `Ingested binary file from watched cloud drive: ${fileName} (${Math.max(1, Math.round(bytes.byteLength / 1024))} KB).`;
}

// Encode a SharePoint / OneDrive sharing or folder web URL into Microsoft Graph u! base64url shareId
function encodeGraphSharingUrl(sharingUrl: string): string {
  const b64 = Buffer.from(sharingUrl.trim(), "utf8")
    .toString("base64")
    .replace(/=+$/g, "")
    .replace(/\//g, "_")
    .replace(/\+/g, "-");
  return `u!${b64}`;
}

async function obtainEntraAppToken(tenantId: string, clientId: string, clientSecret: string): Promise<string> {
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: "https://graph.microsoft.com/.default",
    grant_type: "client_credentials",
  });
  const resp = await fetch(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok || !data.access_token) {
    throw new Error(String(data.error_description || data.error || `Entra ID token exchange failed (${resp.status})`));
  }
  return String(data.access_token);
}

async function listSharePointGraphFiles(cfg: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  let accessToken = String(cfg.accessToken || Netlify.env.get("MICROSOFT_GRAPH_ACCESS_TOKEN") || "").trim();
  const tenantId = String(cfg.tenantId || Netlify.env.get("MICROSOFT_TENANT_ID") || "").trim();
  const clientId = String(cfg.clientId || Netlify.env.get("MICROSOFT_CLIENT_ID") || "").trim();
  const clientSecret = String(cfg.clientSecret || Netlify.env.get("MICROSOFT_CLIENT_SECRET") || "").trim();

  if (!accessToken && tenantId && clientId && clientSecret) {
    accessToken = await obtainEntraAppToken(tenantId, clientId, clientSecret);
  }
  if (!accessToken) {
    throw new Error("Provide a Microsoft Graph Access Token or Entra ID (Tenant ID + Client ID + Client Secret).");
  }

  const folderUrl = String(cfg.folderUrl || "").trim();
  const sitePathInput = String(cfg.folderPath || "").trim();
  const headers = { authorization: `Bearer ${accessToken}`, accept: "application/json" };

  let childrenEndpoint = "";

  // Case 1: SharePoint / OneDrive Sharing Link (/:f:/, /:b:/, 1drv.ms, or direct folder link)
  if (folderUrl && (/\/:[fb]:\//i.test(folderUrl) || folderUrl.includes("1drv.ms") || !sitePathInput)) {
    const shareToken = encodeGraphSharingUrl(folderUrl);
    childrenEndpoint = `https://graph.microsoft.com/v1.0/shares/${shareToken}/driveItem/children?$top=50`;
  } else if (folderUrl) {
    // Case 2: https://contoso.sharepoint.com/sites/ClinicalStudy + folderPath (/TMF_Dropzone)
    const parsed = new URL(folderUrl);
    const siteMatch = parsed.pathname.match(/^(\/(?:sites|teams)\/[^/]+)/i);
    const siteRelPath = siteMatch ? siteMatch[1] : parsed.pathname;
    const siteLookupResp = await fetch(`https://graph.microsoft.com/v1.0/sites/${parsed.hostname}:${siteRelPath}`, { headers });
    const siteInfo = (await siteLookupResp.json()) as Record<string, unknown>;
    if (!siteLookupResp.ok || !siteInfo.id) {
      throw new Error(`SharePoint site lookup failed: ${String((siteInfo.error as Record<string, unknown>)?.message || siteLookupResp.status)}`);
    }
    const cleanSubPath = sitePathInput.replace(/^\/+|\/+$/g, "");
    childrenEndpoint = cleanSubPath
      ? `https://graph.microsoft.com/v1.0/sites/${siteInfo.id}/drive/root:/${encodeURI(cleanSubPath)}:/children?$top=50`
      : `https://graph.microsoft.com/v1.0/sites/${siteInfo.id}/drive/root/children?$top=50`;
  } else {
    throw new Error("Enter a SharePoint Document Library URL or Sharing Link.");
  }

  const listResp = await fetch(childrenEndpoint, { headers });
  const listJson = (await listResp.json()) as Record<string, unknown>;
  if (!listResp.ok) {
    const errMsg = String((listJson.error as Record<string, unknown>)?.message || `Graph folder listing failed (${listResp.status})`);
    throw new Error(errMsg);
  }

  const items = Array.isArray(listJson.value) ? (listJson.value as Array<Record<string, unknown>>) : [];
  return items
    .filter((it) => it.file && ALLOWED_EXTENSIONS.test(String(it.name || "")))
    .map((it) => ({
      id: `${it.id}::${it.eTag || it.lastModifiedDateTime || ""}`,
      name: String(it.name || "document.pdf"),
      mimeType: String((it.file as Record<string, unknown>)?.mimeType || "application/pdf"),
      size: Number(it.size || 0),
      modifiedAtUtc: String(it.lastModifiedDateTime || new Date().toISOString()),
      downloadUrl: String(it["@microsoft.graph.downloadUrl"] || ""),
      itemIdRaw: String(it.id || ""),
      accessToken,
      webUrl: String(it.webUrl || folderUrl),
    }));
}

async function listGoogleDriveFiles(cfg: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const rawFolder = String(cfg.folderUrl || cfg.folderId || "").trim();
  const folderIdMatch = rawFolder.match(/folders\/([A-Za-z0-9_-]{10,})/) || rawFolder.match(/^([A-Za-z0-9_-]{10,})$/);
  if (!folderIdMatch) {
    throw new Error("Provide a valid Google Drive Folder URL or Folder ID.");
  }
  const folderId = folderIdMatch[1];
  const accessToken = String(cfg.accessToken || Netlify.env.get("GOOGLE_DRIVE_ACCESS_TOKEN") || "").trim();
  const apiKey = String(cfg.apiKey || Netlify.env.get("GOOGLE_DRIVE_API_KEY") || "").trim();
  if (!accessToken && !apiKey) {
    throw new Error("Provide a Google Drive OAuth Access Token or Google Drive API Key.");
  }

  const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
  const listUrl = `https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=40&fields=files(id,name,mimeType,size,modifiedTime)` + (apiKey && !accessToken ? `&key=${encodeURIComponent(apiKey)}` : "");
  const headers: Record<string, string> = { accept: "application/json" };
  if (accessToken) headers.authorization = `Bearer ${accessToken}`;

  const resp = await fetch(listUrl, { headers });
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok) {
    throw new Error(String((data.error as Record<string, unknown>)?.message || `Google Drive list failed (${resp.status})`));
  }

  const files = Array.isArray(data.files) ? (data.files as Array<Record<string, unknown>>) : [];
  return files
    .filter((f) => ALLOWED_EXTENSIONS.test(String(f.name || "")))
    .map((f) => ({
      id: `gdrive::${f.id}::${f.modifiedTime || ""}`,
      name: String(f.name || "document.pdf"),
      mimeType: String(f.mimeType || "application/pdf"),
      size: Number(f.size || 0),
      modifiedAtUtc: String(f.modifiedTime || new Date().toISOString()),
      downloadUrl:
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(String(f.id))}?alt=media` +
        (apiKey && !accessToken ? `&key=${encodeURIComponent(apiKey)}` : ""),
      accessToken,
      webUrl: `https://drive.google.com/drive/folders/${folderId}`,
    }));
}

// Verify Bearer API key from mcp_api_keys table for automated SharePoint Power Automate / Box / CLI webhooks
async function verifyIngestApiKey(req: Request): Promise<{ valid: boolean; keyLabel: string }> {
  await ensureTmfTables();
  const db = getDatabase();
  await db.sql`
    CREATE TABLE IF NOT EXISTS mcp_api_keys (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT UNIQUE NOT NULL,
      created_by TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      last_used_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  const authHeader = req.headers.get("authorization") || "";
  const headerKey = req.headers.get("x-podium-ingest-key") || "";
  const rawToken = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : headerKey.trim();

  if (!rawToken) return { valid: false, keyLabel: "" };
  const hashed = hashToken(rawToken);
  const rows = (await db.sql`
    SELECT id, label FROM mcp_api_keys WHERE key_hash = ${hashed} AND active = TRUE LIMIT 1
  `) as Array<Record<string, unknown>>;

  if (rows.length === 0) return { valid: false, keyLabel: "" };
  await db.sql`UPDATE mcp_api_keys SET last_used_at = NOW() WHERE id = ${String(rows[0].id)}`;
  return { valid: true, keyLabel: String(rows[0].label || "Cloud Hot-Folder Key") };
}

function classifyServerSideWebhookDoc(
  study: Record<string, unknown>,
  fileName: string,
  contentText: string,
  sha256: string,
  sourcePath: string
) {
  const combined = `${fileName} ${sourcePath} ${contentText}`;
  const studyCode = String(study.code || "STUDY");
  const sponsor = String(study.sponsor || "Sponsor");
  const sites = Array.isArray(study.sites) ? (study.sites as Array<Record<string, unknown>>) : [];
  const toc = Array.isArray(study.tocArtifacts) ? (study.tocArtifacts as Array<Record<string, unknown>>) : [];

  // Infer DIA artifact
  const rules: Array<{ re: RegExp; art: string }> = [
    { re: /\b1572\b|statement of investigator/i, art: "05.02.02" },
    { re: /delegation|doa\b/i, art: "05.02.18" },
    { re: /curriculum vitae|\bcv\b/i, art: "05.02.04" },
    { re: /medical license|license/i, art: "05.02.05" },
    { re: /\bgcp\b|good clinical practice/i, art: "05.02.07" },
    { re: /irb|iec|ethics approval/i, art: "04.01.02" },
    { re: /informed consent|\bicf\b/i, art: "04.02.01" },
    { re: /clinical trial agreement|\bcta\b/i, art: "05.02.10" },
    { re: /confidentiality|\bcda\b|\bnda\b/i, art: "05.01.03" },
    { re: /monitoring plan|\bcmp\b/i, art: "05.04.02" },
    { re: /\bsiv\b|initiation monitoring/i, art: "05.04.03" },
    { re: /protocol/i, art: "02.01.02" },
  ];

  let matchedArtNum = "01.01.01";
  for (const r of rules) {
    if (r.re.test(combined)) {
      matchedArtNum = r.art;
      break;
    }
  }
  const artObj =
    toc.find((a) => String(a.artifactNumber) === matchedArtNum) ||
    toc[0] || {
      artifactNumber: matchedArtNum,
      zoneId: matchedArtNum.slice(0, 2),
      zoneName: "Trial Management",
      sectionId: matchedArtNum.slice(0, 5),
      sectionName: "Trial Oversight",
      artifactName: "Regulatory TMF Document",
      shortCode: "DOC",
      level: "Trial",
    };

  let matchedSite: Record<string, unknown> | null = null;
  for (const s of sites) {
    const sn = String(s.siteNumber || "");
    if (sn && new RegExp(`site[_\\s-]*${sn}\\b`, "i").test(combined)) {
      matchedSite = s;
      break;
    }
  }

  const failedChecks: Array<Record<string, string>> = [];
  if (/\bdraft\b|watermark:\s*draft/i.test(contentText)) {
    failedChecks.push({
      checkId: "ALCOA-ENDURING-DRAFT",
      title: "Final Executed Status (No DRAFT Watermark)",
      pillar: "Enduring",
      severity: "blocker",
      detail: "Detected DRAFT watermark or draft status inside auto-ingested cloud file.",
    });
  }
  if (/\[unsigned\]|signature\s*:\s*pending|missing\s+signature/i.test(contentText)) {
    failedChecks.push({
      checkId: "ALCOA-ATTR-SIG",
      title: "Required Execution Signature Present",
      pillar: "Attributable",
      severity: "blocker",
      detail: "Document lacks required execution signature.",
    });
  }
  const wrongProtMatch = contentText.match(/protocol(?:\s+number|\s+code)?\s*[:#-]?\s*([A-Z]{2,6}-\d{2,4})/i);
  if (wrongProtMatch && wrongProtMatch[1].toUpperCase() !== studyCode.toUpperCase()) {
    failedChecks.push({
      checkId: "CUSTOM-STUDY-CODE",
      title: `Study Protocol Code Match (${studyCode})`,
      pillar: "Accurate",
      severity: "blocker",
      detail: `Document references protocol "${wrongProtMatch[1]}" instead of "${studyCode}".`,
    });
  }

  const docDate = new Date().toISOString().slice(0, 10);
  const shortCode = String(artObj.shortCode || "DOC");
  const siteNum = matchedSite ? String(matchedSite.siteNumber || "") : "";
  const country = matchedSite ? String(matchedSite.country || "") : "";
  const canonicalFileName = [
    studyCode,
    country || null,
    siteNum ? `Site${siteNum}` : null,
    shortCode,
    "v1.0",
    docDate,
  ]
    .filter(Boolean)
    .join("_") + ".pdf";

  const blindingAccess = /\bunblinded\b|randomization\s+seed|kit\s+dispensing/i.test(combined) ? "unblinded" : "blinded";

  return {
    routedTo: failedChecks.length > 0 ? "holding_pen" : "staging_queue",
    failedChecks,
    proposed: {
      artifactNumber: String(artObj.artifactNumber),
      artifactName: String(artObj.artifactName),
      zoneId: String(artObj.zoneId),
      zoneName: String(artObj.zoneName),
      sectionId: String(artObj.sectionId || String(artObj.artifactNumber).slice(0, 5)),
      sectionName: String(artObj.sectionName || String(artObj.zoneName)),
      shortCode,
      level: siteNum ? "Site" : String(artObj.level || "Trial"),
      country,
      siteNumber: siteNum,
      piName: matchedSite ? String(matchedSite.piName || "") : "",
      personName: matchedSite ? String(matchedSite.piName || "") : "",
      personRole: matchedSite ? "Principal Investigator" : "",
      version: "1.0",
      documentDate: docDate,
      expirationDate: "",
      canonicalFileName,
      description: `${artObj.artifactName} — Auto-ingested via Cloud Drive Hot-Folder (${fileName}) for ${sponsor}.`,
      blindingAccess,
    },
    sha256,
  };
}

export default async (req: Request, _context: Context) => {
  await ensureTmfTables();
  const url = new URL(req.url);

  try {
    // ========================================================================
    // 1. POST /api/connectors/cloud-poll
    //    Authenticated poll of SharePoint Online / OneDrive (Graph) or Google Drive
    // ========================================================================
    if (url.pathname === "/api/connectors/cloud-poll" && req.method === "POST") {
      const user = await getCurrentUser(req);
      if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
      if (user.role === "read_only") return jsonResponse({ error: "Read-only / Inspector accounts cannot poll intake folders." }, 403);

      const body = (await req.json()) as Record<string, unknown>;
      const provider = String(body.provider || "sharepoint_graph");
      const studyCode = String(body.studyCode || "STUDY").trim().toUpperCase();
      const knownIds = new Set(Array.isArray(body.knownItemIds) ? (body.knownItemIds as string[]) : []);
      const testOnly = Boolean(body.testOnly);

      if (!canAccessStudy(user, "", studyCode)) {
        return jsonResponse({ error: "Forbidden — study not assigned." }, 403);
      }

      let remoteItems: Array<Record<string, unknown>> = [];
      if (provider === "sharepoint_graph") {
        remoteItems = await listSharePointGraphFiles(body);
      } else if (provider === "google_drive") {
        remoteItems = await listGoogleDriveFiles(body);
      } else {
        return jsonResponse({ error: `Unsupported cloud provider: ${provider}` }, 400);
      }

      if (testOnly) {
        return jsonResponse({
          ok: true,
          provider,
          totalDetectedInFolder: remoteItems.length,
          newUnprocessedCount: remoteItems.filter((i) => !knownIds.has(String(i.id))).length,
          sampleNames: remoteItems.slice(0, 5).map((i) => i.name),
        });
      }

      const unseen = remoteItems.filter((it) => !knownIds.has(String(it.id))).slice(0, 5);
      const store = getStore(VAULT_STORE_NAME);
      const downloaded: CloudCandidateFile[] = [];

      for (const item of unseen) {
        const dlUrl = String(item.downloadUrl || "");
        if (!dlUrl) continue;
        const dlHeaders: Record<string, string> = {};
        // Google Drive media URLs require Bearer header; SharePoint @microsoft.graph.downloadUrl is pre-signed
        if (provider === "google_drive" && item.accessToken) {
          dlHeaders.authorization = `Bearer ${String(item.accessToken)}`;
        }
        const fileResp = await fetch(dlUrl, { headers: dlHeaders });
        if (!fileResp.ok) continue;
        const arrBuf = await fileResp.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        if (buf.byteLength === 0 || buf.byteLength > 20 * 1024 * 1024) continue;

        const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
        const wormKey = `${studyCode}/${sha256}`;
        let wormStored = false;
        try {
          await store.set(wormKey, arrBuf, {
            onlyIfNew: true,
            metadata: {
              studyCode,
              fileName: String(item.name),
              mimeType: String(item.mimeType || "application/pdf"),
              source: provider,
              sha256,
              storedBy: user.email,
              storedAtUtc: new Date().toISOString(),
            },
          });
          wormStored = true;
        } catch (_e) { /* non-fatal */ }

        downloaded.push({
          cloudItemId: String(item.id),
          fileName: String(item.name),
          sourcePath: String(item.webUrl || ""),
          mimeType: String(item.mimeType || "application/pdf"),
          byteLength: buf.byteLength,
          modifiedAtUtc: String(item.modifiedAtUtc),
          sha256,
          extractedText: extractReadableTextFromBytes(String(item.name), buf),
          bytesBase64: buf.byteLength <= 4 * 1024 * 1024 ? buf.toString("base64") : "",
          wormStored,
        });
      }

      return jsonResponse({
        ok: true,
        provider,
        totalInFolder: remoteItems.length,
        ingestedBatch: downloaded,
      });
    }

    // ========================================================================
    // 2. POST /api/connectors/webhook-ingest
    //    Zero-delay event push endpoint for Microsoft Power Automate (SharePoint
    //    "When a file is created"), Box Webhooks, Zapier, or Network Drive Agent!
    // ========================================================================
    if (url.pathname === "/api/connectors/webhook-ingest" && req.method === "POST") {
      const sessionUser = await getCurrentUser(req);
      const apiKeyAuth = sessionUser ? { valid: true, keyLabel: sessionUser.email } : await verifyIngestApiKey(req);
      if (!apiKeyAuth.valid) {
        return jsonResponse({
          error: "Unauthorized — pass Authorization: Bearer <ptmf_live_api_key> (minted in Partner Export & /mcp).",
        }, 401);
      }

      const db = getDatabase();
      const ct = (req.headers.get("content-type") || "").toLowerCase();
      let studyCode = (url.searchParams.get("study") || req.headers.get("x-podium-study-code") || "").trim().toUpperCase();
      let fileName = (url.searchParams.get("fileName") || req.headers.get("x-podium-filename") || "SharePoint_Drop.pdf").trim();
      let sourcePath = (req.headers.get("x-podium-source-path") || "SharePoint / Cloud Webhook").trim();
      let uploadedBy = apiKeyAuth.keyLabel;
      let rawBytes: Buffer;

      if (ct.includes("application/json")) {
        const payload = (await req.json()) as Record<string, unknown>;
        studyCode = String(payload.studyCode || studyCode || "ONC-301").trim().toUpperCase();
        fileName = String(payload.fileName || payload.name || fileName).trim();
        sourcePath = String(payload.sourcePath || payload.folderPath || sourcePath).trim();
        uploadedBy = String(payload.uploadedBy || uploadedBy).trim();
        if (payload.fileContentBase64) {
          rawBytes = Buffer.from(String(payload.fileContentBase64), "base64");
        } else {
          rawBytes = Buffer.from(String(payload.extractedText || payload.content || `Cloud webhook file: ${fileName}`), "utf8");
        }
      } else {
        const arr = await req.arrayBuffer();
        rawBytes = Buffer.from(arr);
      }

      if (!studyCode) return jsonResponse({ error: "Missing studyCode (?study=ONC-301 or JSON studyCode)." }, 400);
      if (rawBytes.byteLength === 0) return jsonResponse({ error: "Empty file payload." }, 400);

      const rows = (await db.sql`
        SELECT id, code, data FROM tmf_studies WHERE UPPER(code) = ${studyCode} LIMIT 1
      `) as Array<Record<string, unknown>>;
      if (rows.length === 0) {
        return jsonResponse({ error: `Study '${studyCode}' not found in Podium TMF database.` }, 404);
      }

      const studyId = String(rows[0].id);
      const studyData = (typeof rows[0].data === "string"
        ? JSON.parse(String(rows[0].data))
        : rows[0].data) as Record<string, unknown>;

      const sha256 = crypto.createHash("sha256").update(rawBytes).digest("hex");

      // Deduplicate against already filed, staged, or held documents
      const allExisting = [
        ...(Array.isArray(studyData.filedDocuments) ? (studyData.filedDocuments as Array<Record<string, unknown>>) : []),
        ...(Array.isArray(studyData.stagingQueue) ? (studyData.stagingQueue as Array<Record<string, unknown>>) : []),
        ...(Array.isArray(studyData.holdingPen) ? (studyData.holdingPen as Array<Record<string, unknown>>) : []),
      ];
      if (allExisting.some((d) => String(d.sha256) === sha256)) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          sha256,
          message: "Identical SHA-256 binary already exists in Podium TMF — skipped duplicate ingestion.",
        });
      }

      // Store immutable binary in Netlify Blobs WORM Vault
      const store = getStore(VAULT_STORE_NAME);
      await store.set(`${studyCode}/${sha256}`, rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength) as ArrayBuffer, {
        onlyIfNew: true,
        metadata: {
          studyCode,
          fileName,
          sourcePath,
          sha256,
          storedBy: uploadedBy,
          storedAtUtc: new Date().toISOString(),
        },
      });

      const extractedText = extractReadableTextFromBytes(fileName, rawBytes);
      const result = classifyServerSideWebhookDoc(studyData, fileName, extractedText, sha256, sourcePath);
      const nowUtc = new Date().toISOString();
      const fileSizeKb = Math.max(12, Math.round(rawBytes.byteLength / 1024));

      if (!Array.isArray(studyData.auditTrail)) studyData.auditTrail = [];
      if (!Array.isArray(studyData.holdingPen)) studyData.holdingPen = [];
      if (!Array.isArray(studyData.stagingQueue)) studyData.stagingQueue = [];

      if (result.routedTo === "holding_pen") {
        (studyData.holdingPen as unknown[]).unshift({
          id: "hld-" + Date.now().toString(36),
          ingestedAtUtc: nowUtc,
          ingestedBy: `Cloud Hot-Folder (${uploadedBy})`,
          originalFileName: fileName,
          sourceFolder: sourcePath,
          fileSizeKb,
          sha256,
          binaryStored: true,
          mimeType: "application/pdf",
          remediationStatus: "Awaiting Site Fix",
          assignedOwner: result.proposed.piName || "TMF Quality Queue",
          queryNote: "",
          extractedText,
          failedChecks: result.failedChecks,
          proposed: result.proposed,
        });
      } else {
        (studyData.stagingQueue as unknown[]).unshift({
          id: "stg-" + Date.now().toString(36),
          ingestedAtUtc: nowUtc,
          ingestedBy: `Cloud Hot-Folder (${uploadedBy})`,
          originalFileName: fileName,
          sourceFolder: sourcePath,
          fileSizeKb,
          sha256,
          binaryStored: true,
          mimeType: "application/pdf",
          aiConfidence: 96,
          aiRationale: `Auto-ingested from watched cloud path (${sourcePath}) & passed ALCOA+ quality gate.`,
          extractedText,
          qcResults: [],
          proposed: result.proposed,
        });
      }

      (studyData.auditTrail as unknown[]).unshift({
        id: "aud-" + Date.now().toString(36),
        timestampUtc: nowUtc,
        actorName: `Cloud Drive Watcher (${uploadedBy})`,
        actorEmail: "cloud-hotfolder@cadenceclinical.com",
        actorRole: "Automated Hot-Folder Connector",
        action: "HOT_FOLDER_AUTO_INGESTED",
        targetName: fileName,
        artifactNumber: result.proposed.artifactNumber,
        summary: `Auto-ingested from "${sourcePath}" → ${result.routedTo === "holding_pen" ? "Remediation Holding Pen" : "Ready to Be Processed"} (${result.proposed.canonicalFileName}).`,
        sha256,
        changes: [],
      });

      await db.sql`
        UPDATE tmf_studies SET data = ${JSON.stringify(studyData)}::jsonb, updated_by = ${uploadedBy}, updated_at = NOW()
        WHERE id = ${studyId}
      `;

      return jsonResponse({
        ok: true,
        studyCode,
        fileName,
        sha256,
        routedTo: result.routedTo,
        artifactNumber: result.proposed.artifactNumber,
        canonicalFileName: result.proposed.canonicalFileName,
      }, 201);
    }

    return jsonResponse({ error: "Method or connector route not allowed" }, 405);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Cloud connector error" }, 500);
  }
};

export const config: Config = {
  path: ["/api/connectors/cloud-poll", "/api/connectors/webhook-ingest"],
};
