/* ============================================================================
 * Cadence Clinical — Unified Suite Profile, Central Password, Studies & Portals
 * Shared across Podium Home, Cadence Admin, and all 7 Podium Modules:
 * Source, Protocol, Compliance, Plans & Manuals, Select, Activate, and TMF.
 * ============================================================================ */
(function () {
  "use strict";

  if (window.CADENCE_SUITE_PROFILE) return;

  const CADENCE_ADMIN_URL = "https://cadenceclinical-admin.netlify.app";
  const LS_HUB_TOKEN = "cadence_suite_hub_token_v1";
  const LS_REQUESTED_MODS = "cadence_suite_requested_mods_v1";

  const PORTAL_CATALOG = [
    {
      key: "home",
      step: "Suite Launchpad",
      icon: "⊞",
      name: "Podium Home",
      tagline: "Authenticated Module Switcher & Workspace Overview",
      url: "https://cadenceclinical.com/workspace.html",
      alwaysEnabled: true,
    },
    {
      key: "protocol",
      step: "01 · Upstream Design",
      icon: "🔬",
      name: "Podium Protocol",
      tagline: "Precedent Pressure-Check, Synopsis & Comment Adjudication",
      url: "https://podium-protocol.netlify.app",
    },
    {
      key: "source",
      step: "02 · Central USDM Hub",
      icon: "🗄️",
      name: "Podium Source",
      tagline: "TransCelerate DDF / CDISC USDM v3.0 Repository & IB Vault",
      url: "https://podium-source.netlify.app",
    },
    {
      key: "compliance",
      step: "03 · Quality & Risk Backbone",
      icon: "⚖️",
      name: "Podium Compliance",
      tagline: "ICH E8(R1) CtQs, RACT, Study QTLs & Site KRIs",
      url: "https://podium-compliance.netlify.app",
    },
    {
      key: "manuals",
      step: "04 · Study Plans & Manuals",
      icon: "📘",
      name: "Podium Plans & Manuals",
      tagline: "19-Plan GCP Library, AI Advisor & 21 CFR Part 11 Sign-Off",
      url: "https://podium-plans.netlify.app",
    },
    {
      key: "select",
      step: "05 · Site Feasibility & CRM",
      icon: "🎯",
      name: "Podium Select",
      tagline: "Site Miner™, PI Outreach CRM, Cadence e-Sign CDA & SQV Poll",
      url: "https://podium-select.netlify.app",
    },
    {
      key: "activate",
      step: "06 · Study Start-Up & SSU",
      icon: "🚀",
      name: "Podium Activate",
      tagline: "Site Activation Intelligence, Predictive Curves & Greenlight",
      url: "https://sitepulse-ssu.netlify.app",
    },
    {
      key: "tmf",
      step: "07 · Inspection-Ready eTMF",
      icon: "🗂️",
      name: "Podium TMF",
      tagline: "ALCOA+ QC, Remediation Holding Pen, Veeva Mirror & Part 11 Filing",
      url: "https://podium-tmf.netlify.app",
    },
    {
      key: "admin",
      step: "Executive Control",
      icon: "🛡️",
      name: "Cadence Admin",
      tagline: "Customer Companies, Study Assignments & Module Entitlements",
      url: "https://cadenceclinical-admin.netlify.app",
      adminOnly: true,
    },
  ];

  let cachedProfile = null;
  let activeTab = "profile";
  let modalOpen = false;
  let cachedHomeHubUrl = "";

  function esc(val) {
    return String(val == null ? "" : val)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function detectCurrentPortal() {
    if (window.PS_API) return { key: "source", name: "Podium Source", api: window.PS_API };
    if (window.PP_API) return { key: "protocol", name: "Podium Protocol", api: window.PP_API };
    if (window.PC_API) return { key: "compliance", name: "Podium Compliance", api: window.PC_API };
    if (window.PPM_API) return { key: "manuals", name: "Podium Plans & Manuals", api: window.PPM_API };
    if (window.PSEL_API) return { key: "select", name: "Podium Select", api: window.PSEL_API };
    if (window.SSU_API) return { key: "activate", name: "Podium Activate", api: window.SSU_API };
    if (window.TMF_API) return { key: "tmf", name: "Podium TMF", api: window.TMF_API };
    if (window.CA_API) return { key: "admin", name: "Cadence Admin", api: window.CA_API };
    return { key: "home", name: "Podium Home", api: null };
  }

  function getRequestedMods() {
    try {
      return JSON.parse(localStorage.getItem(LS_REQUESTED_MODS) || "[]") || [];
    } catch (_e) {
      return [];
    }
  }

  function markModRequested(modName) {
    const list = getRequestedMods();
    if (!list.includes(modName)) list.push(modName);
    try {
      localStorage.setItem(LS_REQUESTED_MODS, JSON.stringify(list));
    } catch (_e) { /* ignore */ }
  }

  async function resolveAuthContext() {
    const portal = detectCurrentPortal();
    if (portal.key === "home") {
      const hubTok = localStorage.getItem(LS_HUB_TOKEN) || "";
      return { portal, token: hubTok, localUser: null, localPeerToken: "" };
    }
    if (portal.key === "admin") {
      let localUser = null;
      try {
        const res = await fetch("/api/auth/me", { credentials: "same-origin" });
        if (res.ok) {
          const d = await res.json();
          localUser = d.user || null;
        }
      } catch (_e) { /* ignore */ }
      return { portal, token: "", localUser, localPeerToken: "" };
    }

    let peerTok = "";
    if (portal.api && typeof portal.api.getPeerSsoToken === "function") {
      peerTok = portal.api.getPeerSsoToken() || "";
    } else if (portal.api && portal.api.state && portal.api.state.peerSsoToken) {
      peerTok = portal.api.state.peerSsoToken;
    }

    let localUser = (portal.api && portal.api.state && portal.api.state.user) || null;
    if ((!peerTok || !localUser) && window.location.protocol !== "file:") {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        if (res.ok && (res.headers.get("content-type") || "").includes("application/json")) {
          const d = await res.json();
          if (d.peerSsoToken) peerTok = d.peerSsoToken;
          if (d.user) localUser = d.user;
        }
      } catch (_e) { /* ignore */ }
    }
    return { portal, token: peerTok, localUser, localPeerToken: peerTok };
  }

  async function collectCurrentPortalStudies(portal) {
    const found = [];
    if (portal.key === "home" || portal.key === "admin") return found;

    if (window.location.protocol !== "file:") {
      try {
        const endpoint = portal.key === "protocol" ? "/api/protocols" : "/api/studies";
        const res = await fetch(endpoint, { credentials: "include" });
        if (res.ok && (res.headers.get("content-type") || "").includes("application/json")) {
          const data = await res.json();
          const arr = Array.isArray(data.studies) ? data.studies : (Array.isArray(data.protocols) ? data.protocols : []);
          arr.forEach((s) => {
            const code = String(s.code || s.protocolCode || "").trim();
            if (!code) return;
            found.push({
              code,
              name: String(s.studyName || s.acronym || s.name || s.title || "").trim(),
              indication: String(s.indication || s.therapeuticArea || "").trim(),
              phase: String(s.phase || "").trim(),
              sponsorName: String(s.sponsor || s.sponsorName || "").trim(),
              siteCount: Number(s.targetSites || (Array.isArray(s.sites) ? s.sites.length : 0) || 0),
              sourcePortal: portal.name,
            });
          });
        }
      } catch (_e) { /* ignore */ }
    }

    const sel =
      document.getElementById("sdr-selector") ||
      document.getElementById("protocol-selector") ||
      document.getElementById("activeStudySelect") ||
      document.getElementById("studySelect") ||
      document.getElementById("studySelector");
    if (sel && sel.options) {
      Array.from(sel.options).forEach((opt) => {
        const txt = String(opt.textContent || "").trim();
        if (!txt || /no assigned|loading/i.test(txt)) return;
        const parts = txt.split(/[·—–-]/).map((p) => p.trim());
        const code = parts[0] || "";
        if (!code || found.some((x) => x.code.toUpperCase() === code.toUpperCase())) return;
        found.push({
          code,
          name: parts.slice(1).join(" · "),
          indication: "",
          phase: "",
          sponsorName: "",
          siteCount: 0,
          sourcePortal: portal.name,
        });
      });
    }
    return found;
  }

  async function fetchSuiteProfile() {
    const ctx = await resolveAuthContext();
    const { portal, token, localUser } = ctx;
    const localStudies = await collectCurrentPortalStudies(portal);

    let central = null;
    const isDemoHub = token === "demo_customer_select_activate" || token === "demo_super_admin";

    if (!isDemoHub && (token || portal.key === "admin")) {
      try {
        const isSameOriginAdmin = window.location.origin === CADENCE_ADMIN_URL;
        const endpoint = isSameOriginAdmin ? "/api/auth/profile" : `${CADENCE_ADMIN_URL}/api/auth/profile`;
        const resp = await fetch(endpoint, {
          method: "POST",
          credentials: isSameOriginAdmin ? "same-origin" : "omit",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "get", token }),
        });
        if (resp.ok) {
          central = await resp.json();
        }
      } catch (_e) { /* fallback gracefully below */ }
    }

    const fallbackIsAdmin = Boolean(
      (localUser && (localUser.role === "admin" || localUser.suiteRole === "super_admin")) ||
      token === "demo_super_admin"
    );

    const baseUser = (central && central.user) || {
      id: (localUser && localUser.id) || "local-user",
      email: (localUser && localUser.email) || (token === "demo_customer_select_activate" ? "s.chen@apexbiotherapeutics.com" : "admin@cadenceclinical.com"),
      firstName: (localUser && localUser.firstName) || (token === "demo_customer_select_activate" ? "Sarah" : "David"),
      lastName: (localUser && localUser.lastName) || (token === "demo_customer_select_activate" ? "Chen" : "Nader"),
      jobTitle: (localUser && (localUser.jobTitle || localUser.functionalTitle)) || (fallbackIsAdmin ? "Founder & Managing Principal" : "Clinical Operations Lead"),
      companyName: (localUser && (localUser.companyName || localUser.organization)) || "Cadence Clinical",
      suiteRole: fallbackIsAdmin ? "super_admin" : ((localUser && localUser.role === "read_only") ? "viewer" : "member"),
      modules: token === "demo_customer_select_activate"
        ? { protocol: false, source: false, compliance: false, manuals: false, select: true, activate: true, tmf: false }
        : { protocol: true, source: true, compliance: true, manuals: true, select: true, activate: true, tmf: true },
      assignedStudyIds: (localUser && (localUser.allowedStudyIds || localUser.allowedProtocolIds)) || [],
      companyPlanStatus: "active",
    };

    const mergedMap = new Map();
    const centralStudies = (central && Array.isArray(central.studies)) ? central.studies : [];
    centralStudies.forEach((s) => {
      const key = String(s.code || "").trim().toUpperCase();
      if (!key) return;
      mergedMap.set(key, {
        code: s.code,
        name: s.name || "",
        indication: s.indication || "",
        phase: s.phase || "",
        sponsorName: s.sponsorName || "",
        siteCount: Number(s.siteCount || 0),
        crossCompany: Boolean(s.crossCompany),
        inSuiteRegistry: true,
        activeInCurrentPortal: false,
      });
    });

    localStudies.forEach((ls) => {
      const key = String(ls.code || "").trim().toUpperCase();
      if (!key) return;
      if (mergedMap.has(key)) {
        const existing = mergedMap.get(key);
        existing.activeInCurrentPortal = true;
        if (!existing.name && ls.name) existing.name = ls.name;
        if (!existing.indication && ls.indication) existing.indication = ls.indication;
        if (!existing.phase && ls.phase) existing.phase = ls.phase;
        if (!existing.sponsorName && ls.sponsorName) existing.sponsorName = ls.sponsorName;
        if (!existing.siteCount && ls.siteCount) existing.siteCount = ls.siteCount;
      } else {
        mergedMap.set(key, {
          code: ls.code,
          name: ls.name || "",
          indication: ls.indication || "",
          phase: ls.phase || "",
          sponsorName: ls.sponsorName || baseUser.companyName || "",
          siteCount: Number(ls.siteCount || 0),
          crossCompany: false,
          inSuiteRegistry: false,
          activeInCurrentPortal: true,
          sourcePortal: ls.sourcePortal,
        });
      }
    });

    const launchUrls = (central && central.launchUrls) || {};
    if (launchUrls.home) {
      cachedHomeHubUrl = launchUrls.home;
    }

    cachedProfile = {
      portal,
      token,
      hasCentralConnection: Boolean(central && central.user),
      user: baseUser,
      isAdmin: Boolean((central && central.isAdmin) || baseUser.suiteRole === "super_admin"),
      studyScope: (central && central.studyScope) || (baseUser.suiteRole === "super_admin" ? "all_suite" : "assigned_only"),
      studies: Array.from(mergedMap.values()),
      launchUrls,
    };
    return cachedProfile;
  }

  function formatSuiteRoleBadge(role) {
    if (role === "super_admin") return { label: "🛡️ Suite Super-Admin", cls: "csp-role-super" };
    if (role === "org_admin") return { label: "🏢 Organization Admin", cls: "csp-role-org" };
    if (role === "viewer" || role === "read_only") return { label: "👁️ Read-Only Reviewer", cls: "csp-role-view" };
    return { label: "👤 Authorized Suite Member", cls: "csp-role-member" };
  }

  function buildPortalLaunchHref(portalItem, profile) {
    if (portalItem.key === "home") {
      return (profile.launchUrls && profile.launchUrls.home) || cachedHomeHubUrl || portalItem.url;
    }
    if (profile.launchUrls && profile.launchUrls[portalItem.key]) {
      return profile.launchUrls[portalItem.key];
    }
    if (profile.portal && profile.portal.api && typeof profile.portal.api.decorateSuiteUrl === "function") {
      return profile.portal.api.decorateSuiteUrl(portalItem.url);
    }
    if (profile.token && /\.netlify\.app$/i.test(new URL(portalItem.url).hostname)) {
      return `${portalItem.url}/?sso=${encodeURIComponent(profile.token)}`;
    }
    return portalItem.url;
  }

  function injectStyles() {
    if (document.getElementById("cadence-suite-profile-styles")) return;
    const st = document.createElement("style");
    st.id = "cadence-suite-profile-styles";
    st.textContent = `
      .csp-top-trigger {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 6px 12px 6px 8px;
        border-radius: 999px;
        border: 1px solid rgba(15, 118, 110, 0.28);
        background: linear-gradient(135deg, #ffffff 0%, #f0fdfa 100%);
        color: #0f172a;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        transition: all 0.16s ease;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
        white-space: nowrap;
      }
      .csp-top-trigger:hover {
        border-color: #0d9488;
        background: #ccfbf1;
        transform: translateY(-1px);
      }
      .csp-top-trigger.csp-dark-nav {
        background: rgba(255, 255, 255, 0.09);
        border-color: rgba(127, 231, 208, 0.35);
        color: #f8fafc;
      }
      .csp-top-trigger.csp-dark-nav:hover {
        background: rgba(127, 231, 208, 0.18);
        border-color: #7fe7d0;
      }
      .csp-top-avatar {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        background: linear-gradient(135deg, #0d9488, #2563eb);
        color: #ffffff;
        font-size: 10.5px;
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        letter-spacing: 0.02em;
      }
      .csp-sidebar-clickable {
        cursor: pointer !important;
        transition: background 0.15s ease;
        border-radius: 10px;
      }
      .csp-sidebar-clickable:hover {
        background: rgba(255, 255, 255, 0.08) !important;
      }
      .csp-side-profile-btn {
        background: rgba(45, 212, 191, 0.14);
        border: 1px solid rgba(45, 212, 191, 0.38);
        color: #5eead4;
        font-family: inherit;
        font-size: 11px;
        font-weight: 700;
        padding: 4px 8px;
        border-radius: 7px;
        cursor: pointer;
        white-space: nowrap;
        transition: all 0.15s ease;
      }
      .csp-side-profile-btn:hover {
        background: rgba(45, 212, 191, 0.26);
        color: #ffffff;
      }
      .csp-backdrop {
        position: fixed;
        inset: 0;
        z-index: 99990;
        background: rgba(11, 19, 36, 0.68);
        backdrop-filter: blur(5px);
        display: none;
        align-items: center;
        justify-content: center;
        padding: 20px;
      }
      .csp-backdrop.open {
        display: flex;
      }
      .csp-dialog {
        width: 100%;
        max-width: 840px;
        max-height: 90vh;
        background: #ffffff;
        color: #0f172a;
        border-radius: 18px;
        box-shadow: 0 28px 70px rgba(8, 15, 30, 0.42);
        border: 1px solid #e2e8f0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        font-family: 'Inter', 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      }
      .csp-hero {
        background: linear-gradient(135deg, #0b172a 0%, #112a45 60%, #0f3d3e 100%);
        color: #f8fafc;
        padding: 22px 26px 18px;
        position: relative;
      }
      .csp-hero-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
      }
      .csp-user-head {
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .csp-avatar-lg {
        width: 56px;
        height: 56px;
        border-radius: 16px;
        background: linear-gradient(135deg, #2dd4bf 0%, #3b82f6 100%);
        color: #061220;
        font-size: 20px;
        font-weight: 900;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        box-shadow: 0 8px 20px rgba(45, 212, 191, 0.28);
      }
      .csp-name-row {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .csp-name {
        margin: 0;
        font-size: 20px;
        font-weight: 800;
        color: #ffffff;
      }
      .csp-role-pill {
        font-size: 11px;
        font-weight: 800;
        padding: 3px 10px;
        border-radius: 999px;
        letter-spacing: 0.02em;
      }
      .csp-role-super { background: rgba(45, 212, 191, 0.2); color: #5eead4; border: 1px solid rgba(94, 234, 212, 0.4); }
      .csp-role-org { background: rgba(96, 165, 250, 0.2); color: #93c5fd; border: 1px solid rgba(147, 197, 253, 0.4); }
      .csp-role-member { background: rgba(255, 255, 255, 0.14); color: #e2e8f0; border: 1px solid rgba(255, 255, 255, 0.25); }
      .csp-role-view { background: rgba(251, 191, 36, 0.18); color: #fde68a; border: 1px solid rgba(253, 230, 138, 0.35); }
      .csp-submeta {
        margin-top: 4px;
        font-size: 13px;
        color: #cbd5e1;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .csp-close {
        background: rgba(255, 255, 255, 0.1);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #ffffff;
        width: 34px;
        height: 34px;
        border-radius: 10px;
        font-size: 16px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .csp-close:hover { background: rgba(255, 255, 255, 0.2); }
      .csp-tabs {
        display: flex;
        gap: 6px;
        margin-top: 18px;
        flex-wrap: wrap;
      }
      .csp-tab {
        padding: 8px 14px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #cbd5e1;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        transition: all 0.15s ease;
        font-family: inherit;
      }
      .csp-tab:hover { background: rgba(255, 255, 255, 0.14); color: #ffffff; }
      .csp-tab.active {
        background: #ffffff;
        color: #0f172a;
        border-color: #ffffff;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.18);
      }
      .csp-body {
        padding: 22px 26px;
        overflow-y: auto;
        flex: 1;
        background: #f8fafc;
      }
      .csp-grid-2 {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(310px, 1fr));
        gap: 18px;
      }
      .csp-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 14px;
        padding: 18px;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
      }
      .csp-card h4 {
        margin: 0 0 4px;
        font-size: 15px;
        font-weight: 800;
        color: #0f172a;
      }
      .csp-card-sub {
        margin: 0 0 14px;
        font-size: 12.5px;
        color: #64748b;
        line-height: 1.45;
      }
      .csp-field {
        margin-bottom: 12px;
      }
      .csp-field label {
        display: block;
        font-size: 11.5px;
        font-weight: 700;
        color: #475569;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        margin-bottom: 5px;
      }
      .csp-input {
        width: 100%;
        box-sizing: border-box;
        padding: 9px 12px;
        border-radius: 9px;
        border: 1px solid #cbd5e1;
        font-size: 13.5px;
        color: #0f172a;
        background: #ffffff;
        font-family: inherit;
      }
      .csp-input:focus {
        outline: none;
        border-color: #0d9488;
        box-shadow: 0 0 0 3px rgba(13, 148, 136, 0.14);
      }
      .csp-input[readonly] {
        background: #f1f5f9;
        color: #64748b;
      }
      .csp-row-2 {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 10px;
      }
      .csp-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 9px 15px;
        border-radius: 10px;
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        border: 1px solid transparent;
        font-family: inherit;
        text-decoration: none;
        transition: all 0.15s ease;
      }
      .csp-btn-primary {
        background: linear-gradient(135deg, #0f766e, #0d9488);
        color: #ffffff;
      }
      .csp-btn-primary:hover { filter: brightness(1.06); }
      .csp-btn-cobalt {
        background: linear-gradient(135deg, #1d4ed8, #2563eb);
        color: #ffffff;
      }
      .csp-btn-cobalt:hover { filter: brightness(1.07); }
      .csp-btn-outline {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #1e293b;
      }
      .csp-btn-outline:hover { background: #f1f5f9; border-color: #94a3b8; }
      .csp-msg {
        margin-top: 10px;
        padding: 9px 12px;
        border-radius: 9px;
        font-size: 12.5px;
        font-weight: 600;
        display: none;
      }
      .csp-msg.ok { display: block; background: #ecfdf5; color: #065f46; border: 1px solid #a7f3d0; }
      .csp-msg.err { display: block; background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
      .csp-scope-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 13px 16px;
        border-radius: 12px;
        background: linear-gradient(135deg, #eff6ff 0%, #f0fdfa 100%);
        border: 1px solid #bfdbfe;
        margin-bottom: 14px;
      }
      .csp-study-list {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
        gap: 12px;
      }
      .csp-study-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        padding: 14px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .csp-study-card.is-here {
        border-color: #2dd4bf;
        box-shadow: 0 0 0 2px rgba(45, 212, 191, 0.16);
      }
      .csp-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        font-weight: 700;
        padding: 2px 8px;
        border-radius: 999px;
      }
      .csp-badge-teal { background: #ccfbf1; color: #0f766e; }
      .csp-badge-blue { background: #dbeafe; color: #1d4ed8; }
      .csp-badge-amber { background: #fef3c7; color: #b45309; }
      .csp-badge-slate { background: #f1f5f9; color: #475569; }
      .csp-portal-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(245px, 1fr));
        gap: 12px;
      }
      .csp-portal-card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 13px;
        padding: 14px 15px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 12px;
      }
      .csp-portal-card.locked {
        background: #f8fafc;
        opacity: 0.86;
      }
      .csp-portal-card.current {
        border-color: #0d9488;
        background: linear-gradient(180deg, #f0fdfa 0%, #ffffff 60%);
      }
      .csp-foot {
        padding: 12px 26px;
        background: #ffffff;
        border-top: 1px solid #e2e8f0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        font-size: 12px;
        color: #64748b;
      }
    `;
    document.head.appendChild(st);
  }

  function ensureModalHost() {
    let backdrop = document.getElementById("cadenceSuiteProfileBackdrop");
    if (backdrop) return backdrop;
    backdrop = document.createElement("div");
    backdrop.id = "cadenceSuiteProfileBackdrop";
    backdrop.className = "csp-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.innerHTML = `<div class="csp-dialog" id="cadenceSuiteProfileDialog"></div>`;
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeProfileModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modalOpen) closeProfileModal();
    });
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function closeProfileModal() {
    modalOpen = false;
    const backdrop = document.getElementById("cadenceSuiteProfileBackdrop");
    if (backdrop) backdrop.classList.remove("open");
  }

  async function openProfileModal(initialTab) {
    injectStyles();
    if (initialTab) activeTab = initialTab;
    const backdrop = ensureModalHost();
    const dialog = document.getElementById("cadenceSuiteProfileDialog");
    modalOpen = true;
    backdrop.classList.add("open");

    dialog.innerHTML = `
      <div style="padding:48px 24px;text-align:center;color:#475569;font-size:14px;font-weight:600;">
        Loading your Cadence Clinical Suite Profile...
      </div>
    `;

    const profile = await fetchSuiteProfile();
    renderModalContents(profile);
  }

  function renderModalContents(profile) {
    const dialog = document.getElementById("cadenceSuiteProfileDialog");
    if (!dialog) return;

    const u = profile.user || {};
    const mods = u.modules || {};
    const isAdmin = Boolean(profile.isAdmin || u.suiteRole === "super_admin");
    const initials = (((u.firstName || "U")[0] || "U") + ((u.lastName || "")[0] || "")).toUpperCase();
    const roleInfo = formatSuiteRoleBadge(u.suiteRole);

    const visiblePortals = PORTAL_CATALOG.filter((p) => !p.adminOnly || isAdmin);
    const enabledPortalCount = visiblePortals.filter((p) => p.alwaysEnabled || isAdmin || Boolean(mods[p.key])).length;
    const studies = profile.studies || [];
    const requestedMods = getRequestedMods();

    let tabBodyHtml = "";

    if (activeTab === "profile") {
      tabBodyHtml = `
        <div class="csp-grid-2">
          <div class="csp-card">
            <h4>👤 My Profile &amp; Organization</h4>
            <p class="csp-card-sub">Your identity across Podium Home, Cadence Admin, and Part 11 audit trails.</p>
            <form id="cspProfileForm">
              <div class="csp-row-2">
                <div class="csp-field">
                  <label for="cspFirstName">First Name</label>
                  <input id="cspFirstName" class="csp-input" type="text" required value="${esc(u.firstName || "")}" />
                </div>
                <div class="csp-field">
                  <label for="cspLastName">Last Name</label>
                  <input id="cspLastName" class="csp-input" type="text" required value="${esc(u.lastName || "")}" />
                </div>
              </div>
              <div class="csp-field">
                <label for="cspJobTitle">Job Title / Functional Role</label>
                <input id="cspJobTitle" class="csp-input" type="text" placeholder="e.g., VP Clinical Operations" value="${esc(u.jobTitle || "")}" />
              </div>
              <div class="csp-field">
                <label>Work Email (Single Sign-On ID)</label>
                <input class="csp-input" type="email" readonly value="${esc(u.email || "")}" />
              </div>
              <div class="csp-field">
                <label>Company / Organization</label>
                <input class="csp-input" type="text" readonly value="${esc(u.companyName || "Cadence Clinical")}" />
              </div>
              <button type="submit" id="cspSaveProfileBtn" class="csp-btn csp-btn-primary" style="width:100%;margin-top:4px;">
                Save Profile Details
              </button>
              <div id="cspProfileMsg" class="csp-msg"></div>
            </form>
          </div>

          <div class="csp-card">
            <h4>🔑 Change Suite Password</h4>
            <p class="csp-card-sub">Updates your single Cadence Clinical password across Podium Home and every enabled Podium portal simultaneously.</p>
            <form id="cspPasswordForm">
              <div class="csp-field">
                <label for="cspCurrentPw">Current Password</label>
                <input id="cspCurrentPw" class="csp-input" type="password" required autocomplete="current-password" placeholder="Enter current password" />
              </div>
              <div class="csp-field">
                <label for="cspNewPw">New Password (8+ characters)</label>
                <input id="cspNewPw" class="csp-input" type="password" required minlength="8" autocomplete="new-password" placeholder="At least 8 characters" />
              </div>
              <div class="csp-field">
                <label for="cspConfirmPw">Confirm New Password</label>
                <input id="cspConfirmPw" class="csp-input" type="password" required minlength="8" autocomplete="new-password" placeholder="Re-enter new password" />
              </div>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#475569;cursor:pointer;margin-bottom:12px;">
                <input type="checkbox" id="cspToggleShowPw" /> Show passwords
              </label>
              <button type="submit" id="cspSavePwBtn" class="csp-btn csp-btn-cobalt" style="width:100%;">
                Update Password Across Suite
              </button>
              <div id="cspPwMsg" class="csp-msg"></div>
            </form>
          </div>
        </div>
      `;
    } else if (activeTab === "studies") {
      const scopeLabel =
        profile.studyScope === "all_suite"
          ? "🛡️ Global Super-Admin Scope — Authorized across all Sponsor, CRO & Suite Studies"
          : profile.studyScope === "all_company"
          ? `🏢 Company-Wide Scope — Authorized for all studies under ${u.companyName || "your organization"}`
          : `🎯 Assigned Study Scope — Authorized for ${studies.length} assigned study workspace(s)`;

      tabBodyHtml = `
        <div class="csp-scope-banner">
          <div>
            <div style="font-size:13px;font-weight:800;color:#0f172a;">${esc(scopeLabel)}</div>
            <div style="font-size:12px;color:#475569;margin-top:2px;">
              Includes central Cadence Admin study assignments (including cross-company CRO / consultant studies) and studies active in ${esc(profile.portal.name)}.
            </div>
          </div>
          <span class="csp-badge csp-badge-blue">${studies.length} ${studies.length === 1 ? "Study" : "Studies"}</span>
        </div>

        ${
          studies.length === 0
            ? `<div class="csp-card" style="text-align:center;padding:28px;">
                 <h4>No Studies Assigned Yet</h4>
                 <p class="csp-card-sub" style="margin-bottom:0;">Ask your Cadence Clinical Administrator to assign studies to your account, or create a new study inside an enabled portal.</p>
               </div>`
            : `<div class="csp-study-list">
                ${studies
                  .map(
                    (s) => `
                  <div class="csp-study-card ${s.activeInCurrentPortal ? "is-here" : ""}">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;">
                      <span style="font-size:13.5px;font-weight:900;color:#0f172a;">🧬 ${esc(s.code)}</span>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;">
                        ${s.phase ? `<span class="csp-badge csp-badge-slate">${esc(s.phase)}</span>` : ""}
                        ${s.crossCompany ? `<span class="csp-badge csp-badge-amber" title="Assigned across companies">Cross-Company</span>` : ""}
                        ${s.activeInCurrentPortal ? `<span class="csp-badge csp-badge-teal">● In ${esc(profile.portal.name)}</span>` : ""}
                      </div>
                    </div>
                    ${s.name ? `<div style="font-size:13px;font-weight:700;color:#1e293b;">${esc(s.name)}</div>` : ""}
                    ${s.indication ? `<div style="font-size:12px;color:#64748b;">${esc(s.indication)}</div>` : ""}
                    <div style="font-size:11.5px;color:#64748b;margin-top:auto;padding-top:6px;border-top:1px solid #f1f5f9;display:flex;justify-content:space-between;gap:8px;">
                      <span>Sponsor: <strong>${esc(s.sponsorName || u.companyName || "Sponsor")}</strong></span>
                      ${s.siteCount ? `<span>${esc(s.siteCount)} sites</span>` : ""}
                    </div>
                  </div>
                `
                  )
                  .join("")}
               </div>`
        }
      `;
    } else if (activeTab === "portals") {
      tabBodyHtml = `
        <div class="csp-scope-banner">
          <div>
            <div style="font-size:13px;font-weight:800;color:#0f172a;">
              ⊞ ${enabledPortalCount} of ${visiblePortals.length} Cadence Clinical Portals Enabled
            </div>
            <div style="font-size:12px;color:#475569;margin-top:2px;">
              Switch to any enabled portal in one click via Single Sign-On — no extra login required.
            </div>
          </div>
          <span class="csp-badge csp-badge-teal">Current: ${esc(profile.portal.name)}</span>
        </div>

        <div class="csp-portal-grid">
          ${visiblePortals
            .map((p) => {
              const isCurrent = p.key === profile.portal.key;
              const isEnabled = Boolean(p.alwaysEnabled || isAdmin || mods[p.key]);
              const isRequested = requestedMods.includes(p.name);
              const href = buildPortalLaunchHref(p, profile);

              return `
                <div class="csp-portal-card ${isCurrent ? "current" : ""} ${!isEnabled ? "locked" : ""}">
                  <div>
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:6px;">
                      <span style="font-size:10.5px;font-weight:800;text-transform:uppercase;letter-spacing:0.05em;color:#64748b;">${esc(p.step)}</span>
                      ${
                        isCurrent
                          ? `<span class="csp-badge csp-badge-teal">● Current Portal</span>`
                          : isEnabled
                          ? `<span class="csp-badge csp-badge-teal">● Enabled</span>`
                          : isRequested
                          ? `<span class="csp-badge csp-badge-amber">✓ Requested</span>`
                          : `<span class="csp-badge csp-badge-slate">🔒 Locked</span>`
                      }
                    </div>
                    <div style="font-size:14.5px;font-weight:800;color:#0f172a;display:flex;align-items:center;gap:6px;">
                      <span>${p.icon}</span><span>${esc(p.name)}</span>
                    </div>
                    <div style="font-size:12px;color:#64748b;margin-top:4px;line-height:1.4;">${esc(p.tagline)}</div>
                  </div>

                  <div>
                    ${
                      isCurrent
                        ? `<button type="button" class="csp-btn csp-btn-outline" style="width:100%;" data-csp-close="1">✓ Active right now</button>`
                        : isEnabled
                        ? `<a href="${esc(href)}" class="csp-btn csp-btn-primary" style="width:100%;box-sizing:border-box;">
                             Open ${esc(p.name)} &nearr;
                           </a>`
                        : isRequested
                        ? `<button type="button" class="csp-btn csp-btn-outline" style="width:100%;" disabled>✓ Access Request Sent</button>`
                        : `<button type="button" class="csp-btn csp-btn-outline" style="width:100%;" data-csp-request-mod="${esc(p.name)}">
                             🔓 Request Access
                           </button>`
                    }
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      `;
    }

    dialog.innerHTML = `
      <div class="csp-hero">
        <div class="csp-hero-top">
          <div class="csp-user-head">
            <div class="csp-avatar-lg">${esc(initials)}</div>
            <div>
              <div class="csp-name-row">
                <h3 class="csp-name">${esc(u.firstName || "")} ${esc(u.lastName || "")}</h3>
                <span class="csp-role-pill ${roleInfo.cls}">${roleInfo.label}</span>
              </div>
              <div class="csp-submeta">
                <span>${esc(u.email || "")}</span>
                <span>&bull;</span>
                <span>${esc(u.companyName || "Cadence Clinical")}</span>
                ${u.jobTitle ? `<span>&bull;</span><span>${esc(u.jobTitle)}</span>` : ""}
              </div>
            </div>
          </div>
          <button type="button" class="csp-close" data-csp-close="1" aria-label="Close">✕</button>
        </div>

        <div class="csp-tabs">
          <button type="button" class="csp-tab ${activeTab === "profile" ? "active" : ""}" data-csp-tab="profile">
            👤 Profile &amp; Password
          </button>
          <button type="button" class="csp-tab ${activeTab === "studies" ? "active" : ""}" data-csp-tab="studies">
            🧬 Assigned Studies (${studies.length})
          </button>
          <button type="button" class="csp-tab ${activeTab === "portals" ? "active" : ""}" data-csp-tab="portals">
            ⊞ My Portals (${enabledPortalCount}/${visiblePortals.length})
          </button>
        </div>
      </div>

      <div class="csp-body">${tabBodyHtml}</div>

      <div class="csp-foot">
        <span>Cadence Clinical Single Sign-On &bull; Viewing from <strong>${esc(profile.portal.name)}</strong></span>
        <button type="button" class="csp-btn csp-btn-outline" style="padding:6px 12px;font-size:12px;" data-csp-close="1">Close</button>
      </div>
    `;

    dialog.querySelectorAll("[data-csp-close]").forEach((btn) => {
      btn.addEventListener("click", closeProfileModal);
    });
    dialog.querySelectorAll("[data-csp-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeTab = btn.getAttribute("data-csp-tab") || "profile";
        renderModalContents(profile);
      });
    });

    const profileForm = dialog.querySelector("#cspProfileForm");
    if (profileForm) {
      profileForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const firstName = dialog.querySelector("#cspFirstName").value.trim();
        const lastName = dialog.querySelector("#cspLastName").value.trim();
        const jobTitle = dialog.querySelector("#cspJobTitle").value.trim();
        const btn = dialog.querySelector("#cspSaveProfileBtn");
        const msg = dialog.querySelector("#cspProfileMsg");
        msg.className = "csp-msg";
        btn.disabled = true;
        btn.textContent = "Saving profile...";

        try {
          const isSameOriginAdmin = window.location.origin === CADENCE_ADMIN_URL;
          const endpoint = isSameOriginAdmin ? "/api/auth/profile" : `${CADENCE_ADMIN_URL}/api/auth/profile`;
          if (profile.token || profile.portal.key === "admin") {
            const resp = await fetch(endpoint, {
              method: "POST",
              credentials: isSameOriginAdmin ? "same-origin" : "omit",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "update_profile",
                token: profile.token,
                firstName,
                lastName,
                jobTitle,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok) throw new Error(data.error || "Could not update profile.");
            if (data.user) profile.user = data.user;
            if (data.launchUrls) profile.launchUrls = data.launchUrls;
          } else {
            profile.user.firstName = firstName;
            profile.user.lastName = lastName;
            profile.user.jobTitle = jobTitle;
          }

          if (profile.portal.key !== "home" && profile.portal.key !== "admin" && window.location.protocol !== "file:") {
            fetch("/api/auth/sync-local-profile", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ firstName, lastName, jobTitle }),
            }).catch(() => {});
          }

          updateHostDomUserLabels(firstName, lastName);
          renderModalContents(profile);
          const refreshedMsg = dialog.querySelector("#cspProfileMsg");
          if (refreshedMsg) {
            refreshedMsg.className = "csp-msg ok";
            refreshedMsg.textContent = "✓ Profile details updated across Cadence Clinical.";
          }
        } catch (err) {
          msg.className = "csp-msg err";
          msg.textContent = err.message || "Failed to update profile.";
        } finally {
          btn.disabled = false;
          btn.textContent = "Save Profile Details";
        }
      });
    }

    const pwForm = dialog.querySelector("#cspPasswordForm");
    if (pwForm) {
      const toggleCb = dialog.querySelector("#cspToggleShowPw");
      if (toggleCb) {
        toggleCb.addEventListener("change", () => {
          const t = toggleCb.checked ? "text" : "password";
          ["#cspCurrentPw", "#cspNewPw", "#cspConfirmPw"].forEach((sel) => {
            const el = dialog.querySelector(sel);
            if (el) el.type = t;
          });
        });
      }

      pwForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const currentPassword = dialog.querySelector("#cspCurrentPw").value;
        const newPassword = dialog.querySelector("#cspNewPw").value;
        const confirmPassword = dialog.querySelector("#cspConfirmPw").value;
        const btn = dialog.querySelector("#cspSavePwBtn");
        const msg = dialog.querySelector("#cspPwMsg");
        msg.className = "csp-msg";

        if (newPassword.length < 8) {
          msg.className = "csp-msg err";
          msg.textContent = "New password must be at least 8 characters.";
          return;
        }
        if (newPassword !== confirmPassword) {
          msg.className = "csp-msg err";
          msg.textContent = "New password and confirmation do not match.";
          return;
        }

        btn.disabled = true;
        btn.textContent = "Updating suite password...";

        try {
          let updatedCentrally = false;
          const isSameOriginAdmin = window.location.origin === CADENCE_ADMIN_URL;
          const endpoint = isSameOriginAdmin ? "/api/auth/profile" : `${CADENCE_ADMIN_URL}/api/auth/profile`;

          if (profile.token || profile.portal.key === "admin") {
            const resp = await fetch(endpoint, {
              method: "POST",
              credentials: isSameOriginAdmin ? "same-origin" : "omit",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                action: "change_password",
                token: profile.token,
                currentPassword,
                newPassword,
              }),
            });
            const data = await resp.json().catch(() => ({}));
            if (resp.ok) {
              updatedCentrally = true;
            } else if (resp.status !== 404) {
              throw new Error(data.error || "Could not verify current password.");
            }
          }

          if (profile.portal.key !== "home" && profile.portal.key !== "admin" && window.location.protocol !== "file:") {
            if (updatedCentrally) {
              await fetch("/api/auth/sync-local-profile", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ newPassword }),
              }).catch(() => {});
            } else if (profile.portal.key === "activate") {
              const localResp = await fetch("/api/auth/change-password", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ currentPassword, newPassword }),
              });
              const ld = await localResp.json().catch(() => ({}));
              if (!localResp.ok) throw new Error(ld.error || "Could not update password.");
            }
          }

          pwForm.reset();
          msg.className = "csp-msg ok";
          msg.textContent = "✓ Your password has been updated across all Cadence Clinical portals.";
        } catch (err) {
          msg.className = "csp-msg err";
          msg.textContent = err.message || "Password update failed.";
        } finally {
          btn.disabled = false;
          btn.textContent = "Update Password Across Suite";
        }
      });
    }

    dialog.querySelectorAll("[data-csp-request-mod]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const modName = btn.getAttribute("data-csp-request-mod");
        btn.disabled = true;
        btn.textContent = "Sending request...";
        try {
          await fetch(`${CADENCE_ADMIN_URL}/api/public/access-request`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              fullName: `${u.firstName || ""} ${u.lastName || ""}`.trim(),
              email: u.email || "",
              organization: u.companyName || "Cadence Clinical User",
              roleTitle: (u.jobTitle || "Suite Member") + " (Profile Portal Request)",
              requestedProduct: modName,
              requestType: `Module Access Request (from ${profile.portal.name} Profile)`,
              message: `Authenticated user requesting ${modName} activation from My Profile.`,
            }),
          }).catch(() => {});
          markModRequested(modName);
          renderModalContents(profile);
        } catch (_e) {
          btn.disabled = false;
          btn.textContent = "🔓 Request Access";
        }
      });
    });
  }

  function updateHostDomUserLabels(firstName, lastName) {
    const full = `${firstName} ${lastName}`.trim();
    const initials = (((firstName || "U")[0] || "U") + ((lastName || "")[0] || "")).toUpperCase();
    ["user-name", "userNameDisplay", "userName", "userDisplayName", "userDropdownFullName", "admin-name"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = full;
    });
    ["user-avatar", "userAvatar", "userAvatarInitials", "admin-avatar", "cspTopAvatarBadge"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = initials;
    });
  }

  function readVisibleInitials() {
    const av =
      document.getElementById("user-avatar") ||
      document.getElementById("userAvatar") ||
      document.getElementById("userAvatarInitials") ||
      document.getElementById("admin-avatar");
    if (av && av.textContent.trim()) return av.textContent.trim().slice(0, 2).toUpperCase();
    if (cachedProfile && cachedProfile.user) {
      const u = cachedProfile.user;
      return (((u.firstName || "U")[0] || "U") + ((u.lastName || "")[0] || "")).toUpperCase();
    }
    return "ME";
  }

  function createTopProfileButton(isDark) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "cspTopProfileBtn";
    btn.className = "csp-top-trigger" + (isDark ? " csp-dark-nav" : "");
    btn.title = "View My Profile, Change Password, Assigned Studies & Portals";
    btn.innerHTML = `<span class="csp-top-avatar" id="cspTopAvatarBadge">${esc(readVisibleInitials())}</span><span>My Profile</span>`;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openProfileModal("profile");
    });
    return btn;
  }

  function mountTriggers() {
    injectStyles();
    const portal = detectCurrentPortal();

    const sidebarCard = document.querySelector(".user-row, .user-chip-row, .sidebar-user, .admin-user-row");
    if (sidebarCard && !sidebarCard.dataset.cspBound) {
      sidebarCard.dataset.cspBound = "1";
      sidebarCard.classList.add("csp-sidebar-clickable");
      sidebarCard.title = "Click to open My Profile, Change Password, Assigned Studies & Portals";
      sidebarCard.addEventListener("click", (e) => {
        if (e.target.closest("button, a")) return;
        openProfileModal("profile");
      });

      const logoutBtn = sidebarCard.querySelector("#btn-logout, #btnLogout");
      if (logoutBtn && !sidebarCard.querySelector(".csp-side-profile-btn")) {
        const pBtn = document.createElement("button");
        pBtn.type = "button";
        pBtn.className = "csp-side-profile-btn";
        pBtn.textContent = "Profile";
        pBtn.title = "Open My Profile, Change Password, Studies & Portals";
        pBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openProfileModal("profile");
        });
        logoutBtn.parentNode.insertBefore(pBtn, logoutBtn);
      }
    }

    if (portal.key === "activate") {
      const dd = document.getElementById("userDropdown");
      if (dd && !document.getElementById("cspActivateProfileItem")) {
        const head = dd.querySelector(".user-dropdown-head");
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "user-dropdown-item";
        btn.id = "cspActivateProfileItem";
        btn.style.fontWeight = "700";
        btn.textContent = "👤 My Profile, Studies & Portals";
        btn.addEventListener("click", () => {
          dd.classList.remove("open");
          openProfileModal("profile");
        });
        if (head && head.nextSibling) dd.insertBefore(btn, head.nextSibling);
        else dd.prepend(btn);
      }
      const pwBtn = document.getElementById("btnChangePassword");
      if (pwBtn && !pwBtn.dataset.cspPwIntercept) {
        pwBtn.dataset.cspPwIntercept = "1";
        pwBtn.addEventListener(
          "click",
          (e) => {
            e.preventDefault();
            e.stopImmediatePropagation();
            document.getElementById("userDropdown")?.classList.remove("open");
            openProfileModal("profile");
            setTimeout(() => document.getElementById("cspCurrentPw")?.focus(), 180);
          },
          true
        );
      }
      return;
    }

    if (portal.key === "home") {
      const nav = document.getElementById("wsNavUserActions");
      if (nav && nav.querySelector("#wsSignOutBtn") && !nav.querySelector("#cspTopProfileBtn")) {
        nav.insertBefore(createTopProfileButton(true), nav.querySelector("#wsSignOutBtn"));
      }
      return;
    }

    if (document.getElementById("cspTopProfileBtn")) {
      const badge = document.getElementById("cspTopAvatarBadge");
      const nextInit = readVisibleInitials();
      if (badge && badge.textContent !== nextInit) {
        badge.textContent = nextInit;
      }
      return;
    }

    let host =
      document.querySelector("#sdr-topbar .topbar-flex > div:last-child") ||
      document.querySelector("#protocol-topbar .topbar-metrics") ||
      document.querySelector(".topbar-actions") ||
      document.querySelector(".topbar-right");

    if (host) {
      host.appendChild(createTopProfileButton(false));
      return;
    }

    const adminTop = document.getElementById("kpi-topbar");
    if (adminTop && adminTop.children.length > 0) {
      const bar = document.createElement("div");
      bar.style.cssText = "display:flex;justify-content:flex-end;margin-bottom:10px;";
      bar.appendChild(createTopProfileButton(false));
      adminTop.prepend(bar);
    }
  }

  document.addEventListener(
    "click",
    (e) => {
      if (!cachedHomeHubUrl || !e.target || !e.target.closest) return;
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (/^https:\/\/(www\.)?cadenceclinical\.com\/workspace\.html/i.test(href) && href.indexOf("hub=") === -1) {
        a.href = cachedHomeHubUrl;
      }
    },
    true
  );

  function bootSuiteProfile() {
    let mountTimer = null;
    let obs = null;

    function safeMount() {
      mountTimer = null;
      if (obs) obs.disconnect();
      try {
        mountTriggers();
      } finally {
        if (obs && document.body) {
          obs.observe(document.body, { childList: true, subtree: true });
        }
      }
    }

    obs = new MutationObserver(() => {
      if (mountTimer !== null) return;
      mountTimer = setTimeout(safeMount, 80);
    });

    safeMount();

    setTimeout(() => {
      resolveAuthContext()
        .then((ctx) => {
          if (ctx.token || ctx.portal.key === "admin") {
            return fetchSuiteProfile();
          }
          return null;
        })
        .catch(() => {});
    }, 900);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootSuiteProfile);
  } else {
    bootSuiteProfile();
  }

  window.CADENCE_SUITE_PROFILE = {
    open: openProfileModal,
    close: closeProfileModal,
    refresh: fetchSuiteProfile,
  };
})();
