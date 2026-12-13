import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { ensureTmfTables } from "./_lib/auth.mts";
import {
  executeVeevaVqlQuery,
  fileApprovedDocToVeeva,
  mapRecordToVeevaPayload,
  pullMirroredIndexFromVeeva,
  VeevaVaultConfig,
  verifyMcpBearer,
} from "./_lib/veeva.mts";

function getMcpCorsHeaders(): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": Netlify.env.get("MCP_ALLOWED_ORIGIN") ?? "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id",
  };
}

function defaultStudyVeevaConfig(study: Record<string, unknown>): VeevaVaultConfig {
  const raw = (study.veevaConfig || {}) as Record<string, unknown>;
  const envDns = (Netlify.env.get("VEEVA_VAULT_DNS") || "").trim();
  return {
    enabled: raw.enabled !== false,
    connectionMode: raw.connectionMode === "live" || Boolean(envDns && Netlify.env.get("VEEVA_VAULT_USERNAME")) ? "live" : "sandbox",
    vaultDns: String(raw.vaultDns || envDns || "apexbio-clinical.veevavault.com"),
    apiVersion: String(raw.apiVersion || "v25.1"),
    authType: raw.authType === "session" ? "session" : "user_pass",
    username: String(raw.username || Netlify.env.get("VEEVA_VAULT_USERNAME") || ""),
    targetLifecycleState: String(raw.targetLifecycleState || "Approved"),
    autoPushOnPart11Sign: raw.autoPushOnPart11Sign !== false,
  };
}

