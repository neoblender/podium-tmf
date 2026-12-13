import { getDatabase } from "@netlify/database";
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const WORM_VAULT_STORE = "podium-tmf-worm-vault";

export interface VeevaVaultConfig {
  enabled: boolean;
  operatingMode?: "veeva_mirrored" | "standalone_vault";
  connectionMode: "sandbox" | "live";
  vaultDns: string;       // e.g., "apexbio-clinical.veevavault.com"
  apiVersion: string;     // e.g., "v25.1"
  authType: "session" | "user_pass";
  username?: string;
  targetLifecycleState: string; // e.g., "Approved" | "Ready for Publishing"
  autoPushOnPart11Sign: boolean;
}

export interface VeevaDocumentPayload {
  type__v: string;
  subtype__v: string;
  classification__v: string;
  lifecycle__v: string;
  status__v: string;
  name__v: string;
  title__v: string;
  study__v: string;
  study_country__v: string;
  site__v: string;
  artifact_number__c: string;
  major_version_number__v: number;
  minor_version_number__v: number;
  document_date__c: string;
  expiration_date__c: string;
  investigator_or_staff__c: string;
  external_id__v: string;
  part11_qc_attestation__c: string;
}

export interface VeevaSyncReceipt {
  synced: boolean;
  mode: "sandbox" | "live";
  vaultDns: string;
  apiVersion: string;
  vaultDocId: number;
  vaultDocumentNumber: string;
  lifecycleState: string;
  externalId: string;
  mcpTransactionId: string;
  mcpToolInvoked: string;
  versionAction: "created_document" | "created_new_version";
  binaryStreamedFromWorm: boolean;
  syncedAtUtc: string;
  syncedVia: "ui" | "auto_part11" | "mcp";
  mappedFields: VeevaDocumentPayload;
}

let _mcpSchemaReady = false;

export async function ensureMcpAndVeevaTables(): Promise<void> {
  if (_mcpSchemaReady) return;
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
  _mcpSchemaReady = true;
}

export function hashMcpKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey).digest("hex");
}

export async function verifyMcpBearer(req: Request): Promise<{ ok: boolean; actor: string }> {
  const authHeader = req.headers.get("authorization") || "";
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m) return { ok: false, actor: "" };
  const token = m[1].trim();
  if (!token) return { ok: false, actor: "" };

  // 1. Check optional static Netlify env var MCP_BEARER_TOKEN in constant time
  const envExpected = (Netlify.env.get("MCP_BEARER_TOKEN") || "").trim();
  if (envExpected) {
    const a = Buffer.from(token);
    const b = Buffer.from(envExpected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return { ok: true, actor: "MCP Client (Env Bearer Token)" };
    }
  }

  // 2. Check hashed user-minted MCP API keys in Postgres
  await ensureMcpAndVeevaTables();
  const db = getDatabase();
  const tokenHash = hashMcpKey(token);
  const rows = await db.sql`
    SELECT id, label, created_by FROM mcp_api_keys
    WHERE key_hash = ${tokenHash} AND active = TRUE
    LIMIT 1
  `;
  if (rows && rows.length > 0) {
    const r = rows[0] as Record<string, unknown>;
    await db.sql`UPDATE mcp_api_keys SET last_used_at = NOW() WHERE id = ${String(r.id)}`;
    return { ok: true, actor: `MCP Key "${String(r.label)}" (${String(r.created_by)})` };
  }

  return { ok: false, actor: "" };
}

export function normalizeVaultDns(raw: string): string {
  return String(raw || "apexbio-clinical.veevavault.com")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "");
}

