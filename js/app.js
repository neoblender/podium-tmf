// ============================================================================
// Podium TMF by Cadence Clinical — Front-End Application Controller
// Views: ALCOA+ Intake & Rules | Remediation Holding Pen | Ready Staging Queue
//        Cross-Doc Check (DOA/1572/CV/License) | eTMF Cabinet & Custom TOC
//        Claude Opus 5.5 Search & Copilot | 21 CFR Part 11 Audit Trail
// ============================================================================

(function () {
  'use strict';

  const VIEW_HEADERS = {
    intake: {
      title: 'ALCOA+ Document Intake & Quality Rules Engine',
      sub: 'Ingest trial or site documents, enforce configurable ALCOA+ & study-specific checks, and auto-triage exceptions vs. QC-passed packages.',
    },
    holding: {
      title: 'Remediation Holding Pen (QC Exceptions)',
      sub: 'Inspect documents quarantined by ALCOA+ or study rules, dispatch site/CRA queries, upload remediated fixes, or execute Part 11 QA overrides.',
    },
    staging: {
      title: 'Ready to Be Processed — AI TMF Classification & Metadata Queue',
      sub: 'Review AI-proposed DIA/Custom TOC Artifact #, canonical filename, and metadata — accept in 1 click or amend any field with full Part 11 audit diffs.',
    },
    reconcile: {
      title: 'Cross-Document Regulatory Reconciliation (DOA ↔ 1572 ↔ CV ↔ Medical License)',
      sub: 'Continuously cross-check site Delegation Logs against Form FDA 1572 Section 1/6, CVs, Medical/Professional Licenses, and GCP Certificates.',
    },
    cabinet: {
      title: 'Mirrored Veeva Vault eTMF Filing Ledger & WORM Audit Repository',
      sub: 'Every QC-passed, Part 11 approved record filed into Veeva Vault via MCP — preserving Veeva Document #, taxonomy receipt, WORM PDF preview, and end-to-end audit provenance.',
    },
    edl: {
      title: 'Mirrored Veeva Expected Document List (EDL) & Live TMF Health',
      sub: 'Auto-generated Trial, Country & Site placeholders mirrored from your Veeva Index with % Completeness, Contemporaneous Timeliness, and First-Time ALCOA+ Pass Rate.',
    },
    inspector: {
      title: 'FDA / EMA Regulatory Inspector Room, Unblinded Firewall & CSA Validation',
      sub: 'Enforce Blinded vs. Unblinded security isolation, issue time-boxed Read-Only BIMO Inspector Passes, and execute live FDA CSA (IQ/OQ/PQ) validation tests.',
    },
    veeva: {
      title: 'Veeva Vault Configuration, Index Mirroring & Remote MCP Filing Connector (/mcp)',
      sub: 'Mirror your study\'s Veeva Vault index (Type > Subtype > Classification), configure automated MCP filing upon Part 11 sign-off, and manage Streamable HTTP /mcp keys.',
    },
    copilot: {
      title: 'Claude Opus 5.5 — Semantic TMF Search & Cross-Document Intelligence',
      sub: 'Search across filed records, staging items, and holding-pen exceptions or ask Claude Opus 5.5 to audit DOA, 1572, CV, and license alignment.',
    },
    audit: {
      title: '21 CFR Part 11 Immutable Audit Trail & Electronic Signatures',
      sub: 'Inspection-ready chronological log of SHA-256 document hashes, field-level AI-to-human metadata diffs, remediations, and §11.200 signatures.',
    },
  };

  const state = {
    mode: 'local',
    user: null,
    needsSetup: false,
    studies: [],
    activeStudyId: null,
    currentView: 'intake',
    selectedHoldingId: null,
    selectedStagingId: null,
    stagingDraft: null, // live editable copy of selected staging item's proposed metadata
    reconcileSiteFilter: 'ALL',
    reconcileAiReport: '',
    reconcileAiBusy: false,
    cabinetZoneFilter: 'ALL',
    cabinetLevelFilter: 'ALL',
    cabinetSiteFilter: 'ALL',
    cabinetExpiryFilter: 'ALL',
    cabinetLifecycleFilter: 'ALL',
    cabinetSearch: '',
    edlStatusFilter: 'ALL',
    edlLevelFilter: 'ALL',
    edlSiteFilter: 'ALL',
    blindingClearance: 'unblinded', // 'unblinded' | 'blinded'
    activeInspectorPass: null,      // when set, enforces strict read-only scoped Inspector Room mode
    csaReport: null,
    activePdfObjectUrl: null,
    auditSearch: '',
    auditActionFilter: 'ALL',
    copilotMessages: [],
    copilotBusy: false,
    veevaVqlText: '',
    veevaVqlResults: null,
    mcpKeys: null,
    newMcpKeyPlaintext: '',
  };

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatSimpleMarkdown(md) {
    return esc(md)
      .replace(/^### (.*)$/gm, '<h4 style="margin:8px 0 6px;font-size:14px;color:#0f172a">$1</h4>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>')
      .replace(/`([^`]+)`/g, '<code style="background:#e2e8f0;padding:1px 5px;border-radius:4px;font-size:11.5px">$1</code>')
      .replace(/\n/g, '<br/>');
  }

  function showToast(msg, type) {
    const host = document.getElementById('toastHost');
    if (!host) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => { if (el.parentNode) el.remove(); }, 4200);
  }

  function openModal(html, opts) {
    const bd = document.getElementById('modalBackdrop');
    const dlg = document.getElementById('modalDialog');
    dlg.classList.remove('modal-qc-inspector');
    dlg.classList.toggle('modal-wide', Boolean(opts && opts.wide));
    dlg.innerHTML = html;
    bd.classList.remove('hidden');
  }

  function closeModal() {
    if (state.activePdfObjectUrl) {
      try { URL.revokeObjectURL(state.activePdfObjectUrl); } catch (_e) {}
      state.activePdfObjectUrl = null;
    }
    const dlg = document.getElementById('modalDialog');
    if (dlg) dlg.classList.remove('modal-qc-inspector', 'modal-wide');
    document.getElementById('modalBackdrop').classList.add('hidden');
  }

  function isInspectorReadOnly() {
    return Boolean(state.activeInspectorPass) || (state.user && state.user.role === 'read_only');
  }

  function canViewUnblindedRecords() {
    if (state.activeInspectorPass) return Boolean(state.activeInspectorPass.allowUnblinded);
    return state.blindingClearance === 'unblinded';
  }

  function assertWritable() {
    if (isInspectorReadOnly()) {
      showToast('👁️ Regulatory Inspector Room is strictly Read-Only (21 CFR Part 11). Exit Inspector View to make changes.', 'warning');
      return false;
    }
    return true;
  }

  function getActiveStudy() {
    let st = state.studies.find((s) => s.id === state.activeStudyId);
    if (!st && state.studies.length > 0) {
      st = state.studies[0];
      state.activeStudyId = st.id;
    }
    return st || null;
  }

  async function persistActiveStudy() {
    const st = getActiveStudy();
    if (!st) return;
    try {
      await window.TMF_API.saveStudy(st, state.studies);
    } catch (err) {
      showToast(err.message || 'Could not save study state.', 'error');
    }
  }

  function appendAuditEvent(study, evt) {
    if (!Array.isArray(study.auditTrail)) study.auditTrail = [];
    const u = state.user || { firstName: 'TMF', lastName: 'User', email: 'user@cadenceclinical.com', functionalTitle: 'TMF Reviewer' };
    study.auditTrail.unshift({
      id: 'aud-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      timestampUtc: new Date().toISOString(),
      actorName: evt.actorName || `${u.firstName} ${u.lastName}`.trim(),
      actorEmail: evt.actorEmail || u.email,
      actorRole: evt.actorRole || u.functionalTitle || u.role || 'TMF Specialist',
      action: evt.action,
      targetName: evt.targetName || '',
      artifactNumber: evt.artifactNumber || '',
      summary: evt.summary || '',
      sha256: evt.sha256 || '',
      signatureMeaning: evt.signatureMeaning || '',
      changes: Array.isArray(evt.changes) ? evt.changes : [],
    });
  }

  // ==========================================================================
  // FILE TEXT EXTRACTION & LIVE DOCUMENT INGESTION
  // ==========================================================================

  async function extractReadableTextFromFile(file) {
    const name = file.name || 'document.pdf';
    const low = name.toLowerCase();
    try {
      if (low.endsWith('.txt') || low.endsWith('.csv') || low.endsWith('.json') || low.endsWith('.md')) {
        return await file.text();
      }
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);

      // 1. For PDFs, use Mozilla PDF.js to decompress digital text streams AND rasterize image-only scans for Claude Vision!
      if (low.endsWith('.pdf') && window.TMF_DOC_INSPECTOR) {
        const pdfRes = await window.TMF_DOC_INSPECTOR.extractPdfTextAndScanImages(bytes);
        if (pdfRes.pageImages && pdfRes.pageImages.length > 0) {
          file._extractedPageImages = pdfRes.pageImages;
        }
        if (pdfRes.text && pdfRes.text.trim().length > 40) {
          return pdfRes.text;
        }
      }

      // 2. For PNG / JPEG single-page scans, attach base64 image directly for Claude Vision
      if (/\.(png|jpg|jpeg|webp)$/i.test(low)) {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        file._extractedPageImages = [{
          pageNumber: 1,
          mediaType: file.type || (low.endsWith('.png') ? 'image/png' : 'image/jpeg'),
          base64: btoa(bin),
        }];
      }

      const latin = new TextDecoder('latin1').decode(bytes.slice(0, 260000));
      // Pull printable ASCII sequences from PDF / DOCX streams
      const chunks = latin.match(/[A-Za-z0-9.,:;()/#@&'"_\-\s]{6,}/g) || [];
      const cleaned = chunks
        .map((c) => c.trim())
        .filter((c) => /[A-Za-z]{3,}/.test(c) && !/^(obj|endobj|stream|endstream|xref|FlateDecode)$/i.test(c))
        .slice(0, 180)
        .join(' ');
      return cleaned.length > 40 ? cleaned.slice(0, 12000) : `Uploaded binary file: ${name} (${Math.round(file.size / 1024)} KB).`;
    } catch (_e) {
      return `Uploaded file: ${name}`;
    }
  }

  async function ingestDocumentPayload(fileName, contentText, fileSizeKb, ingestedByLabel, rawOpts) {
    if (!assertWritable()) return;
    const opts = rawOpts || {};
    const study = opts.targetStudy || getActiveStudy();
    if (!study) return;

    if (!opts.silentBackground) {
      showToast(`Locking WORM SHA-256 & running ALCOA+ QC on ${fileName}...`);
    }
    let sha256 = opts.precomputedSha256 || '';
    let binaryStored = false;
    let mimeType = opts.mimeType || 'application/pdf';
    const pathContext = opts.relativePath && opts.relativePath !== fileName ? `[Folder Path: ${opts.relativePath}]\n` : '';
    const effectiveText = `${pathContext}${contentText}`;
    const inferredBlinding = opts.blindingAccess || (/\bunblinded\b|randomization\s+seed|kit\s+dispensing|kit\s+allocation/i.test(`${fileName} ${effectiveText}`) ? 'unblinded' : 'blinded');

    if (opts.bytesUint8 && window.TMF_VAULT_ENGINE) {
      const wormRes = await window.TMF_VAULT_ENGINE.storeBinaryWorm({
        studyCode: study.code,
        fileName,
        mimeType,
        bytesUint8: opts.bytesUint8,
        blinding: inferredBlinding,
      });
      sha256 = wormRes.sha256;
      binaryStored = true;
    } else if (!sha256) {
      sha256 = await window.TMF_API.sha256Hex(`${fileName}::${effectiveText}`);
    }

    // Try Claude Opus 5.5 live classification + QC first, with deterministic fallback
    let analysis = await window.TMF_API.callClaudeOpusTmf('classify_and_qc', {
      studyCode: study.code,
      studyTitle: study.title,
      sponsor: study.sponsor,
      sites: study.sites,
      tocArtifacts: (study.tocArtifacts || []).map((a) => ({
        artifactNumber: a.artifactNumber,
        zoneId: a.zoneId,
        zoneName: a.zoneName,
        sectionId: a.sectionId,
        sectionName: a.sectionName,
        artifactName: a.artifactName,
        shortCode: a.shortCode,
        level: a.level,
      })),
      customRules: (study.customRules || []).filter((r) => r.enabled !== false),
      fileName: opts.relativePath || fileName,
      extractedText: effectiveText.slice(0, 14000),
      pageImages: Array.isArray(opts.pageImages) ? opts.pageImages : undefined,
    });

    if (!analysis || !analysis.proposed) {
      analysis = window.TMF_API.runDeterministicClassifyAndQc(study, opts.relativePath || fileName, effectiveText, sha256);
    } else {
      analysis.sha256 = sha256;
      if (analysis.ocrTextFromVision && String(analysis.ocrTextFromVision).trim().length > 20) {
        contentText = String(analysis.ocrTextFromVision).trim();
      }
    }
    analysis.proposed.blindingAccess = inferredBlinding;
    if (opts.presetOverrides) {
      Object.assign(analysis.proposed, opts.presetOverrides);
    }

    const nowUtc = new Date().toISOString();
    const actorLabel = ingestedByLabel || `${state.user.firstName} ${state.user.lastName}`.trim();

    if (analysis.routedTo === 'holding_pen') {
      const holdItem = {
        id: 'hld-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
        ingestedAtUtc: nowUtc,
        ingestedBy: actorLabel,
        originalFileName: fileName,
        sourcePath: opts.relativePath || '',
        fileSizeKb: fileSizeKb || Math.max(48, Math.round(contentText.length / 8)),
        sha256,
        binaryStored,
        mimeType,
        remediationStatus: 'Awaiting Site Fix',
        assignedOwner: analysis.proposed.piName || 'TMF Quality Queue',
        queryNote: '',
        extractedText: contentText,
        failedChecks: analysis.failedChecks || [],
        proposed: analysis.proposed,
      };
      study.holdingPen.unshift(holdItem);
      state.selectedHoldingId = holdItem.id;

      appendAuditEvent(study, {
        actorName: opts.silentBackground ? `Hot-Folder Auto-Watch (${actorLabel})` : 'Podium TMF ALCOA+ Engine (Claude Opus 5.5)',
        actorEmail: 'system-qc@cadenceclinical.com',
        actorRole: 'Automated ALCOA+ & Study Rule Gate',
        action: opts.silentBackground ? 'HOT_FOLDER_AUTO_INGESTED' : 'ROUTED_TO_HOLDING_PEN',
        targetName: fileName,
        artifactNumber: analysis.proposed.artifactNumber,
        summary: `${opts.silentBackground ? `[Auto-Watched] ` : ''}Quarantined in Holding Pen (${holdItem.failedChecks.length} failed check(s): ${holdItem.failedChecks.map((f) => f.checkId).join(', ')}).`,
        sha256,
      });

      await persistActiveStudy();
      if (!opts.silentBackground) {
        state.currentView = 'holding';
      }
      renderAll();
      showToast(`🛑 ${opts.silentBackground ? 'Watched Folder Auto-Ingest' : 'QC Exception'}: ${fileName} → Holding Pen (${holdItem.failedChecks.length} issue${holdItem.failedChecks.length === 1 ? '' : 's'}).`, 'warning');
    } else {
      const stgItem = {
        id: 'stg-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
        ingestedAtUtc: nowUtc,
        ingestedBy: actorLabel,
        originalFileName: fileName,
        sourcePath: opts.relativePath || '',
        fileSizeKb: fileSizeKb || Math.max(64, Math.round(contentText.length / 8)),
        sha256,
        binaryStored,
        mimeType,
        aiConfidence: analysis.aiConfidence || 97,
        aiRationale: analysis.aiRationale || 'Classified via DIA/Custom TMF Reference Model & passed all active ALCOA+ checks.',
        extractedText: contentText,
        qcResults: analysis.qcResults || [],
        proposed: analysis.proposed,
      };
      study.stagingQueue.unshift(stgItem);
      state.selectedStagingId = stgItem.id;
      if (!opts.silentBackground || !state.stagingDraft) {
        state.stagingDraft = JSON.parse(JSON.stringify(stgItem.proposed));
      }

      appendAuditEvent(study, {
        actorName: opts.silentBackground ? `Hot-Folder Auto-Watch (${actorLabel})` : 'Podium TMF ALCOA+ Engine (Claude Opus 5.5)',
        actorEmail: 'system-qc@cadenceclinical.com',
        actorRole: 'Automated ALCOA+ & Study Rule Gate',
        action: opts.silentBackground ? 'HOT_FOLDER_AUTO_INGESTED' : 'QUEUED_READY_TO_PROCESS',
        targetName: fileName,
        artifactNumber: stgItem.proposed.artifactNumber,
        summary: `${opts.silentBackground ? `[Auto-Watched] ` : ''}Passed all ALCOA+ & Custom Study checks (${stgItem.aiConfidence}% confidence → ${stgItem.proposed.artifactNumber} ${stgItem.proposed.artifactName}).`,
        sha256,
      });

      await persistActiveStudy();
      if (!opts.silentBackground) {
        state.currentView = 'staging';
      }
      renderAll();
      showToast(`✅ ${opts.silentBackground ? 'Watched Folder Auto-Ingest' : 'ALCOA+ Passed'}: ${fileName} → Ready to Be Processed (${stgItem.proposed.artifactNumber}).`);
    }
  }

  async function handleFileListUpload(fileList, presetOverrides) {
    if (!assertWritable()) return;
    const files = Array.from(fileList || []);
    for (const f of files) {
      const text = await extractReadableTextFromFile(f);
      let bytesUint8 = null;
      try {
        bytesUint8 = new Uint8Array(await f.arrayBuffer());
      } catch (_e) { /* fallback */ }
      await ingestDocumentPayload(f.name, text, Math.max(12, Math.round(f.size / 1024)), undefined, {
        bytesUint8,
        mimeType: f.type || (f.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream'),
        presetOverrides,
        pageImages: f._extractedPageImages,
      });
    }
  }

  // ==========================================================================
  // SHELL & NAVIGATION RENDERING
  // ==========================================================================

  function renderSidebarAndHeader() {
    const study = getActiveStudy();
    const u = state.user;

    document.getElementById('modeBadge').textContent =
      window.TMF_API.getMode() === 'netlify' ? '☁ Cloud DB' : 'Local Preview';

    if (u) {
      const initials = ((u.firstName || 'U')[0] + (u.lastName || '')[0]).toUpperCase();
      document.getElementById('userAvatar').textContent = initials;
      document.getElementById('userName').textContent = `${u.firstName} ${u.lastName}`.trim();
      document.getElementById('userRole').textContent = u.functionalTitle || u.role || 'TMF Specialist';
      document.getElementById('sidebarAdminLink').classList.toggle('hidden', u.role !== 'admin');
    }

    const sel = document.getElementById('studySelect');
    sel.innerHTML = state.studies.map((s) =>
      `<option value="${esc(s.id)}" ${s.id === (study && study.id) ? 'selected' : ''}>${esc(s.code)} — ${esc(s.shortTitle || s.title)}</option>`
    ).join('');

    if (study) {
      document.getElementById('studyMetaStrip').innerHTML =
        `<div><strong>${esc(study.sponsor)}</strong> · ${esc(study.phase)}</div>` +
        `<div>TOC: ${esc(study.tocName || 'DIA v3.3.1')} (${(study.tocArtifacts || []).length} artifacts)</div>`;
      document.getElementById('topbarStudyChip').textContent = study.code;

      const activeRulesCount =
        (study.alcoaChecks || []).filter((c) => c.enabled !== false).length +
        (study.customRules || []).filter((r) => r.enabled !== false).length;
      document.getElementById('badgeRulesCount').textContent = String(activeRulesCount);
      document.getElementById('badgeHoldingCount').textContent = String((study.holdingPen || []).length);
      document.getElementById('badgeStagingCount').textContent = String((study.stagingQueue || []).length);
      document.getElementById('badgeCabinetCount').textContent = String((study.filedDocuments || []).length);
      if (window.TMF_VAULT_ENGINE) {
        const edl = window.TMF_VAULT_ENGINE.computeStudyEdlAndHealth(study);
        const edlBadge = document.getElementById('badgeEdlPct');
        if (edlBadge) edlBadge.textContent = `${edl.completenessPct}%`;
      }
      const veevaMode = isVeevaMirroredMode(study);
      const totalFiled = (study.filedDocuments || []).length;
      const veevaSyncedCount = (study.filedDocuments || []).filter((d) => d.veevaVaultSync && d.veevaVaultSync.synced).length;
      const veevaBadgeEl = document.getElementById('badgeVeevaCount');
      if (veevaBadgeEl) {
        veevaBadgeEl.textContent = veevaMode ? `${veevaSyncedCount}/${totalFiled}` : 'Opt';
        veevaBadgeEl.className = 'nav-count ' + (veevaMode ? (veevaSyncedCount === totalFiled ? 'nav-count-emerald' : 'nav-count-amber') : '');
      }
      const navCabTitle = document.getElementById('navCabinetTitle');
      const navCabSub = document.getElementById('navCabinetSub');
      if (navCabTitle && navCabSub) {
        navCabTitle.textContent = veevaMode ? 'Mirrored Veeva Ledger' : 'Authoritative eTMF Vault';
        navCabSub.textContent = veevaMode ? 'Veeva Receipts, PDFs & Lineage' : 'WORM PDFs, Lineage & DIA TOC';
      }
      const topTocBtn = document.getElementById('btnTopCustomizeToc');
      if (topTocBtn) {
        topTocBtn.textContent = veevaMode ? '🔌 Mirror Veeva Index' : '⚙️ Custom TOC';
      }
      document.getElementById('badgeAuditCount').textContent = String((study.auditTrail || []).length);

      const matrix = window.TMF_API.computeSiteReconciliationMatrix(study);
      const totalGaps = matrix.reduce((acc, s) => acc + s.criticalCount + s.warningCount, 0);
      document.getElementById('badgeReconcileGaps').textContent = String(totalGaps);
    }

    // Live Hot-Folder Watch Badge in Topbar
    const watchBadge = document.getElementById('topbarWatchBadge');
    const watchText = document.getElementById('topbarWatchText');
    if (watchBadge && watchText && study && window.TMF_FOLDER_WATCHER) {
      const ws = window.TMF_FOLDER_WATCHER.getRuntimeStatus(study);
      const labels = [];
      if (ws.localWatching) labels.push(`📂 ${ws.localFolderName}`);
      if (ws.cloudWatching) labels.push(ws.cloudProvider === 'google_drive' ? '☁️ GDrive' : '☁️ SharePoint');
      if (labels.length > 0) {
        watchBadge.classList.remove('hidden');
        watchText.textContent = `Auto-Watching: ${labels.join(' + ')}`;
      } else {
        watchBadge.classList.add('hidden');
      }
    }

    // Blinding Clearance & Inspector Banner UI
    const blindBtn = document.getElementById('btnToggleBlinding');
    if (blindBtn) {
      const unb = canViewUnblindedRecords();
      blindBtn.textContent = unb ? '🔓 Clearance: Unblinded' : '🔒 Clearance: Blinded Team';
      blindBtn.className = unb ? 'btn btn-outline btn-sm' : 'btn btn-rose-soft btn-sm';
    }
    const inspBanner = document.getElementById('inspectorModeBanner');
    if (inspBanner) {
      if (state.activeInspectorPass) {
        inspBanner.classList.remove('hidden');
        document.getElementById('inspectorBannerDetail').textContent =
          `Auditor: ${state.activeInspectorPass.inspectorName} (${state.activeInspectorPass.agency}) · Zones: ${state.activeInspectorPass.allowedZones.join(', ')} · Sites: ${state.activeInspectorPass.allowedSites} · ${state.activeInspectorPass.allowUnblinded ? 'Unblinded Permitted' : 'Unblinded Firewalled'}`;
      } else {
        inspBanner.classList.add('hidden');
      }
    }

    const hdr = VIEW_HEADERS[state.currentView] || VIEW_HEADERS.intake;
    document.getElementById('viewTitle').textContent = hdr.title;
    document.getElementById('viewSubtitle').textContent = hdr.sub;

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.currentView);
    });
  }

  function renderAll() {
    renderSidebarAndHeader();
    const root = document.getElementById('workspaceRoot');
    const study = getActiveStudy();
    if (!study) {
      root.innerHTML = `<div class="card"><div class="card-body">No studies available. Click <strong>+ New Study</strong> in the sidebar.</div></div>`;
      return;
    }

    if (state.currentView === 'intake') renderIntakeView(root, study);
    else if (state.currentView === 'holding') renderHoldingPenView(root, study);
    else if (state.currentView === 'staging') renderStagingQueueView(root, study);
    else if (state.currentView === 'edl') renderEdlHealthView(root, study);
    else if (state.currentView === 'reconcile') renderReconcileView(root, study);
    else if (state.currentView === 'cabinet') renderCabinetView(root, study);
    else if (state.currentView === 'inspector') renderInspectorAndCsaView(root, study);
    else if (state.currentView === 'veeva') renderVeevaMcpView(root, study);
    else if (state.currentView === 'copilot') renderCopilotView(root, study);
    else if (state.currentView === 'audit') renderAuditTrailView(root, study);
  }

  // ==========================================================================
  // VIEW 1: ALCOA+ DOCUMENT INTAKE & CONFIGURABLE QUALITY RULES
  // ==========================================================================

  function renderIntakeView(root, study) {
    const alcoa = study.alcoaChecks || [];
    const custom = study.customRules || [];
    const matrix = window.TMF_API.computeSiteReconciliationMatrix(study);
    const critGaps = matrix.reduce((a, s) => a + s.criticalCount, 0);

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-teal">
          <div class="kpi-label">Active QC Checks</div>
          <div class="kpi-val">${alcoa.filter((c) => c.enabled !== false).length + custom.filter((r) => r.enabled !== false).length}</div>
          <div class="kpi-sub">${alcoa.filter((c) => c.enabled !== false).length} ALCOA+ · ${custom.filter((r) => r.enabled !== false).length} Study Custom</div>
        </div>
        <div class="kpi-card accent-rose" style="cursor:pointer" data-jump-view="holding">
          <div class="kpi-label">Holding Pen (Exceptions)</div>
          <div class="kpi-val">${(study.holdingPen || []).length}</div>
          <div class="kpi-sub">Quarantined for remediation →</div>
        </div>
        <div class="kpi-card accent-emerald" style="cursor:pointer" data-jump-view="staging">
          <div class="kpi-label">Ready to Be Processed</div>
          <div class="kpi-val">${(study.stagingQueue || []).length}</div>
          <div class="kpi-sub">QC-passed &amp; classified →</div>
        </div>
        <div class="kpi-card accent-amber" style="cursor:pointer" data-jump-view="reconcile">
          <div class="kpi-label">DOA / 1572 / CV / License Gaps</div>
          <div class="kpi-val">${critGaps}</div>
          <div class="kpi-sub">Critical BIMO cross-doc alerts →</div>
        </div>
        <div class="kpi-card accent-indigo" style="cursor:pointer" data-jump-view="cabinet">
          <div class="kpi-label">Part 11 Filed in eTMF</div>
          <div class="kpi-val">${(study.filedDocuments || []).length}</div>
          <div class="kpi-sub">${esc(study.tocName.split('(')[0].trim())} →</div>
        </div>
      </div>

      <!-- Drop Zone Card -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">📥 Intelligent eTMF Document Drop-Zone (Claude Opus 5.5 + ALCOA+ Gate)</h2>
            <p class="card-sub">Drop PDFs, Word (.docx), scans, or regulatory packets. Podium TMF hashes every file (SHA-256), runs all active ALCOA+ &amp; study rules, classifies against your TMF TOC, and routes automatically.</p>
          </div>
          <button type="button" id="btnBrowseFiles" class="btn btn-primary">📂 Select Files to Ingest</button>
        </div>
        <div class="card-body">
          <div id="intakeDropzone" class="dropzone">
            <div class="dropzone-icon">🗂️✨</div>
            <h3>Drag &amp; Drop Trial or Site Regulatory Documents Here</h3>
            <p>Automatically extracts Artifact #, Zone/Section, Canonical File Name, Site #, PI/Sub-I Name, Version, &amp; Expiration — quarantining defective records in the <strong>Holding Pen</strong> and queuing clean records in <strong>Ready to Be Processed</strong>.</p>
            <span class="badge badge-indigo">SHA-256 Cryptographic Intake · 21 CFR Part 11 · DIA &amp; Custom TOC</span>
          </div>

          <div class="sample-packets-bar">
            <strong style="font-size:12px;color:#334155">⚡ 1-Click Test Packets:</strong>
            ${window.TMF_SAMPLE_DATA.SAMPLE_INTAKE_PACKETS.map((pkt) => `
              <button type="button" class="btn btn-outline btn-sm" data-sample-packet="${esc(pkt.key)}">${esc(pkt.label)}</button>
            `).join('')}
          </div>

          <div class="sample-packets-bar" style="background:linear-gradient(135deg,#f0fdfa 0%,#eef2ff 100%);border-color:#99f6e4;margin-top:10px">
            <strong style="font-size:12px;color:#0f766e">🔗 Zero-Re-Entry Auto-Filing from Connected Cadence Suite:</strong>
            ${(window.TMF_VAULT_ENGINE ? window.TMF_VAULT_ENGINE.SUITE_AUTOFILING_PACKAGES : []).map((pkg) => `
              <button type="button" class="btn btn-outline btn-sm" style="background:#fff" data-suite-autofiling="${esc(pkg.key)}" title="Source: ${esc(pkg.sourceModule)}">${esc(pkg.label)}</button>
            `).join('')}
          </div>
        </div>
      </div>

      ${renderHotFolderWatcherCardHtml(study)}

      <div class="grid-2">
        <!-- Default ALCOA+ Checks -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🛡️ Default ALCOA+ Quality Gate (9 Pillars)</h2>
              <p class="card-sub">Core GCP / ICH E6(R3) document integrity checks enabled by default on intake.</p>
            </div>
            <span class="badge badge-emerald">ICH E6(R3) Standard</span>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>On</th>
                  <th>Pillar</th>
                  <th>Quality Check</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${alcoa.map((c) => `
                  <tr>
                    <td><input type="checkbox" data-toggle-alcoa="${esc(c.id)}" ${c.enabled !== false ? 'checked' : ''} /></td>
                    <td><span class="badge badge-blue">${esc(c.pillar)}</span></td>
                    <td>
                      <strong>${esc(c.title)}</strong>
                      <div style="font-size:11.5px;color:#64748b">${esc(c.description)}</div>
                    </td>
                    <td><span class="badge ${c.severity === 'warning' ? 'badge-amber' : 'badge-rose'}">${c.severity === 'warning' ? 'Warning' : 'Holding Pen'}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>

        <!-- Custom Study & Sponsor Quality Rules -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">⚙️ Study &amp; Sponsor Custom Quality Checks (${esc(study.code)})</h2>
              <p class="card-sub">Verify correct study name/code, sponsor entity, credential expiration, DOA alignment, or custom phrases.</p>
            </div>
            <button type="button" id="btnAddCustomRule" class="btn btn-primary btn-sm">+ Add Custom Check</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>On</th>
                  <th>Custom Check &amp; Parameter</th>
                  <th>Failure Route</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${custom.map((r) => `
                  <tr>
                    <td><input type="checkbox" data-toggle-custom="${esc(r.id)}" ${r.enabled !== false ? 'checked' : ''} /></td>
                    <td>
                      <strong>${esc(r.title)}</strong>
                      <div style="font-size:11.5px;color:#64748b">${esc(r.description)}</div>
                      <div style="margin-top:4px">
                        <span class="badge badge-slate badge-mono">${esc(r.ruleType)}: ${esc(r.expectedValue)}</span>
                      </div>
                    </td>
                    <td>
                      <select data-severity-custom="${esc(r.id)}" style="font-size:11.5px;padding:4px 6px;border-radius:6px;border:1px solid #cbd5e1">
                        <option value="blocker" ${r.severity !== 'warning' ? 'selected' : ''}>🛑 Holding Pen</option>
                        <option value="warning" ${r.severity === 'warning' ? 'selected' : ''}>⚠️ Flag Warning</option>
                      </select>
                    </td>
                    <td>
                      <button type="button" class="btn btn-outline btn-sm" data-delete-custom="${esc(r.id)}" title="Remove rule">✕</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-jump-view]').forEach((el) => {
      el.addEventListener('click', () => {
        state.currentView = el.dataset.jumpView;
        renderAll();
      });
    });

    const dz = document.getElementById('intakeDropzone');
    const browseBtn = document.getElementById('btnBrowseFiles');
    const fileInp = document.getElementById('globalFileInput');
    dz.addEventListener('click', () => fileInp.click());
    browseBtn.addEventListener('click', () => fileInp.click());
    dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('dragover'); });
    dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
    dz.addEventListener('drop', (e) => {
      e.preventDefault();
      dz.classList.remove('dragover');
      if (e.dataTransfer && e.dataTransfer.files.length > 0) handleFileListUpload(e.dataTransfer.files);
    });

    root.querySelectorAll('[data-sample-packet]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pkt = window.TMF_SAMPLE_DATA.SAMPLE_INTAKE_PACKETS.find((p) => p.key === btn.dataset.samplePacket);
        if (pkt) await ingestDocumentPayload(pkt.fileName, pkt.content, 320, 'Sample Intake Packet');
      });
    });

    root.querySelectorAll('[data-suite-autofiling]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pkg = (window.TMF_VAULT_ENGINE ? window.TMF_VAULT_ENGINE.SUITE_AUTOFILING_PACKAGES : []).find((p) => p.key === btn.dataset.suiteAutofiling);
        if (pkg) {
          await ingestDocumentPayload(pkg.fileName, pkg.content, 410, `${pkg.sourceModule} Auto-Handoff`, {
            blindingAccess: pkg.blindingAccess || 'blinded',
          });
        }
      });
    });

    bindHotFolderWatcherEvents(root, study);

    root.querySelectorAll('[data-toggle-alcoa]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const item = study.alcoaChecks.find((c) => c.id === cb.dataset.toggleAlcoa);
        if (item) {
          item.enabled = cb.checked;
          appendAuditEvent(study, {
            action: 'QC_RULE_UPDATED',
            targetName: item.title,
            summary: `${cb.checked ? 'Enabled' : 'Disabled'} ALCOA+ check [${item.id}] ${item.title}.`,
          });
          await persistActiveStudy();
          renderSidebarAndHeader();
        }
      });
    });

    root.querySelectorAll('[data-toggle-custom]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const item = study.customRules.find((r) => r.id === cb.dataset.toggleCustom);
        if (item) {
          item.enabled = cb.checked;
          appendAuditEvent(study, {
            action: 'QC_RULE_UPDATED',
            targetName: item.title,
            summary: `${cb.checked ? 'Enabled' : 'Disabled'} custom study check [${item.id}] ${item.title}.`,
          });
          await persistActiveStudy();
          renderSidebarAndHeader();
        }
      });
    });

    root.querySelectorAll('[data-severity-custom]').forEach((sel) => {
      sel.addEventListener('change', async () => {
        const item = study.customRules.find((r) => r.id === sel.dataset.severityCustom);
        if (item) {
          item.severity = sel.value;
          await persistActiveStudy();
          showToast(`Updated failure route for "${item.title}".`);
        }
      });
    });

    root.querySelectorAll('[data-delete-custom]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.deleteCustom;
        const target = study.customRules.find((r) => r.id === id);
        study.customRules = study.customRules.filter((r) => r.id !== id);
        if (target) {
          appendAuditEvent(study, {
            action: 'QC_RULE_UPDATED',
            targetName: target.title,
            summary: `Removed custom quality check "${target.title}".`,
          });
        }
        await persistActiveStudy();
        renderAll();
      });
    });

    document.getElementById('btnAddCustomRule')?.addEventListener('click', () => openAddCustomRuleModal(study));
  }

  // ==========================================================================
  // LIVE WATCHED HOT-FOLDERS (LOCAL HARD DRIVE & SHAREPOINT / CLOUD DRIVES)
  // ==========================================================================

  function renderHotFolderWatcherCardHtml(study) {
    if (!window.TMF_FOLDER_WATCHER) return '';
    const fw = window.TMF_FOLDER_WATCHER;
    const cfg = fw.ensureHotFolderConfig(study);
    const rt = fw.getRuntimeStatus(study);
    const secrets = fw.getSessionSecrets(study.id);
    const supportsPicker = fw.supportsLiveDirectoryWatch();
    const webhookUrl = `${window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1' ? 'https://podium-tmf.netlify.app' : window.location.origin}/api/connectors/webhook-ingest?study=${encodeURIComponent(study.code)}`;

    return `
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div>
            <h2 class="card-title">📡 Live Watched Hot-Folders — Local Hard Drive &amp; Cloud Drives (SharePoint / OneDrive / Google Drive)</h2>
            <p class="card-sub">Point Podium TMF to any folder on your computer or SharePoint / Cloud Document Library. Every new file dropped there is automatically hashed into WORM SHA-256, checked against ALCOA+ &amp; study rules, and triaged in real time.</p>
          </div>
          <span id="hotFolderHeaderStatusBadge" class="badge ${(rt.localWatching || rt.cloudWatching) ? 'badge-emerald' : 'badge-slate'}">
            ${(rt.localWatching || rt.cloudWatching) ? '🟢 Live Auto-Watch Active' : '⚪ Idle — Point to Folder to Watch'}
          </span>
        </div>
        <div class="card-body">
          <div class="grid-2" style="margin-bottom:14px">
            <!-- LEFT: Local Hard Drive or Desktop-Synced OneDrive / SharePoint Folder -->
            <div id="localWatchPanel" class="hotfolder-panel ${rt.localWatching ? 'active-watch' : ''}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
                <div>
                  <strong style="font-size:13.5px;color:#0f172a">💻 1. Local Hard Drive or Synced Desktop Cloud Folder</strong>
                  <div style="font-size:11.8px;color:#475569;margin-top:2px">Watch any Mac/PC directory — including locally synced <strong>SharePoint / OneDrive</strong>, <strong>Box Drive</strong>, or <strong>Google Drive</strong> folders.</div>
                </div>
                <span id="localWatchPill" class="badge ${rt.localWatching ? 'badge-emerald' : 'badge-slate'}">${rt.localWatching ? '🟢 Watching (4s + OS Push)' : 'Not Watching'}</span>
              </div>

              <div id="localWatchStatusBox" style="background:#fff;border:1px solid #e2e8f0;border-radius:9px;padding:9px 11px;font-size:12px;margin-bottom:10px">
                ${rt.localWatching ? `
                  <div><strong>Active Watched Folder:</strong> <code>${esc(rt.localFolderName)}</code></div>
                  <div id="localWatchHeartbeatLine" style="color:#047857;font-size:11.5px;margin-top:3px">
                    🟢 Monitoring live (${rt.localTotalFiles} eligible files tracked · Last sweep: ${rt.localLastScanUtc ? esc(rt.localLastScanUtc.slice(11, 19)) + 'Z' : 'just now'}) — drop any new PDF/DOCX into Finder/Explorer!
                  </div>
                ` : `
                  <div id="localSavedHandleHint" style="color:#475569">
                    ${cfg.localFolderName ? `Last folder: <code>${esc(cfg.localFolderName)}</code> · Click below to start or reconnect live monitoring.` : 'No local folder linked yet. Click <strong>Point to Local Folder &amp; Auto-Watch</strong> below.'}
                  </div>
                `}
                ${rt.localError ? `<div style="color:#b91c1c;margin-top:4px">⚠️ ${esc(rt.localError)}</div>` : ''}
              </div>

              <div style="display:flex;flex-direction:column;gap:5px;font-size:12px;margin-bottom:11px">
                <label style="display:flex;align-items:center;gap:7px">
                  <input type="checkbox" id="chkWatchSubfolders" ${cfg.includeSubfolders !== false ? 'checked' : ''} />
                  <span>Monitor subfolders recursively (e.g., <code>Site 104/</code>, <code>Site 108/</code>, <code>Zone 05/</code>)</span>
                </label>
                <label style="display:flex;align-items:center;gap:7px">
                  <input type="checkbox" id="chkIngestExisting" ${cfg.ingestExistingOnConnect !== false ? 'checked' : ''} />
                  <span>Ingest existing un-filed documents immediately on connect (uncheck = only grab NEW drops)</span>
                </label>
              </div>

              <div style="display:flex;gap:7px;flex-wrap:wrap">
                ${supportsPicker ? `
                  <button type="button" id="btnPickLocalWatchDir" class="btn btn-primary btn-sm">📂 ${rt.localWatching ? 'Switch Watched Folder' : 'Point to Local Folder & Auto-Watch'}</button>
                  <button type="button" id="btnReconnectLocalDir" class="btn btn-emerald btn-sm hidden">🔄 Reconnect Saved Folder</button>
                ` : ''}
                ${rt.localWatching ? `
                  <button type="button" id="btnForceLocalSweep" class="btn btn-outline btn-sm">🔍 Sweep Now</button>
                  <button type="button" id="btnStopLocalWatch" class="btn btn-rose-soft btn-sm">⏹ Stop Watching</button>
                ` : ''}
                <button type="button" id="btnScanFolderSnapshot" class="btn btn-outline btn-sm" title="Works in Safari, Firefox, and Chrome — scans an entire folder & only ingests new delta files">📁 ${supportsPicker ? 'One-Shot Folder Delta Scan' : 'Select Folder to Auto-Ingest New Files'}</button>
              </div>
            </div>

            <!-- RIGHT: Direct Cloud Drive Connector (SharePoint Online / OneDrive / Google Drive / Power Automate) -->
            <div id="cloudWatchPanel" class="hotfolder-panel ${rt.cloudWatching ? 'active-watch' : ''}">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
                <div>
                  <strong style="font-size:13.5px;color:#0f172a">☁️ 2. Cloud Drive Hot-Folder (SharePoint / OneDrive / Google Drive)</strong>
                  <div style="font-size:11.8px;color:#475569;margin-top:2px">Poll SharePoint Document Libraries directly via Microsoft Graph API v1.0, Google Drive API v3, or push zero-delay drops via Power Automate webhook.</div>
                </div>
                <span id="cloudWatchPill" class="badge ${rt.cloudWatching ? 'badge-emerald' : 'badge-slate'}">${rt.cloudWatching ? `🟢 Polling (${cfg.pollIntervalSec}s)` : 'Idle'}</span>
              </div>

              <div class="grid-2" style="margin-bottom:8px">
                <label class="field" style="margin-bottom:0">
                  <span>Cloud Provider</span>
                  <select id="hfCloudProvider">
                    <option value="sharepoint_graph" ${cfg.cloudProvider === 'sharepoint_graph' ? 'selected' : ''}>🟢 Microsoft SharePoint / OneDrive (Graph API)</option>
                    <option value="google_drive" ${cfg.cloudProvider === 'google_drive' ? 'selected' : ''}>🟢 Google Drive Shared Folder (Drive API v3)</option>
                    <option value="sharepoint_sandbox" ${cfg.cloudProvider === 'sharepoint_sandbox' ? 'selected' : ''}>🧪 SharePoint Hot-Folder Simulator (Instant Demo)</option>
                  </select>
                </label>
                <label class="field" style="margin-bottom:0">
                  <span>Auto-Check Interval</span>
                  <select id="hfPollInterval">
                    <option value="10" ${Number(cfg.pollIntervalSec) === 10 ? 'selected' : ''}>Every 10 seconds</option>
                    <option value="15" ${Number(cfg.pollIntervalSec) === 15 ? 'selected' : ''}>Every 15 seconds</option>
                    <option value="30" ${Number(cfg.pollIntervalSec) === 30 ? 'selected' : ''}>Every 30 seconds</option>
                    <option value="60" ${Number(cfg.pollIntervalSec) === 60 ? 'selected' : ''}>Every 60 seconds</option>
                  </select>
                </label>
              </div>

              <label class="field" style="margin-bottom:8px">
                <span>${cfg.cloudProvider === 'google_drive' ? 'Google Drive Folder URL or Folder ID *' : 'SharePoint Document Library / Folder URL or Sharing Link *'}</span>
                <input type="text" id="hfCloudUrl" value="${esc(cfg.cloudFolderUrl)}" placeholder="${cfg.cloudProvider === 'google_drive' ? 'https://drive.google.com/drive/folders/1AbCdEfGhIjK...' : 'https://company.sharepoint.com/sites/ONC-301/Shared Documents/TMF_Dropzone'}" />
              </label>

              ${cfg.cloudProvider === 'sharepoint_graph' ? `
                <div class="grid-2" style="margin-bottom:8px">
                  <label class="field" style="margin-bottom:0">
                    <span>Graph Access Token (or leave blank if using Entra App)</span>
                    <input type="password" id="hfAccessToken" value="${esc(secrets.accessToken)}" placeholder="Bearer eyJ0eXAiOiJKV1Qi... (or MICROSOFT_GRAPH_ACCESS_TOKEN env)" />
                  </label>
                  <label class="field" style="margin-bottom:0">
                    <span>Optional Subfolder Path (if Site root URL used)</span>
                    <input type="text" id="hfFolderPath" value="${esc(cfg.cloudFolderPath || '')}" placeholder="e.g., /00_TMF_Dropzone/ONC-301" />
                  </label>
                </div>
                <details style="font-size:11.8px;margin-bottom:9px">
                  <summary style="cursor:pointer;color:#0369a1;font-weight:600">🔑 Or authenticate via Azure Entra ID Service Principal (Tenant + Client + Secret)</summary>
                  <div class="grid-3" style="margin-top:7px">
                    <label class="field" style="margin-bottom:0"><span>Tenant ID</span><input type="text" id="hfTenantId" value="${esc(cfg.tenantId || '')}" placeholder="xxxxxxxx-xxxx-..." /></label>
                    <label class="field" style="margin-bottom:0"><span>Client ID</span><input type="text" id="hfClientId" value="${esc(cfg.clientId || '')}" placeholder="xxxxxxxx-xxxx-..." /></label>
                    <label class="field" style="margin-bottom:0"><span>Client Secret</span><input type="password" id="hfClientSecret" value="${esc(secrets.clientSecret)}" placeholder="Entra secret" /></label>
                  </div>
                </details>
              ` : cfg.cloudProvider === 'google_drive' ? `
                <div class="grid-2" style="margin-bottom:9px">
                  <label class="field" style="margin-bottom:0">
                    <span>Google OAuth Bearer Token</span>
                    <input type="password" id="hfAccessToken" value="${esc(secrets.accessToken)}" placeholder="ya29.a0AfH6SM..." />
                  </label>
                  <label class="field" style="margin-bottom:0">
                    <span>Or Google Drive API Key (Shared Folder)</span>
                    <input type="password" id="hfGoogleApiKey" value="${esc(secrets.apiKey)}" placeholder="AIzaSy..." />
                  </label>
                </div>
              ` : `
                <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:8px 10px;font-size:11.8px;color:#1e3a8a;margin-bottom:9px">
                  <strong>🧪 Zero-Setup SharePoint Simulator Ready:</strong> Enable <strong>Start Cloud Auto-Watch</strong> below, then click either simulated drop button to drop a document into the virtual SharePoint library and watch Podium TMF automatically grab and triage it!
                  <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:7px">
                    <button type="button" id="btnSimSpCleanDrop" class="btn btn-outline btn-sm" style="background:#fff">☁️ Drop Clean IRB Approval in SharePoint</button>
                    <button type="button" id="btnSimSpBadDrop" class="btn btn-outline btn-sm" style="background:#fff">☁️ Drop Defective Draft in SharePoint</button>
                  </div>
                </div>
              `}

              <div id="cloudWatchHeartbeatLine" style="font-size:11.5px;color:${rt.cloudError ? '#b91c1c' : '#047857'};margin-bottom:8px">
                ${rt.cloudError
                  ? `⚠️ ${esc(rt.cloudError)}`
                  : (rt.cloudLastPollUtc ? `✓ Last cloud check: ${esc(rt.cloudLastPollUtc.slice(11, 19))}Z` : '')}
              </div>

              <div style="display:flex;gap:7px;flex-wrap:wrap">
                ${rt.cloudWatching ? `
                  <button type="button" id="btnStopCloudWatch" class="btn btn-rose-soft btn-sm">⏹ Stop Cloud Auto-Watch</button>
                ` : `
                  <button type="button" id="btnStartCloudWatch" class="btn btn-primary btn-sm">🟢 Start Cloud Auto-Watch</button>
                `}
                <button type="button" id="btnPollCloudNow" class="btn btn-outline btn-sm">🔄 Check &amp; Pull New Files Now</button>
                <button type="button" id="btnTestCloudConn" class="btn btn-outline btn-sm">🔌 Test Connection</button>
              </div>
            </div>
          </div>

          <!-- Instant SharePoint Power Automate / Box / CLI Push Webhook Strip & Live Activity Feed -->
          <div class="grid-2">
            <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:10px 13px;font-size:11.8px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:5px">
                <strong>⚡ Instant SharePoint Power Automate / Box / Network Agent Push Webhook</strong>
                <button type="button" id="btnCopyWebhookUrl" class="btn btn-outline btn-sm" data-webhook-url="${esc(webhookUrl)}">📋 Copy Webhook URL</button>
              </div>
              <div style="color:#475569;margin-bottom:5px">
                Connect a 2-step <strong>Microsoft Power Automate</strong> flow (<em>"When a file is created in a SharePoint folder" → "HTTP POST"</em>) using any API key from <strong>📤 Partner Export &amp; /mcp</strong> for zero-second cloud ingestion directly into WORM storage:
              </div>
              <code style="display:block;background:#0f172a;color:#a7f3d0;padding:7px 9px;border-radius:7px;font-size:11px;word-break:break-all">POST ${esc(webhookUrl)}  (Header: Authorization: Bearer ptmf_live_...)</code>
            </div>

            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px">
                <strong style="font-size:12px;color:#0f172a">📜 Live Hot-Folder Auto-Ingest Activity Feed (${cfg.activityLog.length})</strong>
                ${cfg.activityLog.length > 0 ? `<button type="button" id="btnClearWatchLog" class="mini-link-btn" style="color:#64748b">Clear Feed</button>` : ''}
              </div>
              <div id="hotFolderActivityBox" class="watch-activity-feed">
                ${cfg.activityLog.length === 0
                  ? `<div style="color:#94a3b8;padding:12px 4px;text-align:center">No hot-folder drops logged yet. Connect a local folder or start SharePoint watch above!</div>`
                  : cfg.activityLog.slice(0, 15).map((a) => `
                      <div style="padding:5px 0;border-bottom:1px solid #f1f5f9">
                        <span style="font-family:monospace;color:#64748b">${esc(String(a.timestampUtc || '').slice(11, 19))}Z</span> ·
                        <strong>${esc(a.source)}</strong> →
                        <code>${esc(a.fileName)}</code>
                        <div style="color:#475569;font-size:11.2px">${esc(a.detail)}</div>
                      </div>
                    `).join('')}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function refreshHotFolderLiveTelemetry() {
    const study = getActiveStudy();
    if (!study || state.currentView !== 'intake' || !window.TMF_FOLDER_WATCHER) return;
    const rt = window.TMF_FOLDER_WATCHER.getRuntimeStatus(study);
    const cfg = window.TMF_FOLDER_WATCHER.ensureHotFolderConfig(study);

    const localLine = document.getElementById('localWatchHeartbeatLine');
    if (localLine && rt.localWatching) {
      localLine.textContent = `🟢 Monitoring live (${rt.localTotalFiles} eligible files tracked · Last sweep: ${rt.localLastScanUtc ? rt.localLastScanUtc.slice(11, 19) + 'Z' : 'just now'}) — drop any new PDF/DOCX into Finder/Explorer!`;
    }
    const cloudLine = document.getElementById('cloudWatchHeartbeatLine');
    if (cloudLine) {
      cloudLine.style.color = rt.cloudError ? '#b91c1c' : '#047857';
      cloudLine.textContent = rt.cloudError
        ? `⚠️ ${rt.cloudError}`
        : (rt.cloudLastPollUtc ? `✓ Last cloud check: ${rt.cloudLastPollUtc.slice(11, 19)}Z` : '');
    }
    const actBox = document.getElementById('hotFolderActivityBox');
    if (actBox && cfg.activityLog.length > 0) {
      actBox.innerHTML = cfg.activityLog.slice(0, 15).map((a) => `
        <div style="padding:5px 0;border-bottom:1px solid #f1f5f9">
          <span style="font-family:monospace;color:#64748b">${esc(String(a.timestampUtc || '').slice(11, 19))}Z</span> ·
          <strong>${esc(a.source)}</strong> →
          <code>${esc(a.fileName)}</code>
          <div style="color:#475569;font-size:11.2px">${esc(a.detail)}</div>
        </div>
      `).join('');
    }
  }

  function bindHotFolderWatcherEvents(root, study) {
    if (!window.TMF_FOLDER_WATCHER) return;
    const fw = window.TMF_FOLDER_WATCHER;
    const cfg = fw.ensureHotFolderConfig(study);

    // Check if IndexedDB holds a previously authorized local directory handle to offer 1-click Reconnect!
    fw.checkSavedHandleStatus(study.id).then((st) => {
      if (st.state === 'saved_needs_reconnect') {
        const recBtn = document.getElementById('btnReconnectLocalDir');
        if (recBtn) {
          recBtn.classList.remove('hidden');
          recBtn.textContent = `🔄 Re-Activate Watch on "${st.folderName}"`;
        }
      }
    }).catch(() => {});

    document.getElementById('chkWatchSubfolders')?.addEventListener('change', async (e) => {
      cfg.includeSubfolders = e.target.checked;
      await persistActiveStudy();
    });
    document.getElementById('chkIngestExisting')?.addEventListener('change', async (e) => {
      cfg.ingestExistingOnConnect = e.target.checked;
      await persistActiveStudy();
    });

    document.getElementById('btnPickLocalWatchDir')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      try {
        const watcher = await fw.pickAndWatchLocalFolder(study);
        appendAuditEvent(study, {
          action: 'HOT_FOLDER_WATCH_STARTED',
          targetName: `Local Folder: ${watcher.folderName}`,
          summary: `Activated live hot-folder monitoring on local directory "${watcher.folderName}" (recursive=${cfg.includeSubfolders !== false}).`,
        });
        await persistActiveStudy();
        renderAll();
        showToast(`🟢 Now watching "${watcher.folderName}"! Drop any new document into that folder and Podium TMF will pull it in automatically.`);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        showToast(err.message || 'Could not attach folder watcher.', 'error');
      }
    });

    document.getElementById('btnReconnectLocalDir')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      try {
        const watcher = await fw.reconnectSavedLocalFolder(study);
        await persistActiveStudy();
        renderAll();
        showToast(`🟢 Re-activated live watch on "${watcher.folderName}"!`);
      } catch (err) {
        showToast(err.message || 'Please re-select the folder.', 'warning');
      }
    });

    document.getElementById('btnForceLocalSweep')?.addEventListener('click', async () => {
      const res = await fw.scanLocalDirectoryOnce(study, false);
      await persistActiveStudy();
      renderAll();
      showToast(res.newCount > 0 ? `✅ Pulled ${res.newCount} new document(s) from watched folder!` : '✓ Watched folder is up to date (0 new files).');
    });

    document.getElementById('btnStopLocalWatch')?.addEventListener('click', () => {
      fw.stopLocalWatch(study.id, false);
      renderAll();
      showToast('⏹ Paused local folder watcher.');
    });

    document.getElementById('btnScanFolderSnapshot')?.addEventListener('click', () => {
      if (!assertWritable()) return;
      document.getElementById('globalFolderSnapshotInput')?.click();
    });

    // Cloud Drive Controls
    const syncCloudFormToConfig = () => {
      const provEl = document.getElementById('hfCloudProvider');
      const intEl = document.getElementById('hfPollInterval');
      const urlEl = document.getElementById('hfCloudUrl');
      const pathEl = document.getElementById('hfFolderPath');
      const tenEl = document.getElementById('hfTenantId');
      const cliEl = document.getElementById('hfClientId');
      if (provEl) cfg.cloudProvider = provEl.value;
      if (intEl) cfg.pollIntervalSec = Number(intEl.value) || 15;
      if (urlEl) cfg.cloudFolderUrl = urlEl.value.trim();
      if (pathEl) cfg.cloudFolderPath = pathEl.value.trim();
      if (tenEl) cfg.tenantId = tenEl.value.trim();
      if (cliEl) cfg.clientId = cliEl.value.trim();

      const tokEl = document.getElementById('hfAccessToken');
      const secEl = document.getElementById('hfClientSecret');
      const apiEl = document.getElementById('hfGoogleApiKey');
      const secretPatch = {};
      if (tokEl) secretPatch.accessToken = tokEl.value.trim();
      if (secEl) secretPatch.clientSecret = secEl.value.trim();
      if (apiEl) secretPatch.apiKey = apiEl.value.trim();
      fw.setSessionSecrets(study.id, secretPatch);
    };

    document.getElementById('hfCloudProvider')?.addEventListener('change', async () => {
      syncCloudFormToConfig();
      if (cfg.cloudProvider === 'google_drive' && cfg.cloudFolderUrl.includes('sharepoint.com')) {
        cfg.cloudFolderUrl = '';
      } else if (cfg.cloudProvider !== 'google_drive' && !cfg.cloudFolderUrl) {
        cfg.cloudFolderUrl = 'https://company.sharepoint.com/sites/ONC-301-Clinical/Shared%20Documents/00_TMF_Dropzone';
      }
      await persistActiveStudy();
      renderAll();
    });

    ['hfPollInterval', 'hfCloudUrl', 'hfFolderPath', 'hfTenantId', 'hfClientId'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', async () => {
        syncCloudFormToConfig();
        await persistActiveStudy();
      });
    });
    ['hfAccessToken', 'hfClientSecret', 'hfGoogleApiKey'].forEach((id) => {
      document.getElementById(id)?.addEventListener('input', () => syncCloudFormToConfig());
    });

    document.getElementById('btnStartCloudWatch')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      syncCloudFormToConfig();
      fw.startCloudAutoPoll(study);
      appendAuditEvent(study, {
        action: 'HOT_FOLDER_WATCH_STARTED',
        targetName: `Cloud Drive (${cfg.cloudProvider})`,
        summary: `Started automatic cloud drive polling every ${cfg.pollIntervalSec}s on ${cfg.cloudFolderUrl || cfg.cloudProvider}.`,
      });
      await persistActiveStudy();
      renderAll();
      showToast(`🟢 Started Cloud Drive Auto-Watch (every ${cfg.pollIntervalSec}s)!`);
    });

    document.getElementById('btnStopCloudWatch')?.addEventListener('click', async () => {
      cfg.autoPollCloud = false;
      fw.stopCloudAutoPoll(study.id);
      await persistActiveStudy();
      renderAll();
      showToast('⏹ Stopped Cloud Drive Auto-Watch.');
    });

    document.getElementById('btnPollCloudNow')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      syncCloudFormToConfig();
      const btn = document.getElementById('btnPollCloudNow');
      btn.disabled = true;
      btn.textContent = 'Checking Cloud...';
      try {
        const res = await fw.pollCloudConnectorOnce(study);
        await persistActiveStudy();
        renderAll();
        showToast(res.ingestedCount > 0
          ? `☁️ Pulled & triaged ${res.ingestedCount} new cloud document(s)!`
          : '✓ Cloud folder checked — 0 new un-ingested documents.');
      } catch (err) {
        renderAll();
        showToast(err.message || 'Cloud check failed.', 'error');
      }
    });

    document.getElementById('btnTestCloudConn')?.addEventListener('click', async () => {
      syncCloudFormToConfig();
      const btn = document.getElementById('btnTestCloudConn');
      btn.disabled = true;
      btn.textContent = 'Testing...';
      try {
        const res = await fw.pollCloudConnectorOnce(study, { testOnly: true });
        showToast(`🟢 Connected (${res.provider}): ${res.totalDetectedInFolder} eligible file(s) visible (${res.newUnprocessedCount} new).`);
      } catch (err) {
        showToast(err.message || 'Connection test failed.', 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = '🔌 Test Connection';
      }
    });

    document.getElementById('btnSimSpCleanDrop')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      fw.queueSimulatedSharePointDrop(study, 'clean');
      if (fw.getRuntimeStatus(study).cloudWatching) {
        showToast('☁️ File dropped into SharePoint! Watch the active background poller grab it automatically...');
      } else {
        await fw.pollCloudConnectorOnce(study);
        await persistActiveStudy();
        renderAll();
      }
    });

    document.getElementById('btnSimSpBadDrop')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      fw.queueSimulatedSharePointDrop(study, 'defective');
      if (fw.getRuntimeStatus(study).cloudWatching) {
        showToast('☁️ Defective draft dropped into SharePoint! Watch the active background poller grab & quarantine it...');
      } else {
        await fw.pollCloudConnectorOnce(study);
        await persistActiveStudy();
        renderAll();
      }
    });

    document.getElementById('btnCopyWebhookUrl')?.addEventListener('click', async (e) => {
      const url = e.currentTarget.dataset.webhookUrl;
      try {
        await navigator.clipboard.writeText(url);
        showToast('📋 Copied SharePoint Power Automate / Cloud Webhook URL!');
      } catch (_e) {
        showToast(`Webhook URL: ${url}`);
      }
    });

    document.getElementById('btnClearWatchLog')?.addEventListener('click', async () => {
      cfg.activityLog = [];
      await persistActiveStudy();
      renderAll();
    });
  }

  function openAddCustomRuleModal(study) {
    openModal(`
      <div class="modal-header">
        <h3>⚙️ Add Custom Study Quality Check (${esc(study.code)})</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseModal">✕</button>
      </div>
      <div class="modal-body">
        <label class="field">
          <span>Check Title *</span>
          <input type="text" id="newRuleTitle" placeholder="e.g., Require Central IRB FWA Number or Correct Study Title (${esc(study.shortTitle || study.code)})" />
        </label>
        <div class="grid-2">
          <label class="field">
            <span>Check Logic Type *</span>
            <select id="newRuleType">
              <option value="keyword_required">Required Phrase / Identifier Must Appear</option>
              <option value="keyword_forbidden">Prohibited Term / Wrong Identifier Must NOT Appear</option>
              <option value="protocol_match">Exact Protocol Code Match (${esc(study.code)})</option>
              <option value="not_expired">Expiration Date Must Be Active (> Today)</option>
            </select>
          </label>
          <label class="field">
            <span>Failure Action *</span>
            <select id="newRuleSeverity">
              <option value="blocker">🛑 Quarantine in Holding Pen (Blocker)</option>
              <option value="warning">⚠️ Flag Warning on Staging Card</option>
            </select>
          </label>
        </div>
        <label class="field">
          <span>Expected Phrase / Value *</span>
          <input type="text" id="newRuleExpected" placeholder="e.g., ${esc(study.shortTitle || study.code)} or Confidential" />
        </label>
        <label class="field">
          <span>Guidance / Description for Reviewers</span>
          <textarea id="newRuleDesc" rows="2" placeholder="Explain what this check verifies and how to remediate failures..."></textarea>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelModal">Cancel</button>
        <button type="button" class="btn btn-primary" id="btnSaveCustomRule">Save Custom Quality Check</button>
      </div>
    `);
    document.getElementById('btnCloseModal').onclick = closeModal;
    document.getElementById('btnCancelModal').onclick = closeModal;
    document.getElementById('btnSaveCustomRule').onclick = async () => {
      const title = document.getElementById('newRuleTitle').value.trim();
      const ruleType = document.getElementById('newRuleType').value;
      const severity = document.getElementById('newRuleSeverity').value;
      const expectedValue = document.getElementById('newRuleExpected').value.trim() || study.code;
      const description = document.getElementById('newRuleDesc').value.trim() || `Verifies ${ruleType} (${expectedValue}).`;
      if (!title) { showToast('Please enter a Check Title.', 'error'); return; }
      const newRule = {
        id: 'CUST-' + Date.now().toString(36).toUpperCase(),
        code: 'CUST',
        pillar: 'Custom Study Rule',
        category: 'Study Custom',
        title,
        description,
        ruleType,
        expectedValue,
        scope: 'All Ingested Documents',
        severity,
        enabled: true,
        builtIn: false,
      };
      study.customRules.push(newRule);
      appendAuditEvent(study, {
        action: 'QC_RULE_CREATED',
        targetName: title,
        summary: `Added custom study quality check "${title}" (${ruleType}: ${expectedValue}, severity=${severity}).`,
      });
      await persistActiveStudy();
      closeModal();
      renderAll();
      showToast(`Added custom check "${title}".`);
    };
  }

  function openHoldingOrStagingVisualInspector(study, item, bucket, initialCheckIndex) {
    if (!window.TMF_DOC_INSPECTOR) {
      showToast('Visual Document Inspector is still loading.', 'warning');
      return;
    }
    window.TMF_DOC_INSPECTOR.openVisualQcInspector({
      study,
      item,
      bucket,
      initialCheckIndex,
      showToast,
      onPersistStudy: () => persistActiveStudy(),
      onApplyVisionOcrAndReRunQc: async (visionOcrText) => {
        await promoteRemediatedHoldingItem(study, item, item.originalFileName, visionOcrText);
      },
    });
  }

  // ==========================================================================
  // VIEW 2: REMEDIATION HOLDING PEN (FAILED QC EXCEPTIONS)
  // ==========================================================================

  function renderHoldingPenView(root, study) {
    const list = study.holdingPen || [];
    if (list.length === 0) {
      root.innerHTML = `
        <div class="card">
          <div class="card-body" style="text-align:center;padding:42px 24px">
            <div style="font-size:40px;margin-bottom:8px">🎉</div>
            <h2 style="margin:0 0 6px;font-family:'Plus Jakarta Sans',sans-serif">Holding Pen Is Clear — Zero Failed Documents!</h2>
            <p style="color:#64748b;margin:0 0 16px">Every ingested document has either passed ALCOA+ QC into <strong>Ready to Be Processed</strong> or been filed in the eTMF.</p>
            <button type="button" class="btn btn-primary" id="btnGoStagingFromEmpty">Go to Ready to Be Processed (${(study.stagingQueue || []).length}) →</button>
          </div>
        </div>
      `;
      document.getElementById('btnGoStagingFromEmpty')?.addEventListener('click', () => {
        state.currentView = 'staging';
        renderAll();
      });
      return;
    }

    let sel = list.find((h) => h.id === state.selectedHoldingId);
    if (!sel) {
      sel = list[0];
      state.selectedHoldingId = sel.id;
    }

    root.innerHTML = `
      <div class="split-layout">
        <!-- Left Queue -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🛑 Quarantined (${list.length})</h2>
              <p class="card-sub">Blocked from TMF filing until remediated</p>
            </div>
          </div>
          <div class="card-body">
            <div class="queue-list">
              ${list.map((h) => `
                <div class="queue-item ${h.id === sel.id ? 'selected-danger' : ''}" data-select-holding="${esc(h.id)}">
                  <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px">
                    <span class="badge badge-rose">${h.failedChecks.length} Failed Check${h.failedChecks.length === 1 ? '' : 's'}</span>
                    <span class="badge badge-slate badge-mono">${esc((h.proposed && h.proposed.artifactNumber) || 'QC')}</span>
                  </div>
                  <div style="font-weight:700;font-size:12.8px;word-break:break-word">${esc(h.originalFileName)}</div>
                  <div style="font-size:11.5px;color:#64748b;margin-top:4px">
                    ${h.proposed && h.proposed.siteNumber ? `Site ${esc(h.proposed.siteNumber)} · ` : ''}${esc(h.remediationStatus || 'Awaiting Site Fix')}
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Right Remediation Inspector -->
        <div class="card">
          <div class="card-header">
            <div style="flex:1">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="badge badge-rose">🛑 QUARANTINED IN HOLDING PEN</span>
                <span class="badge badge-slate badge-mono">Detected Artifact ${esc(sel.proposed.artifactNumber)} · ${esc(sel.proposed.artifactName)}</span>
              </div>
              <h2 class="card-title clickable-doc-title" id="btnOpenHoldingDocTitle" style="margin-top:6px" title="Click to open document &amp; visually pinpoint all ${sel.failedChecks.length} flagged QC issues">
                <span>📄 ${esc(sel.originalFileName)}</span>
                <span class="title-inspect-chip">🔍 Click to View &amp; Pinpoint Issues</span>
              </h2>
              <p class="card-sub">Ingested ${esc(sel.ingestedAtUtc.replace('T', ' ').slice(0, 16))} UTC via ${esc(sel.ingestedBy)} · SHA-256: <code>${esc(sel.sha256.slice(0, 20))}…</code></p>
            </div>
            <button type="button" id="btnOpenHoldingInspectorTop" class="btn btn-primary btn-sm">🔍 View Document &amp; Highlight Issues (${sel.failedChecks.length})</button>
          </div>
          <div class="card-body">
            <h3 style="margin:0 0 10px;font-size:13.5px">🚨 Flagged ALCOA+ &amp; Study Rule Deficiencies (${sel.failedChecks.length}) — <span style="font-weight:500;font-size:12px;color:#64748b">Click the document title above or "🎯 Locate on Document" on any issue</span></h3>
            ${sel.failedChecks.map((fc, fcIdx) => `
              <div class="finding-box">
                <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
                  <h4 style="margin:0">[#${fcIdx + 1} · ${esc(fc.checkId)} · ${esc(fc.pillar)}] ${esc(fc.title)}</h4>
                  <button type="button" class="btn btn-outline btn-sm" style="background:#fff;border-color:#fda4af;color:#be123c;padding:3px 9px;font-size:11.3px" data-locate-holding-issue="${fcIdx + 1}">🎯 Locate on Document →</button>
                </div>
                <p>${esc(fc.detail)}</p>
                <div class="finding-hint"><strong>💡 AI Remediation Action:</strong> ${esc(fc.remediationHint || 'Obtain corrected document and re-run QC.')}</div>
              </div>
            `).join('')}

            <div class="grid-2" style="margin-top:14px">
              <label class="field">
                <span>Assigned Remediation Owner (CRA / Site Coordinator)</span>
                <input type="text" id="holdOwnerInput" value="${esc(sel.assignedOwner || '')}" />
              </label>
              <label class="field">
                <span>Remediation Tracking Status</span>
                <select id="holdStatusSelect">
                  <option value="Awaiting Site Fix" ${sel.remediationStatus === 'Awaiting Site Fix' ? 'selected' : ''}>Awaiting Site Fix</option>
                  <option value="Query Sent to Site" ${sel.remediationStatus === 'Query Sent to Site' ? 'selected' : ''}>Query Sent to Site</option>
                  <option value="Replacement Under CRA Review" ${sel.remediationStatus === 'Replacement Under CRA Review' ? 'selected' : ''}>Replacement Under CRA Review</option>
                </select>
              </label>
            </div>

            <label class="field">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span>Site / CRA Remediation Query Note</span>
                <button type="button" id="btnAiDraftQuery" class="btn btn-indigo-soft btn-sm">✨ Draft Site Remediation Email (Claude Opus 5.5)</button>
              </div>
              <textarea id="holdQueryText" rows="4" placeholder="Click 'Draft Site Remediation Email' or enter query notes sent to site...">${esc(sel.queryNote || '')}</textarea>
            </label>
            <div style="display:flex;justify-content:flex-end;margin-bottom:14px">
              <button type="button" id="btnSaveHoldQuery" class="btn btn-outline btn-sm">💾 Save Owner &amp; Log Site Query</button>
            </div>

            <label class="field">
              <span>Extracted Document Content Stream (Editable to Simulate / Apply Corrected Replacement Document)</span>
              <textarea id="holdRemediatedStream" rows="6" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:#0f172a;color:#e2e8f0">${esc(sel.extractedText || '')}</textarea>
            </label>

            <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:space-between;padding-top:10px;border-top:1px solid var(--border)">
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" id="btnSimulateCleanFix" class="btn btn-emerald">✓ Apply Corrected Site Replacement &amp; Re-Run ALCOA+ QC</button>
                <button type="button" id="btnReRunEditedStream" class="btn btn-outline">↻ Re-Run QC on Stream Above</button>
              </div>
              <div style="display:flex;gap:8px">
                <button type="button" id="btnPart11Override" class="btn btn-amber btn-sm">🔏 QA Risk-Accepted Override (Part 11)</button>
                <button type="button" id="btnRejectWithdraw" class="btn btn-rose-soft btn-sm">🗑 Reject &amp; Withdraw</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-select-holding]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedHoldingId = el.dataset.selectHolding;
        renderAll();
      });
      el.addEventListener('dblclick', () => {
        const picked = list.find((h) => h.id === el.dataset.selectHolding);
        if (picked) openHoldingOrStagingVisualInspector(study, picked, 'holding', 1);
      });
    });

    document.getElementById('btnOpenHoldingDocTitle')?.addEventListener('click', () => {
      openHoldingOrStagingVisualInspector(study, sel, 'holding', 1);
    });
    document.getElementById('btnOpenHoldingInspectorTop')?.addEventListener('click', () => {
      openHoldingOrStagingVisualInspector(study, sel, 'holding', 1);
    });
    root.querySelectorAll('[data-locate-holding-issue]').forEach((btn) => {
      btn.addEventListener('click', () => {
        openHoldingOrStagingVisualInspector(study, sel, 'holding', Number(btn.dataset.locateHoldingIssue) || 1);
      });
    });

    document.getElementById('btnAiDraftQuery')?.addEventListener('click', async () => {
      const btn = document.getElementById('btnAiDraftQuery');
      btn.disabled = true;
      btn.textContent = '✨ Claude Opus 5.5 drafting...';
      const aiRes = await window.TMF_API.callClaudeOpusTmf('draft_remediation_query', {
        studyCode: study.code,
        fileName: sel.originalFileName,
        owner: sel.assignedOwner,
        failedChecks: sel.failedChecks,
      });
      const fallbackDraft = [
        `Subject: [Action Required — ${study.code}] eTMF Quality Remediation Needed: ${sel.originalFileName}`,
        `To: ${sel.assignedOwner || 'Site Regulatory Team'}`,
        ``,
        `During Podium TMF ALCOA+ intake review for Protocol ${study.code}, the uploaded document "${sel.originalFileName}" (${sel.proposed.artifactNumber} · ${sel.proposed.artifactName}) was quarantined due to:`,
        ...sel.failedChecks.map((f, i) => `${i + 1}. [${f.checkId}] ${f.title}: ${f.detail}\n   Required Fix: ${f.remediationHint}`),
        ``,
        `Please upload the corrected, fully executed document at your earliest convenience so we can complete 21 CFR Part 11 filing.`,
      ].join('\n');
      document.getElementById('holdQueryText').value = (aiRes && aiRes.queryDraft) ? aiRes.queryDraft : fallbackDraft;
      document.getElementById('holdStatusSelect').value = 'Query Sent to Site';
      btn.disabled = false;
      btn.textContent = '✨ Draft Site Remediation Email (Claude Opus 5.5)';
      showToast('Remediation query drafted.');
    });

    document.getElementById('btnSaveHoldQuery')?.addEventListener('click', async () => {
      sel.assignedOwner = document.getElementById('holdOwnerInput').value.trim();
      sel.remediationStatus = document.getElementById('holdStatusSelect').value;
      sel.queryNote = document.getElementById('holdQueryText').value.trim();
      appendAuditEvent(study, {
        action: 'HOLDING_PEN_QUERY_LOGGED',
        targetName: sel.originalFileName,
        artifactNumber: sel.proposed.artifactNumber,
        summary: `Updated Holding Pen status to "${sel.remediationStatus}" (Owner: ${sel.assignedOwner}).`,
        sha256: sel.sha256,
      });
      await persistActiveStudy();
      renderAll();
      showToast('Saved remediation owner & logged site query to Audit Trail.');
    });

    // Build a clean remediated stream automatically when user clicks "Apply Corrected Site Replacement"
    document.getElementById('btnSimulateCleanFix')?.addEventListener('click', async () => {
      let fixedText = sel.extractedText || '';
      fixedText = fixedText
        .replace(/\[SIGNATURE BLOCK BLANK[^\]]*\]/gi, '/s/ Dr. Elena Vance, MD, PhD (Electronically & Wet-Ink Executed)')
        .replace(/\[BLANK\]/gi, '10-DEC-2026')
        .replace(/\[UNSIGNED\]/gi, '/s/ Authorized Signatory (10-DEC-2026)')
        .replace(/DRAFT\s*[—-]\s*UNVERIFIED WORKING COPY/gi, 'FINAL CERTIFIED EXECUTED RECORD')
        .replace(/\bDRAFT\b/gi, 'FINAL')
        .replace(/ONC-209/gi, study.code)
        .replace(/ONC-999/gi, study.code)
        .replace(/\[MISMATCH[^\]]*\]/gi, '')
        .replace(/30-SEP-2026\s*\(EXPIRED\)/gi, '30-SEP-2028 (ACTIVE RENEWED)')
        .replace(/Expiration Date:\s*30-SEP-2026/gi, 'Expiration Date: 30-SEP-2028')
        .replace(/Pages?\s+[0-9–-]+\s+MISSING/gi, 'All Pages Verified Complete');
      const cleanName = sel.originalFileName.replace(/_?UNSIGNED|_?DRAFT|_?WalletCard/gi, '_REMEDIATED_FINAL');
      await promoteRemediatedHoldingItem(study, sel, cleanName, fixedText);
    });

    document.getElementById('btnReRunEditedStream')?.addEventListener('click', async () => {
      const editedText = document.getElementById('holdRemediatedStream').value;
      await promoteRemediatedHoldingItem(study, sel, sel.originalFileName, editedText);
    });

    document.getElementById('btnPart11Override')?.addEventListener('click', () => {
      openPart11SignatureModal({
        title: '🔏 21 CFR Part 11 — QA Risk-Accepted Holding Pen Override',
        subtitle: `Override ALCOA+ / Custom Rule exception on "${sel.originalFileName}" with mandatory QA justification and promote to Ready to Be Processed.`,
        docSha256: sel.sha256,
        defaultMeaning: 'QA Exception Override & Promotion to Staging Queue',
        requireJustification: true,
        changes: [],
        onSigned: async (sig, justification) => {
          study.holdingPen = study.holdingPen.filter((h) => h.id !== sel.id);
          const stgItem = {
            id: 'stg-' + Date.now().toString(36),
            ingestedAtUtc: new Date().toISOString(),
            ingestedBy: `${sig.printedName} (QA Override)`,
            originalFileName: sel.originalFileName,
            fileSizeKb: sel.fileSizeKb || 250,
            sha256: sel.sha256,
            aiConfidence: 94,
            aiRationale: `Promoted from Holding Pen via 21 CFR Part 11 QA Override. Justification: ${justification}`,
            extractedText: sel.extractedText,
            qcResults: [{ checkId: 'QA-OVERRIDE', title: 'QA Risk-Accepted Part 11 Override', status: 'pass', note: justification }],
            proposed: sel.proposed,
            qaOverridden: true,
          };
          study.stagingQueue.unshift(stgItem);
          state.selectedStagingId = stgItem.id;
          state.stagingDraft = JSON.parse(JSON.stringify(stgItem.proposed));

          appendAuditEvent(study, {
            actorName: sig.printedName,
            actorEmail: sig.email,
            actorRole: sig.role,
            action: 'QA_OVERRIDE_SIGNED',
            targetName: sel.originalFileName,
            artifactNumber: sel.proposed.artifactNumber,
            summary: `QA Override executed to promote from Holding Pen. Justification: "${justification}".`,
            sha256: sel.sha256,
            signatureMeaning: sig.meaning,
          });
          await persistActiveStudy();
          state.currentView = 'staging';
          renderAll();
          showToast('QA Override signed — document promoted to Ready to Be Processed.');
        },
      });
    });

    document.getElementById('btnRejectWithdraw')?.addEventListener('click', async () => {
      study.holdingPen = study.holdingPen.filter((h) => h.id !== sel.id);
      appendAuditEvent(study, {
        action: 'HOLDING_PEN_WITHDRAWN',
        targetName: sel.originalFileName,
        artifactNumber: sel.proposed.artifactNumber,
        summary: `Rejected & withdrew defective submission "${sel.originalFileName}" from Holding Pen.`,
        sha256: sel.sha256,
      });
      await persistActiveStudy();
      renderAll();
      showToast(`Withdrew ${sel.originalFileName} from Holding Pen.`);
    });
  }

  async function promoteRemediatedHoldingItem(study, holdItem, fileName, newText) {
    const newSha = await window.TMF_API.sha256Hex(`${fileName}::${newText}`);
    const recheck = window.TMF_API.runDeterministicClassifyAndQc(study, fileName, newText, newSha);
    if (recheck.routedTo === 'holding_pen') {
      holdItem.extractedText = newText;
      holdItem.failedChecks = recheck.failedChecks;
      holdItem.sha256 = newSha;
      await persistActiveStudy();
      renderAll();
      showToast(`Still failing ${recheck.failedChecks.length} check(s): ${recheck.failedChecks.map((f) => f.checkId).join(', ')}.`, 'error');
      return;
    }

    // Preserve structuredMeta (e.g., 1572 Sec 6 Nair addition!) when remediating!
    if (holdItem.proposed && holdItem.proposed.structuredMeta && !recheck.proposed.structuredMeta) {
      recheck.proposed.structuredMeta = holdItem.proposed.structuredMeta;
    }

    study.holdingPen = study.holdingPen.filter((h) => h.id !== holdItem.id);
    const stgItem = {
      id: 'stg-' + Date.now().toString(36),
      ingestedAtUtc: new Date().toISOString(),
      ingestedBy: `${state.user.firstName} ${state.user.lastName} (Remediated Replacement)`,
      originalFileName: fileName,
      fileSizeKb: holdItem.fileSizeKb || 280,
      sha256: newSha,
      aiConfidence: 99,
      aiRationale: `Remediated from Holding Pen — all ALCOA+ & Study Custom checks now PASS.`,
      extractedText: newText,
      qcResults: recheck.qcResults,
      proposed: recheck.proposed,
    };
    study.stagingQueue.unshift(stgItem);
    state.selectedStagingId = stgItem.id;
    state.stagingDraft = JSON.parse(JSON.stringify(stgItem.proposed));

    appendAuditEvent(study, {
      action: 'HOLDING_PEN_REMEDIATED',
      targetName: fileName,
      artifactNumber: stgItem.proposed.artifactNumber,
      summary: `Remediated "${holdItem.originalFileName}" → "${fileName}". Passed ${recheck.qcResults.length}/${recheck.qcResults.length} ALCOA+ & Study checks; promoted to Ready to Be Processed.`,
      sha256: newSha,
    });

    await persistActiveStudy();
    state.currentView = 'staging';
    renderAll();
    showToast(`✅ Remediation verified! Promoted "${fileName}" to Ready to Be Processed.`);
  }

  // ==========================================================================
  // VIEW 3: READY TO BE PROCESSED (STAGING QUEUE — ACCEPT OR AMEND & FILE)
  // ==========================================================================

  const TRACKED_PROPOSED_FIELDS = [
    { key: 'artifactNumber', label: 'TMF Artifact #' },
    { key: 'artifactName', label: 'Artifact Name' },
    { key: 'veevaType', label: 'Veeva Type (type__v)' },
    { key: 'veevaSubtype', label: 'Veeva Subtype (subtype__v)' },
    { key: 'veevaClassification', label: 'Veeva Classification (classification__v)' },
    { key: 'level', label: 'Filing Level' },
    { key: 'canonicalFileName', label: 'Canonical File Name' },
    { key: 'description', label: 'Document Description' },
    { key: 'country', label: 'Country' },
    { key: 'siteNumber', label: 'Site Number' },
    { key: 'piName', label: 'Principal Investigator' },
    { key: 'personName', label: 'Subject / Staff Person' },
    { key: 'personRole', label: 'Staff Functional Role' },
    { key: 'version', label: 'Version #' },
    { key: 'documentDate', label: 'Document Date' },
    { key: 'expirationDate', label: 'Expiration Date' },
    { key: 'language', label: 'Language' },
  ];

  function computeProposedDiffs(originalProposed, draftProposed) {
    const diffs = [];
    TRACKED_PROPOSED_FIELDS.forEach((f) => {
      const before = String((originalProposed && originalProposed[f.key]) || '').trim();
      const after = String((draftProposed && draftProposed[f.key]) || '').trim();
      if (before !== after) {
        diffs.push({ field: f.label, key: f.key, before: before || '(empty)', after: after || '(empty)' });
      }
    });
    return diffs;
  }

  function renderStagingQueueView(root, study) {
    const queue = study.stagingQueue || [];
    if (queue.length === 0) {
      root.innerHTML = `
        <div class="card">
          <div class="card-body" style="text-align:center;padding:42px 24px">
            <div style="font-size:40px;margin-bottom:8px">✅</div>
            <h2 style="margin:0 0 6px;font-family:'Plus Jakarta Sans',sans-serif">All Queued Documents Have Been Filed!</h2>
            <p style="color:#64748b;margin:0 0 16px">Ingest new documents or inspect your filed records in the <strong>eTMF Cabinet</strong>.</p>
            <div style="display:flex;gap:10px;justify-content:center">
              <button type="button" class="btn btn-primary" id="btnStagingGoIntake">+ Ingest Document(s)</button>
              <button type="button" class="btn btn-outline" id="btnStagingGoCabinet">🗂️ Open eTMF Cabinet →</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById('btnStagingGoIntake')?.addEventListener('click', () => { state.currentView = 'intake'; renderAll(); });
      document.getElementById('btnStagingGoCabinet')?.addEventListener('click', () => { state.currentView = 'cabinet'; renderAll(); });
      return;
    }

    let sel = queue.find((s) => s.id === state.selectedStagingId);
    if (!sel) {
      sel = queue[0];
      state.selectedStagingId = sel.id;
      state.stagingDraft = JSON.parse(JSON.stringify(sel.proposed));
    }
    if (!state.stagingDraft || state.stagingDraft._sourceId !== sel.id) {
      state.stagingDraft = { ...JSON.parse(JSON.stringify(sel.proposed)), _sourceId: sel.id };
    }
    const draft = state.stagingDraft;
    const toc = study.tocArtifacts || window.TMF_REF_MODEL.DEFAULT_DIA_ARTIFACTS;
    const vCfg = ensureStudyVeevaConfig(study);
    const veevaMode = isVeevaMirroredMode(study);
    const matchedArt = toc.find((a) => a.artifactNumber === draft.artifactNumber);
    if (!draft.veevaType) draft.veevaType = (matchedArt && matchedArt.veevaType) || draft.zoneName;
    if (!draft.veevaSubtype) draft.veevaSubtype = (matchedArt && matchedArt.veevaSubtype) || draft.sectionName;
    if (!draft.veevaClassification) draft.veevaClassification = (matchedArt && matchedArt.veevaClassification) || draft.artifactName;
    if (!draft.veevaTargetState) draft.veevaTargetState = vCfg.targetLifecycleState || 'Approved';
    if (!sel.proposed.veevaType) sel.proposed.veevaType = (matchedArt && matchedArt.veevaType) || sel.proposed.zoneName;
    if (!sel.proposed.veevaSubtype) sel.proposed.veevaSubtype = (matchedArt && matchedArt.veevaSubtype) || sel.proposed.sectionName;
    if (!sel.proposed.veevaClassification) sel.proposed.veevaClassification = (matchedArt && matchedArt.veevaClassification) || sel.proposed.artifactName;

    const veevaPreview = window.TMF_REF_MODEL.mapDiaToVeevaHierarchy({ ...draft, sha256: sel.sha256 }, study.code, toc);
    const diffs = computeProposedDiffs(sel.proposed, draft);

    root.innerHTML = `
      <div class="split-layout">
        <!-- Left Staging Queue -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">✅ Ready Queue (${queue.length})</h2>
              <p class="card-sub">ALCOA+ QC passed — staged for ${veevaMode ? 'Veeva MCP filing' : 'eTMF filing'}</p>
            </div>
            ${queue.length > 1 ? `<button type="button" id="btnBatchFileAll" class="btn btn-emerald btn-sm">⚡ Batch File All (${queue.length})</button>` : ''}
          </div>
          <div class="card-body">
            <div class="queue-list">
              ${queue.map((item) => `
                <div class="queue-item ${item.id === sel.id ? 'selected' : ''}" data-select-staging="${esc(item.id)}">
                  <div style="display:flex;justify-content:space-between;gap:6px;margin-bottom:4px">
                    <span class="badge badge-emerald">✓ QC Passed · ${item.aiConfidence || 98}%</span>
                    <span class="badge badge-indigo badge-mono">${esc(item.proposed.artifactNumber)}</span>
                  </div>
                  <div style="font-weight:700;font-size:12.8px;word-break:break-word">${esc(item.originalFileName)}</div>
                  <div style="font-size:11.5px;color:#0f766e;font-weight:600;margin-top:3px">→ ${esc(item.proposed.veevaClassification || item.proposed.artifactName)} · ${esc(item.proposed.level)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Right Proposed Classification & Metadata Inspector -->
        <div class="card">
          <div class="card-header">
            <div style="flex:1">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="badge badge-emerald">✓ ${(sel.qcResults || []).length}/${(sel.qcResults || []).length} ALCOA+ &amp; Study Checks Passed</span>
                <span class="badge badge-indigo">AI Match Confidence: ${sel.aiConfidence || 98}%</span>
                <span class="badge badge-slate badge-mono">SHA-256: ${esc(sel.sha256.slice(0, 16))}…</span>
              </div>
              <h2 class="card-title clickable-doc-title" id="btnOpenStagingDocTitle" style="margin-top:6px" title="Click to preview original document &amp; verified ALCOA+ anchors">
                <span>📄 ${esc(sel.originalFileName)}</span>
                <span class="title-inspect-chip">🔍 Preview Document</span>
              </h2>
              <p class="card-sub"><strong>AI Classification Rationale:</strong> ${esc(sel.aiRationale)}</p>
            </div>
            <button type="button" id="btnOpenStagingInspectorTop" class="btn btn-outline btn-sm">🔍 View Document</button>
          </div>

          <div class="card-body">
            ${diffs.length > 0 ? `
              <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:10px;padding:11px 14px;margin-bottom:14px">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                  <strong style="color:#92400e;font-size:12.8px">✎ User Metadata Amendments (${diffs.length} field${diffs.length === 1 ? '' : 's'} modified from AI proposal — logged in 21 CFR Part 11 Audit Trail)</strong>
                  <button type="button" id="btnRevertStagingEdits" class="btn btn-outline btn-sm">↺ Revert to AI Proposal</button>
                </div>
                <div style="display:flex;flex-direction:column;gap:4px">
                  ${diffs.map((d) => `<div class="diff-pill"><strong>${esc(d.field)}:</strong> <span style="color:#64748b;text-decoration:line-through">${esc(d.before)}</span> → <strong style="color:#b45309">${esc(d.after)}</strong></div>`).join('')}
                </div>
              </div>
            ` : `
              <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:12.5px;color:#166534">
                ✨ <strong>Staged Against ${esc(study.tocName)}.</strong> Click <strong>${veevaMode ? `Approve & File to Veeva Vault via MCP` : `Accept All & File to eTMF`}</strong> below, or amend any classification, Veeva picklist, or metadata field inline.
              </div>
            `}

            <!-- TMF Index / Mirrored Veeva TOC Placement -->
            <div class="grid-2">
              <label class="field">
                <span>Mirrored Study Index Artifact # &amp; Classification *</span>
                <select id="stgArtifactSelect" class="${draft.artifactNumber !== sel.proposed.artifactNumber ? 'modified-field' : ''}">
                  ${toc.map((a) => `
                    <option value="${esc(a.artifactNumber)}" ${a.artifactNumber === draft.artifactNumber ? 'selected' : ''}>
                      ${esc(a.artifactNumber)} — ${esc(a.veevaClassification || a.artifactName)} (${esc(a.veevaType || 'Zone ' + a.zoneId)} · ${esc(a.level)})
                    </option>
                  `).join('')}
                </select>
              </label>
              <label class="field">
                <span>TMF / Veeva Owning Scope Level *</span>
                <select id="stgLevelSelect" class="${draft.level !== sel.proposed.level ? 'modified-field' : ''}">
                  <option value="Trial" ${draft.level === 'Trial' ? 'selected' : ''}>Study Level (Trial Central)</option>
                  <option value="Country" ${draft.level === 'Country' ? 'selected' : ''}>Study Country Level</option>
                  <option value="Site" ${draft.level === 'Site' ? 'selected' : ''}>Study Site Level</option>
                </select>
              </label>
            </div>

            <!-- Editable Mirrored Veeva Vault 3-Tier Taxonomy & Pre-Flight MCP Validator -->
            <div style="background:linear-gradient(135deg,#f0fdfa 0%,#eff6ff 100%);border:1px solid ${veevaPreview.validationReady ? '#99f6e4' : '#f59e0b'};border-radius:10px;padding:11px 14px;margin-bottom:12px;font-size:12px;color:#0f172a">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:8px">
                <strong style="color:#0f766e">🔌 Mirrored Veeva Vault eTMF Target Payload (<code>${esc(vCfg.vaultDns)}</code> · MCP Tool: <code>veeva_file_approved_document</code>)</strong>
                ${veevaPreview.validationReady
                  ? `<span class="badge badge-emerald">✓ All Required Veeva Picklists Valid</span>`
                  : `<span class="badge badge-amber">⚠️ Missing: ${esc(veevaPreview.missingRequiredFields.join(', '))}</span>`}
              </div>
              <div class="grid-3" style="margin-bottom:6px">
                <label class="field" style="margin-bottom:0">
                  <span>Veeva <code>type__v</code></span>
                  <input type="text" id="stgVeevaType" value="${esc(draft.veevaType || '')}" style="background:#fff;font-size:11.8px" />
                </label>
                <label class="field" style="margin-bottom:0">
                  <span>Veeva <code>subtype__v</code></span>
                  <input type="text" id="stgVeevaSubtype" value="${esc(draft.veevaSubtype || '')}" style="background:#fff;font-size:11.8px" />
                </label>
                <label class="field" style="margin-bottom:0">
                  <span>Veeva <code>classification__v</code></span>
                  <input type="text" id="stgVeevaClassification" value="${esc(draft.veevaClassification || '')}" style="background:#fff;font-size:11.8px" />
                </label>
              </div>
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;font-size:11.3px;color:#334155">
                <span><strong>Idempotent External ID:</strong> <code>${esc(veevaPreview.external_id__v)}</code> · <strong>Version:</strong> <code>v${veevaPreview.major_version_number__v}.${veevaPreview.minor_version_number__v}</code></span>
                <span><strong>Target Vault State:</strong> <code>${esc(vCfg.targetLifecycleState || 'Approved')}</code></span>
              </div>
            </div>

            <!-- Standardized File Name -->
            <label class="field">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span>Proposed Standardized eTMF File Name *</span>
                <button type="button" id="btnRebuildCanonicalName" class="mini-link-btn" style="color:#0d9488">↻ Auto-Rebuild Canonical Name</button>
              </div>
              <input type="text" id="stgCanonicalName" value="${esc(draft.canonicalFileName)}" class="${draft.canonicalFileName !== sel.proposed.canonicalFileName ? 'modified-field' : ''}" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:600" />
            </label>

            <label class="field">
              <span>Document Description *</span>
              <textarea id="stgDescription" rows="2" class="${draft.description !== sel.proposed.description ? 'modified-field' : ''}">${esc(draft.description)}</textarea>
            </label>

            <!-- Site, Country, PI & Person Metadata -->
            <div class="grid-3">
              <label class="field">
                <span>Country</span>
                <input type="text" id="stgCountry" value="${esc(draft.country || '')}" placeholder="e.g., USA, Germany" class="${draft.country !== sel.proposed.country ? 'modified-field' : ''}" />
              </label>
              <label class="field">
                <span>Site Number (if Site-level)</span>
                <input type="text" id="stgSiteNumber" list="studySiteNumbersList" value="${esc(draft.siteNumber || '')}" placeholder="e.g., 104" class="${draft.siteNumber !== sel.proposed.siteNumber ? 'modified-field' : ''}" />
                <datalist id="studySiteNumbersList">
                  ${(study.sites || []).map((s) => `<option value="${esc(s.siteNumber)}">${esc(s.institution)} (${esc(s.piName)})</option>`).join('')}
                </datalist>
              </label>
              <label class="field">
                <span>Site Principal Investigator</span>
                <input type="text" id="stgPiName" value="${esc(draft.piName || '')}" placeholder="e.g., Dr. Elena Vance, MD, PhD" class="${draft.piName !== sel.proposed.piName ? 'modified-field' : ''}" />
              </label>
            </div>

            <div class="grid-3">
              <label class="field">
                <span>Credentialed Person / Signatory</span>
                <input type="text" id="stgPersonName" value="${esc(draft.personName || '')}" placeholder="e.g., Dr. Priya Nair, MD" class="${draft.personName !== sel.proposed.personName ? 'modified-field' : ''}" />
              </label>
              <label class="field">
                <span>Functional Role</span>
                <input type="text" id="stgPersonRole" value="${esc(draft.personRole || '')}" placeholder="PI / Sub-Investigator / Pharmacist" class="${draft.personRole !== sel.proposed.personRole ? 'modified-field' : ''}" />
              </label>
              <label class="field">
                <span>Version Number</span>
                <input type="text" id="stgVersion" value="${esc(draft.version || '1.0')}" class="${draft.version !== sel.proposed.version ? 'modified-field' : ''}" />
              </label>
            </div>

            <div class="grid-3">
              <label class="field">
                <span>Document / Effective Date</span>
                <input type="date" id="stgDocDate" value="${esc(draft.documentDate || '')}" class="${draft.documentDate !== sel.proposed.documentDate ? 'modified-field' : ''}" />
              </label>
              <label class="field">
                <span>Expiration / Renewal Date</span>
                <input type="date" id="stgExpDate" value="${esc(draft.expirationDate || '')}" class="${draft.expirationDate !== sel.proposed.expirationDate ? 'modified-field' : ''}" />
              </label>
              <label class="field">
                <span>Blinding Security Firewall</span>
                <select id="stgBlindingSelect">
                  <option value="blinded" ${draft.blindingAccess !== 'unblinded' ? 'selected' : ''}>🔓 Blinded — Standard Study Team</option>
                  <option value="unblinded" ${draft.blindingAccess === 'unblinded' ? 'selected' : ''}>🔒 Unblinded Restricted (Pharmacy / IRT / DMC)</option>
                </select>
              </label>
            </div>

            <!-- Source Preview + QC Checklist Collapsible -->
            <details style="margin:8px 0 14px">
              <summary style="cursor:pointer;font-weight:700;font-size:12.5px;color:#334155">🔍 Inspect Extracted Document Text &amp; Individual ALCOA+ Check Results (${(sel.qcResults || []).length} Passed)</summary>
              <div style="margin-top:10px" class="doc-preview-box">${esc(sel.extractedText || '')}</div>
              <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
                ${(sel.qcResults || []).map((q) => `<span class="badge badge-emerald" title="${esc(q.note)}">✓ ${esc(q.checkId)}: ${esc(q.title)}</span>`).join('')}
              </div>
            </details>

            <!-- Action Footer -->
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;padding-top:12px;border-top:1px solid var(--border)">
              <button type="button" id="btnSendStagingToHolding" class="btn btn-rose-soft btn-sm">🛑 Flag Issue &amp; Move to Holding Pen</button>
              <button type="button" id="btnApproveAndFile" class="btn ${diffs.length > 0 ? 'btn-primary' : 'btn-emerald'}">
                ${veevaMode
                  ? (diffs.length > 0
                    ? `🔌 Approve ${diffs.length} Amendment${diffs.length === 1 ? '' : 's'} &amp; File to Veeva Vault via MCP (Part 11)`
                    : '🔌 Approve &amp; File to Veeva Vault via MCP (21 CFR Part 11)')
                  : (diffs.length > 0
                    ? `🔏 Approve ${diffs.length} Amendment${diffs.length === 1 ? '' : 's'} &amp; File to eTMF (21 CFR Part 11)`
                    : '✓ Accept All Proposed Assignments &amp; File to eTMF (21 CFR Part 11)')}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-select-staging]').forEach((el) => {
      el.addEventListener('click', () => {
        state.selectedStagingId = el.dataset.selectStaging;
        const picked = queue.find((x) => x.id === state.selectedStagingId);
        if (picked) state.stagingDraft = { ...JSON.parse(JSON.stringify(picked.proposed)), _sourceId: picked.id };
        renderAll();
      });
    });

    document.getElementById('btnOpenStagingDocTitle')?.addEventListener('click', () => {
      openHoldingOrStagingVisualInspector(study, sel, 'staging', 1);
    });
    document.getElementById('btnOpenStagingInspectorTop')?.addEventListener('click', () => {
      openHoldingOrStagingVisualInspector(study, sel, 'staging', 1);
    });

    const syncDraftFromInputs = (rebuildName = false) => {
      const artNum = document.getElementById('stgArtifactSelect').value;
      const artObj = toc.find((a) => a.artifactNumber === artNum);
      if (artObj && artNum !== draft.artifactNumber) {
        draft.artifactNumber = artObj.artifactNumber;
        draft.zoneId = artObj.zoneId;
        draft.zoneName = artObj.zoneName;
        draft.sectionId = artObj.sectionId;
        draft.sectionName = artObj.sectionName;
        draft.artifactName = artObj.artifactName;
        draft.veevaType = artObj.veevaType || artObj.zoneName;
        draft.veevaSubtype = artObj.veevaSubtype || artObj.sectionName;
        draft.veevaClassification = artObj.veevaClassification || artObj.artifactName;
        draft.shortCode = artObj.shortCode;
        draft.level = artObj.level;
        rebuildName = true;
      } else {
        draft.level = document.getElementById('stgLevelSelect').value;
        const vtEl = document.getElementById('stgVeevaType');
        const vsEl = document.getElementById('stgVeevaSubtype');
        const vcEl = document.getElementById('stgVeevaClassification');
        if (vtEl) draft.veevaType = vtEl.value.trim();
        if (vsEl) draft.veevaSubtype = vsEl.value.trim();
        if (vcEl) draft.veevaClassification = vcEl.value.trim();
      }

      draft.description = document.getElementById('stgDescription').value;
      draft.country = document.getElementById('stgCountry').value.trim();
      const nextSite = document.getElementById('stgSiteNumber').value.trim();
      if (nextSite !== draft.siteNumber) {
        draft.siteNumber = nextSite;
        const foundSite = (study.sites || []).find((s) => String(s.siteNumber) === nextSite);
        if (foundSite) {
          draft.piName = foundSite.piName;
          draft.country = foundSite.country;
        }
      } else {
        draft.piName = document.getElementById('stgPiName').value.trim();
      }
      draft.personName = document.getElementById('stgPersonName').value.trim();
      draft.personRole = document.getElementById('stgPersonRole').value.trim();
      draft.version = document.getElementById('stgVersion').value.trim();
      draft.documentDate = document.getElementById('stgDocDate').value;
      draft.expirationDate = document.getElementById('stgExpDate').value;
      const blindSel = document.getElementById('stgBlindingSelect');
      if (blindSel) draft.blindingAccess = blindSel.value;

      if (rebuildName) {
        const ext = (sel.originalFileName.split('.').pop() || 'pdf').toLowerCase();
        draft.canonicalFileName = window.TMF_REF_MODEL.buildCanonicalFileName({
          studyCode: study.code,
          level: draft.level,
          country: draft.country,
          siteNumber: draft.siteNumber,
          shortCode: draft.shortCode,
          artifactNumber: draft.artifactNumber,
          personName: draft.level === 'Site' ? draft.personName : '',
          version: draft.version,
          documentDate: draft.documentDate,
          originalExt: ext,
        });
      } else {
        draft.canonicalFileName = document.getElementById('stgCanonicalName').value.trim();
      }
      renderStagingQueueView(root, study);
    };

    ['stgArtifactSelect', 'stgLevelSelect', 'stgSiteNumber', 'stgDocDate', 'stgExpDate', 'stgBlindingSelect'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => syncDraftFromInputs(id === 'stgArtifactSelect'));
    });
    ['stgCanonicalName', 'stgDescription', 'stgCountry', 'stgPiName', 'stgPersonName', 'stgPersonRole', 'stgVersion', 'stgVeevaType', 'stgVeevaSubtype', 'stgVeevaClassification'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => syncDraftFromInputs(false));
    });

    document.getElementById('btnRebuildCanonicalName')?.addEventListener('click', () => syncDraftFromInputs(true));
    document.getElementById('btnRevertStagingEdits')?.addEventListener('click', () => {
      state.stagingDraft = { ...JSON.parse(JSON.stringify(sel.proposed)), _sourceId: sel.id };
      renderStagingQueueView(root, study);
    });

    document.getElementById('btnSendStagingToHolding')?.addEventListener('click', async () => {
      const reason = prompt('Enter QC deficiency note for routing this document back to the Remediation Holding Pen:');
      if (!reason) return;
      study.stagingQueue = study.stagingQueue.filter((s) => s.id !== sel.id);
      const holdItem = {
        id: 'hld-' + Date.now().toString(36),
        ingestedAtUtc: sel.ingestedAtUtc,
        ingestedBy: sel.ingestedBy,
        originalFileName: sel.originalFileName,
        fileSizeKb: sel.fileSizeKb,
        sha256: sel.sha256,
        remediationStatus: 'Awaiting Site Fix',
        assignedOwner: draft.piName || 'TMF Quality Team',
        queryNote: reason,
        extractedText: sel.extractedText,
        failedChecks: [{
          checkId: 'MANUAL-QC',
          pillar: 'Reviewer Rejection',
          severity: 'blocker',
          title: 'Flagged by TMF Specialist During Final Staging Review',
          detail: reason,
          remediationHint: 'Resolve reviewer finding and re-submit.',
        }],
        proposed: draft,
      };
      study.holdingPen.unshift(holdItem);
      state.selectedHoldingId = holdItem.id;
      appendAuditEvent(study, {
        action: 'MANUAL_ROUTED_TO_HOLDING_PEN',
        targetName: sel.originalFileName,
        artifactNumber: draft.artifactNumber,
        summary: `Reviewer moved staged document to Holding Pen. Reason: "${reason}".`,
        sha256: sel.sha256,
      });
      await persistActiveStudy();
      state.currentView = 'holding';
      renderAll();
      showToast('Moved document to Remediation Holding Pen.', 'warning');
    });

    document.getElementById('btnApproveAndFile')?.addEventListener('click', () => {
      const currentDiffs = computeProposedDiffs(sel.proposed, draft);
      openPart11SignatureModal({
        title: currentDiffs.length > 0
          ? `🔏 21 CFR Part 11 Sign-Off — Approve ${currentDiffs.length} Metadata Amendment(s) & File to eTMF`
          : '🔏 21 CFR Part 11 Sign-Off — Accept AI Assignments & File to Official eTMF',
        subtitle: `Filing "${draft.canonicalFileName}" into Zone ${draft.zoneId} → ${draft.artifactNumber} (${draft.artifactName}).`,
        docSha256: sel.sha256,
        defaultMeaning: currentDiffs.length > 0
          ? 'QC Verified, Metadata Amended & Approved for Official eTMF Filing'
          : 'QC Verified & Approved for Official eTMF Filing',
        requireJustification: currentDiffs.length > 0,
        changes: currentDiffs,
        allowVeevaPush: true,
        onSigned: async (sig, reasonNote, pushToVeeva) => {
          await finalizeFilingToCabinet(study, sel, draft, currentDiffs, sig, reasonNote, false, pushToVeeva);
        },
      });
    });

    document.getElementById('btnBatchFileAll')?.addEventListener('click', () => {
      openPart11SignatureModal({
        title: `⚡ 21 CFR Part 11 Batch Sign-Off — Accept & File All ${queue.length} QC-Passed Documents`,
        subtitle: `Executes dual-component §11.200 electronic signature across all ${queue.length} QC-passed documents in the Ready Queue.`,
        docSha256: queue[0].sha256,
        defaultMeaning: 'Batch QC Verified & Approved for Official eTMF Filing',
        requireJustification: false,
        changes: [],
        allowVeevaPush: true,
        onSigned: async (sig, _reason, pushToVeeva) => {
          const items = [...queue];
          for (const it of items) {
            await finalizeFilingToCabinet(study, it, it.proposed, [], sig, '', true, pushToVeeva);
          }
          await persistActiveStudy();
          state.currentView = 'cabinet';
          renderAll();
          showToast(`✅ Batch filed all ${items.length} documents into the eTMF Cabinet${pushToVeeva ? ' & synced to Veeva Vault' : ''}!`);
        },
      });
    });
  }

  function ensureStudyVeevaConfig(study) {
    if (!study.veevaConfig) {
      study.veevaConfig = {
        enabled: true,
        operatingMode: 'veeva_mirrored',
        connectionMode: 'sandbox',
        vaultDns: 'apexbio-clinical.veevavault.com',
        apiVersion: 'v25.1',
        authType: 'user_pass',
        username: 'svc.podium.tmf@cadenceclinical.com',
        targetLifecycleState: 'Approved',
        autoPushOnPart11Sign: true,
      };
    }
    if (!study.veevaConfig.operatingMode) {
      study.veevaConfig.operatingMode = 'veeva_mirrored';
    }
    return study.veevaConfig;
  }

  function isVeevaMirroredMode(study) {
    if (!study) return true;
    const cfg = ensureStudyVeevaConfig(study);
    return cfg.operatingMode !== 'standalone_vault';
  }

  async function finalizeFilingToCabinet(study, stgItem, finalMeta, diffs, sig, reasonNote, skipSaveRender, pushToVeeva) {
    if (!assertWritable()) return;
    study.stagingQueue = study.stagingQueue.filter((s) => s.id !== stgItem.id);
    const toc = study.tocArtifacts || window.TMF_REF_MODEL.DEFAULT_DIA_ARTIFACTS;
    const matchedToc = toc.find((a) => a.artifactNumber === finalMeta.artifactNumber);
    const filedRecord = {
      id: 'tmf-doc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
      originalFileName: stgItem.originalFileName,
      canonicalFileName: finalMeta.canonicalFileName,
      artifactNumber: finalMeta.artifactNumber,
      zoneId: finalMeta.zoneId,
      zoneName: finalMeta.zoneName,
      sectionId: finalMeta.sectionId,
      sectionName: finalMeta.sectionName,
      artifactName: finalMeta.artifactName,
      veevaType: finalMeta.veevaType || (matchedToc && matchedToc.veevaType) || finalMeta.zoneName,
      veevaSubtype: finalMeta.veevaSubtype || (matchedToc && matchedToc.veevaSubtype) || finalMeta.sectionName,
      veevaClassification: finalMeta.veevaClassification || (matchedToc && matchedToc.veevaClassification) || finalMeta.artifactName,
      shortCode: finalMeta.shortCode,
      level: finalMeta.level,
      lifecycleStatus: 'Effective',
      blindingAccess: finalMeta.blindingAccess || stgItem.proposed.blindingAccess || 'blinded',
      binaryStored: Boolean(stgItem.binaryStored),
      mimeType: stgItem.mimeType || 'application/pdf',
      description: finalMeta.description,
      studyCode: study.code,
      country: finalMeta.country || '',
      siteNumber: finalMeta.siteNumber || '',
      piName: finalMeta.piName || '',
      personName: finalMeta.personName || '',
      personRole: finalMeta.personRole || '',
      version: finalMeta.version || '1.0',
      documentDate: finalMeta.documentDate || new Date().toISOString().slice(0, 10),
      expirationDate: finalMeta.expirationDate || '',
      language: finalMeta.language || 'English',
      sha256: stgItem.sha256,
      aiConfidence: stgItem.aiConfidence || 98,
      qcSummary: { passed: (stgItem.qcResults || []).length, total: (stgItem.qcResults || []).length, overridden: Boolean(stgItem.qaOverridden) },
      structuredMeta: finalMeta.structuredMeta || stgItem.proposed.structuredMeta,
      extractedText: stgItem.extractedText,
      filedAtUtc: sig.signedAtUtc,
      filedBy: `${sig.printedName} (${sig.email})`,
      amendmentReason: reasonNote || '',
      amendments: diffs,
      part11Signature: {
        printedName: sig.printedName,
        email: sig.email,
        role: sig.role,
        meaning: sig.meaning,
        signedAtUtc: sig.signedAtUtc,
        sha256: stgItem.sha256,
      },
    };
    study.filedDocuments.unshift(filedRecord);

    // Automatic Version Lineage & Supersession (e.g., v2.0 transitions v1.0 -> Superseded!)
    let supersededList = [];
    if (window.TMF_VAULT_ENGINE) {
      supersededList = window.TMF_VAULT_ENGINE.applyVersionSupersession(study, filedRecord);
      if (supersededList.length > 0) {
        const priorDoc = filedRecord.supersedesDocId
          ? (study.filedDocuments || []).find((d) => d.id === filedRecord.supersedesDocId)
          : null;
        if (priorDoc && priorDoc.veevaVaultSync && priorDoc.veevaVaultSync.vaultDocId) {
          filedRecord.supersedesVaultDocId = priorDoc.veevaVaultSync.vaultDocId;
        }
        appendAuditEvent(study, {
          actorName: sig.printedName,
          actorEmail: sig.email,
          actorRole: sig.role,
          action: 'DOCUMENT_SUPERSEDED',
          targetName: filedRecord.canonicalFileName,
          artifactNumber: filedRecord.artifactNumber,
          summary: `Filing v${filedRecord.version} automatically transitioned prior effective version(s) [${supersededList.join(', ')}] to SUPERSEDED with permanent lineage links.`,
          sha256: filedRecord.sha256,
        });
      }
    }

    appendAuditEvent(study, {
      actorName: sig.printedName,
      actorEmail: sig.email,
      actorRole: sig.role,
      action: diffs.length > 0 ? 'METADATA_AMENDED_AND_FILED' : 'PART11_FILED_TO_TMF',
      targetName: filedRecord.canonicalFileName,
      artifactNumber: filedRecord.artifactNumber,
      summary: diffs.length > 0
        ? `Amended ${diffs.length} AI-proposed field(s)${reasonNote ? ` (Reason: "${reasonNote}")` : ''} and approved "${filedRecord.canonicalFileName}" (${filedRecord.veevaType} > ${filedRecord.veevaClassification}).`
        : `Accepted all AI-proposed assignments and approved "${filedRecord.canonicalFileName}" (${filedRecord.veevaType} > ${filedRecord.veevaClassification}).`,
      sha256: filedRecord.sha256,
      signatureMeaning: sig.meaning,
      changes: diffs,
    });

    if (pushToVeeva) {
      try {
        const vCfg = ensureStudyVeevaConfig(study);
        const vRes = await window.TMF_API.pushDocumentsToVeeva(study.code, [filedRecord], vCfg, 'mcp', '', toc);
        if (vRes && Array.isArray(vRes.receipts) && vRes.receipts[0]) {
          const rcp = vRes.receipts[0].receipt;
          filedRecord.veevaVaultSync = rcp;
          delete filedRecord.veevaSyncPendingRetry;
          appendAuditEvent(study, {
            actorName: sig.printedName,
            actorEmail: sig.email,
            actorRole: 'Veeva Vault MCP Filing Connector',
            action: 'VEEVA_VAULT_FILED_VIA_MCP',
            targetName: filedRecord.canonicalFileName,
            artifactNumber: filedRecord.artifactNumber,
            summary: `MCP Tool "${rcp.mcpToolInvoked}" (${rcp.mcpTransactionId}) wrote WORM binary & mirrored metadata to Veeva Vault (${rcp.vaultDns} · ${rcp.vaultDocumentNumber} · ${rcp.mappedFields.type__v} > ${rcp.mappedFields.classification__v} · state="${rcp.lifecycleState}").`,
            sha256: filedRecord.sha256,
            signatureMeaning: 'Approved & Filed to Veeva Vault eTMF via MCP Connector',
          });
        }
      } catch (vErr) {
        filedRecord.veevaSyncPendingRetry = {
          failedAtUtc: new Date().toISOString(),
          error: vErr.message || 'Veeva Vault MCP write deferred',
        };
        showToast(`⏳ Part 11 approval saved — queued in Retry Veeva MCP Write (${vErr.message})`, 'warning');
      }
    }

    if (!skipSaveRender) {
      state.stagingDraft = null;
      await persistActiveStudy();
      renderAll();
      showToast(
        filedRecord.veevaVaultSync
          ? `🔌 Filed in Veeva Vault via MCP as ${filedRecord.veevaVaultSync.vaultDocumentNumber} (Audit Trail & WORM record retained in Podium TMF)!`
          : `🔏 Filed "${filedRecord.canonicalFileName}" into eTMF Zone ${filedRecord.zoneId} (${filedRecord.artifactNumber})!`
      );
    }
  }

  // ==========================================================================
  // 21 CFR PART 11 ELECTRONIC SIGNATURE MODAL
  // ==========================================================================

  function openPart11SignatureModal({ title, subtitle, docSha256, defaultMeaning, requireJustification, changes, allowVeevaPush, onSigned }) {
    const u = state.user || { email: 'admin@cadenceclinical.com', firstName: 'David', lastName: 'Nader', functionalTitle: 'Head of TMF Operations' };
    const activeStudy = getActiveStudy();
    const vCfg = activeStudy ? ensureStudyVeevaConfig(activeStudy) : null;
    openModal(`
      <div class="modal-header">
        <h3>${esc(title)}</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnClosePart11">✕</button>
      </div>
      <div class="modal-body">
        <p style="margin:0 0 12px;color:#475569;font-size:12.8px">${esc(subtitle)}</p>

        <div class="part11-seal" style="margin-bottom:14px">
          <div style="font-weight:800;color:#065f46;font-size:12.5px;margin-bottom:4px">🔏 21 CFR Part 11 (§11.50 / §11.70 / §11.200) Cryptographic Record Binding</div>
          <div style="font-size:11.8px;color:#1e293b">
            <strong>Printed Signer:</strong> ${esc(u.firstName)} ${esc(u.lastName)} (${esc(u.functionalTitle || u.role)})<br/>
            <strong>SHA-256 Document Digest:</strong> <code style="font-size:11px">${esc(docSha256)}</code>
          </div>
        </div>

        ${changes && changes.length > 0 ? `
          <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:10px;padding:10px 12px;margin-bottom:12px">
            <strong style="font-size:12px;color:#92400e">Tracked Field Amendments to Record in Audit Trail (${changes.length}):</strong>
            ${changes.map((c) => `<div style="font-size:11.8px;margin-top:3px">• <strong>${esc(c.field)}:</strong> "${esc(c.before)}" → <strong>"${esc(c.after)}"</strong></div>`).join('')}
          </div>
        ` : ''}

        <label class="field">
          <span>Signature Meaning (21 CFR §11.50) *</span>
          <select id="p11Meaning">
            <option value="${esc(defaultMeaning)}" selected>${esc(defaultMeaning)}</option>
            <option value="QC Verified & Approved for Official eTMF Filing">QC Verified &amp; Approved for Official eTMF Filing</option>
            <option value="Authoritative TMF Archival & Regulatory Release">Authoritative TMF Archival &amp; Regulatory Release</option>
            <option value="QA Exception Override & Promotion to Staging Queue">QA Exception Override &amp; Promotion to Staging Queue</option>
          </select>
        </label>

        ${requireJustification ? `
          <label class="field">
            <span>Mandatory Reason for Change / QA Justification (21 CFR §11.10(e)) *</span>
            <input type="text" id="p11Reason" required placeholder="e.g., Corrected sub-artifact classification / QA verified primary source renewal" />
          </label>
        ` : ''}

        ${allowVeevaPush && vCfg ? (isVeevaMirroredMode(activeStudy) ? `
          <label style="display:flex;align-items:center;gap:9px;background:#ecfdf5;border:1.5px solid #10b981;border-radius:9px;padding:10px 12px;margin-bottom:12px;cursor:pointer;font-size:12px;color:#065f46">
            <input type="checkbox" id="p11PushVeevaCb" ${vCfg.autoPushOnPart11Sign !== false ? 'checked' : ''} />
            <span><strong>🔌 Write to Veeva Vault via MCP Connector (<code>${esc(vCfg.vaultDns)}</code>):</strong> Stream WORM binary PDF + mirrored Veeva taxonomy to Veeva Vault &amp; store Veeva Document # receipt + Part 11 audit trail in Podium TMF</span>
          </label>
        ` : `
          <label style="display:flex;align-items:center;gap:9px;background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:10px 12px;margin-bottom:12px;cursor:pointer;font-size:12px;color:#334155">
            <input type="checkbox" id="p11PushVeevaCb" />
            <span><strong>📤 Optional Partner Export:</strong> Also mirror a copy to external Vault endpoint (<code>${esc(vCfg.vaultDns)}</code>)</span>
          </label>
        `) : ''}

        <div class="grid-2">
          <label class="field">
            <span>Re-Enter User ID (Work Email) *</span>
            <input type="email" id="p11Email" value="${esc(u.email)}" autocomplete="username" />
          </label>
          <label class="field">
            <span>Re-Enter Password ${window.TMF_API.getMode() === 'local' ? '(demo: password123)' : ''} *</span>
            <input type="password" id="p11Password" value="${window.TMF_API.getMode() === 'local' ? 'password123' : ''}" placeholder="Enter your password to sign" autocomplete="current-password" />
          </label>
        </div>
        <div id="p11Error" class="auth-error hidden"></div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelPart11">Cancel</button>
        <button type="button" class="btn btn-emerald" id="btnConfirmPart11">🔏 Execute 21 CFR Part 11 Signature</button>
      </div>
    `);

    document.getElementById('btnClosePart11').onclick = closeModal;
    document.getElementById('btnCancelPart11').onclick = closeModal;
    document.getElementById('btnConfirmPart11').onclick = async () => {
      const errEl = document.getElementById('p11Error');
      errEl.classList.add('hidden');
      const email = document.getElementById('p11Email').value.trim();
      const password = document.getElementById('p11Password').value;
      const meaning = document.getElementById('p11Meaning').value;
      const reasonEl = document.getElementById('p11Reason');
      const reason = reasonEl ? reasonEl.value.trim() : '';
      if (requireJustification && !reason) {
        errEl.textContent = '21 CFR §11.10(e) requires a brief Reason for Change / Justification.';
        errEl.classList.remove('hidden');
        return;
      }
      const btn = document.getElementById('btnConfirmPart11');
      btn.disabled = true;
      btn.textContent = 'Verifying Identity...';
      try {
        const res = await window.TMF_API.executePart11Signature({
          studyId: getActiveStudy().id,
          studyCode: getActiveStudy().code,
          email,
          password,
          docSha256,
          signatureMeaning: meaning,
          signerRole: u.functionalTitle || u.role || 'TMF Specialist',
        });
        const pushVeevaCb = document.getElementById('p11PushVeevaCb');
        const shouldPushVeeva = Boolean(pushVeevaCb && pushVeevaCb.checked);
        closeModal();
        await onSigned(res.signature, reason, shouldPushVeeva);
      } catch (err) {
        errEl.textContent = err.message || 'Signature re-authentication failed.';
        errEl.classList.remove('hidden');
        btn.disabled = false;
        btn.textContent = '🔏 Execute 21 CFR Part 11 Signature';
      }
    };
  }

  // ==========================================================================
  // VIEW 4: CROSS-DOCUMENT RECONCILIATION (DOA <-> 1572 <-> CV <-> MED LICENSE)
  // ==========================================================================

  function renderReconcileView(root, study) {
    const reports = window.TMF_API.computeSiteReconciliationMatrix(study);
    const filtered = state.reconcileSiteFilter === 'ALL'
      ? reports
      : reports.filter((r) => String(r.site.siteNumber) === state.reconcileSiteFilter);

    const totalStaff = reports.reduce((a, r) => a + r.rows.length, 0);
    const totalCrit = reports.reduce((a, r) => a + r.criticalCount, 0);
    const totalWarn = reports.reduce((a, r) => a + r.warningCount, 0);
    const totalAligned = reports.reduce((a, r) => a + r.alignedCount, 0);

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-teal">
          <div class="kpi-label">Delegated Site Staff Audited</div>
          <div class="kpi-val">${totalStaff}</div>
          <div class="kpi-sub">Across ${reports.length} active trial sites</div>
        </div>
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">100% Reconciled Staff</div>
          <div class="kpi-val">${totalAligned}</div>
          <div class="kpi-sub">DOA + 1572 + CV + License + GCP aligned</div>
        </div>
        <div class="kpi-card accent-rose">
          <div class="kpi-label">Critical BIMO Discrepancies</div>
          <div class="kpi-val">${totalCrit}</div>
          <div class="kpi-sub">Missing 1572 Sec 6, License, or CV</div>
        </div>
        <div class="kpi-card accent-amber">
          <div class="kpi-label">Expiring &lt;60d / Pending Staging</div>
          <div class="kpi-val">${totalWarn}</div>
          <div class="kpi-sub">Proactive credential renewal alerts</div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔗 Automated Site Essential Document Cross-Check (DOA ↔ 1572 ↔ CV ↔ Medical License ↔ GCP)</h2>
            <p class="card-sub">Click any document pill to inspect the filed eTMF record — or jump directly to the Holding Pen / Staging Queue when a pending fix is already ingested!</p>
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            <select id="reconcileSiteSelect" style="padding:7px 10px;border-radius:8px;border:1px solid #cbd5e1;font-weight:600">
              <option value="ALL" ${state.reconcileSiteFilter === 'ALL' ? 'selected' : ''}>All Sites (${reports.length})</option>
              ${reports.map((r) => `<option value="${esc(r.site.siteNumber)}" ${state.reconcileSiteFilter === String(r.site.siteNumber) ? 'selected' : ''}>Site ${esc(r.site.siteNumber)} — ${esc(r.site.institution)}</option>`).join('')}
            </select>
            <button type="button" id="btnRunOpusReconcile" class="btn btn-indigo-soft" ${state.reconcileAiBusy ? 'disabled' : ''}>
              ${state.reconcileAiBusy ? '✨ Claude Opus 5.5 Auditing...' : '✨ Run Claude Opus 5.5 Deep Cross-Document Audit'}
            </button>
          </div>
        </div>

        ${state.reconcileAiReport ? `
          <div class="card-body" style="background:linear-gradient(135deg,#eef2ff 0%,#f0fdfa 100%);border-bottom:1px solid var(--border)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span class="badge badge-indigo">✨ Claude Opus 5.5 Cross-Document BIMO Inspection Report</span>
              <button type="button" id="btnDismissAiReport" class="btn btn-outline btn-sm">Dismiss</button>
            </div>
            <div style="font-size:13px;line-height:1.6">${formatSimpleMarkdown(state.reconcileAiReport)}</div>
          </div>
        ` : ''}
      </div>

      ${filtered.map((rep) => `
        <div class="card">
          <div class="card-header">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="badge badge-blue">Site ${esc(rep.site.siteNumber)} · ${esc(rep.site.country)}</span>
                ${rep.criticalCount > 0
                  ? `<span class="badge badge-rose">🚨 ${rep.criticalCount} Critical Discrepanc${rep.criticalCount === 1 ? 'y' : 'ies'}</span>`
                  : rep.warningCount > 0
                  ? `<span class="badge badge-amber">⚠️ ${rep.warningCount} Renewal / Staging Alert</span>`
                  : `<span class="badge badge-emerald">✓ 100% Inspection Ready</span>`}
              </div>
              <h3 class="card-title" style="margin-top:5px">${esc(rep.site.institution)} — PI: ${esc(rep.site.piName)}</h3>
              <p class="card-sub">
                Active DOA: ${rep.latestDoa ? `<a href="#" data-open-filed="${esc(rep.latestDoa.id)}">${esc(rep.latestDoa.canonicalFileName)}</a>` : '<em>Missing DOA!</em>'}
                · Active 1572: ${rep.latest1572 ? `<a href="#" data-open-filed="${esc(rep.latest1572.id)}">${esc(rep.latest1572.canonicalFileName)}</a>` : '<em>Missing 1572!</em>'}
              </p>
            </div>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Delegated Staff &amp; Role</th>
                  <th>DOA Log (05.02.18)</th>
                  <th>Form FDA 1572 (05.02.02)</th>
                  <th>Signed CV (05.02.04)</th>
                  <th>Med / Prof License (05.02.05)</th>
                  <th>ICH GCP (05.02.07)</th>
                  <th>Cross-Document Verdict</th>
                </tr>
              </thead>
              <tbody>
                ${rep.rows.map((r) => `
                  <tr>
                    <td>
                      <strong>${esc(r.name)}</strong>
                      <div style="font-size:11.5px;color:#64748b">${esc(r.role)}</div>
                    </td>
                    <td>
                      ${r.onDoa
                        ? `<span class="badge badge-emerald" style="cursor:pointer" data-open-filed="${esc(r.doaDocId)}">✓ On DOA (${esc(r.doaStartDate || 'Active')})</span>`
                        : `<span class="badge badge-rose">✕ Missing on DOA</span>`}
                    </td>
                    <td>
                      ${!r.needs1572
                        ? `<span class="badge badge-slate">N/A (${esc(r.role.split(' ')[0])})</span>`
                        : r.on1572
                        ? `<span class="badge badge-emerald" style="cursor:pointer" data-open-filed="${esc(r.form1572DocId)}">✓ ${esc(r.form1572Section)}</span>`
                        : `<span class="badge badge-rose" style="cursor:pointer" data-jump-holding-art="05.02.02">✕ Missing Sec 6!</span>`}
                    </td>
                    <td>
                      ${r.cvDoc
                        ? `<span class="badge badge-emerald" style="cursor:pointer" data-open-filed="${esc(r.cvDoc.id)}">✓ Filed (${esc(r.cvDoc.documentDate)})</span>`
                        : r.isClinician
                        ? `<span class="badge badge-rose">✕ Missing CV</span>`
                        : `<span class="badge badge-slate">Optional</span>`}
                    </td>
                    <td>
                      ${!r.isClinician
                        ? `<span class="badge badge-slate">N/A</span>`
                        : r.licenseDoc
                        ? (r.licenseDoc.expirationDate && r.licenseDoc.expirationDate < r.todayIso
                            ? `<span class="badge badge-rose" style="cursor:pointer" data-open-filed="${esc(r.licenseDoc.id)}">🚨 Expired ${esc(r.licenseDoc.expirationDate)}</span>`
                            : r.licenseDoc.expirationDate && r.licenseDoc.expirationDate <= r.soonIso
                            ? `<span class="badge badge-amber" style="cursor:pointer" data-open-filed="${esc(r.licenseDoc.id)}">⚠️ Exp ${esc(r.licenseDoc.expirationDate)}</span>`
                            : `<span class="badge badge-emerald" style="cursor:pointer" data-open-filed="${esc(r.licenseDoc.id)}">✓ Active${r.licenseDoc.expirationDate ? ` (${esc(r.licenseDoc.expirationDate)})` : ''}</span>`)
                        : `<span class="badge badge-rose" style="cursor:pointer" data-jump-holding-art="05.02.05">✕ Missing License</span>`}
                    </td>
                    <td>
                      ${r.gcpDoc
                        ? `<span class="badge badge-emerald" style="cursor:pointer" data-open-filed="${esc(r.gcpDoc.id)}">✓ Filed</span>`
                        : r.stagingDocs.some((s) => s.proposed && s.proposed.artifactNumber === '05.02.07')
                        ? `<span class="badge badge-amber" style="cursor:pointer" data-jump-staging-person="${esc(r.name)}">⏳ In Ready Queue →</span>`
                        : `<span class="badge badge-amber">⚠️ Missing GCP</span>`}
                    </td>
                    <td>
                      ${r.findings.length === 0
                        ? `<span class="badge badge-emerald">✓ All Credentials Reconciled</span>`
                        : r.findings.map((f) => `<div style="font-size:11.8px;color:${r.severity === 'critical' ? '#be123c' : '#b45309'};margin-bottom:3px">• ${esc(f)}</div>`).join('')}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `).join('')}
    `;

    document.getElementById('reconcileSiteSelect')?.addEventListener('change', (e) => {
      state.reconcileSiteFilter = e.target.value;
      renderAll();
    });

    document.getElementById('btnDismissAiReport')?.addEventListener('click', () => {
      state.reconcileAiReport = '';
      renderAll();
    });

    root.querySelectorAll('[data-open-filed]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        const doc = (study.filedDocuments || []).find((d) => d.id === el.dataset.openFiled);
        if (doc) openFiledRecordModal(study, doc);
      });
    });

    root.querySelectorAll('[data-jump-holding-art]').forEach((el) => {
      el.addEventListener('click', () => {
        const match = (study.holdingPen || []).find((h) => h.proposed && h.proposed.artifactNumber === el.dataset.jumpHoldingArt);
        if (match) {
          state.selectedHoldingId = match.id;
          state.currentView = 'holding';
          renderAll();
          showToast(`Jumped to quarantined ${match.originalFileName} in Holding Pen.`);
        } else {
          showToast('No matching document in Holding Pen yet — request upload from site and ingest in Drop-Zone.', 'warning');
        }
      });
    });

    root.querySelectorAll('[data-jump-staging-person]').forEach((el) => {
      el.addEventListener('click', () => {
        const pName = el.dataset.jumpStagingPerson.toLowerCase();
        const match = (study.stagingQueue || []).find((s) => s.proposed && String(s.proposed.personName || '').toLowerCase().includes(pName.split(' ').pop().replace(/,/g, '')));
        if (match) {
          state.selectedStagingId = match.id;
          state.currentView = 'staging';
          renderAll();
        }
      });
    });

    document.getElementById('btnRunOpusReconcile')?.addEventListener('click', async () => {
      state.reconcileAiBusy = true;
      renderAll();
      const aiRes = await window.TMF_API.callClaudeOpusTmf('reconcile_site_docs', {
        studyCode: study.code,
        studyTitle: study.title,
        matrixSummary: reports.map((r) => ({
          siteNumber: r.site.siteNumber,
          institution: r.site.institution,
          piName: r.site.piName,
          staff: r.rows.map((st) => ({
            name: st.name,
            role: st.role,
            onDoa: st.onDoa,
            on1572: st.on1572,
            hasCv: Boolean(st.cvDoc),
            hasActiveLicense: Boolean(st.licenseDoc),
            licenseExpiry: st.licenseDoc ? st.licenseDoc.expirationDate : null,
            hasGcp: Boolean(st.gcpDoc),
            findings: st.findings,
          })),
        })),
      });

      const det = window.TMF_API.runDeterministicCopilotAnswer(study, 'doa 1572 cv license bimo audit');
      state.reconcileAiReport = (aiRes && aiRes.reportMarkdown) ? aiRes.reportMarkdown : (
        det.markdown +
        '\n\n### Recommended CAPA & Inspection Readiness Actions\n' +
        '1. **Remediate Quarantined 1572 & License in Holding Pen:** Obtain PI signature/date on Form FDA 1572 v2.0 (adding Sub-I Dr. Priya Nair to Section 6) and primary-source 2026–2028 MA Medical License renewal.\n' +
        '2. **Approve Queued GCP Certificate:** Execute Part 11 filing on Dr. Priya Nair’s CITI ICH GCP certificate currently sitting in **Ready to Be Processed**.\n' +
        '3. **Proactive 30-Day License Renewal:** Collect Washington Medical License renewal for Site 108 Sub-I Dr. Hannah Cho prior to `2027-01-07` and collect Pharmacist license/CV for Dr. Owen Brooks, PharmD.'
      );
      state.reconcileAiBusy = false;

      appendAuditEvent(study, {
        action: 'CROSS_DOC_AUDIT_RUN',
        targetName: `${study.code} Site Essential Document Matrix`,
        artifactNumber: '05.02.18 / 05.02.02',
        summary: `Executed Claude Opus 5.5 Cross-Document Reconciliation across ${reports.length} sites (${totalCrit} critical gap(s), ${totalWarn} warning(s)).`,
      });
      await persistActiveStudy();
      renderAll();
    });
  }

  // ==========================================================================
  // VIEW 5: OFFICIAL eTMF CABINET & CUSTOMIZABLE DIA TOC EXPLORER
  // ==========================================================================

  function renderCabinetView(root, study) {
    const toc = study.tocArtifacts || window.TMF_REF_MODEL.DEFAULT_DIA_ARTIFACTS;
    const allFiled = study.filedDocuments || [];
    const pass = state.activeInspectorPass;
    const unblindedAllowed = canViewUnblindedRecords();

    // Apply Inspector Pass scope filter when active
    const filed = allFiled.filter((d) => {
      if (pass) {
        if (Array.isArray(pass.allowedZones) && pass.allowedZones.length > 0 && !pass.allowedZones.includes('ALL') && !pass.allowedZones.includes(d.zoneId)) {
          return false;
        }
        if (pass.allowedSites && pass.allowedSites !== 'ALL' && d.level === 'Site' && String(d.siteNumber) !== String(pass.allowedSites)) {
          return false;
        }
      }
      return true;
    });

    const effectiveDocs = filed.filter((d) => (d.lifecycleStatus || 'Effective') !== 'Superseded');
    const supersededDocs = filed.filter((d) => d.lifecycleStatus === 'Superseded');
    const unblindedCount = filed.filter((d) => d.blindingAccess === 'unblinded').length;
    const todayIso = new Date().toISOString().slice(0, 10);
    const soon90Iso = new Date(Date.now() + 90 * 86400 * 1000).toISOString().slice(0, 10);

    // Group TOC zones dynamically (supports custom uploaded zones too!)
    const zoneMap = new Map();
    window.TMF_REF_MODEL.DIA_ZONES.forEach((z) => {
      zoneMap.set(z.zoneId, { ...z, artifactCount: 0, filedCount: 0 });
    });
    toc.forEach((a) => {
      if (!zoneMap.has(a.zoneId)) {
        zoneMap.set(a.zoneId, { zoneId: a.zoneId, zoneName: a.zoneName, icon: '📁', artifactCount: 0, filedCount: 0 });
      }
      zoneMap.get(a.zoneId).artifactCount++;
    });
    filed.forEach((d) => {
      if (zoneMap.has(d.zoneId)) zoneMap.get(d.zoneId).filedCount++;
    });
    const zones = Array.from(zoneMap.values()).filter((z) => {
      if (pass && Array.isArray(pass.allowedZones) && !pass.allowedZones.includes('ALL') && !pass.allowedZones.includes(z.zoneId)) {
        return false;
      }
      return z.artifactCount > 0 || z.filedCount > 0;
    });

    const expiringCount = effectiveDocs.filter((d) => d.expirationDate && d.expirationDate <= soon90Iso).length;
    const veevaMode = isVeevaMirroredMode(study);
    const vCfg = ensureStudyVeevaConfig(study);
    const veevaSyncedCount = filed.filter((d) => d.veevaVaultSync && d.veevaVaultSync.synced).length;
    const pendingVeevaDocs = filed.filter((d) => !d.veevaVaultSync || !d.veevaVaultSync.synced);

    const q = state.cabinetSearch.trim().toLowerCase();
    const visibleDocs = filed.filter((d) => {
      if (state.cabinetZoneFilter !== 'ALL' && d.zoneId !== state.cabinetZoneFilter) return false;
      if (state.cabinetLevelFilter !== 'ALL' && d.level !== state.cabinetLevelFilter) return false;
      if (state.cabinetSiteFilter !== 'ALL' && String(d.siteNumber) !== state.cabinetSiteFilter) return false;
      if (state.cabinetLifecycleFilter === 'EFFECTIVE' && (d.lifecycleStatus || 'Effective') === 'Superseded') return false;
      if (state.cabinetLifecycleFilter === 'SUPERSEDED' && d.lifecycleStatus !== 'Superseded') return false;
      if (state.cabinetExpiryFilter === 'EXPIRING_90' && (!d.expirationDate || d.expirationDate > soon90Iso)) return false;
      if (q) {
        const redactedForSearch = d.blindingAccess === 'unblinded' && !unblindedAllowed;
        const syncDocNum = (d.veevaVaultSync && d.veevaVaultSync.vaultDocumentNumber) || '';
        const hay = redactedForSearch
          ? `unblinded restricted zone ${d.zoneId} ${d.artifactNumber}`.toLowerCase()
          : `${d.canonicalFileName} ${d.originalFileName} ${d.artifactNumber} ${d.artifactName} ${d.veevaClassification || ''} ${syncDocNum} ${d.description} ${d.personName} ${d.piName} ${d.siteNumber} ${d.country}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">${veevaMode ? 'Filed in Veeva Vault via MCP' : 'Authoritative WORM Records'}</div>
          <div class="kpi-val">${veevaMode ? `${veevaSyncedCount} / ${filed.length}` : effectiveDocs.length}</div>
          <div class="kpi-sub">${veevaMode ? `${esc(vCfg.vaultDns)} · ${pendingVeevaDocs.length} pending MCP write` : `${supersededDocs.length} historical superseded · 100% SHA-256 WORM`}</div>
        </div>
        <div class="kpi-card accent-teal">
          <div class="kpi-label">Mirrored Study Index / TOC</div>
          <div class="kpi-val">${toc.length}</div>
          <div class="kpi-sub">${esc(study.tocName)}</div>
        </div>
        <div class="kpi-card ${unblindedAllowed ? 'accent-indigo' : 'accent-rose'}">
          <div class="kpi-label">Unblinded Security Firewall</div>
          <div class="kpi-val">${unblindedCount} <span style="font-size:13px;font-weight:600">Restricted</span></div>
          <div class="kpi-sub">${unblindedAllowed ? '🔓 Visible under Unblinded Clearance' : '🔒 Redacted for Blinded Team / Auditor'}</div>
        </div>
        <div class="kpi-card accent-amber">
          <div class="kpi-label">Expiring Within 90 Days</div>
          <div class="kpi-val">${expiringCount}</div>
          <div class="kpi-sub">Effective credentials / approvals radar</div>
        </div>
      </div>

      ${veevaMode && pendingVeevaDocs.length > 0 && !isInspectorReadOnly() ? `
        <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:12px;padding:11px 16px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
          <div style="font-size:12.5px;color:#92400e">
            <strong>⏳ ${pendingVeevaDocs.length} Part 11 Approved Record${pendingVeevaDocs.length === 1 ? '' : 's'} Ready to Write to Veeva Vault (<code>${esc(vCfg.vaultDns)}</code>)</strong> — Approved &amp; cryptographically locked in Podium TMF; click to execute MCP batch filing.
          </div>
          <button type="button" id="btnCabinetRetryVeevaBatch" class="btn btn-emerald btn-sm">🔌 Write All ${pendingVeevaDocs.length} Approved Record${pendingVeevaDocs.length === 1 ? '' : 's'} to Veeva via MCP</button>
        </div>
      ` : ''}

      <div class="cabinet-layout">
        <!-- Left 11-Zone DIA / Mirrored Veeva Index Tree -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${veevaMode ? '🔌 Mirrored Veeva Index' : '🏛️ Authoritative TMF TOC'}</h2>
              <p class="card-sub">${esc(study.tocName)}</p>
            </div>
            ${isInspectorReadOnly() ? '' : `<button type="button" id="btnOpenTocManager" class="btn btn-primary btn-sm">🔌 Upload / Mirror</button>`}
          </div>
          <div class="card-body">
            <div class="zone-tree">
              <button type="button" class="zone-node ${state.cabinetZoneFilter === 'ALL' ? 'active' : ''}" data-zone-pick="ALL">
                <span>🌐 All Mirrored Types / Zones</span>
                <span class="badge badge-indigo">${filed.length}</span>
              </button>
              ${zones.map((z) => `
                <button type="button" class="zone-node ${state.cabinetZoneFilter === z.zoneId ? 'active' : ''}" data-zone-pick="${esc(z.zoneId)}">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(z.icon)} <strong>${esc(z.zoneId)}</strong> · ${esc(z.zoneName)}</span>
                  <span class="badge ${z.filedCount > 0 ? 'badge-emerald' : 'badge-slate'}">${z.filedCount}</span>
                </button>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Right Filed Documents Explorer -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">${veevaMode ? `Mirrored Veeva eTMF Filing Ledger (${visibleDocs.length} of ${filed.length} shown)` : `Authoritative eTMF Vault of Record (${visibleDocs.length} of ${filed.length} shown)`}</h2>
              <p class="card-sub">Click any record to inspect its Veeva Vault MCP Filing Receipt, embedded WORM PDF-1.4 preview, SHA-256 verification, v1.0 → v2.0 lineage &amp; 21 CFR Part 11 signature.</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" id="btnExportCabinetZip" class="btn btn-primary btn-sm">📦 Export 25-Yr Archive (.zip)</button>
              <button type="button" id="btnExportCabinetCsv" class="btn btn-outline btn-sm">⬇ Ledger (.csv)</button>
            </div>
          </div>
          <div class="card-body">
            <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1fr;gap:8px;margin-bottom:14px">
              <input type="text" id="cabSearchInput" value="${esc(state.cabinetSearch)}" placeholder="Search Veeva Doc # (VV-ETMF-...), filename, artifact #, PI/Sub-I, site..." style="padding:8px 11px;border:1px solid #cbd5e1;border-radius:8px" />
              <select id="cabLifecycleSelect" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px">
                <option value="ALL" ${state.cabinetLifecycleFilter === 'ALL' ? 'selected' : ''}>Versions: All</option>
                <option value="EFFECTIVE" ${state.cabinetLifecycleFilter === 'EFFECTIVE' ? 'selected' : ''}>✓ Effective Only</option>
                <option value="SUPERSEDED" ${state.cabinetLifecycleFilter === 'SUPERSEDED' ? 'selected' : ''}>🕓 Superseded History</option>
              </select>
              <select id="cabLevelSelect" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px">
                <option value="ALL" ${state.cabinetLevelFilter === 'ALL' ? 'selected' : ''}>Level: All</option>
                <option value="Trial" ${state.cabinetLevelFilter === 'Trial' ? 'selected' : ''}>Study Level</option>
                <option value="Country" ${state.cabinetLevelFilter === 'Country' ? 'selected' : ''}>Country Level</option>
                <option value="Site" ${state.cabinetLevelFilter === 'Site' ? 'selected' : ''}>Site Level</option>
              </select>
              <select id="cabSiteSelect" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px">
                <option value="ALL" ${state.cabinetSiteFilter === 'ALL' ? 'selected' : ''}>Site: All</option>
                ${(study.sites || []).map((s) => `<option value="${esc(s.siteNumber)}" ${state.cabinetSiteFilter === String(s.siteNumber) ? 'selected' : ''}>Site ${esc(s.siteNumber)} (${esc(s.country)})</option>`).join('')}
              </select>
              <select id="cabExpSelect" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px">
                <option value="ALL" ${state.cabinetExpiryFilter === 'ALL' ? 'selected' : ''}>Expiry: All</option>
                <option value="EXPIRING_90" ${state.cabinetExpiryFilter === 'EXPIRING_90' ? 'selected' : ''}>⚠️ Expiring ≤90d</option>
              </select>
            </div>

            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Artifact #</th>
                    <th>Approved Record &amp; Mirrored Veeva Taxonomy</th>
                    <th>Scope / Site</th>
                    <th>Lifecycle &amp; Dates</th>
                    <th>Veeva MCP Receipt &amp; Part 11</th>
                  </tr>
                </thead>
                <tbody>
                  ${visibleDocs.length === 0 ? `
                    <tr><td colspan="5" style="text-align:center;padding:28px;color:#64748b">No filed eTMF documents match the current Zone/filter criteria.</td></tr>
                  ` : visibleDocs.map((d) => {
                    const isFirewalled = d.blindingAccess === 'unblinded' && !unblindedAllowed;
                    if (isFirewalled) {
                      return `
                        <tr class="firewall-row" style="cursor:not-allowed" data-blocked-unblinded="${esc(d.id)}">
                          <td>
                            <span class="badge badge-rose badge-mono">${esc(d.artifactNumber)}</span>
                            <div style="font-size:11px;color:#9f1239;margin-top:3px">Zone ${esc(d.zoneId)}</div>
                          </td>
                          <td colspan="3">
                            <strong style="color:#9f1239">🔒 UNBLINDED SECURITY FIREWALL — Restricted Essential Record Redacted</strong>
                            <div style="font-size:11.8px;color:#881337;margin-top:2px">File name, randomization/kit metadata, signer identity, and WORM PDF binary are cryptographically isolated from Blinded Clinical Roles &amp; Blinded Inspectors.</div>
                          </td>
                          <td>
                            <span class="badge badge-rose">🔒 Unblinded Clearance Req.</span>
                          </td>
                        </tr>
                      `;
                    }

                    const isSuperseded = d.lifecycleStatus === 'Superseded';
                    const expSoon = !isSuperseded && d.expirationDate && d.expirationDate <= soon90Iso;
                    const expired = !isSuperseded && d.expirationDate && d.expirationDate < todayIso;
                    const sync = d.veevaVaultSync;
                    const vHierarchy = window.TMF_REF_MODEL.mapDiaToVeevaHierarchy(d, study.code, toc);
                    return `
                      <tr style="cursor:pointer;${isSuperseded ? 'opacity:0.78;background:#fafafa;' : ''}" data-inspect-filed="${esc(d.id)}">
                        <td>
                          <span class="badge badge-indigo badge-mono">${esc(d.artifactNumber)}</span>
                          <div style="font-size:11px;color:#64748b;margin-top:3px">Zone ${esc(d.zoneId)}</div>
                        </td>
                        <td>
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                            <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.2px;color:${isSuperseded ? '#64748b;text-decoration:line-through' : '#0f766e'}">${esc(d.canonicalFileName)}</strong>
                            ${d.blindingAccess === 'unblinded' ? `<span class="badge badge-rose">🔒 Unblinded</span>` : ''}
                          </div>
                          <div style="font-size:11.4px;color:#0369a1;margin-top:2px">🔌 ${esc(vHierarchy.type__v)} &rsaquo; ${esc(vHierarchy.subtype__v)} &rsaquo; <strong>${esc(vHierarchy.classification__v)}</strong></div>
                          <div style="font-size:11.8px;color:#334155;margin-top:2px">${esc(d.description)}</div>
                          ${d.personName ? `<div style="font-size:11.2px;color:#64748b;margin-top:2px">👤 ${esc(d.personName)}${d.personRole ? ` · ${esc(d.personRole)}` : ''}</div>` : ''}
                          ${d.supersedesDocName ? `<div style="font-size:11px;color:#0369a1;margin-top:3px">🧬 Supersedes historical: <code>${esc(d.supersedesDocName)}</code></div>` : ''}
                          ${isSuperseded && d.supersededByDocName ? `<div style="font-size:11px;color:#b45309;margin-top:3px">↳ Superseded by effective: <code>${esc(d.supersededByDocName)}</code></div>` : ''}
                        </td>
                        <td>
                          <span class="badge badge-slate">${esc(d.level)}</span>
                          ${d.siteNumber ? `<div style="font-size:11.8px;font-weight:700;margin-top:3px">Site ${esc(d.siteNumber)} (${esc(d.country)})</div>` : (d.country ? `<div style="font-size:11.8px;margin-top:3px">${esc(d.country)}</div>` : '')}
                        </td>
                        <td style="font-size:11.8px">
                          <div>
                            <span class="badge ${isSuperseded ? 'badge-amber' : 'badge-emerald'}">${isSuperseded ? '🕓 Superseded' : '✓ Effective'}</span>
                            <strong style="margin-left:4px">v${esc(d.version || '1.0')}</strong>
                          </div>
                          <div style="color:#475569;margin-top:3px">Doc: ${esc(d.documentDate || '—')}</div>
                          ${d.expirationDate
                            ? `<span class="badge ${expired ? 'badge-rose' : (expSoon ? 'badge-amber' : 'badge-emerald')}" style="margin-top:4px">Exp: ${esc(d.expirationDate)}</span>`
                            : ''}
                        </td>
                        <td>
                          ${sync && sync.synced ? `
                            <span class="badge badge-emerald badge-mono" title="Filed to ${esc(sync.vaultDns)} via MCP">🔌 ${esc(sync.vaultDocumentNumber)}</span>
                            <div style="font-size:10.8px;color:#047857;font-weight:600;margin-top:2px">Veeva: ${esc(sync.lifecycleState || 'Approved')}${sync.versionAction === 'created_new_version' ? ' (vUpsert)' : ''}</div>
                          ` : `
                            <span class="badge badge-amber">⏳ Pending MCP Write</span>
                          `}
                          <div style="font-size:11px;color:#64748b;margin-top:3px">🔏 ${esc((d.part11Signature && d.part11Signature.printedName) || d.filedBy)}</div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    `;

    root.querySelectorAll('[data-zone-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cabinetZoneFilter = btn.dataset.zonePick;
        renderAll();
      });
    });

    document.getElementById('cabSearchInput')?.addEventListener('input', (e) => {
      state.cabinetSearch = e.target.value;
      renderAll();
      const inp = document.getElementById('cabSearchInput');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    document.getElementById('cabLifecycleSelect')?.addEventListener('change', (e) => { state.cabinetLifecycleFilter = e.target.value; renderAll(); });
    document.getElementById('cabLevelSelect')?.addEventListener('change', (e) => { state.cabinetLevelFilter = e.target.value; renderAll(); });
    document.getElementById('cabSiteSelect')?.addEventListener('change', (e) => { state.cabinetSiteFilter = e.target.value; renderAll(); });
    document.getElementById('cabExpSelect')?.addEventListener('change', (e) => { state.cabinetExpiryFilter = e.target.value; renderAll(); });

    root.querySelectorAll('[data-blocked-unblinded]').forEach((tr) => {
      tr.addEventListener('click', () => {
        showToast('🔒 Unblinded Security Firewall: Your current Blinded clearance is prohibited from opening Zone 06/11 unblinded randomization or IP kit records.', 'error');
      });
    });

    root.querySelectorAll('[data-inspect-filed]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const doc = allFiled.find((d) => d.id === tr.dataset.inspectFiled);
        if (doc) openFiledRecordModal(study, doc);
      });
    });

    document.getElementById('btnOpenTocManager')?.addEventListener('click', () => openTocCustomizerModal(study));
    document.getElementById('btnExportCabinetCsv')?.addEventListener('click', () => exportFiledCabinetCsv(study));
    document.getElementById('btnExportCabinetZip')?.addEventListener('click', () => exportFull25YearZipArchive(study));
    document.getElementById('btnCabinetRetryVeevaBatch')?.addEventListener('click', async () => {
      const btn = document.getElementById('btnCabinetRetryVeevaBatch');
      btn.disabled = true;
      btn.textContent = 'Writing to Veeva via MCP...';
      try {
        const res = await window.TMF_API.pushDocumentsToVeeva(study.code, pendingVeevaDocs, vCfg, 'mcp', '', toc);
        const mapById = new Map((res.receipts || []).map((r) => [r.documentId, r.receipt]));
        pendingVeevaDocs.forEach((d) => {
          if (mapById.has(d.id)) {
            d.veevaVaultSync = mapById.get(d.id);
            delete d.veevaSyncPendingRetry;
          }
        });
        appendAuditEvent(study, {
          action: 'VEEVA_VAULT_FILED_VIA_MCP',
          targetName: `${study.code} (${mapById.size} records)`,
          artifactNumber: 'BATCH',
          summary: `MCP Connector filed ${mapById.size} Part 11 approved records into Veeva Vault (${vCfg.vaultDns}).`,
          signatureMeaning: 'Batch Filed Approved Records to Veeva Vault via MCP',
        });
        await persistActiveStudy();
        renderAll();
        showToast(`🔌 Wrote all ${mapById.size} approved records to Veeva Vault (${vCfg.vaultDns}) via MCP!`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = `🔌 Write All ${pendingVeevaDocs.length} Approved Records to Veeva via MCP`;
        showToast(err.message || 'MCP batch write failed.', 'error');
      }
    });
  }

  async function openFiledRecordModal(study, doc) {
    if (doc.blindingAccess === 'unblinded' && !canViewUnblindedRecords()) {
      showToast('🔒 Unblinded Firewall blocked access to this restricted record.', 'error');
      return;
    }

    // Log Inspector BIMO Document View automatically when Inspector Pass is active!
    if (state.activeInspectorPass) {
      appendAuditEvent(study, {
        actorName: state.activeInspectorPass.inspectorName,
        actorEmail: state.activeInspectorPass.inspectorEmail || 'inspector@regulatory.gov',
        actorRole: `${state.activeInspectorPass.agency} Regulatory Inspector`,
        action: 'INSPECTOR_RECORD_VIEWED',
        targetName: doc.canonicalFileName,
        artifactNumber: doc.artifactNumber,
        summary: `Regulatory Inspector viewed WORM PDF binary & Part 11 signature manifestation in Read-Only Inspector Room.`,
        sha256: doc.sha256,
      });
      await persistActiveStudy();
      renderSidebarAndHeader();
    }

    if (state.activePdfObjectUrl) {
      try { URL.revokeObjectURL(state.activePdfObjectUrl); } catch (_e) {}
      state.activePdfObjectUrl = null;
    }

    const binRes = await window.TMF_VAULT_ENGINE.fetchOrSynthesizeDocumentBytes(doc, study);
    const pdfBlob = new Blob([binRes.bytes], { type: binRes.mimeType || 'application/pdf' });
    state.activePdfObjectUrl = URL.createObjectURL(pdfBlob);

    const sig = doc.part11Signature || {};
    const isSuperseded = doc.lifecycleStatus === 'Superseded';
    const prevDoc = doc.supersedesDocId ? (study.filedDocuments || []).find((x) => x.id === doc.supersedesDocId) : null;
    const nextDoc = doc.supersededByDocId ? (study.filedDocuments || []).find((x) => x.id === doc.supersededByDocId) : null;

    openModal(`
      <div class="modal-header">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <h3>🏛️ Authoritative eTMF Record — ${esc(doc.artifactNumber)} ${esc(doc.artifactName)}</h3>
          <span class="badge ${isSuperseded ? 'badge-amber' : 'badge-emerald'}">${isSuperseded ? '🕓 SUPERSEDED HISTORICAL VERSION' : '✓ EFFECTIVE OFFICIAL RECORD'}</span>
          ${doc.blindingAccess === 'unblinded' ? `<span class="badge badge-rose">🔒 UNBLINDED RESTRICTED</span>` : ''}
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseFiledModal">✕</button>
      </div>
      <div class="modal-body">
        ${isSuperseded && nextDoc ? `
          <div style="background:#fffbeb;border:1px solid #f59e0b;border-radius:10px;padding:10px 14px;margin-bottom:14px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <div style="font-size:12.5px;color:#92400e">
              <strong>🕓 Historical Superseded Version (v${esc(doc.version || '1.0')})</strong> — Preserved immutably per 21 CFR Part 11 / ICH E6(R3). Superseded on ${esc(String(doc.supersededAtUtc || '').slice(0, 10))} by <code>${esc(nextDoc.canonicalFileName)}</code>.
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-jump-lineage="${esc(nextDoc.id)}">Open Effective v${esc(nextDoc.version || '2.0')} →</button>
          </div>
        ` : ''}

        <div style="display:grid;grid-template-columns:1.15fr 1fr;gap:18px;align-items:start">
          <!-- LEFT COLUMN: Embedded Official WORM PDF-1.4 Viewer & Cryptographic Actions -->
          <div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
              <strong style="font-size:12.5px;color:#0f172a">📄 Embedded WORM PDF-1.4 Document Viewer (${Math.max(1, Math.round(binRes.bytes.byteLength / 1024))} KB)</strong>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" id="btnDownloadSourcePdf" class="btn btn-primary btn-sm">⬇ Source PDF</button>
                <button type="button" id="btnDownloadPart11Cert" class="btn btn-emerald btn-sm">📜 Part 11 Certificate (.pdf)</button>
                <button type="button" id="btnVerifyWormHash" class="btn btn-outline btn-sm">🛡️ Verify WORM SHA-256</button>
              </div>
            </div>
            <div id="wormVerifyBanner" class="hidden" style="margin-bottom:8px"></div>
            <iframe class="pdf-viewer-frame" src="${esc(state.activePdfObjectUrl)}" title="Official WORM PDF-1.4 Document Preview"></iframe>
          </div>

          <!-- RIGHT COLUMN: Part 11 Manifestation, Version Lineage, Metadata & Optional Sync -->
          <div>
            <div class="part11-seal" style="margin-bottom:12px">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
                <strong style="color:#065f46;font-size:13px">🔏 21 CFR Part 11 Electronic Signature (§11.50)</strong>
                <span class="badge badge-emerald">ALCOA+ Passed (${doc.qcSummary ? `${doc.qcSummary.passed}/${doc.qcSummary.total}` : '13/13'})</span>
              </div>
              <div style="font-size:12px;line-height:1.6;color:#1e293b">
                <strong>Printed Signer Name:</strong> ${esc(sig.printedName || doc.filedBy)} (${esc(sig.email || '')})<br/>
                <strong>Signer Title / Role:</strong> ${esc(sig.role || 'TMF Approver')}<br/>
                <strong>Signature Meaning:</strong> ${esc(sig.meaning || 'QC Verified & Approved for Official eTMF Filing')}<br/>
                <strong>Executed Date &amp; Time (UTC):</strong> ${esc(sig.signedAtUtc || doc.filedAtUtc)}<br/>
                <strong>Content-Addressed WORM SHA-256:</strong><br/>
                <code style="font-size:10.8px;word-break:break-all">${esc(doc.sha256)}</code>
              </div>
            </div>

            <!-- Version Lineage & Supersession Chain -->
            <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;margin-bottom:12px">
              <div style="font-size:11.5px;font-weight:700;color:#334155;margin-bottom:6px">🧬 IMMUTABLE VERSION LINEAGE &amp; SUPERSESSION CHAIN</div>
              <div class="lineage-chain">
                ${prevDoc ? `
                  <button type="button" class="btn btn-outline btn-sm" data-jump-lineage="${esc(prevDoc.id)}" title="Click to inspect prior version">
                    🕓 v${esc(prevDoc.version || '1.0')} (Superseded)
                  </button>
                  <span style="color:#64748b;font-weight:700">→</span>
                ` : ''}
                <span class="badge ${isSuperseded ? 'badge-amber' : 'badge-emerald'}" style="padding:6px 10px;font-size:12px">
                  ${isSuperseded ? '🕓' : '✓'} v${esc(doc.version || '1.0')} (Viewing · ${isSuperseded ? 'Superseded' : 'Effective'})
                </span>
                ${nextDoc ? `
                  <span style="color:#64748b;font-weight:700">→</span>
                  <button type="button" class="btn btn-primary btn-sm" data-jump-lineage="${esc(nextDoc.id)}" title="Click to inspect effective successor">
                    ✓ v${esc(nextDoc.version || '2.0')} (Effective)
                  </button>
                ` : ''}
              </div>
            </div>

            <div class="grid-2" style="font-size:12.2px;margin-bottom:12px">
              <div><strong>Canonical eTMF File Name:</strong><br/><code style="word-break:break-all">${esc(doc.canonicalFileName)}</code></div>
              <div><strong>Original Ingested File:</strong><br/><span style="word-break:break-all">${esc(doc.originalFileName)}</span></div>
              <div><strong>DIA / Custom TOC Location:</strong><br/>Zone ${esc(doc.zoneId)} (${esc(doc.zoneName)}) → ${esc(doc.sectionId)} → <strong>${esc(doc.artifactNumber)}</strong></div>
              <div><strong>Scope / Site / PI:</strong><br/>${esc(doc.level)}${doc.siteNumber ? ` · Site ${esc(doc.siteNumber)} (${esc(doc.country)}) · ${esc(doc.piName)}` : (doc.country ? ` · ${esc(doc.country)}` : '')}</div>
              <div><strong>Person / Role:</strong><br/>${esc(doc.personName || '—')} ${doc.personRole ? `(${esc(doc.personRole)})` : ''}</div>
              <div><strong>Dates &amp; Blinding:</strong><br/>Doc: ${esc(doc.documentDate || '—')} · Exp: ${esc(doc.expirationDate || 'N/A')} · ${doc.blindingAccess === 'unblinded' ? '🔒 Unblinded' : 'Blinded-Safe'}</div>
            </div>

            <div style="margin-bottom:12px;font-size:12.3px">
              <strong>Document Description:</strong> ${esc(doc.description)}
            </div>

            ${Array.isArray(doc.amendments) && doc.amendments.length > 0 ? `
              <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:9px;padding:10px 12px;margin-bottom:12px;font-size:12px">
                <strong>✎ Human Metadata Amendments Prior to Filing${doc.amendmentReason ? ` (Reason: "${esc(doc.amendmentReason)}")` : ''}:</strong>
                ${doc.amendments.map((a) => `<div>• <strong>${esc(a.field)}:</strong> "${esc(a.before)}" → <strong>"${esc(a.after)}"</strong></div>`).join('')}
              </div>
            ` : ''}

            <div style="font-weight:700;font-size:11.8px;margin-bottom:4px">Indexed Full-Text Search Excerpt:</div>
            <div class="doc-preview-box" style="max-height:135px;margin-bottom:12px">${esc(doc.extractedText || '')}</div>

            ${doc.veevaVaultSync && doc.veevaVaultSync.synced ? `
              <div style="background:#eff6ff;border:1.5px solid #93c5fd;border-radius:10px;padding:11px 13px;font-size:11.8px;color:#1e3a8a">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:5px">
                  <strong>🔌 Veeva Vault eTMF Filing Receipt — <code>${esc(doc.veevaVaultSync.vaultDocumentNumber)}</code></strong>
                  <span class="badge badge-blue">${esc(doc.veevaVaultSync.vaultDns)} · ${esc(doc.veevaVaultSync.lifecycleState)}</span>
                </div>
                <div style="line-height:1.55">
                  <strong>Mirrored Veeva Taxonomy:</strong> <code>${esc(doc.veevaVaultSync.mappedFields.type__v)}</code> &rsaquo; <code>${esc(doc.veevaVaultSync.mappedFields.subtype__v)}</code> &rsaquo; <code>${esc(doc.veevaVaultSync.mappedFields.classification__v)}</code><br/>
                  <strong>MCP Tool &amp; Tx ID:</strong> <code>${esc(doc.veevaVaultSync.mcpToolInvoked || 'veeva_file_approved_document')}</code> · <code>${esc(doc.veevaVaultSync.mcpTransactionId || 'mcp-tx-verified')}</code><br/>
                  <strong>External ID:</strong> <code>${esc(doc.veevaVaultSync.externalId)}</code> · <strong>Filed UTC:</strong> ${esc(doc.veevaVaultSync.syncedAtUtc)}
                </div>
              </div>
            ` : (isInspectorReadOnly() ? '' : `
              <div style="background:#fffbeb;border:1px solid #fcd34d;border-radius:10px;padding:10px 13px;display:flex;justify-content:space-between;align-items:center;gap:10px">
                <span style="font-size:11.8px;color:#92400e"><strong>⏳ Approved in Podium TMF — Pending Veeva MCP Write</strong> (<code>${esc(ensureStudyVeevaConfig(study).vaultDns)}</code>)</span>
                <button type="button" id="btnModalPushVeevaNow" class="btn btn-primary btn-sm">🔌 Write to Veeva via MCP</button>
              </div>
            `)}
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" id="btnDoneFiledModal">Close Record Viewer</button>
      </div>
    `, { wide: true });

    document.getElementById('btnCloseFiledModal').onclick = closeModal;
    document.getElementById('btnDoneFiledModal').onclick = closeModal;

    document.querySelectorAll('[data-jump-lineage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = (study.filedDocuments || []).find((x) => x.id === btn.dataset.jumpLineage);
        if (target) openFiledRecordModal(study, target);
      });
    });

    document.getElementById('btnDownloadSourcePdf').onclick = () => {
      const fn = (doc.canonicalFileName || `${doc.id}.pdf`).replace(/\.[^.]+$/, '') + '.pdf';
      downloadBinaryBlob(fn, binRes.bytes, binRes.mimeType || 'application/pdf');
      showToast(`⬇ Downloaded official WORM PDF: ${fn}`);
    };

    document.getElementById('btnDownloadPart11Cert').onclick = () => {
      const certBytes = window.TMF_VAULT_ENGINE.generatePart11CertificatePdfBytes(doc, study);
      const certName = (doc.canonicalFileName || `${doc.id}.pdf`).replace(/\.[^.]+$/, '') + '_21CFR_Part11_Certificate.pdf';
      downloadBinaryBlob(certName, certBytes, 'application/pdf');
      showToast(`📜 Downloaded 21 CFR Part 11 Filing Certificate: ${certName}`);
    };

    document.getElementById('btnVerifyWormHash').onclick = async () => {
      const banner = document.getElementById('wormVerifyBanner');
      banner.classList.remove('hidden');
      const verifyRes = await window.TMF_VAULT_ENGINE.fetchOrSynthesizeDocumentBytes(doc, study);
      const ok = verifyRes.integrityVerified;
      banner.innerHTML = `
        <div style="background:${ok ? '#ecfdf5' : '#fef2f2'};border:1px solid ${ok ? '#10b981' : '#ef4444'};border-radius:8px;padding:9px 12px;font-size:11.8px;color:${ok ? '#065f46' : '#991b1b'}">
          <strong>${ok ? '✅ BIT-LEVEL WORM INTEGRITY VERIFIED (0 TAMPERING DETECTED)' : '🛑 HASH MISMATCH ALERT'}</strong><br/>
          Storage Tier: <code>${esc(verifyRes.source)}</code> (${verifyRes.bytes.byteLength} bytes)<br/>
          Recomputed SHA-256: <code>${esc(verifyRes.recomputedSha256)}</code>
        </div>
      `;
    };

    const pushBtn = document.getElementById('btnModalPushVeevaNow');
    if (pushBtn) {
      pushBtn.onclick = async () => {
        if (!assertWritable()) return;
        pushBtn.disabled = true;
        pushBtn.textContent = 'Pushing...';
        try {
          const vCfg = ensureStudyVeevaConfig(study);
          const vRes = await window.TMF_API.pushDocumentsToVeeva(study.code, [doc], vCfg, 'mcp', '', study.tocArtifacts);
          if (vRes && vRes.receipts && vRes.receipts[0]) {
            const rcp = vRes.receipts[0].receipt;
            doc.veevaVaultSync = rcp;
            delete doc.veevaSyncPendingRetry;
            appendAuditEvent(study, {
              action: 'VEEVA_VAULT_FILED_VIA_MCP',
              targetName: doc.canonicalFileName,
              artifactNumber: doc.artifactNumber,
              summary: `MCP Tool "${rcp.mcpToolInvoked}" (${rcp.mcpTransactionId}) filed approved record to Veeva Vault (${rcp.vaultDns} · ${rcp.vaultDocumentNumber}).`,
              sha256: doc.sha256,
              signatureMeaning: 'Approved & Filed to Veeva Vault eTMF via MCP Connector',
            });
            await persistActiveStudy();
            renderSidebarAndHeader();
            openFiledRecordModal(study, doc);
            showToast(`🔌 Filed to Veeva Vault via MCP as ${rcp.vaultDocumentNumber}!`);
          }
        } catch (err) {
          showToast(err.message || 'External mirror push failed.', 'error');
          pushBtn.disabled = false;
          pushBtn.textContent = '📤 Optional Partner Push';
        }
      };
    }
  }

  // ==========================================================================
  // VIEW 5A-2: DYNAMIC EXPECTED DOCUMENT LIST (EDL) & LIVE TMF HEALTH
  // ==========================================================================

  function renderEdlHealthView(root, study) {
    const edl = window.TMF_VAULT_ENGINE.computeStudyEdlAndHealth(study);

    const visibleRows = edl.placeholders.filter((ph) => {
      if (state.edlStatusFilter !== 'ALL' && ph.status !== state.edlStatusFilter) return false;
      if (state.edlLevelFilter !== 'ALL' && ph.level !== state.edlLevelFilter) return false;
      if (state.edlSiteFilter !== 'ALL' && ph.siteNumber !== state.edlSiteFilter) return false;
      return true;
    });

    const statusMeta = {
      fulfilled: { badge: 'badge-emerald', label: '✓ Fulfilled (Filed)' },
      expiring: { badge: 'badge-amber', label: '⚠️ Filed (Expiring ≤60d)' },
      in_staging: { badge: 'badge-blue', label: '✅ Staged (Awaiting Sign)' },
      in_holding: { badge: 'badge-rose', label: '🛑 In Holding Pen (QC Exception)' },
      missing: { badge: 'badge-slate', label: '⭕ Missing Placeholder' },
    };

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">EDL Inspection Completeness</div>
          <div class="kpi-val">${edl.completenessPct}%</div>
          <div class="kpi-sub">${edl.fulfilledCount} of ${edl.totalExpected} expected essential placeholders filed</div>
        </div>
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">Contemporaneous Timeliness</div>
          <div class="kpi-val">${edl.avgTimelinessDays}d <span style="font-size:13px;font-weight:600">avg</span></div>
          <div class="kpi-sub">${edl.within30dPct}% filed within ≤30 days of document date</div>
        </div>
        <div class="kpi-card accent-teal">
          <div class="kpi-label">First-Time ALCOA+ Pass Rate</div>
          <div class="kpi-val">${edl.qcPassRatePct}%</div>
          <div class="kpi-sub">Clean first-time submissions passing ALCOA+ gate</div>
        </div>
        <div class="kpi-card accent-rose">
          <div class="kpi-label">Open Actionable Placeholders</div>
          <div class="kpi-val">${edl.missingCount} <span style="font-size:13px;font-weight:600">Missing</span></div>
          <div class="kpi-sub">${edl.inStagingCount} Ready to Sign · ${edl.inHoldingCount} Holding Pen · ${edl.expiringCount} Expiring</div>
        </div>
      </div>

      <!-- Per-Site Greenlight & EDL Readiness Cards -->
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div>
            <h2 class="card-title">🏥 Site-by-Site Essential Records Readiness &amp; Dynamic EDL Generator</h2>
            <p class="card-sub">Adding a new investigator site automatically spawns every site-level essential document placeholder from your active TMF TOC.</p>
          </div>
          ${isInspectorReadOnly() ? '' : `<button type="button" id="btnAddTrialSiteEdl" class="btn btn-primary btn-sm">+ Add Trial Site (Auto-Spawn Site EDL)</button>`}
        </div>
        <div class="card-body">
          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px">
            ${edl.bySite.map((s) => `
              <div style="border:1px solid ${state.edlSiteFilter === String(s.siteNumber) ? '#0f766e' : '#e2e8f0'};border-radius:11px;padding:12px 14px;background:${state.edlSiteFilter === String(s.siteNumber) ? '#f0fdfa' : '#fff'};cursor:pointer" data-filter-edl-site="${esc(s.siteNumber)}">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
                  <strong>Site ${esc(s.siteNumber)} (${esc(s.country)})</strong>
                  <span class="badge ${s.pct >= 80 ? 'badge-emerald' : s.pct >= 50 ? 'badge-amber' : 'badge-rose'}">${s.pct}% Ready</span>
                </div>
                <div style="font-size:12px;color:#334155">${esc(s.institution)}</div>
                <div style="font-size:11.5px;color:#64748b;margin-bottom:6px">PI: ${esc(s.piName)}</div>
                <div class="progress-track">
                  <div class="progress-fill ${s.pct >= 80 ? '' : s.pct >= 50 ? 'amber' : 'rose'}" style="width:${s.pct}%"></div>
                </div>
                <div style="display:flex;justify-content:space-between;font-size:11.2px;color:#475569;margin-top:6px">
                  <span>✓ ${s.fulfilled}/${s.total} Filed</span>
                  <span>⭕ ${s.missingCount} Missing · 🛑 ${s.holdingCount} Held</span>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      </div>

      <!-- Expected Document List Placeholder Matrix -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">📊 Dynamic Expected Document List — EDL (${visibleRows.length} of ${edl.totalExpected} placeholders shown)</h2>
            <p class="card-sub">Upload directly into any missing placeholder or click fulfilled/staged/quarantined rows to jump directly to the underlying record.</p>
          </div>
          ${state.edlSiteFilter !== 'ALL' || state.edlStatusFilter !== 'ALL' || state.edlLevelFilter !== 'ALL'
            ? `<button type="button" id="btnClearEdlFilters" class="btn btn-outline btn-sm">Clear Filters</button>`
            : ''}
        </div>
        <div class="card-body">
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:14px">
            <select id="edlStatusSelect" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px">
              <option value="ALL" ${state.edlStatusFilter === 'ALL' ? 'selected' : ''}>Placeholder Status: All (${edl.totalExpected})</option>
              <option value="missing" ${state.edlStatusFilter === 'missing' ? 'selected' : ''}>⭕ Missing Placeholders (${edl.missingCount})</option>
              <option value="in_holding" ${state.edlStatusFilter === 'in_holding' ? 'selected' : ''}>🛑 Quarantined in Holding Pen (${edl.inHoldingCount})</option>
              <option value="in_staging" ${state.edlStatusFilter === 'in_staging' ? 'selected' : ''}>✅ Staged in Ready Queue (${edl.inStagingCount})</option>
              <option value="expiring" ${state.edlStatusFilter === 'expiring' ? 'selected' : ''}>⚠️ Filed — Expiring ≤60d (${edl.expiringCount})</option>
              <option value="fulfilled" ${state.edlStatusFilter === 'fulfilled' ? 'selected' : ''}>✓ Fulfilled &amp; Effective (${edl.fulfilledCount - edl.expiringCount})</option>
            </select>
            <select id="edlLevelSelect" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px">
              <option value="ALL" ${state.edlLevelFilter === 'ALL' ? 'selected' : ''}>Scope Level: All (Trial / Country / Site)</option>
              <option value="Trial" ${state.edlLevelFilter === 'Trial' ? 'selected' : ''}>Trial Central Level</option>
              <option value="Country" ${state.edlLevelFilter === 'Country' ? 'selected' : ''}>Country Regulatory Level</option>
              <option value="Site" ${state.edlLevelFilter === 'Site' ? 'selected' : ''}>Investigator Site Level</option>
            </select>
            <select id="edlSiteSelect" style="padding:8px 10px;border:1px solid #cbd5e1;border-radius:8px">
              <option value="ALL" ${state.edlSiteFilter === 'ALL' ? 'selected' : ''}>Site Filter: All Sites</option>
              ${(study.sites || []).map((s) => `<option value="${esc(s.siteNumber)}" ${state.edlSiteFilter === String(s.siteNumber) ? 'selected' : ''}>Site ${esc(s.siteNumber)} — ${esc(s.institution)}</option>`).join('')}
            </select>
          </div>

          <input type="file" id="edlScopedFileInput" accept=".pdf,.docx,.doc,.txt,.png,.jpg" class="hidden" />

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Artifact #</th>
                  <th>Expected Essential Record (DIA / Custom TOC)</th>
                  <th>Scope / Country / Site</th>
                  <th>EDL Status</th>
                  <th>Fulfillment / Action</th>
                </tr>
              </thead>
              <tbody>
                ${visibleRows.map((ph) => {
                  const sm = statusMeta[ph.status] || statusMeta.missing;
                  return `
                    <tr>
                      <td>
                        <span class="badge badge-indigo badge-mono">${esc(ph.artifactNumber)}</span>
                        <div style="font-size:11px;color:#64748b;margin-top:2px">Zone ${esc(ph.zoneId)}</div>
                      </td>
                      <td>
                        <strong>${esc(ph.artifactName)}</strong>
                        <div style="font-size:11.5px;color:#64748b">${esc(ph.zoneName)} · Short Code: <code>${esc(ph.shortCode)}</code></div>
                      </td>
                      <td>
                        <span class="badge badge-slate">${esc(ph.level)}</span>
                        <div style="font-size:12px;font-weight:600;margin-top:3px">${esc(ph.scopeLabel)}</div>
                        ${ph.piName ? `<div style="font-size:11px;color:#64748b">PI: ${esc(ph.piName)}</div>` : ''}
                      </td>
                      <td><span class="badge ${sm.badge}">${sm.label}</span></td>
                      <td>
                        ${(ph.status === 'fulfilled' || ph.status === 'expiring') && ph.filedDocs[0] ? `
                          <button type="button" class="btn btn-outline btn-sm" data-edl-open-filed="${esc(ph.filedDocs[0].id)}">🏛️ View WORM PDF (${ph.filedDocs.length})</button>
                        ` : ph.status === 'in_staging' && ph.stagedDocs[0] ? `
                          <button type="button" class="btn btn-emerald btn-sm" data-edl-open-staging="${esc(ph.stagedDocs[0].id)}">✅ Review &amp; Part 11 Sign</button>
                        ` : ph.status === 'in_holding' && ph.heldDocs[0] ? `
                          <button type="button" class="btn btn-rose-soft btn-sm" data-edl-open-holding="${esc(ph.heldDocs[0].id)}">🛑 Remediate in Holding Pen</button>
                        ` : isInspectorReadOnly() ? `
                          <span style="font-size:11.5px;color:#94a3b8">Pending Sponsor Filing</span>
                        ` : `
                          <div style="display:flex;gap:6px;flex-wrap:wrap">
                            <button type="button" class="btn btn-primary btn-sm" data-edl-upload="${esc(ph.edlId)}">📤 Upload File</button>
                            <button type="button" class="btn btn-outline btn-sm" data-edl-autofill="${esc(ph.edlId)}" title="Ingest a clean QC-ready essential record for this placeholder">⚡ Demo Fill</button>
                          </div>
                        `}
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('edlStatusSelect')?.addEventListener('change', (e) => { state.edlStatusFilter = e.target.value; renderAll(); });
    document.getElementById('edlLevelSelect')?.addEventListener('change', (e) => { state.edlLevelFilter = e.target.value; renderAll(); });
    document.getElementById('edlSiteSelect')?.addEventListener('change', (e) => { state.edlSiteFilter = e.target.value; renderAll(); });
    document.getElementById('btnClearEdlFilters')?.addEventListener('click', () => {
      state.edlStatusFilter = 'ALL';
      state.edlLevelFilter = 'ALL';
      state.edlSiteFilter = 'ALL';
      renderAll();
    });

    root.querySelectorAll('[data-filter-edl-site]').forEach((card) => {
      card.addEventListener('click', () => {
        const sn = card.dataset.filterEdlSite;
        state.edlSiteFilter = state.edlSiteFilter === sn ? 'ALL' : sn;
        renderAll();
      });
    });

    document.getElementById('btnAddTrialSiteEdl')?.addEventListener('click', () => openAddTrialSiteModal(study));

    root.querySelectorAll('[data-edl-open-filed]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = (study.filedDocuments || []).find((d) => d.id === btn.dataset.edlOpenFiled);
        if (doc) openFiledRecordModal(study, doc);
      });
    });
    root.querySelectorAll('[data-edl-open-staging]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedStagingId = btn.dataset.edlOpenStaging;
        state.stagingDraft = null;
        state.currentView = 'staging';
        renderAll();
      });
    });
    root.querySelectorAll('[data-edl-open-holding]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedHoldingId = btn.dataset.edlOpenHolding;
        state.currentView = 'holding';
        renderAll();
      });
    });

    let pendingPlaceholder = null;
    const scopedInput = document.getElementById('edlScopedFileInput');
    if (scopedInput) {
      scopedInput.addEventListener('change', async (e) => {
        if (e.target.files && e.target.files.length > 0 && pendingPlaceholder) {
          const ph = pendingPlaceholder;
          const canonical = window.TMF_REF_MODEL.buildCanonicalFileName({
            studyCode: study.code,
            country: ph.country,
            siteNumber: ph.siteNumber,
            shortCode: ph.shortCode,
            personName: ph.piName,
            version: '1.0',
            documentDate: new Date().toISOString().slice(0, 10),
            ext: 'pdf',
          });
          await handleFileListUpload(e.target.files, {
            artifactNumber: ph.artifactNumber,
            artifactName: ph.artifactName,
            zoneId: ph.zoneId,
            zoneName: ph.zoneName,
            shortCode: ph.shortCode,
            level: ph.level,
            country: ph.country,
            siteNumber: ph.siteNumber,
            piName: ph.piName,
            canonicalFileName: canonical,
          });
          e.target.value = '';
        }
      });
    }

    root.querySelectorAll('[data-edl-upload]').forEach((btn) => {
      btn.addEventListener('click', () => {
        pendingPlaceholder = edl.placeholders.find((x) => x.edlId === btn.dataset.edlUpload);
        if (pendingPlaceholder && scopedInput) scopedInput.click();
      });
    });

    root.querySelectorAll('[data-edl-autofill]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ph = edl.placeholders.find((x) => x.edlId === btn.dataset.edlAutofill);
        if (!ph) return;
        const docDate = new Date().toISOString().slice(0, 10);
        const canonical = window.TMF_REF_MODEL.buildCanonicalFileName({
          studyCode: study.code,
          country: ph.country,
          siteNumber: ph.siteNumber,
          shortCode: ph.shortCode,
          personName: ph.piName,
          version: '1.0',
          documentDate: docDate,
          ext: 'pdf',
        });
        const sampleBody = [
          `${ph.artifactName.toUpperCase()} — OFFICIAL EXECUTED RECORD`,
          `Protocol Number: ${study.code} (${study.shortTitle || study.title}) · Sponsor: ${study.sponsor}`,
          ph.siteNumber ? `Site ${ph.siteNumber} (${ph.country}) · Principal Investigator: ${ph.piName}` : (ph.country ? `Country: ${ph.country}` : 'Scope: Trial Central'),
          `DIA Artifact: ${ph.artifactNumber} (${ph.zoneName}) · Version: 1.0 · Effective Date: ${docDate}`,
          'Page 1 of 4 ... Page 4 of 4',
          `Executed & Signed: /s/ ${ph.piName || 'Authorized Regulatory Signatory'} (${docDate}).`,
        ].join('\n');
        await ingestDocumentPayload(canonical, sampleBody, 168, 'EDL Placeholder Fulfillment', {
          presetOverrides: {
            artifactNumber: ph.artifactNumber,
            artifactName: ph.artifactName,
            zoneId: ph.zoneId,
            zoneName: ph.zoneName,
            shortCode: ph.shortCode,
            level: ph.level,
            country: ph.country,
            siteNumber: ph.siteNumber,
            piName: ph.piName,
            version: '1.0',
            documentDate: docDate,
            canonicalFileName: canonical,
            description: `${ph.artifactName} (${ph.scopeLabel})`,
          },
        });
      });
    });
  }

  function openAddTrialSiteModal(study) {
    if (!assertWritable()) return;
    openModal(`
      <div class="modal-header">
        <h3>🏥 + Add Investigator Site &amp; Auto-Generate Site EDL Placeholders</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseAddSite">✕</button>
      </div>
      <div class="modal-body">
        <p style="font-size:12.5px;color:#475569;margin-top:0">Adding a site automatically instantiates every required Site-level essential record placeholder (1572, PI CV, Medical License, DOA Log, IRB Approval, CTA, SIV Report, etc.) in your Expected Document List.</p>
        <div class="grid-2">
          <label class="field"><span>Site Number *</span><input type="text" id="newSiteNum" placeholder="e.g., 305" /></label>
          <label class="field"><span>Country *</span><input type="text" id="newSiteCountry" placeholder="e.g., United Kingdom" value="USA" /></label>
        </div>
        <label class="field"><span>Institution / Research Center *</span><input type="text" id="newSiteInst" placeholder="e.g., Royal Marsden Thoracic Oncology Centre" /></label>
        <label class="field"><span>Principal Investigator (Full Name &amp; Credentials) *</span><input type="text" id="newSitePi" placeholder="e.g., Dr. Alistair Finch, MD, FRCP" /></label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelAddSite">Cancel</button>
        <button type="button" class="btn btn-primary" id="btnConfirmAddSite">Create Site &amp; Spawn Site EDL</button>
      </div>
    `);
    document.getElementById('btnCloseAddSite').onclick = closeModal;
    document.getElementById('btnCancelAddSite').onclick = closeModal;
    document.getElementById('btnConfirmAddSite').onclick = async () => {
      const siteNumber = document.getElementById('newSiteNum').value.trim();
      const country = document.getElementById('newSiteCountry').value.trim() || 'USA';
      const institution = document.getElementById('newSiteInst').value.trim();
      const piName = document.getElementById('newSitePi').value.trim();
      if (!siteNumber || !institution || !piName) {
        showToast('Enter Site Number, Institution, and Principal Investigator.', 'error');
        return;
      }
      if ((study.sites || []).some((s) => String(s.siteNumber) === siteNumber)) {
        showToast(`Site ${siteNumber} already exists in ${study.code}.`, 'error');
        return;
      }
      study.sites = study.sites || [];
      study.sites.push({ siteNumber, institution, country, piName });
      study.countries = Array.from(new Set([...(study.countries || []), country]));
      const siteCoreCount = (study.tocArtifacts || []).filter((a) => a.core && a.level === 'Site').length;
      appendAuditEvent(study, {
        action: 'SITE_EDL_GENERATED',
        targetName: `Site ${siteNumber} — ${institution} (${piName})`,
        summary: `Activated Site ${siteNumber} (${country}) and auto-generated ${siteCoreCount} expected Site-level EDL placeholders.`,
      });
      await persistActiveStudy();
      closeModal();
      state.edlSiteFilter = siteNumber;
      renderAll();
      showToast(`🏥 Added Site ${siteNumber} and auto-spawned ${siteCoreCount} Site EDL placeholders!`);
    };
  }

  // ==========================================================================
  // VIEW 5A-3: REGULATORY INSPECTOR ROOM, UNBLINDED FIREWALL & FDA CSA SUITE
  // ==========================================================================

  function renderInspectorAndCsaView(root, study) {
    const passes = study.inspectorPasses || [];
    const allFiled = study.filedDocuments || [];
    const unblindedDocs = allFiled.filter((d) => d.blindingAccess === 'unblinded');
    const blindedDocs = allFiled.filter((d) => d.blindingAccess !== 'unblinded');
    const unbActive = canViewUnblindedRecords();
    const csa = state.csaReport;

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card ${unbActive ? 'accent-emerald' : 'accent-rose'}">
          <div class="kpi-label">Active Blinding Clearance</div>
          <div class="kpi-val" style="font-size:19px">${unbActive ? '🔓 Unblinded' : '🔒 Blinded Team'}</div>
          <div class="kpi-sub">${unblindedDocs.length} Unblinded-Restricted · ${blindedDocs.length} Blinded-Safe</div>
        </div>
        <div class="kpi-card accent-amber">
          <div class="kpi-label">Scoped BIMO Inspector Passes</div>
          <div class="kpi-val">${passes.length}</div>
          <div class="kpi-sub">${state.activeInspectorPass ? `Active: ${esc(state.activeInspectorPass.agency)}` : 'Time-boxed Read-Only FDA / EMA access'}</div>
        </div>
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">Inspector View Audit Events</div>
          <div class="kpi-val">${(study.auditTrail || []).filter((a) => a.action === 'INSPECTOR_RECORD_VIEWED').length}</div>
          <div class="kpi-sub">Every auditor PDF inspection logged</div>
        </div>
        <div class="kpi-card accent-teal">
          <div class="kpi-label">FDA CSA (IQ / OQ / PQ) Status</div>
          <div class="kpi-val">${csa ? `${csa.passedCount}/${csa.totalCount} PASS` : '10 Scripts'}</div>
          <div class="kpi-sub">${csa ? `Verified ${esc(csa.executedAtUtc.slice(11, 19))}Z` : 'Click below to execute live validation'}</div>
        </div>
      </div>

      <div class="grid-2" style="margin-bottom:16px">
        <!-- Card 1: Unblinded Security Firewall Control -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🔒 Unblinded Security Firewall (ICH E6(R3) Blinding Isolation)</h2>
              <p class="card-sub">Cryptographically isolates Zone 06 IP Dispensing Logs and Zone 11 IRT Randomization Seeds from Blinded Study Monitors, CRAs, and Blinded Inspectors.</p>
            </div>
            <span class="badge ${unbActive ? 'badge-emerald' : 'badge-rose'}">${unbActive ? '🔓 Unblinded Clearance' : '🔒 Blinded Firewall Enforced'}</span>
          </div>
          <div class="card-body">
            <div style="background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:12px;font-size:12.5px;margin-bottom:12px">
              <div><strong>Blinded-Safe Essential Records:</strong> ${blindedDocs.length} filed documents</div>
              <div style="margin-top:4px"><strong>🔒 Unblinded-Restricted Records (Zone 06 / Zone 11):</strong> ${unblindedDocs.length} filed documents (redacted &amp; locked whenever Blinded clearance is active; automatically omitted from Blinded 25-Year ZIP Archives!)</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" id="btnSetBlindMode" class="btn ${!unbActive ? 'btn-primary' : 'btn-outline'} btn-sm">🔒 Simulate Blinded Clinical Team (Enforce Redaction)</button>
              <button type="button" id="btnSetUnblindMode" class="btn ${unbActive ? 'btn-primary' : 'btn-outline'} btn-sm">🔓 Simulate Unblinded Biostat / Pharmacy Role</button>
              <button type="button" id="btnJumpVaultTestFirewall" class="btn btn-indigo-soft btn-sm">🏛️ Open Vault to Test Firewall →</button>
            </div>
          </div>
        </div>

        <!-- Card 2: 25-Year Regulatory Archival Export -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">📦 25-Year Regulatory eTMF Archive Builder (.zip)</h2>
              <p class="card-sub">Generates a standalone, vendor-independent DIA 11-zone folder hierarchy containing every WORM PDF-1.4 document, companion 21 CFR Part 11 Certificate PDFs, CDISC eTMF-EMS JSON, and Audit Trail CSV.</p>
            </div>
          </div>
          <div class="card-body">
            <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:12px;font-size:12.3px;color:#14532d;margin-bottom:12px">
              <strong>Zero Vendor Lock-In Guarantee:</strong> Unlike legacy vaults that trap PDFs behind proprietary object IDs, Podium TMF exports human-readable 11-zone folders ready for 25-year statutory retention or FDA/EMA submission in 1 click.
            </div>
            <button type="button" id="btnInspectorExportZip" class="btn btn-primary btn-sm">📦 Download Full 25-Year Regulatory Archive (.zip)</button>
          </div>
        </div>
      </div>

      <!-- Card 3: FDA BIMO / EMA GCP Read-Only Regulatory Inspector Room -->
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <div>
            <h2 class="card-title">👁️ FDA BIMO / EMA GCP Read-Only Regulatory Inspector Room</h2>
            <p class="card-sub">Issue time-boxed, zone-scoped, site-scoped Read-Only Inspector Passes. Enter Inspector Mode to verify exactly what an FDA or EMA auditor can see — every record opened is logged to the Part 11 Audit Trail.</p>
          </div>
          <div style="display:flex;gap:8px">
            ${state.activeInspectorPass ? `<button type="button" id="btnCardExitInspector" class="btn btn-rose-soft btn-sm">Exit Active Inspector Session</button>` : ''}
            ${isInspectorReadOnly() ? '' : `<button type="button" id="btnIssueInspectorPass" class="btn btn-primary btn-sm">+ Issue Scoped Inspector Pass</button>`}
          </div>
        </div>
        <div class="card-body">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Inspector &amp; Regulatory Agency</th>
                  <th>Authorized DIA Zones</th>
                  <th>Authorized Site Scope</th>
                  <th>Blinding Firewall</th>
                  <th>Valid Through</th>
                  <th>Inspector Room Session</th>
                </tr>
              </thead>
              <tbody>
                ${passes.length === 0 ? `
                  <tr><td colspan="6" style="text-align:center;padding:20px;color:#64748b">No regulatory inspector passes issued yet.</td></tr>
                ` : passes.map((p) => {
                  const isCurrent = state.activeInspectorPass && state.activeInspectorPass.id === p.id;
                  return `
                    <tr style="${isCurrent ? 'background:#fffbeb' : ''}">
                      <td>
                        <strong>${esc(p.inspectorName)}</strong>
                        <div style="font-size:11.5px;color:#0369a1;font-weight:600">${esc(p.agency)}</div>
                        <div style="font-size:11px;color:#64748b">${esc(p.inspectorEmail || '')}</div>
                      </td>
                      <td><code>${esc((p.allowedZones || ['ALL']).join(', '))}</code></td>
                      <td><span class="badge badge-slate">${p.allowedSites === 'ALL' ? 'All Study Sites' : `Site ${esc(p.allowedSites)} Only`}</span></td>
                      <td>
                        <span class="badge ${p.allowUnblinded ? 'badge-rose' : 'badge-emerald'}">${p.allowUnblinded ? '🔓 Unblinded Permitted' : '🔒 Blinded Only (Zone 06/11 Redacted)'}</span>
                      </td>
                      <td style="font-size:12px">${esc(p.expiresOn || '2027-01-31')}</td>
                      <td>
                        <div style="display:flex;gap:6px;flex-wrap:wrap">
                          ${isCurrent
                            ? `<span class="badge badge-amber">👁️ Currently Previewing</span>`
                            : `<button type="button" class="btn btn-primary btn-sm" data-enter-inspector="${esc(p.id)}">👁️ Enter Inspector Room</button>`}
                          ${!isInspectorReadOnly() ? `<button type="button" class="btn btn-outline btn-sm" data-revoke-pass="${esc(p.id)}">Revoke</button>` : ''}
                        </div>
                      </td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- Card 4: Live Automated FDA Computer Software Assurance (CSA — IQ/OQ/PQ) Validation Suite -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🛡️ Automated FDA Computer Software Assurance (CSA — IQ / OQ / PQ) Self-Validation Suite</h2>
            <p class="card-sub">Executes 10 live verification scripts across TOC integrity, WORM %PDF-1.4 compilation, SHA-256 verification, ALCOA+ quarantine, v1.0 → v2.0 supersession, DOA/1572 cross-checks, Unblinded firewall isolation, EDL timeliness, PKZIP CRC-32, and Part 11 certificates.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="btnRunFdaCsaSuite" class="btn btn-primary btn-sm">▶ Run Live 10-Script FDA CSA Validation</button>
            ${csa ? `<button type="button" id="btnDownloadCsaCertPdf" class="btn btn-emerald btn-sm">📜 Download Signed CSA Validation Certificate (.pdf)</button>` : ''}
          </div>
        </div>
        <div class="card-body">
          ${!csa ? `
            <div style="text-align:center;padding:24px;color:#475569;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:10px">
              Click <strong>▶ Run Live 10-Script FDA CSA Validation</strong> to execute live IQ/OQ/PQ verification against Podium TMF v2.0 and generate a downloadable PDF Validation Certificate.
            </div>
          ` : `
            <div style="background:${csa.allPassed ? '#ecfdf5' : '#fef2f2'};border:1px solid ${csa.allPassed ? '#10b981' : '#ef4444'};border-radius:10px;padding:11px 14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
              <strong style="color:${csa.allPassed ? '#065f46' : '#991b1b'}">${csa.allPassed ? '✅ VALIDATED FOR INTENDED REGULATED USE' : '⚠️ REVIEW VALIDATION EXCEPTIONS'} — ${csa.passedCount} of ${csa.totalCount} Automated IQ/OQ/PQ Scripts Passed</strong>
              <span style="font-size:12px;color:#475569">Executed UTC: <code>${esc(csa.executedAtUtc)}</code></span>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Script ID</th>
                    <th>Phase</th>
                    <th>Regulatory Requirement Under Test</th>
                    <th>Verdict</th>
                    <th>Objective Test Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  ${csa.results.map((r) => `
                    <tr>
                      <td><code style="font-weight:700">${esc(r.id)}</code></td>
                      <td><span class="badge badge-indigo">${esc(r.phase)}</span></td>
                      <td><strong>${esc(r.requirement)}</strong></td>
                      <td><span class="badge ${r.passed ? 'badge-emerald' : 'badge-rose'}">${r.passed ? `✓ PASS (${r.durationMs}ms)` : '✕ FAIL'}</span></td>
                      <td style="font-size:12px;color:#334155">${esc(r.evidence)}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </div>
    `;

    document.getElementById('btnSetBlindMode')?.addEventListener('click', () => {
      if (state.activeInspectorPass) {
        showToast('Exit Inspector Room first to toggle your internal sponsor clearance.', 'warning');
        return;
      }
      state.blindingClearance = 'blinded';
      renderAll();
      showToast('🔒 Switched to Blinded Clinical Team clearance — Zone 06/11 unblinded records are now firewalled & redacted.');
    });

    document.getElementById('btnSetUnblindMode')?.addEventListener('click', () => {
      if (state.activeInspectorPass) {
        showToast('Inspector blinding is locked by the active Regulatory Inspector Pass.', 'warning');
        return;
      }
      state.blindingClearance = 'unblinded';
      renderAll();
      showToast('🔓 Switched to Unblinded Biostatistician / Pharmacy clearance.');
    });

    document.getElementById('btnJumpVaultTestFirewall')?.addEventListener('click', () => {
      state.currentView = 'cabinet';
      renderAll();
    });

    document.getElementById('btnInspectorExportZip')?.addEventListener('click', () => exportFull25YearZipArchive(study));
    document.getElementById('btnIssueInspectorPass')?.addEventListener('click', () => openIssueInspectorPassModal(study));
    document.getElementById('btnCardExitInspector')?.addEventListener('click', () => {
      state.activeInspectorPass = null;
      renderAll();
      showToast('Exited Read-Only Regulatory Inspector Room.');
    });

    root.querySelectorAll('[data-enter-inspector]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const pass = (study.inspectorPasses || []).find((x) => x.id === btn.dataset.enterInspector);
        if (!pass) return;
        state.activeInspectorPass = pass;
        state.cabinetZoneFilter = 'ALL';
        state.cabinetSiteFilter = pass.allowedSites && pass.allowedSites !== 'ALL' ? String(pass.allowedSites) : 'ALL';
        appendAuditEvent(study, {
          actorName: pass.inspectorName,
          actorEmail: pass.inspectorEmail || 'inspector@regulatory.gov',
          actorRole: `${pass.agency} Regulatory Inspector`,
          action: 'INSPECTOR_SESSION_STARTED',
          targetName: `${study.code} Read-Only Inspector Room`,
          summary: `Entered scoped Read-Only Inspector Room (Zones: ${(pass.allowedZones || ['ALL']).join(', ')}; Sites: ${pass.allowedSites}; Unblinded: ${pass.allowUnblinded ? 'Yes' : 'Blocked'}).`,
        });
        await persistActiveStudy();
        state.currentView = 'cabinet';
        renderAll();
        showToast(`👁️ Entered Read-Only Inspector Room as ${pass.inspectorName} (${pass.agency}).`);
      });
    });

    root.querySelectorAll('[data-revoke-pass]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!assertWritable()) return;
        const idx = (study.inspectorPasses || []).findIndex((x) => x.id === btn.dataset.revokePass);
        if (idx === -1) return;
        const removed = study.inspectorPasses.splice(idx, 1)[0];
        appendAuditEvent(study, {
          action: 'INSPECTOR_PASS_REVOKED',
          targetName: `${removed.inspectorName} (${removed.agency})`,
          summary: `Revoked regulatory inspector pass.`,
        });
        await persistActiveStudy();
        renderAll();
        showToast(`Revoked inspector pass for ${removed.inspectorName}.`);
      });
    });

    document.getElementById('btnRunFdaCsaSuite')?.addEventListener('click', async () => {
      const btn = document.getElementById('btnRunFdaCsaSuite');
      btn.disabled = true;
      btn.textContent = 'Running 10 IQ/OQ/PQ Scripts...';
      const report = await window.TMF_VAULT_ENGINE.runFdaCsaValidationSuite(study);
      state.csaReport = report;
      if (!isInspectorReadOnly()) {
        appendAuditEvent(study, {
          action: 'FDA_CSA_VALIDATION_EXECUTED',
          targetName: 'Podium TMF Authoritative Vault v2.0',
          summary: `Executed Automated FDA CSA (IQ/OQ/PQ) Validation Suite: ${report.passedCount}/${report.totalCount} scripts PASSED.`,
        });
        await persistActiveStudy();
      }
      renderAll();
      showToast(`🛡️ FDA CSA Validation Complete: ${report.passedCount}/${report.totalCount} IQ/OQ/PQ scripts PASSED!`);
    });

    document.getElementById('btnDownloadCsaCertPdf')?.addEventListener('click', () => {
      if (!state.csaReport) return;
      const u = state.user || {};
      const signer = `${u.firstName || 'David'} ${u.lastName || 'Nader'}`.trim();
      const pdfBytes = window.TMF_VAULT_ENGINE.generateCsaCertificatePdfBytes(state.csaReport, signer);
      const fn = `${study.code}_Podium_TMF_v2_FDA_CSA_Validation_Certificate.pdf`;
      downloadBinaryBlob(fn, pdfBytes, 'application/pdf');
      showToast(`📜 Downloaded signed FDA CSA Validation Certificate (${fn})`);
    });
  }

  function openIssueInspectorPassModal(study) {
    if (!assertWritable()) return;
    const defaultExp = new Date(Date.now() + 14 * 86400 * 1000).toISOString().slice(0, 10);
    openModal(`
      <div class="modal-header">
        <h3>👁️ + Issue Scoped Read-Only Regulatory Inspector Pass</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnClosePassModal">✕</button>
      </div>
      <div class="modal-body">
        <div class="grid-2">
          <label class="field"><span>Inspector Full Name *</span><input type="text" id="ipName" placeholder="e.g., Dr. Evelyn Cho, Consumer Safety Officer" /></label>
          <label class="field"><span>Inspector Official Email *</span><input type="email" id="ipEmail" placeholder="e.g., evelyn.cho@fda.hhs.gov" /></label>
        </div>
        <div class="grid-2">
          <label class="field">
            <span>Regulatory Authority / Audit Body *</span>
            <select id="ipAgency">
              <option value="FDA CDER OSI / BIMO">FDA CDER OSI / BIMO</option>
              <option value="EMA GCP Inspectors Working Group">EMA GCP Inspectors Working Group</option>
              <option value="UK MHRA GCP Inspectorate">UK MHRA GCP Inspectorate</option>
              <option value="PMDA Japan">PMDA Japan</option>
              <option value="Independent Sponsor QA Audit">Independent Sponsor QA Audit</option>
            </select>
          </label>
          <label class="field"><span>Access Expiration Date *</span><input type="date" id="ipExpires" value="${esc(defaultExp)}" /></label>
        </div>
        <div class="grid-2">
          <label class="field">
            <span>Authorized DIA Zones (comma-separated or ALL)</span>
            <input type="text" id="ipZones" value="01, 02, 04, 05" placeholder="e.g., ALL or 01, 02, 04, 05" />
          </label>
          <label class="field">
            <span>Authorized Site Scope</span>
            <select id="ipSites">
              <option value="ALL">All Study Sites</option>
              ${(study.sites || []).map((s) => `<option value="${esc(s.siteNumber)}">Site ${esc(s.siteNumber)} (${esc(s.institution)}) Only</option>`).join('')}
            </select>
          </label>
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-top:6px">
          <input type="checkbox" id="ipUnblinded" />
          <span><strong>Grant Unblinded Clearance</strong> (Unchecked = enforce Blinded Firewall &amp; redact Zone 06/11 Randomization/IP records)</span>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelPassModal">Cancel</button>
        <button type="button" class="btn btn-primary" id="btnCreatePassModal">Issue Read-Only Inspector Pass</button>
      </div>
    `);
    document.getElementById('btnClosePassModal').onclick = closeModal;
    document.getElementById('btnCancelPassModal').onclick = closeModal;
    document.getElementById('btnCreatePassModal').onclick = async () => {
      const inspectorName = document.getElementById('ipName').value.trim();
      const inspectorEmail = document.getElementById('ipEmail').value.trim();
      const agency = document.getElementById('ipAgency').value;
      const expiresOn = document.getElementById('ipExpires').value;
      const rawZones = document.getElementById('ipZones').value.trim().toUpperCase();
      const allowedZones = (!rawZones || rawZones === 'ALL')
        ? ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11']
        : rawZones.split(',').map((z) => z.trim().padStart(2, '0')).filter(Boolean);
      const allowedSites = document.getElementById('ipSites').value;
      const allowUnblinded = document.getElementById('ipUnblinded').checked;
      if (!inspectorName) { showToast('Enter Inspector Full Name.', 'error'); return; }

      study.inspectorPasses = study.inspectorPasses || [];
      const newPass = {
        id: 'pass-' + Date.now().toString(36),
        inspectorName,
        inspectorEmail: inspectorEmail || 'inspector@regulatory.gov',
        agency,
        allowedZones,
        allowedSites,
        allowUnblinded,
        expiresOn,
      };
      study.inspectorPasses.unshift(newPass);
      appendAuditEvent(study, {
        action: 'INSPECTOR_PASS_ISSUED',
        targetName: `${inspectorName} (${agency})`,
        summary: `Issued Read-Only Inspector Pass valid through ${expiresOn} (Zones: ${allowedZones.join(', ')}; Sites: ${allowedSites}; Unblinded: ${allowUnblinded ? 'Permitted' : 'Firewalled'}).`,
      });
      await persistActiveStudy();
      closeModal();
      renderAll();
      showToast(`👁️ Issued Read-Only Inspector Pass for ${inspectorName} (${agency}).`);
    };
  }

  // ==========================================================================
  // VIEW 5B: OPTIONAL EXTERNAL PARTNER EXPORT BRIDGE & REMOTE MCP SERVER (/mcp)
  // ==========================================================================

  function renderVeevaMcpView(root, study) {
    const vCfg = ensureStudyVeevaConfig(study);
    const filed = study.filedDocuments || [];
    const syncedDocs = filed.filter((d) => d.veevaVaultSync && d.veevaVaultSync.synced);
    const unsyncedDocs = filed.filter((d) => !d.veevaVaultSync || !d.veevaVaultSync.synced);
    const mcpEndpointUrl = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
      ? 'https://podium-tmf.netlify.app/mcp'
      : `${window.location.origin}/mcp`;

    if (!state.veevaVqlText) {
      state.veevaVqlText = `SELECT id, document_number__v, name__v, type__v, classification__v, site__v, status__v, expiration_date__c FROM documents WHERE study__v = '${study.code}'`;
    }
    if (state.mcpKeys === null) {
      state.mcpKeys = [];
      window.TMF_API.listMcpKeys().then((res) => {
        state.mcpKeys = res.keys || [];
        if (state.currentView === 'veeva') renderVeevaMcpView(root, study);
      }).catch(() => {});
    }

    const veevaMode = isVeevaMirroredMode(study);
    const mcpToolsCatalog = [
      { name: 'podium_list_studies_and_queues', access: 'Read-Only', desc: 'Lists studies with Mirrored Veeva Filing Ledger, Ready Staging, Holding Pen, and Vault sync counts.' },
      { name: 'podium_list_filed_documents', access: 'Read-Only', desc: 'Lists ALCOA+ passed, Part 11 signed documents with SHA-256 digests and Veeva Document # receipts.' },
      { name: 'veeva_import_study_index_and_edl', access: 'Index Sync', desc: 'Mirrors the study\'s Veeva Vault Type > Subtype > Classification hierarchy & EDL into Podium TMF.' },
      { name: 'veeva_validate_mirrored_classification', access: 'Pre-Flight Check', desc: 'Validates staged metadata against mirrored Veeva picklists (type__v, site__v, expiration_date__c) prior to filing.' },
      { name: 'veeva_map_dia_to_vault_taxonomy', access: 'Read-Only', desc: 'Translates DIA / Mirrored TMF Artifact # to exact Veeva type__v, subtype__v, classification__v, external_id__v.' },
      { name: 'veeva_vql_query_documents', access: 'Read-Only VQL', desc: 'Executes read-only VQL SELECT queries against connected Veeva Vault eTMF.' },
      { name: 'veeva_file_approved_document', access: 'GxP-Gated MCP Write', desc: 'Streams WORM binary PDF + mirrored Veeva fields to Veeva Vault (handles v1.0 → v2.0 version upserts; blocks Holding Pen items).' },
      { name: 'veeva_sync_all_unfiled_approved_documents', access: 'GxP-Gated Batch', desc: 'Idempotently writes all Part 11 approved delta records into Veeva Vault via MCP.' },
    ];

    root.innerHTML = `
      <div style="background:linear-gradient(90deg,#f0fdfa,#eff6ff);border:1.5px solid #5eead4;border-radius:12px;padding:13px 16px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        <div style="font-size:12.5px;color:#0f172a;max-width:740px">
          <strong>${veevaMode ? '🔌 Active Architecture: Veeva Vault-Mirrored AI Staging & MCP Automated Filing Mode' : '🏛️ Active Architecture: Standalone Authoritative Vault Mode'}</strong><br/>
          <span>${veevaMode
            ? `Podium TMF mirrors your study's exported Veeva Index (<code>${esc(study.tocName)}</code>), runs ALCOA+ QC &amp; Holding Pen remediation, and automatically writes approved binaries into <code>${esc(vCfg.vaultDns)}</code> via MCP while retaining the full 21 CFR Part 11 audit ledger.`
            : 'Podium TMF is operating as a standalone eTMF Vault without automatic Veeva writes on Part 11 sign-off.'}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" id="btnOpenMirrorIndexModal" class="btn btn-primary btn-sm">📤 Upload / Mirror Veeva Index (.csv)</button>
          <button type="button" id="btnSwitchOperatingMode" class="btn btn-outline btn-sm" style="background:#fff">
            ${veevaMode ? 'Switch to Standalone Mode' : '🔌 Switch to Veeva-Mirrored MCP Mode'}
          </button>
        </div>
      </div>
      <div class="kpi-row">
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">Filed in Veeva via MCP</div>
          <div class="kpi-val">${syncedDocs.length} / ${filed.length}</div>
          <div class="kpi-sub">${unsyncedDocs.length === 0 ? '100% of approved eTMF filed in Veeva' : `${unsyncedDocs.length} approved record(s) queued for MCP write`}</div>
        </div>
        <div class="kpi-card accent-teal">
          <div class="kpi-label">Connected Vault Tenant</div>
          <div class="kpi-val" style="font-size:15px;margin:8px 0 4px;word-break:break-all">${esc(vCfg.vaultDns)}</div>
          <div class="kpi-sub">API ${esc(vCfg.apiVersion)} · ${vCfg.connectionMode === 'live' ? '🟢 Live REST API' : '🧪 Validated Sandbox Simulator'}</div>
        </div>
        <div class="kpi-card accent-rose">
          <div class="kpi-label">GxP Holding Pen Guardrail</div>
          <div class="kpi-val">${(study.holdingPen || []).length} Blocked</div>
          <div class="kpi-sub">Quarantined items strictly blocked from Vault</div>
        </div>
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">Remote MCP Server (/mcp)</div>
          <div class="kpi-val">8 Tools</div>
          <div class="kpi-sub">Streamable HTTP · Rate-Limited &amp; Hashed Bearer Auth</div>
        </div>
      </div>

      <div class="grid-2">
        <!-- Veeva Vault Connection Settings -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🔌 Veeva Vault Clinical (eTMF) Connection</h2>
              <p class="card-sub">Configure target Vault DNS, REST API version, lifecycle state, and automatic filing on 21 CFR Part 11 approval.</p>
            </div>
            <span class="badge ${vCfg.connectionMode === 'live' ? 'badge-emerald' : 'badge-blue'}">${vCfg.connectionMode === 'live' ? 'Live Vault API' : 'Sandbox Simulator'}</span>
          </div>
          <div class="card-body">
            <div class="grid-2">
              <label class="field">
                <span>Connection Mode</span>
                <select id="vvModeSelect">
                  <option value="sandbox" ${vCfg.connectionMode !== 'live' ? 'selected' : ''}>🧪 Validated Sandbox Simulator (Instant Test)</option>
                  <option value="live" ${vCfg.connectionMode === 'live' ? 'selected' : ''}>🟢 Live Veeva Vault REST API (/api/v25.1)</option>
                </select>
              </label>
              <label class="field">
                <span>Vault REST API Version</span>
                <select id="vvApiVer">
                  <option value="v25.1" ${vCfg.apiVersion === 'v25.1' ? 'selected' : ''}>v25.1 (Latest)</option>
                  <option value="v24.3" ${vCfg.apiVersion === 'v24.3' ? 'selected' : ''}>v24.3</option>
                  <option value="v24.1" ${vCfg.apiVersion === 'v24.1' ? 'selected' : ''}>v24.1</option>
                </select>
              </label>
            </div>

            <label class="field">
              <span>Veeva Vault Subdomain / DNS *</span>
              <input type="text" id="vvDnsInput" value="${esc(vCfg.vaultDns)}" placeholder="e.g., sponsor-clinical.veevavault.com" />
            </label>

            <div class="grid-2">
              <label class="field">
                <span>Authentication Method</span>
                <select id="vvAuthType">
                  <option value="user_pass" ${vCfg.authType !== 'session' ? 'selected' : ''}>Vault Service Username + Password</option>
                  <option value="session" ${vCfg.authType === 'session' ? 'selected' : ''}>OAuth 2.0 / Vault Session ID</option>
                </select>
              </label>
              <label class="field">
                <span>Target Vault Lifecycle State</span>
                <select id="vvLifecycleState">
                  <option value="Approved" ${vCfg.targetLifecycleState === 'Approved' ? 'selected' : ''}>Approved</option>
                  <option value="Ready for Publishing" ${vCfg.targetLifecycleState === 'Ready for Publishing' ? 'selected' : ''}>Ready for Publishing</option>
                  <option value="Final" ${vCfg.targetLifecycleState === 'Final' ? 'selected' : ''}>Final</option>
                </select>
              </label>
            </div>

            <div class="grid-2">
              <label class="field">
                <span>Service Account Username</span>
                <input type="text" id="vvUsername" value="${esc(vCfg.username || '')}" placeholder="svc.podium.tmf@sponsor.com" />
              </label>
              <label class="field">
                <span>Password / Session Token (or Netlify Env Var)</span>
                <input type="password" id="vvSecretInput" placeholder="Uses VEEVA_VAULT_PASSWORD env var if blank" />
              </label>
            </div>

            <label style="display:flex;align-items:center;gap:8px;margin:6px 0 14px;cursor:pointer;font-size:12.5px">
              <input type="checkbox" id="vvAutoPushCb" ${vCfg.autoPushOnPart11Sign !== false ? 'checked' : ''} />
              <span><strong>Auto-file directly to Veeva Vault eTMF</strong> whenever a document is 21 CFR Part 11 signed in <em>Ready to Be Processed</em></span>
            </label>

            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <button type="button" id="btnTestVeevaConn" class="btn btn-outline">🔌 Test Veeva Vault Handshake</button>
              <button type="button" id="btnSaveVeevaCfg" class="btn btn-primary">💾 Save Vault Configuration</button>
            </div>
          </div>
        </div>

        <!-- Remote MCP Server (/mcp) & Scoped API Keys -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🤖 Remote Model Context Protocol Server (<code>/mcp</code>)</h2>
              <p class="card-sub">Connect Claude Desktop, Claude Code, Cursor, or Antigravity to query Podium TMF &amp; file approved records into Veeva Vault.</p>
            </div>
            <span class="badge badge-indigo">Streamable HTTP</span>
          </div>
          <div class="card-body">
            <div style="background:#0f172a;color:#e2e8f0;padding:11px 14px;border-radius:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.8px;margin-bottom:12px">
              <div style="color:#7fe7d0;font-weight:700;margin-bottom:4px"># Claude Code / Streamable HTTP MCP Registration</div>
              claude mcp add --transport http podium-tmf-veeva ${esc(mcpEndpointUrl)} --header "Authorization: Bearer &lt;YOUR_MCP_KEY&gt;"
            </div>

            ${state.newMcpKeyPlaintext ? `
              <div style="background:#ecfdf5;border:1.5px solid #10b981;border-radius:10px;padding:11px 14px;margin-bottom:12px">
                <strong style="color:#065f46;font-size:12.5px">🔑 New Scoped MCP Bearer Key Minted (Copy Now — Only SHA-256 Hash Stored!):</strong>
                <div style="display:flex;gap:8px;margin-top:6px">
                  <input type="text" readonly value="${esc(state.newMcpKeyPlaintext)}" id="mintedMcpKeyBox" style="flex:1;font-family:monospace;font-size:12px;padding:6px 9px;border-radius:6px;border:1px solid #6ee7b7;background:#fff" />
                  <button type="button" id="btnCopyMintedMcpKey" class="btn btn-emerald btn-sm">📋 Copy Key</button>
                </div>
              </div>
            ` : ''}

            <div style="display:flex;gap:8px;margin-bottom:12px">
              <input type="text" id="newMcpKeyLabel" placeholder="Client label (e.g., Claude Desktop TMF Agent)" style="flex:1;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px" />
              <button type="button" id="btnMintMcpKey" class="btn btn-primary btn-sm">+ Mint Scoped MCP Key</button>
            </div>

            <div style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;margin-bottom:12px">
              <table class="data-table">
                <thead><tr><th>Active MCP Key Label</th><th>Prefix</th><th>Created By</th><th></th></tr></thead>
                <tbody>
                  ${(state.mcpKeys || []).length === 0
                    ? `<tr><td colspan="4" style="text-align:center;color:#64748b;padding:12px">No active MCP keys yet — mint one above (or set <code>MCP_BEARER_TOKEN</code> in Netlify env).</td></tr>`
                    : (state.mcpKeys || []).map((k) => `
                      <tr>
                        <td><strong>${esc(k.label)}</strong></td>
                        <td><code>${esc(k.key_prefix)}</code></td>
                        <td style="font-size:11.5px;color:#64748b">${esc(k.created_by)}</td>
                        <td><button type="button" class="btn btn-rose-soft btn-sm" data-revoke-mcp="${esc(k.id)}">Revoke</button></td>
                      </tr>
                    `).join('')}
                </tbody>
              </table>
            </div>

            <details>
              <summary style="cursor:pointer;font-weight:700;font-size:12.2px;color:#334155">🧰 Inspect All 8 Exposed MCP Tools &amp; GxP Safety Guardrails</summary>
              <div style="margin-top:8px;display:flex;flex-direction:column;gap:5px">
                ${mcpToolsCatalog.map((t) => `
                  <div style="background:#f8fafc;border:1px solid var(--border);border-radius:7px;padding:7px 10px;font-size:11.8px">
                    <code><strong>${esc(t.name)}</strong></code> <span class="badge ${t.access.includes('Write') || t.access.includes('Batch') ? 'badge-emerald' : 'badge-slate'}">${esc(t.access)}</span>
                    <div style="color:#475569;margin-top:2px">${esc(t.desc)}</div>
                  </div>
                `).join('')}
              </div>
            </details>
          </div>
        </div>
      </div>

      <!-- DIA -> Veeva Vault Filing Ledger -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">📤 DIA-to-Veeva Vault eTMF Filing Ledger (${syncedDocs.length} Synced · ${unsyncedDocs.length} Pending Push)</h2>
            <p class="card-sub">Every Part 11 signed document maps deterministically to Veeva Clinical <code>type__v &gt; subtype__v &gt; classification__v</code> with SHA-256 idempotency (<code>external_id__v</code>).</p>
          </div>
          ${unsyncedDocs.length > 0 ? `
            <button type="button" id="btnBatchPushVeeva" class="btn btn-emerald">⚡ Sync All ${unsyncedDocs.length} Pending Approved Docs to Veeva Vault</button>
          ` : `<span class="badge badge-emerald">✓ All Part 11 Approved Docs Synced to Veeva Vault</span>`}
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>DIA Artifact #</th>
                <th>Podium TMF Canonical Record</th>
                <th>Mapped Veeva Vault Hierarchy (<code>type__v &gt; subtype__v &gt; classification__v</code>)</th>
                <th>Veeva Document #</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${filed.map((d) => {
                const mapped = window.TMF_REF_MODEL.mapDiaToVeevaHierarchy(d, study.code, study.tocArtifacts);
                const sync = d.veevaVaultSync;
                return `
                  <tr>
                    <td><span class="badge badge-indigo badge-mono">${esc(d.artifactNumber)}</span></td>
                    <td>
                      <strong style="font-family:monospace;font-size:12px">${esc(d.canonicalFileName)}</strong>
                      <div style="font-size:11px;color:#64748b"><code>${esc(mapped.external_id__v)}</code>${d.siteNumber ? ` · Site ${esc(d.siteNumber)}` : ''}</div>
                    </td>
                    <td style="font-size:12px">
                      <strong>${esc(mapped.type__v)}</strong> &rsaquo; ${esc(mapped.subtype__v)} &rsaquo; <span style="color:#0f766e;font-weight:700">${esc(mapped.classification__v)}</span>
                    </td>
                    <td>
                      ${sync && sync.synced
                        ? `<span class="badge badge-emerald badge-mono">✓ ${esc(sync.vaultDocumentNumber)}</span><div style="font-size:10.8px;color:#64748b;margin-top:2px">${esc(sync.lifecycleState)}</div>`
                        : `<span class="badge badge-amber">⏳ Pending Vault Push</span>`}
                    </td>
                    <td>
                      ${sync && sync.synced
                        ? `<button type="button" class="btn btn-outline btn-sm" data-view-veeva-doc="${esc(d.id)}">Inspect</button>`
                        : `<button type="button" class="btn btn-primary btn-sm" data-push-single-veeva="${esc(d.id)}">🔌 Push to Veeva</button>`}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Interactive Veeva VQL Explorer -->
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔎 Veeva VQL (Vault Query Language) Live Explorer</h2>
            <p class="card-sub">Test the exact read-only VQL queries used by Claude Opus 5.5 and the <code>veeva_vql_query_documents</code> MCP tool.</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn btn-indigo-soft btn-sm" data-vql-preset="SELECT id, document_number__v, name__v, type__v, classification__v, site__v, status__v, expiration_date__c FROM documents WHERE study__v = '${esc(study.code)}'">All Study Docs</button>
            <button type="button" class="btn btn-indigo-soft btn-sm" data-vql-preset="SELECT id, document_number__v, name__v, classification__v, site__v, status__v FROM documents WHERE study__v = '${esc(study.code)}' AND site__v = '104'">Site 104 Docs</button>
            <button type="button" class="btn btn-indigo-soft btn-sm" data-vql-preset="SELECT id, document_number__v, name__v, classification__v, site__v, expiration_date__c FROM documents WHERE study__v = '${esc(study.code)}' AND expiration_date__c != ''">Expiring Credentials</button>
          </div>
        </div>
        <div class="card-body">
          <div style="display:flex;gap:10px;margin-bottom:12px">
            <input type="text" id="vqlQueryInput" value="${esc(state.veevaVqlText)}" style="flex:1;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.2px;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;background:#0f172a;color:#7fe7d0" />
            <button type="button" id="btnExecuteVql" class="btn btn-primary">▶ Execute VQL</button>
          </div>

          ${state.veevaVqlResults ? `
            <div style="font-size:12px;color:#475569;margin-bottom:8px">Returned <strong>${state.veevaVqlResults.rowCount}</strong> Vault document row(s) (${esc(state.veevaVqlResults.mode)}):</div>
            <div class="table-wrap" style="max-height:260px;overflow-y:auto">
              <table class="data-table">
                <thead>
                  <tr><th>Vault Doc #</th><th>name__v</th><th>type__v / classification__v</th><th>site__v</th><th>status__v</th><th>expiration_date__c</th></tr>
                </thead>
                <tbody>
                  ${(state.veevaVqlResults.data || []).map((r) => `
                    <tr>
                      <td><code style="font-weight:700;color:#1d4ed8">${esc(r.document_number__v)}</code></td>
                      <td style="font-family:monospace;font-size:11.8px">${esc(r.name__v)}</td>
                      <td>${esc(r.type__v)} &rsaquo; <strong>${esc(r.classification__v)}</strong></td>
                      <td>${esc(r.site__v || '—')}</td>
                      <td><span class="badge badge-emerald">${esc(r.status__v)}</span></td>
                      <td>${esc(r.expiration_date__c || '—')}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : ''}
        </div>
      </div>
    `;

    const readVeevaForm = () => ({
      enabled: true,
      operatingMode: vCfg.operatingMode || 'veeva_mirrored',
      connectionMode: document.getElementById('vvModeSelect').value,
      apiVersion: document.getElementById('vvApiVer').value,
      vaultDns: document.getElementById('vvDnsInput').value.trim() || 'apexbio-clinical.veevavault.com',
      authType: document.getElementById('vvAuthType').value,
      targetLifecycleState: document.getElementById('vvLifecycleState').value,
      username: document.getElementById('vvUsername').value.trim(),
      autoPushOnPart11Sign: document.getElementById('vvAutoPushCb').checked,
    });

    document.getElementById('btnOpenMirrorIndexModal')?.addEventListener('click', () => openTocCustomizerModal(study));
    document.getElementById('btnSwitchOperatingMode')?.addEventListener('click', async () => {
      if (!assertWritable()) return;
      vCfg.operatingMode = vCfg.operatingMode === 'standalone_vault' ? 'veeva_mirrored' : 'standalone_vault';
      if (vCfg.operatingMode === 'veeva_mirrored') vCfg.autoPushOnPart11Sign = true;
      appendAuditEvent(study, {
        action: 'VEEVA_CONFIG_UPDATED',
        targetName: study.code,
        summary: `Switched study operating architecture to ${vCfg.operatingMode === 'veeva_mirrored' ? 'Veeva Vault-Mirrored MCP Filing Mode' : 'Standalone Authoritative Vault Mode'}.`,
      });
      await persistActiveStudy();
      renderAll();
      showToast(vCfg.operatingMode === 'veeva_mirrored'
        ? `🔌 Enabled Veeva-Mirrored MCP Filing Mode (${vCfg.vaultDns})!`
        : '🏛️ Switched to Standalone Authoritative Vault Mode.');
    });

    document.getElementById('btnSaveVeevaCfg')?.addEventListener('click', async () => {
      study.veevaConfig = readVeevaForm();
      appendAuditEvent(study, {
        action: 'VEEVA_CONFIG_UPDATED',
        targetName: study.veevaConfig.vaultDns,
        summary: `Updated Veeva Vault connector (${study.veevaConfig.vaultDns}, mode=${study.veevaConfig.connectionMode}, autoPush=${study.veevaConfig.autoPushOnPart11Sign}).`,
      });
      await persistActiveStudy();
      renderAll();
      showToast(`Saved Veeva Vault settings (${study.veevaConfig.vaultDns}).`);
    });

    document.getElementById('btnTestVeevaConn')?.addEventListener('click', async () => {
      const cfg = readVeevaForm();
      const secret = document.getElementById('vvSecretInput').value;
      try {
        const res = await window.TMF_API.testVeevaConnection(cfg, secret);
        showToast(`✅ ${res.message}`);
      } catch (err) {
        showToast(err.message || 'Veeva Vault handshake failed.', 'error');
      }
    });

    document.getElementById('btnMintMcpKey')?.addEventListener('click', async () => {
      const lbl = document.getElementById('newMcpKeyLabel').value.trim() || 'Claude / Antigravity MCP Client';
      try {
        const res = await window.TMF_API.mintMcpKey(lbl);
        state.newMcpKeyPlaintext = res.rawKeyOnce;
        const listed = await window.TMF_API.listMcpKeys();
        state.mcpKeys = listed.keys || [];
        appendAuditEvent(study, {
          action: 'MCP_API_KEY_MINTED',
          targetName: lbl,
          summary: `Minted scoped SHA-256 hashed MCP Bearer Key "${lbl}" (${res.keyMeta.key_prefix}).`,
        });
        await persistActiveStudy();
        renderVeevaMcpView(root, study);
        showToast('🔑 Scoped MCP Bearer Key minted! Copy it now.');
      } catch (err) {
        showToast(err.message || 'Could not mint MCP key.', 'error');
      }
    });

    document.getElementById('btnCopyMintedMcpKey')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(state.newMcpKeyPlaintext);
        showToast('Copied MCP Bearer Key to clipboard!');
      } catch (_e) {
        document.getElementById('mintedMcpKeyBox')?.select();
      }
    });

    root.querySelectorAll('[data-revoke-mcp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await window.TMF_API.revokeMcpKey(btn.dataset.revokeMcp);
        const listed = await window.TMF_API.listMcpKeys();
        state.mcpKeys = listed.keys || [];
        renderVeevaMcpView(root, study);
        showToast('Revoked MCP API key.', 'warning');
      });
    });

    root.querySelectorAll('[data-push-single-veeva]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const doc = filed.find((d) => d.id === btn.dataset.pushSingleVeeva);
        if (!doc) return;
        const secret = document.getElementById('vvSecretInput')?.value || '';
        try {
          const res = await window.TMF_API.pushDocumentsToVeeva(study.code, [doc], vCfg, 'mcp', secret, study.tocArtifacts);
          if (res.receipts && res.receipts[0]) {
            const rcp = res.receipts[0].receipt;
            doc.veevaVaultSync = rcp;
            delete doc.veevaSyncPendingRetry;
            appendAuditEvent(study, {
              action: 'VEEVA_VAULT_FILED_VIA_MCP',
              targetName: doc.canonicalFileName,
              artifactNumber: doc.artifactNumber,
              summary: `MCP Tool "${rcp.mcpToolInvoked}" (${rcp.mcpTransactionId}) filed Part 11 approved record to Veeva Vault (${rcp.vaultDns} · ${rcp.vaultDocumentNumber}).`,
              sha256: doc.sha256,
              signatureMeaning: 'Approved & Filed to Veeva Vault eTMF via MCP Connector',
            });
            await persistActiveStudy();
            renderAll();
            showToast(`🔌 Filed "${doc.canonicalFileName}" → ${rcp.vaultDocumentNumber} via MCP!`);
          }
        } catch (err) {
          showToast(err.message || 'Veeva push failed.', 'error');
        }
      });
    });

    document.getElementById('btnBatchPushVeeva')?.addEventListener('click', async () => {
      const secret = document.getElementById('vvSecretInput')?.value || '';
      try {
        const res = await window.TMF_API.pushDocumentsToVeeva(study.code, unsyncedDocs, vCfg, 'mcp', secret, study.tocArtifacts);
        const mapById = new Map((res.receipts || []).map((r) => [r.documentId, r.receipt]));
        unsyncedDocs.forEach((d) => {
          if (mapById.has(d.id)) {
            d.veevaVaultSync = mapById.get(d.id);
            delete d.veevaSyncPendingRetry;
          }
        });
        appendAuditEvent(study, {
          action: 'VEEVA_VAULT_FILED_VIA_MCP',
          targetName: `${study.code} (${mapById.size} records)`,
          artifactNumber: 'BATCH',
          summary: `Batch-filed ${mapById.size} Part 11 approved records into Veeva Vault (${vCfg.vaultDns}).`,
          signatureMeaning: 'Batch Synchronized Approved eTMF Records to Veeva Vault',
        });
        await persistActiveStudy();
        renderAll();
        showToast(`✅ Synced all ${mapById.size} approved records to Veeva Vault (${vCfg.vaultDns})!`);
      } catch (err) {
        showToast(err.message || 'Batch Veeva sync failed.', 'error');
      }
    });

    root.querySelectorAll('[data-view-veeva-doc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = filed.find((d) => d.id === btn.dataset.viewVeevaDoc);
        if (doc) openFiledRecordModal(study, doc);
      });
    });

    root.querySelectorAll('[data-vql-preset]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.veevaVqlText = btn.dataset.vqlPreset;
        state.veevaVqlResults = await window.TMF_API.runVeevaVql(state.veevaVqlText, study, vCfg);
        renderVeevaMcpView(root, study);
      });
    });

    document.getElementById('btnExecuteVql')?.addEventListener('click', async () => {
      state.veevaVqlText = document.getElementById('vqlQueryInput').value.trim();
      const secret = document.getElementById('vvSecretInput')?.value || '';
      try {
        state.veevaVqlResults = await window.TMF_API.runVeevaVql(state.veevaVqlText, study, vCfg, secret);
        renderVeevaMcpView(root, study);
      } catch (err) {
        showToast(err.message || 'VQL query error.', 'error');
      }
    });
  }

  // ==========================================================================
  // CUSTOMIZE / UPLOAD TMF INDEX (TOC) MODAL
  // ==========================================================================

  function openTocCustomizerModal(study) {
    const toc = study.tocArtifacts || window.TMF_REF_MODEL.DEFAULT_DIA_ARTIFACTS;
    const vCfg = ensureStudyVeevaConfig(study);
    openModal(`
      <div class="modal-header">
        <h3>🔌 Mirror Study's Veeva Vault Index / Customize TMF TOC (${esc(study.code)})</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseTocModal">✕</button>
      </div>
      <div class="modal-body">
        <div style="background:#f0fdfa;border:1.5px solid #5eead4;border-radius:10px;padding:12px 14px;margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <div>
              <strong style="color:#0f766e">Active Mirrored Index: ${esc(study.tocName)}</strong>
              <div style="font-size:12px;color:#334155">${toc.length} mapped classifications (${toc.filter((a) => a.core).length} EDL Required). Documents staged in Podium TMF automatically align to these exact Veeva <code>type__v &gt; subtype__v &gt; classification__v</code> fields.</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" id="btnPullVeevaIndexLive" class="btn btn-primary btn-sm">🔌 Pull Index from Veeva via MCP</button>
              <button type="button" id="btnDownloadTocCsv" class="btn btn-outline btn-sm">⬇ Export Index (.csv)</button>
              <button type="button" id="btnResetDiaToc" class="btn btn-outline btn-sm">↺ Reset to DIA v3.3.1</button>
            </div>
          </div>
        </div>

        <!-- Upload Exported Veeva Vault Index / EDL CSV / TSV / JSON -->
        <div class="card" style="margin-bottom:14px">
          <div class="card-body">
            <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:6px">
              <div>
                <h4 style="margin:0 0 4px;font-size:13.5px">📤 Upload Exported Veeva Vault eTMF Index / EDL (.csv, .tsv, or .json)</h4>
                <p style="margin:0;font-size:12px;color:#64748b">Natively parses Veeva Vault exports (<code>type__v / Type, subtype__v / Subtype, classification__v / Classification, artifact_number__c, Hierarchy Level, lifecycle__v, EDL Required</code>) as well as custom DIA TOC spreadsheets.</p>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                <button type="button" id="btnDownloadSampleVeevaCsv" class="btn btn-outline btn-sm">⬇ Veeva Export Template (.csv)</button>
                <button type="button" id="btnApplySampleVeevaExport" class="btn btn-indigo-soft btn-sm">⚡ Load Sample Veeva Export</button>
              </div>
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
              <select id="tocImportMode" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px">
                <option value="replace">Mirror Uploaded Veeva Index 1:1 (Replace Study Index)</option>
                <option value="merge">Merge / Overlay onto Current Index</option>
              </select>
              <input type="file" id="tocUploadFileInput" accept=".csv,.tsv,.json,.txt" style="font-size:12px" />
            </div>
          </div>
        </div>

        <!-- Add Single Custom Veeva Classification / Artifact -->
        <div class="card" style="margin-bottom:14px">
          <div class="card-body">
            <h4 style="margin:0 0 10px;font-size:13.5px">+ Add Custom Veeva Classification / Artifact</h4>
            <div class="grid-3">
              <label class="field"><span>Artifact # *</span><input type="text" id="newArtNum" placeholder="e.g., 05.02.99" /></label>
              <label class="field">
                <span>Veeva Type / DIA Zone *</span>
                <select id="newArtZone">
                  ${window.TMF_REF_MODEL.DIA_ZONES.map((z) => `<option value="${esc(z.zoneId)}" ${z.zoneId === '05' ? 'selected' : ''}>${esc(z.zoneId)}. ${esc(z.zoneName)}</option>`).join('')}
                </select>
              </label>
              <label class="field">
                <span>Veeva Owning Level *</span>
                <select id="newArtLevel">
                  <option value="Site">Study Site</option>
                  <option value="Country">Study Country</option>
                  <option value="Trial">Study (Central)</option>
                </select>
              </label>
            </div>
            <div class="grid-3">
              <label class="field"><span>Veeva Classification Name *</span><input type="text" id="newArtName" placeholder="e.g., Site Biospecimen Chain-of-Custody Log" /></label>
              <label class="field"><span>Short Code *</span><input type="text" id="newArtShort" placeholder="e.g., BIO-COC" /></label>
              <label class="field"><span>Auto-Match Keywords</span><input type="text" id="newArtKeywords" placeholder="chain of custody, biospecimen" /></label>
            </div>
            <div style="display:flex;justify-content:flex-end">
              <button type="button" id="btnAddCustomArtifact" class="btn btn-primary btn-sm">+ Add Classification to Mirrored Index</button>
            </div>
          </div>
        </div>

        <!-- Current Mirrored Veeva Hierarchy Table -->
        <div style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:10px">
          <table class="data-table">
            <thead>
              <tr>
                <th>EDL</th>
                <th>Artifact #</th>
                <th>Mirrored Veeva <code>type__v &gt; subtype__v &gt; classification__v</code></th>
                <th>Owning Level</th>
              </tr>
            </thead>
            <tbody>
              ${toc.map((a) => `
                <tr>
                  <td><input type="checkbox" data-toc-core="${esc(a.artifactNumber)}" ${a.core ? 'checked' : ''} /></td>
                  <td><code>${esc(a.artifactNumber)}</code></td>
                  <td style="font-size:12px">
                    <span style="color:#475569">${esc(a.veevaType || a.zoneName)} &rsaquo; ${esc(a.veevaSubtype || a.sectionName)} &rsaquo;</span>
                    <strong style="color:#0f766e">${esc(a.veevaClassification || a.artifactName)}</strong>
                    <span style="color:#64748b;font-size:11px">(${esc(a.shortCode)})</span>
                  </td>
                  <td><span class="badge badge-slate">${esc(a.level)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" id="btnDoneTocModal">Done</button>
      </div>
    `, { wide: true });

    document.getElementById('btnCloseTocModal').onclick = closeModal;
    document.getElementById('btnDoneTocModal').onclick = closeModal;

    document.getElementById('btnDownloadTocCsv').onclick = () => {
      const csv = window.TMF_REF_MODEL.serializeTocToCsv(study.tocArtifacts);
      downloadTextFile(`${study.code}_Mirrored_Veeva_TMF_Index.csv`, csv, 'text/csv');
    };

    document.getElementById('btnDownloadSampleVeevaCsv').onclick = () => {
      const csv = window.TMF_REF_MODEL.generateSampleVeevaVaultIndexCsv();
      downloadTextFile(`Veeva_Vault_Clinical_eTMF_Index_Export_${study.code}.csv`, csv, 'text/csv');
      showToast('⬇ Downloaded Veeva Vault eTMF Index CSV template!');
    };

    document.getElementById('btnApplySampleVeevaExport').onclick = async () => {
      const csv = window.TMF_REF_MODEL.generateSampleVeevaVaultIndexCsv();
      const parsed = window.TMF_REF_MODEL.parseCustomTocFile(csv, 'Veeva_Vault_eTMF_Export.csv');
      study.tocArtifacts = parsed;
      study.tocName = `Mirrored Veeva Vault Export (${vCfg.vaultDns} · ${parsed.length} classifications)`;
      vCfg.operatingMode = 'veeva_mirrored';
      vCfg.autoPushOnPart11Sign = true;
      appendAuditEvent(study, {
        action: 'VEEVA_INDEX_MIRRORED',
        targetName: study.tocName,
        summary: `Mirrored ${parsed.length} Veeva Vault Type > Subtype > Classification rows & switched study into Veeva-Mirrored MCP Filing Mode.`,
      });
      await persistActiveStudy();
      openTocCustomizerModal(study);
      renderAll();
      showToast(`🔌 Mirrored ${parsed.length} Veeva Vault classifications into ${study.code}!`);
    };

    document.getElementById('btnPullVeevaIndexLive').onclick = async () => {
      const btn = document.getElementById('btnPullVeevaIndexLive');
      btn.disabled = true;
      btn.textContent = 'Pulling via MCP...';
      try {
        const res = await window.TMF_API.pullMirroredIndexFromVeeva(study.code, study.tocArtifacts, vCfg, '');
        study.tocArtifacts = window.TMF_REF_MODEL.normalizeTocArtifacts(res.artifacts);
        study.tocName = res.tocName;
        vCfg.operatingMode = 'veeva_mirrored';
        vCfg.autoPushOnPart11Sign = true;
        appendAuditEvent(study, {
          action: 'VEEVA_INDEX_MIRRORED',
          targetName: res.tocName,
          summary: `Pulled & mirrored ${study.tocArtifacts.length} Veeva Vault classifications directly from ${res.vaultDns} via MCP.`,
        });
        await persistActiveStudy();
        openTocCustomizerModal(study);
        renderAll();
        showToast(`🔌 Pulled & mirrored ${study.tocArtifacts.length} classifications from ${res.vaultDns}!`);
      } catch (err) {
        btn.disabled = false;
        btn.textContent = '🔌 Pull Index from Veeva via MCP';
        showToast(err.message || 'Could not pull index from Veeva.', 'error');
      }
    };

    document.getElementById('btnResetDiaToc').onclick = async () => {
      study.tocArtifacts = window.TMF_REF_MODEL.cloneDefaultToc();
      study.tocName = 'CDISC / DIA TMF Reference Model v3.3.1 (Standard 11-Zone)';
      appendAuditEvent(study, {
        action: 'TOC_CUSTOMIZED',
        targetName: study.tocName,
        summary: 'Reset study TMF Index to standard 11-zone CDISC / DIA Reference Model v3.3.1.',
      });
      await persistActiveStudy();
      openTocCustomizerModal(study);
      renderAll();
      showToast('Reset TMF TOC to standard DIA Reference Model.');
    };

    document.getElementById('tocUploadFileInput').onchange = async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = window.TMF_REF_MODEL.parseCustomTocFile(text, file.name);
        const isVeeva = Boolean(parsed._detectedVeevaExport);
        const modeVal = document.getElementById('tocImportMode').value;
        if (modeVal === 'replace') {
          study.tocArtifacts = parsed;
          study.tocName = isVeeva
            ? `Mirrored Veeva Vault Index (${file.name} · ${parsed.length} classifications)`
            : `Custom Uploaded TOC (${file.name} · ${parsed.length} artifacts)`;
        } else {
          const byNum = new Map(study.tocArtifacts.map((a) => [a.artifactNumber, a]));
          parsed.forEach((p) => byNum.set(p.artifactNumber, p));
          study.tocArtifacts = Array.from(byNum.values()).sort((a, b) => a.artifactNumber.localeCompare(b.artifactNumber));
          study.tocName = isVeeva
            ? `Mirrored Veeva Vault Overlay (${file.name})`
            : `DIA v3.3.1 + Custom Overlay (${file.name})`;
        }
        if (isVeeva) {
          vCfg.operatingMode = 'veeva_mirrored';
          vCfg.autoPushOnPart11Sign = true;
        }
        appendAuditEvent(study, {
          action: isVeeva ? 'VEEVA_INDEX_MIRRORED' : 'TOC_CUSTOMIZED',
          targetName: file.name,
          summary: `Imported & mirrored ${parsed.length} ${isVeeva ? 'Veeva Vault Type > Subtype > Classification' : 'TOC'} definitions (${modeVal}) from "${file.name}".`,
        });
        await persistActiveStudy();
        openTocCustomizerModal(study);
        renderAll();
        showToast(`✅ Mirrored ${parsed.length} ${isVeeva ? 'Veeva Vault classifications' : 'TMF artifacts'} from ${file.name}!`);
      } catch (err) {
        showToast(err.message || 'Could not parse uploaded Index file.', 'error');
      }
    };

    document.getElementById('btnAddCustomArtifact').onclick = async () => {
      const num = document.getElementById('newArtNum').value.trim();
      const zoneId = document.getElementById('newArtZone').value;
      const level = document.getElementById('newArtLevel').value;
      const name = document.getElementById('newArtName').value.trim();
      const shortCode = (document.getElementById('newArtShort').value.trim() || 'CUSTOM').toUpperCase();
      const kwRaw = document.getElementById('newArtKeywords').value.trim();
      if (!num || !name) { showToast('Enter Artifact # and Artifact Name.', 'error'); return; }
      const zMeta = window.TMF_REF_MODEL.DIA_ZONES.find((z) => z.zoneId === zoneId);
      const secId = num.split('.').slice(0, 2).join('.') || `${zoneId}.99`;
      study.tocArtifacts.push({
        artifactNumber: num,
        zoneId,
        zoneName: zMeta ? zMeta.zoneName : 'Custom Zone',
        sectionId: secId,
        sectionName: 'Custom Sponsor Section',
        artifactName: name,
        shortCode,
        level,
        core: true,
        expires: false,
        keywords: kwRaw ? kwRaw.split(',').map((k) => k.trim().toLowerCase()).filter(Boolean) : [name.toLowerCase()],
      });
      study.tocArtifacts.sort((a, b) => a.artifactNumber.localeCompare(b.artifactNumber));
      study.tocName = 'DIA v3.3.1 + Custom Study Artifacts';
      appendAuditEvent(study, {
        action: 'TOC_CUSTOMIZED',
        targetName: `${num} ${name}`,
        artifactNumber: num,
        summary: `Added custom TMF artifact ${num} (${name}, ${level}-level) to study TOC.`,
      });
      await persistActiveStudy();
      openTocCustomizerModal(study);
      renderAll();
      showToast(`Added custom artifact ${num} — ${name}.`);
    };

    document.querySelectorAll('[data-toc-core]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const art = study.tocArtifacts.find((a) => a.artifactNumber === cb.dataset.tocCore);
        if (art) {
          art.core = cb.checked;
          await persistActiveStudy();
          renderAll();
        }
      });
    });
  }

  // ==========================================================================
  // VIEW 6: CLAUDE OPUS 5.5 SEMANTIC TMF SEARCH & INTELLIGENCE COPILOT
  // ==========================================================================

  function renderCopilotView(root, study) {
    if (state.copilotMessages.length === 0) {
      state.copilotMessages.push({
        role: 'assistant',
        markdown:
          `### Welcome to Podium TMF Intelligence — Powered by Claude Opus 5.5\n` +
          `I have real-time visibility across **${(study.filedDocuments || []).length} filed eTMF records**, **${(study.stagingQueue || []).length} staged documents**, **${(study.holdingPen || []).length} Holding Pen exceptions**, and the live **DOA ↔ Form FDA 1572 ↔ CV ↔ Medical License** reconciliation matrix for **${study.code} (${study.shortTitle || study.title})**.\n\n` +
          `Click a suggested prompt below or ask any question in plain English!`,
        citations: [],
      });
    }

    const prompts = [
      'Check all CVs, Medical Licenses, and Form FDA 1572 Section 6 entries against the DOA across all sites.',
      'Which filed or held documents are expired or expiring within the next 90 days?',
      'Summarize every document currently in the Remediation Holding Pen and what needs to be fixed.',
      'Find all filed eTMF documents for Site 104 and Dr. Elena Vance.',
    ];

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">✨ Claude Opus 5.5 — Semantic TMF Search &amp; Cross-Document Auditor</h2>
            <p class="card-sub">Ask natural-language questions to locate documents, verify DOA ↔ 1572 ↔ CV ↔ Medical License alignment, or prepare FDA/EMA inspection briefings.</p>
          </div>
          <button type="button" id="btnClearCopilot" class="btn btn-outline btn-sm">↺ Clear Conversation</button>
        </div>
        <div class="card-body">
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">
            ${prompts.map((p) => `<button type="button" class="btn btn-indigo-soft btn-sm" data-copilot-prompt="${esc(p)}">✨ ${esc(p)}</button>`).join('')}
          </div>

          <div id="copilotMsgList" class="copilot-messages">
            ${state.copilotMessages.map((m) => `
              <div class="msg-bubble ${m.role === 'user' ? 'msg-user' : 'msg-ai'}">
                <div>${m.role === 'user' ? esc(m.text) : formatSimpleMarkdown(m.markdown)}</div>
                ${Array.isArray(m.citations) && m.citations.length > 0 ? `
                  <div style="margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    <strong style="font-size:11px;color:#475569">Referenced Records:</strong>
                    ${m.citations.map((c) => `
                      <button type="button" class="btn btn-outline btn-sm" data-cite-bucket="${esc(c.bucket)}" data-cite-id="${esc(c.id)}">
                        ${c.bucket === 'holding' ? '🛑' : '🗂️'} ${esc(c.artifact)} · ${esc(c.label)}
                      </button>
                    `).join('')}
                  </div>
                ` : ''}
              </div>
            `).join('')}
          </div>

          <form id="copilotForm" style="display:flex;gap:10px;margin-top:14px">
            <input type="text" id="copilotInput" placeholder="Ask Claude Opus 5.5 to search the TMF or cross-check DOA, 1572, CVs & Medical Licenses..." style="flex:1;padding:10px 13px;border:1px solid #cbd5e1;border-radius:10px;font-size:13.5px" ${state.copilotBusy ? 'disabled' : ''} />
            <button type="submit" class="btn btn-primary" ${state.copilotBusy ? 'disabled' : ''}>${state.copilotBusy ? 'Thinking...' : 'Ask Opus 5.5 →'}</button>
          </form>
        </div>
      </div>
    `;

    const askQuestion = async (question) => {
      if (!question || state.copilotBusy) return;
      state.copilotMessages.push({ role: 'user', text: question });
      state.copilotBusy = true;
      renderCopilotView(root, study);

      const matrix = window.TMF_API.computeSiteReconciliationMatrix(study);
      const det = window.TMF_API.runDeterministicCopilotAnswer(study, question);

      const aiRes = await window.TMF_API.callClaudeOpusTmf('search_and_copilot', {
        question,
        studyCode: study.code,
        studyTitle: study.title,
        filedDocuments: (study.filedDocuments || []).map((d) => ({
          id: d.id,
          artifactNumber: d.artifactNumber,
          canonicalFileName: d.canonicalFileName,
          description: d.description,
          siteNumber: d.siteNumber,
          country: d.country,
          personName: d.personName,
          personRole: d.personRole,
          documentDate: d.documentDate,
          expirationDate: d.expirationDate,
        })),
        holdingPen: (study.holdingPen || []).map((h) => ({
          id: h.id,
          originalFileName: h.originalFileName,
          artifactNumber: h.proposed && h.proposed.artifactNumber,
          failedChecks: h.failedChecks,
          assignedOwner: h.assignedOwner,
        })),
        stagingQueue: (study.stagingQueue || []).map((s) => ({
          id: s.id,
          originalFileName: s.originalFileName,
          artifactNumber: s.proposed && s.proposed.artifactNumber,
          personName: s.proposed && s.proposed.personName,
        })),
        reconciliationSummary: matrix.map((r) => ({
          siteNumber: r.site.siteNumber,
          institution: r.site.institution,
          staff: r.rows.map((st) => ({ name: st.name, role: st.role, findings: st.findings })),
        })),
      });

      state.copilotMessages.push({
        role: 'assistant',
        markdown: (aiRes && aiRes.markdown) ? aiRes.markdown : det.markdown,
        citations: det.citations,
      });
      state.copilotBusy = false;
      renderCopilotView(root, study);
      const box = document.getElementById('copilotMsgList');
      if (box) box.scrollTop = box.scrollHeight;
    };

    root.querySelectorAll('[data-copilot-prompt]').forEach((btn) => {
      btn.addEventListener('click', () => askQuestion(btn.dataset.copilotPrompt));
    });

    document.getElementById('copilotForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = document.getElementById('copilotInput').value.trim();
      if (q) askQuestion(q);
    });

    document.getElementById('btnClearCopilot')?.addEventListener('click', () => {
      state.copilotMessages = [];
      renderCopilotView(root, study);
    });

    root.querySelectorAll('[data-cite-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const bucket = btn.dataset.citeBucket;
        const id = btn.dataset.citeId;
        if (bucket === 'filed') {
          const doc = (study.filedDocuments || []).find((d) => d.id === id);
          if (doc) openFiledRecordModal(study, doc);
        } else if (bucket === 'holding') {
          state.selectedHoldingId = id;
          state.currentView = 'holding';
          renderAll();
        }
      });
    });
  }

  // ==========================================================================
  // VIEW 7: 21 CFR PART 11 IMMUTABLE AUDIT TRAIL
  // ==========================================================================

  function renderAuditTrailView(root, study) {
    const logs = study.auditTrail || [];
    const q = state.auditSearch.trim().toLowerCase();
    const filtered = logs.filter((a) => {
      if (state.auditActionFilter !== 'ALL' && a.action !== state.auditActionFilter) return false;
      if (q) {
        const hay = `${a.actorName} ${a.actorEmail} ${a.action} ${a.targetName} ${a.artifactNumber} ${a.summary} ${a.sha256}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">🔏 21 CFR Part 11 / EU Annex 11 Electronic Audit Trail (${filtered.length} of ${logs.length} events)</h2>
            <p class="card-sub">Append-only, UTC-timestamped record of every document intake, ALCOA+ gate result, Holding Pen remediation, field-level metadata edit, and §11.200 electronic signature.</p>
          </div>
          <button type="button" id="btnExportAuditCsv" class="btn btn-primary btn-sm">⬇ Export Part 11 Audit Trail (.csv)</button>
        </div>
        <div class="card-body">
          <div class="grid-2" style="margin-bottom:14px">
            <input type="text" id="auditSearchInput" value="${esc(state.auditSearch)}" placeholder="Search by document, user, artifact #, SHA-256 hash..." style="padding:8px 11px;border:1px solid #cbd5e1;border-radius:8px" />
            <select id="auditActionSelect" style="padding:8px 11px;border:1px solid #cbd5e1;border-radius:8px">
              <option value="ALL" ${state.auditActionFilter === 'ALL' ? 'selected' : ''}>All Event Categories</option>
              <option value="PART11_FILED_TO_TMF" ${state.auditActionFilter === 'PART11_FILED_TO_TMF' ? 'selected' : ''}>PART11_FILED_TO_TMF</option>
              <option value="METADATA_AMENDED_AND_FILED" ${state.auditActionFilter === 'METADATA_AMENDED_AND_FILED' ? 'selected' : ''}>METADATA_AMENDED_AND_FILED</option>
              <option value="ROUTED_TO_HOLDING_PEN" ${state.auditActionFilter === 'ROUTED_TO_HOLDING_PEN' ? 'selected' : ''}>ROUTED_TO_HOLDING_PEN</option>
              <option value="HOLDING_PEN_REMEDIATED" ${state.auditActionFilter === 'HOLDING_PEN_REMEDIATED' ? 'selected' : ''}>HOLDING_PEN_REMEDIATED</option>
              <option value="QA_OVERRIDE_SIGNED" ${state.auditActionFilter === 'QA_OVERRIDE_SIGNED' ? 'selected' : ''}>QA_OVERRIDE_SIGNED</option>
              <option value="TOC_CUSTOMIZED" ${state.auditActionFilter === 'TOC_CUSTOMIZED' ? 'selected' : ''}>TOC_CUSTOMIZED</option>
              <option value="CROSS_DOC_AUDIT_RUN" ${state.auditActionFilter === 'CROSS_DOC_AUDIT_RUN' ? 'selected' : ''}>CROSS_DOC_AUDIT_RUN</option>
              <option value="DOCUMENT_SUPERSEDED" ${state.auditActionFilter === 'DOCUMENT_SUPERSEDED' ? 'selected' : ''}>DOCUMENT_SUPERSEDED</option>
              <option value="INSPECTOR_RECORD_VIEWED" ${state.auditActionFilter === 'INSPECTOR_RECORD_VIEWED' ? 'selected' : ''}>INSPECTOR_RECORD_VIEWED</option>
              <option value="REGULATORY_25YR_ARCHIVE_EXPORTED" ${state.auditActionFilter === 'REGULATORY_25YR_ARCHIVE_EXPORTED' ? 'selected' : ''}>REGULATORY_25YR_ARCHIVE_EXPORTED</option>
              <option value="FDA_CSA_VALIDATION_EXECUTED" ${state.auditActionFilter === 'FDA_CSA_VALIDATION_EXECUTED' ? 'selected' : ''}>FDA_CSA_VALIDATION_EXECUTED</option>
              <option value="SITE_EDL_GENERATED" ${state.auditActionFilter === 'SITE_EDL_GENERATED' ? 'selected' : ''}>SITE_EDL_GENERATED</option>
              <option value="HOT_FOLDER_AUTO_INGESTED" ${state.auditActionFilter === 'HOT_FOLDER_AUTO_INGESTED' ? 'selected' : ''}>HOT_FOLDER_AUTO_INGESTED</option>
              <option value="HOT_FOLDER_WATCH_STARTED" ${state.auditActionFilter === 'HOT_FOLDER_WATCH_STARTED' ? 'selected' : ''}>HOT_FOLDER_WATCH_STARTED</option>
              <option value="VEEVA_VAULT_FILED_VIA_MCP" ${state.auditActionFilter === 'VEEVA_VAULT_FILED_VIA_MCP' ? 'selected' : ''}>VEEVA_VAULT_FILED_VIA_MCP</option>
              <option value="VEEVA_INDEX_MIRRORED" ${state.auditActionFilter === 'VEEVA_INDEX_MIRRORED' ? 'selected' : ''}>VEEVA_INDEX_MIRRORED</option>
            </select>
          </div>

          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>UTC Timestamp</th>
                  <th>Actor &amp; Role</th>
                  <th>Event Action</th>
                  <th>Document &amp; Artifact #</th>
                  <th>Details, Part 11 Meaning &amp; Before→After Diffs</th>
                </tr>
              </thead>
              <tbody>
                ${filtered.map((a) => `
                  <tr>
                    <td style="white-space:nowrap;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px">${esc(String(a.timestampUtc || '').replace('T', ' ').slice(0, 19))}Z</td>
                    <td>
                      <strong>${esc(a.actorName)}</strong>
                      <div style="font-size:11px;color:#64748b">${esc(a.actorEmail)}</div>
                      <div style="font-size:11px;color:#64748b">${esc(a.actorRole)}</div>
                    </td>
                    <td>
                      <span class="badge ${a.action.includes('HOLDING') ? 'badge-rose' : a.action.includes('AMENDED') || a.action.includes('OVERRIDE') ? 'badge-amber' : 'badge-emerald'} badge-mono">${esc(a.action)}</span>
                    </td>
                    <td>
                      <strong style="word-break:break-word">${esc(a.targetName)}</strong>
                      ${a.artifactNumber ? `<div><span class="badge badge-indigo badge-mono">${esc(a.artifactNumber)}</span></div>` : ''}
                      ${a.sha256 ? `<div style="font-size:10.5px;color:#64748b;font-family:monospace;margin-top:2px">SHA-256: ${esc(a.sha256.slice(0, 16))}…</div>` : ''}
                    </td>
                    <td>
                      <div>${esc(a.summary)}</div>
                      ${a.signatureMeaning ? `<div style="font-size:11.5px;color:#047857;font-weight:600;margin-top:3px">🔏 Meaning: ${esc(a.signatureMeaning)}</div>` : ''}
                      ${Array.isArray(a.changes) && a.changes.length > 0 ? `
                        <div style="margin-top:5px">
                          ${a.changes.map((c) => `<div class="diff-pill"><strong>${esc(c.field)}:</strong> "${esc(c.before)}" → <strong>"${esc(c.after)}"</strong></div>`).join(' ')}
                        </div>
                      ` : ''}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    document.getElementById('auditSearchInput')?.addEventListener('input', (e) => {
      state.auditSearch = e.target.value;
      renderAll();
      const inp = document.getElementById('auditSearchInput');
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    });
    document.getElementById('auditActionSelect')?.addEventListener('change', (e) => {
      state.auditActionFilter = e.target.value;
      renderAll();
    });
    document.getElementById('btnExportAuditCsv')?.addEventListener('click', () => exportAuditTrailCsv(study));
  }

  // ==========================================================================
  // CSV EXPORTERS, NEW STUDY MODAL & SUPPORT MODAL
  // ==========================================================================

  function downloadTextFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    downloadBinaryBlob(filename, blob);
  }

  function downloadBinaryBlob(filename, bytesOrBlob, mime) {
    const blob = bytesOrBlob instanceof Blob
      ? bytesOrBlob
      : new Blob([bytesOrBlob], { type: mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 350);
  }

  async function exportFull25YearZipArchive(study) {
    if (!study || !window.TMF_VAULT_ENGINE) return;
    const includeUnb = canViewUnblindedRecords();
    showToast(`📦 Compiling 25-Year DIA 11-Zone Regulatory Archive (.zip) for ${study.code}...`);
    const arch = await window.TMF_VAULT_ENGINE.buildRegulatoryEtmfZipBlob(study, includeUnb);
    downloadBinaryBlob(arch.archiveFileName, arch.blob, 'application/zip');
    appendAuditEvent(study, {
      action: 'REGULATORY_25YR_ARCHIVE_EXPORTED',
      targetName: arch.archiveFileName,
      summary: `Exported 25-Year Regulatory eTMF Archive (.zip) containing ${arch.recordCount} filed PDFs, ${arch.recordCount} 21 CFR Part 11 Certificates, CDISC eTMF-EMS JSON & Audit Trail (${includeUnb ? 'Unblinded Included' : 'Blinded-Safe Filtered'}).`,
    });
    await persistActiveStudy();
    renderSidebarAndHeader();
    showToast(`📦 Downloaded ${arch.archiveFileName} (${arch.fileCount} archival files)!`);
  }

  function exportFiledCabinetCsv(study) {
    const escCsv = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['CanonicalFileName', 'OriginalFileName', 'ZoneId', 'ZoneName', 'ArtifactNumber', 'ArtifactName', 'Level', 'Country', 'SiteNumber', 'PI', 'PersonName', 'Version', 'DocumentDate', 'ExpirationDate', 'FiledAtUTC', 'FiledBy', 'SHA256'].join(',')];
    (study.filedDocuments || []).forEach((d) => {
      rows.push([
        d.canonicalFileName, d.originalFileName, d.zoneId, d.zoneName, d.artifactNumber, d.artifactName,
        d.level, d.country, d.siteNumber, d.piName, d.personName, d.version, d.documentDate, d.expirationDate,
        d.filedAtUtc, d.filedBy, d.sha256,
      ].map(escCsv).join(','));
    });
    downloadTextFile(`${study.code}_Official_eTMF_Index.csv`, rows.join('\n'), 'text/csv');
  }

  function exportAuditTrailCsv(study) {
    const escCsv = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const rows = [['TimestampUTC', 'ActorName', 'ActorEmail', 'ActorRole', 'Action', 'TargetDocument', 'ArtifactNumber', 'Summary', 'SignatureMeaning', 'FieldChanges', 'SHA256'].join(',')];
    (study.auditTrail || []).forEach((a) => {
      const diffs = (a.changes || []).map((c) => `${c.field}: ${c.before} -> ${c.after}`).join(' | ');
      rows.push([
        a.timestampUtc, a.actorName, a.actorEmail, a.actorRole, a.action, a.targetName,
        a.artifactNumber, a.summary, a.signatureMeaning, diffs, a.sha256,
      ].map(escCsv).join(','));
    });
    downloadTextFile(`${study.code}_21CFR_Part11_Audit_Trail.csv`, rows.join('\n'), 'text/csv');
  }

  function openNewStudyModal() {
    openModal(`
      <div class="modal-header">
        <h3>+ Initialize New Study eTMF</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseNewStudy">✕</button>
      </div>
      <div class="modal-body">
        <div class="grid-2">
          <label class="field"><span>Protocol Code *</span><input type="text" id="nsCode" placeholder="e.g., CNS-402" /></label>
          <label class="field"><span>Short Study Name *</span><input type="text" id="nsShort" placeholder="e.g., NEURO-SHIELD" /></label>
        </div>
        <label class="field"><span>Full Protocol Title *</span><input type="text" id="nsTitle" placeholder="Phase II Randomized Study of..." /></label>
        <div class="grid-2">
          <label class="field"><span>Sponsor Legal Entity *</span><input type="text" id="nsSponsor" placeholder="e.g., Helix NeuroSciences, Inc." /></label>
          <label class="field">
            <span>Phase</span>
            <select id="nsPhase">
              <option>Phase I</option>
              <option>Phase II</option>
              <option selected>Phase III</option>
              <option>Phase IV</option>
            </select>
          </label>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelNewStudy">Cancel</button>
        <button type="button" class="btn btn-primary" id="btnCreateNewStudy">Create Study eTMF (Preload DIA TOC)</button>
      </div>
    `);
    document.getElementById('btnCloseNewStudy').onclick = closeModal;
    document.getElementById('btnCancelNewStudy').onclick = closeModal;
    document.getElementById('btnCreateNewStudy').onclick = async () => {
      const code = document.getElementById('nsCode').value.trim().toUpperCase();
      const shortTitle = document.getElementById('nsShort').value.trim();
      const title = document.getElementById('nsTitle').value.trim() || shortTitle;
      const sponsor = document.getElementById('nsSponsor').value.trim() || 'Sponsor';
      const phase = document.getElementById('nsPhase').value;
      if (!code || !shortTitle) { showToast('Enter Protocol Code and Short Study Name.', 'error'); return; }

      const ref = window.TMF_REF_MODEL;
      const newSt = {
        id: 'study-' + code.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        code,
        shortTitle,
        title,
        sponsor,
        phase,
        countries: ['USA'],
        sites: [{ siteNumber: '101', institution: 'Lead Academic Medical Center', country: 'USA', piName: 'Dr. Jordan Patel, MD' }],
        tocName: 'CDISC / DIA TMF Reference Model v3.3.1 (Standard 11-Zone)',
        tocArtifacts: ref.cloneDefaultToc(),
        alcoaChecks: JSON.parse(JSON.stringify(ref.DEFAULT_ALCOA_CHECKS)),
        customRules: ref.createDefaultStudyCustomRules(code, shortTitle, sponsor),
        filedDocuments: [],
        stagingQueue: [],
        holdingPen: [],
        inspectorPasses: [],
        auditTrail: [],
      };
      appendAuditEvent(newSt, {
        action: 'STUDY_ETMF_CREATED',
        targetName: `${code} (${shortTitle})`,
        summary: `Initialized study eTMF with standard 11-zone DIA Reference Model and ALCOA+ quality gate.`,
      });
      state.studies.push(newSt);
      state.activeStudyId = newSt.id;
      await persistActiveStudy();
      closeModal();
      renderAll();
      showToast(`Initialized ${code} eTMF!`);
    };
  }

  function openSupportModal() {
    const u = state.user || {};
    openModal(`
      <div class="modal-header">
        <h3>💬 Ask Cadence Clinical Support</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseSup">✕</button>
      </div>
      <div class="modal-body">
        <label class="field"><span>Subject *</span><input type="text" id="supSubject" placeholder="Question regarding Podium TMF..." /></label>
        <label class="field"><span>Message *</span><textarea id="supBody" rows="4" placeholder="How can our TMF & regulatory team help?"></textarea></label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-outline" id="btnCancelSup">Cancel</button>
        <button type="button" class="btn btn-primary" id="btnSendSup">Send to Cadence Admin Inbox</button>
      </div>
    `);
    document.getElementById('btnCloseSup').onclick = closeModal;
    document.getElementById('btnCancelSup').onclick = closeModal;
    document.getElementById('btnSendSup').onclick = async () => {
      const subject = document.getElementById('supSubject').value.trim();
      const body = document.getElementById('supBody').value.trim();
      if (!subject || !body) { showToast('Enter subject and message.', 'error'); return; }
      try {
        await window.TMF_API.sendSupportMessage({
          senderEmail: u.email || 'user@cadenceclinical.com',
          senderName: `${u.firstName || ''} ${u.lastName || ''}`.trim() || 'Podium TMF User',
          organization: u.organization || '',
          subject,
          body,
        });
        closeModal();
        showToast('Message delivered to Cadence Clinical Support!');
      } catch (err) {
        showToast(err.message || 'Could not send message.', 'error');
      }
    };
  }

  // ==========================================================================
  // AUTH GATE & BOOTSTRAP
  // ==========================================================================

  function showAuthGate(needsSetup) {
    state.needsSetup = needsSetup;
    const gate = document.getElementById('authGate');
    gate.classList.remove('hidden');
    document.getElementById('setupFields').classList.toggle('hidden', !needsSetup);
    document.getElementById('authTitle').textContent = needsSetup
      ? 'Initialize Podium TMF Admin Account'
      : 'Sign in to Podium TMF';
    document.getElementById('authSubmitBtn').textContent = needsSetup
      ? 'Create Admin & Open Podium TMF'
      : 'Sign In';
  }

  async function bootWorkspaceAfterAuth() {
    document.getElementById('authGate').classList.add('hidden');
    state.studies = await window.TMF_API.loadStudies();
    state.activeStudyId = state.studies[0] ? state.studies[0].id : null;

    if (window.TMF_FOLDER_WATCHER) {
      window.TMF_FOLDER_WATCHER.initCallbacks({
        onAutoIngestFile: async (evt) => {
          let text = evt.extractedText || '';
          let pageImages = undefined;
          if (!text && evt.fileObj) {
            text = await extractReadableTextFromFile(evt.fileObj);
            pageImages = evt.fileObj._extractedPageImages;
          } else if (evt.bytesUint8 && String(evt.fileName || '').toLowerCase().endsWith('.pdf') && window.TMF_DOC_INSPECTOR) {
            const pdfRes = await window.TMF_DOC_INSPECTOR.extractPdfTextAndScanImages(evt.bytesUint8);
            if (pdfRes.text && pdfRes.text.trim().length > 40) text = pdfRes.text;
            if (pdfRes.pageImages && pdfRes.pageImages.length > 0) pageImages = pdfRes.pageImages;
          }
          if (!text && evt.bytesUint8) {
            text = new TextDecoder('latin1').decode(evt.bytesUint8.slice(0, 60000));
          }
          await ingestDocumentPayload(evt.fileName, text, evt.fileSizeKb, evt.sourceLabel, {
            targetStudy: evt.study,
            relativePath: evt.relativePath,
            bytesUint8: evt.bytesUint8,
            mimeType: evt.mimeType,
            precomputedSha256: evt.precomputedSha256,
            pageImages,
            silentBackground: true,
          });
        },
        onRemoteWebhookSync: (freshStudies) => {
          const cur = getActiveStudy();
          const fresh = (freshStudies || []).find((s) => cur && s.id === cur.id);
          if (!fresh || !cur) return;
          const prevTotal = (cur.stagingQueue || []).length + (cur.holdingPen || []).length;
          const nextTotal = (fresh.stagingQueue || []).length + (fresh.holdingPen || []).length;
          if (nextTotal > prevTotal) {
            const diff = nextTotal - prevTotal;
            const idx = state.studies.findIndex((s) => s.id === cur.id);
            if (idx !== -1) state.studies[idx] = fresh;
            renderAll();
            showToast(`☁️ Cloud Webhook Auto-Ingested ${diff} new document(s) from SharePoint / Cloud Drive!`);
          }
        },
        onStateChanged: () => {
          renderSidebarAndHeader();
          refreshHotFolderLiveTelemetry();
        },
      });

      // Resume cloud auto-poll on any study that left it enabled
      state.studies.forEach((st) => {
        if (st.hotFolderConfig && st.hotFolderConfig.autoPollCloud) {
          window.TMF_FOLDER_WATCHER.startCloudAutoPoll(st);
        }
      });
    }

    renderAll();

    // Support cross-suite URL auto-filing (?autofiling=plans_smp | select_cda_site104 | activate_siv_site104)
    try {
      const params = new URLSearchParams(window.location.search);
      const afKey = params.get('autofiling');
      if (afKey && window.TMF_VAULT_ENGINE) {
        const pkg = (window.TMF_VAULT_ENGINE.SUITE_AUTOFILING_PACKAGES || []).find((p) => p.key === afKey);
        if (pkg) {
          window.history.replaceState({}, '', window.location.pathname);
          await ingestDocumentPayload(pkg.fileName, pkg.content, 240, `Auto-Filed from ${pkg.sourceModule}`, {
            blindingAccess: pkg.blindingAccess,
          });
        }
      }
    } catch (_e) { /* ignore */ }
  }

  async function init() {
    // Bind global chrome events
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.currentView = btn.dataset.view;
        renderAll();
      });
    });

    document.getElementById('studySelect').addEventListener('change', (e) => {
      state.activeStudyId = e.target.value;
      state.selectedHoldingId = null;
      state.selectedStagingId = null;
      state.stagingDraft = null;
      state.reconcileAiReport = '';
      renderAll();
    });

    document.getElementById('btnNewStudy').addEventListener('click', () => {
      if (assertWritable()) openNewStudyModal();
    });
    document.getElementById('btnTopCustomizeToc').addEventListener('click', () => {
      if (!assertWritable()) return;
      const st = getActiveStudy();
      if (st) openTocCustomizerModal(st);
    });
    document.getElementById('btnToggleBlinding')?.addEventListener('click', () => {
      if (state.activeInspectorPass) {
        showToast('👁️ Blinding clearance is locked by the active Regulatory Inspector Pass. Exit Inspector View first.', 'warning');
        return;
      }
      state.blindingClearance = state.blindingClearance === 'unblinded' ? 'blinded' : 'unblinded';
      renderAll();
      showToast(state.blindingClearance === 'unblinded'
        ? '🔓 Clearance: Unblinded (Zone 06/11 Randomization & IP records accessible)'
        : '🔒 Clearance: Blinded Team (Zone 06/11 Randomization & IP records firewalled & redacted)');
    });
    document.getElementById('btnExitInspectorMode')?.addEventListener('click', () => {
      state.activeInspectorPass = null;
      renderAll();
      showToast('Exited Read-Only Regulatory Inspector Room.');
    });
    document.getElementById('btnTopExportZip')?.addEventListener('click', () => {
      const st = getActiveStudy();
      if (st) exportFull25YearZipArchive(st);
    });
    document.getElementById('btnTopQuickCopilot').addEventListener('click', () => {
      state.currentView = 'copilot';
      renderAll();
    });
    document.getElementById('topbarWatchBadge')?.addEventListener('click', () => {
      state.currentView = 'intake';
      renderAll();
    });
    document.getElementById('globalFolderSnapshotInput')?.addEventListener('change', async (e) => {
      const st = getActiveStudy();
      if (st && e.target.files && e.target.files.length > 0 && window.TMF_FOLDER_WATCHER) {
        showToast(`📁 Scanning folder for new documents (${e.target.files.length} item(s))...`);
        const res = await window.TMF_FOLDER_WATCHER.ingestWebkitDirectorySnapshot(st, e.target.files);
        await persistActiveStudy();
        renderAll();
        showToast(res.ingestedCount > 0
          ? `✅ Folder Scan Complete: Auto-ingested ${res.ingestedCount} new document(s) (${res.skippedCount} already-seen skipped).`
          : `✓ Folder Scan Complete: All ${res.totalScanned} files in folder were already ingested (0 new deltas).`);
        e.target.value = '';
      }
    });
    document.getElementById('btnTopUploadDoc').addEventListener('click', () => {
      if (!assertWritable()) return;
      document.getElementById('globalFileInput').click();
    });
    document.getElementById('globalFileInput').addEventListener('change', async (e) => {
      if (e.target.files && e.target.files.length > 0) {
        await handleFileListUpload(e.target.files);
        e.target.value = '';
      }
    });

    document.getElementById('btnAskSupport').addEventListener('click', openSupportModal);
    document.getElementById('btnResetDemo').addEventListener('click', async () => {
      if (!confirm('Reset Podium TMF demo studies to their clean initial state?')) return;
      state.studies = await window.TMF_API.resetDemoStudies();
      state.activeStudyId = state.studies[0] ? state.studies[0].id : null;
      state.stagingDraft = null;
      renderAll();
      showToast('Demo eTMF data reset.');
    });

    document.getElementById('btnLogout').addEventListener('click', async () => {
      await window.TMF_API.logout();
      state.user = null;
      showAuthGate(false);
    });

    document.getElementById('modalBackdrop').addEventListener('click', (e) => {
      if (e.target.id === 'modalBackdrop') closeModal();
    });

    document.getElementById('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = document.getElementById('authError');
      errEl.classList.add('hidden');
      const email = document.getElementById('authEmail').value.trim();
      const password = document.getElementById('authPassword').value;
      try {
        if (state.needsSetup) {
          state.user = await window.TMF_API.setupAdmin({
            firstName: document.getElementById('authFirstName').value.trim() || 'David',
            lastName: document.getElementById('authLastName').value.trim() || 'Nader',
            functionalTitle: document.getElementById('authTitleInput').value.trim() || 'Head of TMF Operations',
            organization: document.getElementById('authOrg').value.trim() || 'Cadence Clinical',
            email,
            password,
          });
        } else {
          state.user = await window.TMF_API.login(email, password);
        }
        await bootWorkspaceAfterAuth();
      } catch (err) {
        errEl.textContent = err.message || 'Authentication failed.';
        errEl.classList.remove('hidden');
      }
    });

    const sess = await window.TMF_API.initSession();
    state.mode = sess.mode;
    state.user = sess.user;
    if (!state.user) {
      showAuthGate(sess.needsSetup);
    } else {
      await bootWorkspaceAfterAuth();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