async function loadStudyByCodeOrId(studyCodeOrId: string): Promise<{ id: string; code: string; data: Record<string, unknown> } | null> {
  await ensureTmfTables();
  const db = getDatabase();
  const clean = studyCodeOrId.trim();
  const rows = await db.sql`
    SELECT id, code, data FROM tmf_studies
    WHERE UPPER(code) = UPPER(${clean}) OR id = ${clean}
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  const data = typeof r.data === "string" ? (JSON.parse(r.data) as Record<string, unknown>) : (r.data as Record<string, unknown>);
  return { id: String(r.id), code: String(r.code), data };
}

async function saveStudyData(id: string, code: string, data: Record<string, unknown>, actor: string): Promise<void> {
  const db = getDatabase();
  await db.sql`
    UPDATE tmf_studies
    SET data = ${JSON.stringify(data)}::jsonb, updated_by = ${actor}, updated_at = NOW()
    WHERE id = ${id} AND code = ${code}
  `;
}

function buildPodiumVeevaMcpServer(actorLabel: string) {
  const server = new McpServer({
    name: "podium-tmf-veeva-mcp",
    version: "2.1.0",
  });

  server.tool(
    "veeva_import_study_index_and_edl",
    "Mirror a study's Veeva Vault Clinical (eTMF) Document Type > Subtype > Classification hierarchy and EDL configuration into Podium TMF so all incoming documents are staged against Veeva's exact taxonomy.",
    {
      studyCode: z.string().describe("Protocol study code, e.g. ONC-301"),
    },
    async ({ studyCode }) => {
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };
      const cfg = defaultStudyVeevaConfig(found.data);
      const currentToc = Array.isArray(found.data.tocArtifacts) ? (found.data.tocArtifacts as Array<Record<string, unknown>>) : [];
      const pulled = await pullMirroredIndexFromVeeva({ studyCode: found.code, currentToc, cfg });
      found.data.tocArtifacts = pulled.artifacts;
      found.data.tocName = pulled.tocName;
      const audit = Array.isArray(found.data.auditTrail) ? (found.data.auditTrail as Record<string, unknown>[]) : [];
      audit.unshift({
        id: "aud-mcp-idx-" + Date.now().toString(36),
        timestampUtc: new Date().toISOString(),
        actorName: actorLabel,
        actorEmail: "mcp-gateway@cadenceclinical.com",
        actorRole: "Veeva Vault MCP Connector",
        action: "VEEVA_INDEX_MIRRORED",
        targetName: pulled.tocName,
        artifactNumber: "INDEX",
        summary: `Mirrored ${pulled.artifacts.length} Veeva Vault Type > Subtype > Classification definitions from ${pulled.vaultDns} via MCP.`,
        sha256: "",
        changes: [],
      });
      found.data.auditTrail = audit;
      await saveStudyData(found.id, found.code, found.data, actorLabel);
      return {
        content: [{
          type: "text",
          text: JSON.stringify({ ok: true, vaultDns: pulled.vaultDns, tocName: pulled.tocName, artifactCount: pulled.artifacts.length }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "veeva_validate_mirrored_classification",
    "Validate a staged or filed Podium TMF document against the study's mirrored Veeva Vault taxonomy (type__v, subtype__v, classification__v, study__v, study_country__v, site__v) before writing to Veeva Vault. Read-only.",
    {
      studyCode: z.string().describe("Protocol study code, e.g. ONC-301"),
      documentId: z.string().describe("Staged (stg-...) or Filed (tmf-doc-...) document ID"),
    },
    async ({ studyCode, documentId }) => {
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };
      const toc = Array.isArray(found.data.tocArtifacts) ? (found.data.tocArtifacts as Array<Record<string, unknown>>) : [];
      const staging = Array.isArray(found.data.stagingQueue) ? (found.data.stagingQueue as Array<Record<string, unknown>>) : [];
      const filed = Array.isArray(found.data.filedDocuments) ? (found.data.filedDocuments as Array<Record<string, unknown>>) : [];
      const stgMatch = staging.find((s) => String(s.id) === documentId);
      const docMeta = stgMatch ? ((stgMatch.proposed as Record<string, unknown>) || stgMatch) : filed.find((f) => String(f.id) === documentId);
      if (!docMeta) return { content: [{ type: "text", text: JSON.stringify({ error: `Document ${documentId} not found in Staging or Filed Ledger.` }) }] };

      const cfg = defaultStudyVeevaConfig(found.data);
      const payload = mapRecordToVeevaPayload(docMeta, found.code, cfg.targetLifecycleState, toc);
      const missing: string[] = [];
      if (String(docMeta.level) === "Site" && !payload.site__v) missing.push("site__v");
      if ((String(docMeta.level) === "Site" || String(docMeta.level) === "Country") && !payload.study_country__v) missing.push("study_country__v");
      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            ok: missing.length === 0,
            readyForVeevaWrite: missing.length === 0 && !stgMatch,
            awaitingPart11SignOff: Boolean(stgMatch),
            missingRequiredPicklists: missing,
            veevaPayload: payload,
          }, null, 2),
        }],
      };
    }
  );

  server.tool(
    "podium_list_studies_and_queues",
    "List all clinical trial eTMFs in Podium TMF with counts of Part 11 filed documents, Ready-to-Process staged items, Holding Pen quarantined exceptions, and Veeva Vault eTMF sync status. Read-only.",
    {},
    async () => {
      await ensureTmfTables();
      const db = getDatabase();
      const rows = await db.sql`SELECT id, code, data FROM tmf_studies ORDER BY updated_at DESC`;
      const summary = (rows as Record<string, unknown>[]).map((r) => {
        const d = typeof r.data === "string" ? (JSON.parse(r.data) as Record<string, unknown>) : (r.data as Record<string, unknown>);
        const filed = Array.isArray(d.filedDocuments) ? (d.filedDocuments as Record<string, unknown>[]) : [];
        const synced = filed.filter((doc) => Boolean((doc.veevaVaultSync as Record<string, unknown> | undefined)?.synced)).length;
        const cfg = defaultStudyVeevaConfig(d);
        return {
          studyId: String(r.id),
          studyCode: String(r.code),
          title: String(d.title || ""),
          sponsor: String(d.sponsor || ""),
          filedCount: filed.length,
          veevaSyncedCount: synced,
          veevaUnsyncedApprovedCount: filed.length - synced,
          readyStagingCount: Array.isArray(d.stagingQueue) ? d.stagingQueue.length : 0,
          holdingPenExceptionCount: Array.isArray(d.holdingPen) ? d.holdingPen.length : 0,
          veevaVaultDns: cfg.vaultDns,
          veevaMode: cfg.connectionMode,
        };
      });
      return { content: [{ type: "text", text: JSON.stringify({ studies: summary }, null, 2) }] };
    }
  );

  server.tool(
    "podium_list_filed_documents",
    "List ALCOA+ passed, 21 CFR Part 11 signed documents in a study's Podium TMF Cabinet (including their SHA-256 digest and whether they have been pushed to Veeva Vault eTMF). Read-only.",
    {
      studyCode: z.string().describe("Protocol study code, e.g. ONC-301 or IMM-204"),
      siteNumber: z.string().optional().describe("Optional site number filter, e.g. 104"),
      onlyUnsyncedToVeeva: z.boolean().optional().describe("If true, return only Part 11 approved records not yet filed into Veeva Vault"),
    },
    async ({ studyCode, siteNumber, onlyUnsyncedToVeeva }) => {
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) {
        return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };
      }
      let docs = Array.isArray(found.data.filedDocuments) ? (found.data.filedDocuments as Record<string, unknown>[]) : [];
      if (siteNumber) docs = docs.filter((d) => String(d.siteNumber || "") === siteNumber.trim());
      if (onlyUnsyncedToVeeva) docs = docs.filter((d) => !((d.veevaVaultSync as Record<string, unknown> | undefined)?.synced));

      const compact = docs.map((d) => ({
        documentId: d.id,
        canonicalFileName: d.canonicalFileName,
        artifactNumber: d.artifactNumber,
        artifactName: d.artifactName,
        level: d.level,
        country: d.country,
        siteNumber: d.siteNumber,
        personName: d.personName,
        version: d.version,
        documentDate: d.documentDate,
        expirationDate: d.expirationDate,
        sha256: d.sha256,
        part11SignedBy: (d.part11Signature as Record<string, unknown> | undefined)?.printedName || d.filedBy,
        veevaVaultSync: d.veevaVaultSync || null,
      }));
      return { content: [{ type: "text", text: JSON.stringify({ studyCode: found.code, count: compact.length, documents: compact }, null, 2) }] };
    }
  );

  server.tool(
    "veeva_map_dia_to_vault_taxonomy",
    "Translate a DIA TMF Reference Model artifact and metadata into Veeva Vault Clinical (eTMF) 3-tier hierarchy fields (type__v, subtype__v, classification__v, study__v, site__v, external_id__v). Read-only.",
    {
      studyCode: z.string().describe("Study code, e.g. ONC-301"),
      artifactNumber: z.string().describe("DIA Artifact #, e.g. 05.02.02 or 05.02.18"),
      zoneName: z.string().describe("DIA Zone name, e.g. Site Management"),
      sectionName: z.string().describe("DIA Section name, e.g. Site Set-Up"),
      artifactName: z.string().describe("DIA Artifact name, e.g. Investigator Regulatory Agreement (Form FDA 1572 / IoR)"),
      canonicalFileName: z.string().describe("Standardized eTMF file name"),
      siteNumber: z.string().optional().describe("Optional trial site number, e.g. 104"),
      country: z.string().optional().describe("Optional country, e.g. USA"),
      version: z.string().optional().describe("Document version, e.g. 2.0"),
      sha256: z.string().optional().describe("Document SHA-256 hash"),
    },
    async (args) => {
      const mapped = mapRecordToVeevaPayload(
        {
          artifactNumber: args.artifactNumber,
          zoneName: args.zoneName,
          sectionName: args.sectionName,
          artifactName: args.artifactName,
          canonicalFileName: args.canonicalFileName,
          siteNumber: args.siteNumber || "",
          country: args.country || "",
          version: args.version || "1.0",
          sha256: args.sha256 || "preview0000000000",
        },
        args.studyCode
      );
      return { content: [{ type: "text", text: JSON.stringify({ veevaPayload: mapped }, null, 2) }] };
    }
  );

  server.tool(
    "veeva_vql_query_documents",
    "Execute a read-only Veeva Vault Query Language (VQL) query against the study's connected Veeva Vault eTMF to search existing Vault documents, check DOA/1572/CV/License status, or detect duplicates.",
    {
      studyCode: z.string().describe("Study code, e.g. ONC-301"),
      vql: z.string().describe("VQL SELECT query on documents, e.g. SELECT id, document_number__v, name__v, classification__v, site__v, status__v FROM documents WHERE study__v = 'ONC-301'"),
    },
    async ({ studyCode, vql }) => {
      if (!/^\s*select\s+/i.test(vql)) {
        return { content: [{ type: "text", text: JSON.stringify({ error: "Only read-only VQL SELECT statements are permitted." }) }] };
      }
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };
      const cfg = defaultStudyVeevaConfig(found.data);
      const res = await executeVeevaVqlQuery({ vql, study: found.data, cfg });
      return { content: [{ type: "text", text: JSON.stringify(res, null, 2) }] };
    }
  );

  server.tool(
    "veeva_file_approved_document",
    "File a single ALCOA+ verified, 21 CFR Part 11 signed Podium TMF document into Veeva Vault eTMF (POST /api/v25.1/objects/documents). GxP Guardrail: Strictly refuses any document still in the Holding Pen or Staging Queue without Part 11 sign-off. Confirm documentId with the user before filing.",
    {
      studyCode: z.string().describe("Study code, e.g. ONC-301"),
      documentId: z.string().describe("Filed Podium TMF document ID (e.g. tmf-doc-1101)"),
    },
    async ({ studyCode, documentId }) => {
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };

      const holding = Array.isArray(found.data.holdingPen) ? (found.data.holdingPen as Record<string, unknown>[]) : [];
      if (holding.some((h) => String(h.id) === documentId)) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              error: "GxP Guardrail Blocked: Document is quarantined in the Remediation Holding Pen due to ALCOA+ / Custom Rule failures and CANNOT be filed to Veeva Vault.",
            }),
          }],
        };
      }

      const staging = Array.isArray(found.data.stagingQueue) ? (found.data.stagingQueue as Record<string, unknown>[]) : [];
      if (staging.some((s) => String(s.id) === documentId)) {
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              error: "GxP Guardrail Blocked: Document is in Ready to Be Processed awaiting human 21 CFR Part 11 Electronic Signature in Podium TMF before pushing to Veeva Vault.",
            }),
          }],
        };
      }

      const filed = Array.isArray(found.data.filedDocuments) ? (found.data.filedDocuments as Record<string, unknown>[]) : [];
      const doc = filed.find((d) => String(d.id) === documentId);
      if (!doc) {
        return { content: [{ type: "text", text: JSON.stringify({ error: `Approved document ${documentId} not found in ${found.code} eTMF Cabinet.` }) }] };
      }

      const cfg = defaultStudyVeevaConfig(found.data);
      const toc = Array.isArray(found.data.tocArtifacts) ? (found.data.tocArtifacts as Array<Record<string, unknown>>) : [];
      const priorDoc = doc.supersedesDocId ? filed.find((x) => String(x.id) === String(doc.supersedesDocId)) : undefined;
      const priorVaultId = Number((priorDoc?.veevaVaultSync as Record<string, unknown> | undefined)?.vaultDocId || 0) || undefined;
      const receipt = await fileApprovedDocToVeeva({
        doc,
        studyCode: found.code,
        studyToc: toc,
        supersedesVaultDocId: priorVaultId,
        cfg,
        syncedVia: "mcp",
      });
      doc.veevaVaultSync = receipt;

      const audit = Array.isArray(found.data.auditTrail) ? (found.data.auditTrail as Record<string, unknown>[]) : [];
      audit.unshift({
        id: "aud-mcp-" + Date.now().toString(36),
        timestampUtc: new Date().toISOString(),
        actorName: actorLabel,
        actorEmail: "mcp-gateway@cadenceclinical.com",
        actorRole: "Veeva Vault MCP Connector",
        action: "VEEVA_VAULT_FILED_VIA_MCP",
        targetName: String(doc.canonicalFileName || ""),
        artifactNumber: String(doc.artifactNumber || ""),
        summary: `Filed Part 11 approved record to Veeva Vault (${receipt.vaultDns} · ${receipt.vaultDocumentNumber} · ${receipt.mappedFields.type__v} > ${receipt.mappedFields.classification__v}).`,
        sha256: String(doc.sha256 || ""),
        signatureMeaning: "Synchronized Approved Record to Veeva Vault eTMF",
        changes: [],
      });
      found.data.auditTrail = audit;

      await saveStudyData(found.id, found.code, found.data, actorLabel);
      return { content: [{ type: "text", text: JSON.stringify({ ok: true, receipt }, null, 2) }] };
    }
  );

  server.tool(
    "veeva_sync_all_unfiled_approved_documents",
    "Batch-file all ALCOA+ passed, 21 CFR Part 11 signed documents in a study's Podium TMF Cabinet that have not yet been synced to Veeva Vault eTMF (idempotent via SHA-256 external_id__v).",
    {
      studyCode: z.string().describe("Study code, e.g. ONC-301"),
    },
    async ({ studyCode }) => {
      const found = await loadStudyByCodeOrId(studyCode);
      if (!found) return { content: [{ type: "text", text: JSON.stringify({ error: `Study ${studyCode} not found.` }) }] };

      const filed = Array.isArray(found.data.filedDocuments) ? (found.data.filedDocuments as Record<string, unknown>[]) : [];
      const cfg = defaultStudyVeevaConfig(found.data);
      const receipts = [];

      for (const doc of filed) {
        const cur = doc.veevaVaultSync as Record<string, unknown> | undefined;
        if (cur && cur.synced) continue;
        const r = await fileApprovedDocToVeeva({
          doc,
          studyCode: found.code,
          cfg,
          syncedVia: "mcp",
        });
        doc.veevaVaultSync = r;
        receipts.push({ documentId: doc.id, canonicalFileName: doc.canonicalFileName, vaultDocumentNumber: r.vaultDocumentNumber });
      }

      if (receipts.length > 0) {
        const audit = Array.isArray(found.data.auditTrail) ? (found.data.auditTrail as Record<string, unknown>[]) : [];
        audit.unshift({
          id: "aud-mcp-batch-" + Date.now().toString(36),
          timestampUtc: new Date().toISOString(),
          actorName: actorLabel,
          actorEmail: "mcp-gateway@cadenceclinical.com",
          actorRole: "Veeva Vault MCP Connector",
          action: "VEEVA_VAULT_BATCH_SYNC_MCP",
          targetName: `${found.code} (${receipts.length} documents)`,
          artifactNumber: "BATCH",
          summary: `Batch-filed ${receipts.length} Part 11 approved records into Veeva Vault (${cfg.vaultDns}).`,
          sha256: "",
          signatureMeaning: "Batch Synchronized Approved eTMF Records to Veeva Vault",
          changes: [],
        });
        found.data.auditTrail = audit;
        await saveStudyData(found.id, found.code, found.data, actorLabel);
      }

      return { content: [{ type: "text", text: JSON.stringify({ ok: true, syncedCount: receipts.length, receipts }, null, 2) }] };
    }
  );

  return server;
}

export default async (req: Request, _context: Context) => {
  const cors = getMcpCorsHeaders();
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  const auth = await verifyMcpBearer(req);
  if (!auth.ok) {
    return new Response(
      JSON.stringify({ error: "Unauthorized — provide Authorization: Bearer <Podium TMF MCP API Key>." }),
      { status: 401, headers: { "content-type": "application/json", ...cors } }
    );
  }

  if (req.method !== "POST") {
    return new Response("Method not allowed — Podium TMF MCP uses stateless Streamable HTTP POST.", {
      status: 405,
      headers: cors,
    });
  }

  const server = buildPodiumVeevaMcpServer(auth.actor);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  const resp = await transport.handleRequest(req);
  const mergedHeaders = new Headers(resp.headers);
  Object.entries(cors).forEach(([k, v]) => mergedHeaders.set(k, v));
  return new Response(resp.body, { status: resp.status, headers: mergedHeaders });
};

export const config: Config = {
  path: "/mcp",
  rateLimit: {
    windowSize: 60,
    windowLimit: 100,
    aggregateBy: ["ip", "domain"],
  },
};
