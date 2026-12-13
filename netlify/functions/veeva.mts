import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";
import { ensureTmfTables, getCurrentUser, jsonResponse } from "./_lib/auth.mts";
import {
  ensureMcpAndVeevaTables,
  executeVeevaVqlQuery,
  fileApprovedDocToVeeva,
  hashMcpKey,
  normalizeVaultDns,
  pullMirroredIndexFromVeeva,
  VeevaVaultConfig,
} from "./_lib/veeva.mts";

export default async (req: Request, _context: Context) => {
  await ensureTmfTables();
  await ensureMcpAndVeevaTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  const db = getDatabase();
  const url = new URL(req.url);
  const path = url.pathname;

  try {
    // 1. Test Veeva Vault Connection Handshake
    if (path === "/api/veeva/test" && req.method === "POST") {
      const body = (await req.json()) as { config?: VeevaVaultConfig; secret?: string };
      const cfg = body.config || {
        enabled: true,
        connectionMode: "sandbox",
        vaultDns: "apexbio-clinical.veevavault.com",
        apiVersion: "v25.1",
        authType: "user_pass",
        targetLifecycleState: "Approved",
        autoPushOnPart11Sign: true,
      };
      const dns = normalizeVaultDns(cfg.vaultDns);

      if (cfg.connectionMode === "sandbox") {
        return jsonResponse({
          ok: true,
          mode: "sandbox",
          vaultDns: dns,
          apiVersion: cfg.apiVersion || "v25.1",
          vaultName: "Veeva Vault Clinical Operations (Validated Sandbox Simulator)",
          message: `Handshake verified against ${dns} (/api/${cfg.apiVersion || "v25.1"}) in Sandbox Simulation Mode.`,
        });
      }

      // Live Veeva Vault REST /auth handshake
      const ver = cfg.apiVersion || "v25.1";
      const secret = (body.secret || "").trim();
      if (cfg.authType === "session") {
        const sess = secret || (Netlify.env.get("VEEVA_VAULT_SESSION_ID") || "").trim();
        if (!sess) return jsonResponse({ error: "Enter a Veeva Vault Session/OAuth Token or set VEEVA_VAULT_SESSION_ID in Netlify env vars." }, 400);
        const resp = await fetch(`https://${dns}/api/${ver}/objects/documents?limit=1`, {
          headers: { Authorization: sess, Accept: "application/json" },
        });
        const j = (await resp.json()) as Record<string, unknown>;
        if (!resp.ok || j.responseStatus !== "SUCCESS") {
          return jsonResponse({ error: `Veeva Vault session validation failed (${resp.status}).` }, 400);
        }
        return jsonResponse({ ok: true, mode: "live", vaultDns: dns, apiVersion: ver, message: `Live Veeva Vault session verified on ${dns}!` });
      }

      const username = (cfg.username || Netlify.env.get("VEEVA_VAULT_USERNAME") || "").trim();
      const password = secret || (Netlify.env.get("VEEVA_VAULT_PASSWORD") || "").trim();
      if (!username || !password) {
        return jsonResponse({ error: "Provide Veeva Vault Username & Password (or configure VEEVA_VAULT_USERNAME / VEEVA_VAULT_PASSWORD in Netlify env vars)." }, 400);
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
      if (!resp.ok || data.responseStatus !== "SUCCESS") {
        return jsonResponse({ error: `Veeva Vault /auth rejected credentials on ${dns}.` }, 401);
      }
      return jsonResponse({
        ok: true,
        mode: "live",
        vaultDns: dns,
        apiVersion: ver,
        vaultId: data.vaultId,
        message: `Authenticated live against ${dns} (Vault ID: ${String(data.vaultId || "Connected")})!`,
      });
    }

    // 2. File Single or Batch Approved Documents to Veeva Vault (via MCP-Backed Connector)
    if (path === "/api/veeva/file" && req.method === "POST") {
      if (user.role === "read_only") return jsonResponse({ error: "Read-only users cannot push to Veeva Vault." }, 403);
      const body = (await req.json()) as {
        studyCode: string;
        studyToc?: Array<Record<string, unknown>>;
        documents: Record<string, unknown>[];
        config: VeevaVaultConfig;
        syncedVia?: "ui" | "auto_part11" | "mcp";
        secret?: string;
      };
      const receipts = [];
      for (const doc of body.documents || []) {
        const r = await fileApprovedDocToVeeva({
          doc,
          studyCode: body.studyCode || "STUDY",
          studyToc: body.studyToc,
          supersedesVaultDocId: Number(doc.supersedesVaultDocId || 0) || undefined,
          cfg: body.config,
          syncedVia: body.syncedVia || "mcp",
          overrideSecret: body.secret,
        });
        receipts.push({ documentId: doc.id, receipt: r });
      }
      return jsonResponse({ ok: true, receipts });
    }

    // 2b. Pull Study TMF Index / Document Hierarchy Directly from Veeva Vault
    if (path === "/api/veeva/pull-index" && req.method === "POST") {
      if (user.role === "read_only") return jsonResponse({ error: "Read-only users cannot modify study index." }, 403);
      const body = (await req.json()) as {
        studyCode: string;
        currentToc?: Array<Record<string, unknown>>;
        config: VeevaVaultConfig;
        secret?: string;
      };
      const pulled = await pullMirroredIndexFromVeeva({
        studyCode: body.studyCode || "STUDY",
        currentToc: Array.isArray(body.currentToc) ? body.currentToc : [],
        cfg: body.config,
        overrideSecret: body.secret,
      });
      return jsonResponse(pulled);
    }

    // 3. Execute VQL Query
    if (path === "/api/veeva/vql" && req.method === "POST") {
      const body = (await req.json()) as {
        vql: string;
        study: Record<string, unknown>;
        config: VeevaVaultConfig;
        secret?: string;
      };
      const result = await executeVeevaVqlQuery({
        vql: body.vql,
        study: body.study || {},
        cfg: body.config,
        overrideSecret: body.secret,
      });
      return jsonResponse(result);
    }

    // 4. Manage Scoped MCP Server Bearer Keys (Hashed SHA-256 in Postgres — never stored in plaintext!)
    if (path === "/api/veeva/mcp-keys" && req.method === "GET") {
      const rows = await db.sql`
        SELECT id, label, key_prefix, created_by, active, last_used_at, created_at
        FROM mcp_api_keys
        WHERE active = TRUE
        ORDER BY created_at DESC
      `;
      return jsonResponse({
        keys: rows || [],
        envTokenConfigured: Boolean((Netlify.env.get("MCP_BEARER_TOKEN") || "").trim()),
      });
    }

    if (path === "/api/veeva/mcp-keys" && req.method === "POST") {
      if (user.role !== "admin" && user.role !== "tmf_lead") {
        return jsonResponse({ error: "Admin or TMF Lead role required to mint MCP keys." }, 403);
      }
      const body = (await req.json()) as { label?: string };
      const label = String(body.label || "Claude / Antigravity MCP Client").trim();
      const rawSecret = "ptmf_mcp_" + crypto.randomBytes(24).toString("base64url");
      const id = "mcpk-" + crypto.randomUUID();
      const keyPrefix = rawSecret.slice(0, 14) + "…";
      await db.sql`
        INSERT INTO mcp_api_keys (id, label, key_prefix, key_hash, created_by, active)
        VALUES (${id}, ${label}, ${keyPrefix}, ${hashMcpKey(rawSecret)}, ${user.email}, ${true})
      `;
      return jsonResponse({
        ok: true,
        rawKeyOnce: rawSecret,
        keyMeta: { id, label, key_prefix: keyPrefix, created_by: user.email, created_at: new Date().toISOString() },
      }, 201);
    }

    if (path === "/api/veeva/mcp-keys" && req.method === "DELETE") {
      const keyId = (url.searchParams.get("id") || "").trim();
      if (!keyId) return jsonResponse({ error: "Key id required." }, 400);
      await db.sql`UPDATE mcp_api_keys SET active = FALSE WHERE id = ${keyId}`;
      return jsonResponse({ ok: true });
    }

    return jsonResponse({ error: "Not found" }, 404);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Veeva connector error" }, 500);
  }
};

export const config: Config = {
  path: ["/api/veeva/test", "/api/veeva/file", "/api/veeva/pull-index", "/api/veeva/vql", "/api/veeva/mcp-keys"],
};
