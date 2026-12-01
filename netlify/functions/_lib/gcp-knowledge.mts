/**
 * PhD-Level GCP, Regulatory & Clinical Technical Writing Reference Corpus
 * Grounds Claude Opus 5.5 in authoritative ICH, FDA 21 CFR, EMA, and CDISC standards.
 */
export const GCP_REGULATORY_CORPUS = `
AUTHORITATIVE REGULATORY & GCP REFERENCE CORPUS FOR CLINICAL STUDY PLANS & MANUALS:

1. ICH E6(R3) GOOD CLINICAL PRACTICE (FINAL STEP 4 PRINCIPLES & ANNEX 1):
   - Principle 6 & 7 (Quality by Design & Risk Proportionality): Quality must be built into operational trial processes; operational controls, monitoring, and data verification MUST be proportionate to the risks to participant rights/safety/well-being and the reliability of primary trial results (Critical-to-Quality factors).
   - ICH E6(R3) §2 (Investigator Responsibilities): Qualified delegation (§2.3), informed consent process prior to trial-specific procedures (§2.8), investigational product accountability at site (§2.10), ALCOA++ contemporaneous/attributable source records (§2.12).
   - ICH E6(R3) §3.6 (Agreements & Service Provider / CRO Oversight): Sponsor retains ultimate responsibility for quality and integrity of trial data even when duties are transferred to a CRO or specialty vendor; requires documented oversight, KPI review, and escalation pathways.
   - ICH E6(R3) §3.9 (Sponsor Quality Management): Risk identification, Risk evaluation (Impact, Likelihood, Detectability), Risk control, Quality Tolerance Limits (QTLs — pre-defined trial-level thresholds whose breach triggers root-cause analysis and CSR reporting), Risk communication & periodic review.
   - ICH E6(R3) §3.10 (Quality Assurance & Monitoring): Distinction between Centralized Statistical/KRI Monitoring, Remote Monitoring, and On-Site Monitoring; clear distinction between Source Data Verification (SDV — checking transcription against source) vs. Source Data Review (SDR — evaluating protocol compliance, clinical logic, and process quality).
   - ICH E6(R3) §3.11 (Noncompliance & Serious Breaches): Prompt root-cause analysis, Corrective and Preventive Action (CAPA), and expedited reporting of serious breaches significantly affecting participant safety or data reliability.
   - ICH E6(R3) §3.13 (Safety Assessment & Reporting): Reference Safety Information (RSI) located in a designated section of the Investigator's Brochure used strictly for expectedness assessment of SUSARs.
   - ICH E6(R3) §3.15 (Investigational Product): Manufacturing/GMP, blinded labeling, cold-chain stability excursion quarantine rules, emergency unblinding without revealing allocation to blinded sponsor biometrics/clinical teams.
   - ICH E6(R3) §3.16 (Data & Records / Computerized Systems): Validation fitness-for-purpose, role-based access control, immutable UTC audit trails capturing user/timestamp/reason for change, external vendor data transfer specifications & reconciliation prior to database lock.

2. COMPLEMENTARY ICH HARMONISED GUIDELINES:
   - ICH E8(R1) (General Considerations for Clinical Studies): Quality by Design (QbD), Critical-to-Quality (CtQ) factor mapping, avoiding operational over-complexity and non-essential data collection.
   - ICH E9 & E9(R1) (Statistical Principles & Estimands Addendum): Alignment of SAP, DMP, and Protocol Deviation Management Plan on the 5 Estimand attributes (Treatment, Population, Variable, Intercurrent Event Strategies [Treatment-Policy, Composite, Hypothetical, Principal Stratum, While-on-Treatment], Population-Level Summary).
   - ICH E2A & E2F: Expedited Safety Definitions (7-day fatal/life-threatening SUSAR + 8-day follow-up; 15-day other SUSARs) and annual Development Safety Update Report (DSUR) within 60 days of Data Lock Point.

3. FDA CODE OF FEDERAL REGULATIONS (TITLE 21 CFR) & GUIDANCE:
   - 21 CFR Part 11 (Electronic Records; Electronic Signatures):
     * §11.10: Controls for closed systems — validation, accurate copies, record protection, limited system access, computer-generated time-stamped audit trails (§11.10(e)), operational/authority checks.
     * §11.50: Signature manifestations — signed electronic records must clearly display (1) Printed name of signer, (2) Date and time when signature was executed, and (3) The meaning (such as review, approval, responsibility, or authorship) associated with the signature.
     * §11.70: Signature/record linking — electronic signatures and handwritten signatures executed to electronic records must be linked to their respective electronic records to ensure signatures cannot be excised, copied, or transferred to falsify a record.
     * §11.100 & §11.200: Unique to one individual; non-biometric electronic signatures must employ at least two distinct identification components (identification code + password) verified during signing.
     * FDA Guidance (Oct 2024): "Electronic Systems, Electronic Records, and Electronic Signatures in Clinical Investigations: Questions and Answers".
   - 21 CFR Part 50 (Protection of Human Subjects / Informed Consent — §50.20, §50.25, §50.27) & 21 CFR Part 56 (Institutional Review Boards) & 21 CFR Part 54 (Financial Disclosure by Clinical Investigators).
   - 21 CFR Part 312 (Investigational New Drug Application):
     * §312.32: IND Safety Reporting — Sponsor assessment of causality ("reasonable possibility"), 7-day / 15-day IND Safety Reports, aggregate analysis for anticipated events in underlying disease.
     * §312.50–312.59: General Sponsor Responsibilities, §312.52 Transfer of Obligations to a CRO (TORO), §312.56 Review of Ongoing Investigations, §312.57/58 Recordkeeping & FDA BIMO Inspection access, §312.59 Disposition of Unused Supply.
     * §312.60–312.68: Investigator Responsibilities (Control of drug, case histories, 2-year post-marketing / discontinuation retention alongside ICH E6 essential record retention).
   - FDA Guidance (Apr 2023): "A Risk-Based Approach to Monitoring of Clinical Investigations: Questions and Answers".
   - FDA Guidance (Feb 2024): "Use of Data Monitoring Committees in Clinical Trials" & FDORA Diversity Action Plan Guidance.

4. DIA TMF REFERENCE MODEL v3.2.1 & TRANSCELERATE STANDARDS:
   - Accurate mapping to Zone 01 (Trial Management), Zone 05 (Central Trial Documents / Monitoring), Zone 06 (IP & Trial Supplies), Zone 07 (Safety Reporting), Zone 08 (Central & Local Testing), Zone 10 (Data Management), Zone 11 (Statistics).

5. PHD-LEVEL REGULATORY TECHNICAL WRITING DOCTRINE:
   - Use unambiguous, auditable modal verbs: "shall" or "must" for mandatory regulatory/safety actions; never use vague words like "periodically", "promptly", "as appropriate", or "if needed" when a specific SLA (e.g., "within 24 hours of site awareness", "within 5 business days of scan acquisition") is required.
   - Eliminate all unresolved bracketed placeholders ([Protocol: ...], [Source: ...], [Decision: ...]) prior to QC Pass.
   - Enforce strict cross-document numeric and procedural harmony: e.g., SAE reporting timelines in the Safety Management Plan MUST match the Medical Monitoring Plan, Clinical Monitoring Plan, and Data Management Plan reconciliation schedule.
   - Present operational workflows, SLAs, escalation matrices, and RACI responsibilities in structured tables wherever scanability aids site coordinators, CRAs, and regulatory inspectors.
`;
