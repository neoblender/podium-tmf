import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";
import { canAccessStudy, ensureTmfTables, getCurrentUser, jsonResponse } from "./_lib/auth.mts";

// Content-addressable WORM (Write-Once-Read-Many) binary store for Official eTMF Source Files
const VAULT_STORE_NAME = "podium-tmf-worm-vault";

export default async (req: Request, _context: Context) => {
  await ensureTmfTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  const url = new URL(req.url);
  const store = getStore(VAULT_STORE_NAME);

  try {
    // GET /api/vault/blobs?studyCode=ONC-301&sha256=...&verify=1
    if (req.method === "GET") {
      const studyCode = (url.searchParams.get("studyCode") || "STUDY").trim().toUpperCase();
      const sha256 = (url.searchParams.get("sha256") || "").trim().toLowerCase();
      const verifyOnly = url.searchParams.get("verify") === "1";

      if (!sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
        return jsonResponse({ error: "Valid 64-char SHA-256 content address required." }, 400);
      }
      if (!canAccessStudy(user, "", studyCode)) {
        return jsonResponse({ error: "Forbidden — study not assigned to your account." }, 403);
      }

      const key = `${studyCode}/${sha256}`;
      const entry = await store.getWithMetadata(key, { type: "arrayBuffer" });
      if (entry === null) {
        return jsonResponse({ exists: false, error: "Binary object not in cloud WORM store (synthesized on-demand)." }, 404);
      }

      const meta = (entry.metadata || {}) as Record<string, unknown>;
      const bytes = Buffer.from(entry.data);
      const recomputedSha = crypto.createHash("sha256").update(bytes).digest("hex");
      const integrityMatch = recomputedSha === sha256;

      if (verifyOnly) {
        return jsonResponse({
          exists: true,
          wormVerified: integrityMatch,
          expectedSha256: sha256,
          recomputedSha256: recomputedSha,
          byteLength: bytes.byteLength,
          mimeType: String(meta.mimeType || "application/pdf"),
          storedAtUtc: String(meta.storedAtUtc || ""),
          storedBy: String(meta.storedBy || ""),
        });
      }

      if (!integrityMatch) {
        return jsonResponse({ error: "CRITICAL TAMPER ALERT: Stored binary hash mismatch (21 CFR 11.10(c))!" }, 500);
      }

      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": String(meta.mimeType || "application/pdf"),
          "content-disposition": `inline; filename="${String(meta.fileName || `${sha256.slice(0, 12)}.pdf`).replace(/"/g, "")}"`,
          "x-podium-worm-sha256": recomputedSha,
          "cache-control": "private, max-age=31536000, immutable",
        },
      });
    }

    // POST /api/vault/blobs — Immutable Write-Once upload keyed by SHA-256
    if (req.method === "POST") {
      if (user.role === "read_only") {
        return jsonResponse({ error: "Read-only / Inspector accounts cannot upload binaries to the eTMF Vault." }, 403);
      }

      const studyCode = (req.headers.get("x-podium-study-code") || "STUDY").trim().toUpperCase();
      const fileName = (req.headers.get("x-podium-filename") || "document.pdf").trim();
      const mimeType = (req.headers.get("content-type") || "application/pdf").trim();
      const blinding = (req.headers.get("x-podium-blinding") || "blinded").trim();

      if (!canAccessStudy(user, "", studyCode)) {
        return jsonResponse({ error: "Forbidden — study not assigned." }, 403);
      }

      const arrayBuf = await req.arrayBuffer();
      const bytes = Buffer.from(arrayBuf);
      if (bytes.byteLength === 0) {
        return jsonResponse({ error: "Empty file payload rejected." }, 400);
      }
      if (bytes.byteLength > 25 * 1024 * 1024) {
        return jsonResponse({ error: "File exceeds 25 MB single-request limit." }, 413);
      }

      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      const key = `${studyCode}/${sha256}`;

      // onlyIfNew: true enforces WORM immutability — existing content-addressed blobs are never overwritten!
      const writeRes = await store.set(key, arrayBuf, {
        onlyIfNew: true,
        metadata: {
          studyCode,
          fileName,
          mimeType,
          blinding,
          byteLength: bytes.byteLength,
          sha256,
          storedBy: user.email,
          storedAtUtc: new Date().toISOString(),
        },
      });

      return jsonResponse({
        ok: true,
        wormKey: key,
        sha256,
        byteLength: bytes.byteLength,
        newlyWritten: Boolean(writeRes.modified),
        alreadyImmutableInVault: !writeRes.modified,
      }, 201);
    }

    // Notice: DELETE is intentionally OMITTED on the WORM Vault store per 21 CFR Part 11 & ICH E6(R3) retention rules!
    return jsonResponse({ error: "Method not allowed — Podium TMF WORM Vault forbids binary deletion." }, 405);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "WORM Vault storage error" }, 500);
  }
};

export const config: Config = {
  path: "/api/vault/blobs",
};
