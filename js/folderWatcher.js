// ============================================================================
// Podium TMF by Cadence Clinical — Live Local & Cloud Hot-Folder Auto-Ingest
// 1. Local Hard Drive / Synced Desktop Cloud Folder Watcher:
//    File System Access API (showDirectoryPicker + FileSystemObserver + 4s loop)
//    with IndexedDB persistent handle storage & webkitdirectory universal fallback.
// 2. Cloud Drive Watcher:
//    Microsoft SharePoint / OneDrive (Graph API v1.0), Google Drive API v3,
//    Power Automate / Webhook instant push sync, & SharePoint Drop Simulator.
// ============================================================================

(function () {
  'use strict';

  const IDB_NAME = 'podium_tmf_watched_dirs_v1';
  const IDB_STORE = 'dir_handles';
  const ALLOWED_FILE_RE = /\.(pdf|docx|doc|txt|csv|json|md|png|jpg|jpeg)$/i;
  const IGNORED_NAME_RE = /^(\.|~\$|thumbs\.db|desktop\.ini)/i;

  // Live runtime watchers keyed by study.id
  const localWatchers = new Map(); // studyId -> { handle, folderName, timerId, observer, scanning, status, lastScanUtc, error }
  const cloudTimers = new Map();   // studyId -> { timerId, polling, lastPollUtc, lastError }
  const sessionSecrets = {};       // studyId -> { accessToken, clientSecret, apiKey } (never saved to DB JSON)

  let _onAutoIngestFile = null;    // callback({ study, fileName, relativePath, bytesUint8, mimeType, fileSizeKb, sourceLabel, precomputedSha256, extractedText })
  let _onRemoteWebhookSync = null; // callback(freshStudies)
  let _onStateChanged = null;      // callback()

  function notifyUi() {
    if (typeof _onStateChanged === 'function') _onStateChanged();
  }

  function ensureHotFolderConfig(study) {
    if (!study.hotFolderConfig) {
      study.hotFolderConfig = {
        localFolderName: '',
        includeSubfolders: true,
        ingestExistingOnConnect: true,
        seenFingerprints: [], // ["relPath::size::lastMod", ...]
        cloudProvider: 'sharepoint_graph', // 'sharepoint_graph' | 'google_drive' | 'sharepoint_sandbox'
        cloudFolderUrl: 'https://company.sharepoint.com/sites/ONC-301-Clinical/Shared%20Documents/00_TMF_Dropzone',
        cloudFolderPath: '',
        tenantId: '',
        clientId: '',
        autoPollCloud: false,
        pollIntervalSec: 15,
        knownCloudItemIds: [],
        activityLog: [], // [{ id, timestampUtc, source, fileName, status, detail }]
      };
    }
    if (!Array.isArray(study.hotFolderConfig.seenFingerprints)) study.hotFolderConfig.seenFingerprints = [];
    if (!Array.isArray(study.hotFolderConfig.knownCloudItemIds)) study.hotFolderConfig.knownCloudItemIds = [];
    if (!Array.isArray(study.hotFolderConfig.activityLog)) study.hotFolderConfig.activityLog = [];
    return study.hotFolderConfig;
  }

  function pushActivity(study, entry) {
    const cfg = ensureHotFolderConfig(study);
    cfg.activityLog.unshift({
      id: 'watch-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
      timestampUtc: new Date().toISOString(),
      source: entry.source || 'Local Watched Folder',
      fileName: entry.fileName || '',
      status: entry.status || 'ingested',
      detail: entry.detail || '',
    });
    if (cfg.activityLog.length > 40) cfg.activityLog.length = 40;
  }

  function getSessionSecrets(studyId) {
    if (!sessionSecrets[studyId]) {
      sessionSecrets[studyId] = { accessToken: '', clientSecret: '', apiKey: '' };
    }
    return sessionSecrets[studyId];
  }

  function setSessionSecrets(studyId, patch) {
    sessionSecrets[studyId] = { ...getSessionSecrets(studyId), ...patch };
  }

  // ==========================================================================
  // INDEXEDDB PERSISTENCE FOR FileSystemDirectoryHandle
  // ==========================================================================

  function openHandleDb() {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve(null); return; }
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_e) {
        resolve(null);
      }
    });
  }

  async function saveDirectoryHandle(studyId, handle) {
    const db = await openHandleDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(handle, studyId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_e) {
        resolve(false);
      }
    });
  }

  async function loadDirectoryHandle(studyId) {
    const db = await openHandleDb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(studyId);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      } catch (_e) {
        resolve(null);
      }
    });
  }

  async function clearDirectoryHandle(studyId) {
    const db = await openHandleDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(studyId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch (_e) {
        resolve(false);
      }
    });
  }

  // ==========================================================================
  // 1. LOCAL HARD DRIVE / SYNCED ONEDRIVE-SHAREPOINT FOLDER WATCHER
  // ==========================================================================

  function supportsLiveDirectoryWatch() {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  }

  async function collectFilesFromHandle(dirHandle, includeSubfolders, prefix, depth, out) {
    if (depth > 4) return;
    for await (const [name, entry] of dirHandle.entries()) {
      if (IGNORED_NAME_RE.test(name)) continue;
      const relPath = prefix ? `${prefix}/${name}` : name;
      if (entry.kind === 'file') {
        if (!ALLOWED_FILE_RE.test(name)) continue;
        try {
          const file = await entry.getFile();
          if (file.size > 0 && file.size <= 25 * 1024 * 1024) {
            out.push({ name, relPath, file });
          }
        } catch (_e) { /* skip locked file mid-write, next 4s tick will catch it */ }
      } else if (entry.kind === 'directory' && includeSubfolders) {
        if (/^(node_modules|\.git|__macosx)$/i.test(name)) continue;
        await collectFilesFromHandle(entry, includeSubfolders, relPath, depth + 1, out);
      }
    }
  }

  function makeFingerprint(relPath, file) {
    return `${relPath}::${file.size}::${file.lastModified}`;
  }

  function studyAlreadyHasSha(study, sha256) {
    if (!sha256) return false;
    const all = [
      ...(study.filedDocuments || []),
      ...(study.stagingQueue || []),
      ...(study.holdingPen || []),
    ];
    return all.some((d) => d.sha256 === sha256);
  }

  async function scanLocalDirectoryOnce(study, baselineOnly) {
    const watcher = localWatchers.get(study.id);
    if (!watcher || !watcher.handle || watcher.scanning) return { newCount: 0 };
    watcher.scanning = true;

    const cfg = ensureHotFolderConfig(study);
    const seenSet = new Set(cfg.seenFingerprints);
    let newCount = 0;

    try {
      const discovered = [];
      await collectFilesFromHandle(watcher.handle, cfg.includeSubfolders !== false, '', 0, discovered);
      watcher.lastScanUtc = new Date().toISOString();
      watcher.lastDetectedTotal = discovered.length;
      watcher.error = '';

      for (const item of discovered) {
        const fp = makeFingerprint(item.relPath, item.file);
        if (seenSet.has(fp)) continue;

        seenSet.add(fp);
        cfg.seenFingerprints.push(fp);
        if (cfg.seenFingerprints.length > 1500) {
          cfg.seenFingerprints = cfg.seenFingerprints.slice(-1200);
        }

        if (baselineOnly) continue;

        const buf = await item.file.arrayBuffer();
        const bytesUint8 = new Uint8Array(buf);
        const shaBuf = (window.crypto && window.crypto.subtle)
          ? await window.crypto.subtle.digest('SHA-256', bytesUint8)
          : null;
        const shaHex = shaBuf
          ? Array.from(new Uint8Array(shaBuf)).map((b) => b.toString(16).padStart(2, '0')).join('')
          : '';

        if (shaHex && studyAlreadyHasSha(study, shaHex)) {
          pushActivity(study, {
            source: `📂 Local (${watcher.folderName})`,
            fileName: item.relPath,
            status: 'deduplicated',
            detail: `Skipped duplicate SHA-256 (${shaHex.slice(0, 12)}…) already present in study.`,
          });
          continue;
        }

        newCount++;
        pushActivity(study, {
          source: `📂 Local (${watcher.folderName})`,
          fileName: item.relPath,
          status: 'ingested',
          detail: `Detected new drop (${Math.max(1, Math.round(item.file.size / 1024))} KB) → Running WORM SHA-256 & ALCOA+ triage.`,
        });

        if (typeof _onAutoIngestFile === 'function') {
          await _onAutoIngestFile({
            study,
            fileName: item.name,
            relativePath: item.relPath,
            fileObj: item.file,
            bytesUint8,
            mimeType: item.file.type || (item.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream'),
            fileSizeKb: Math.max(12, Math.round(item.file.size / 1024)),
            sourceLabel: `Watched Folder (${watcher.folderName}/${item.relPath})`,
            precomputedSha256: shaHex,
          });
        }
      }
    } catch (err) {
      watcher.error = err.message || 'Folder read permission interrupted.';
    } finally {
      watcher.scanning = false;
      notifyUi();
    }
    return { newCount };
  }

  async function startWatchingHandle(study, dirHandle, isFreshConnect) {
    stopLocalWatch(study.id, false);

    const cfg = ensureHotFolderConfig(study);
    cfg.localFolderName = dirHandle.name || 'Watched_Folder';
    await saveDirectoryHandle(study.id, dirHandle);

    const watcher = {
      handle: dirHandle,
      folderName: cfg.localFolderName,
      timerId: null,
      observer: null,
      scanning: false,
      status: 'watching',
      lastScanUtc: null,
      lastDetectedTotal: 0,
      error: '',
    };
    localWatchers.set(study.id, watcher);

    // Initial pass: either ingest existing un-seen files OR baseline them so only future drops trigger
    const baselineOnly = Boolean(isFreshConnect && cfg.ingestExistingOnConnect === false);
    await scanLocalDirectoryOnce(study, baselineOnly);

    // 1. Native Chromium FileSystemObserver (instant OS file-drop event when available!)
    if (typeof window !== 'undefined' && typeof window.FileSystemObserver === 'function') {
      try {
        const obs = new window.FileSystemObserver(() => {
          scanLocalDirectoryOnce(study, false);
        });
        await obs.observe(dirHandle, { recursive: cfg.includeSubfolders !== false });
        watcher.observer = obs;
      } catch (_e) { /* polling loop below guarantees 100% reliability */ }
    }

    // 2. Continuous 4-second background sweep
    watcher.timerId = setInterval(() => {
      scanLocalDirectoryOnce(study, false);
    }, 4000);

    notifyUi();
    return watcher;
  }

  async function pickAndWatchLocalFolder(study) {
    if (!supportsLiveDirectoryWatch()) {
      throw new Error('UNSUPPORTED_PICKER');
    }
    const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    return startWatchingHandle(study, dirHandle, true);
  }

  async function reconnectSavedLocalFolder(study) {
    const saved = await loadDirectoryHandle(study.id);
    if (!saved) throw new Error('No previously linked folder handle found — please select the folder again.');
    if (typeof saved.requestPermission === 'function') {
      const perm = await saved.requestPermission({ mode: 'read' });
      if (perm !== 'granted') throw new Error('Read permission was not granted for the watched folder.');
    }
    return startWatchingHandle(study, saved, false);
  }

  async function checkSavedHandleStatus(studyId) {
    const active = localWatchers.get(studyId);
    if (active && active.status === 'watching') {
      return { state: 'watching', folderName: active.folderName, lastScanUtc: active.lastScanUtc, totalFiles: active.lastDetectedTotal, error: active.error };
    }
    const saved = await loadDirectoryHandle(studyId);
    if (saved) {
      return { state: 'saved_needs_reconnect', folderName: saved.name || 'Saved Folder' };
    }
    return { state: 'none', folderName: '' };
  }

  function stopLocalWatch(studyId, clearSaved) {
    const existing = localWatchers.get(studyId);
    if (existing) {
      if (existing.timerId) clearInterval(existing.timerId);
      if (existing.observer && typeof existing.observer.disconnect === 'function') {
        try { existing.observer.disconnect(); } catch (_e) {}
      }
      localWatchers.delete(studyId);
    }
    if (clearSaved) {
      clearDirectoryHandle(studyId);
    }
    notifyUi();
  }

  // Universal fallback for Safari / Firefox (<input webkitdirectory>) with delta deduplication!
  async function ingestWebkitDirectorySnapshot(study, fileList) {
    const cfg = ensureHotFolderConfig(study);
    const seenSet = new Set(cfg.seenFingerprints);
    const files = Array.from(fileList || []).filter((f) => {
      const name = f.name || '';
      return !IGNORED_NAME_RE.test(name) && ALLOWED_FILE_RE.test(name) && f.size > 0;
    });

    if (files.length > 0 && files[0].webkitRelativePath) {
      cfg.localFolderName = files[0].webkitRelativePath.split('/')[0] || 'Selected_Folder';
    }

    let ingestedCount = 0;
    let skippedCount = 0;

    for (const file of files) {
      const relPath = file.webkitRelativePath || file.name;
      const fp = makeFingerprint(relPath, file);
      if (seenSet.has(fp)) {
        skippedCount++;
        continue;
      }
      seenSet.add(fp);
      cfg.seenFingerprints.push(fp);

      const buf = await file.arrayBuffer();
      const bytesUint8 = new Uint8Array(buf);
      const shaBuf = (window.crypto && window.crypto.subtle)
        ? await window.crypto.subtle.digest('SHA-256', bytesUint8)
        : null;
      const shaHex = shaBuf
        ? Array.from(new Uint8Array(shaBuf)).map((b) => b.toString(16).padStart(2, '0')).join('')
        : '';

      if (shaHex && studyAlreadyHasSha(study, shaHex)) {
        skippedCount++;
        continue;
      }

      ingestedCount++;
      pushActivity(study, {
        source: `📁 Folder Scan (${cfg.localFolderName || 'Local'})`,
        fileName: relPath,
        status: 'ingested',
        detail: `Delta folder scan pulled new file (${Math.max(1, Math.round(file.size / 1024))} KB).`,
      });

      if (typeof _onAutoIngestFile === 'function') {
        await _onAutoIngestFile({
          study,
          fileName: file.name,
          relativePath: relPath,
          fileObj: file,
          bytesUint8,
          mimeType: file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream'),
          fileSizeKb: Math.max(12, Math.round(file.size / 1024)),
          sourceLabel: `Folder Snapshot (${relPath})`,
          precomputedSha256: shaHex,
        });
      }
    }
    notifyUi();
    return { ingestedCount, skippedCount, totalScanned: files.length };
  }

  // ==========================================================================
  // 2. CLOUD DRIVE WATCHER (SHAREPOINT GRAPH / ONEDRIVE / GOOGLE DRIVE / SANDBOX)
  // ==========================================================================

  // Virtual SharePoint Document Library queue for 0-credential instant live demo
  const sandboxDropQueues = new Map(); // studyId -> [{ id, fileName, content, sourcePath }]

  function queueSimulatedSharePointDrop(study, kind) {
    const cfg = ensureHotFolderConfig(study);
    if (!sandboxDropQueues.has(study.id)) sandboxDropQueues.set(study.id, []);
    const ts = new Date().toISOString().slice(11, 19).replace(/:/g, '');
    const today = new Date().toISOString().slice(0, 10);

    if (kind === 'defective') {
      sandboxDropQueues.get(study.id).push({
        id: `sp-sim-${Date.now()}`,
        fileName: `SharePoint_Site108_DRAFT_Unsigned_Protocol_Ack_${ts}.pdf`,
        sourcePath: cfg.cloudFolderUrl || 'SharePoint / Shared Documents / 00_TMF_Dropzone',
        content: [
          'WATERMARK: DRAFT — PROTOCOL ACKNOWLEDGEMENT PAGE',
          'Protocol Number: ONC-999 [WRONG STUDY CODE]',
          `Site 108 · Uploaded to SharePoint Hot-Folder at ${new Date().toISOString()}`,
          'Page 1 of 3 (Page 3 MISSING)',
          'Investigator Signature: [UNSIGNED]',
        ].join('\n'),
      });
    } else {
      const firstSite = (study.sites && study.sites[0]) || { siteNumber: '104', country: 'USA', piName: 'Dr. Elena Vance, MD, PhD', institution: 'Memorial Thoracic Cancer Institute' };
      sandboxDropQueues.get(study.id).push({
        id: `sp-sim-${Date.now()}`,
        fileName: `SharePoint_Site${firstSite.siteNumber}_IRB_Continuing_Review_Approval_${ts}.pdf`,
        sourcePath: cfg.cloudFolderUrl || 'SharePoint / Shared Documents / 00_TMF_Dropzone',
        content: [
          'INSTITUTIONAL REVIEW BOARD — CONTINUING REVIEW & RE-APPROVAL LETTER',
          `Protocol Number: ${study.code} (${study.shortTitle || study.title})`,
          `Sponsor: ${study.sponsor}`,
          `Site ${firstSite.siteNumber}: ${firstSite.institution} (${firstSite.country})`,
          `Principal Investigator: ${firstSite.piName}`,
          `Version: 1.0 · Approval Date: ${today} · Expiration Date: 2027-12-10`,
          'Page 1 of 2 ... Page 2 of 2',
          `Electronically Signed by IRB Chair: /s/ Dr. Margaret Holloway, MD, CIP (${today}) [Ref-${ts}].`,
        ].join('\n'),
      });
    }
  }

  function base64ToUint8(b64) {
    if (!b64) return null;
    try {
      const bin = atob(b64);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    } catch (_e) {
      return null;
    }
  }

  async function pollCloudConnectorOnce(study, opts) {
    const cfg = ensureHotFolderConfig(study);
    const stateObj = cloudTimers.get(study.id) || { timerId: null, polling: false, lastPollUtc: null, lastError: '' };
    if (stateObj.polling) return { ingestedCount: 0 };
    stateObj.polling = true;
    cloudTimers.set(study.id, stateObj);

    let ingestedCount = 0;
    try {
      // Mode A: SharePoint Sandbox Simulator (works offline & online with zero Azure AD setup)
      if (cfg.cloudProvider === 'sharepoint_sandbox') {
        const q = sandboxDropQueues.get(study.id) || [];
        stateObj.lastPollUtc = new Date().toISOString();
        stateObj.lastError = '';
        if (opts && opts.testOnly) {
          return { ok: true, provider: 'sharepoint_sandbox', totalDetectedInFolder: q.length, newUnprocessedCount: q.length };
        }
        while (q.length > 0) {
          const item = q.shift();
          cfg.knownCloudItemIds.push(item.id);
          ingestedCount++;
          pushActivity(study, {
            source: '☁️ SharePoint Online Watcher',
            fileName: item.fileName,
            status: 'ingested',
            detail: `Auto-pulled new SharePoint drop from ${item.sourcePath}`,
          });
          if (typeof _onAutoIngestFile === 'function') {
            const bytes = new TextEncoder().encode(item.content);
            await _onAutoIngestFile({
              study,
              fileName: item.fileName,
              relativePath: item.fileName,
              bytesUint8: bytes,
              extractedText: item.content,
              mimeType: 'application/pdf',
              fileSizeKb: 142,
              sourceLabel: `SharePoint Hot-Folder (${item.fileName})`,
            });
          }
        }
        return { ok: true, ingestedCount };
      }

      // Mode B: Live Microsoft Graph (SharePoint / OneDrive) or Google Drive API v3 via Serverless Function
      const secrets = getSessionSecrets(study.id);
      const resp = await fetch('/api/connectors/cloud-poll', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: cfg.cloudProvider,
          studyCode: study.code,
          folderUrl: cfg.cloudFolderUrl,
          folderPath: cfg.cloudFolderPath,
          tenantId: cfg.tenantId,
          clientId: cfg.clientId,
          clientSecret: secrets.clientSecret,
          accessToken: secrets.accessToken,
          apiKey: secrets.apiKey,
          knownItemIds: cfg.knownCloudItemIds,
          testOnly: Boolean(opts && opts.testOnly),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `Cloud poll failed (${resp.status})`);

      stateObj.lastPollUtc = new Date().toISOString();
      stateObj.lastError = '';

      if (opts && opts.testOnly) {
        return data;
      }

      const batch = Array.isArray(data.ingestedBatch) ? data.ingestedBatch : [];
      for (const f of batch) {
        if (!cfg.knownCloudItemIds.includes(f.cloudItemId)) {
          cfg.knownCloudItemIds.push(f.cloudItemId);
        }
        if (studyAlreadyHasSha(study, f.sha256)) continue;

        ingestedCount++;
        const providerLabel = cfg.cloudProvider === 'google_drive' ? '☁️ Google Drive Watcher' : '☁️ SharePoint / OneDrive Graph';
        pushActivity(study, {
          source: providerLabel,
          fileName: f.fileName,
          status: 'ingested',
          detail: `Pulled ${Math.max(1, Math.round(f.byteLength / 1024))} KB binary & locked WORM SHA-256 (${f.sha256.slice(0, 12)}…).`,
        });

        if (typeof _onAutoIngestFile === 'function') {
          await _onAutoIngestFile({
            study,
            fileName: f.fileName,
            relativePath: f.fileName,
            bytesUint8: base64ToUint8(f.bytesBase64),
            extractedText: f.extractedText,
            mimeType: f.mimeType || 'application/pdf',
            fileSizeKb: Math.max(12, Math.round(f.byteLength / 1024)),
            sourceLabel: `${providerLabel} (${f.fileName})`,
            precomputedSha256: f.sha256,
          });
        }
      }

      // Also check if external Power Automate / Box webhook pushed new records directly to Cloud DB!
      if (window.TMF_API && window.TMF_API.getMode() === 'netlify' && typeof _onRemoteWebhookSync === 'function') {
        try {
          const freshStudies = await window.TMF_API.loadStudies();
          _onRemoteWebhookSync(freshStudies);
        } catch (_e) {}
      }

      return { ok: true, ingestedCount };
    } catch (err) {
      stateObj.lastError = err.message || 'Cloud polling error';
      throw err;
    } finally {
      stateObj.polling = false;
      notifyUi();
    }
  }

  function startCloudAutoPoll(study) {
    stopCloudAutoPoll(study.id);
    const cfg = ensureHotFolderConfig(study);
    cfg.autoPollCloud = true;
    const sec = Math.max(8, Math.min(300, Number(cfg.pollIntervalSec) || 15));
    const entry = {
      timerId: setInterval(() => {
        pollCloudConnectorOnce(study).catch(() => {});
      }, sec * 1000),
      polling: false,
      lastPollUtc: null,
      lastError: '',
    };
    cloudTimers.set(study.id, entry);
    pollCloudConnectorOnce(study).catch(() => {});
    notifyUi();
  }

  function stopCloudAutoPoll(studyId) {
    const existing = cloudTimers.get(studyId);
    if (existing && existing.timerId) {
      clearInterval(existing.timerId);
    }
    cloudTimers.delete(studyId);
    notifyUi();
  }

  function getRuntimeStatus(study) {
    if (!study) return { localWatching: false, cloudWatching: false };
    const lw = localWatchers.get(study.id);
    const cw = cloudTimers.get(study.id);
    const cfg = ensureHotFolderConfig(study);
    return {
      localWatching: Boolean(lw && lw.status === 'watching'),
      localFolderName: (lw && lw.folderName) || cfg.localFolderName || '',
      localLastScanUtc: lw ? lw.lastScanUtc : null,
      localTotalFiles: lw ? lw.lastDetectedTotal : 0,
      localError: lw ? lw.error : '',
      cloudWatching: Boolean(cw && cw.timerId),
      cloudProvider: cfg.cloudProvider,
      cloudLastPollUtc: cw ? cw.lastPollUtc : null,
      cloudError: cw ? cw.lastError : '',
    };
  }

  function initCallbacks(opts) {
    _onAutoIngestFile = opts.onAutoIngestFile || null;
    _onRemoteWebhookSync = opts.onRemoteWebhookSync || null;
    _onStateChanged = opts.onStateChanged || null;
  }

  window.TMF_FOLDER_WATCHER = {
    initCallbacks,
    ensureHotFolderConfig,
    supportsLiveDirectoryWatch,
    pickAndWatchLocalFolder,
    reconnectSavedLocalFolder,
    checkSavedHandleStatus,
    scanLocalDirectoryOnce,
    stopLocalWatch,
    ingestWebkitDirectorySnapshot,
    getSessionSecrets,
    setSessionSecrets,
    queueSimulatedSharePointDrop,
    pollCloudConnectorOnce,
    startCloudAutoPoll,
    stopCloudAutoPoll,
    getRuntimeStatus,
  };
})();
