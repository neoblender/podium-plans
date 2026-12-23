/* ============================================================================
 * Podium Plans & Manuals — Dual-Mode Cloud + Local Demo API & Part 11 Client
 * ============================================================================ */
(function () {
  const LS_STUDIES = "podium_plans_studies_v1";
  const LS_CUSTOM_TEMPLATES = "podium_plans_custom_templates_v1";
  const LS_AUDIT_SIGS = "podium_plans_part11_sigs_v1";
  const CADENCE_ADMIN_URL = "https://cadenceclinical-admin.netlify.app";

  const state = {
    mode: "local",
    user: null,
    peerSsoToken: "",
    needsSetup: false,
    envStatus: { aiConfigured: false },
  };

  function decorateSuiteUrl(rawUrl) {
    if (!state.peerSsoToken || !rawUrl) return rawUrl;
    try {
      const u = new URL(rawUrl);
      if (/\.netlify\.app$/i.test(u.hostname) && !u.searchParams.has("sso")) {
        u.searchParams.set("sso", state.peerSsoToken);
        return u.toString();
      }
    } catch (_e) {}
    return rawUrl;
  }

  if (typeof document !== "undefined") {
    document.addEventListener("click", (e) => {
      if (!state.peerSsoToken || !e.target || !e.target.closest) return;
      const a = e.target.closest("a[href]");
      if (!a) return;
      const href = a.getAttribute("href") || "";
      if (/^https:\/\/(podium-[a-z0-9-]+|sitepulse-ssu)\.netlify\.app/i.test(href)) {
        a.href = decorateSuiteUrl(href);
      }
    }, true);
  }

  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  async function sha256Hex(text) {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const hashBuf = await crypto.subtle.digest("SHA-256", data);
      return Array.from(new Uint8Array(hashBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    }
    // Fallback deterministic FNV-style 64-char hex for non-subtle contexts
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    const base = (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
    return base.repeat(4);
  }

  function loadLocalStudies() {
    try {
      const raw = localStorage.getItem(LS_STUDIES);
      if (raw) {
        const p = JSON.parse(raw);
        if (Array.isArray(p) && p.length > 0) {
          if (!p.some((s) => s.code === "CRD-405") && Array.isArray(window.PPM_SAMPLES)) {
            const crd = window.PPM_SAMPLES.find((s) => s.code === "CRD-405");
            if (crd) { p.push(clone(crd)); saveLocalStudies(p); }
          }
          return p;
        }
      }
    } catch (_e) { /* ignore */ }
    const seed = clone(window.PPM_SAMPLES || []);
    saveLocalStudies(seed);
    return seed;
  }

  function saveLocalStudies(list) {
    try { localStorage.setItem(LS_STUDIES, JSON.stringify(list)); } catch (_e) { /* ignore */ }
  }

  function loadCustomTemplates() {
    try {
      const raw = localStorage.getItem(LS_CUSTOM_TEMPLATES);
      if (raw) return JSON.parse(raw) || [];
    } catch (_e) { /* ignore */ }
    return [];
  }

  function saveCustomTemplateLocal(tpl) {
    const list = loadCustomTemplates();
    const idx = list.findIndex((x) => x.id === tpl.id);
    if (idx >= 0) list[idx] = clone(tpl);
    else list.unshift(clone(tpl));
    try { localStorage.setItem(LS_CUSTOM_TEMPLATES, JSON.stringify(list)); } catch (_e) { /* ignore */ }
    return list;
  }

  async function checkSession() {
    try {
      const res = await fetch("/api/auth/me", { credentials: "include" });
      const ct = res.headers.get("content-type") || "";
      if (!ct.includes("application/json")) throw new Error("Not cloud");
      const data = await res.json();
      state.mode = "cloud";
      state.user = data.user || null;
      if (data.peerSsoToken) state.peerSsoToken = data.peerSsoToken;
      state.needsSetup = Boolean(data.needsSetup);
      state.envStatus = data.envStatus || { aiConfigured: false };
      return { mode: "cloud", user: state.user, needsSetup: state.needsSetup, envStatus: state.envStatus };
    } catch (_err) {
      state.mode = "local";
      state.user = {
        id: "demo-author-1",
        email: "plans@cadenceclinical.com",
        firstName: "David",
        lastName: "Nader",
        role: "admin",
        functionalTitle: "VP Clinical Operations & Quality",
        organization: "Cadence Clinical",
        allowedStudyIds: null,
      };
      return { mode: "local", user: state.user, needsSetup: false, envStatus: state.envStatus };
    }
  }

  async function exchangeSso(ssoToken) {
    const res = await fetch("/api/auth/sso-exchange", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ssoToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "SSO sign-in failed.");
    state.mode = "cloud";
    state.user = data.user;
    if (data.peerSsoToken) state.peerSsoToken = data.peerSsoToken;
    return data.user;
  }

  async function setupAdmin(payload) {
    const res = await fetch("/api/auth/setup", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Setup failed.");
    state.user = data.user;
    state.needsSetup = false;
    return data.user;
  }

  async function login(email, password) {
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Sign in failed.");
    state.user = data.user;
    if (data.peerSsoToken) state.peerSsoToken = data.peerSsoToken;
    return data.user;
  }

  async function logout() {
    if (state.mode === "cloud") {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
    }
    state.user = null;
  }

  async function listStudies() {
    if (state.mode !== "cloud") return loadLocalStudies();
    const res = await fetch("/api/studies", { credentials: "include" });
    if (!res.ok) throw new Error("Failed to load study plans.");
    const data = await res.json();
    const list = Array.isArray(data.studies) ? data.studies : [];
    const samples = clone(window.PPM_SAMPLES || []);
    if (list.length === 0 && samples.length > 0) {
      await fetch("/api/studies?insertOnly=1", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ studies: samples }),
      }).catch(() => {});
      const after = await fetch("/api/studies", { credentials: "include" }).then((r) => r.ok ? r.json() : null).catch(() => null);
      if (after && Array.isArray(after.studies) && after.studies.length > 0) return after.studies;
    } else {
      const crdSample = samples.find((s) => s.code === "CRD-405");
      if (crdSample && !list.some((s) => String(s.code || "").toUpperCase() === "CRD-405")) {
        await fetch("/api/studies?insertOnly=1", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ studies: [crdSample] }),
        }).catch(() => {});
        const refreshed = await fetch("/api/studies", { credentials: "include" }).then((r) => r.ok ? r.json() : null).catch(() => null);
        if (refreshed && Array.isArray(refreshed.studies)) return refreshed.studies;
      }
    }
    return list;
  }

  async function saveStudy(study) {
    const localList = loadLocalStudies();
    const idx = localList.findIndex((s) => s.id === study.id);
    if (idx >= 0) localList[idx] = clone(study);
    else localList.unshift(clone(study));
    saveLocalStudies(localList);

    if (state.mode === "cloud" && state.user && state.user.role !== "read_only") {
      const res = await fetch(`/api/studies/${encodeURIComponent(study.id)}`, {
        method: "PUT",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(study),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Cloud save failed.");
      }
    }
    return study;
  }

  async function listCustomTemplates() {
    if (state.mode !== "cloud") return loadCustomTemplates();
    try {
      const res = await fetch("/api/templates", { credentials: "include" });
      if (!res.ok) return loadCustomTemplates();
      const data = await res.json();
      return Array.isArray(data.templates) ? data.templates : [];
    } catch (_e) {
      return loadCustomTemplates();
    }
  }

  async function saveCustomTemplate(tpl) {
    saveCustomTemplateLocal(tpl);
    if (state.mode === "cloud") {
      await fetch("/api/templates", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(tpl),
      }).catch(() => {});
    }
    return tpl;
  }

  async function executePart11Signature(payload) {
    if (state.mode === "cloud") {
      const res = await fetch("/api/sign", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Electronic signature authentication failed.");
      return data.signature;
    }

    // Local preview 21 CFR §11.200 simulation: enforce non-empty email + >=4-char password challenge
    const email = String(payload.email || "").trim();
    const pw = String(payload.password || "");
    if (!email || pw.length < 4) {
      throw new Error("21 CFR §11.200 requires Email ID + Password re-authentication (min 4 chars in Local Preview).");
    }
    const sig = {
      id: "sig_local_" + Date.now().toString(36),
      printedName: payload.printedName || `${state.user?.firstName || "Approver"} ${state.user?.lastName || ""}`.trim(),
      email,
      role: payload.signerRole || "Functional Approver",
      meaning: payload.signatureMeaning || "Technical & GCP Approval",
      planVersion: payload.planVersion || "1.0",
      docSha256: payload.docSha256,
      authMethod: "Dual-Component Email + Password Re-Authentication (21 CFR 11.200)",
      signedAtUtc: new Date().toISOString(),
    };
    try {
      const prev = JSON.parse(localStorage.getItem(LS_AUDIT_SIGS) || "[]");
      prev.push({ ...sig, studyId: payload.studyId, planId: payload.planId });
      localStorage.setItem(LS_AUDIT_SIGS, JSON.stringify(prev));
    } catch (_e) { /* ignore */ }
    return sig;
  }

  async function runAiAdvisorStream(mode, payload, callbacks) {
    const onStatus = (callbacks && callbacks.onStatus) || function () {};
    const onDelta = (callbacks && callbacks.onDelta) || function () {};
    if (state.mode !== "cloud") return { aiPowered: false, fallback: true };

    try {
      const res = await fetch("/api/ai/advisor", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode, payload }),
      });
      if (!res.ok || !res.body) return { aiPowered: false, fallback: true };
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let finalResult = null;
      let streamedText = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() || "";
        for (const chunk of parts) {
          const line = chunk.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          try {
            const evt = JSON.parse(line.slice(6));
            if (evt.type === "status") onStatus(evt.message || "Analyzing...");
            else if (evt.type === "delta" && evt.text) {
              streamedText += evt.text;
              onDelta(evt.text, streamedText);
            } else if (evt.type === "result") {
              finalResult = { aiPowered: true, result: evt.result };
            } else if (evt.type === "fallback" || evt.type === "error") {
              return { aiPowered: false, fallback: true, reason: evt.reason || evt.error };
            }
          } catch (_e) { /* ignore */ }
        }
      }
      if (mode === "ask") return { aiPowered: Boolean(streamedText), text: streamedText };
      return finalResult || { aiPowered: false, fallback: true };
    } catch (_err) {
      return { aiPowered: false, fallback: true };
    }
  }

  async function sendSupportMessage(subject, message, studyCode) {
    const u = state.user || {};
    const res = await fetch(`${CADENCE_ADMIN_URL}/api/public/message`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: `${u.firstName || "Plans"} ${u.lastName || "User"}`.trim(),
        email: u.email || "user@sponsor.com",
        organization: u.organization || "Sponsor Team",
        sourceModule: "Podium Plans & Manuals",
        subject: subject || `Plans & Manuals Inquiry — ${studyCode || ""}`,
        message,
      }),
    });
    if (!res.ok) throw new Error("Unable to reach Cadence Support Inbox.");
    return res.json();
  }

  window.PPM_API = {
    state,
    getPeerSsoToken: () => state.peerSsoToken,
    decorateSuiteUrl,
    CADENCE_ADMIN_URL,
    sha256Hex,
    checkSession,
    exchangeSso,
    setupAdmin,
    login,
    logout,
    listStudies,
    saveStudy,
    listCustomTemplates,
    saveCustomTemplate,
    executePart11Signature,
    runAiAdvisorStream,
    sendSupportMessage,
  };
})();
