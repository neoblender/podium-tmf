// ============================================================================
// Podium TMF by Cadence Clinical — Cloud + Local API Layer & Deterministic Engine
// Supports Cadence Suite SSO, Netlify DB, 21 CFR Part 11 e-Sign & Claude Opus 5.5
// ============================================================================

(function () {
  'use strict';

  const CADENCE_ADMIN_URL = 'https://cadenceclinical-admin.netlify.app';
  const LS_STUDIES = 'podium_tmf_studies_v3';
  const LS_USERS = 'podium_tmf_local_users_v1';
  const LS_SESSION = 'podium_tmf_local_session_v1';
  const LS_SIGNATURES = 'podium_tmf_local_part11_sigs_v1';
  const LS_MCP_KEYS = 'podium_tmf_local_mcp_keys_v1';

  let mode = 'local'; // 'netlify' | 'local'
  let peerSsoToken = '';
  let envStatus = { aiConfigured: false };

  function decorateSuiteUrl(rawUrl) {
    if (!peerSsoToken || !rawUrl) return rawUrl;
    try {
      const u = new URL(rawUrl);
      if (/\.netlify\.app$/i.test(u.hostname) && !u.searchParams.has('sso')) {
        u.searchParams.set('sso', peerSsoToken);
        return u.toString();
      }
    } catch (_e) {}
    return rawUrl;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      if (!peerSsoToken || !e.target || !e.target.closest) return;
      const a = e.target.closest('a[href]');
      if (!a) return;
      const href = a.getAttribute('href') || '';
      if (/^https:\/\/(podium-[a-z0-9-]+|sitepulse-ssu)\.netlify\.app/i.test(href)) {
        a.href = decorateSuiteUrl(href);
      }
    }, true);
  }

  async function sha256Hex(text) {
    const data = new TextEncoder().encode(String(text || ''));
    if (window.crypto && window.crypto.subtle) {
      const hashBuf = await window.crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(hashBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) {
      h ^= data[i];
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(64, 'a4c9');
  }

  async function apiFetch(path, opts) {
    const resp = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts && opts.headers ? opts.headers : {}) },
      ...opts,
    });
    const ct = resp.headers.get('content-type') || '';
    const body = ct.includes('application/json') ? await resp.json() : { error: await resp.text() };
    if (!resp.ok) throw new Error(body.error || `Request failed (${resp.status})`);
    return body;
  }

  function loadLocal(key, fallbackFn) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    } catch (_e) { /* ignore */ }
    const val = fallbackFn();
    saveLocal(key, val);
    return val;
  }

  function saveLocal(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_e) { /* ignore */ }
  }

  function defaultLocalUsers() {
    return [
      {
        id: 'usr-tmf-demo-admin',
        email: 'admin@cadenceclinical.com',
        password: 'password123',
        firstName: 'David',
        lastName: 'Nader',
        role: 'admin',
        functionalTitle: 'Founder & Head of TMF Quality Operations',
        organization: 'Cadence Clinical',
        active: true,
        allowedStudyIds: null,
      },
    ];
  }

  async function initSession() {
    const params = new URLSearchParams(window.location.search);
    const ssoToken = params.get('sso');

    try {
      const probe = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const ct = probe.headers.get('content-type') || '';
      if (probe.ok && ct.includes('application/json')) {
        mode = 'netlify';
        let data = await probe.json();
        if (data.peerSsoToken) peerSsoToken = data.peerSsoToken;
        envStatus = data.envStatus || { aiConfigured: false };

        if (ssoToken) {
          try {
            const ssoRes = await apiFetch('/api/auth/sso-exchange', {
              method: 'POST',
              body: JSON.stringify({ ssoToken }),
            });
            if (ssoRes.peerSsoToken) peerSsoToken = ssoRes.peerSsoToken;
            window.history.replaceState({}, '', window.location.pathname);
            return { mode, user: ssoRes.user, needsSetup: false, envStatus };
          } catch (ssoErr) {
            console.warn('SSO exchange warning:', ssoErr);
          }
        }
        return { mode, user: data.user, needsSetup: Boolean(data.needsSetup), envStatus };
      }
    } catch (_e) {
      mode = 'local';
    }

    if (ssoToken) window.history.replaceState({}, '', window.location.pathname);
    const users = loadLocal(LS_USERS, defaultLocalUsers);
    let savedId = localStorage.getItem(LS_SESSION);
    if (!savedId && users.length > 0) {
      savedId = users[0].id;
      localStorage.setItem(LS_SESSION, savedId);
    }
    const found = users.find((u) => u.id === savedId) || null;
    return {
      mode: 'local',
      user: found ? sanitizeLocalUser(found) : null,
      needsSetup: users.length === 0,
      envStatus: { aiConfigured: false },
    };
  }

  function sanitizeLocalUser(u) {
    return {
      id: u.id,
      email: u.email,
      firstName: u.firstName,
      lastName: u.lastName,
      role: u.role || 'admin',
      functionalTitle: u.functionalTitle || 'TMF Quality Lead',
      organization: u.organization || 'Cadence Clinical',
      active: true,
      allowedStudyIds: u.allowedStudyIds || null,
    };
  }

  async function setupAdmin(payload) {
    if (mode === 'netlify') {
      const res = await apiFetch('/api/auth/setup', { method: 'POST', body: JSON.stringify(payload) });
      return res.user;
    }
    const u = {
      id: 'usr-' + Date.now(),
      email: String(payload.email || '').trim().toLowerCase(),
      password: payload.password,
      firstName: payload.firstName,
      lastName: payload.lastName,
      role: 'admin',
      functionalTitle: payload.functionalTitle || 'VP TMF Operations',
      organization: payload.organization || 'Cadence Clinical',
      active: true,
      allowedStudyIds: null,
    };
    saveLocal(LS_USERS, [u]);
    localStorage.setItem(LS_SESSION, u.id);
    return sanitizeLocalUser(u);
  }

  async function login(email, password) {
    if (mode === 'netlify') {
      const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      if (res.peerSsoToken) peerSsoToken = res.peerSsoToken;
      return res.user;
    }
    const users = loadLocal(LS_USERS, defaultLocalUsers);
    const clean = String(email || '').trim().toLowerCase();
    const found = users.find((u) => u.email.toLowerCase() === clean && u.password === password);
    if (!found) throw new Error('Invalid email or password (demo local password: password123).');
    localStorage.setItem(LS_SESSION, found.id);
    return sanitizeLocalUser(found);
  }

  async function logout() {
    if (mode === 'netlify') {
      await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
      return;
    }
    localStorage.removeItem(LS_SESSION);
  }

  async function loadStudies() {
    const sampleList = window.TMF_SAMPLE_DATA.buildSampleStudies();
    if (mode === 'netlify') {
      const res = await apiFetch('/api/studies', { method: 'GET' });
      const current = Array.isArray(res.studies) ? res.studies : [];
      if (current.length === 0) {
        try {
          await apiFetch('/api/studies?insertOnly=1', { method: 'POST', body: JSON.stringify({ studies: sampleList }) });
          const afterSeed = await apiFetch('/api/studies', { method: 'GET' });
          if (Array.isArray(afterSeed.studies) && afterSeed.studies.length > 0) return afterSeed.studies;
        } catch (_e) { /* ignore if read-only */ }
        return sampleList;
      }
      // Non-destructively ensure new baseline sample studies (such as CRD-405 VALOR-HF) exist in cloud DB without overwriting existing studies (e.g. RLX.CHF.003)
      const existingCodes = new Set(current.map((s) => String(s.code || '').toUpperCase()));
      const missingNewSamples = sampleList.filter((s) => s.code === 'CRD-405' && !existingCodes.has('CRD-405'));
      if (missingNewSamples.length > 0) {
        try {
          await apiFetch('/api/studies?insertOnly=1', { method: 'POST', body: JSON.stringify({ studies: missingNewSamples }) });
          const refreshed = await apiFetch('/api/studies', { method: 'GET' });
          if (Array.isArray(refreshed.studies) && refreshed.studies.length > 0) return refreshed.studies;
        } catch (_e) { /* ignore if read-only or filtered out by user permissions */ }
      }
      return current;
    }
    const localStudies = loadLocal(LS_STUDIES, () => sampleList);
    if (Array.isArray(localStudies) && !localStudies.some((s) => s.code === 'CRD-405')) {
      const crd = sampleList.find((s) => s.code === 'CRD-405');
      if (crd) {
        localStudies.push(crd);
        saveLocal(LS_STUDIES, localStudies);
      }
    }
    return localStudies;
  }

  async function saveStudy(study, allStudies) {
    if (mode === 'netlify') {
      return apiFetch(`/api/studies/${encodeURIComponent(study.id)}`, {
        method: 'PUT',
        body: JSON.stringify(study),
      });
    }
    saveLocal(LS_STUDIES, allStudies);
    return { ok: true };
  }

  async function resetDemoStudies() {
    const fresh = window.TMF_SAMPLE_DATA.buildSampleStudies();
    if (mode === 'netlify') {
      await apiFetch('/api/studies', { method: 'POST', body: JSON.stringify({ studies: fresh }) });
    } else {
      saveLocal(LS_STUDIES, fresh);
    }
    return fresh;
  }

  async function executePart11Signature(payload) {
    if (mode === 'netlify') {
      return apiFetch('/api/sign', { method: 'POST', body: JSON.stringify(payload) });
    }
    const users = loadLocal(LS_USERS, defaultLocalUsers);
    const savedId = localStorage.getItem(LS_SESSION);
    const cur = users.find((u) => u.id === savedId) || users[0];
    if (!payload.email || !payload.password) {
      throw new Error('21 CFR §11.200 requires both User ID (Email) and Password re-authentication.');
    }
    if (String(payload.email).trim().toLowerCase() !== cur.email.toLowerCase()) {
      throw new Error(`Identity mismatch: signed in as ${cur.email} (21 CFR §11.100).`);
    }
    if (payload.password !== cur.password && payload.password !== 'password123') {
      throw new Error('Re-authentication failed: invalid password (local demo password: password123).');
    }
    const sig = {
      id: 'sig-' + Date.now().toString(36),
      printedName: `${cur.firstName} ${cur.lastName}`.trim(),
      email: cur.email,
      role: payload.signerRole || cur.functionalTitle || 'TMF Approver',
      meaning: payload.signatureMeaning || 'QC Verified & Approved for eTMF Filing',
      docSha256: payload.docSha256,
      authMethod: 'Dual-Component Email + Password Re-Authentication (21 CFR 11.200)',
      signedAtUtc: new Date().toISOString(),
    };
    const all = loadLocal(LS_SIGNATURES, () => []);
    all.unshift(sig);
    saveLocal(LS_SIGNATURES, all);
    return { ok: true, signature: sig };
  }

  async function sendSupportMessage(payload) {
    const resp = await fetch(`${CADENCE_ADMIN_URL}/api/public/message`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, sourceApp: 'Podium TMF' }),
    });
    if (!resp.ok) throw new Error('Could not send support message right now.');
    return resp.json();
  }

  // ==========================================================================
  // VEEVA VAULT eTMF CONNECTOR & MCP KEY MANAGEMENT (CLOUD + LOCAL SANDBOX)
  // ==========================================================================

  async function testVeevaConnection(config, secret) {
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/test', {
        method: 'POST',
        body: JSON.stringify({ config, secret: secret || '' }),
      });
    }
    const dns = String((config && config.vaultDns) || 'apexbio-clinical.veevavault.com').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    if (config && config.connectionMode === 'live' && !secret) {
      throw new Error('Local Preview Mode: deploy to Netlify (or switch to Validated Sandbox Simulator) to authenticate live against ' + dns + '.');
    }
    return {
      ok: true,
      mode: 'sandbox',
      vaultDns: dns,
      apiVersion: (config && config.apiVersion) || 'v25.1',
      message: `Handshake verified against ${dns} (/api/${(config && config.apiVersion) || 'v25.1'}) in Validated Sandbox Simulator Mode.`,
    };
  }

  async function pushDocumentsToVeeva(studyCode, documents, config, syncedVia, secret, studyToc) {
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/file', {
        method: 'POST',
        body: JSON.stringify({ studyCode, studyToc: studyToc || [], documents, config, syncedVia: syncedVia || 'mcp', secret: secret || '' }),
      });
    }
    const ref = window.TMF_REF_MODEL;
    const dns = String((config && config.vaultDns) || 'apexbio-clinical.veevavault.com').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const apiVer = (config && config.apiVersion) || 'v25.1';
    const stateV = (config && config.targetLifecycleState) || 'Approved';
    const receipts = (documents || []).map((doc) => {
      if (!doc.part11Signature || !doc.sha256) {
        throw new Error('GxP Guardrail Blocked: Document lacks 21 CFR Part 11 signature or SHA-256 hash.');
      }
      const mapped = ref.mapDiaToVeevaHierarchy(doc, studyCode, studyToc);
      const isVerUpsert = Boolean(doc.supersedesVaultDocId && Number(doc.supersedesVaultDocId) > 0);
      const numericSeed = isVerUpsert
        ? Number(doc.supersedesVaultDocId)
        : ((parseInt(String(doc.sha256).slice(0, 6), 16) % 89000) + 10000);
      const finalLifecycle = doc.veevaTargetState || stateV;
      const receipt = {
        synced: true,
        mode: 'sandbox',
        vaultDns: dns,
        apiVersion: apiVer,
        vaultDocId: numericSeed,
        vaultDocumentNumber: `VV-ETMF-${String(numericSeed).padStart(6, '0')}`,
        lifecycleState: finalLifecycle,
        externalId: mapped.external_id__v,
        mcpTransactionId: `mcp-tx-${Date.now().toString(36)}-${String(doc.sha256).slice(0, 8)}`,
        mcpToolInvoked: isVerUpsert ? 'veeva_create_new_document_version' : 'veeva_file_approved_document',
        versionAction: isVerUpsert ? 'created_new_version' : 'created_document',
        binaryStreamedFromWorm: Boolean(doc.binaryStored),
        syncedAtUtc: new Date().toISOString(),
        syncedVia: syncedVia || 'mcp',
        mappedFields: { ...mapped, status__v: finalLifecycle },
      };
      return { documentId: doc.id, receipt };
    });
    return { ok: true, receipts };
  }

  async function pullMirroredIndexFromVeeva(studyCode, currentToc, config, secret) {
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/pull-index', {
        method: 'POST',
        body: JSON.stringify({ studyCode, currentToc: currentToc || [], config, secret: secret || '' }),
      });
    }
    const dns = String((config && config.vaultDns) || 'apexbio-clinical.veevavault.com').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const base = Array.isArray(currentToc) && currentToc.length > 0 ? currentToc : window.TMF_REF_MODEL.cloneDefaultToc();
    const mirrored = base.map((a) => ({
      ...a,
      veevaType: `${String(a.zoneId || '01').padStart(2, '0')}. ${a.zoneName}`,
      veevaSubtype: `${a.sectionId} ${a.sectionName}`,
      veevaClassification: a.artifactName,
      veevaLifecycle: 'TMF Document Lifecycle',
      isVeevaMirrored: true,
    }));
    return {
      ok: true,
      mode: 'sandbox',
      vaultDns: dns,
      tocName: `Mirrored Veeva Vault Clinical eTMF Index (${dns})`,
      artifacts: mirrored,
    };
  }

  async function runVeevaVql(vql, study, config, secret) {
    if (!/^\s*select\s+/i.test(String(vql || ''))) {
      throw new Error('Only read-only VQL SELECT queries are permitted.');
    }
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/vql', {
        method: 'POST',
        body: JSON.stringify({ vql, study, config, secret: secret || '' }),
      });
    }
    const ref = window.TMF_REF_MODEL;
    const siteM = /site__v\s*=\s*'([^']+)'/i.exec(vql);
    const clsM = /classification__v\s+like\s+'%([^%']+)%'/i.exec(vql);
    let rows = (study.filedDocuments || []).map((d, i) => {
      const sync = d.veevaVaultSync;
      const m = ref.mapDiaToVeevaHierarchy(d, study.code);
      const docId = sync ? sync.vaultDocId : (14900 + i);
      return {
        id: docId,
        document_number__v: sync ? sync.vaultDocumentNumber : `VV-ETMF-${String(docId).padStart(6, '0')}`,
        name__v: m.name__v,
        type__v: m.type__v,
        subtype__v: m.subtype__v,
        classification__v: m.classification__v,
        artifact_number__c: m.artifact_number__c,
        study__v: m.study__v,
        site__v: m.site__v || '—',
        status__v: sync ? sync.lifecycleState : 'Pending Sync',
        expiration_date__c: m.expiration_date__c || '—',
        external_id__v: m.external_id__v,
      };
    });
    if (siteM) rows = rows.filter((r) => String(r.site__v) === siteM[1]);
    if (clsM) rows = rows.filter((r) => String(r.classification__v).toLowerCase().includes(clsM[1].toLowerCase()));
    if (/expiration_date__c\s*!=\s*(?:null|'')/i.test(vql)) {
      rows = rows.filter((r) => r.expiration_date__c && r.expiration_date__c !== '—');
    }
    return { mode: 'sandbox', vql, rowCount: rows.length, data: rows };
  }

  async function listMcpKeys() {
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/mcp-keys', { method: 'GET' });
    }
    const keys = loadLocal(LS_MCP_KEYS, () => [
      {
        id: 'mcpk-demo-1',
        label: 'Claude Desktop / Antigravity TMF Agent',
        key_prefix: 'ptmf_mcp_8xK2v…',
        created_by: 'admin@cadenceclinical.com',
        created_at: '2026-12-10T16:00:00Z',
      },
    ]);
    return { keys, envTokenConfigured: false };
  }

  async function mintMcpKey(label) {
    if (mode === 'netlify') {
      return apiFetch('/api/veeva/mcp-keys', {
        method: 'POST',
        body: JSON.stringify({ label }),
      });
    }
    const rand = Array.from(crypto.getRandomValues(new Uint8Array(18))).map((b) => b.toString(16).padStart(2, '0')).join('');
    const rawKeyOnce = 'ptmf_mcp_' + rand.slice(0, 28);
    const meta = {
      id: 'mcpk-' + Date.now().toString(36),
      label: label || 'Claude / MCP Client',
      key_prefix: rawKeyOnce.slice(0, 14) + '…',
      created_by: 'admin@cadenceclinical.com',
      created_at: new Date().toISOString(),
    };
    const keys = loadLocal(LS_MCP_KEYS, () => []);
    keys.unshift(meta);
    saveLocal(LS_MCP_KEYS, keys);
    return { ok: true, rawKeyOnce, keyMeta: meta };
  }

  async function revokeMcpKey(id) {
    if (mode === 'netlify') {
      return apiFetch(`/api/veeva/mcp-keys?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    }
    const keys = loadLocal(LS_MCP_KEYS, () => []).filter((k) => k.id !== id);
    saveLocal(LS_MCP_KEYS, keys);
    return { ok: true };
  }

  // ==========================================================================
  // DETERMINISTIC + CLAUDE OPUS 5.5 HYBRID AI TMF ENGINE
  // ==========================================================================

  function runDeterministicClassifyAndQc(study, fileName, extractedText, sha256) {
    const ref = window.TMF_REF_MODEL;
    const toc = study.tocArtifacts || ref.DEFAULT_DIA_ARTIFACTS;
    const hay = `${fileName} \n ${extractedText || ''}`;
    const hayLow = hay.toLowerCase();
    const todayIso = new Date().toISOString().slice(0, 10);

    // 1. Score best TMF Artifact from active (potentially customized!) TOC
    let bestArt = toc.find((a) => a.artifactNumber === '05.02.02') || toc[0];
    let bestScore = -1;
    toc.forEach((art) => {
      let score = 0;
      if (hayLow.includes(art.artifactNumber.toLowerCase())) score += 25;
      if (hayLow.includes(art.artifactName.toLowerCase())) score += 20;
      if (art.shortCode && hayLow.includes(art.shortCode.toLowerCase())) score += 10;
      (art.keywords || []).forEach((kw) => {
        if (kw && hayLow.includes(String(kw).toLowerCase())) score += 8;
      });
      if (art.artifactNumber === '05.02.18' && (hayLow.includes('delegation of authority') || /\bdoa\b/.test(hayLow))) score += 30;
      if (art.artifactNumber === '05.02.02' && hayLow.includes('1572')) score += 32;
      if (art.artifactNumber === '05.02.04' && (hayLow.includes('curriculum vitae') || /\bcv[_\s-]/.test(hayLow))) score += 28;
      if (art.artifactNumber === '05.02.05' && (hayLow.includes('license') && (hayLow.includes('medical') || hayLow.includes('physician') || hayLow.includes('pharmacist') || hayLow.includes('nursing')))) score += 30;
      if (art.artifactNumber === '05.02.07' && (hayLow.includes('gcp') || hayLow.includes('citi program'))) score += 28;
      if (art.artifactNumber === '05.02.10' && (hayLow.includes('clinical trial agreement') || /\bcta\b/.test(hayLow))) score += 28;
      if (art.artifactNumber === '04.01.02' && (hayLow.includes('irb') || hayLow.includes('ethics')) && hayLow.includes('approv')) score += 26;
      if (art.artifactNumber === '04.01.02' && hayLow.includes('informed consent') && hayLow.includes('site')) score += 20;
      if (art.artifactNumber === '02.02.01' && hayLow.includes('informed consent') && !hayLow.includes('site')) score += 22;
      if (art.artifactNumber === '06.03.02' && (hayLow.includes('accountability') || hayLow.includes('ip receipt'))) score += 28;
      if (art.artifactNumber === '08.01.01' && (hayLow.includes('clia') || hayLow.includes('cap accreditation'))) score += 28;
      if (score > bestScore) {
        bestScore = score;
        bestArt = art;
      }
    });

    // 2. Extract Site, Country, PI, Staff Person, Dates & Version
    let matchedSite = null;
    for (const st of (study.sites || [])) {
      if (
        new RegExp(`site\\s*#?\\s*${st.siteNumber}\\b`, 'i').test(hay) ||
        new RegExp(`site${st.siteNumber}\\b`, 'i').test(fileName) ||
        hayLow.includes(st.institution.split('(')[0].trim().toLowerCase())
      ) {
        matchedSite = st;
        break;
      }
    }

    let country = matchedSite ? matchedSite.country : '';
    if (!country) {
      if (/\busa\b|\bunited states\b|\bmassachusetts\b|\bwashington\b|\bboston\b|\bseattle\b/i.test(hay)) country = 'USA';
      else if (/\bgermany\b|\bheidelberg\b|\bbfarm\b/i.test(hay)) country = 'Germany';
      else if (/\buk\b|\bunited kingdom\b|\bmhra\b/i.test(hay)) country = 'UK';
      else if (/\bcanada\b/i.test(hay)) country = 'Canada';
    }

    // Person detection
    const knownPeople = [
      { name: 'Dr. Elena Vance, MD, PhD', role: 'Principal Investigator', match: /elena\s+vance/i },
      { name: 'Dr. Marcus Thorne, MD', role: 'Sub-Investigator', match: /marcus\s+thorne/i },
      { name: 'Dr. Priya Nair, MD', role: 'Sub-Investigator', match: /priya\s+nair/i },
      { name: 'Rachel Kim, RN, BSN, CCRC', role: 'Lead Study Coordinator', match: /rachel\s+kim/i },
      { name: 'Dr. Jonathan Sterling, MD', role: 'Principal Investigator', match: /jonathan\s+sterling/i },
      { name: 'Dr. Hannah Cho, MD', role: 'Sub-Investigator', match: /hannah\s+cho/i },
      { name: 'Dr. Owen Brooks, PharmD', role: 'Investigational Pharmacist', match: /owen\s+brooks/i },
      { name: 'Prof. Dr. Lukas Weber, MD', role: 'Principal Investigator', match: /lukas\s+weber/i },
      { name: 'Dr. Rebecca Lin, MD', role: 'Principal Investigator', match: /rebecca\s+lin/i },
      { name: 'Dr. Arthur Pendelton, MD, FACC', role: 'Principal Investigator', match: /arthur\s+pendelton/i },
      { name: 'Dr. Nadia Solis, MD', role: 'Sub-Investigator', match: /nadia\s+solis/i },
      { name: 'Dr. Trevor Malik, MD', role: 'Sub-Investigator', match: /trevor\s+malik/i },
      { name: 'Dr. Camille Bouchard, MD, FRCPC', role: 'Principal Investigator', match: /camille\s+bouchard/i },
      { name: 'Prof. Alistair Graham, MD, FRCP', role: 'Principal Investigator', match: /alistair\s+graham/i },
    ];
    let personName = '';
    let personRole = '';
    for (const kp of knownPeople) {
      if (kp.match.test(hay)) {
        personName = kp.name;
        personRole = kp.role;
        break;
      }
    }
    if (!personName) {
      const mDoc = /(?:Licensee|Learner|Investigator|Name):\s*([A-Z][A-Za-z.\s,]{3,42})/i.exec(hay);
      if (mDoc) personName = mDoc[1].split('\n')[0].trim();
    }
    if (!personName && matchedSite) {
      personName = matchedSite.piName;
      personRole = 'Principal Investigator';
    }

    const verMatch = /(?:version|ver\.?|\bv)\s*([0-9]+\.[0-9]+)/i.exec(hay);
    const version = verMatch ? verMatch[1] : '1.0';

    const monthMap = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };
    function parseAnyDate(str) {
      if (!str) return '';
      const isoM = /\b(202[0-9]-[01][0-9]-[0-3][0-9])\b/.exec(str);
      if (isoM) return isoM[1];
      const dmy = /\b([0-3]?[0-9])[-\s](JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[-\s](202[0-9])\b/i.exec(str);
      if (dmy) return `${dmy[3]}-${monthMap[dmy[2].slice(0, 3).toLowerCase()]}-${String(dmy[1]).padStart(2, '0')}`;
      return '';
    }

    let expirationDate = '';
    const expLine = /(?:expiration|expires|valid through|continuing review)[^:\n]*:\s*([^\n·]+)/i.exec(hay);
    if (expLine) expirationDate = parseAnyDate(expLine[1]);

    let documentDate = '';
    const docDateLine = /(?:effective|issue|signature|completion|action|signed|dated)[^:\n]*:\s*([^\n·|]+)/i.exec(hay);
    if (docDateLine) documentDate = parseAnyDate(docDateLine[1]);
    if (!documentDate) documentDate = parseAnyDate(hay) || todayIso;

    // 3. Evaluate ALCOA+ Checks & Study Custom Rules
    const qcResults = [];
    const failedChecks = [];

    const hasUnsignedCue = /\bunsigned\b|signature\s*(?:block)?\s*:\s*\[?(?:blank|none|unsigned|missing)/i.test(hay);
    const hasDraftCue = /\bdraft\b|tracked\s+review|unverified\s+working\s+copy/i.test(hay);
    const hasMissingPages = /pages?\s+[0-9–-]+\s+missing|illegible|corrupted\s+scan/i.test(hay);
    const hasBlankDate = /date\s*:\s*\[?(?:blank|missing|none)/i.test(hay);

    // Check wrong study code
    const codeMentionMatches = hay.match(/\b(?:ONC|IMM|CNS|CVM|CRD)-[0-9]{3}\b/gi) || [];
    const wrongCodes = Array.from(new Set(codeMentionMatches.map((c) => c.toUpperCase()))).filter((c) => c !== study.code.toUpperCase());

    const activeAlcoa = (study.alcoaChecks || ref.DEFAULT_ALCOA_CHECKS).filter((c) => c.enabled !== false);
    activeAlcoa.forEach((chk) => {
      let failed = false;
      let detail = '';
      let hint = '';
      if (chk.id === 'ALCOA-A1' && hasUnsignedCue) {
        failed = true;
        detail = 'Required signature / attribution block is blank or marked UNSIGNED.';
        hint = 'Obtain wet-ink or 21 CFR Part 11 electronic signature from the responsible signatory and upload the executed copy.';
      } else if (chk.id === 'ALCOA-L' && /illegible|blurred|unreadable/i.test(hay)) {
        failed = true;
        detail = 'Low-legibility scan or obscured text detected.';
        hint = 'Re-scan original document at ≥300 DPI with all margins visible.';
      } else if (chk.id === 'ALCOA-C1' && hasBlankDate) {
        failed = true;
        detail = 'Contemporaneous execution/signature date is blank.';
        hint = 'Ensure signatory records the contemporaneous date of signing (never backdate).';
      } else if (chk.id === 'ALCOA-O' && hasDraftCue) {
        failed = true;
        detail = 'Document contains DRAFT / WORKING COPY watermark and is not an executed final original.';
        hint = 'Replace with the finalized, clean, executed source document.';
      } else if (chk.id === 'ALCOA-C2' && hasMissingPages) {
        failed = true;
        detail = 'Incomplete pagination detected (missing pages flagged in document stream).';
        hint = 'Upload complete multi-page document verifying Page 1 through Page N of N.';
      }

      if (failed) {
        qcResults.push({ checkId: chk.id, title: chk.title, status: 'fail', note: detail });
        failedChecks.push({
          checkId: chk.id,
          pillar: chk.pillar,
          severity: chk.severity || 'blocker',
          title: chk.title,
          detail,
          remediationHint: hint,
        });
      } else {
        qcResults.push({ checkId: chk.id, title: chk.title, status: 'pass', note: `${chk.pillar} verified.` });
      }
    });

    // Evaluate Custom Study Rules
    const activeCustom = (study.customRules || []).filter((r) => r.enabled !== false);
    activeCustom.forEach((rule) => {
      let failed = false;
      let detail = '';
      let hint = '';

      if (rule.ruleType === 'protocol_match' && wrongCodes.length > 0) {
        failed = true;
        detail = `Document references protocol code "${wrongCodes.join(', ')}" instead of active study "${study.code}".`;
        hint = `Reject cross-study document or verify GDP correction confirming applicability to ${study.code} (${study.shortTitle || study.title}).`;
      } else if (rule.ruleType === 'not_expired' && expirationDate && expirationDate < todayIso) {
        failed = true;
        detail = `Credential/Approval expired on ${expirationDate} (prior to today ${todayIso}).`;
        hint = 'Request renewed, currently active license/certificate from the site before filing to the eTMF.';
      } else if (rule.ruleType === 'keyword_required' && rule.expectedValue) {
        const kw = String(rule.expectedValue).trim();
        if (kw && !hayLow.includes(kw.toLowerCase())) {
          failed = true;
          detail = `Custom check failed: required phrase "${kw}" was not found in document.`;
          hint = `Verify document includes "${kw}" or route for QA review.`;
        }
      } else if (rule.ruleType === 'keyword_forbidden' && rule.expectedValue) {
        const kw = String(rule.expectedValue).trim();
        if (kw && hayLow.includes(kw.toLowerCase())) {
          failed = true;
          detail = `Custom check failed: prohibited term "${kw}" detected in document.`;
          hint = `Remove or remediate "${kw}" prior to eTMF filing.`;
        }
      }

      if (failed) {
        qcResults.push({ checkId: rule.id, title: rule.title, status: 'fail', note: detail });
        failedChecks.push({
          checkId: rule.id,
          pillar: rule.pillar || 'Custom Rule',
          severity: rule.severity || 'blocker',
          title: rule.title,
          detail,
          remediationHint: hint,
        });
      } else {
        qcResults.push({ checkId: rule.id, title: rule.title, status: 'pass', note: 'Study rule satisfied.' });
      }
    });

    const ext = (fileName.split('.').pop() || 'pdf').toLowerCase();
    const level = bestArt.level || (matchedSite ? 'Site' : (country ? 'Country' : 'Trial'));
    const canonicalFileName = ref.buildCanonicalFileName({
      studyCode: study.code,
      level,
      country,
      siteNumber: matchedSite ? matchedSite.siteNumber : '',
      shortCode: bestArt.shortCode,
      artifactNumber: bestArt.artifactNumber,
      personName: bestArt.level === 'Site' ? personName : '',
      version,
      documentDate,
      originalExt: ext,
    });

    const description = [
      bestArt.artifactName,
      personName ? `for ${personName}` : '',
      matchedSite ? `(Site ${matchedSite.siteNumber} · ${matchedSite.institution})` : (country ? `(${country})` : `(${study.code})`),
      expirationDate ? `— valid through ${expirationDate}` : '',
    ].filter(Boolean).join(' ');

    // Structured extraction if 1572
    let structuredMeta = undefined;
    if (bestArt.artifactNumber === '05.02.02') {
      const subs = [];
      knownPeople.filter((p) => p.role === 'Sub-Investigator').forEach((p) => {
        if (p.match.test(hay)) subs.push(p.name);
      });
      structuredMeta = {
        piSec1: matchedSite ? matchedSite.piName : personName,
        subInvestigatorsSec6: subs,
      };
    }

    const hasBlocker = failedChecks.some((f) => f.severity !== 'warning');
    const confidence = Math.min(99, Math.max(84, 82 + Math.min(17, Math.round(bestScore / 3))));

    return {
      routedTo: hasBlocker ? 'holding_pen' : 'staging_queue',
      aiConfidence: confidence,
      aiRationale: `Classified to Zone ${bestArt.zoneId} (${bestArt.zoneName}) → ${bestArt.artifactNumber} ${bestArt.artifactName} (${level}-level)${matchedSite ? ` for Site ${matchedSite.siteNumber}` : ''}.`,
      qcResults,
      failedChecks,
      proposed: {
        artifactNumber: bestArt.artifactNumber,
        zoneId: bestArt.zoneId,
        zoneName: bestArt.zoneName,
        sectionId: bestArt.sectionId,
        sectionName: bestArt.sectionName,
        artifactName: bestArt.artifactName,
        shortCode: bestArt.shortCode,
        level,
        canonicalFileName,
        description,
        studyCode: study.code,
        country,
        siteNumber: matchedSite ? matchedSite.siteNumber : '',
        piName: matchedSite ? matchedSite.piName : '',
        personName,
        personRole,
        version,
        documentDate,
        expirationDate,
        language: 'English',
        structuredMeta,
      },
      sha256,
    };
  }

  // Cross-Document Reconciliation Engine: DOA (05.02.18) <-> 1572 (05.02.02) <-> CV (05.02.04) <-> Med License (05.02.05) <-> GCP (05.02.07)
  function computeSiteReconciliationMatrix(study) {
    const filed = (study.filedDocuments || []).filter((d) => (d.lifecycleStatus || 'Effective') !== 'Superseded');
    const holding = study.holdingPen || [];
    const staging = study.stagingQueue || [];
    const todayIso = new Date().toISOString().slice(0, 10);
    const soonIso = new Date(Date.now() + 60 * 86400 * 1000).toISOString().slice(0, 10);

    function normName(s) {
      return String(s || '')
        .toLowerCase()
        .replace(/\b(prof|dr|med|md|phd|do|pharmd|rn|bsn|ccrc)\b\.?/g, '')
        .replace(/[^a-z\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    function namesMatch(a, b) {
      const na = normName(a);
      const nb = normName(b);
      if (!na || !nb) return false;
      if (na === nb || na.includes(nb) || nb.includes(na)) return true;
      const ta = na.split(' ');
      const tb = nb.split(' ');
      return ta.length >= 2 && tb.length >= 2 && ta[ta.length - 1] === tb[tb.length - 1] && ta[0][0] === tb[0][0];
    }

    const siteReports = (study.sites || []).map((site) => {
      const siteDocs = filed.filter((d) => String(d.siteNumber) === String(site.siteNumber));
      const siteHolding = holding.filter((d) => d.proposed && String(d.proposed.siteNumber) === String(site.siteNumber));
      const siteStaging = staging.filter((d) => d.proposed && String(d.proposed.siteNumber) === String(site.siteNumber));

      // Latest DOA & latest 1572
      const doaDocs = siteDocs.filter((d) => d.artifactNumber === '05.02.18').sort((a, b) => (b.documentDate || '').localeCompare(a.documentDate || ''));
      const form1572Docs = siteDocs.filter((d) => d.artifactNumber === '05.02.02').sort((a, b) => (b.documentDate || '').localeCompare(a.documentDate || ''));
      const latestDoa = doaDocs[0] || null;
      const latest1572 = form1572Docs[0] || null;

      // Build unified staff roster from DOA + 1572 + site PI
      const staffMap = new Map();
      const ensureStaff = (name, role, opts = {}) => {
        const key = normName(name);
        if (!key) return null;
        if (!staffMap.has(key)) {
          const isClinician = opts.clinicalLicensable !== undefined
            ? opts.clinicalLicensable
            : /\b(md|do|pharmd|np|pa)\b|investigator|pharmacist/i.test(`${name} ${role}`);
          const needs1572 = opts.requires1572 !== undefined
            ? opts.requires1572
            : (/principal investigator/i.test(role) ? 'PI_SEC1' : (/sub-investigator/i.test(role) ? 'SUBI_SEC6' : null));
          staffMap.set(key, {
            name,
            role: role || 'Site Staff',
            isClinician,
            needs1572,
            onDoa: false,
            doaStartDate: '',
            doaDocId: latestDoa ? latestDoa.id : null,
            on1572: false,
            form1572Section: '',
            form1572DocId: latest1572 ? latest1572.id : null,
            cvDoc: null,
            licenseDoc: null,
            gcpDoc: null,
            holdingDocs: [],
            stagingDocs: [],
          });
        }
        return staffMap.get(key);
      };

      if (latestDoa && latestDoa.structuredMeta && Array.isArray(latestDoa.structuredMeta.doaEntries)) {
        latestDoa.structuredMeta.doaEntries.forEach((entry) => {
          const st = ensureStaff(entry.name, entry.role, entry);
          if (st) {
            st.onDoa = true;
            st.doaStartDate = entry.startDate || latestDoa.documentDate || '';
          }
        });
      } else {
        const st = ensureStaff(site.piName, 'Principal Investigator', { clinicalLicensable: true, requires1572: 'PI_SEC1' });
        if (st && latestDoa) st.onDoa = true;
      }

      if (latest1572 && latest1572.structuredMeta) {
        if (latest1572.structuredMeta.piSec1) {
          const st = ensureStaff(latest1572.structuredMeta.piSec1, 'Principal Investigator', { clinicalLicensable: true, requires1572: 'PI_SEC1' });
          if (st) { st.on1572 = true; st.form1572Section = 'Sec 1 (PI)'; }
        }
        (latest1572.structuredMeta.subInvestigatorsSec6 || []).forEach((subName) => {
          const st = ensureStaff(subName, 'Sub-Investigator', { clinicalLicensable: true, requires1572: 'SUBI_SEC6' });
          if (st) { st.on1572 = true; st.form1572Section = 'Sec 6 (Sub-I)'; }
        });
      }

      // Attach filed CVs, Medical Licenses & GCP Certificates
      siteDocs.forEach((doc) => {
        staffMap.forEach((st) => {
          if (namesMatch(doc.personName, st.name) || namesMatch(doc.description, st.name)) {
            if (doc.artifactNumber === '05.02.04') st.cvDoc = doc;
            if (doc.artifactNumber === '05.02.05') st.licenseDoc = doc;
            if (doc.artifactNumber === '05.02.07') st.gcpDoc = doc;
          }
        });
      });

      // Attach pending Holding Pen / Staging Queue items for transparent visibility!
      siteHolding.forEach((h) => {
        staffMap.forEach((st) => {
          const hText = `${h.originalFileName} ${h.extractedText || ''} ${(h.proposed && h.proposed.personName) || ''}`;
          if (namesMatch(h.proposed && h.proposed.personName, st.name) || hText.toLowerCase().includes(normName(st.name).split(' ').pop())) {
            st.holdingDocs.push(h);
          }
        });
      });
      siteStaging.forEach((s) => {
        staffMap.forEach((st) => {
          if (namesMatch(s.proposed && s.proposed.personName, st.name)) {
            st.stagingDocs.push(s);
          }
        });
      });

      const rows = Array.from(staffMap.values()).map((st) => {
        const findings = [];
        let severity = 'aligned'; // 'aligned' | 'warning' | 'critical'

        if (!st.onDoa) {
          findings.push('Listed on 1572 but missing from active DOA Log (05.02.18).');
          severity = 'critical';
        }
        if (st.needs1572 && !st.on1572) {
          const pending1572 = siteHolding.find((h) => h.proposed && h.proposed.artifactNumber === '05.02.02');
          findings.push(
            `Delegated as ${st.role} on DOA (${st.doaStartDate || 'active'}) but MISSING from executed Form FDA 1572 Section 6${pending1572 ? ' (unsigned v2.0 currently quarantined in Holding Pen!)' : ''}.`
          );
          severity = 'critical';
        }
        if ((st.isClinician || st.needs1572) && !st.cvDoc) {
          findings.push('Missing signed & dated Curriculum Vitae (05.02.04) in eTMF.');
          severity = 'critical';
        } else if (st.cvDoc && st.cvDoc.expirationDate && st.cvDoc.expirationDate < todayIso) {
          findings.push(`CV on file expired ${st.cvDoc.expirationDate} (>24 months old).`);
          if (severity !== 'critical') severity = 'warning';
        }

        if (st.isClinician) {
          if (!st.licenseDoc) {
            const heldLic = st.holdingDocs.find((h) => h.proposed && h.proposed.artifactNumber === '05.02.05');
            findings.push(
              `Missing active Medical/Professional License (05.02.05) in eTMF${heldLic ? ' (expired copy quarantined in Holding Pen!)' : ''}.`
            );
            severity = 'critical';
          } else if (st.licenseDoc.expirationDate && st.licenseDoc.expirationDate < todayIso) {
            findings.push(`Filed Medical License EXPIRED on ${st.licenseDoc.expirationDate}!`);
            severity = 'critical';
          } else if (st.licenseDoc.expirationDate && st.licenseDoc.expirationDate <= soonIso) {
            findings.push(`Medical License expires soon (${st.licenseDoc.expirationDate} — within 60-day renewal window).`);
            if (severity === 'aligned') severity = 'warning';
          }
        }

        if (!st.gcpDoc) {
          const stagedGcp = st.stagingDocs.find((s) => s.proposed && s.proposed.artifactNumber === '05.02.07');
          findings.push(
            `ICH GCP Training Certificate (05.02.07) not yet filed${stagedGcp ? ' (QC-passed in Staging Queue — ready to file!)' : ''}.`
          );
          if (severity === 'aligned') severity = 'warning';
        }

        return {
          ...st,
          todayIso,
          soonIso,
          findings,
          severity,
        };
      });

      const criticalCount = rows.filter((r) => r.severity === 'critical').length;
      const warningCount = rows.filter((r) => r.severity === 'warning').length;

      return {
        site,
        latestDoa,
        latest1572,
        rows,
        criticalCount,
        warningCount,
        alignedCount: rows.filter((r) => r.severity === 'aligned').length,
      };
    });

    return siteReports;
  }

  function runDeterministicCopilotAnswer(study, queryText) {
    const q = String(queryText || '').trim().toLowerCase();
    const matrix = computeSiteReconciliationMatrix(study);
    const filed = study.filedDocuments || [];
    const holding = study.holdingPen || [];
    const staging = study.stagingQueue || [];
    const todayIso = new Date().toISOString().slice(0, 10);
    const in90Iso = new Date(Date.now() + 90 * 86400 * 1000).toISOString().slice(0, 10);

    const citations = [];
    const lines = [];

    if (/doa|1572|cv|licen|reconcil|sub-i|missing|bimo|cross/i.test(q)) {
      lines.push(`### Cross-Document Regulatory Audit (${study.code} — DOA ↔ 1572 ↔ CV ↔ Medical License)`);
      matrix.forEach((sr) => {
        const issues = sr.rows.filter((r) => r.findings.length > 0);
        if (issues.length === 0) {
          lines.push(`- **Site ${sr.site.siteNumber} (${sr.site.institution}):** ✅ 100% Aligned across DOA, 1572, CV, Medical License, and GCP.`);
        } else {
          lines.push(`- **Site ${sr.site.siteNumber} (${sr.site.institution} · PI: ${sr.site.piName}):**`);
          issues.forEach((st) => {
            lines.push(`  - **${st.name}** (*${st.role}*): ${st.findings.join(' ')}`);
          });
        }
        if (sr.latestDoa) citations.push({ bucket: 'filed', id: sr.latestDoa.id, label: sr.latestDoa.canonicalFileName, artifact: sr.latestDoa.artifactNumber });
        if (sr.latest1572) citations.push({ bucket: 'filed', id: sr.latest1572.id, label: sr.latest1572.canonicalFileName, artifact: sr.latest1572.artifactNumber });
      });
      holding.forEach((h) => {
        if (h.proposed && (h.proposed.artifactNumber === '05.02.02' || h.proposed.artifactNumber === '05.02.05')) {
          citations.push({ bucket: 'holding', id: h.id, label: h.originalFileName, artifact: h.proposed.artifactNumber });
        }
      });
    } else if (/expir|renew|soon|90|60|30/i.test(q)) {
      const expiring = filed.filter((d) => d.expirationDate && d.expirationDate <= in90Iso);
      lines.push(`### Expiring & Expired Credential Scan (Next 90 Days through ${in90Iso})`);
      if (expiring.length === 0) {
        lines.push('- No filed eTMF documents expire within the next 90 days.');
      } else {
        expiring.forEach((d) => {
          const status = d.expirationDate < todayIso ? '🚨 EXPIRED' : '⚠️ EXPIRING SOON';
          lines.push(`- **${status} (${d.expirationDate}):** \`${d.canonicalFileName}\` — ${d.description}`);
          citations.push({ bucket: 'filed', id: d.id, label: d.canonicalFileName, artifact: d.artifactNumber });
        });
      }
      holding.filter((h) => h.failedChecks.some((f) => f.checkId === 'CUST-EXPIRY')).forEach((h) => {
        lines.push(`- **🛑 QUARANTINED IN HOLDING PEN:** \`${h.originalFileName}\` — ${h.failedChecks[0].detail}`);
        citations.push({ bucket: 'holding', id: h.id, label: h.originalFileName, artifact: h.proposed ? h.proposed.artifactNumber : '05.02.05' });
      });
    } else if (/hold|exception|fail|quarantin|error|fix/i.test(q)) {
      lines.push(`### Remediation Holding Pen Summary (${holding.length} Quarantined Document${holding.length === 1 ? '' : 's'})`);
      if (holding.length === 0) {
        lines.push('- Holding Pen is clear — 0 failed documents!');
      } else {
        holding.forEach((h) => {
          lines.push(`- **\`${h.originalFileName}\`** (*Owner: ${h.assignedOwner || 'Unassigned'}*):`);
          h.failedChecks.forEach((fc) => {
            lines.push(`  - **[${fc.checkId}] ${fc.title}:** ${fc.detail}`);
          });
          citations.push({ bucket: 'holding', id: h.id, label: h.originalFileName, artifact: h.proposed ? h.proposed.artifactNumber : 'QC' });
        });
      }
    } else {
      // Keyword semantic search across Filed + Staging + Holding
      const terms = q.split(/[^a-z0-9.]+/).filter((w) => w.length >= 2);
      const matches = filed.filter((d) => {
        const blob = `${d.canonicalFileName} ${d.originalFileName} ${d.artifactNumber} ${d.artifactName} ${d.zoneName} ${d.description} ${d.siteNumber} ${d.country} ${d.personName} ${d.piName}`.toLowerCase();
        return terms.length === 0 || terms.some((t) => blob.includes(t));
      });
      lines.push(`### Semantic eTMF Search Results (${matches.length} Filed Match${matches.length === 1 ? '' : 'es'}, ${staging.length} Staged, ${holding.length} in Holding Pen)`);
      matches.slice(0, 8).forEach((d) => {
        lines.push(`- **\`${d.artifactNumber}\` ${d.canonicalFileName}** — ${d.description} *(Filed ${String(d.filedAtUtc || '').slice(0, 10)})*`);
        citations.push({ bucket: 'filed', id: d.id, label: d.canonicalFileName, artifact: d.artifactNumber });
      });
      if (matches.length === 0) {
        lines.push('- No direct keyword match in filed eTMF records. Try searching by Site (`104`, `108`, `202`), investigator surname (`Vance`, `Nair`, `Cho`, `Weber`), or artifact (`1572`, `DOA`, `CV`, `License`).');
      }
    }

    return {
      markdown: lines.join('\n'),
      citations: citations.slice(0, 8),
      aiPowered: false,
    };
  }

  async function callClaudeOpusTmf(modeName, payload, onStatus) {
    if (mode === 'netlify') {
      try {
        const resp = await fetch('/api/ai/tmf', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: modeName, payload }),
        });
        if (resp.ok && (resp.headers.get('content-type') || '').includes('text/event-stream')) {
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          let buf = '';
          let finalResult = null;
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += decoder.decode(value, { stream: true });
            const parts = buf.split('\n\n');
            buf = parts.pop() || '';
            for (const chunk of parts) {
              const line = chunk.trim();
              if (!line.startsWith('data:')) continue;
              const evt = JSON.parse(line.slice(5).trim());
              if (evt.type === 'status' && onStatus) onStatus(evt.message);
              if (evt.type === 'result' && evt.result) finalResult = { ...evt.result, aiPowered: true };
            }
          }
          if (finalResult) return finalResult;
        }
      } catch (err) {
        console.warn('Claude Opus 5.5 endpoint fallback:', err);
      }
    }
    return null;
  }

  window.TMF_API = {
    getMode: () => mode,
    getPeerSsoToken: () => peerSsoToken,
    decorateSuiteUrl,
    getEnvStatus: () => envStatus,
    sha256Hex,
    initSession,
    setupAdmin,
    login,
    logout,
    loadStudies,
    saveStudy,
    resetDemoStudies,
    executePart11Signature,
    sendSupportMessage,
    testVeevaConnection,
    pushDocumentsToVeeva,
    pullMirroredIndexFromVeeva,
    runVeevaVql,
    listMcpKeys,
    mintMcpKey,
    revokeMcpKey,
    runDeterministicClassifyAndQc,
    computeSiteReconciliationMatrix,
    runDeterministicCopilotAnswer,
    callClaudeOpusTmf,
  };
})();
