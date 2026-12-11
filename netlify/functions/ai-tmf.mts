import type { Config, Context } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";
import { ensureTmfTables, getCurrentUser, jsonResponse } from "./_lib/auth.mts";

function extractJson(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const cand = fence ? fence[1].trim() : trimmed;
  const first = cand.indexOf("{");
  const last = cand.lastIndexOf("}");
  if (first === -1 || last <= first) throw new Error("AI did not return valid JSON.");
  return JSON.parse(cand.slice(first, last + 1)) as Record<string, unknown>;
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  await ensureTmfTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  if (!Netlify.env.get("ANTHROPIC_API_KEY") && !Netlify.env.get("ANTHROPIC_BASE_URL")) {
    return jsonResponse({ aiPowered: false, error: "Netlify AI Gateway / Anthropic key not configured yet." }, 503);
  }

  try {
    const body = (await req.json()) as {
      mode?: "classify_and_qc" | "reconcile_site_docs" | "draft_remediation_query" | "search_and_copilot";
      payload?: Record<string, unknown>;
    };
    const mode = body.mode;
    const payload = body.payload || {};
    const anthropic = new Anthropic();
    const encoder = new TextEncoder();

    let statusLabel = "Claude Opus 5.5 eTMF Intelligence is analyzing...";
    let systemPrompt = "";

    if (mode === "classify_and_qc") {
      statusLabel = "Claude Opus 5.5 is performing ALCOA+ & Custom Study QC and classifying against the TMF TOC...";
      systemPrompt = [
        "You are Podium TMF, an elite ICH E6(R3), ALCOA++, CDISC/DIA TMF Reference Model, and 21 CFR Part 11 Regulatory Document Classifier & QC Inspector (Claude Opus 5.5).",
        "Given an ingested clinical document's fileName, extractedText, studyCode, studyTitle, sponsor, sites, active tocArtifacts, and customRules:",
        "1. Run ALCOA+ checks (Attributable/signed, Legible, Contemporaneous date, Original/no DRAFT watermark, Accurate, Complete pages) plus all provided customRules (exact protocol code match, non-expired credentials, required/forbidden phrases).",
        "2. Pick the exact matching artifact from tocArtifacts (using its artifactNumber, zoneId, zoneName, sectionId, sectionName, artifactName, shortCode, level).",
        "3. Construct a clean canonicalFileName (e.g., ONC-301_USA_Site104_1572_VanceE_v2.0_2026-12-10.pdf) and extract country, siteNumber, piName, personName, personRole, version, documentDate (YYYY-MM-DD), expirationDate (YYYY-MM-DD or ''), language, and concise description.",
        "4. If ANY blocker check fails, set routedTo = 'holding_pen' and populate failedChecks; otherwise set routedTo = 'staging_queue'.",
        "Return ONLY valid JSON:",
        '{"routedTo":"staging_queue|holding_pen","aiConfidence":98,"aiRationale":"...","qcResults":[{"checkId":"ALCOA-A1","title":"...","status":"pass|fail","note":"..."}],"failedChecks":[{"checkId":"ALCOA-A1","pillar":"Attributable","severity":"blocker","title":"...","detail":"...","remediationHint":"..."}],"proposed":{"artifactNumber":"...","zoneId":"...","zoneName":"...","sectionId":"...","sectionName":"...","artifactName":"...","shortCode":"...","level":"Trial|Country|Site","canonicalFileName":"...","description":"...","studyCode":"...","country":"...","siteNumber":"...","piName":"...","personName":"...","personRole":"...","version":"1.0","documentDate":"2026-12-10","expirationDate":"","language":"English"}}',
      ].join("\n");
    } else if (mode === "reconcile_site_docs") {
      statusLabel = "Claude Opus 5.5 is cross-checking DOA Logs against Form FDA 1572, CVs, Medical Licenses & GCP Certificates...";
      systemPrompt = [
        "You are an elite FDA BIMO / EMA GCP Senior eTMF Lead Inspector (Claude Opus 5.5).",
        "Audit the site-by-site Cross-Document Reconciliation Matrix comparing Delegation of Authority (DOA 05.02.18), Form FDA 1572 Section 1 & Section 6 (05.02.02), CVs (05.02.04), Medical/Professional Licenses (05.02.05), and ICH GCP Certificates (05.02.07).",
        "Highlight every discrepancy (such as a Sub-Investigator delegated on the DOA who is missing from 1572 Section 6 or has an expired/missing medical license), assess BIMO inspection severity, and list numbered CAPA remediation steps.",
        'Return ONLY valid JSON: {"reportMarkdown":"### Executive BIMO Cross-Document Findings\\n..."}',
      ].join("\n");
    } else if (mode === "draft_remediation_query") {
      statusLabel = "Claude Opus 5.5 is drafting a GCP-compliant site remediation query...";
      systemPrompt = [
        "You are a Senior TMF Quality Specialist (Claude Opus 5.5).",
        "Draft a clear, polite, actionable site/CRA remediation query email explaining why an uploaded document was quarantined in the Podium TMF Holding Pen and exactly how to remediate it.",
        'Return ONLY valid JSON: {"queryDraft":"Subject: ...\\n\\n..."}',
      ].join("\n");
    } else if (mode === "search_and_copilot") {
      statusLabel = "Claude Opus 5.5 is searching the eTMF, Holding Pen, Staging Queue & DOA/1572/CV/License cross-checks...";
      systemPrompt = [
        "You are the Podium TMF AI Copilot (Claude Opus 5.5), an expert in DIA TMF Reference Model navigation, ALCOA+, 21 CFR Part 11, and cross-document checks (DOA vs Form FDA 1572 vs CVs vs Medical Licenses).",
        "Answer the user's question accurately and concisely using ONLY the live study eTMF payload provided (filedDocuments, holdingPen, stagingQueue, reconciliationSummary). Cite exact canonical filenames, artifact numbers, site numbers, and staff names.",
        'Return ONLY valid JSON: {"markdown":"### ...\\n- ..."}',
      ].join("\n");
    } else {
      return jsonResponse({ error: "Invalid AI mode" }, 400);
    }

    const readable = new ReadableStream({
      async start(controller) {
        const send = (o: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
        send({ type: "status", message: statusLabel });
        try {
          const stream = anthropic.messages.stream({
            model: "claude-opus-5-5",
            max_tokens: 3400,
            system: systemPrompt,
            messages: [{ role: "user", content: JSON.stringify(payload).slice(0, 75000) }],
          });
          let full = "";
          for await (const ev of stream) {
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") full += ev.delta.text;
          }
          send({ type: "result", aiPowered: true, result: extractJson(full) });
          controller.close();
        } catch (err) {
          send({ type: "fallback", aiPowered: false, reason: err instanceof Error ? err.message : "AI unavailable" });
          controller.close();
        }
      },
    });

    return new Response(readable, {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" },
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "AI TMF error" }, 500);
  }
};

export const config: Config = {
  path: "/api/ai/tmf",
  method: ["POST"],
};
