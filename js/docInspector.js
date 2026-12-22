// ============================================================================
// Podium TMF by Cadence Clinical — Interactive Visual Document & QC Highlighter
// Renders real PDF binaries onto HTML5 <canvas> via PDF.js, extracts exact text
// coordinates (plus offscreen JPEG page rasterization for scanned KMBT/image PDFs),
// overlays interactive numbered ALCOA+ / Study Rule bounding boxes on each page,
// and integrates with Claude Opus 5.5 Multimodal Vision to pinpoint regions on scans.
// ============================================================================

(function () {
  'use strict';

  const PDFJS_CDN_MAIN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
  const PDFJS_CDN_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

  let _pdfJsPromise = null;

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function ensurePdfJsLoaded() {
    if (typeof window === 'undefined') return Promise.resolve(null);
    if (window.pdfjsLib) {
      if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_CDN_WORKER;
      }
      return Promise.resolve(window.pdfjsLib);
    }
    if (_pdfJsPromise) return _pdfJsPromise;

    _pdfJsPromise = new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
        resolve(null);
        return;
      }
      const script = document.createElement('script');
      script.src = PDFJS_CDN_MAIN;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        if (window.pdfjsLib) {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_CDN_WORKER;
          resolve(window.pdfjsLib);
        } else {
          resolve(null);
        }
      };
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
    return _pdfJsPromise;
  }

  // ==========================================================================
  // 1. INTAKE PDF TEXT + SCANNED PAGE IMAGE EXTRACTOR (FOR UPLOAD & HOT-FOLDERS)
  // ==========================================================================

  async function extractPdfTextAndScanImages(bytesUint8) {
    const pdfjs = await ensurePdfJsLoaded();
    if (!pdfjs || !bytesUint8 || bytesUint8.byteLength < 32) {
      return { text: '', isImageOnlyScan: false, pageCount: 0, pageImages: [] };
    }

    try {
      // Copy buffer because PDF.js worker transfers ArrayBuffer ownership
      const copy = new Uint8Array(bytesUint8.byteLength);
      copy.set(bytesUint8);
      const loadingTask = pdfjs.getDocument({ data: copy });
      const pdfDoc = await loadingTask.promise;
      const pageCount = pdfDoc.numPages || 1;
      const maxTextPages = Math.min(pageCount, 25);
      const pageTexts = [];
      let totalChars = 0;

      for (let p = 1; p <= maxTextPages; p++) {
        const page = await pdfDoc.getPage(p);
        const tc = await page.getTextContent();
        const strings = (tc.items || []).map((it) => String(it.str || '').trim()).filter(Boolean);
        const joined = strings.join(' ');
        totalChars += joined.replace(/\s+/g, '').length;
        if (joined) pageTexts.push(`[Page ${p}] ${joined}`);
      }

      const isImageOnlyScan = totalChars < 60;
      const pageImages = [];

      // When a PDF is an image-only scan (e.g. Konica Minolta KMBT_C250 scanner), rasterize key pages for Claude Vision!
      if (isImageOnlyScan && typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const pagesToRender = Array.from(new Set(
          pageCount <= 3
            ? Array.from({ length: pageCount }, (_, i) => i + 1)
            : [1, 2, pageCount]
        ));
        for (const pNum of pagesToRender) {
          try {
            const page = await pdfDoc.getPage(pNum);
            const baseVp = page.getViewport({ scale: 1 });
            const scale = Math.min(1.6, 1020 / Math.max(baseVp.width, 1));
            const vp = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(vp.width);
            canvas.height = Math.round(vp.height);
            const ctx = canvas.getContext('2d');
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
            const b64 = dataUrl.split(',')[1] || '';
            if (b64.length > 100) {
              pageImages.push({ pageNumber: pNum, mediaType: 'image/jpeg', base64: b64 });
            }
          } catch (_e) { /* skip page image error */ }
        }
      }

      return {
        text: pageTexts.join('\n').slice(0, 16000),
        isImageOnlyScan,
        pageCount,
        pageImages,
      };
    } catch (_err) {
      return { text: '', isImageOnlyScan: false, pageCount: 0, pageImages: [] };
    }
  }

  // ==========================================================================
  // 2. PRECISION BOUNDING-BOX LOCATOR (VISION + PDF.JS TEXT GEOMETRY + ZONES)
  // ==========================================================================

  // Group individual PDF.js text items into horizontal visual lines with normalized 0..100 % bounding boxes
  function extractPageTextLinesWithBoxes(textContent, viewport) {
    const rawBoxes = [];
    const items = (textContent && textContent.items) || [];
    const vpW = Math.max(1, viewport.width);
    const vpH = Math.max(1, viewport.height);

    items.forEach((it) => {
      const str = String(it.str || '');
      if (!str.trim()) return;
      // Transform PDF user-space [a, b, c, d, e, f] into viewport pixel coordinates
      const tx = window.pdfjsLib
        ? window.pdfjsLib.Util.transform(viewport.transform, it.transform)
        : [1, 0, 0, 1, 40, 40];
      const fontPx = Math.max(9, Math.hypot(tx[2], tx[3]) || (it.height ? it.height * viewport.scale : 12));
      const xPx = tx[4];
      const yPx = tx[5] - fontPx * 0.86; // baseline -> top of glyph
      const wPx = Math.max(12, (it.width ? it.width * viewport.scale : str.length * fontPx * 0.52));
      const hPx = fontPx * 1.18;

      rawBoxes.push({
        str,
        xPx,
        yPx,
        wPx,
        hPx,
      });
    });

    // Sort top-to-bottom, left-to-right and merge items on the same horizontal baseline (within 6px)
    rawBoxes.sort((a, b) => (Math.abs(a.yPx - b.yPx) > 6 ? a.yPx - b.yPx : a.xPx - b.xPx));
    const lines = [];
    rawBoxes.forEach((b) => {
      const last = lines[lines.length - 1];
      if (last && Math.abs(b.yPx - last.yPx) <= 6) {
        const rightEdge = Math.max(last.xPx + last.wPx, b.xPx + b.wPx);
        last.xPx = Math.min(last.xPx, b.xPx);
        last.wPx = rightEdge - last.xPx;
        last.yPx = Math.min(last.yPx, b.yPx);
        last.hPx = Math.max(last.hPx, b.hPx);
        last.text += ' ' + b.str.trim();
        last.spans.push(b);
      } else {
        lines.push({
          text: b.str.trim(),
          xPx: b.xPx,
          yPx: b.yPx,
          wPx: b.wPx,
          hPx: b.hPx,
          spans: [b],
        });
      }
    });

    return lines.map((ln) => {
      const padX = 1.4;
      const padY = 0.7;
      const xPct = Math.max(1, Math.min(95, (ln.xPx / vpW) * 100 - padX));
      const yPct = Math.max(1, Math.min(95, (ln.yPx / vpH) * 100 - padY));
      const wPct = Math.max(8, Math.min(98 - xPct, (ln.wPx / vpW) * 100 + padX * 2));
      const hPct = Math.max(2.6, Math.min(98 - yPct, (ln.hPx / vpH) * 100 + padY * 2));
      return {
        text: ln.text,
        textLower: ln.text.toLowerCase(),
        xPct: Math.round(xPct * 10) / 10,
        yPct: Math.round(yPct * 10) / 10,
        wPct: Math.round(wPct * 10) / 10,
        hPct: Math.round(hPct * 10) / 10,
      };
    });
  }

  function extractCandidateNeedlesFromCheck(fc) {
    const needles = [];
    if (fc.evidenceQuote && String(fc.evidenceQuote).trim().length >= 3) {
      needles.push(String(fc.evidenceQuote).trim());
    }
    const combined = `${fc.title || ''} ${fc.detail || ''}`;

    // Quoted phrases inside single or double quotes
    const quotedRe = /['"“”]([^'"“”]{3,48})['"“”]/g;
    let m;
    while ((m = quotedRe.exec(combined)) !== null) {
      const val = m[1].trim();
      if (!/^(signed|true|false|none|pass|fail)$/i.test(val)) needles.push(val);
    }

    // Bracketed markers like [UNSIGNED], [BLANK], [SIGNATURE BLOCK BLANK], [WRONG STUDY]
    const bracketRe = /\[([A-Za-z0-9 _–-]{3,40})\]/g;
    while ((m = bracketRe.exec(combined)) !== null) {
      needles.push(m[1].trim());
    }

    // Explicit protocol codes or dates like ONC-999, ONC-209, 30-SEP-2026, 2026-09-30
    const codeDateRe = /\b([A-Z]{2,6}[.-]\d{2,4}(?:[.-]\d{2,4})?|\d{1,2}-[A-Z]{3}-\d{4}|\d{4}-\d{2}-\d{2})\b/g;
    while ((m = codeDateRe.exec(combined)) !== null) {
      needles.push(m[1]);
    }

    return Array.from(new Set(needles.map((n) => n.toLowerCase()).filter((n) => n.length >= 3)));
  }

  function computeIssueBoxesForPages(pagesMeta, checks, cachedPinpoints) {
    const pageCount = Math.max(1, pagesMeta.length);
    const pinMap = new Map();
    (cachedPinpoints || []).forEach((p) => {
      if (p && p.checkId) pinMap.set(p.checkId, p);
    });

    const usedSlotsByPage = new Map(); // avoid exact overlap when multiple fallback zones hit same page

    return (checks || []).map((fc, idx) => {
      const num = idx + 1;
      const checkId = fc.checkId || `QC-${num}`;
      const severity = fc.severity === 'warning' ? 'warning' : (fc.status === 'pass' ? 'pass' : 'blocker');

      // 1. Check Claude Vision / Pre-computed bbox first!
      const pinned = pinMap.get(checkId) || (fc.bbox && typeof fc.bbox.xPct === 'number' ? { ...fc.bbox, pageNumber: fc.pageNumber || 1 } : null);
      if (pinned && typeof pinned.xPct === 'number') {
        const pNum = Math.min(pageCount, Math.max(1, Number(pinned.pageNumber) || 1));
        return {
          index: num,
          checkId,
          severity,
          title: fc.title || checkId,
          pillar: fc.pillar || 'ALCOA+',
          detail: fc.detail || fc.note || '',
          remediationHint: fc.remediationHint || '',
          visualObservation: pinned.visualObservation || '',
          pageNumber: pNum,
          boxType: pinned.boxType || 'vision_pinpoint',
          shortLabel: pinned.label || `#${num} ${checkId}`,
          xPct: Math.max(1, Math.min(92, Number(pinned.xPct))),
          yPct: Math.max(1, Math.min(92, Number(pinned.yPct))),
          wPct: Math.max(10, Math.min(96, Number(pinned.wPct))),
          hPct: Math.max(4, Math.min(45, Number(pinned.hPct))),
        };
      }

      // 2. Search exact PDF.js text-layer lines across pages
      const needles = extractCandidateNeedlesFromCheck(fc);
      for (const needle of needles) {
        for (const pm of pagesMeta) {
          const hit = pm.lines.find((ln) => ln.textLower.includes(needle));
          if (hit) {
            return {
              index: num,
              checkId,
              severity,
              title: fc.title || checkId,
              pillar: fc.pillar || 'ALCOA+',
              detail: fc.detail || fc.note || '',
              remediationHint: fc.remediationHint || '',
              visualObservation: `Matched on page: "${hit.text.slice(0, 90)}"`,
              pageNumber: pm.pageNumber,
              boxType: 'exact_text',
              shortLabel: `#${num} ${checkId}`,
              xPct: hit.xPct,
              yPct: hit.yPct,
              wPct: hit.wPct,
              hPct: Math.max(3.6, hit.hPct),
            };
          }
        }
      }

      // 3. Semantic Pillar Anchor Search on PDF text lines (e.g. Signature line, Expiration line, Protocol line)
      const hintBlob = `${checkId} ${fc.pillar || ''} ${fc.title || ''} ${fc.detail || ''} ${fc.expectedZone || ''}`.toLowerCase();
      const semanticRules = [
        {
          match: /contemp|expir|date|renew|alcoa-c/,
          preferLastPage: true,
          lineRe: /expiration|expires|valid|date|effective/,
        },
        {
          match: /attribut|sign|discloser|1572|authoriz|alcoa-a/,
          preferLastPage: true,
          lineRe: /signature|signed|signatory|investigator|discloser|printed name|\/s\/|unsigned/,
        },
        {
          match: /draft|watermark|enduring|original/,
          preferLastPage: false,
          lineRe: /draft|watermark|working copy|unverified|confidential/,
        },
        {
          match: /study|protocol|sponsor|st-01|title/,
          preferLastPage: false,
          lineRe: /protocol|study|sponsor|trial|indication/,
        },
        {
          match: /complet|page|missing/,
          preferLastPage: true,
          lineRe: /page\s+\d+|missing|total pages/,
        },
      ];

      for (const rule of semanticRules) {
        if (!rule.match.test(hintBlob)) continue;
        const orderedPages = rule.preferLastPage ? [...pagesMeta].reverse() : pagesMeta;
        for (const pm of orderedPages) {
          const hit = pm.lines.find((ln) => rule.lineRe.test(ln.textLower));
          if (hit) {
            return {
              index: num,
              checkId,
              severity,
              title: fc.title || checkId,
              pillar: fc.pillar || 'ALCOA+',
              detail: fc.detail || fc.note || '',
              remediationHint: fc.remediationHint || '',
              visualObservation: `Located target field: "${hit.text.slice(0, 90)}"`,
              pageNumber: pm.pageNumber,
              boxType: 'field_anchor',
              shortLabel: `#${num} ${checkId}`,
              xPct: hit.xPct,
              yPct: hit.yPct,
              wPct: Math.max(32, hit.wPct),
              hPct: Math.max(4.4, hit.hPct * 1.3),
            };
          }
        }
      }

      // 4. Anatomical Expected-Zone Callout (for image-only scans prior to Claude Vision, or completely missing elements!)
      let targetPage = 1;
      let zone = { xPct: 7, yPct: 14, wPct: 86, hPct: 10, label: 'Expected Header / Metadata Zone' };

      if (/image-only|ocr|legib|alcoa-l/i.test(hintBlob)) {
        targetPage = 1;
        zone = { xPct: 4, yPct: 2.5, wPct: 92, hPct: 8.5, label: 'Image-Only Scan (No OCR Layer)' };
      } else if (/contemp|date|expir|alcoa-c/i.test(hintBlob)) {
        targetPage = pageCount;
        zone = { xPct: 59, yPct: 71, wPct: 35, hPct: 14, label: 'Signature / Document Date Zone' };
      } else if (/attribut|sign|discloser|alcoa-a/i.test(hintBlob)) {
        targetPage = pageCount;
        zone = { xPct: 6, yPct: 71, wPct: 51, hPct: 14, label: 'Signature & Signer Identity Zone' };
      } else if (/study|protocol|st-01|sponsor/i.test(hintBlob)) {
        targetPage = 1;
        zone = { xPct: 6, yPct: 12.5, wPct: 88, hPct: 10.5, label: 'Expected Study / Protocol Header' };
      } else if (/complet|page|missing/i.test(hintBlob)) {
        targetPage = pageCount;
        zone = { xPct: 6, yPct: 87, wPct: 88, hPct: 9, label: 'Pagination / Completeness Footer' };
      } else {
        const slot = usedSlotsByPage.get(1) || 0;
        usedSlotsByPage.set(1, slot + 1);
        targetPage = 1;
        zone = {
          xPct: 7,
          yPct: Math.min(60, 25 + slot * 12),
          wPct: 86,
          hPct: 9.5,
          label: 'Flagged Document Region',
        };
      }

      // Stagger slightly if another fallback box already landed at the exact same (page, x, y)
      const colKey = `${targetPage}::${Math.round(zone.xPct)}::${Math.round(zone.yPct)}`;
      const dupCount = usedSlotsByPage.get(colKey) || 0;
      usedSlotsByPage.set(colKey, dupCount + 1);
      const finalYPct = Math.min(89, zone.yPct + dupCount * 11.5);

      return {
        index: num,
        checkId,
        severity,
        title: fc.title || checkId,
        pillar: fc.pillar || 'ALCOA+',
        detail: fc.detail || fc.note || '',
        remediationHint: fc.remediationHint || '',
        visualObservation: '',
        pageNumber: targetPage,
        boxType: 'missing_zone',
        shortLabel: `#${num} ${zone.label}`,
        xPct: zone.xPct,
        yPct: finalYPct,
        wPct: zone.wPct,
        hPct: zone.hPct,
      };
    });
  }

  // ==========================================================================
  // 3. INTERACTIVE SPLIT-SCREEN VISUAL DOCUMENT & QC INSPECTOR MODAL
  // ==========================================================================

  async function openVisualQcInspector(opts) {
    const {
      study,
      item,
      bucket, // 'holding' | 'staging'
      initialCheckIndex,
      onApplyVisionOcrAndReRunQc,
      onPersistStudy,
      showToast,
    } = opts;

    const checks = bucket === 'holding'
      ? (item.failedChecks || [])
      : (item.qcResults || []).slice(0, 6).map((q) => ({
          checkId: q.checkId,
          pillar: 'Verified',
          severity: 'pass',
          status: 'pass',
          title: q.title,
          detail: q.note || 'Passed ALCOA+ verification',
        }));

    const bd = document.getElementById('modalBackdrop');
    const dlg = document.getElementById('modalDialog');
    dlg.classList.add('modal-wide', 'modal-qc-inspector');
    bd.classList.remove('hidden');

    let zoomScale = 1.18;
    let showBoxes = true;
    let activeIdx = typeof initialCheckIndex === 'number' ? initialCheckIndex : (checks.length > 0 ? 1 : 0);
    let pagesMeta = []; // [{ pageNumber, lines, jpegBase64, wrapperEl, overlayEl }]
    let computedBoxes = [];
    let currentBytes = null;
    let currentMime = item.mimeType || 'application/pdf';
    let currentSourceTier = '';
    let isImageOnlyScan = false;
    let visionBusy = false;

    dlg.innerHTML = `
      <div class="modal-header" style="background:#0f172a;color:#fff;border-bottom:1px solid #1e293b">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span class="badge ${bucket === 'holding' ? 'badge-rose' : 'badge-emerald'}">${bucket === 'holding' ? `🛑 ${checks.length} QC ISSUE${checks.length === 1 ? '' : 'S'} HIGHLIGHTED` : '✓ ALCOA+ VERIFIED PREVIEW'}</span>
          <h3 style="color:#fff;margin:0;font-size:15.5px">📄 ${esc(item.originalFileName)}</h3>
          <span style="font-size:11.5px;color:#94a3b8;font-family:monospace">SHA-256: ${esc(String(item.sha256 || '').slice(0, 16))}…</span>
        </div>
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <button type="button" id="qcToggleBoxesBtn" class="btn btn-outline btn-sm" style="background:#1e293b;color:#e2e8f0;border-color:#334155">👁️ Hide Boxes</button>
          <button type="button" id="qcZoomOutBtn" class="btn btn-outline btn-sm" style="background:#1e293b;color:#e2e8f0;border-color:#334155">−</button>
          <span id="qcZoomLabel" style="font-size:11.8px;color:#cbd5e1;min-width:42px;text-align:center">100%</span>
          <button type="button" id="qcZoomInBtn" class="btn btn-outline btn-sm" style="background:#1e293b;color:#e2e8f0;border-color:#334155">+</button>
          <button type="button" id="qcVisionLocateBtn" class="btn btn-indigo-soft btn-sm" title="Use Claude Opus 5.5 Vision to visually read scanned pages & tighten issue boxes">✨ Claude Vision Pinpoint</button>
          <button type="button" id="qcAttachLocalPdfBtn" class="btn btn-outline btn-sm" style="background:#1e293b;color:#e2e8f0;border-color:#334155" title="Load or replace local PDF file">📎 Load Local File</button>
          <input type="file" id="qcLocalFilePicker" accept=".pdf,.png,.jpg,.jpeg" class="hidden" />
          <button type="button" id="qcDownloadPdfBtn" class="btn btn-outline btn-sm" style="background:#1e293b;color:#e2e8f0;border-color:#334155">⬇ PDF</button>
          <button type="button" id="qcCloseBtn" class="btn btn-primary btn-sm">✕ Close</button>
        </div>
      </div>

      <div id="qcVisionBanner" class="hidden" style="background:linear-gradient(90deg,#eef2ff,#f0fdfa);border-bottom:1px solid #c7d2fe;padding:8px 16px;font-size:12.2px;color:#1e1b4b;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"></div>

      <div class="qc-inspector-split">
        <!-- Left Interactive Issue Navigator -->
        <aside class="qc-inspector-sidebar">
          <div style="padding:12px 14px;border-bottom:1px solid #e2e8f0;background:#f8fafc">
            <strong style="font-size:12.8px;color:#0f172a">${bucket === 'holding' ? `🎯 Click Any Issue to Jump & Highlight (${checks.length})` : '✓ Verified Document Anchors'}</strong>
            <div id="qcDocMetaStatus" style="font-size:11.3px;color:#64748b;margin-top:3px">Loading WORM binary &amp; mapping coordinates…</div>
          </div>
          <div id="qcIssueRail" class="qc-issue-rail"></div>
        </aside>

        <!-- Right Multi-Page Canvas + SVG Bounding-Box Stage -->
        <div id="qcCanvasStage" class="qc-canvas-stage">
          <div style="color:#cbd5e1;padding:48px;text-align:center">Rendering document pages &amp; calculating QC issue coordinates…</div>
        </div>
      </div>
    `;

    const closeInspector = () => {
      dlg.classList.remove('modal-wide', 'modal-qc-inspector');
      bd.classList.add('hidden');
    };

    document.getElementById('qcCloseBtn').onclick = closeInspector;

    function renderOverlaysAndRail() {
      computedBoxes = computeIssueBoxesForPages(pagesMeta, checks, item.visualPinpoints);

      // Render Left Rail
      const rail = document.getElementById('qcIssueRail');
      if (rail) {
        rail.innerHTML = computedBoxes.length === 0
          ? `<div style="padding:20px;color:#64748b;font-size:12.5px">No flagged QC issues on this document.</div>`
          : computedBoxes.map((b) => {
              const isAct = b.index === activeIdx;
              const badgeCls = b.severity === 'pass' ? 'badge-emerald' : (b.severity === 'warning' ? 'badge-amber' : 'badge-rose');
              return `
                <div class="qc-rail-card ${isAct ? 'active' : ''} sev-${esc(b.severity)}" data-jump-box="${b.index}">
                  <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
                    <span class="badge ${badgeCls}">#${b.index} · ${esc(b.checkId)}</span>
                    <span class="badge badge-slate">Page ${b.pageNumber} · ${b.boxType === 'missing_zone' ? 'Expected Zone' : 'Pinpointed'}</span>
                  </div>
                  <div style="font-weight:700;font-size:12.5px;color:#0f172a">${esc(b.title)}</div>
                  <div style="font-size:11.6px;color:#475569;margin-top:3px">${esc(b.detail)}</div>
                  ${b.visualObservation ? `
                    <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;padding:5px 8px;margin-top:6px;font-size:11.2px;color:#1e3a8a">
                      <strong>👁️ Visual Scan Readout:</strong> ${esc(b.visualObservation)}
                    </div>
                  ` : ''}
                  ${b.remediationHint ? `
                    <div style="font-size:11.2px;color:#0f766e;margin-top:5px"><strong>💡 Fix:</strong> ${esc(b.remediationHint)}</div>
                  ` : ''}
                </div>
              `;
            }).join('');

        rail.querySelectorAll('[data-jump-box]').forEach((card) => {
          card.addEventListener('click', () => {
            activeIdx = Number(card.dataset.jumpBox);
            renderOverlaysAndRail();
            scrollToBox(activeIdx);
          });
        });
      }

      // Render Bounding Boxes onto Each Page's Overlay Layer
      pagesMeta.forEach((pm) => {
        if (!pm.overlayEl) return;
        if (!showBoxes) {
          pm.overlayEl.innerHTML = '';
          return;
        }
        const pageBoxes = computedBoxes.filter((b) => b.pageNumber === pm.pageNumber);
        pm.overlayEl.innerHTML = pageBoxes.map((b) => {
          const isAct = b.index === activeIdx;
          const isMissingZone = b.boxType === 'missing_zone';
          return `
            <div
              id="qc-box-el-${b.index}"
              class="qc-bbox sev-${esc(b.severity)} ${isMissingZone ? ' dashed-zone' : ''} ${isAct ? ' active-pulse' : ''}"
              data-click-box="${b.index}"
              style="left:${b.xPct}%;top:${b.yPct}%;width:${b.wPct}%;height:${b.hPct}%"
              title="${esc(`#${b.index} [${b.checkId}] ${b.title} — ${b.detail}`)}"
            >
              <div class="qc-bbox-tag sev-${esc(b.severity)}">
                <strong>#${b.index}</strong> ${esc(b.checkId)}${isMissingZone ? ' · Missing/Expected Here' : ''}
              </div>
              ${isAct ? `
                <div class="qc-bbox-popover">
                  <strong>[${esc(b.checkId)} · ${esc(b.pillar)}] ${esc(b.title)}</strong>
                  <div>${esc(b.visualObservation || b.detail)}</div>
                </div>
              ` : ''}
            </div>
          `;
        }).join('');

        pm.overlayEl.querySelectorAll('[data-click-box]').forEach((boxEl) => {
          boxEl.addEventListener('click', (e) => {
            e.stopPropagation();
            activeIdx = Number(boxEl.dataset.clickBox);
            renderOverlaysAndRail();
            const railCard = document.querySelector(`[data-jump-box="${activeIdx}"]`);
            if (railCard) railCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
        });
      });
    }

    function scrollToBox(boxIndex) {
      const boxEl = document.getElementById(`qc-box-el-${boxIndex}`);
      if (boxEl) {
        boxEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    async function runClaudeVisionPinpoint() {
      if (visionBusy || pagesMeta.length === 0) return;
      const imagesToSend = pagesMeta
        .filter((p) => p.jpegBase64 && p.jpegBase64.length > 100)
        .slice(0, 4)
        .map((p) => ({ pageNumber: p.pageNumber, mediaType: 'image/jpeg', base64: p.jpegBase64 }));

      if (imagesToSend.length === 0) {
        if (showToast) showToast('No rendered page images available for Vision analysis.', 'warning');
        return;
      }

      visionBusy = true;
      const vBtn = document.getElementById('qcVisionLocateBtn');
      const banner = document.getElementById('qcVisionBanner');
      if (vBtn) { vBtn.disabled = true; vBtn.textContent = '✨ Vision Analyzing…'; }
      if (banner) {
        banner.classList.remove('hidden');
        banner.innerHTML = `<span>✨ <strong>Claude Opus 5.5 Vision</strong> is visually reading ${imagesToSend.length} rendered page image(s) &amp; locking exact issue bounding boxes…</span>`;
      }

      try {
        const res = await window.TMF_API.callClaudeOpusTmf('visual_pinpoint_and_ocr', {
          studyCode: study.code,
          fileName: item.originalFileName,
          failedChecks: checks.map((c) => ({
            checkId: c.checkId,
            pillar: c.pillar,
            title: c.title,
            detail: c.detail,
          })),
          pageImages: imagesToSend,
        });

        if (res && Array.isArray(res.pinpoints) && res.pinpoints.length > 0) {
          item.visualPinpoints = res.pinpoints;
          if (res.ocrExtractedText) {
            item.visionOcrText = String(res.ocrExtractedText);
          }
          if (typeof onPersistStudy === 'function') {
            await onPersistStudy();
          }
          renderOverlaysAndRail();
          if (activeIdx) scrollToBox(activeIdx);

          if (banner) {
            banner.classList.remove('hidden');
            banner.innerHTML = `
              <div>
                <strong>✅ Claude Vision Pinpointed ${res.pinpoints.length} Issue Box${res.pinpoints.length === 1 ? '' : 'es'}!</strong>
                ${res.visionSummary ? `<span style="margin-left:6px;color:#334155">${esc(res.visionSummary)}</span>` : ''}
              </div>
              ${item.visionOcrText && bucket === 'holding' && typeof onApplyVisionOcrAndReRunQc === 'function' ? `
                <button type="button" id="btnApplyVisionOcrToItem" class="btn btn-emerald btn-sm">✓ Apply Vision OCR Text &amp; Re-Run ALCOA+ QC</button>
              ` : ''}
            `;
            document.getElementById('btnApplyVisionOcrToItem')?.addEventListener('click', async () => {
              closeInspector();
              await onApplyVisionOcrAndReRunQc(item.visionOcrText);
            });
          }
        } else if (banner) {
          banner.innerHTML = `<span>ℹ️ Using deterministic PDF coordinate &amp; form-zone boxes (configure <code>ANTHROPIC_API_KEY</code> on Netlify for live Claude Vision scan OCR).</span>`;
        }
      } catch (_e) {
        if (banner) banner.classList.add('hidden');
      } finally {
        visionBusy = false;
        if (vBtn) { vBtn.disabled = false; vBtn.textContent = '✨ Claude Vision Pinpoint'; }
      }
    }

    async function renderBytesIntoStage(bytesUint8, mimeType, sourceTier) {
      currentBytes = bytesUint8;
      currentMime = mimeType || 'application/pdf';
      currentSourceTier = sourceTier || 'worm_binary_vault';
      pagesMeta = [];

      const stage = document.getElementById('qcCanvasStage');
      const metaEl = document.getElementById('qcDocMetaStatus');
      const zoomLbl = document.getElementById('qcZoomLabel');
      if (zoomLbl) zoomLbl.textContent = `${Math.round((zoomScale / 1.18) * 100)}%`;
      if (!stage) return;
      stage.innerHTML = '';

      // Handle PNG / JPEG scanned single-page image uploads natively!
      const isRasterImage = /^image\/(png|jpeg|jpg|webp)/i.test(currentMime) || /\.(png|jpg|jpeg|webp)$/i.test(item.originalFileName || '');
      if (isRasterImage) {
        const blob = new Blob([bytesUint8], { type: currentMime || 'image/jpeg' });
        const imgUrl = URL.createObjectURL(blob);
        const pageWrap = document.createElement('div');
        pageWrap.className = 'qc-page-sheet';
        pageWrap.style.width = `${Math.round(720 * (zoomScale / 1.18))}px`;

        const img = document.createElement('img');
        img.src = imgUrl;
        img.style.width = '100%';
        img.style.display = 'block';

        const overlay = document.createElement('div');
        overlay.className = 'qc-page-overlay';
        pageWrap.appendChild(img);
        pageWrap.appendChild(overlay);
        stage.appendChild(pageWrap);

        // Convert bytes to base64 for Claude Vision
        let bin = '';
        for (let i = 0; i < bytesUint8.length; i++) bin += String.fromCharCode(bytesUint8[i]);
        const b64 = btoa(bin);
        isImageOnlyScan = true;
        pagesMeta.push({ pageNumber: 1, lines: [], jpegBase64: b64, wrapperEl: pageWrap, overlayEl: overlay });
        if (metaEl) metaEl.textContent = `1 scanned image page · Source: ${currentSourceTier}`;
        renderOverlaysAndRail();
        if (!item.visualPinpoints) runClaudeVisionPinpoint();
        return;
      }

      // Render PDF via Mozilla PDF.js onto <canvas> + SVG/HTML bounding-box overlay!
      const pdfjs = await ensurePdfJsLoaded();
      if (!pdfjs) {
        stage.innerHTML = `<div style="color:#fca5a5;padding:32px;text-align:center">PDF.js renderer could not be loaded from CDN. Click <strong>⬇ PDF</strong> above to view locally.</div>`;
        return;
      }

      try {
        const copy = new Uint8Array(bytesUint8.byteLength);
        copy.set(bytesUint8);
        const pdfDoc = await pdfjs.getDocument({ data: copy }).promise;
        const numPages = pdfDoc.numPages || 1;
        let totalTextChars = 0;
        const dpr = Math.min(2, window.devicePixelRatio || 1.5);

        for (let p = 1; p <= numPages; p++) {
          const page = await pdfDoc.getPage(p);
          const cssViewport = page.getViewport({ scale: zoomScale });
          const hiDpiViewport = page.getViewport({ scale: zoomScale * dpr });

          const pageHeader = document.createElement('div');
          pageHeader.className = 'qc-page-caption';
          pageHeader.textContent = `Page ${p} of ${numPages}`;
          stage.appendChild(pageHeader);

          const sheet = document.createElement('div');
          sheet.className = 'qc-page-sheet';
          sheet.style.width = `${Math.round(cssViewport.width)}px`;
          sheet.style.height = `${Math.round(cssViewport.height)}px`;

          const canvas = document.createElement('canvas');
          canvas.width = Math.round(hiDpiViewport.width);
          canvas.height = Math.round(hiDpiViewport.height);
          canvas.style.width = `${Math.round(cssViewport.width)}px`;
          canvas.style.height = `${Math.round(cssViewport.height)}px`;
          canvas.style.display = 'block';

          const overlay = document.createElement('div');
          overlay.className = 'qc-page-overlay';

          sheet.appendChild(canvas);
          sheet.appendChild(overlay);
          stage.appendChild(sheet);

          const ctx = canvas.getContext('2d');
          await page.render({ canvasContext: ctx, viewport: hiDpiViewport }).promise;

          const tc = await page.getTextContent();
          const lines = extractPageTextLinesWithBoxes(tc, cssViewport);
          lines.forEach((l) => { totalTextChars += l.text.replace(/\s+/g, '').length; });

          let jpegBase64 = '';
          if (p <= 3 || p === numPages) {
            try {
              jpegBase64 = (canvas.toDataURL('image/jpeg', 0.76).split(',')[1]) || '';
            } catch (_e) {}
          }

          pagesMeta.push({
            pageNumber: p,
            lines,
            jpegBase64,
            wrapperEl: sheet,
            overlayEl: overlay,
          });
        }

        isImageOnlyScan = totalTextChars < 60;
        const tierLabel = currentSourceTier === 'compiled_authoritative_pdf14'
          ? 'Synthesized Preview (Click "📎 Load Local File" if you have the raw scan locally)'
          : 'Original Uploaded WORM PDF';
        if (metaEl) {
          metaEl.textContent = `${numPages} page${numPages === 1 ? '' : 's'} · ${isImageOnlyScan ? '📷 Image-Only Scan' : '🔤 Digital Text Coordinates'} · ${tierLabel}`;
        }

        renderOverlaysAndRail();
        if (activeIdx) {
          setTimeout(() => scrollToBox(activeIdx), 90);
        }

        // Auto-invoke Claude Vision on image-only scanned PDFs (like KMBT_C250!) when no Vision boxes are cached yet!
        if (isImageOnlyScan && !item.visualPinpoints && currentSourceTier !== 'compiled_authoritative_pdf14') {
          runClaudeVisionPinpoint();
        }
      } catch (err) {
        stage.innerHTML = `<div style="color:#fca5a5;padding:32px;text-align:center">Could not render PDF stream (${esc(err.message || err)}). Click <strong>📎 Load Local File</strong> above to attach the original PDF.</div>`;
      }
    }

    // Wire toolbar controls
    document.getElementById('qcToggleBoxesBtn').onclick = () => {
      showBoxes = !showBoxes;
      document.getElementById('qcToggleBoxesBtn').textContent = showBoxes ? '👁️ Hide Boxes' : '👁️ Show Boxes';
      renderOverlaysAndRail();
    };
    document.getElementById('qcZoomInBtn').onclick = () => {
      zoomScale = Math.min(2.1, Math.round((zoomScale + 0.2) * 100) / 100);
      if (currentBytes) renderBytesIntoStage(currentBytes, currentMime, currentSourceTier);
    };
    document.getElementById('qcZoomOutBtn').onclick = () => {
      zoomScale = Math.max(0.75, Math.round((zoomScale - 0.2) * 100) / 100);
      if (currentBytes) renderBytesIntoStage(currentBytes, currentMime, currentSourceTier);
    };
    document.getElementById('qcVisionLocateBtn').onclick = () => runClaudeVisionPinpoint();

    document.getElementById('qcAttachLocalPdfBtn').onclick = () => {
      document.getElementById('qcLocalFilePicker')?.click();
    };
    document.getElementById('qcLocalFilePicker').onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const bytes = new Uint8Array(await f.arrayBuffer());
      // Persist into WORM store so future clicks load automatically!
      if (window.TMF_VAULT_ENGINE) {
        const stored = await window.TMF_VAULT_ENGINE.storeBinaryWorm({
          studyCode: study.code,
          fileName: f.name,
          mimeType: f.type || 'application/pdf',
          bytesUint8: bytes,
          blinding: (item.proposed && item.proposed.blindingAccess) || 'blinded',
        });
        item.sha256 = stored.sha256;
        item.binaryStored = true;
        item.mimeType = f.type || 'application/pdf';
        delete item.visualPinpoints;
        if (typeof onPersistStudy === 'function') await onPersistStudy();
      }
      await renderBytesIntoStage(bytes, f.type || 'application/pdf', 'worm_binary_vault');
    };

    document.getElementById('qcDownloadPdfBtn').onclick = () => {
      if (!currentBytes) return;
      const blob = new Blob([currentBytes], { type: currentMime || 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = item.originalFileName || 'document.pdf';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 300);
    };

    // Fetch original WORM binary from IndexedDB or Netlify Blobs (or fallback to synthesized PDF)
    const fetched = await window.TMF_VAULT_ENGINE.fetchOrSynthesizeDocumentBytes(item, study);
    await renderBytesIntoStage(fetched.bytes, fetched.mimeType, fetched.source);
  }

  window.TMF_DOC_INSPECTOR = {
    ensurePdfJsLoaded,
    extractPdfTextAndScanImages,
    computeIssueBoxesForPages,
    openVisualQcInspector,
  };
})();