export function mapRecordToVeevaPayload(
  doc: Record<string, unknown>,
  studyCode: string,
  targetLifecycleState = "Approved",
  studyToc?: Array<Record<string, unknown>>
): VeevaDocumentPayload {
  const rawVer = String(doc.version || "1.0").replace(/^v/i, "");
  const [maj, min] = rawVer.split(".");
  const sha = String(doc.sha256 || "").slice(0, 16) || "unhashed";
  const sig = (doc.part11Signature || {}) as Record<string, unknown>;
  const attestation = `ALCOA+ Verified & 21 CFR 11.200 Signed in Podium TMF by ${String(sig.printedName || doc.filedBy || "Approver")} (${String(sig.signedAtUtc || doc.filedAtUtc || "")}) | SHA-256: ${String(doc.sha256 || "")}`;

  const matchedToc = Array.isArray(studyToc)
    ? studyToc.find((a) => String(a.artifactNumber) === String(doc.artifactNumber))
    : undefined;

  const typeV = String(doc.veevaType || matchedToc?.veevaType || doc.zoneName || "Site Management");
  const subtypeV = String(doc.veevaSubtype || matchedToc?.veevaSubtype || doc.sectionName || "General");
  const classificationV = String(doc.veevaClassification || matchedToc?.veevaClassification || doc.artifactName || "Regulatory Document");
  const lifecycleV = String(doc.veevaLifecycle || matchedToc?.veevaLifecycle || "TMF Document Lifecycle");
  const finalState = String(doc.veevaTargetState || targetLifecycleState || "Approved");

  return {
    type__v: typeV,
    subtype__v: subtypeV,
    classification__v: classificationV,
    lifecycle__v: lifecycleV,
    status__v: finalState,
    name__v: String(doc.canonicalFileName || doc.originalFileName || "TMF_Record.pdf"),
    title__v: String(doc.description || classificationV || ""),
    study__v: studyCode,
    study_country__v: String(doc.country || ""),
    site__v: String(doc.siteNumber || ""),
    artifact_number__c: String(doc.artifactNumber || ""),
    major_version_number__v: parseInt(maj || "1", 10) || 1,
    minor_version_number__v: parseInt(min || "0", 10) || 0,
    document_date__c: String(doc.documentDate || ""),
    expiration_date__c: String(doc.expirationDate || ""),
    investigator_or_staff__c: String(doc.personName || doc.piName || ""),
    external_id__v: `PTMF-${studyCode}-${sha}`,
    part11_qc_attestation__c: attestation,
  };
}

