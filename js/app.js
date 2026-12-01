/* ============================================================================
 * Podium Plans & Manuals — Main Application Controller
 * Views:
 *   1. portfolio  — 19-Plan Study Portfolio, Custom Plans & Template Library
 *   2. editor     — Plan Authoring Studio + Source/Compliance Tailoring + .docx
 *   3. adjudicate — Forced-Decision & .docx Margin Comment Adjudication
 *   4. advisor_qc — PhD GCP Advisor (ICH E6 R3 / 21 CFR) & Technical Writing QC
 *   5. approval   — Per-Plan Approver Matrix, Dual-Mode Part 11 Sign-Off & Export
 * ============================================================================ */
(function () {
  const appState = {
    studies: [],
    customTemplates: [],
    activeStudyId: "",
    activePlanId: "",
    activeView: "portfolio",
    categoryFilter: "ALL",
  };

  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function uid(prefix) {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function showToast(msg) {
    const host = document.getElementById("toastHost");
    if (!host) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => el.remove(), 3900);
  }

  function setAiBanner(visible, text) {
    const b = document.getElementById("aiStatusBanner");
    const t = document.getElementById("aiStatusText");
    if (!b || !t) return;
    if (visible) {
      t.textContent = text || "Claude Opus 5.5 PhD GCP Advisor is analyzing...";
      b.classList.remove("hidden");
    } else {
      b.classList.add("hidden");
    }
  }

  function openModal(title, html) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = html;
    document.getElementById("modalBackdrop").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("modalBackdrop").classList.add("hidden");
  }

  function getActiveStudy() {
    return appState.studies.find((s) => s.id === appState.activeStudyId) || appState.studies[0] || null;
  }

  function getActivePlan() {
    const st = getActiveStudy();
    if (!st || !Array.isArray(st.plans)) return null;
    return st.plans.find((p) => p.id === appState.activePlanId) || st.plans[0] || null;
  }

  function statusBadgeHtml(status) {
    const s = String(status || "Draft");
    if (s === "Effective") return `<span class="status-pill st-effective">✓ Effective</span>`;
    if (s === "Out for Signature") return `<span class="status-pill st-signing">🔏 Out for Signature</span>`;
    if (s === "In Adjudication") return `<span class="status-pill st-adjudicate">⚖️ In Adjudication</span>`;
    if (s === "QC Passed" || s === "Customized Draft") return `<span class="status-pill st-custom">✨ ${esc(s)}</span>`;
    return `<span class="status-pill st-draft">${esc(s)}</span>`;
  }

  function logAudit(plan, action) {
    const u = window.PPM_API.state.user || {};
    const actor = `${u.firstName || "User"} ${u.lastName || ""}`.trim();
    plan.auditTrail = plan.auditTrail || [];
    plan.auditTrail.unshift({
      timestamp: new Date().toISOString(),
      actor,
      action,
    });
  }

  async function persistStudy(toastMsg) {
    const st = getActiveStudy();
    if (!st) return;
    await window.PPM_API.saveStudy(st);
    renderShellMeta();
    if (toastMsg) showToast(toastMsg);
  }

  function serializePlanForHash(st, plan) {
    return JSON.stringify({
      studyCode: st.code,
      planCode: plan.code,
      planTitle: plan.title,
      version: plan.version,
      intro: plan.intro,
      sections: plan.sections,
    });
  }

  function countBracketPlaceholders(plan) {
    const raw = JSON.stringify({ intro: plan.intro, sections: plan.sections });
    const matches = raw.match(/\[(Protocol|Source|Decision|date|name|version|role|organization|contact|country)[^\]]*\]/gi);
    return matches ? matches.length : 0;
  }

  function extractDecisionTokensFromPlan(plan) {
    const found = [];
    const rx = /\[Decision:\s*([^\]]+)\]/gi;
    (plan.sections || []).forEach((sec) => {
      const scanText = (txt) => {
        let m;
        while ((m = rx.exec(txt)) !== null) {
          found.push({ section: sec.heading, prompt: m[1].trim(), rawToken: m[0] });
        }
      };
      (sec.blocks || []).forEach((b) => {
        if (b.type === "table") {
          (b.rows || []).forEach((r) => r.forEach((c) => scanText(c)));
        } else {
          scanText(b.text || "");
        }
      });
    });
    return found;
  }

  // ==========================================================================
  // INGEST .compliance.json (PODIUM COMPLIANCE) OR .usdm.json (PODIUM SOURCE)
  // ==========================================================================
  function decodeBase64UrlJson(b64) {
    const norm = b64.replace(/-/g, "+").replace(/_/g, "/");
    const pad = norm + "=".repeat((4 - (norm.length % 4)) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  async function ingestUpstreamJson(pkg) {
    // Case A: Podium Compliance (.compliance.json)
    if (pkg && (pkg.schema === "cadence.podium.compliance.v1" || Array.isArray(pkg.planDirectives))) {
      const cStudy = pkg.study || {};
      const code = String(cStudy.code || "NEW-STUDY").trim();
      let target = appState.studies.find((s) => s.code.toUpperCase() === code.toUpperCase());

      if (!target) {
        const lib = window.PPM_LIBRARY || [];
        const ctx = {
          code,
          acronym: cStudy.acronym || "",
          officialTitle: cStudy.indication || `${code} Clinical Study`,
          sponsor: cStudy.sponsor || "Sponsor",
          phase: cStudy.phase || "Phase II/III",
          protocolVersion: cStudy.sourceSync?.protocolVersion || "Protocol v1.0",
          protocolDate: new Date().toISOString().slice(0, 10),
          ibVersion: cStudy.sourceSync?.ibVersion || "IB v1.0",
          ibHeadline: (cStudy.sourceSync?.ibSafetyHighlights || [])[0] || "Synced from Podium Source & Compliance",
          randomizationRatio: "Per Protocol",
          imagingSchedule: "Per Protocol SoA",
          plannedCountries: cStudy.plannedCountries || 5,
          plannedSites: cStudy.plannedSites || 40,
          plannedEnrollment: cStudy.plannedEnrollment || 180,
          ctqSummary: (pkg.ctqFactors || []).map((c) => c.factor).slice(0, 4).join("; "),
          defaultLeadName: "Clinical Operations Lead",
          defaultLeadEmail: "clinops@sponsor.com",
          defaultMedName: "Medical Monitor",
          defaultMedEmail: "medical@sponsor.com",
        };
        target = {
          id: `ppm_${code.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`,
          code,
          acronym: ctx.acronym,
          sponsor: ctx.sponsor,
          phase: ctx.phase,
          indication: ctx.officialTitle,
          sourceConnection: { protocolVersion: ctx.protocolVersion, ibVersion: ctx.ibVersion, usdmSynced: true },
          complianceConnection: {
            complianceSynced: true,
            ctqCount: (pkg.ctqFactors || []).length,
            highRactCount: (pkg.ractRows || []).filter((r) => (r.impact || 1) * (r.likelihood || 1) * (r.detectability || 1) >= 15).length,
            qtlCount: (pkg.qtls || []).length,
            kriCount: (pkg.kris || []).length,
            directivesSummary: pkg.executiveSummary || "Synced from Podium Compliance",
            ctqFactors: (pkg.ctqFactors || []).map((c) => c.factor),
          },
          plans: lib.map((tpl) => window.PPM_HYDRATE_HELPER.hydratePlanFromTemplate(tpl, ctx, {})),
        };
        appState.studies.unshift(target);
      } else {
        target.complianceConnection = {
          complianceSynced: true,
          ctqCount: (pkg.ctqFactors || []).length,
          highRactCount: (pkg.ractRows || []).filter((r) => (r.impact || 1) * (r.likelihood || 1) * (r.detectability || 1) >= 15).length,
          qtlCount: (pkg.qtls || []).length,
          kriCount: (pkg.kris || []).length,
          directivesSummary: pkg.executiveSummary || target.complianceConnection?.directivesSummary || "",
          ctqFactors: (pkg.ctqFactors || []).map((c) => c.factor),
        };
      }

      // Inject each Plan Directive from Podium Compliance into matching plans!
      (pkg.planDirectives || []).forEach((dir) => {
        const pName = String(dir.planName || "").toLowerCase();
        target.plans.forEach((pl) => {
          if (
            !pl.lockedForSigning &&
            (pName.includes(pl.title.toLowerCase().split(" ")[0]) || pl.title.toLowerCase().includes(pName.split("(")[0].trim()))
          ) {
            pl.customizedFromCompliance = true;
            if (pl.status === "Draft") pl.status = "Customized Draft";
            const targetSec = pl.sections[3] || pl.sections[0];
            if (targetSec) {
              targetSec.blocks = (targetSec.blocks || []).filter((b) => b.type !== "callout");
              targetSec.blocks.unshift({
                type: "callout",
                text: `⚖️ PODIUM COMPLIANCE DIRECTIVE (${dir.riskTier}): ${dir.sdvSdrRule} ${dir.keyControls || ""}`.trim(),
              });
            }
            logAudit(pl, `Auto-customized with Podium Compliance risk-proportionate directive (${dir.riskTier}).`);
          }
        });
      });

      appState.activeStudyId = target.id;
      appState.activePlanId = target.plans[0]?.id || "";
      await window.PPM_API.saveStudy(target);
      showToast(`Synced ${code} CtQs, RACT & Plan Directives from Podium Compliance!`);
      return;
    }

    // Case B: Podium Source (.usdm.json)
    if (pkg && pkg.study) {
      const usdm = pkg.study;
      const ver = (usdm.versions && usdm.versions[0]) || {};
      const code = String(usdm.name || "USDM-STUDY").trim();
      let target = appState.studies.find((s) => s.code.toUpperCase() === code.toUpperCase());
      if (target) {
        target.sourceConnection = {
          protocolVersion: ver.versionIdentifier || "Protocol v1.0",
          ibVersion: ver.ibVersionIdentifier || "IB v1.0",
          usdmSynced: true,
        };
        appState.activeStudyId = target.id;
        await window.PPM_API.saveStudy(target);
        showToast(`Updated ${code} Protocol & IB metadata from Podium Source USDM v3.0!`);
      } else {
        await ingestUpstreamJson({
          schema: "cadence.podium.compliance.v1",
          study: {
            code,
            acronym: usdm.acronym || "",
            sponsor: ver.sponsor || "Sponsor",
            phase: ver.studyPhase || "Phase II",
            indication: usdm.officialTitle || code,
            sourceSync: { protocolVersion: ver.versionIdentifier || "v1.0", ibVersion: ver.ibVersionIdentifier || "IB v1.0" },
          },
          ctqFactors: [],
          ractRows: [],
          qtls: [],
          kris: [],
          planDirectives: [],
        });
      }
    }
  }

  // ==========================================================================
  // SHELL HEADER, SIDEBAR & KPI STRIP
  // ==========================================================================
  function renderShellMeta() {
    const st = getActiveStudy();
    if (!st) return;
    if (!appState.activePlanId || !st.plans.some((p) => p.id === appState.activePlanId)) {
      appState.activePlanId = st.plans[0]?.id || "";
    }
    const activePlan = getActivePlan();

    // Study & Plan selects
    document.getElementById("studySelect").innerHTML = appState.studies
      .map((s) => `<option value="${esc(s.id)}" ${s.id === st.id ? "selected" : ""}>${esc(s.code)} · ${esc(s.acronym || s.phase)}</option>`)
      .join("");

    document.getElementById("planSelect").innerHTML = (st.plans || [])
      .map((p) => `<option value="${esc(p.id)}" ${activePlan && p.id === activePlan.id ? "selected" : ""}>[${esc(p.code)}] ${esc(p.title)}</option>`)
      .join("");

    document.getElementById("upstreamSyncBadges").innerHTML = `
      <span class="up-chip">🗄️ ${esc(st.sourceConnection?.protocolVersion || "Protocol")} + ${esc(st.sourceConnection?.ibVersion || "IB")}</span>
      <span class="up-chip">⚖️ ${esc(st.complianceConnection?.ctqCount || 0)} CtQs · ${esc(st.complianceConnection?.qtlCount || 0)} QTLs</span>
    `;

    document.getElementById("hdrPhase").textContent = st.phase || "Clinical Study";
    document.getElementById("hdrTitle").textContent = `${st.code}${st.acronym ? " · " + st.acronym : ""}`;
    document.getElementById("hdrSponsor").textContent = st.sponsor || "Sponsor";
    document.getElementById("hdrSubtitle").textContent = activePlan
      ? `Focused Document: [${activePlan.code}] ${activePlan.title} (v${activePlan.version} · DIA eTMF ${activePlan.etmfArtifact || "01.01"})`
      : st.indication || "";

    const plans = st.plans || [];
    const effectiveCnt = plans.filter((p) => p.status === "Effective").length;
    const signingCnt = plans.filter((p) => p.status === "Out for Signature").length;
    const customizedCnt = plans.filter((p) => p.customizedFromCompliance || p.status !== "Draft").length;
    const openDecisionsPlan = activePlan
      ? (activePlan.decisionsAndComments || []).filter((d) => d.status !== "resolved").length
      : 0;
    const signedCount = activePlan ? (activePlan.approvers || []).filter((a) => a.signed).length : 0;
    const totalAppCount = activePlan ? (activePlan.approvers || []).length : 0;

    document.getElementById("badgePortfolio").textContent = String(plans.length);
    document.getElementById("badgeOpenItems").textContent = String(openDecisionsPlan);
    document.getElementById("badgeSignStatus").textContent = `${signedCount}/${totalAppCount}`;

    document.getElementById("kpiStrip").innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">Study Plan Suite</div>
        <div class="kpi-val">${plans.length} Plans</div>
        <div class="kpi-sub">19 Core GCP + Custom Additions</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Source + Compliance Tailored</div>
        <div class="kpi-val">${customizedCnt} / ${plans.length}</div>
        <div class="kpi-sub">ICH E8(R1)/E6(R3) Proportional</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Effective / Out for Sign</div>
        <div class="kpi-val" style="color:#059669;">${effectiveCnt} Effective</div>
        <div class="kpi-sub">${signingCnt} Out for Part 11 Sign-Off</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Focused Plan Open Items</div>
        <div class="kpi-val" style="color:${openDecisionsPlan > 0 ? "#d97706" : "#059669"};">${openDecisionsPlan} Open</div>
        <div class="kpi-sub">${activePlan ? countBracketPlaceholders(activePlan) : 0} Bracket Tokens Left</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Focused Plan Approvals</div>
        <div class="kpi-val">${signedCount} / ${totalAppCount}</div>
        <div class="kpi-sub">${activePlan?.signatureMode === "external_docusign" ? "External DocuSign/eTMF" : "21 CFR Part 11-Ready"}</div>
      </div>
    `;

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === appState.activeView);
    });
  }

  // ==========================================================================
  // VIEW 1: 19-PLAN STUDY PORTFOLIO & SPONSOR LIBRARY
  // ==========================================================================
  function renderPortfolioView(container, st) {
    const plans = st.plans || [];
    const categories = ["ALL", ...Array.from(new Set(plans.map((p) => p.category)))];
    const filtered = plans.filter((p) => appState.categoryFilter === "ALL" || p.category === appState.categoryFilter);

    container.innerHTML = `
      <div class="compliance-banner">
        <strong>🔗 Upstream Quality Backbone Connected:</strong>
        <span>${esc(st.sourceConnection?.protocolVersion || "Protocol")} &amp; ${esc(st.sourceConnection?.ibVersion || "IB")} (Podium Source) + ${esc(st.complianceConnection?.ctqCount || 0)} CtQs &amp; RACT Directives (Podium Compliance):</span>
        <span style="color:#065f46;font-weight:600;">${esc(st.complianceConnection?.directivesSummary || "")}</span>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>📚 Study Plans, Manuals &amp; Charters Portfolio (${plans.length} Documents)</h2>
            <p>Start from the Cadence 19-Plan GCP Library, upload your own corporate <code>.docx</code> templates, or add additional custom plans/manuals specific to <strong>${esc(st.code)}</strong>.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btnBatchTailor">⚡ Customize All Plans from Source + Compliance</button>
            <button type="button" class="btn btn-primary btn-sm" id="btnAddPlanCard">+ Add Custom Plan / Upload .docx</button>
          </div>
        </div>
        <div class="panel-body">
          <div class="pill-bar" style="margin-bottom:16px;">
            ${categories
              .map(
                (cat) =>
                  `<button type="button" class="filter-pill ${cat === appState.categoryFilter ? "active" : ""}" data-cat="${esc(cat)}">${cat === "ALL" ? `All Plans (${plans.length})` : esc(cat)}</button>`
              )
              .join("")}
          </div>

          <div class="plan-grid">
            ${filtered
              .map((p) => {
                const openDec = (p.decisionsAndComments || []).filter((d) => d.status !== "resolved").length;
                const signed = (p.approvers || []).filter((a) => a.signed).length;
                const totalApp = (p.approvers || []).length;
                return `
                <div class="plan-card" data-open-plan="${esc(p.id)}">
                  <div class="plan-card-top">
                    <div style="display:flex;align-items:center;gap:7px;">
                      <span class="code-badge">${esc(p.code)}</span>
                      <span class="etmf-tag">eTMF ${esc(p.etmfArtifact || "01.01")}</span>
                    </div>
                    ${statusBadgeHtml(p.status)}
                  </div>
                  <h3>${esc(p.title)}</h3>
                  <div class="plan-origin">${esc(p.category)} · v${esc(p.version)} · ${esc(p.templateOrigin || "Cadence Library")}</div>
                  <div style="font-size:11.5px;color:#047857;font-weight:600;">
                    ${(p.regulatoryCitations || []).slice(0, 2).map(esc).join(" · ")}
                  </div>
                  <div class="plan-card-foot">
                    <span>${openDec > 0 ? `⚖️ ${openDec} Open Decision(s)` : `✓ ${p.sections.length} Sections`}</span>
                    <span>🔏 ${signed}/${totalApp} Signed &rarr;</span>
                  </div>
                </div>
              `;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll("[data-cat]").forEach((b) => {
      b.addEventListener("click", () => {
        appState.categoryFilter = b.getAttribute("data-cat");
        renderPortfolioView(container, st);
      });
    });

    container.querySelectorAll("[data-open-plan]").forEach((card) => {
      card.addEventListener("click", () => {
        appState.activePlanId = card.getAttribute("data-open-plan");
        appState.activeView = "editor";
        renderAll();
      });
    });

    container.querySelector("#btnAddPlanCard")?.addEventListener("click", openAddCustomPlanModal);

    container.querySelector("#btnBatchTailor")?.addEventListener("click", async () => {
      const ctqList = (st.complianceConnection?.ctqFactors || []).join("; ");
      let count = 0;
      st.plans.forEach((pl) => {
        if (pl.lockedForSigning) return;
        pl.customizedFromCompliance = true;
        if (pl.status === "Draft") pl.status = "Customized Draft";
        const targetSec = pl.sections[3] || pl.sections[0];
        if (targetSec && !targetSec.blocks.some((b) => b.type === "callout")) {
          targetSec.blocks.unshift({
            type: "callout",
            text: `⚖️ PODIUM COMPLIANCE PROPORTIONALITY ALIGNMENT (${st.code}): Controls in this ${pl.title} are scaled to protect ${ctqList || "study CtQ factors"} per ICH E8(R1) & ICH E6(R3).`,
          });
          count++;
        }
      });
      await persistStudy(`Customized ${count} unlocked study plans with Podium Source & Podium Compliance CtQs!`);
      renderPortfolioView(container, st);
    });
  }

  // ==========================================================================
  // VIEW 2: PLAN AUTHORING STUDIO (+ .docx TEMPLATE SWAP & COMPLIANCE TAILORING)
  // ==========================================================================
  function renderEditorView(container, st, plan) {
    const bracketCnt = countBracketPlaceholders(plan);
    const isLocked = Boolean(plan.lockedForSigning);

    container.innerHTML = `
      ${
        isLocked
          ? `<div class="lock-banner">
              <div>
                <strong>🔒 Locked for 21 CFR Part 11 Approval (v${esc(plan.version)})</strong>
                <div style="font-size:12px;color:#475569;margin-top:2px;">Cryptographic SHA-256 Digest: <span class="hash-mono">${esc(plan.lockedDocSha256)}</span></div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" id="btnUnlockRevision">🔓 Unlock to New Draft Revision (Invalidates Signatures)</button>
             </div>`
          : ""
      }

      <div class="panel">
        <div class="panel-header">
          <div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px;">
              <span class="code-badge">${esc(plan.code)}</span>
              <h2>${esc(plan.title)}</h2>
              ${statusBadgeHtml(plan.status)}
              ${bracketCnt > 0 ? `<span class="token-warn">${bracketCnt} [Bracket] Tokens Remaining</span>` : `<span class="status-pill st-effective">0 Unresolved Tokens</span>`}
            </div>
            <p>Origin: <strong>${esc(plan.templateOrigin || "Cadence Library")}</strong> · Citations: ${(plan.regulatoryCitations || []).map(esc).join(" | ")}</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              !isLocked
                ? `
              <label class="btn btn-outline btn-sm file-btn" title="Replace this plan's template with your own corporate .docx template">
                📤 Upload Sponsor .docx Template
                <input type="file" id="replacePlanDocxInput" accept=".docx" hidden />
              </label>
              <button type="button" class="btn btn-blue btn-sm" id="btnTailorSinglePlan">⚡ AI Customize (Source + Compliance)</button>
              <button type="button" class="btn btn-outline btn-sm" id="btnAddSection">+ Add Section</button>
            `
                : ""
            }
            <button type="button" class="btn btn-primary btn-sm" id="btnJumpApproval">🔏 Approvers &amp; Sign-Off &rarr;</button>
          </div>
        </div>
        <div class="panel-body">
          <label class="field">
            <span>Executive Purpose &amp; Scope Introduction</span>
            <textarea id="planIntroBox" class="editable-block" rows="2" ${isLocked ? "readonly" : ""}>${esc(plan.intro || "")}</textarea>
          </label>

          ${(plan.sections || [])
            .map(
              (sec, sIdx) => `
            <div class="section-card">
              <div class="section-card-head">
                <h3>${esc(sec.heading)}</h3>
                ${
                  !isLocked
                    ? `<div style="display:flex;gap:6px;">
                        <button type="button" class="btn btn-outline btn-sm" data-add-para="${sIdx}">+ Paragraph</button>
                        <button type="button" class="btn btn-outline btn-sm" data-add-cmt-sec="${esc(sec.heading)}">💬 Flag Decision</button>
                       </div>`
                    : ""
                }
              </div>
              <div class="section-card-body">
                ${(sec.blocks || [])
                  .map((b, bIdx) => {
                    if (b.type === "callout") {
                      return `<div class="directive-callout-box">${esc(b.text)}</div>`;
                    }
                    if (b.type === "subheading") {
                      return `<h4 style="font-size:13.5px;color:#1e3a8a;margin-top:4px;">${esc(b.text)}</h4>`;
                    }
                    if (b.type === "table") {
                      return `
                        <div class="table-wrap">
                          <table class="data-table">
                            <thead>
                              <tr>${(b.headers || []).map((h) => `<th>${esc(h)}</th>`).join("")}</tr>
                            </thead>
                            <tbody>
                              ${(b.rows || [])
                                .map(
                                  (row, rIdx) => `
                                <tr>
                                  ${row
                                    .map(
                                      (cell, cIdx) => `
                                    <td>
                                      <input type="text" class="cell-input" value="${esc(cell)}" data-tbl-edit="${sIdx}:${bIdx}:${rIdx}:${cIdx}" ${isLocked ? "readonly" : ""} />
                                    </td>`
                                    )
                                    .join("")}
                                </tr>`
                                )
                                .join("")}
                            </tbody>
                          </table>
                        </div>
                      `;
                    }
                    return `
                      <div style="display:flex;gap:8px;align-items:flex-start;">
                        ${b.type === "bullet" ? `<span style="color:#059669;font-weight:800;margin-top:6px;">•</span>` : ""}
                        <textarea class="editable-block" rows="2" data-blk-edit="${sIdx}:${bIdx}" ${isLocked ? "readonly" : ""}>${esc(b.text)}</textarea>
                      </div>
                    `;
                  })
                  .join("")}
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </div>
    `;

    container.querySelector("#btnJumpApproval")?.addEventListener("click", () => {
      appState.activeView = "approval";
      renderAll();
    });

    container.querySelector("#btnUnlockRevision")?.addEventListener("click", async () => {
      const parts = String(plan.version || "1.0").split(".");
      const nextMinor = Number(parts[1] || 0) + 1;
      plan.version = `${parts[0]}.${nextMinor}`;
      plan.lockedForSigning = false;
      plan.lockedDocSha256 = "";
      plan.status = "Customized Draft";
      (plan.approvers || []).forEach((a) => {
        a.signed = false;
        a.signedAtUtc = null;
        a.signatureMeaning = "";
        a.signatureId = "";
        a.docSha256 = "";
      });
      logAudit(plan, `Unlocked document to Draft v${plan.version}; invalidated prior signatures per 21 CFR §11.70.`);
      await persistStudy(`Unlocked to Draft v${plan.version} (prior signatures cleared per 21 CFR §11.70).`);
      renderEditorView(container, st, plan);
    });

    if (isLocked) return;

    container.querySelector("#planIntroBox")?.addEventListener("change", async (e) => {
      plan.intro = e.target.value;
      await persistStudy("Saved introduction.");
    });

    container.querySelectorAll("[data-blk-edit]").forEach((ta) => {
      ta.addEventListener("change", async () => {
        const [sIdx, bIdx] = ta.getAttribute("data-blk-edit").split(":").map(Number);
        plan.sections[sIdx].blocks[bIdx].text = ta.value;
        await persistStudy();
      });
    });

    container.querySelectorAll("[data-tbl-edit]").forEach((inp) => {
      inp.addEventListener("change", async () => {
        const [sIdx, bIdx, rIdx, cIdx] = inp.getAttribute("data-tbl-edit").split(":").map(Number);
        plan.sections[sIdx].blocks[bIdx].rows[rIdx][cIdx] = inp.value;
        await persistStudy();
      });
    });

    container.querySelectorAll("[data-add-para]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const sIdx = Number(btn.getAttribute("data-add-para"));
        plan.sections[sIdx].blocks.push({
          type: "p",
          text: `In accordance with ICH E6(R3), the study team shall verify this requirement for ${st.code}.`,
        });
        await persistStudy("Added paragraph block.");
        renderEditorView(container, st, plan);
      });
    });

    container.querySelectorAll("[data-add-cmt-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openNewDecisionModal(plan, btn.getAttribute("data-add-cmt-sec"));
      });
    });

    container.querySelector("#btnAddSection")?.addEventListener("click", () => {
      openModal(
        "Add New Section to Plan",
        `
        <form id="formAddSec">
          <label class="field"><span>Section Heading</span><input type="text" id="secHeadInp" required placeholder="e.g., 15. Country-Specific Regulatory Deviations" /></label>
          <label class="field"><span>Initial Regulatory Text</span><textarea id="secBodyInp" rows="3" required placeholder="Specify operational obligations, responsible roles, and SLAs..."></textarea></label>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
            <button type="button" class="btn btn-outline" id="cancelSec">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Section</button>
          </div>
        </form>
        `
      );
      document.getElementById("cancelSec")?.addEventListener("click", closeModal);
      document.getElementById("formAddSec")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        plan.sections.push({
          heading: document.getElementById("secHeadInp").value.trim(),
          blocks: [{ type: "p", text: document.getElementById("secBodyInp").value.trim() }],
        });
        closeModal();
        await persistStudy("Added new section!");
        renderEditorView(container, st, plan);
      });
    });

    // Replace plan with Sponsor uploaded .docx template!
    container.querySelector("#replacePlanDocxInput")?.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const parsed = await window.PPM_DOCX.parseDocxFile(f);
        plan.intro = parsed.intro || plan.intro;
        plan.sections = parsed.sections;
        plan.templateOrigin = `Sponsor Uploaded .docx (${f.name})`;
        if (parsed.comments && parsed.comments.length) {
          plan.decisionsAndComments = [...parsed.comments, ...(plan.decisionsAndComments || [])];
          plan.status = "In Adjudication";
        }
        logAudit(plan, `Replaced template structure using Sponsor .docx file '${f.name}' (${parsed.sections.length} sections, ${parsed.comments.length} Word comments).`);
        await persistStudy(`Loaded Sponsor template '${f.name}'!`);
        renderAll();
      } catch (err) {
        showToast(err.message || "Could not parse .docx template.");
      }
      e.target.value = "";
    });

    // AI Tailor from Source + Compliance
    container.querySelector("#btnTailorSinglePlan")?.addEventListener("click", async () => {
      setAiBanner(true, `Claude Opus 5.5 is tailoring ${plan.title} using Podium Source (${st.sourceConnection?.protocolVersion}) + Podium Compliance CtQs & RACT...`);
      const res = await window.PPM_API.runAiAdvisorStream(
        "tailor_plan_from_compliance",
        {
          studyCode: st.code,
          indication: st.indication,
          sourceConnection: st.sourceConnection,
          complianceConnection: st.complianceConnection,
          planTitle: plan.title,
          sections: plan.sections.slice(0, 8),
        },
        { onStatus: (m) => setAiBanner(true, m) }
      );
      setAiBanner(false);

      if (res.aiPowered && res.result) {
        if (res.result.tailoredIntro) plan.intro = res.result.tailoredIntro;
        if (Array.isArray(res.result.sectionUpdates)) {
          res.result.sectionUpdates.forEach((u) => {
            const sec = plan.sections.find((s) => s.heading.toLowerCase().includes(String(u.headingMatch || "").toLowerCase()));
            if (sec && u.appendedRegulatoryProse) {
              sec.blocks.push({ type: "callout", text: `⚖️ AI GCP/RACT Tailored Clause: ${u.appendedRegulatoryProse}` });
            }
          });
        }
        if (Array.isArray(res.result.generatedDecisions)) {
          res.result.generatedDecisions.forEach((d) => {
            plan.decisionsAndComments.unshift({
              id: uid("dec"),
              type: "decision",
              section: d.section || "Plan Scope",
              author: "Claude Opus 5.5 GCP Advisor",
              role: d.ownerRole || "Clinical Operations",
              date: new Date().toISOString().slice(0, 10),
              topic: d.topic,
              comment: d.recommendation,
              regulatoryCitation: d.regulatoryCitation || "ICH E6(R3) §3.9",
              optionA: d.recommendation,
              optionB: "Retain standard sponsor baseline SOP procedure",
              recommendation: d.recommendation,
              status: "open",
              resolution: "",
            });
          });
        }
      } else {
        // Deterministic tailoring from Source + Compliance
        const ctqs = (st.complianceConnection?.ctqFactors || []).join("; ");
        const targetSec = plan.sections[3] || plan.sections[0];
        if (targetSec && !targetSec.blocks.some((b) => b.type === "callout")) {
          targetSec.blocks.unshift({
            type: "callout",
            text: `⚖️ PODIUM COMPLIANCE TAILORED CLAUSE (ICH E8 R1 / E6 R3): Operational execution, verification, and escalation in this ${plan.title} are prioritized around ${st.code}'s Critical-to-Quality factors (${ctqs}) and ${st.sourceConnection?.ibVersion || "IB"} Reference Safety Information.`,
          });
        }
      }
      plan.customizedFromCompliance = true;
      if (plan.status === "Draft") plan.status = "Customized Draft";
      logAudit(plan, "Tailored plan content against Podium Source USDM/IB & Podium Compliance CtQs/RACT.");
      await persistStudy(`Customized ${plan.title} from Source + Compliance!`);
      renderEditorView(container, st, plan);
    });
  }

  // ==========================================================================
  // VIEW 3: COMMENT & FORCED-DECISION ADJUDICATION STUDIO
  // ==========================================================================
  function openNewDecisionModal(plan, prefillSection) {
    const secOpts = (plan.sections || []).map((s) => `<option value="${esc(s.heading)}" ${s.heading === prefillSection ? "selected" : ""}>${esc(s.heading)}</option>`).join("");
    openModal(
      `Log Reviewer Comment / Forced Decision — ${plan.code}`,
      `
      <form id="formNewDec">
        <div class="grid-2">
          <label class="field"><span>Section</span><select id="ndSec">${secOpts}</select></label>
          <label class="field"><span>Functional Owner</span>
            <select id="ndRole"><option>Clinical Operations</option><option>Medical Monitor</option><option>Data Management</option><option>Biostatistics</option><option>Pharmacovigilance</option><option>Clinical Quality / QA</option></select>
          </label>
        </div>
        <label class="field"><span>Decision Topic / Issue</span><input type="text" id="ndTopic" required placeholder="e.g., Central Lab vs. Local Lab Retest Window" /></label>
        <label class="field"><span>Reviewer Comment / Context</span><textarea id="ndCmt" rows="2" required placeholder="Describe conflicting reviewer feedback or unresolved template [Decision:] item..."></textarea></label>
        <div class="grid-2">
          <label class="field"><span>Option A (Recommended)</span><input type="text" id="ndOptA" required placeholder="e.g., Require central lab confirmation within 72h" /></label>
          <label class="field"><span>Option B (Alternative)</span><input type="text" id="ndOptB" required placeholder="e.g., Accept certified local lab for dosing decisions" /></label>
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="cancelNd">Cancel</button>
          <button type="submit" class="btn btn-primary">Create Decision Card</button>
        </div>
      </form>
      `
    );
    document.getElementById("cancelNd")?.addEventListener("click", closeModal);
    document.getElementById("formNewDec")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      plan.decisionsAndComments = plan.decisionsAndComments || [];
      plan.decisionsAndComments.unshift({
        id: uid("dec"),
        type: "decision",
        section: document.getElementById("ndSec").value,
        author: `${window.PPM_API.state.user?.firstName || "Study"} ${window.PPM_API.state.user?.lastName || "Lead"}`.trim(),
        role: document.getElementById("ndRole").value,
        date: new Date().toISOString().slice(0, 10),
        topic: document.getElementById("ndTopic").value.trim(),
        comment: document.getElementById("ndCmt").value.trim(),
        regulatoryCitation: "ICH E6(R3) Principle 7 (Proportionality to Risk)",
        optionA: document.getElementById("ndOptA").value.trim(),
        optionB: document.getElementById("ndOptB").value.trim(),
        recommendation: document.getElementById("ndOptA").value.trim(),
        status: "open",
        resolution: "",
      });
      if (!plan.lockedForSigning) plan.status = "In Adjudication";
      closeModal();
      await persistStudy("Added Forced-Decision adjudication card!");
      appState.activeView = "adjudicate";
      renderAll();
    });
  }

  function renderAdjudicateView(container, st, plan) {
    const items = plan.decisionsAndComments || [];
    const rawBracketDecisions = extractDecisionTokensFromPlan(plan);

    container.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>⚖️ Comment &amp; Forced-Decision Adjudication — ${esc(plan.title)}</h2>
            <p>Resolve reviewer <code>.docx</code> margin comments and template <code>[Decision: ...]</code> items cleanly before locking for 21 CFR Part 11 sign-off (${rawBracketDecisions.length} inline <code>[Decision:]</code> tokens detected in document).</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              rawBracketDecisions.length > 0
                ? `<button type="button" class="btn btn-outline btn-sm" id="btnExtractBracketDecisions">⚡ Convert ${rawBracketDecisions.length} [Decision:] Tokens to Cards</button>`
                : ""
            }
            <label class="btn btn-outline btn-sm file-btn">
              📥 Import Reviewed .docx Comments
              <input type="file" id="importCommentsDocx" accept=".docx" hidden />
            </label>
            <button type="button" class="btn btn-primary btn-sm" id="btnNewDecision">+ Log Comment / Decision</button>
          </div>
        </div>
        <div class="panel-body">
          ${
            items.length === 0
              ? `<div style="text-align:center;padding:28px;color:#64748b;">
                  No open reviewer comments or Forced-Decision cards on <strong>${esc(plan.title)}</strong>.
                  ${rawBracketDecisions.length > 0 ? `Click <strong>Convert ${rawBracketDecisions.length} [Decision:] Tokens to Cards</strong> above to adjudicate template choices systematically.` : ""}
                 </div>`
              : items
                  .map(
                    (it, idx) => `
              <div class="decision-card ${it.status === "resolved" ? "resolved" : ""}">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <span class="code-badge" style="background:#1e3a8a;">${esc(it.role || "Reviewer")}</span>
                    <strong style="margin-left:6px;font-size:14.5px;">${esc(it.topic || it.section)}</strong>
                  </div>
                  <span class="status-pill ${it.status === "resolved" ? "st-effective" : "st-adjudicate"}">${it.status === "resolved" ? "✓ Ruled & Inserted" : "⏳ Open Decision"}</span>
                </div>
                <div style="font-size:12px;color:#64748b;margin-top:4px;">Section: <strong>${esc(it.section)}</strong> · Raised by ${esc(it.author)} (${esc(it.date)}) · <strong>${esc(it.regulatoryCitation || "ICH E6(R3)")}</strong></div>
                <p style="font-size:13px;margin:8px 0;">${esc(it.comment)}</p>

                ${
                  it.optionA
                    ? `
                  <div class="option-grid">
                    <div class="option-box"><strong>Option A:</strong> ${esc(it.optionA)}</div>
                    <div class="option-box"><strong>Option B:</strong> ${esc(it.optionB || "Standard Sponsor Baseline")}</div>
                  </div>
                `
                    : ""
                }

                ${
                  it.status === "resolved"
                    ? `<div style="font-size:12.5px;color:#047857;font-weight:700;margin-top:6px;">✓ Final Ruling: ${esc(it.resolution)}</div>`
                    : plan.lockedForSigning
                    ? `<div style="font-size:12px;color:#64748b;">Unlock plan to adjudicate.</div>`
                    : `
                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                    ${it.optionA ? `<button type="button" class="btn btn-primary btn-sm" data-rule-idx="${idx}" data-choice="A">✓ Rule Option A &amp; Apply</button>` : ""}
                    ${it.optionB ? `<button type="button" class="btn btn-outline btn-sm" data-rule-idx="${idx}" data-choice="B">Rule Option B</button>` : ""}
                    <input type="text" class="advisor-notes" style="flex:1;min-width:200px;padding:6px 10px;border:1px solid #cbd5e1;border-radius:7px;" id="customRule_${idx}" placeholder="Or enter custom ruling text..." />
                    <button type="button" class="btn btn-navy btn-sm" data-rule-custom="${idx}">Apply Custom Ruling</button>
                  </div>
                `
                }
              </div>
            `
                  )
                  .join("")
          }
        </div>
      </div>
    `;

    container.querySelector("#btnNewDecision")?.addEventListener("click", () => openNewDecisionModal(plan, ""));

    container.querySelector("#btnExtractBracketDecisions")?.addEventListener("click", async () => {
      rawBracketDecisions.slice(0, 12).forEach((d) => {
        if ((plan.decisionsAndComments || []).some((x) => x.rawToken === d.rawToken)) return;
        plan.decisionsAndComments.push({
          id: uid("dec"),
          type: "decision",
          rawToken: d.rawToken,
          section: d.section,
          author: "Template Smart-Token Scanner",
          role: "Study Team",
          date: new Date().toISOString().slice(0, 10),
          topic: `Resolve Template Decision: ${d.prompt.slice(0, 70)}`,
          comment: `Template requires study-specific ruling for ${d.rawToken} in section '${d.section}'.`,
          regulatoryCitation: (plan.regulatoryCitations && plan.regulatoryCitations[0]) || "ICH E6(R3)",
          optionA: d.prompt.replace(/^for example\s*/i, ""),
          optionB: `Per Sponsor SOP & ${st.code} Protocol ${st.sourceConnection?.protocolVersion || "v1.0"}`,
          recommendation: d.prompt,
          status: "open",
          resolution: "",
        });
      });
      if (!plan.lockedForSigning) plan.status = "In Adjudication";
      await persistStudy("Extracted [Decision:] items into Forced-Decision cards!");
      renderAdjudicateView(container, st, plan);
    });

    container.querySelector("#importCommentsDocx")?.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const parsed = await window.PPM_DOCX.parseDocxFile(f);
        if (!parsed.comments || parsed.comments.length === 0) {
          showToast("No Word margin comments found in that .docx file.");
        } else {
          plan.decisionsAndComments = [...parsed.comments, ...(plan.decisionsAndComments || [])];
          if (!plan.lockedForSigning) plan.status = "In Adjudication";
          logAudit(plan, `Imported ${parsed.comments.length} Word reviewer comments from '${f.name}'.`);
          await persistStudy(`Imported ${parsed.comments.length} Word margin comments!`);
          renderAdjudicateView(container, st, plan);
        }
      } catch (err) {
        showToast(err.message || "Could not parse .docx comments.");
      }
      e.target.value = "";
    });

    const applyRuling = async (idx, rulingText) => {
      const item = plan.decisionsAndComments[idx];
      item.status = "resolved";
      item.resolution = rulingText;

      // Replace matching rawToken in plan if present, otherwise append ruled note to matching section
      if (item.rawToken) {
        (plan.sections || []).forEach((sec) => {
          (sec.blocks || []).forEach((b) => {
            if (b.type === "table") {
              b.rows = b.rows.map((r) => r.map((c) => c.split(item.rawToken).join(rulingText)));
            } else if (b.text) {
              b.text = b.text.split(item.rawToken).join(rulingText);
            }
          });
        });
      } else {
        const targetSec = (plan.sections || []).find((s) => s.heading === item.section) || plan.sections[0];
        if (targetSec) {
          targetSec.blocks.push({
            type: "p",
            text: `[Adjudicated Study Rule — ${item.topic}]: ${rulingText}`,
          });
        }
      }

      const anyStillOpen = plan.decisionsAndComments.some((x) => x.status !== "resolved");
      if (!anyStillOpen && plan.status === "In Adjudication") plan.status = "Customized Draft";
      logAudit(plan, `Adjudicated '${item.topic}' -> '${rulingText}'.`);
      await persistStudy("Decision ruled & written into plan!");
      renderAdjudicateView(container, st, plan);
    };

    container.querySelectorAll("[data-rule-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-rule-idx"));
        const ch = btn.getAttribute("data-choice");
        const it = plan.decisionsAndComments[idx];
        applyRuling(idx, ch === "A" ? it.optionA : it.optionB);
      });
    });

    container.querySelectorAll("[data-rule-custom]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-rule-custom"));
        const val = document.getElementById(`customRule_${idx}`)?.value.trim();
        if (!val) {
          showToast("Enter custom ruling text first.");
          return;
        }
        applyRuling(idx, val);
      });
    });
  }

  // ==========================================================================
  // VIEW 4: PHD GCP ADVISOR & TECHNICAL WRITING QC (CLAUDE OPUS 5.5)
  // ==========================================================================
  function runDeterministicPlanQc(st, plan) {
    const findings = [];
    const brackets = countBracketPlaceholders(plan);
    const openDec = (plan.decisionsAndComments || []).filter((d) => d.status !== "resolved").length;
    const rawStr = JSON.stringify(plan.sections);

    if (brackets > 0) {
      findings.push({
        severity: "Major",
        section: "Document-Wide Smart Tokens",
        issue: `${brackets} unresolved bracketed placeholder token(s) ([Protocol:], [Source:], [Decision:], or [date]) remain in text/tables.`,
        citation: "ICH E6(R3) §3.16 & PhD Technical Writing Standard",
        suggestedFix: "Click '1-Click Auto-Format & Resolve Standard Placeholders' to populate metadata & convert remaining modal verbs.",
      });
    }
    if (openDec > 0) {
      findings.push({
        severity: "Critical",
        section: "Comment Adjudication",
        issue: `${openDec} open reviewer comment(s) / Forced-Decision item(s) have not been ruled yet.`,
        citation: "ICH E6(R3) §3.9 Quality Governance",
        suggestedFix: "Complete rulings in 'Adjudicate Comments' before freezing for Part 11 signature.",
      });
    }
    if (/\b(should|periodically|as appropriate|if needed)\b/i.test(rawStr)) {
      findings.push({
        severity: "Editorial",
        section: "Modal Verb Precision",
        issue: "Detected non-binding wording ('should' / 'periodically' / 'as appropriate') which creates ambiguity during FDA BIMO / EMA inspections.",
        citation: "FDA BIMO Inspection Readiness & Regulatory Writing Doctrine",
        suggestedFix: "Replace 'should' with mandatory 'shall' or 'must' and bind periodic actions to explicit calendar SLAs.",
      });
    }
    if (!plan.customizedFromCompliance) {
      findings.push({
        severity: "Major",
        section: "ICH E6(R3) Risk Proportionality",
        issue: "Plan has not yet injected study-specific CtQ & TransCelerate RACT directives from Podium Compliance.",
        citation: "ICH E8(R1) & ICH E6(R3) Principle 7",
        suggestedFix: "Run 'Customize with Source + Compliance' in the Authoring Studio.",
      });
    }

    const score = Math.max(62, 100 - brackets * 2 - openDec * 8 - (plan.customizedFromCompliance ? 0 : 8));
    return {
      qcScore: findings.length === 0 ? 98 : score,
      readinessVerdict: openDec === 0 && brackets === 0 ? "Ready for Part 11 Routing" : "Action Recommended Prior to Lock",
      summary:
        findings.length === 0
          ? `${plan.title} v${plan.version} satisfies ICH E6(R3), 21 CFR Part 11/312, and PhD regulatory technical writing checks with zero open placeholders or comments.`
          : `Identified ${findings.length} technical writing / GCP readiness item(s) prior to final signature lock.`,
      findings,
    };
  }

  function renderAdvisorQcView(container, st, plan) {
    const qc = plan.qcReport || runDeterministicPlanQc(st, plan);
    const refs = window.PPM_GCP_REFS || [];

    container.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>🔍 Automated GCP &amp; Regulatory Technical Writing QC — ${esc(plan.title)}</h2>
            <p>Audits <code>[Bracket]</code> completeness, modal-verb precision (<em>shall/must</em>), cross-plan SLA consistency, and ICH E6(R3) / 21 CFR alignment.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btnRunAiQc">🔍 Run Deep Claude Opus 5.5 QC</button>
            ${
              !plan.lockedForSigning
                ? `<button type="button" class="btn btn-primary btn-sm" id="btnAutoPolish">✨ 1-Click Auto-Format &amp; Resolve Placeholders</button>`
                : ""
            }
          </div>
        </div>
        <div class="panel-body">
          <div style="display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:12px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin-bottom:14px;">
            <div style="font-size:28px;font-weight:800;color:${qc.qcScore >= 92 ? "#059669" : "#d97706"};">${qc.qcScore}/100</div>
            <div style="flex:1;">
              <strong>${esc(qc.readinessVerdict)}</strong>
              <div style="font-size:12.5px;color:#475569;">${esc(qc.summary)}</div>
            </div>
          </div>

          ${
            (qc.findings || []).length === 0
              ? `<div style="padding:14px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;color:#065f46;font-size:13px;font-weight:600;">✓ Zero technical writing or regulatory gaps detected — ready to lock &amp; route for 21 CFR Part 11 approval!</div>`
              : (qc.findings || [])
                  .map(
                    (f) => `
                <div style="padding:11px 14px;border-left:4px solid ${f.severity === "Critical" ? "#dc2626" : f.severity === "Major" ? "#d97706" : "#2563eb"};background:#f8fafc;border-radius:0 8px 8px 0;margin-bottom:8px;font-size:12.5px;">
                  <div><strong>[${esc(f.severity)}] ${esc(f.section)}</strong> — <span style="color:#047857;font-weight:600;">${esc(f.citation)}</span></div>
                  <div style="margin-top:3px;">${esc(f.issue)}</div>
                  <div style="margin-top:3px;color:#475569;"><em>Fix:</em> ${esc(f.suggestedFix)}</div>
                </div>
              `
                  )
                  .join("")
          }
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>🎓 Claude Opus 5.5 — PhD-Level GCP &amp; Technical Writing Advisor</h2>
            <p>Equipped with ICH E6(R3), ICH E8(R1)/E9(R1), FDA 21 CFR Parts 11, 50, 54, 56, 312, and DIA TMF v3.2.1 reference standards.</p>
          </div>
        </div>
        <div class="panel-body">
          <div class="pill-bar" style="margin-bottom:12px;">
            <button type="button" class="filter-pill" data-adv-q="What essential clauses and exact ICH E6(R3) & FDA 21 CFR citations must be included in this ${esc(plan.title)} for ${esc(st.code)}?">📘 Required ICH E6(R3) &amp; 21 CFR Clauses</button>
            <button type="button" class="filter-pill" data-adv-q="Audit this ${esc(plan.title)} against our Podium Compliance CtQs and RACT risks — what specific risk-proportionate controls should we tighten?">⚖️ Audit Proportionality vs. CtQs</button>
            <button type="button" class="filter-pill" data-adv-q="Draft inspection-ready regulatory prose for Sponsor oversight and escalation in this ${esc(plan.title)} per ICH E6(R3) §3.6 and §3.11.">✍️ Draft Inspection-Proof Clause</button>
            <button type="button" class="filter-pill" data-adv-q="Check cross-document consistency between this ${esc(plan.title)}, the Safety Management Plan (SMP), and the Data Management Plan (DMP).">🔗 Cross-Plan Consistency Check</button>
          </div>

          <form id="advisorChatForm" style="display:flex;gap:8px;margin-bottom:12px;">
            <input type="text" id="advisorChatInput" class="editable-block" style="padding:9px 12px;" placeholder="Ask your PhD GCP & Technical Writing Advisor (cites ICH E6 R3 & 21 CFR)..." required />
            <button type="submit" class="btn btn-blue">Ask Opus 5.5</button>
          </form>

          <div id="advisorChatOut" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:15px;min-height:110px;white-space:pre-wrap;font-size:13px;line-height:1.6;">Select a prompt above or ask any regulatory authoring question about ${esc(plan.title)}.</div>

          <div style="margin-top:16px;">
            <div style="font-size:11.5px;font-weight:700;color:#64748b;margin-bottom:8px;">LOADED REGULATORY CITATION CORPUS:</div>
            <div class="grid-2">
              ${refs
                .map(
                  (r) => `
                <div style="border:1px solid #e2e8f0;border-radius:8px;padding:9px 12px;font-size:12px;background:#ffffff;">
                  <strong style="color:#1e3a8a;">${esc(r.code)} — ${esc(r.title)}</strong>
                  <div style="color:#475569;margin-top:2px;">${esc(r.summary)}</div>
                </div>
              `
                )
                .join("")}
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#btnRunAiQc")?.addEventListener("click", async () => {
      setAiBanner(true, `Claude Opus 5.5 is performing a PhD GCP & 21 CFR Technical Writing QC audit on ${plan.title}...`);
      const res = await window.PPM_API.runAiAdvisorStream(
        "qc_and_format_plan",
        { studyCode: st.code, planTitle: plan.title, version: plan.version, intro: plan.intro, sections: plan.sections },
        { onStatus: (m) => setAiBanner(true, m) }
      );
      setAiBanner(false);
      plan.qcReport = res.aiPowered && res.result ? res.result : runDeterministicPlanQc(st, plan);
      await persistStudy("Completed GCP & Technical Writing QC audit!");
      renderAdvisorQcView(container, st, plan);
    });

    container.querySelector("#btnAutoPolish")?.addEventListener("click", async () => {
      const today = new Date().toISOString().slice(0, 10);
      const u = window.PPM_API.state.user || {};
      const authorName = `${u.firstName || "Clinical"} ${u.lastName || "Lead"} (${u.functionalTitle || "Clinical Operations"})`;
      const appNames = (plan.approvers || []).map((a) => `${a.name} (${a.role})`).join("; ");

      const cleanText = (txt) => {
        if (!txt) return "";
        return String(txt)
          .replace(/\[Decision:\s*version,\s*date\]/gi, `v${plan.version}, ${today}`)
          .replace(/\[Decision:\s*name,\s*role\]/gi, authorName)
          .replace(/\[Decision:\s*names[^\]]*\]/gi, appNames || authorName)
          .replace(/\[date\]/gi, today)
          .replace(/\[name\]/gi, authorName)
          .replace(/\[version\]/gi, st.sourceConnection?.protocolVersion || "v1.0")
          .replace(/\[organization\]/gi, st.sponsor)
          .replace(/\[role\]/gi, "Designated Functional Lead")
          .replace(/\[contact\]/gi, "Study Contacts Directory (eTMF 01.01)")
          .replace(/\[(Protocol|Source|Decision):\s*([^\]]+)\]/gi, (_m, _k, inner) => inner.replace(/^for example\s*/i, ""))
          .replace(/\bshould\b/g, "shall");
      };

      plan.intro = cleanText(plan.intro);
      (plan.sections || []).forEach((sec) => {
        (sec.blocks || []).forEach((b) => {
          if (b.type === "table") {
            b.rows = b.rows.map((r) => r.map((c) => cleanText(c)));
          } else if (b.text) {
            b.text = cleanText(b.text);
          }
        });
      });

      plan.customizedFromCompliance = true;
      plan.qcReport = runDeterministicPlanQc(st, plan);
      if (plan.qcReport.qcScore >= 92) plan.status = "QC Passed";
      logAudit(plan, "Executed AI Technical Formatting & Placeholder Resolution (standardized modal verbs to 'shall' and populated Document Control).");
      await persistStudy("Formatted document & resolved bracket placeholders!");
      renderAdvisorQcView(container, st, plan);
    });

    const askAdvisor = async (q) => {
      const out = document.getElementById("advisorChatOut");
      out.textContent = "Consulting ICH E6(R3), 21 CFR & Study Compliance Backbone...";
      const res = await window.PPM_API.runAiAdvisorStream(
        "ask",
        {
          question: q,
          context: {
            studyCode: st.code,
            sponsor: st.sponsor,
            source: st.sourceConnection,
            compliance: st.complianceConnection,
            planTitle: plan.title,
            regulatoryCitations: plan.regulatoryCitations,
          },
        },
        { onDelta: (_d, full) => { out.textContent = full; } }
      );
      if (res.aiPowered && res.text) {
        out.textContent = res.text;
        return;
      }
      out.textContent = [
        `PHD GCP & REGULATORY TECHNICAL WRITING ADVISORY — ${plan.title} (${st.code})`,
        `Authoritative Basis: ${(plan.regulatoryCitations || ["ICH E6(R3)", "21 CFR Part 312/11"]).join(" · ")}`,
        ``,
        `1. Mandatory Regulatory & Inspection Requirements:`,
        `   • Per ICH E6(R3) Principle 7 and §3.9–3.10, every monitoring, verification, and escalation procedure in this ${plan.title} must explicitly trace back to ${st.code}'s Critical-to-Quality (CtQ) factors: ${(st.complianceConnection?.ctqFactors || []).slice(0, 3).join("; ")}.`,
        `   • Per 21 CFR §312.50 / §312.52 and ICH E6(R3) §3.6, where operational execution is delegated to a CRO or specialty vendor, the plan must specify Sponsor oversight review frequency, KPI thresholds, and documented escalation SLAs.`,
        `   • Per 21 CFR Part 11 (§11.10(e), §11.50, §11.70), electronic systems referenced in this plan must maintain computer-generated UTC audit trails and link approvals to immutable version records.`,
        ``,
        `2. Recommended Audit-Proof Clause (Ready to Paste into Plan):`,
        `   "In accordance with ICH E6(R3) §3.9 and §3.10, operational controls and quality verification governed by this ${plan.title} shall be executed proportionally to the risks documented in the ${st.code} TransCelerate RACT. Any deviation affecting participant safety (${st.sourceConnection?.ibVersion || "IB"} RSI) or primary estimand integrity shall be escalated to the Sponsor Medical Monitor and Clinical Quality Lead within 24 hours of awareness."`,
      ].join("\n");
    };

    container.querySelectorAll("[data-adv-q]").forEach((b) => {
      b.addEventListener("click", () => {
        const q = b.getAttribute("data-adv-q");
        document.getElementById("advisorChatInput").value = q;
        askAdvisor(q);
      });
    });

    container.querySelector("#advisorChatForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = document.getElementById("advisorChatInput").value.trim();
      if (q) askAdvisor(q);
    });
  }

  // ==========================================================================
  // VIEW 5: PER-PLAN APPROVERS, DUAL-MODE PART 11 SIGN-OFF & FINAL WORD EXPORT
  // ==========================================================================
  function renderApprovalView(container, st, plan) {
    const isPart11Mode = plan.signatureMode !== "external_docusign";
    const approvers = plan.approvers || [];
    const allSigned = approvers.length > 0 && approvers.every((a) => a.signed);

    container.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2>🔏 Per-Plan Approver Matrix &amp; Dual-Mode 21 CFR Part 11 Sign-Off</h2>
            <p>Define who approves <strong>${esc(plan.title)} (v${esc(plan.version)})</strong>, freeze the QC'd text with a cryptographic SHA-256 hash, and execute Part 11–ready electronic signatures or export signature blocks for Veeva/DocuSign.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btnPrintPdf">🖨️ Print / Save PDF</button>
            <button type="button" class="btn btn-primary btn-sm" id="btnFinalWordExport">⬇ Export Final Formatted .doc</button>
          </div>
        </div>
        <div class="panel-body">
          <!-- Dual-Mode Selector -->
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
            <div style="border:2px solid ${isPart11Mode ? "#059669" : "#e2e8f0"};background:${isPart11Mode ? "#f0fdf4" : "#ffffff"};border-radius:10px;padding:12px 15px;cursor:pointer;" id="modePart11Card">
              <strong style="color:#065f46;">🔒 Mode A: Built-In 21 CFR Part 11–Ready Electronic Sign-Off</strong>
              <div style="font-size:12px;color:#475569;margin-top:3px;">Dual-component Email + Password re-authentication at signing (§11.200), Meaning of Signature (§11.50), SHA-256 record linking (§11.70), and immutable UTC audit trail (§11.10(e)).</div>
            </div>
            <div style="border:2px solid ${!isPart11Mode ? "#2563eb" : "#e2e8f0"};background:${!isPart11Mode ? "#eff6ff" : "#ffffff"};border-radius:10px;padding:12px 15px;cursor:pointer;" id="modeExternalCard">
              <strong style="color:#1e3a8a;">📤 Mode B: External DocuSign Part 11 / Veeva Vault eTMF Mode</strong>
              <div style="font-size:12px;color:#475569;margin-top:3px;">Tracks pre-signature readiness &amp; designated approvers here, and outputs a clean pre-formatted Approver Signature Block Table for execution in Sponsor's external eTMF/DocuSign.</div>
            </div>
          </div>

          <!-- Freeze & SHA-256 Hash Bar -->
          <div style="padding:13px 16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div>
              <strong>Document Freeze &amp; 21 CFR §11.70 Record Hash:</strong>
              ${
                plan.lockedForSigning
                  ? `<div style="margin-top:4px;">Status: <strong style="color:#059669;">Frozen (v${esc(plan.version)})</strong> · SHA-256: <span class="hash-mono">${esc(plan.lockedDocSha256)}</span></div>`
                  : `<div style="font-size:12.5px;color:#64748b;margin-top:2px;">Document is currently unlocked. Lock version v${esc(plan.version)} to compute its SHA-256 digest and enable approver signatures.</div>`
              }
            </div>
            <div style="display:flex;gap:8px;">
              ${
                !plan.lockedForSigning
                  ? `<button type="button" class="btn btn-blue btn-sm" id="btnLockForSigning">🔒 Freeze Plan v${esc(plan.version)} &amp; Route to Approvers</button>`
                  : `<span class="status-pill ${allSigned ? "st-effective" : "st-signing"}">${allSigned ? "✓ All Approvers Signed — Effective" : "Awaiting Approver Sign-Off"}</span>`
              }
              ${!plan.lockedForSigning ? `<button type="button" class="btn btn-outline btn-sm" id="btnAddApprover">+ Add Approver</button>` : ""}
            </div>
          </div>

          <!-- Approvers Table -->
          <div class="table-wrap" style="margin-bottom:18px;">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Approver Printed Name</th>
                  <th>Functional Role</th>
                  <th>Authorized Email</th>
                  <th>Signature Status &amp; Meaning (21 CFR §11.50)</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                ${approvers
                  .map(
                    (a, idx) => `
                  <tr>
                    <td><strong>#${a.order || idx + 1}</strong></td>
                    <td><strong>${esc(a.name)}</strong></td>
                    <td>${esc(a.role)}</td>
                    <td>${esc(a.email)}</td>
                    <td>
                      ${
                        a.signed
                          ? `
                        <div class="sig-cert-card" style="margin:0;padding:8px 11px;">
                          <div style="color:#047857;font-weight:700;">✓ Electronically Signed — ${esc(a.signatureMeaning)}</div>
                          <div style="font-size:11px;color:#475569;">UTC: ${esc(a.signedAtUtc)} · Cert ID: <code>${esc(a.signatureId)}</code></div>
                        </div>
                      `
                          : `<span class="status-pill st-draft">Pending Approval</span>`
                      }
                    </td>
                    <td>
                      ${
                        !a.signed && plan.lockedForSigning && isPart11Mode
                          ? `<button type="button" class="btn btn-primary btn-sm" data-sign-idx="${idx}">✍️ Sign (Part 11 Re-Auth)</button>`
                          : !a.signed && !plan.lockedForSigning
                          ? `<button type="button" class="btn-ghost-xs" style="color:#64748b;border-color:#cbd5e1;" data-del-app="${idx}">Remove</button>`
                          : a.signed
                          ? `<span style="color:#059669;font-weight:700;font-size:12px;">Verified</span>`
                          : `<span style="color:#64748b;font-size:11.5px;">${isPart11Mode ? "Freeze Plan First" : "External Sign Block"}</span>`
                      }
                    </td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>

          <!-- Immutable Audit Trail -->
          <h3 style="font-size:14.5px;margin-bottom:8px;">📜 Immutable Plan &amp; Signature Audit Trail (21 CFR §11.10(e))</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>UTC Timestamp</th><th>Actor</th><th>Recorded Event</th></tr></thead>
              <tbody>
                ${(plan.auditTrail || [])
                  .map(
                    (ev) => `<tr><td style="white-space:nowrap;"><code>${esc(ev.timestamp)}</code></td><td><strong>${esc(ev.actor)}</strong></td><td>${esc(ev.action)}</td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    `;

    container.querySelector("#modePart11Card")?.addEventListener("click", async () => {
      plan.signatureMode = "part11_native";
      await persistStudy("Switched to Built-In 21 CFR Part 11-Ready Electronic Sign-Off mode.");
      renderApprovalView(container, st, plan);
    });

    container.querySelector("#modeExternalCard")?.addEventListener("click", async () => {
      plan.signatureMode = "external_docusign";
      await persistStudy("Switched to External DocuSign Part 11 / Veeva Vault export mode.");
      renderApprovalView(container, st, plan);
    });

    container.querySelector("#btnLockForSigning")?.addEventListener("click", async () => {
      const digest = await window.PPM_API.sha256Hex(serializePlanForHash(st, plan));
      plan.lockedForSigning = true;
      plan.lockedDocSha256 = digest;
      plan.status = "Out for Signature";
      logAudit(plan, `Frozen version v${plan.version} for approval routing (SHA-256: ${digest}).`);
      await persistStudy(`Plan v${plan.version} frozen & routed to ${approvers.length} approver(s)!`);
      renderApprovalView(container, st, plan);
    });

    container.querySelectorAll("[data-del-app]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        plan.approvers.splice(Number(btn.getAttribute("data-del-app")), 1);
        await persistStudy("Removed approver.");
        renderApprovalView(container, st, plan);
      });
    });

    container.querySelector("#btnAddApprover")?.addEventListener("click", () => {
      openModal(
        "Add Designated Plan Approver",
        `
        <form id="formAddApp">
          <label class="field"><span>Approver Full Printed Name</span><input type="text" id="apName" required placeholder="e.g., Dr. Elena Vance" /></label>
          <label class="field"><span>Functional Role / Title</span><input type="text" id="apRole" required placeholder="e.g., Sponsor Medical Monitor" /></label>
          <label class="field"><span>Authorized Login Email</span><input type="email" id="apEmail" required placeholder="e.vance@sponsor.com" /></label>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
            <button type="button" class="btn btn-outline" id="cancelAp">Cancel</button>
            <button type="submit" class="btn btn-primary">Add Approver</button>
          </div>
        </form>
        `
      );
      document.getElementById("cancelAp")?.addEventListener("click", closeModal);
      document.getElementById("formAddApp")?.addEventListener("submit", async (e) => {
        e.preventDefault();
        plan.approvers.push({
          id: uid("app"),
          name: document.getElementById("apName").value.trim(),
          role: document.getElementById("apRole").value.trim(),
          email: document.getElementById("apEmail").value.trim(),
          order: plan.approvers.length + 1,
          signed: false,
          signedAtUtc: null,
          signatureMeaning: "",
          signatureId: "",
          docSha256: "",
        });
        logAudit(plan, `Added required approver: ${document.getElementById("apName").value.trim()} (${document.getElementById("apRole").value.trim()}).`);
        closeModal();
        await persistStudy("Added plan approver!");
        renderApprovalView(container, st, plan);
      });
    });

    // Execute 21 CFR Part 11 Re-Authentication Signature Modal
    container.querySelectorAll("[data-sign-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-sign-idx"));
        const appRow = plan.approvers[idx];
        const curUser = window.PPM_API.state.user || {};
        const defaultEmail = window.PPM_API.state.mode === "cloud" ? curUser.email : appRow.email;

        openModal(
          "✍️ Execute 21 CFR Part 11 Electronic Signature",
          `
          <form id="formPart11Sign">
            <div style="background:#f0fdf4;border:1px solid #a7f3d0;border-radius:8px;padding:10px 12px;font-size:12px;margin-bottom:12px;">
              <strong>Document:</strong> [${esc(plan.code)}] ${esc(plan.title)} · v${esc(plan.version)}<br/>
              <strong>Bound SHA-256 Digest (§11.70):</strong> <code style="word-break:break-all;">${esc(plan.lockedDocSha256)}</code>
            </div>
            <div class="grid-2">
              <label class="field"><span>Signer Printed Name (§11.50)</span><input type="text" id="sigPrintedName" value="${esc(appRow.name)}" required /></label>
              <label class="field"><span>Functional Role</span><input type="text" id="sigRole" value="${esc(appRow.role)}" required /></label>
            </div>
            <label class="field">
              <span>Meaning of Signature (21 CFR §11.50)</span>
              <select id="sigMeaning" required>
                <option value="Technical & Functional Line Approval">Technical &amp; Functional Line Approval</option>
                <option value="Author Content & GCP Verification">Author Content &amp; GCP Verification</option>
                <option value="Medical & Safety Governance Approval">Medical &amp; Safety Governance Approval</option>
                <option value="Sponsor Quality / Compliance Final Approval">Sponsor Quality / Compliance Final Approval</option>
              </select>
            </label>
            <div class="grid-2">
              <label class="field"><span>Re-Enter User ID / Email (§11.200)</span><input type="email" id="sigEmail" value="${esc(defaultEmail)}" required autocomplete="username" /></label>
              <label class="field"><span>Re-Enter Password (§11.200)</span><input type="password" id="sigPw" required placeholder="Enter password to authenticate" autocomplete="current-password" /></label>
            </div>
            <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;color:#334155;margin:10px 0;">
              <input type="checkbox" id="sigAttest" required style="margin-top:3px;" />
              <span>Pursuant to 21 CFR Part 11 (§11.50, §11.100, §11.200), I attest that this electronic signature is the legally binding equivalent of my traditional handwritten signature for the above-identified record.</span>
            </label>
            <div id="sigErrBox" class="auth-error hidden"></div>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
              <button type="button" class="btn btn-outline" id="cancelSig">Cancel</button>
              <button type="submit" class="btn btn-primary">Authenticate &amp; Sign Record</button>
            </div>
          </form>
          `
        );
        document.getElementById("cancelSig")?.addEventListener("click", closeModal);
        document.getElementById("formPart11Sign")?.addEventListener("submit", async (e) => {
          e.preventDefault();
          const errBox = document.getElementById("sigErrBox");
          errBox.classList.add("hidden");
          try {
            const cert = await window.PPM_API.executePart11Signature({
              studyId: st.id,
              studyCode: st.code,
              planId: plan.id,
              planTitle: plan.title,
              planVersion: plan.version,
              docSha256: plan.lockedDocSha256,
              printedName: document.getElementById("sigPrintedName").value.trim(),
              signerRole: document.getElementById("sigRole").value.trim(),
              signatureMeaning: document.getElementById("sigMeaning").value,
              email: document.getElementById("sigEmail").value.trim(),
              password: document.getElementById("sigPw").value,
            });

            appRow.name = cert.printedName;
            appRow.role = cert.role;
            appRow.email = cert.email;
            appRow.signed = true;
            appRow.signedAtUtc = cert.signedAtUtc;
            appRow.signatureMeaning = cert.meaning;
            appRow.signatureId = cert.id;
            appRow.docSha256 = cert.docSha256;

            const everyoneSigned = plan.approvers.every((x) => x.signed);
            if (everyoneSigned) plan.status = "Effective";

            logAudit(
              plan,
              `21 CFR Part 11 Electronic Signature executed by ${cert.printedName} <${cert.email}> (${cert.meaning}; Cert ${cert.id}; SHA-256 ${cert.docSha256.slice(0, 16)}...).${everyoneSigned ? " Plan is now EFFECTIVE." : ""}`
            );
            closeModal();
            await persistStudy(everyoneSigned ? `${plan.title} v${plan.version} is now EFFECTIVE!` : "Electronic signature recorded!");
            renderAll();
          } catch (err) {
            errBox.textContent = err.message || "Re-authentication failed.";
            errBox.classList.remove("hidden");
          }
        });
      });
    });

    container.querySelector("#btnFinalWordExport")?.addEventListener("click", () => exportPlanWordDoc(st, plan));
    container.querySelector("#btnPrintPdf")?.addEventListener("click", () => window.print());
  }

  // ==========================================================================
  // EXPORT FINAL FORMATTED WORD (.doc) WITH PART 11 CERTIFICATE OR BLOCKS
  // ==========================================================================
  function exportPlanWordDoc(st, plan) {
    const isPart11 = plan.signatureMode !== "external_docusign";
    const sigSectionHtml = isPart11
      ? `
        <h2>Electronic Approval &amp; 21 CFR Part 11 Signature Manifest</h2>
        <p style="font-size:9pt;color:#334155;">Bound Cryptographic SHA-256 Document Digest (21 CFR §11.70): <code>${esc(plan.lockedDocSha256 || "DRAFT-UNFROZEN")}</code></p>
        <table>
          <thead><tr><th>Printed Name (§11.50)</th><th>Role</th><th>Email</th><th>Meaning of Signature (§11.50)</th><th>UTC Timestamp &amp; Certificate ID</th></tr></thead>
          <tbody>
            ${(plan.approvers || [])
              .map(
                (a) => `<tr>
                  <td><strong>${esc(a.name)}</strong></td>
                  <td>${esc(a.role)}</td>
                  <td>${esc(a.email)}</td>
                  <td>${esc(a.signed ? a.signatureMeaning : "Pending")}</td>
                  <td>${a.signed ? `${esc(a.signedAtUtc)}<br/><code>${esc(a.signatureId)}</code>` : "<em>Unsigned</em>"}</td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table>
      `
      : `
        <h2>Designated Approver Signature Page (For External DocuSign Part 11 / Veeva Vault Execution)</h2>
        <table>
          <thead><tr><th>Approver Name</th><th>Functional Role</th><th>Signature</th><th>Date</th></tr></thead>
          <tbody>
            ${(plan.approvers || [])
              .map((a) => `<tr><td><strong>${esc(a.name)}</strong><br/>${esc(a.email)}</td><td>${esc(a.role)}</td><td style="height:28pt;">&nbsp;</td><td>&nbsp;</td></tr>`)
              .join("")}
          </tbody>
        </table>
      `;

    const sectionsHtml = (plan.sections || [])
      .map((sec) => {
        const blocksHtml = (sec.blocks || [])
          .map((b) => {
            if (b.type === "callout") {
              return `<div style="background:#ecfdf5;border-left:3pt solid #059669;padding:7pt 10pt;margin:6pt 0;font-weight:bold;color:#065f46;">${esc(b.text)}</div>`;
            }
            if (b.type === "subheading") {
              return `<h3 style="color:#1e3a8a;margin:8pt 0 3pt;">${esc(b.text)}</h3>`;
            }
            if (b.type === "bullet") {
              return `<p style="margin:3pt 0 3pt 14pt;">&bull; ${esc(b.text)}</p>`;
            }
            if (b.type === "table") {
              return `
                <table>
                  <thead><tr>${(b.headers || []).map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
                  <tbody>
                    ${(b.rows || []).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}
                  </tbody>
                </table>
              `;
            }
            return `<p style="margin:4pt 0;">${esc(b.text)}</p>`;
          })
          .join("");
        return `<h2>${esc(sec.heading)}</h2>${blocksHtml}`;
      })
      .join("");

    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
      <head><meta charset="utf-8"><title>${esc(st.code)} — ${esc(plan.title)}</title>
      <style>
        body { font-family: Calibri, Arial, sans-serif; color: #0f172a; font-size: 10.5pt; line-height: 1.45; }
        h1 { color: #0b1528; border-bottom: 2pt solid #2563eb; padding-bottom: 4pt; font-size: 18pt; }
        h2 { color: #0b1528; background: #f1f5f9; padding: 4pt 7pt; margin-top: 14pt; font-size: 12.5pt; border-left: 3pt solid #2563eb; }
        table { border-collapse: collapse; width: 100%; margin: 6pt 0 10pt; font-size: 9.5pt; }
        th { background: #0b1528; color: #ffffff; padding: 5pt; border: 1pt solid #cbd5e1; text-align: left; }
        td { padding: 5pt; border: 1pt solid #cbd5e1; vertical-align: top; }
      </style></head>
      <body>
        <p style="color:#2563eb;font-weight:bold;margin:0;">${esc(st.sponsor.toUpperCase())} · STUDY ${esc(st.code)} (${esc(st.acronym || "")}) · DIA eTMF ${esc(plan.etmfArtifact || "01.01")}</p>
        <h1>${esc(plan.title)} (Version ${esc(plan.version)} — ${esc(plan.status)})</h1>
        <p><strong>Regulatory Basis:</strong> ${(plan.regulatoryCitations || []).map(esc).join(" · ")}</p>
        <p>${esc(plan.intro || "")}</p>
        ${sectionsHtml}
        ${sigSectionHtml}
      </body></html>
    `;

    const blob = new Blob(["\ufeff", html], { type: "application/msword" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${st.code}_${plan.code}_${plan.title.replace(/[^A-Za-z0-9]+/g, "_")}_v${plan.version}.doc`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${st.code} ${plan.title} (.doc)!`);
  }

  // ==========================================================================
  // ADD CUSTOM PLAN / UPLOAD SPONSOR .docx MODAL & NEW STUDY MODAL
  // ==========================================================================
  function openAddCustomPlanModal() {
    const st = getActiveStudy();
    if (!st) return;
    openModal(
      "+ Add Custom Plan / Manual or Upload Sponsor .docx Template",
      `
      <form id="formCustomPlan">
        <p style="font-size:12.5px;color:#475569;margin-top:0;">Add a study-specific plan or manual not in the default 19-plan suite (e.g., <em>Biospecimen &amp; Biobanking Manual</em>, <em>Radiation Dosimetry Manual</em>, <em>Home Health Nursing Manual</em>, <em>Endpoint Adjudication Charter</em>) — either from a clean GCP scaffold or by uploading your own <code>.docx</code> template.</p>
        <div class="grid-2">
          <label class="field"><span>Short Code</span><input type="text" id="cpCode" required placeholder="e.g., BIO" maxlength="8" /></label>
          <label class="field"><span>DIA eTMF Artifact #</span><input type="text" id="cpEtmf" value="08.01.04" required /></label>
        </div>
        <label class="field"><span>Plan / Manual Title</span><input type="text" id="cpTitle" required placeholder="e.g., Translational Biospecimen and Biobanking Manual" /></label>
        <label class="field"><span>Functional Category</span>
          <select id="cpCat">
            <option>Central &amp; Specialty Testing</option>
            <option>Clinical Operations</option>
            <option>Quality &amp; Compliance</option>
            <option>Safety &amp; Pharmacovigilance</option>
            <option>IP &amp; Clinical Supply</option>
            <option>Data Management</option>
            <option>Governance &amp; Vendor Oversight</option>
          </select>
        </label>
        <label class="field">
          <span>Optional: Upload Sponsor Corporate <code>.docx</code> Template</span>
          <input type="file" id="cpDocxFile" accept=".docx" />
        </label>
        <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:8px 0;">
          <input type="checkbox" id="cpSaveLibrary" checked />
          <span>Also save to our Sponsor Reusable Plan Library for future studies</span>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="cancelCp">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Plan &amp; Open Studio &rarr;</button>
        </div>
      </form>
      `
    );
    document.getElementById("cancelCp")?.addEventListener("click", closeModal);
    document.getElementById("formCustomPlan")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const code = document.getElementById("cpCode").value.trim().toUpperCase();
      const title = document.getElementById("cpTitle").value.trim();
      const category = document.getElementById("cpCat").value;
      const etmf = document.getElementById("cpEtmf").value.trim();
      const file = document.getElementById("cpDocxFile").files?.[0];

      let intro = `This ${title} defines study-specific operational procedures, quality controls, and regulatory responsibilities for study ${st.code} (${st.sponsor}) per ICH E6(R3).`;
      let sections = [
        {
          heading: "Document control",
          blocks: [
            {
              type: "table",
              headers: ["Field", "Entry"],
              rows: [
                ["Protocol number", st.code],
                ["Sponsor", st.sponsor],
                ["Plan version", "1.0"],
              ],
            },
          ],
        },
        {
          heading: "1. Purpose, Scope & CtQ Alignment",
          blocks: [
            {
              type: "callout",
              text: `⚖️ PODIUM COMPLIANCE ALIGNMENT: Scaled to ${st.code} CtQ factors (${(st.complianceConnection?.ctqFactors || []).slice(0, 3).join("; ") || "per RACT"}).`,
            },
            { type: "p", text: `All personnel executing procedures under this ${title} shall complete documented training prior to performing study tasks per ICH E6(R3) §2.3.` },
          ],
        },
        {
          heading: "2. Operational Workflow, Responsibilities & Escalation SLAs",
          blocks: [
            { type: "bullet", text: "Primary operational owner: [Decision: specify Sponsor/CRO/Vendor role and 24h escalation contact]" },
          ],
        },
      ];
      let importedComments = [];
      let origin = "Sponsor Custom Plan Addition";

      if (file) {
        try {
          const parsed = await window.PPM_DOCX.parseDocxFile(file);
          intro = parsed.intro || intro;
          sections = parsed.sections;
          importedComments = parsed.comments || [];
          origin = `Sponsor Uploaded .docx (${file.name})`;
        } catch (err) {
          showToast(err.message || "Could not parse .docx; using standard scaffold.");
        }
      }

      const newPlan = {
        id: uid("plan"),
        templateId: uid("tpl_custom"),
        code,
        title,
        category,
        etmfArtifact: etmf,
        templateOrigin: origin,
        regulatoryCitations: ["ICH E6(R3) Principle 7", "21 CFR Part 312 / Part 11"],
        version: "1.0",
        status: importedComments.length ? "In Adjudication" : "Customized Draft",
        signatureMode: "part11_native",
        lockedForSigning: false,
        lockedDocSha256: "",
        customizedFromCompliance: true,
        qcReport: null,
        intro,
        sections,
        decisionsAndComments: importedComments,
        approvers: [
          {
            id: uid("app"),
            name: `${window.PPM_API.state.user?.firstName || "Functional"} ${window.PPM_API.state.user?.lastName || "Lead"}`.trim(),
            role: "Sponsor Functional & Quality Approver",
            email: window.PPM_API.state.user?.email || "plans@cadenceclinical.com",
            order: 1,
            signed: false,
            signedAtUtc: null,
            signatureMeaning: "",
            signatureId: "",
            docSha256: "",
          },
        ],
        auditTrail: [
          { timestamp: new Date().toISOString(), actor: window.PPM_API.state.user?.firstName || "Sponsor", action: `Created custom plan '${title}' (${origin}).` },
        ],
      };

      if (document.getElementById("cpSaveLibrary").checked) {
        await window.PPM_API.saveCustomTemplate({
          id: newPlan.templateId,
          code,
          title,
          category,
          etmfArtifact: etmf,
          origin,
          intro,
          sections,
        });
      }

      st.plans.unshift(newPlan);
      appState.activePlanId = newPlan.id;
      appState.activeView = "editor";
      closeModal();
      await persistStudy(`Added '${title}' to ${st.code} (${st.plans.length} total plans)!`);
      renderAll();
    });
  }

  function openNewStudyModal() {
    openModal(
      "Initialize New Study Plan Suite (19-Plan Library)",
      `
      <form id="formNewPlanStudy">
        <div class="grid-2">
          <label class="field"><span>Protocol / Study Code</span><input type="text" id="nsCode" required placeholder="e.g., CARD-210" /></label>
          <label class="field"><span>Acronym</span><input type="text" id="nsAcr" placeholder="e.g., PULSE-HF" /></label>
        </div>
        <div class="grid-2">
          <label class="field"><span>Sponsor Name</span><input type="text" id="nsSpon" required placeholder="e.g., BioHorizon Immunology" /></label>
          <label class="field"><span>Phase</span><select id="nsPhase"><option>Phase I</option><option>Phase II</option><option selected>Phase III</option><option>Phase IV</option></select></label>
        </div>
        <label class="field"><span>Official Protocol Title / Indication</span><input type="text" id="nsTitle" required placeholder="Full study title..." /></label>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="cancelNs">Cancel</button>
          <button type="submit" class="btn btn-primary">Provision All 19 Plans &rarr;</button>
        </div>
      </form>
      `
    );
    document.getElementById("cancelNs")?.addEventListener("click", closeModal);
    document.getElementById("formNewPlanStudy")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      await ingestUpstreamJson({
        schema: "cadence.podium.compliance.v1",
        study: {
          code: document.getElementById("nsCode").value.trim().toUpperCase(),
          acronym: document.getElementById("nsAcr").value.trim(),
          sponsor: document.getElementById("nsSpon").value.trim(),
          phase: document.getElementById("nsPhase").value,
          indication: document.getElementById("nsTitle").value.trim(),
        },
        ctqFactors: [],
        ractRows: [],
        qtls: [],
        kris: [],
        planDirectives: [],
      });
      closeModal();
      appState.activeView = "portfolio";
      renderAll();
    });
  }

  function openSupportModal() {
    const st = getActiveStudy();
    openModal(
      "💬 Ask Cadence Clinical Support",
      `
      <form id="formSupport">
        <label class="field"><span>Subject</span><input type="text" id="supSubj" value="Plans & Manuals Question — ${esc(st ? st.code : "")}" required /></label>
        <label class="field"><span>Message</span><textarea id="supMsg" rows="4" required placeholder="Questions about GCP templates, Part 11 sign-off, or Upstream sync..."></textarea></label>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
          <button type="button" class="btn btn-outline" id="cancelSup">Cancel</button>
          <button type="submit" class="btn btn-primary">Send to Cadence Inbox</button>
        </div>
      </form>
      `
    );
    document.getElementById("cancelSup")?.addEventListener("click", closeModal);
    document.getElementById("formSupport")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await window.PPM_API.sendSupportMessage(
          document.getElementById("supSubj").value.trim(),
          document.getElementById("supMsg").value.trim(),
          st ? st.code : ""
        );
        closeModal();
        showToast("Sent to Cadence Admin Support Inbox!");
      } catch (err) {
        showToast(err.message || "Unable to send message.");
      }
    });
  }

  function renderView() {
    const container = document.getElementById("viewContainer");
    const st = getActiveStudy();
    const plan = getActivePlan();
    if (!container || !st) return;

    if (appState.activeView === "portfolio") renderPortfolioView(container, st);
    else if (appState.activeView === "editor" && plan) renderEditorView(container, st, plan);
    else if (appState.activeView === "adjudicate" && plan) renderAdjudicateView(container, st, plan);
    else if (appState.activeView === "advisor_qc" && plan) renderAdvisorQcView(container, st, plan);
    else if (appState.activeView === "approval" && plan) renderApprovalView(container, st, plan);
  }

  function renderAll() {
    renderShellMeta();
    renderView();
  }

  // ==========================================================================
  // BOOTSTRAP & URL HANDOFFS (?sso=, ?ingestCompliance=)
  // ==========================================================================
  async function bootWorkspace() {
    const u = window.PPM_API.state.user || {};
    document.getElementById("authGate").classList.add("hidden");
    document.getElementById("userNameDisplay").textContent = `${u.firstName || "Clinical"} ${u.lastName || ""}`.trim();
    document.getElementById("userOrgDisplay").textContent = u.organization || "Cadence Clinical";
    document.getElementById("modeBadge").textContent = window.PPM_API.state.mode === "cloud" ? "Cloud DB" : "Local Preview";

    appState.studies = await window.PPM_API.listStudies();
    appState.customTemplates = await window.PPM_API.listCustomTemplates();
    if (appState.studies.length > 0 && !appState.activeStudyId) {
      appState.activeStudyId = appState.studies[0].id;
      appState.activePlanId = appState.studies[0].plans?.[0]?.id || "";
    }

    const params = new URLSearchParams(window.location.search);
    const ingestComp = params.get("ingestCompliance");
    if (ingestComp) {
      try {
        const parsed = decodeBase64UrlJson(ingestComp);
        await ingestUpstreamJson(parsed);
        params.delete("ingestCompliance");
        window.history.replaceState({}, "", window.location.pathname + (params.toString() ? "?" + params.toString() : ""));
      } catch (_e) {
        showToast("Could not parse Podium Compliance handoff payload.");
      }
    }

    renderAll();
  }

  async function init() {
    document.getElementById("modalCloseBtn")?.addEventListener("click", closeModal);
    document.getElementById("modalBackdrop")?.addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") closeModal();
    });

    document.getElementById("studySelect")?.addEventListener("change", (e) => {
      appState.activeStudyId = e.target.value;
      const st = getActiveStudy();
      appState.activePlanId = st?.plans?.[0]?.id || "";
      renderAll();
    });

    document.getElementById("planSelect")?.addEventListener("change", (e) => {
      appState.activePlanId = e.target.value;
      if (appState.activeView === "portfolio") appState.activeView = "editor";
      renderAll();
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        appState.activeView = btn.dataset.view;
        renderAll();
      });
    });

    document.getElementById("btnNewStudy")?.addEventListener("click", openNewStudyModal);
    document.getElementById("btnAddCustomPlanTop")?.addEventListener("click", openAddCustomPlanModal);
    document.getElementById("btnAskSupport")?.addEventListener("click", openSupportModal);

    document.getElementById("btnExportActiveWord")?.addEventListener("click", () => {
      const st = getActiveStudy();
      const pl = getActivePlan();
      if (st && pl) exportPlanWordDoc(st, pl);
    });

    document.getElementById("upstreamJsonInput")?.addEventListener("change", async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        await ingestUpstreamJson(parsed);
        renderAll();
      } catch (_err) {
        showToast("Invalid .compliance.json or .usdm.json file.");
      }
      e.target.value = "";
    });

    document.getElementById("btnLogout")?.addEventListener("click", async () => {
      await window.PPM_API.logout();
      window.location.reload();
    });

    const params = new URLSearchParams(window.location.search);
    const ssoToken = params.get("sso");
    if (ssoToken) {
      try {
        await window.PPM_API.exchangeSso(ssoToken);
        params.delete("sso");
        window.history.replaceState({}, "", window.location.pathname + (params.toString() ? "?" + params.toString() : ""));
        await bootWorkspace();
        return;
      } catch (err) {
        showToast(err.message || "SSO sign-in failed.");
      }
    }

    const session = await window.PPM_API.checkSession();
    if (session.mode === "local" || session.user) {
      await bootWorkspace();
      return;
    }

    const gate = document.getElementById("authGate");
    const setupFields = document.getElementById("setupFields");
    const authTitle = document.getElementById("authTitle");
    const authSubmit = document.getElementById("authSubmitBtn");
    const authErr = document.getElementById("authError");
    gate.classList.remove("hidden");

    const isSetup = Boolean(session.needsSetup);
    if (isSetup) {
      setupFields.classList.remove("hidden");
      authTitle.textContent = "Initialize Podium Plans & Manuals Admin";
      authSubmit.textContent = "Create Admin & Launch";
    }

    document.getElementById("authForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      authErr.classList.add("hidden");
      try {
        const email = document.getElementById("authEmail").value.trim();
        const password = document.getElementById("authPassword").value;
        if (isSetup) {
          await window.PPM_API.setupAdmin({
            firstName: document.getElementById("authFirstName").value.trim() || "Admin",
            lastName: document.getElementById("authLastName").value.trim(),
            functionalTitle: document.getElementById("authTitleInput").value.trim(),
            organization: document.getElementById("authOrg").value.trim() || "Cadence Clinical",
            email,
            password,
          });
        } else {
          await window.PPM_API.login(email, password);
        }
        await bootWorkspace();
      } catch (err) {
        authErr.textContent = err.message || "Authentication failed.";
        authErr.classList.remove("hidden");
      }
    });
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
    else init();
  }
})();
