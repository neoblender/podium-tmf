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

interface PageImageInput {
  pageNumber: number;
  mediaType?: "image/jpeg" | "image/png" | "image/webp";
  base64: string;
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
      mode?:
        | "classify_and_qc"
        | "visual_pinpoint_and_ocr"
        | "reconcile_site_docs"
        | "draft_remediation_query"
        | "search_and_copilot";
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
        "Given an ingested clinical document's fileName, extractedText (and optional rendered page images if it is a scanned PDF), studyCode, studyTitle, sponsor, sites, active tocArtifacts, and customRules:",
        "1. If page images are attached, visually read all printed text, handwriting, wet-ink/electronic signatures, dates, and protocol headers directly from the page images before judging ALCOA+ legibility/attributability/contemporaneous checks.",
        "2. Run ALCOA+ checks (Attributable/signed, Legible, Contemporaneous date, Original/no DRAFT watermark, Accurate, Complete pages) plus all provided customRules (exact protocol code match, non-expired credentials, required/forbidden phrases).",
        "3. Pick the exact matching artifact from tocArtifacts (using its artifactNumber, zoneId, zoneName, sectionId, sectionName, artifactName, shortCode, level).",
        "4. Construct a clean canonicalFileName and extract country, siteNumber, piName, personName, personRole, version, documentDate (YYYY-MM-DD), expirationDate (YYYY-MM-DD or ''), language, and concise description.",
        "5. For EVERY failedChecks entry, also include:",
        "   - pageNumber (1-based integer where the issue appears or is expected),",
        "   - evidenceQuote (exact verbatim text snippet from the page showing the issue, e.g. 'ONC-999' or 'DRAFT', or '' if missing),",
        "   - expectedZone ('header' | 'body' | 'signature' | 'date_block' | 'footer' | 'full_page'),",
        "   - bbox (optional object {\"xPct\":number,\"yPct\":number,\"wPct\":number,\"hPct\":number} in 0-100 page percentage coordinates pinpointing the offending region or missing-element region when page images are provided).",
        "6. If ANY blocker check fails, set routedTo = 'holding_pen' and populate failedChecks; otherwise set routedTo = 'staging_queue'.",
        "Return ONLY valid JSON:",
        '{"routedTo":"staging_queue|holding_pen","aiConfidence":98,"aiRationale":"...","ocrTextFromVision":"...","qcResults":[{"checkId":"ALCOA-A1","title":"...","status":"pass|fail","note":"..."}],"failedChecks":[{"checkId":"ALCOA-A1","pillar":"Attributable","severity":"blocker","title":"...","detail":"...","remediationHint":"...","pageNumber":1,"evidenceQuote":"","expectedZone":"signature","bbox":{"xPct":10,"yPct":72,"wPct":80,"hPct":14}}],"proposed":{"artifactNumber":"...","zoneId":"...","zoneName":"...","sectionId":"...","sectionName":"...","artifactName":"...","shortCode":"...","level":"Trial|Country|Site","canonicalFileName":"...","description":"...","studyCode":"...","country":"...","siteNumber":"...","piName":"...","personName":"...","personRole":"...","version":"1.0","documentDate":"2026-12-10","expirationDate":"","language":"English"}}',
      ].join("\n");
    } else if (mode === "visual_pinpoint_and_ocr") {
      statusLabel = "Claude Opus 5.5 Vision is reading the document pages & locating exact bounding boxes for each QC finding...";
      systemPrompt = [
        "You are Podium TMF Visual QC Inspector (Claude Opus 5.5 Multimodal Vision).",
        "You are given rendered page image(s) of a clinical trial document along with its studyCode, fileName, and a list of flagged ALCOA+ / Study QC failedChecks.",
        "Your tasks:",
        "1. Visually read the page image(s) (including scanned text, handwriting, wet-ink signatures, stamps, checkboxes, and dates) and transcribe the key readable text into ocrExtractedText.",
        "2. For EACH check in failedChecks, return an exact bounding box in 0-100 percentage coordinates relative to that page's top-left corner (xPct, yPct, wPct, hPct):",
        "   - If the issue points to something visible on the page (e.g., an ambiguous/blank/wet signature block, an undated signature line, a wrong protocol number, a DRAFT stamp, an expired date, or low-contrast scanned area), place the box tightly around that exact visual region on the page.",
        "   - If the check is about a required element that is completely absent from the page (e.g., protocol number not present anywhere), place the box over the exact region where that element SHOULD appear (e.g., top header area for protocol ID, bottom signature area for missing signature) and set boxType = 'missing_zone'.",
        "   - Also note in visualObservation what you actually see inside that box (e.g., 'Handwritten signature visible at bottom-left, printed name reads Dr. E. Daniels, dated 14-Nov-2026' or 'Signature line is blank').",
        "Return ONLY valid JSON:",
        '{"ocrExtractedText":"...","visionSummary":"...","pinpoints":[{"checkId":"ALCOA-A1","pageNumber":1,"boxType":"exact_region|missing_zone","label":"Short 3-6 word box label","visualObservation":"What is visually seen in this box","xPct":12,"yPct":70,"wPct":76,"hPct":14}]}',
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

    // Build multimodal content blocks when pageImages are supplied
    const rawImages = Array.isArray(payload.pageImages) ? (payload.pageImages as PageImageInput[]) : [];
    const restPayload = { ...payload };
    delete restPayload.pageImages;

    const userContentBlocks: Array<Record<string, unknown>> = [];
    for (const img of rawImages.slice(0, 4)) {
      if (img && typeof img.base64 === "string" && img.base64.length > 100) {
        userContentBlocks.push({
          type: "text",
          text: `[Rendered Document Page ${Number(img.pageNumber || 1)}]`,
        });
        userContentBlocks.push({
          type: "image",
          source: {
            type: "base64",
            media_type: img.mediaType || "image/jpeg",
            data: img.base64,
          },
        });
      }
    }
    userContentBlocks.push({
      type: "text",
      text: JSON.stringify(restPayload).slice(0, 75000),
    });

    const readable = new ReadableStream({
      async start(controller) {
        const send = (o: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
        send({ type: "status", message: statusLabel });
        try {
          const stream = anthropic.messages.stream({
            model: "claude-opus-5-5",
            max_tokens: 3600,
            system: systemPrompt,
            messages: [
              {
                role: "user",
                content: userContentBlocks as unknown as Anthropic.MessageCreateParams["messages"][number]["content"],
              },
            ],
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