async function obtainLiveVeevaSession(cfg: VeevaVaultConfig, overrideSecret?: string): Promise<string> {
  const envSession = (Netlify.env.get("VEEVA_VAULT_SESSION_ID") || "").trim();
  if (cfg.authType === "session" && (overrideSecret || envSession)) {
    return (overrideSecret || envSession).trim();
  }
  const dns = normalizeVaultDns(cfg.vaultDns || Netlify.env.get("VEEVA_VAULT_DNS") || "");
  const ver = cfg.apiVersion || "v25.1";
  const username = (cfg.username || Netlify.env.get("VEEVA_VAULT_USERNAME") || "").trim();
  const password = (overrideSecret || Netlify.env.get("VEEVA_VAULT_PASSWORD") || "").trim();
  if (!dns || !username || !password) {
    throw new Error("Live Veeva Vault mode requires Vault DNS + VEEVA_VAULT_USERNAME / VEEVA_VAULT_PASSWORD (or VEEVA_VAULT_SESSION_ID) configured in Netlify env vars.");
  }

  const form = new URLSearchParams();
  form.set("username", username);
  form.set("password", password);
  const resp = await fetch(`https://${dns}/api/${ver}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: form.toString(),
  });
  const data = (await resp.json()) as Record<string, unknown>;
  if (!resp.ok || data.responseStatus !== "SUCCESS" || !data.sessionId) {
    const errMsg = Array.isArray(data.errors) && data.errors[0]
      ? String((data.errors[0] as Record<string, unknown>).message || "Veeva auth failed")
      : `Veeva Vault authentication failed (${resp.status})`;
    throw new Error(errMsg);
  }
  return String(data.sessionId);
}

export async function fileApprovedDocToVeeva(opts: {
  doc: Record<string, unknown>;
  studyCode: string;
  studyToc?: Array<Record<string, unknown>>;
  supersedesVaultDocId?: number;
  cfg: VeevaVaultConfig;
  syncedVia: "ui" | "auto_part11" | "mcp";
  overrideSecret?: string;
}): Promise<VeevaSyncReceipt> {
  const { doc, studyCode, studyToc, supersedesVaultDocId, cfg, syncedVia, overrideSecret } = opts;

  // Hard GxP Guardrail: Refuse any document without a 21 CFR Part 11 signature or SHA-256 hash!
  const sig = doc.part11Signature as Record<string, unknown> | undefined;
  const sha = String(doc.sha256 || "");
  if (!sig || !sig.signedAtUtc || sha.length < 16) {
    throw new Error("GxP Guardrail Blocked: Document lacks 21 CFR Part 11 Electronic Signature or SHA-256 digest and cannot be pushed to Veeva Vault eTMF.");
  }

  // Idempotency check: if already synced with same SHA-256 external_id__v, return existing receipt
  const existingSync = doc.veevaVaultSync as VeevaSyncReceipt | undefined;
  const mapped = mapRecordToVeevaPayload(doc, studyCode, cfg.targetLifecycleState || "Approved", studyToc);
  if (existingSync && existingSync.synced && existingSync.externalId === mapped.external_id__v) {
    return existingSync;
  }

  const dns = normalizeVaultDns(cfg.vaultDns);
  const apiVersion = cfg.apiVersion || "v25.1";
  const isVersionUpsert = Boolean(supersedesVaultDocId && supersedesVaultDocId > 0);
  const mcpToolInvoked = isVersionUpsert ? "veeva_create_new_document_version" : "veeva_file_approved_document";
  const mcpTransactionId = `mcp-tx-${Date.now().toString(36)}-${sha.slice(0, 8)}`;

  // Pull real WORM binary file from Netlify Blobs if available!
  let wormBytes: ArrayBuffer | null = null;
  let wormMime = String(doc.mimeType || "application/pdf");
  try {
    const store = getStore(WORM_VAULT_STORE);
    const wormEntry = await store.getWithMetadata(`${studyCode}/${sha}`, { type: "arrayBuffer" });
    if (wormEntry && wormEntry.data && wormEntry.data.byteLength > 0) {
      wormBytes = wormEntry.data;
      if (wormEntry.metadata && (wormEntry.metadata as Record<string, unknown>).mimeType) {
        wormMime = String((wormEntry.metadata as Record<string, unknown>).mimeType);
      }
    }
  } catch (_e) { /* fallback if blob not yet uploaded */ }

  if (cfg.connectionMode === "live") {
    const sessionId = await obtainLiveVeevaSession(cfg, overrideSecret);
    const fd = new FormData();
    if (wormBytes) {
      fd.append("file", new Blob([wormBytes], { type: wormMime }), mapped.name__v);
    } else {
      const contentText = String(doc.extractedText || doc.description || mapped.name__v);
      fd.append("file", new Blob([contentText], { type: "application/pdf" }), mapped.name__v);
    }
    Object.entries(mapped).forEach(([k, v]) => {
      if (v !== "" && v !== null && v !== undefined) fd.append(k, String(v));
    });

    // POST /objects/documents/{id} creates a new version in Veeva Vault; POST /objects/documents creates v1.0
    const endpoint = isVersionUpsert
      ? `https://${dns}/api/${apiVersion}/objects/documents/${supersedesVaultDocId}`
      : `https://${dns}/api/${apiVersion}/objects/documents`;

    const resp = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: sessionId, Accept: "application/json" },
      body: fd,
    });
    const data = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok || data.responseStatus !== "SUCCESS") {
      const msg = Array.isArray(data.errors) && data.errors[0]
        ? String((data.errors[0] as Record<string, unknown>).message || "Veeva document create error")
        : `Veeva Vault POST /objects/documents returned ${resp.status}`;
      throw new Error(msg);
    }
    const vaultDocId = Number(data.id || supersedesVaultDocId || 4900);
    return {
      synced: true,
      mode: "live",
      vaultDns: dns,
      apiVersion,
      vaultDocId,
      vaultDocumentNumber: `VV-ETMF-${String(vaultDocId).padStart(6, "0")}`,
      lifecycleState: mapped.status__v,
      externalId: mapped.external_id__v,
      mcpTransactionId,
      mcpToolInvoked,
      versionAction: isVersionUpsert ? "created_new_version" : "created_document",
      binaryStreamedFromWorm: Boolean(wormBytes),
      syncedAtUtc: new Date().toISOString(),
      syncedVia,
      mappedFields: mapped,
    };
  }

  // Validated Sandbox Simulator Mode (deterministic ID derived from SHA-256 or prior version ID)
  const numericSeed = isVersionUpsert
    ? Number(supersedesVaultDocId)
    : (parseInt(sha.slice(0, 6), 16) % 89000 + 10000);
  return {
    synced: true,
    mode: "sandbox",
    vaultDns: dns,
    apiVersion,
    vaultDocId: numericSeed,
    vaultDocumentNumber: `VV-ETMF-${String(numericSeed).padStart(6, "0")}`,
    lifecycleState: mapped.status__v,
    externalId: mapped.external_id__v,
    mcpTransactionId,
    mcpToolInvoked,
    versionAction: isVersionUpsert ? "created_new_version" : "created_document",
    binaryStreamedFromWorm: Boolean(wormBytes),
    syncedAtUtc: new Date().toISOString(),
    syncedVia,
    mappedFields: mapped,
  };
}

