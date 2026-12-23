/* ============================================================================
 * Podium Plans & Manuals — Pre-Populated Study Workspaces (ONC-301 & IMM-204)
 * Instantiates the 19-Plan Library customized with Podium Source (USDM + IB)
 * and Podium Compliance (CtQs, TransCelerate RACT, QTLs, KRIs & Directives).
 * ============================================================================ */
(function () {
  function clone(v) {
    return JSON.parse(JSON.stringify(v));
  }

  function replaceStudyTokens(text, ctx) {
    if (!text) return "";
    return String(text)
      .replace(/\[Protocol:\s*number\]/gi, ctx.code)
      .replace(/\[Protocol:\s*full title\]/gi, ctx.officialTitle)
      .replace(/\[Protocol:\s*version,\s*date\]/gi, `${ctx.protocolVersion} (${ctx.protocolDate})`)
      .replace(/\[Protocol:\s*sponsor name\]/gi, ctx.sponsor)
      .replace(/\[Protocol:\s*randomization ratio\]/gi, ctx.randomizationRatio)
      .replace(/\[Protocol:\s*imaging frequency and window\]/gi, ctx.imagingSchedule)
      .replace(/\[Source:\s*Investigator's Brochure[^\]]*\]/gi, `${ctx.ibVersion} — ${ctx.ibHeadline}`)
      .replace(/\[Source:\s*site list\s*-\s*countries\]/gi, `${ctx.plannedCountries} countries (${ctx.plannedSites} sites)`)
      .replace(/\[Source:\s*Podium Compliance CtQ Factors\]/gi, ctx.ctqSummary);
  }

  function hydratePlanFromTemplate(tpl, ctx, overrides) {
    const ov = overrides || {};
    const sections = clone(tpl.sections || []).map((sec) => {
      const blocks = (sec.blocks || []).map((b) => {
        if (b.type === "table") {
          return {
            type: "table",
            headers: b.headers || [],
            rows: (b.rows || []).map((row) => row.map((cell) => replaceStudyTokens(cell, ctx))),
          };
        }
        return { ...b, text: replaceStudyTokens(b.text, ctx) };
      });
      return { heading: sec.heading, blocks };
    });

    // Inject Podium Compliance Risk-Proportionate Control Box into Section 1 if customized
    if (ov.complianceInjectedRule && sections.length > 3) {
      sections[3].blocks.unshift({
        type: "callout",
        text: `⚖️ PODIUM COMPLIANCE RISK-PROPORTIONATE DIRECTIVE: ${ov.complianceInjectedRule}`,
      });
    }

    const defaultApprovers = (tpl.defaultApproverRoles || ["Functional Lead", "Clinical Quality Lead"]).map((roleName, i) => ({
      id: `app_${tpl.code.toLowerCase()}_${i + 1}`,
      name: i === 0 ? ctx.defaultLeadName : i === 1 ? ctx.defaultMedName : "David Nader",
      role: roleName,
      email: i === 0 ? ctx.defaultLeadEmail : i === 1 ? ctx.defaultMedEmail : "plans@cadenceclinical.com",
      order: i + 1,
      signed: false,
      signedAtUtc: null,
      signatureMeaning: "",
      signatureId: "",
      docSha256: "",
    }));

    return {
      id: `plan_${ctx.code.toLowerCase().replace(/[^a-z0-9]/g, "")}_${tpl.code.toLowerCase()}`,
      templateId: tpl.id,
      code: tpl.code,
      title: tpl.title,
      category: tpl.category,
      etmfArtifact: tpl.etmfArtifact,
      templateOrigin: tpl.origin,
      regulatoryCitations: clone(tpl.regulatoryCitations || []),
      version: ov.version || "1.0",
      status: ov.status || "Draft", // Draft | In Adjudication | QC Passed | Out for Signature | Effective
      signatureMode: ov.signatureMode || "part11_native", // part11_native | external_docusign
      lockedForSigning: Boolean(ov.lockedForSigning),
      lockedDocSha256: ov.lockedDocSha256 || "",
      customizedFromCompliance: Boolean(ov.customizedFromCompliance),
      qcReport: ov.qcReport || null,
      intro: replaceStudyTokens(tpl.intro || "", ctx),
      sections,
      decisionsAndComments: ov.decisionsAndComments || [],
      approvers: ov.approvers || defaultApprovers,
      auditTrail: ov.auditTrail || [
        {
          timestamp: "2026-12-01T09:00:00Z",
          actor: "Podium Plans System",
          action: `Initialized from ${tpl.origin} and linked to ${ctx.protocolVersion} + ${ctx.ibVersion}.`,
        },
      ],
    };
  }

  function buildOnc301(lib) {
    const ctx = {
      code: "ONC-301",
      acronym: "AURORA-3",
      officialTitle: "Phase III Randomized Open-Label Trial of APX-740 (B7-H4 ADC) vs. Docetaxel in 2L Metastatic NSCLC",
      sponsor: "Apex BioTherapeutics",
      phase: "Phase III",
      protocolVersion: "Protocol v1.0 Final",
      protocolDate: "2026-11-28",
      ibVersion: "IB Edition 4.0",
      ibHeadline: "RSI Section 6: 5.5% ILD/Pneumonitis (mandatory Grade 1 hold), 1.8x CYP3A4 DDI, -80°C storage & 5% Dextrose-only dilution",
      randomizationRatio: "1:1 Stratified (B7-H4 TPS, ECOG, Prior Taxane)",
      imagingSchedule: "Every 6 weeks (+/- 7 days) per RECIST v1.1 BICR",
      plannedCountries: 14,
      plannedSites: 115,
      plannedEnrollment: 480,
      ctqSummary: "Grade >=1 ILD/Pneumonitis Hold, CYP3A4 Washout, Symmetric Q6W BICR Scans, D5W-Only IP Dilution",
      defaultLeadName: "Sarah Chen",
      defaultLeadEmail: "s.chen@apexbiotherapeutics.com",
      defaultMedName: "Dr. Elena Vance",
      defaultMedEmail: "e.vance@apexbiotherapeutics.com",
    };

    const overridesByCode = {
      CMP: {
        status: "In Adjudication",
        customizedFromCompliance: true,
        complianceInjectedRule:
          "100% SDV/SDR strictly on Informed Consent (first 3 screened + 25% sample), Eligibility & CYP3A4 Washout, RECIST Scan Dates, SAEs/Pulmonary & Ocular AESIs, and IP Dose Holds; 15% risk-sampled SDV on routine vitals/chemistry. First IMV within 10 business days of 1st randomized participant.",
        decisionsAndComments: [
          {
            id: "dec_cmp_1",
            type: "decision",
            section: "2. Source Data Verification (SDV) vs. Source Data Review (SDR) Scope",
            author: "CRO Monitoring Director",
            role: "Clinical Operations",
            date: "2026-12-01",
            topic: "ICF Verification Rate at High-Enrolling Community Oncology Sites",
            comment: "34 of 115 sites are community networks new to ADCs. Should we require 100% ICF SDV across ALL randomized subjects rather than first 3 + 25%?",
            regulatoryCitation: "ICH E6(R3) §2.8 & §3.10.1.2 (Risk-Proportionate Verification of Essential Consent)",
            optionA: "100% ICF SDV for 100% of randomized subjects across all 115 sites (adds ~110 CRA hours, zero consent gap risk)",
            optionB: "100% ICF SDV for all subjects at new ADC community sites (34 sites); first 3 + 25% at experienced academic centers",
            recommendation: "Adopt Option A — Informed Consent is binary regulatory bedrock during FDA BIMO inspections (21 CFR Part 50).",
            status: "open",
            resolution: "",
          },
          {
            id: "dec_cmp_2",
            type: "comment",
            section: "3. Site Qualification, Initiation (SIV), Routine (IMV), and Close-Out (COV)",
            author: "Dr. Elena Vance",
            role: "Medical Monitor",
            date: "2026-12-01",
            topic: "Mandatory ILD Case-Simulation Sign-Off Prior to Greenlight",
            comment: "Ensure Section 3 explicitly locks IRT greenlight until the PI and Sub-Is complete the 15-minute Grade 1 asymptomatic pneumonitis case module.",
            regulatoryCitation: "ICH E6(R3) §2.3 & IB Ed. 4.0 RSI",
            optionA: "Hard SIV Prerequisite Gate before IRT Site Activation",
            optionB: "Allow completion within 14 days post-SIV before first infusion",
            recommendation: "Hard SIV Prerequisite Gate before IRT Site Activation.",
            status: "open",
            resolution: "",
          },
        ],
      },
      SMP: {
        status: "Out for Signature",
        customizedFromCompliance: true,
        lockedForSigning: true,
        lockedDocSha256: "9f4b8c2d71a0e653b88e21944c1099f8342d5a7c11e8b302a67d4f8912bc5e01",
        complianceInjectedRule:
          "24-hour expedited reporting for all SAEs and Grade >=1 ILD/Pneumonitis AESIs; pre-cycle EDC respiratory & SpO2 confirmation required to unlock IRT vial assignment; independent Pulmonary Adjudication Committee review.",
        qcReport: {
          qcScore: 97,
          readinessVerdict: "Ready for Part 11 Routing",
          summary: "Passed ICH E6(R3) §3.13, ICH E2A/E2F, and 21 CFR 312.32 audit. Timelines align 100% with MMP and DMP.",
          findings: [],
        },
        approvers: [
          {
            id: "app_smp_1",
            name: "Dr. Elena Vance",
            role: "Sponsor Medical Monitor",
            email: "e.vance@apexbiotherapeutics.com",
            order: 1,
            signed: true,
            signedAtUtc: "2026-12-01T16:10:22Z",
            signatureMeaning: "Medical & Safety Approval",
            signatureId: "sig-onc301-smp-01",
            docSha256: "9f4b8c2d71a0e653b88e21944c1099f8342d5a7c11e8b302a67d4f8912bc5e01",
          },
          {
            id: "app_smp_2",
            name: "David Nader",
            role: "VP Clinical Operations & Quality",
            email: "plans@cadenceclinical.com",
            order: 2,
            signed: false,
            signedAtUtc: null,
            signatureMeaning: "",
            signatureId: "",
            docSha256: "",
          },
        ],
        auditTrail: [
          { timestamp: "2026-12-01T14:00:00Z", actor: "Sarah Chen", action: "Customized SMP from Podium Source IB Ed. 4.0 + Podium Compliance RACT." },
          { timestamp: "2026-12-01T15:30:00Z", actor: "Claude Opus 5.5 GCP Advisor", action: "Technical QC Passed (Score: 97/100) & Locked v1.0 (SHA-256: 9f4b8c2d...5e01)." },
          { timestamp: "2026-12-01T16:10:22Z", actor: "Dr. Elena Vance", action: "Executed 21 CFR §11.50/§11.200 Electronic Signature (Meaning: Medical & Safety Approval)." },
        ],
      },
      PHARM: {
        status: "Effective",
        version: "1.0",
        customizedFromCompliance: true,
        lockedForSigning: true,
        lockedDocSha256: "4a88e019c7b35d21f0098a3c62b14d9087ec12a44590b1d833c7e6a11029fd44",
        complianceInjectedRule:
          "Mandatory -80°C continuous freezer monitoring, 5% Dextrose-ONLY IV bag dilution (0.9% NaCl strictly prohibited due to precipitation), co-packed 0.2 um PES inline filter, dual-pharmacist preparation sign-off, and <=4-hour room-temperature infusion ceiling.",
        qcReport: {
          qcScore: 99,
          readinessVerdict: "Effective — All Signatures Executed",
          summary: "Full alignment with IB Ed. 4.0 CMC section, ICH E6(R3) §3.15, and 21 CFR 312.59/61.",
          findings: [],
        },
        approvers: [
          {
            id: "app_ph_1",
            name: "Sarah Chen",
            role: "VP Clinical Operations",
            email: "s.chen@apexbiotherapeutics.com",
            order: 1,
            signed: true,
            signedAtUtc: "2026-12-01T11:20:05Z",
            signatureMeaning: "Functional Line Approval",
            signatureId: "sig-onc301-ph-01",
            docSha256: "4a88e019c7b35d21f0098a3c62b14d9087ec12a44590b1d833c7e6a11029fd44",
          },
          {
            id: "app_ph_2",
            name: "David Nader",
            role: "Sponsor Quality Final Approval",
            email: "plans@cadenceclinical.com",
            order: 2,
            signed: true,
            signedAtUtc: "2026-12-01T12:04:51Z",
            signatureMeaning: "Sponsor Quality Final Approval",
            signatureId: "sig-onc301-ph-02",
            docSha256: "4a88e019c7b35d21f0098a3c62b14d9087ec12a44590b1d833c7e6a11029fd44",
          },
        ],
        auditTrail: [
          { timestamp: "2026-12-01T10:15:00Z", actor: "Clinical Supply Lead", action: "Injected D5W-only & 0.2 um filter rules from Podium Compliance RACT #3." },
          { timestamp: "2026-12-01T11:20:05Z", actor: "Sarah Chen", action: "Executed 21 CFR Part 11 Electronic Signature (Functional Line Approval)." },
          { timestamp: "2026-12-01T12:04:51Z", actor: "David Nader", action: "Executed 21 CFR Part 11 Electronic Signature (Sponsor Quality Final Approval) — Plan Effective v1.0." },
        ],
      },
      DMP: {
        status: "In Adjudication",
        customizedFromCompliance: true,
        complianceInjectedRule:
          "Real-time WHODrug strong CYP3A4 inhibitor edit check; automated Q6W calendar scan-window check; zero manual IRT stratum overrides; monthly CDISC ODM cross-vendor reconciliation across 5 specialty vendors.",
        decisionsAndComments: [
          {
            id: "dec_dmp_1",
            type: "decision",
            section: "10. Serious adverse event reconciliation",
            author: "Lead Clinical Data Manager",
            role: "Data Management",
            date: "2026-12-01",
            topic: "Clinical <-> PV Safety Database Reconciliation Cadence",
            comment: "Given high inherent ILD risk and 115 global sites, monthly SAE reconciliation may pile up discrepancies before interim analysis.",
            regulatoryCitation: "ICH E6(R3) §3.16 & 21 CFR 312.32",
            optionA: "Bi-weekly automated SAE/AESI reconciliation between EDC and Argus Safety DB",
            optionB: "Monthly reconciliation expanding to weekly 4 weeks prior to DB lock",
            recommendation: "Adopt Option A (Bi-weekly automated reconciliation) to keep Pulmonary Adjudication & DSMB packages clean continuously.",
            status: "open",
            resolution: "",
          },
        ],
      },
    };

    const plans = lib.map((tpl) => hydratePlanFromTemplate(tpl, ctx, overridesByCode[tpl.code]));

    return {
      id: "ppm_onc_301",
      code: "ONC-301",
      acronym: "AURORA-3",
      sponsor: "Apex BioTherapeutics",
      phase: "Phase III",
      indication: ctx.officialTitle,
      sourceConnection: {
        protocolVersion: ctx.protocolVersion,
        ibVersion: ctx.ibVersion,
        usdmSynced: true,
      },
      complianceConnection: {
        complianceSynced: true,
        ctqCount: 6,
        highRactCount: 5,
        qtlCount: 5,
        kriCount: 7,
        directivesSummary: "Targeted ICH E6(R3) RBQM: 100% SDV on ICF, Eligibility/CYP3A4, Primary BICR PFS, SAEs/ILD AESIs & D5W Pharmacy Prep; 15% routine SDV.",
        ctqFactors: [
          "Early Detection & Mandatory Dose-Hold for Grade >=1 ILD / Pneumonitis",
          "Prohibited Strong CYP3A4 Inhibitor 14-Day Washout & Conmed Screening",
          "Valid Informed Consent & Biomarker Tissue Sub-Study Consent",
          "Symmetric Q6W Radiographic Tumor Assessment & 5-Day BICR DICOM Upload",
          "Central B7-H4 IHC Positivity (TPS >=25%) & IRT Stratification Integrity",
          "APX-740 -80°C Cold Chain, 5% Dextrose-Only Dilution & 0.2 um Filtration",
        ],
      },
      plans,
    };
  }

  function buildImm204(lib) {
    const ctx = {
      code: "IMM-204",
      acronym: "CLARITY-UC",
      officialTitle: "Phase IIb Double-Blind Placebo-Controlled Trial of Oral BHI-204 in Moderate-to-Severe Ulcerative Colitis",
      sponsor: "BioHorizon Immunology",
      phase: "Phase IIb",
      protocolVersion: "Protocol v1.0 Final",
      protocolDate: "2026-11-25",
      ibVersion: "IB Edition 2.0",
      ibHeadline: "RSI: 3.8% reversible ALT/AST >3x ULN (48-72h DILI reflex), mandatory negative IGRA TB & HBV screening",
      randomizationRatio: "1:1:1 Double-Blind (150 mg QD, 300 mg QD, Placebo)",
      imagingSchedule: "Screening & Week 12 HD Central Endoscopy Video",
      plannedCountries: 9,
      plannedSites: 68,
      plannedEnrollment: 240,
      ctqSummary: "Blinded Central Endoscopy >=2 Gate, Pre-Bowel-Prep Daily eDiary >=4/7d, IGRA/HBV & Hy's Law Alerts, Corticosteroid Stability",
      defaultLeadName: "Dr. Marcus Sterling",
      defaultLeadEmail: "m.sterling@biohorizon.io",
      defaultMedName: "Claire Meyer",
      defaultMedEmail: "c.meyer@biohorizon.io",
    };

    const plans = lib.map((tpl) =>
      hydratePlanFromTemplate(tpl, ctx, tpl.code === "CMP" ? {
        status: "Customized Draft",
        customizedFromCompliance: true,
        complianceInjectedRule:
          "100% SDV/SDR on ICF, TB/HBV Eligibility, Central Endoscopy Dates, Oral Corticosteroid Stability Logs, and Hepatic >3x ULN Alerts; 15% routine sampling.",
      } : {})
    );

    return {
      id: "ppm_imm_204",
      code: "IMM-204",
      acronym: "CLARITY-UC",
      sponsor: "BioHorizon Immunology",
      phase: "Phase IIb",
      indication: ctx.officialTitle,
      sourceConnection: {
        protocolVersion: ctx.protocolVersion,
        ibVersion: ctx.ibVersion,
        usdmSynced: true,
      },
      complianceConnection: {
        complianceSynced: true,
        ctqCount: 5,
        highRactCount: 3,
        qtlCount: 2,
        kriCount: 3,
        directivesSummary: "Central Endoscopy + BYOD eDiary RBQM with 48-72h Hepatic >3x ULN Reflex Surveillance.",
        ctqFactors: [
          "Blinded Central Endoscopy Video Quality & Baseline Score >=2 Gate",
          "Daily Patient BYOD eDiary Completion (>=4 of 7 Non-Bowel-Prep Days)",
          "Latent TB (IGRA), HBV Screening & Hy's Law Hepatic Stopping Rules",
          "Stable Background Oral Corticosteroid Dose Through Week 12",
          "1:1:1 Double-Blind Blister Kit Integrity",
        ],
      },
      plans,
    };
  }

  function buildCrd405(lib) {
    const ctx = {
      code: "CRD-405",
      acronym: "VALOR-HF",
      officialTitle: "VALOR-HF: Phase III Randomized, Double-Blind, Placebo-Controlled Outcomes Study of Selective Cardiac Myosin Modulator VGC-405 in Chronic Heart Failure (HFrEF)",
      sponsor: "Vanguard Cardiometabolics, Inc.",
      phase: "Phase III",
      protocolVersion: "Protocol v2.0 Final",
      protocolDate: "2026-10-25",
      ibVersion: "IB Edition 3.0",
      ibHeadline: "RSI Section 7.2: Blinded Week 2/Week 6 trough PK (<750 ng/mL) + Echo Core Lab LVEF gate before 50 mg BID titration; 3.2% transient hs-Troponin T reflex rule",
      randomizationRatio: "1:1 Stratified (LVEF <=30% vs >30-40%, SGLT2i/ARNI GDMT, Region)",
      imagingSchedule: "Screening, Week 2, Week 6 & Week 24 Central Echo Core Lab 2D/3D TTE",
      plannedCountries: 4,
      plannedSites: 42,
      plannedEnrollment: 680,
      ctqSummary: "10-Day CEC CV Death/HFH Dossier SLA, Blinded PK/Echo IRT Titration Gate, Rhythm-Stratified NT-proBNP, Zero Vital-Status Loss",
      defaultLeadName: "Maya Lin",
      defaultLeadEmail: "m.lin@vanguardcardio.com",
      defaultMedName: "Dr. Marcus Vance",
      defaultMedEmail: "m.vance@vanguardcardio.com",
    };

    const plans = lib.map((tpl) =>
      hydratePlanFromTemplate(tpl, ctx, tpl.code === "CMP" ? {
        status: "In Adjudication",
        customizedFromCompliance: true,
        complianceInjectedRule:
          "100% SDV/SDR on ICF, Core Lab LVEF <=40% & Rhythm-Adjusted NT-proBNP Eligibility, CEC Endpoint Dossiers (<=10-business-day upload SLA), SAEs/hs-Troponin T Alerts, and Vital-Status Retention; 15% routine sampling.",
        decisionsAndComments: [
          {
            id: "dec_crd_cmp_1",
            type: "decision",
            section: "2. Source Data Verification (SDV) vs. Source Data Review (SDR) Scope",
            author: "Maya Lin",
            role: "Global Clinical Operations Lead",
            date: "2026-11-20",
            topic: "CEC Hospitalization Dossier Redaction & Upload Ownership",
            comment: "Should site coordinators upload redacted HF hospitalization discharge packets directly to the CEC portal within 10 business days, or wait for CRA on-site verification first?",
            regulatoryCitation: "ICH E6(R3) §3.10 & FDA CV Outcomes Trial CEC Guidance",
            optionA: "Direct site upload within 10 business days + remote CRA QC within 48h (prevents pre-DMC adjudication lag)",
            optionB: "Require on-site CRA SDV prior to CEC portal upload",
            recommendation: "Adopt Option A — continuous CEC flow is critical for event-driven DMC interim cutoffs.",
            status: "open",
            resolution: "",
          },
        ],
      } : tpl.code === "SMP" ? {
        status: "QC Passed",
        customizedFromCompliance: true,
        complianceInjectedRule:
          "Blinded IRT titration hard-locked to Week 2 trough PK <750 ng/mL + Core Lab LVEF stability; automated 48h repeat ECG + hs-Troponin T reflex alert for hs-cTnT >2x baseline.",
      } : {})
    );

    return {
      id: "ppm_crd_405",
      code: "CRD-405",
      acronym: "VALOR-HF",
      sponsor: "Vanguard Cardiometabolics, Inc.",
      phase: "Phase III",
      indication: ctx.officialTitle,
      sourceConnection: {
        protocolVersion: ctx.protocolVersion,
        ibVersion: ctx.ibVersion,
        usdmSynced: true,
      },
      complianceConnection: {
        complianceSynced: true,
        ctqCount: 3,
        highRactCount: 2,
        qtlCount: 2,
        kriCount: 2,
        directivesSummary: "CEC CV Outcomes Dossier RBQM + Blinded Week 2/6 Trough PK & Echo Core Lab IRT Safety Gating.",
        ctqFactors: [
          "Complete & Timely CEC CV Death / Worsening HF Adjudication Dossiers + Zero Vital-Status Loss",
          "Blinded Week 2 / Week 6 Trough PK + Core Lab Echo Titration Safety Gate",
          "Rhythm-Stratified NT-proBNP & Core Lab LVEF <=40% Pre-Randomization Verification",
        ],
      },
      plans,
    };
  }

  const lib = window.PPM_LIBRARY || [];
  window.PPM_SAMPLES = [buildOnc301(lib), buildImm204(lib), buildCrd405(lib)];
  window.PPM_HYDRATE_HELPER = { hydratePlanFromTemplate, replaceStudyTokens };
})();
