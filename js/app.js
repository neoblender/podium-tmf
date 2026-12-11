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
      title: 'Official eTMF Cabinet & Customizable DIA Reference Model TOC',
      sub: 'Browse filed records across Zones 01–11, verify core completeness & expiring credentials, or upload/customize a study-specific TMF Index.',
    },
    veeva: {
      title: 'Veeva Vault eTMF Connector & Remote Model Context Protocol (/mcp) Server',
      sub: 'Auto-file 21 CFR Part 11 approved records into Veeva Vault Clinical (type__v / subtype__v / classification__v), query Vault via VQL, and manage scoped MCP agent keys.',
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
    cabinetSearch: '',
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

  function openModal(html) {
    const bd = document.getElementById('modalBackdrop');
    const dlg = document.getElementById('modalDialog');
    dlg.innerHTML = html;
    bd.classList.remove('hidden');
  }

  function closeModal() {
    document.getElementById('modalBackdrop').classList.add('hidden');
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

  async function ingestDocumentPayload(fileName, contentText, fileSizeKb, ingestedByLabel) {
    const study = getActiveStudy();
    if (!study) return;

    showToast(`Running ALCOA+ & Study QC on ${fileName}...`);
    const sha256 = await window.TMF_API.sha256Hex(`${fileName}::${contentText}`);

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
      fileName,
      extractedText: contentText.slice(0, 14000),
    });

    if (!analysis || !analysis.proposed) {
      analysis = window.TMF_API.runDeterministicClassifyAndQc(study, fileName, contentText, sha256);
    } else {
      analysis.sha256 = sha256;
    }

    const nowUtc = new Date().toISOString();
    const actorLabel = ingestedByLabel || `${state.user.firstName} ${state.user.lastName}`.trim();

    if (analysis.routedTo === 'holding_pen') {
      const holdItem = {
        id: 'hld-' + Date.now().toString(36),
        ingestedAtUtc: nowUtc,
        ingestedBy: actorLabel,
        originalFileName: fileName,
        fileSizeKb: fileSizeKb || Math.max(48, Math.round(contentText.length / 8)),
        sha256,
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
        actorName: 'Podium TMF ALCOA+ Engine (Claude Opus 5.5)',
        actorEmail: 'system-qc@cadenceclinical.com',
        actorRole: 'Automated ALCOA+ & Study Rule Gate',
        action: 'ROUTED_TO_HOLDING_PEN',
        targetName: fileName,
        artifactNumber: analysis.proposed.artifactNumber,
        summary: `Quarantined in Holding Pen (${holdItem.failedChecks.length} failed check(s): ${holdItem.failedChecks.map((f) => f.checkId).join(', ')}).`,
        sha256,
      });

      await persistActiveStudy();
      state.currentView = 'holding';
      renderAll();
      showToast(`🛑 QC Exception: ${fileName} routed to Remediation Holding Pen (${holdItem.failedChecks.length} issue${holdItem.failedChecks.length === 1 ? '' : 's'}).`, 'warning');
    } else {
      const stgItem = {
        id: 'stg-' + Date.now().toString(36),
        ingestedAtUtc: nowUtc,
        ingestedBy: actorLabel,
        originalFileName: fileName,
        fileSizeKb: fileSizeKb || Math.max(64, Math.round(contentText.length / 8)),
        sha256,
        aiConfidence: analysis.aiConfidence || 97,
        aiRationale: analysis.aiRationale || 'Classified via DIA/Custom TMF Reference Model & passed all active ALCOA+ checks.',
        extractedText: contentText,
        qcResults: analysis.qcResults || [],
        proposed: analysis.proposed,
      };
      study.stagingQueue.unshift(stgItem);
      state.selectedStagingId = stgItem.id;
      state.stagingDraft = JSON.parse(JSON.stringify(stgItem.proposed));

      appendAuditEvent(study, {
        actorName: 'Podium TMF ALCOA+ Engine (Claude Opus 5.5)',
        actorEmail: 'system-qc@cadenceclinical.com',
        actorRole: 'Automated ALCOA+ & Study Rule Gate',
        action: 'QUEUED_READY_TO_PROCESS',
        targetName: fileName,
        artifactNumber: stgItem.proposed.artifactNumber,
        summary: `Passed all ALCOA+ & Custom Study checks (${stgItem.aiConfidence}% confidence → ${stgItem.proposed.artifactNumber} ${stgItem.proposed.artifactName}).`,
        sha256,
      });

      await persistActiveStudy();
      state.currentView = 'staging';
      renderAll();
      showToast(`✅ ALCOA+ Passed! ${fileName} staged in Ready to Be Processed (${stgItem.proposed.artifactNumber}).`);
    }
  }

  async function handleFileListUpload(fileList) {
    const files = Array.from(fileList || []);
    for (const f of files) {
      const text = await extractReadableTextFromFile(f);
      await ingestDocumentPayload(f.name, text, Math.max(12, Math.round(f.size / 1024)));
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
      const veevaSyncedCount = (study.filedDocuments || []).filter((d) => d.veevaVaultSync && d.veevaVaultSync.synced).length;
      const veevaBadgeEl = document.getElementById('badgeVeevaCount');
      if (veevaBadgeEl) veevaBadgeEl.textContent = `${veevaSyncedCount}/${(study.filedDocuments || []).length}`;
      document.getElementById('badgeAuditCount').textContent = String((study.auditTrail || []).length);

      const matrix = window.TMF_API.computeSiteReconciliationMatrix(study);
      const totalGaps = matrix.reduce((acc, s) => acc + s.criticalCount + s.warningCount, 0);
      document.getElementById('badgeReconcileGaps').textContent = String(totalGaps);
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
    else if (state.currentView === 'reconcile') renderReconcileView(root, study);
    else if (state.currentView === 'cabinet') renderCabinetView(root, study);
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
        </div>
      </div>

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
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="badge badge-rose">🛑 QUARANTINED IN HOLDING PEN</span>
                <span class="badge badge-slate badge-mono">Detected Artifact ${esc(sel.proposed.artifactNumber)} · ${esc(sel.proposed.artifactName)}</span>
              </div>
              <h2 class="card-title" style="margin-top:6px">${esc(sel.originalFileName)}</h2>
              <p class="card-sub">Ingested ${esc(sel.ingestedAtUtc.replace('T', ' ').slice(0, 16))} UTC via ${esc(sel.ingestedBy)} · SHA-256: <code>${esc(sel.sha256.slice(0, 20))}…</code></p>
            </div>
          </div>
          <div class="card-body">
            <h3 style="margin:0 0 10px;font-size:13.5px">🚨 Flagged ALCOA+ &amp; Study Rule Deficiencies (${sel.failedChecks.length})</h3>
            ${sel.failedChecks.map((fc) => `
              <div class="finding-box">
                <h4>[${esc(fc.checkId)} · ${esc(fc.pillar)}] ${esc(fc.title)}</h4>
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
    const diffs = computeProposedDiffs(sel.proposed, draft);
    const toc = study.tocArtifacts || window.TMF_REF_MODEL.DEFAULT_DIA_ARTIFACTS;

    root.innerHTML = `
      <div class="split-layout">
        <!-- Left Staging Queue -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">✅ Ready Queue (${queue.length})</h2>
              <p class="card-sub">ALCOA+ QC passed — awaiting approval</p>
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
                  <div style="font-size:11.5px;color:#0f766e;font-weight:600;margin-top:3px">→ ${esc(item.proposed.zoneName)} · ${esc(item.proposed.level)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>

        <!-- Right Proposed Classification & Metadata Inspector -->
        <div class="card">
          <div class="card-header">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <span class="badge badge-emerald">✓ ${(sel.qcResults || []).length}/${(sel.qcResults || []).length} ALCOA+ &amp; Study Checks Passed</span>
                <span class="badge badge-indigo">AI Match Confidence: ${sel.aiConfidence || 98}%</span>
                <span class="badge badge-slate badge-mono">SHA-256: ${esc(sel.sha256.slice(0, 16))}…</span>
              </div>
              <h2 class="card-title" style="margin-top:6px">${esc(sel.originalFileName)}</h2>
              <p class="card-sub"><strong>AI Classification Rationale:</strong> ${esc(sel.aiRationale)}</p>
            </div>
          </div>

          <div class="card-body">
            ${diffs.length > 0 ? `
              <div style="background:#fffbeb;border:1.5px solid #f59e0b;border-radius:10px;padding:11px 14px;margin-bottom:14px">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                  <strong style="color:#92400e;font-size:12.8px">✎ User Metadata Amendments (${diffs.length} field${diffs.length === 1 ? '' : 's'} modified from AI proposal — will be logged in 21 CFR Part 11 Audit Trail)</strong>
                  <button type="button" id="btnRevertStagingEdits" class="btn btn-outline btn-sm">↺ Revert to AI Proposal</button>
                </div>
                <div style="display:flex;flex-direction:column;gap:4px">
                  ${diffs.map((d) => `<div class="diff-pill"><strong>${esc(d.field)}:</strong> <span style="color:#64748b;text-decoration:line-through">${esc(d.before)}</span> → <strong style="color:#b45309">${esc(d.after)}</strong></div>`).join('')}
                </div>
              </div>
            ` : `
              <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:10px 14px;margin-bottom:14px;font-size:12.5px;color:#166534">
                ✨ <strong>All AI-Proposed Assignments Active.</strong> Click <strong>Accept All &amp; File to eTMF</strong> below, or modify any classification, naming, or metadata field inline.
              </div>
            `}

            <!-- TMF Index / TOC Placement -->
            <div class="grid-2">
              <label class="field">
                <span>TMF Index / TOC Artifact # &amp; Classification *</span>
                <select id="stgArtifactSelect" class="${draft.artifactNumber !== sel.proposed.artifactNumber ? 'modified-field' : ''}">
                  ${toc.map((a) => `
                    <option value="${esc(a.artifactNumber)}" ${a.artifactNumber === draft.artifactNumber ? 'selected' : ''}>
                      ${esc(a.artifactNumber)} — ${esc(a.artifactName)} (Zone ${esc(a.zoneId)} · ${esc(a.level)})
                    </option>
                  `).join('')}
                </select>
              </label>
              <label class="field">
                <span>TMF Filing Level *</span>
                <select id="stgLevelSelect" class="${draft.level !== sel.proposed.level ? 'modified-field' : ''}">
                  <option value="Trial" ${draft.level === 'Trial' ? 'selected' : ''}>Trial Level (Central)</option>
                  <option value="Country" ${draft.level === 'Country' ? 'selected' : ''}>Country Level</option>
                  <option value="Site" ${draft.level === 'Site' ? 'selected' : ''}>Site Level</option>
                </select>
              </label>
            </div>

            <div style="background:#f8fafc;border:1px solid var(--border);border-radius:9px;padding:9px 12px;margin-bottom:12px;font-size:12px;color:#334155">
              <div><strong>Filing Path:</strong> Zone ${esc(draft.zoneId)} (<em>${esc(draft.zoneName)}</em>) → Section ${esc(draft.sectionId)} (<em>${esc(draft.sectionName)}</em>) → Artifact <strong>${esc(draft.artifactNumber)} ${esc(draft.artifactName)}</strong></div>
              <div style="margin-top:4px;color:#0f766e">
                <strong>🔌 Veeva Vault eTMF Mapping:</strong> <code>type__v="${esc(draft.zoneName)}"</code> → <code>subtype__v="${esc(draft.sectionName)}"</code> → <code>classification__v="${esc(draft.artifactName)}"</code> · <code>external_id__v="PTMF-${esc(study.code)}-${esc(sel.sha256.slice(0, 16))}"</code>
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
                <span>Document Language</span>
                <input type="text" id="stgLanguage" value="${esc(draft.language || 'English')}" class="${draft.language !== sel.proposed.language ? 'modified-field' : ''}" />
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
                ${diffs.length > 0
                  ? `🔏 Approve ${diffs.length} Amendment${diffs.length === 1 ? '' : 's'} &amp; File to eTMF (21 CFR Part 11)`
                  : '✓ Accept All Proposed Assignments &amp; File to eTMF (21 CFR Part 11)'}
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
        draft.shortCode = artObj.shortCode;
        draft.level = artObj.level;
        rebuildName = true;
      } else {
        draft.level = document.getElementById('stgLevelSelect').value;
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
      draft.language = document.getElementById('stgLanguage').value.trim();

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

    ['stgArtifactSelect', 'stgLevelSelect', 'stgSiteNumber', 'stgDocDate', 'stgExpDate'].forEach((id) => {
      document.getElementById(id)?.addEventListener('change', () => syncDraftFromInputs(id === 'stgArtifactSelect'));
    });
    ['stgCanonicalName', 'stgDescription', 'stgCountry', 'stgPiName', 'stgPersonName', 'stgPersonRole', 'stgVersion', 'stgLanguage'].forEach((id) => {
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
        connectionMode: 'sandbox',
        vaultDns: 'apexbio-clinical.veevavault.com',
        apiVersion: 'v25.1',
        authType: 'user_pass',
        username: 'svc.podium.tmf@cadenceclinical.com',
        targetLifecycleState: 'Approved',
        autoPushOnPart11Sign: true,
      };
    }
    return study.veevaConfig;
  }

  async function finalizeFilingToCabinet(study, stgItem, finalMeta, diffs, sig, reasonNote, skipSaveRender, pushToVeeva) {
    study.stagingQueue = study.stagingQueue.filter((s) => s.id !== stgItem.id);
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
      shortCode: finalMeta.shortCode,
      level: finalMeta.level,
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

    appendAuditEvent(study, {
      actorName: sig.printedName,
      actorEmail: sig.email,
      actorRole: sig.role,
      action: diffs.length > 0 ? 'METADATA_AMENDED_AND_FILED' : 'PART11_FILED_TO_TMF',
      targetName: filedRecord.canonicalFileName,
      artifactNumber: filedRecord.artifactNumber,
      summary: diffs.length > 0
        ? `Amended ${diffs.length} AI-proposed field(s)${reasonNote ? ` (Reason: "${reasonNote}")` : ''} and filed to Zone ${filedRecord.zoneId} · ${filedRecord.artifactNumber}.`
        : `Accepted all AI-proposed assignments and filed "${filedRecord.canonicalFileName}" to Zone ${filedRecord.zoneId} · ${filedRecord.artifactNumber}.`,
      sha256: filedRecord.sha256,
      signatureMeaning: sig.meaning,
      changes: diffs,
    });

    if (pushToVeeva) {
      try {
        const vCfg = ensureStudyVeevaConfig(study);
        const vRes = await window.TMF_API.pushDocumentsToVeeva(study.code, [filedRecord], vCfg, 'auto_part11');
        if (vRes && Array.isArray(vRes.receipts) && vRes.receipts[0]) {
          filedRecord.veevaVaultSync = vRes.receipts[0].receipt;
          appendAuditEvent(study, {
            actorName: sig.printedName,
            actorEmail: sig.email,
            actorRole: 'Veeva Vault Auto-Filing Connector',
            action: 'VEEVA_VAULT_FILED',
            targetName: filedRecord.canonicalFileName,
            artifactNumber: filedRecord.artifactNumber,
            summary: `Synchronized Part 11 approved record to Veeva Vault (${filedRecord.veevaVaultSync.vaultDns} · ${filedRecord.veevaVaultSync.vaultDocumentNumber} · state="${filedRecord.veevaVaultSync.lifecycleState}").`,
            sha256: filedRecord.sha256,
            signatureMeaning: 'Auto-Pushed Approved Record to Veeva Vault eTMF',
          });
        }
      } catch (vErr) {
        showToast(`Filed in Podium TMF, but Veeva push deferred: ${vErr.message}`, 'warning');
      }
    }

    if (!skipSaveRender) {
      state.stagingDraft = null;
      await persistActiveStudy();
      renderAll();
      showToast(
        filedRecord.veevaVaultSync
          ? `🔏 Filed "${filedRecord.canonicalFileName}" & synced to Veeva Vault (${filedRecord.veevaVaultSync.vaultDocumentNumber})!`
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

        ${allowVeevaPush && vCfg ? `
          <label style="display:flex;align-items:center;gap:9px;background:#f0fdfa;border:1px solid #99f6e4;border-radius:9px;padding:10px 12px;margin-bottom:12px;cursor:pointer;font-size:12.3px;color:#0f766e">
            <input type="checkbox" id="p11PushVeevaCb" ${vCfg.autoPushOnPart11Sign !== false ? 'checked' : ''} />
            <span><strong>🔌 Also file directly into Veeva Vault eTMF</strong> (<code>${esc(vCfg.vaultDns)}</code> · <code>/api/${esc(vCfg.apiVersion || 'v25.1')}/objects/documents</code> · Lifecycle: <strong>${esc(vCfg.targetLifecycleState || 'Approved')}</strong>)</span>
          </label>
        ` : ''}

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
    const filed = study.filedDocuments || [];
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
    const zones = Array.from(zoneMap.values()).filter((z) => z.artifactCount > 0 || z.filedCount > 0);

    const coreArtifacts = toc.filter((a) => a.core);
    const coveredCore = coreArtifacts.filter((a) => filed.some((d) => d.artifactNumber === a.artifactNumber)).length;
    const expiringCount = filed.filter((d) => d.expirationDate && d.expirationDate <= soon90Iso).length;

    const q = state.cabinetSearch.trim().toLowerCase();
    const visibleDocs = filed.filter((d) => {
      if (state.cabinetZoneFilter !== 'ALL' && d.zoneId !== state.cabinetZoneFilter) return false;
      if (state.cabinetLevelFilter !== 'ALL' && d.level !== state.cabinetLevelFilter) return false;
      if (state.cabinetSiteFilter !== 'ALL' && String(d.siteNumber) !== state.cabinetSiteFilter) return false;
      if (state.cabinetExpiryFilter === 'EXPIRING_90' && (!d.expirationDate || d.expirationDate > soon90Iso)) return false;
      if (q) {
        const hay = `${d.canonicalFileName} ${d.originalFileName} ${d.artifactNumber} ${d.artifactName} ${d.description} ${d.personName} ${d.piName} ${d.siteNumber} ${d.country}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-indigo">
          <div class="kpi-label">Official Filed eTMF Records</div>
          <div class="kpi-val">${filed.length}</div>
          <div class="kpi-sub">100% SHA-256 &amp; Part 11 signed</div>
        </div>
        <div class="kpi-card accent-teal">
          <div class="kpi-label">Active TMF Index / TOC</div>
          <div class="kpi-val">${toc.length}</div>
          <div class="kpi-sub">${esc(study.tocName)}</div>
        </div>
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">Core Artifact Types Covered</div>
          <div class="kpi-val">${coveredCore} / ${coreArtifacts.length}</div>
          <div class="kpi-sub">${coreArtifacts.length ? Math.round((coveredCore / coreArtifacts.length) * 100) : 100}% core artifact breadth</div>
        </div>
        <div class="kpi-card accent-amber">
          <div class="kpi-label">Expiring Within 90 Days</div>
          <div class="kpi-val">${expiringCount}</div>
          <div class="kpi-sub">Credentials / approvals renewal radar</div>
        </div>
      </div>

      <div class="cabinet-layout">
        <!-- Left 11-Zone DIA / Custom TOC Tree -->
        <div class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">🗂️ TMF Index / TOC</h2>
              <p class="card-sub">${esc(study.tocName)}</p>
            </div>
            <button type="button" id="btnOpenTocManager" class="btn btn-primary btn-sm">⚙️ Customize / Upload</button>
          </div>
          <div class="card-body">
            <div class="zone-tree">
              <button type="button" class="zone-node ${state.cabinetZoneFilter === 'ALL' ? 'active' : ''}" data-zone-pick="ALL">
                <span>🌐 All TMF Zones (01–11)</span>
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
              <h2 class="card-title">Filed eTMF Repository (${visibleDocs.length} of ${filed.length} shown)</h2>
              <p class="card-sub">Click any record to view its official Part 11 Signature Manifestation, SHA-256 hash, metadata &amp; audit log.</p>
            </div>
            <button type="button" id="btnExportCabinetCsv" class="btn btn-outline btn-sm">⬇ Export eTMF Index (.csv)</button>
          </div>
          <div class="card-body">
            <div style="display:grid;grid-template-columns:2fr 1fr 1fr 1fr;gap:10px;margin-bottom:14px">
              <input type="text" id="cabSearchInput" value="${esc(state.cabinetSearch)}" placeholder="Search filename, artifact #, PI/Sub-I name, site, description..." style="padding:8px 11px;border:1px solid #cbd5e1;border-radius:8px" />
              <select id="cabLevelSelect" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px">
                <option value="ALL" ${state.cabinetLevelFilter === 'ALL' ? 'selected' : ''}>Level: All</option>
                <option value="Trial" ${state.cabinetLevelFilter === 'Trial' ? 'selected' : ''}>Trial Level</option>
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
                    <th>Canonical eTMF File Name &amp; Description</th>
                    <th>Scope / Site</th>
                    <th>Version &amp; Dates</th>
                    <th>21 CFR Part 11 Seal</th>
                  </tr>
                </thead>
                <tbody>
                  ${visibleDocs.length === 0 ? `
                    <tr><td colspan="5" style="text-align:center;padding:28px;color:#64748b">No filed eTMF documents match the current Zone/filter criteria.</td></tr>
                  ` : visibleDocs.map((d) => {
                    const expSoon = d.expirationDate && d.expirationDate <= soon90Iso;
                    const expired = d.expirationDate && d.expirationDate < todayIso;
                    return `
                      <tr style="cursor:pointer" data-inspect-filed="${esc(d.id)}">
                        <td>
                          <span class="badge badge-indigo badge-mono">${esc(d.artifactNumber)}</span>
                          <div style="font-size:11px;color:#64748b;margin-top:3px">Zone ${esc(d.zoneId)}</div>
                        </td>
                        <td>
                          <strong style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.2px;color:#0f766e">${esc(d.canonicalFileName)}</strong>
                          <div style="font-size:12px;color:#334155;margin-top:2px">${esc(d.description)}</div>
                          ${d.personName ? `<div style="font-size:11.2px;color:#64748b;margin-top:2px">👤 ${esc(d.personName)}${d.personRole ? ` · ${esc(d.personRole)}` : ''}</div>` : ''}
                        </td>
                        <td>
                          <span class="badge badge-slate">${esc(d.level)}</span>
                          ${d.siteNumber ? `<div style="font-size:11.8px;font-weight:700;margin-top:3px">Site ${esc(d.siteNumber)} (${esc(d.country)})</div>` : (d.country ? `<div style="font-size:11.8px;margin-top:3px">${esc(d.country)}</div>` : '')}
                        </td>
                        <td style="font-size:11.8px">
                          <div><strong>v${esc(d.version || '1.0')}</strong> · ${esc(d.documentDate || '—')}</div>
                          ${d.expirationDate
                            ? `<span class="badge ${expired ? 'badge-rose' : (expSoon ? 'badge-amber' : 'badge-emerald')}" style="margin-top:4px">Exp: ${esc(d.expirationDate)}</span>`
                            : ''}
                        </td>
                        <td>
                          <span class="badge badge-emerald">🔏 Part 11 Signed</span>
                          ${d.veevaVaultSync && d.veevaVaultSync.synced
                            ? `<div style="margin-top:4px"><span class="badge badge-blue badge-mono" title="Synced to ${esc(d.veevaVaultSync.vaultDns)}">🔌 ${esc(d.veevaVaultSync.vaultDocumentNumber)}</span></div>`
                            : `<div style="margin-top:4px"><span class="badge badge-slate">Veeva: Pending Sync</span></div>`}
                          <div style="font-size:11px;color:#64748b;margin-top:3px">${esc((d.part11Signature && d.part11Signature.printedName) || d.filedBy)}</div>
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
    document.getElementById('cabLevelSelect')?.addEventListener('change', (e) => { state.cabinetLevelFilter = e.target.value; renderAll(); });
    document.getElementById('cabSiteSelect')?.addEventListener('change', (e) => { state.cabinetSiteFilter = e.target.value; renderAll(); });
    document.getElementById('cabExpSelect')?.addEventListener('change', (e) => { state.cabinetExpiryFilter = e.target.value; renderAll(); });

    root.querySelectorAll('[data-inspect-filed]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const doc = filed.find((d) => d.id === tr.dataset.inspectFiled);
        if (doc) openFiledRecordModal(study, doc);
      });
    });

    document.getElementById('btnOpenTocManager')?.addEventListener('click', () => openTocCustomizerModal(study));
    document.getElementById('btnExportCabinetCsv')?.addEventListener('click', () => exportFiledCabinetCsv(study));
  }

  function openFiledRecordModal(study, doc) {
    const sig = doc.part11Signature || {};
    openModal(`
      <div class="modal-header">
        <h3>🗂️ Official eTMF Record — ${esc(doc.artifactNumber)} ${esc(doc.artifactName)}</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseFiledModal">✕</button>
      </div>
      <div class="modal-body">
        <div class="part11-seal" style="margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:6px">
            <strong style="color:#065f46;font-size:13px">🔏 21 CFR Part 11 Electronic Signature Manifestation (§11.50)</strong>
            <span class="badge badge-emerald">ALCOA+ Verified (${doc.qcSummary ? `${doc.qcSummary.passed}/${doc.qcSummary.total}` : '13/13'})</span>
          </div>
          <div style="font-size:12px;line-height:1.6;color:#1e293b">
            <strong>Printed Signer Name:</strong> ${esc(sig.printedName || doc.filedBy)} (${esc(sig.email || '')})<br/>
            <strong>Signer Title / Role:</strong> ${esc(sig.role || 'TMF Approver')}<br/>
            <strong>Signature Meaning:</strong> ${esc(sig.meaning || 'QC Verified & Approved for Official eTMF Filing')}<br/>
            <strong>Executed Date &amp; Time (UTC):</strong> ${esc(sig.signedAtUtc || doc.filedAtUtc)}<br/>
            <strong>SHA-256 Cryptographic Digest:</strong> <code style="font-size:11px">${esc(doc.sha256)}</code>
          </div>
        </div>

        <div class="grid-2" style="font-size:12.5px;margin-bottom:12px">
          <div><strong>Canonical eTMF File Name:</strong><br/><code>${esc(doc.canonicalFileName)}</code></div>
          <div><strong>Original Ingested File Name:</strong><br/>${esc(doc.originalFileName)}</div>
          <div><strong>TMF Location:</strong><br/>Zone ${esc(doc.zoneId)} (${esc(doc.zoneName)}) → ${esc(doc.sectionId)} → <strong>${esc(doc.artifactNumber)}</strong></div>
          <div><strong>Scope / Site / PI:</strong><br/>${esc(doc.level)}${doc.siteNumber ? ` · Site ${esc(doc.siteNumber)} (${esc(doc.country)}) · ${esc(doc.piName)}` : (doc.country ? ` · ${esc(doc.country)}` : '')}</div>
          <div><strong>Person / Role:</strong><br/>${esc(doc.personName || '—')} ${doc.personRole ? `(${esc(doc.personRole)})` : ''}</div>
          <div><strong>Version / Dates:</strong><br/>v${esc(doc.version || '1.0')} · Doc Date: ${esc(doc.documentDate || '—')} · Exp: ${esc(doc.expirationDate || 'N/A')}</div>
        </div>

        <div style="margin-bottom:12px;font-size:12.5px">
          <strong>Document Description:</strong> ${esc(doc.description)}
        </div>

        ${doc.veevaVaultSync && doc.veevaVaultSync.synced ? `
          <div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:11px 14px;margin-bottom:12px;font-size:12px;color:#1e3a8a">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:4px">
              <strong>🔌 Filed in Veeva Vault eTMF (${esc(doc.veevaVaultSync.vaultDocumentNumber)})</strong>
              <span class="badge badge-blue">${esc(doc.veevaVaultSync.vaultDns)} · ${esc(doc.veevaVaultSync.lifecycleState)}</span>
            </div>
            <div>
              <strong>Veeva Taxonomy:</strong> <code>${esc(doc.veevaVaultSync.mappedFields.type__v)}</code> &gt; <code>${esc(doc.veevaVaultSync.mappedFields.subtype__v)}</code> &gt; <code>${esc(doc.veevaVaultSync.mappedFields.classification__v)}</code><br/>
              <strong>Idempotent External ID:</strong> <code>${esc(doc.veevaVaultSync.externalId)}</code> · <strong>Synced:</strong> ${esc(doc.veevaVaultSync.syncedAtUtc)}
            </div>
          </div>
        ` : `
          <div style="background:#f8fafc;border:1px solid var(--border);border-radius:10px;padding:10px 14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px">
            <span style="font-size:12px;color:#475569">🔌 Not yet pushed to Veeva Vault eTMF (<code>${esc(ensureStudyVeevaConfig(study).vaultDns)}</code>).</span>
            <button type="button" id="btnModalPushVeevaNow" class="btn btn-primary btn-sm">🔌 Push to Veeva Vault Now</button>
          </div>
        `}

        ${Array.isArray(doc.amendments) && doc.amendments.length > 0 ? `
          <div style="background:#fffbeb;border:1px solid #fde68a;border-radius:9px;padding:10px 12px;margin-bottom:12px;font-size:12px">
            <strong>✎ Human Metadata Amendments Prior to Filing${doc.amendmentReason ? ` (Reason: "${esc(doc.amendmentReason)}")` : ''}:</strong>
            ${doc.amendments.map((a) => `<div>• <strong>${esc(a.field)}:</strong> "${esc(a.before)}" → <strong>"${esc(a.after)}"</strong></div>`).join('')}
          </div>
        ` : ''}

        <div style="font-weight:700;font-size:12px;margin-bottom:5px">Indexed Document Content Preview:</div>
        <div class="doc-preview-box">${esc(doc.extractedText || '')}</div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn btn-primary" id="btnDoneFiledModal">Done</button>
      </div>
    `);
    document.getElementById('btnCloseFiledModal').onclick = closeModal;
    document.getElementById('btnDoneFiledModal').onclick = closeModal;
    const pushBtn = document.getElementById('btnModalPushVeevaNow');
    if (pushBtn) {
      pushBtn.onclick = async () => {
        pushBtn.disabled = true;
        pushBtn.textContent = 'Pushing to Veeva...';
        try {
          const vCfg = ensureStudyVeevaConfig(study);
          const vRes = await window.TMF_API.pushDocumentsToVeeva(study.code, [doc], vCfg, 'ui');
          if (vRes && vRes.receipts && vRes.receipts[0]) {
            doc.veevaVaultSync = vRes.receipts[0].receipt;
            appendAuditEvent(study, {
              action: 'VEEVA_VAULT_FILED',
              targetName: doc.canonicalFileName,
              artifactNumber: doc.artifactNumber,
              summary: `Pushed approved record to Veeva Vault (${doc.veevaVaultSync.vaultDns} · ${doc.veevaVaultSync.vaultDocumentNumber}).`,
              sha256: doc.sha256,
              signatureMeaning: 'Synchronized Approved Record to Veeva Vault eTMF',
            });
            await persistActiveStudy();
            renderSidebarAndHeader();
            openFiledRecordModal(study, doc);
            showToast(`🔌 Filed to Veeva Vault as ${doc.veevaVaultSync.vaultDocumentNumber}!`);
          }
        } catch (err) {
          showToast(err.message || 'Veeva push failed.', 'error');
          pushBtn.disabled = false;
          pushBtn.textContent = '🔌 Push to Veeva Vault Now';
        }
      };
    }
  }

  // ==========================================================================
  // VIEW 5B: VEEVA VAULT eTMF CONNECTOR & REMOTE MCP SERVER (/mcp)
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

    const mcpToolsCatalog = [
      { name: 'podium_list_studies_and_queues', access: 'Read-Only', desc: 'Lists studies with Filed Cabinet, Ready Staging, Holding Pen, and Veeva Vault sync counts.' },
      { name: 'podium_list_filed_documents', access: 'Read-Only', desc: 'Lists ALCOA+ passed, Part 11 signed documents (filterable by site or unsynced Veeva delta).' },
      { name: 'veeva_map_dia_to_vault_taxonomy', access: 'Read-Only', desc: 'Maps DIA Reference Model Artifact # to Veeva type__v, subtype__v, classification__v, & external_id__v.' },
      { name: 'veeva_vql_query_documents', access: 'Read-Only VQL', desc: 'Executes VQL SELECT queries against connected Veeva Vault eTMF documents & metadata.' },
      { name: 'veeva_file_approved_document', access: 'GxP-Gated Write', desc: 'Files a Part 11 signed document to Veeva Vault POST /objects/documents (blocks Holding Pen / unsigned items).' },
      { name: 'veeva_sync_all_unfiled_approved_documents', access: 'GxP-Gated Batch', desc: 'Idempotently pushes all Part 11 approved records not yet synced to Veeva Vault.' },
    ];

    root.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card accent-emerald">
          <div class="kpi-label">Synced to Veeva Vault</div>
          <div class="kpi-val">${syncedDocs.length} / ${filed.length}</div>
          <div class="kpi-sub">${unsyncedDocs.length === 0 ? '100% of approved eTMF in sync' : `${unsyncedDocs.length} approved record(s) ready to push`}</div>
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
          <div class="kpi-val">6 Tools</div>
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
              <summary style="cursor:pointer;font-weight:700;font-size:12.2px;color:#334155">🧰 Inspect All 6 Exposed MCP Tools &amp; GxP Safety Guardrails</summary>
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
                const mapped = window.TMF_REF_MODEL.mapDiaToVeevaHierarchy(d, study.code);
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
      connectionMode: document.getElementById('vvModeSelect').value,
      apiVersion: document.getElementById('vvApiVer').value,
      vaultDns: document.getElementById('vvDnsInput').value.trim() || 'apexbio-clinical.veevavault.com',
      authType: document.getElementById('vvAuthType').value,
      targetLifecycleState: document.getElementById('vvLifecycleState').value,
      username: document.getElementById('vvUsername').value.trim(),
      autoPushOnPart11Sign: document.getElementById('vvAutoPushCb').checked,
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
          const res = await window.TMF_API.pushDocumentsToVeeva(study.code, [doc], vCfg, 'ui', secret);
          if (res.receipts && res.receipts[0]) {
            doc.veevaVaultSync = res.receipts[0].receipt;
            appendAuditEvent(study, {
              action: 'VEEVA_VAULT_FILED',
              targetName: doc.canonicalFileName,
              artifactNumber: doc.artifactNumber,
              summary: `Filed Part 11 approved record to Veeva Vault (${doc.veevaVaultSync.vaultDns} · ${doc.veevaVaultSync.vaultDocumentNumber}).`,
              sha256: doc.sha256,
              signatureMeaning: 'Synchronized Approved Record to Veeva Vault eTMF',
            });
            await persistActiveStudy();
            renderAll();
            showToast(`🔌 Synced "${doc.canonicalFileName}" → ${doc.veevaVaultSync.vaultDocumentNumber}!`);
          }
        } catch (err) {
          showToast(err.message || 'Veeva push failed.', 'error');
        }
      });
    });

    document.getElementById('btnBatchPushVeeva')?.addEventListener('click', async () => {
      const secret = document.getElementById('vvSecretInput')?.value || '';
      try {
        const res = await window.TMF_API.pushDocumentsToVeeva(study.code, unsyncedDocs, vCfg, 'ui', secret);
        const mapById = new Map((res.receipts || []).map((r) => [r.documentId, r.receipt]));
        unsyncedDocs.forEach((d) => {
          if (mapById.has(d.id)) d.veevaVaultSync = mapById.get(d.id);
        });
        appendAuditEvent(study, {
          action: 'VEEVA_VAULT_BATCH_SYNC',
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
    openModal(`
      <div class="modal-header">
        <h3>⚙️ Customize or Upload Study TMF Index / TOC (${esc(study.code)})</h3>
        <button type="button" class="btn btn-outline btn-sm" id="btnCloseTocModal">✕</button>
      </div>
      <div class="modal-body">
        <div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:10px;padding:12px 14px;margin-bottom:14px">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
            <div>
              <strong style="color:#0f766e">Active Index: ${esc(study.tocName)}</strong>
              <div style="font-size:12px;color:#334155">${toc.length} total artifact definitions (${toc.filter((a) => a.core).length} Core/Required). Preloaded with CDISC / DIA TMF Reference Model v3.3.1.</div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              <button type="button" id="btnDownloadTocCsv" class="btn btn-outline btn-sm">⬇ Export Current TOC (.csv)</button>
              <button type="button" id="btnResetDiaToc" class="btn btn-outline btn-sm">↺ Reset to Default DIA Model</button>
            </div>
          </div>
        </div>

        <!-- Upload Custom TOC CSV / TSV / JSON -->
        <div class="card" style="margin-bottom:14px">
          <div class="card-body">
            <h4 style="margin:0 0 6px;font-size:13.5px">📤 Upload Custom Sponsor / CRO TMF Index (.csv, .tsv, or .json)</h4>
            <p style="margin:0 0 10px;font-size:12px;color:#64748b">Columns supported: <code>ArtifactNumber, ZoneId, ZoneName, SectionId, SectionName, ArtifactName, ShortCode, Level, CoreRequired, HasExpiration</code>.</p>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <select id="tocImportMode" style="padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px">
                <option value="merge">Merge / Update into Current DIA TOC</option>
                <option value="replace">Replace Entire Study TOC with Uploaded Index</option>
              </select>
              <input type="file" id="tocUploadFileInput" accept=".csv,.tsv,.json,.txt" style="font-size:12px" />
            </div>
          </div>
        </div>

        <!-- Add Single Custom Artifact -->
        <div class="card" style="margin-bottom:14px">
          <div class="card-body">
            <h4 style="margin:0 0 10px;font-size:13.5px">+ Add Custom Artifact to Current TMF Index</h4>
            <div class="grid-3">
              <label class="field"><span>Artifact # *</span><input type="text" id="newArtNum" placeholder="e.g., 05.02.99" /></label>
              <label class="field">
                <span>Zone *</span>
                <select id="newArtZone">
                  ${window.TMF_REF_MODEL.DIA_ZONES.map((z) => `<option value="${esc(z.zoneId)}" ${z.zoneId === '05' ? 'selected' : ''}>${esc(z.zoneId)} — ${esc(z.zoneName)}</option>`).join('')}
                </select>
              </label>
              <label class="field">
                <span>Filing Level *</span>
                <select id="newArtLevel">
                  <option value="Site">Site</option>
                  <option value="Country">Country</option>
                  <option value="Trial">Trial</option>
                </select>
              </label>
            </div>
            <div class="grid-3">
              <label class="field"><span>Artifact Name *</span><input type="text" id="newArtName" placeholder="e.g., Site Biospecimen Chain-of-Custody Log" /></label>
              <label class="field"><span>Short Code *</span><input type="text" id="newArtShort" placeholder="e.g., BIO-COC" /></label>
              <label class="field"><span>Auto-Match Keywords</span><input type="text" id="newArtKeywords" placeholder="chain of custody, biospecimen" /></label>
            </div>
            <div style="display:flex;justify-content:flex-end">
              <button type="button" id="btnAddCustomArtifact" class="btn btn-primary btn-sm">+ Add Artifact to TOC</button>
            </div>
          </div>
        </div>

        <!-- Current Artifacts Table -->
        <div style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:10px">
          <table class="data-table">
            <thead>
              <tr>
                <th>Core</th>
                <th>Artifact #</th>
                <th>Zone</th>
                <th>Artifact Name</th>
                <th>Level</th>
              </tr>
            </thead>
            <tbody>
              ${toc.map((a) => `
                <tr>
                  <td><input type="checkbox" data-toc-core="${esc(a.artifactNumber)}" ${a.core ? 'checked' : ''} /></td>
                  <td><code>${esc(a.artifactNumber)}</code></td>
                  <td>${esc(a.zoneId)}</td>
                  <td><strong>${esc(a.artifactName)}</strong> <span style="color:#64748b;font-size:11px">(${esc(a.shortCode)})</span></td>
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
    `);

    document.getElementById('btnCloseTocModal').onclick = closeModal;
    document.getElementById('btnDoneTocModal').onclick = closeModal;

    document.getElementById('btnDownloadTocCsv').onclick = () => {
      const csv = window.TMF_REF_MODEL.serializeTocToCsv(study.tocArtifacts);
      downloadTextFile(`${study.code}_TMF_Index_TOC.csv`, csv, 'text/csv');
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
        const modeVal = document.getElementById('tocImportMode').value;
        if (modeVal === 'replace') {
          study.tocArtifacts = parsed;
          study.tocName = `Custom Uploaded TOC (${file.name} · ${parsed.length} artifacts)`;
        } else {
          const byNum = new Map(study.tocArtifacts.map((a) => [a.artifactNumber, a]));
          parsed.forEach((p) => byNum.set(p.artifactNumber, p));
          study.tocArtifacts = Array.from(byNum.values()).sort((a, b) => a.artifactNumber.localeCompare(b.artifactNumber));
          study.tocName = `DIA v3.3.1 + Custom Overlay (${file.name})`;
        }
        appendAuditEvent(study, {
          action: 'TOC_CUSTOMIZED',
          targetName: file.name,
          summary: `Imported ${parsed.length} artifact definitions (${modeVal}) from "${file.name}".`,
        });
        await persistActiveStudy();
        openTocCustomizerModal(study);
        renderAll();
        showToast(`✅ Loaded ${parsed.length} TMF TOC artifacts from ${file.name}!`);
      } catch (err) {
        showToast(err.message || 'Could not parse uploaded TOC file.', 'error');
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
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 200);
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
    renderAll();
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

    document.getElementById('btnNewStudy').addEventListener('click', openNewStudyModal);
    document.getElementById('btnTopCustomizeToc').addEventListener('click', () => {
      const st = getActiveStudy();
      if (st) openTocCustomizerModal(st);
    });
    document.getElementById('btnTopQuickCopilot').addEventListener('click', () => {
      state.currentView = 'copilot';
      renderAll();
    });
    document.getElementById('btnTopUploadDoc').addEventListener('click', () => {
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