export async function pullMirroredIndexFromVeeva(opts: {
  studyCode: string;
  currentToc: Array<Record<string, unknown>>;
  cfg: VeevaVaultConfig;
  overrideSecret?: string;
}): Promise<{
  ok: boolean;
  mode: "sandbox" | "live";
  vaultDns: string;
  tocName: string;
  artifacts: Array<Record<string, unknown>>;
}> {
  const { studyCode, currentToc, cfg, overrideSecret } = opts;
  const dns = normalizeVaultDns(cfg.vaultDns);

  if (cfg.connectionMode === "live") {
    const vql = `SELECT id, name__v, type__v, subtype__v, classification__v FROM documents WHERE study__v = '${studyCode}' LIMIT 200`;
    const res = await executeVeevaVqlQuery({ vql, study: { code: studyCode }, cfg, overrideSecret });
    if (res.data.length > 0) {
      const byClass = new Map<string, Record<string, unknown>>();
      currentToc.forEach((a) => byClass.set(String(a.artifactName).toLowerCase(), { ...a, isVeevaMirrored: true }));
      res.data.forEach((row, idx) => {
        const cls = String(row.classification__v || row.name__v || "").trim();
        if (!cls) return;
        const key = cls.toLowerCase();
        const existing = byClass.get(key);
        byClass.set(key, {
          ...(existing || {
            artifactNumber: `05.99.${String(idx + 1).padStart(2, "0")}`,
            zoneId: "05",
            sectionId: "05.99",
            shortCode: cls.slice(0, 10).toUpperCase().replace(/[^A-Z0-9]/g, ""),
            level: "Site",
            core: true,
            expires: false,
          }),
          zoneName: String(row.type__v || existing?.zoneName || "Site Management"),
          sectionName: String(row.subtype__v || existing?.sectionName || "General"),
          artifactName: cls,
          veevaType: String(row.type__v || existing?.zoneName || "Site Management"),
          veevaSubtype: String(row.subtype__v || existing?.sectionName || "General"),
          veevaClassification: cls,
          veevaLifecycle: "TMF Document Lifecycle",
          isVeevaMirrored: true,
        });
      });
      return {
        ok: true,
        mode: "live",
        vaultDns: dns,
        tocName: `Mirrored Veeva Vault Index (${dns} · ${studyCode})`,
        artifacts: Array.from(byClass.values()),
      };
    }
  }

  // Sandbox / Template Mirrored Veeva Vault Clinical Hierarchy
  const mirrored = currentToc.map((a) => {
    const zId = String(a.zoneId || "01").padStart(2, "0");
    const secId = String(a.sectionId || `${zId}.01`);
    return {
      ...a,
      veevaType: `${zId}. ${String(a.zoneName || "Trial Management")}`,
      veevaSubtype: `${secId} ${String(a.sectionName || "General")}`,
      veevaClassification: String(a.artifactName || "Regulatory Document"),
      veevaLifecycle: "TMF Document Lifecycle",
      isVeevaMirrored: true,
    };
  });

  return {
    ok: true,
    mode: "sandbox",
    vaultDns: dns,
    tocName: `Mirrored Veeva Vault Clinical eTMF Index (${dns})`,
    artifacts: mirrored,
  };
}

