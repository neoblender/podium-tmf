import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import {
  canAccessStudy,
  ensureTmfTables,
  filterPermittedStudies,
  getCurrentUser,
  jsonResponse,
} from "./_lib/auth.mts";

export default async (req: Request, context: Context) => {
  await ensureTmfTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  const db = getDatabase();
  const studyId = context.params?.id || "";

  try {
    if (req.method === "GET" && !studyId) {
      const rows = await db.sql`SELECT id, code, data FROM tmf_studies ORDER BY updated_at ASC`;
      const all = (rows as Record<string, unknown>[]).map((r) =>
        typeof r.data === "string" ? (JSON.parse(r.data) as Record<string, unknown>) : (r.data as Record<string, unknown>)
      );
      return jsonResponse({ studies: filterPermittedStudies(user, all) });
    }

    if (user.role === "read_only") {
      return jsonResponse({ error: "Read-only users cannot modify eTMF records." }, 403);
    }

    if (req.method === "POST" && !studyId) {
      const url = new URL(req.url);
      const insertOnly = url.searchParams.get("insertOnly") === "1";
      const body = (await req.json()) as Record<string, unknown>;
      const list = Array.isArray(body.studies) ? body.studies : (body.study ? [body.study] : []);
      for (const st of list as Record<string, unknown>[]) {
        const id = String(st.id || "");
        const code = String(st.code || "STUDY");
        if (!id) continue;
        if (insertOnly) {
          await db.sql`
            INSERT INTO tmf_studies (id, code, data, updated_by, updated_at)
            VALUES (${id}, ${code}, ${JSON.stringify(st)}::jsonb, ${user.email}, NOW())
            ON CONFLICT (id) DO NOTHING
          `;
        } else {
          await db.sql`
            INSERT INTO tmf_studies (id, code, data, updated_by, updated_at)
            VALUES (${id}, ${code}, ${JSON.stringify(st)}::jsonb, ${user.email}, NOW())
            ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = NOW()
          `;
        }
      }
      return jsonResponse({ ok: true }, 201);
    }

    if (req.method === "PUT" && studyId) {
      const st = (await req.json()) as Record<string, unknown>;
      const code = String(st.code || "STUDY");
      if (!canAccessStudy(user, studyId, code)) {
        return jsonResponse({ error: "Forbidden — study not assigned to your account." }, 403);
      }
      st.id = studyId;
      await db.sql`
        INSERT INTO tmf_studies (id, code, data, updated_by, updated_at)
        VALUES (${studyId}, ${code}, ${JSON.stringify(st)}::jsonb, ${user.email}, NOW())
        ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, data = EXCLUDED.data, updated_by = EXCLUDED.updated_by, updated_at = NOW()
      `;
      return jsonResponse({ ok: true, id: studyId });
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Studies error" }, 500);
  }
};

export const config: Config = {
  path: ["/api/studies", "/api/studies/:id"],
};
