import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";
import {
  buildClearCookie,
  buildCookie,
  createSession,
  ensureTmfTables,
  getCurrentUser,
  hashPassword,
  jsonResponse,
  parseAllowedIds,
  verifyPassword,
  verifySuiteSsoToken,
} from "./_lib/auth.mts";

export default async (req: Request, _context: Context) => {
  await ensureTmfTables();
  const db = getDatabase();
  const url = new URL(req.url);
  const path = url.pathname;

  try {
    if (path === "/api/auth/me" && req.method === "GET") {
      const cntRows = await db.sql`SELECT COUNT(*)::int AS cnt FROM users`;
      const total = Number((cntRows[0] as Record<string, unknown>)?.cnt || 0);
      const user = total > 0 ? await getCurrentUser(req) : null;
      return jsonResponse({
        user,
        needsSetup: total === 0,
        envStatus: {
          aiConfigured: Boolean(Netlify.env.get("ANTHROPIC_API_KEY") || Netlify.env.get("ANTHROPIC_BASE_URL")),
        },
      });
    }

    if (path === "/api/auth/setup" && req.method === "POST") {
      const cntRows = await db.sql`SELECT COUNT(*)::int AS cnt FROM users`;
      if (Number((cntRows[0] as Record<string, unknown>)?.cnt || 0) > 0) {
        return jsonResponse({ error: "Admin already configured. Please sign in." }, 403);
      }
      const b = (await req.json()) as Record<string, string>;
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const firstName = String(b.firstName || "").trim();
      const lastName = String(b.lastName || "").trim();
      const functionalTitle = String(b.functionalTitle || "Head of TMF Operations").trim();
      const organization = String(b.organization || "Cadence Clinical").trim();
      if (!email || password.length < 8 || !firstName) {
        return jsonResponse({ error: "Valid name, email, and 8+ character password required." }, 400);
      }

      const id = "usr-" + crypto.randomUUID();
      await db.sql`
        INSERT INTO users (id, email, password_hash, first_name, last_name, role, functional_title, organization, active, allowed_study_ids, last_login_at)
        VALUES (${id}, ${email}, ${hashPassword(password)}, ${firstName}, ${lastName}, ${"admin"}, ${functionalTitle}, ${organization}, ${true}, NULL, NOW())
      `;
      const tok = await createSession(id);
      return jsonResponse(
        { user: { id, email, firstName, lastName, role: "admin", functionalTitle, organization, active: true, allowedStudyIds: null } },
        201,
        { "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const b = (await req.json()) as Record<string, string>;
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const rows = await db.sql`SELECT * FROM users WHERE LOWER(email) = ${email} LIMIT 1`;
      if (!rows || rows.length === 0) {
        return jsonResponse({ error: "Invalid email or password (or sign in via Podium Home SSO)." }, 401);
      }
      const r = rows[0] as Record<string, unknown>;
      if (!r.active || !verifyPassword(password, String(r.password_hash || ""))) {
        return jsonResponse({ error: "Invalid email or password." }, 401);
      }
      const id = String(r.id);
      const role = String(r.role || "tmf_lead");
      await db.sql`UPDATE users SET last_login_at = NOW() WHERE id = ${id}`;
      const tok = await createSession(id);
      return jsonResponse(
        {
          user: {
            id,
            email: String(r.email),
            firstName: String(r.first_name),
            lastName: String(r.last_name),
            role,
            functionalTitle: String(r.functional_title || "TMF Specialist"),
            organization: String(r.organization || ""),
            active: true,
            allowedStudyIds: parseAllowedIds(role, r.allowed_study_ids),
          },
        },
        200,
        { "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/sso-exchange" && req.method === "POST") {
      const b = (await req.json()) as Record<string, string>;
      const claims = verifySuiteSsoToken(String(b.ssoToken || "").trim());
      if (!claims) return jsonResponse({ error: "SSO session expired. Please sign in again." }, 401);

      const suiteRole = String(claims.suiteRole || "member");
      const mods = (claims.modules || {}) as Record<string, unknown>;
      if (suiteRole !== "super_admin" && mods.tmf === false) {
        return jsonResponse({ error: "Launch TMF is not enabled on your account." }, 403);
      }

      const email = String(claims.email || "").trim().toLowerCase();
      const firstName = String(claims.firstName || "User");
      const lastName = String(claims.lastName || "");
      const organization = String(claims.organization || "Cadence Clinical");
      const desiredRole = suiteRole === "super_admin" ? "admin" : (suiteRole === "viewer" ? "read_only" : "tmf_lead");
      const claimStudyCodes = Array.isArray(claims.studyCodes)
        ? (claims.studyCodes as unknown[]).map((c) => String(c || "").trim()).filter(Boolean)
        : null;
      let allowedStudyIds: string[] | null =
        desiredRole === "admin" ? null : (claimStudyCodes && claimStudyCodes.length > 0 ? claimStudyCodes : null);

      const existing = await db.sql`SELECT * FROM users WHERE LOWER(email) = ${email} LIMIT 1`;
      let userId = "";
      let finalRole = desiredRole;

      if (existing && existing.length > 0) {
        const er = existing[0] as Record<string, unknown>;
        userId = String(er.id);
        finalRole = suiteRole === "super_admin" ? "admin" : String(er.role || desiredRole);
        if (finalRole === "admin") allowedStudyIds = null;
        else if (claimStudyCodes === null) allowedStudyIds = parseAllowedIds(finalRole, er.allowed_study_ids);
        const allowedJson = allowedStudyIds ? JSON.stringify(allowedStudyIds) : null;
        await db.sql`
          UPDATE users
          SET first_name = ${firstName}, last_name = ${lastName}, role = ${finalRole}, organization = ${organization},
              allowed_study_ids = ${allowedJson}::jsonb, active = TRUE, last_login_at = NOW()
          WHERE id = ${userId}
        `;
      } else {
        userId = "usr-" + crypto.randomUUID();
        const allowedJson = allowedStudyIds ? JSON.stringify(allowedStudyIds) : null;
        await db.sql`
          INSERT INTO users (id, email, password_hash, first_name, last_name, role, functional_title, organization, active, allowed_study_ids, last_login_at)
          VALUES (${userId}, ${email}, ${hashPassword(crypto.randomBytes(20).toString("base64url"))}, ${firstName}, ${lastName}, ${finalRole}, ${"TMF Quality & Regulatory Operations"}, ${organization}, ${true}, ${allowedJson}::jsonb, NOW())
        `;
      }

      const tok = await createSession(userId);
      return jsonResponse(
        {
          user: {
            id: userId,
            email,
            firstName,
            lastName,
            role: finalRole,
            functionalTitle: "TMF Quality & Regulatory Operations",
            organization,
            active: true,
            allowedStudyIds,
          },
        },
        200,
        { "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/logout" && req.method === "POST") {
      return jsonResponse({ ok: true }, 200, { "set-cookie": buildClearCookie(req) });
    }

    return jsonResponse({ error: "Not found" }, 404);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Auth error" }, 500);
  }
};

export const config: Config = {
  path: ["/api/auth/me", "/api/auth/setup", "/api/auth/login", "/api/auth/sso-exchange", "/api/auth/logout"],
};
