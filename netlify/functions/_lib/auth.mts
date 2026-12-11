import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";

export interface TmfUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: "admin" | "tmf_lead" | "read_only";
  functionalTitle: string;
  organization: string;
  active: boolean;
  allowedStudyIds: string[] | null;
}

const SESSION_COOKIE = "ptmf_session";
const SESSION_DAYS = 14;
let _tablesReady = false;

export async function ensureTmfTables(): Promise<void> {
  if (_tablesReady) return;
  const db = getDatabase();
  await db.sql`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'tmf_lead',
      functional_title TEXT NOT NULL DEFAULT 'TMF Specialist',
      organization TEXT NOT NULL DEFAULT '',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      allowed_study_ids JSONB,
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS tmf_studies (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      data JSONB NOT NULL,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS part11_signature_audit_log (
      id TEXT PRIMARY KEY,
      study_id TEXT NOT NULL,
      study_code TEXT NOT NULL,
      doc_sha256 TEXT NOT NULL,
      signer_user_id TEXT NOT NULL,
      signer_printed_name TEXT NOT NULL,
      signer_email TEXT NOT NULL,
      signer_role TEXT NOT NULL,
      signature_meaning TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      signed_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  _tablesReady = true;
}

export function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = String(storedHash || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const derived = crypto.scryptSync(password, parts[1], 64);
  const expected = Buffer.from(parts[2], "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function buildCookie(token: string, req: Request): string {
  const isHttps = req.url.startsWith("https://") || req.headers.get("x-forwarded-proto") === "https";
  const maxAge = SESSION_DAYS * 86400;
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isHttps ? "; Secure" : ""}`;
}

export function buildClearCookie(req: Request): string {
  const isHttps = req.url.startsWith("https://") || req.headers.get("x-forwarded-proto") === "https";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps ? "; Secure" : ""}`;
}

export async function createSession(userId: string): Promise<string> {
  const db = getDatabase();
  const raw = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  await db.sql`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (${hashToken(raw)}, ${userId}, ${expiresAt})`;
  return raw;
}

export function parseAllowedIds(role: string, raw: unknown): string[] | null {
  if (role === "admin") return null;
  if (raw === null || raw === undefined) return null;
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try { arr = JSON.parse(raw); } catch { arr = []; }
  }
  if (!Array.isArray(arr)) return null;
  return arr.map((x) => String(x || "").trim()).filter(Boolean);
}

export async function getCurrentUser(req: Request): Promise<TmfUser | null> {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.split(";").map((s) => s.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;
  const raw = decodeURIComponent(match.slice(SESSION_COOKIE.length + 1));
  if (!raw) return null;

  const db = getDatabase();
  const rows = await db.sql`
    SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.functional_title, u.organization, u.active, u.allowed_study_ids
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${hashToken(raw)}
      AND s.expires_at > NOW()
      AND u.active = TRUE
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  const role = String(r.role || "tmf_lead") as TmfUser["role"];
  return {
    id: String(r.id),
    email: String(r.email),
    firstName: String(r.first_name),
    lastName: String(r.last_name),
    role,
    functionalTitle: String(r.functional_title || "TMF Specialist"),
    organization: String(r.organization || ""),
    active: Boolean(r.active),
    allowedStudyIds: parseAllowedIds(role, r.allowed_study_ids),
  };
}

export function verifySuiteSsoToken(rawToken: string): Record<string, unknown> | null {
  const parts = (rawToken || "").split(".");
  if (parts.length !== 2) return null;
  const [bodyB64, sig] = parts;
  const secret = (Netlify.env.get("CADENCE_SSO_SECRET") || "").trim() || "cadence-clinical-suite-sso-key-2026";
  const expected = crypto.createHmac("sha256", secret).update(bodyB64).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8")) as Record<string, unknown>;
    if (Number(payload.exp || 0) < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function canAccessStudy(user: TmfUser | null, studyId: string, studyCode?: string): boolean {
  if (!user) return false;
  if (user.role === "admin" || user.allowedStudyIds === null) return true;
  const allowed = new Set(user.allowedStudyIds.map((x) => x.toUpperCase()));
  const idUp = String(studyId || "").toUpperCase();
  const codeUp = String(studyCode || "").toUpperCase();
  if (idUp && allowed.has(idUp)) return true;
  if (codeUp && allowed.has(codeUp)) return true;
  if (idUp.startsWith("STUDY-") && allowed.has(idUp.slice(6))) return true;
  return false;
}

export function filterPermittedStudies<T extends Record<string, unknown>>(user: TmfUser | null, studies: T[]): T[] {
  if (!user) return [];
  if (user.role === "admin" || user.allowedStudyIds === null) return studies;
  return studies.filter((st) => canAccessStudy(user, String(st.id || ""), String(st.code || "")));
}