export async function executeVeevaVqlQuery(opts: {
  vql: string;
  study: Record<string, unknown>;
  cfg: VeevaVaultConfig;
  overrideSecret?: string;
}): Promise<{ mode: "sandbox" | "live"; vql: string; rowCount: number; data: Record<string, unknown>[] }> {
  const { vql, study, cfg, overrideSecret } = opts;
  const dns = normalizeVaultDns(cfg.vaultDns);
  const apiVersion = cfg.apiVersion || "v25.1";

  if (cfg.connectionMode === "live") {
    const sessionId = await obtainLiveVeevaSession(cfg, overrideSecret);
    const form = new URLSearchParams();
    form.set("q", vql);
    const resp = await fetch(`https://${dns}/api/${apiVersion}/query`, {
      method: "POST",
      headers: {
        Authorization: sessionId,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: form.toString(),
    });
    const resJson = (await resp.json()) as Record<string, unknown>;
    if (!resp.ok || resJson.responseStatus !== "SUCCESS") {
      throw new Error(`Veeva VQL query failed (${resp.status}).`);
    }
    const rows = Array.isArray(resJson.data) ? (resJson.data as Record<string, unknown>[]) : [];
    return { mode: "live", vql, rowCount: rows.length, data: rows };
  }

  // Sandbox VQL Engine over study's Veeva-synced & filed documents
  const studyCode = String(study.code || "ONC-301");
  const filed = Array.isArray(study.filedDocuments) ? (study.filedDocuments as Record<string, unknown>[]) : [];
  const lowVql = vql.toLowerCase();
  const siteFilterMatch = /site__v\s*=\s*'([^']+)'/i.exec(vql);
  const classFilterMatch = /classification__v\s+like\s+'%([^%']+)%'/i.exec(vql);

  let rows = filed.map((d, i) => {
    const sync = (d.veevaVaultSync as VeevaSyncReceipt | undefined);
    const mapped = mapRecordToVeevaPayload(d, studyCode, cfg.targetLifecycleState || "Approved");
    const docId = sync ? sync.vaultDocId : (14900 + i);
    return {
      id: docId,
      document_number__v: sync ? sync.vaultDocumentNumber : `VV-ETMF-${String(docId).padStart(6, "0")}`,
      name__v: mapped.name__v,
      type__v: mapped.type__v,
      subtype__v: mapped.subtype__v,
      classification__v: mapped.classification__v,
      artifact_number__c: mapped.artifact_number__c,
      study__v: mapped.study__v,
      study_country__v: mapped.study_country__v,
      site__v: mapped.site__v,
      status__v: sync ? sync.lifecycleState : "Synced Preview",
      major_version_number__v: mapped.major_version_number__v,
      minor_version_number__v: mapped.minor_version_number__v,
      expiration_date__c: mapped.expiration_date__c,
      external_id__v: mapped.external_id__v,
    };
  });

  if (siteFilterMatch) {
    rows = rows.filter((r) => String(r.site__v) === siteFilterMatch[1]);
  }
  if (classFilterMatch) {
    const needle = classFilterMatch[1].toLowerCase();
    rows = rows.filter((r) => String(r.classification__v).toLowerCase().includes(needle));
  }
  if (lowVql.includes("expiration_date__c != null") || lowVql.includes("expiration_date__c != ''")) {
    rows = rows.filter((r) => Boolean(r.expiration_date__c));
  }

  return { mode: "sandbox", vql, rowCount: rows.length, data: rows };
}
