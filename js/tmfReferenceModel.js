// ============================================================================
// Podium TMF by Cadence Clinical — DIA / CDISC TMF Reference Model (v3.3.1+)
// Preloaded 11-Zone TOC + Custom TOC CSV/JSON Importer/Exporter + ALCOA+ Rules
// ============================================================================

(function () {
  'use strict';

  const DIA_ZONES = [
    { zoneId: '01', zoneName: 'Trial Management', icon: '🧭' },
    { zoneId: '02', zoneName: 'Central Trial Documents', icon: '📜' },
    { zoneId: '03', zoneName: 'Regulatory', icon: '🏛️' },
    { zoneId: '04', zoneName: 'IRB or IEC and Other Approvals', icon: '⚖️' },
    { zoneId: '05', zoneName: 'Site Management', icon: '🏥' },
    { zoneId: '06', zoneName: 'IP and Trial Supplies', icon: '💊' },
    { zoneId: '07', zoneName: 'Safety Reporting', icon: '🛡️' },
    { zoneId: '08', zoneName: 'Central and Local Testing', icon: '🧪' },
    { zoneId: '09', zoneName: 'Third Parties', icon: '🤝' },
    { zoneId: '10', zoneName: 'Data Management', icon: '🗄️' },
    { zoneId: '11', zoneName: 'Statistics', icon: '📊' },
  ];

  const DEFAULT_DIA_ARTIFACTS = [
    // Zone 01 — Trial Management
    { artifactNumber: '01.01.01', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.01', sectionName: 'Trial Oversight', artifactName: 'Trial Master File Plan', shortCode: 'TMF-PLAN', level: 'Trial', core: true, expires: false, keywords: ['tmf plan', 'trial master file plan', 'etmf index', 'filing plan'] },
    { artifactNumber: '01.01.02', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.01', sectionName: 'Trial Oversight', artifactName: 'Trial Management Plan', shortCode: 'TMP', level: 'Trial', core: true, expires: false, keywords: ['trial management plan', 'project management plan', 'study startup plan'] },
    { artifactNumber: '01.01.03', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.01', sectionName: 'Trial Oversight', artifactName: 'Quality Plan / Risk Management Plan (RACT)', shortCode: 'QMP-RACT', level: 'Trial', core: true, expires: false, keywords: ['quality plan', 'risk assessment', 'ract', 'rbqm', 'ctq', 'qtl'] },
    { artifactNumber: '01.02.01', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.02', sectionName: 'Trial Team', artifactName: 'Trial Team Details & Master Delegation Roster', shortCode: 'TEAM-ROSTER', level: 'Trial', core: true, expires: false, keywords: ['trial team', 'study team roster', 'contact list'] },
    { artifactNumber: '01.03.01', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.03', sectionName: 'Trial Committee', artifactName: 'Data Monitoring Committee (DMC) Charter', shortCode: 'DMC-CHARTER', level: 'Trial', core: false, expires: false, keywords: ['dmc charter', 'dsmb charter', 'data monitoring committee'] },
    { artifactNumber: '01.04.01', zoneId: '01', zoneName: 'Trial Management', sectionId: '01.04', sectionName: 'Meetings', artifactName: 'Investigator Meeting Material', shortCode: 'INV-MTG', level: 'Trial', core: false, expires: false, keywords: ['investigator meeting', 'im slides', 'investigator summit'] },

    // Zone 02 — Central Trial Documents
    { artifactNumber: '02.01.01', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.01', sectionName: 'Investigational Medicinal Product', artifactName: "Investigator's Brochure (IB)", shortCode: 'IB', level: 'Trial', core: true, expires: true, keywords: ['investigator brochure', "investigator's brochure", 'reference safety information', 'rsi'] },
    { artifactNumber: '02.01.02', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.01', sectionName: 'Investigational Medicinal Product', artifactName: 'Protocol', shortCode: 'PROTOCOL', level: 'Trial', core: true, expires: false, keywords: ['clinical study protocol', 'clinical trial protocol', 'protocol synopsis', 'protocol version'] },
    { artifactNumber: '02.01.03', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.01', sectionName: 'Investigational Medicinal Product', artifactName: 'Protocol Amendment', shortCode: 'PROT-AMD', level: 'Trial', core: false, expires: false, keywords: ['protocol amendment', 'substantial amendment', 'amendment 1', 'amendment 2'] },
    { artifactNumber: '02.01.04', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.01', sectionName: 'Investigational Medicinal Product', artifactName: 'Protocol Signature Page (Sponsor)', shortCode: 'PROT-SIG-SPON', level: 'Trial', core: true, expires: false, keywords: ['sponsor protocol signature', 'protocol approval signature'] },
    { artifactNumber: '02.02.01', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.02', sectionName: 'Subject Documentation', artifactName: 'Master Informed Consent Form (Master ICF)', shortCode: 'MASTER-ICF', level: 'Country', core: true, expires: false, keywords: ['master informed consent', 'master icf', 'country icf template'] },
    { artifactNumber: '02.03.01', zoneId: '02', zoneName: 'Central Trial Documents', sectionId: '02.03', sectionName: 'Reports', artifactName: 'Clinical Study Report (CSR)', shortCode: 'CSR', level: 'Trial', core: false, expires: false, keywords: ['clinical study report', 'ich e3', 'csr'] },

    // Zone 03 — Regulatory
    { artifactNumber: '03.01.01', zoneId: '03', zoneName: 'Regulatory', sectionId: '03.01', sectionName: 'Trial Approval', artifactName: 'Regulatory Submission (IND / CTA)', shortCode: 'REG-SUB', level: 'Country', core: true, expires: false, keywords: ['regulatory submission', 'ind submission', 'cta dossier', 'form fda 1571', '1571'] },
    { artifactNumber: '03.01.02', zoneId: '03', zoneName: 'Regulatory', sectionId: '03.01', sectionName: 'Trial Approval', artifactName: 'Regulatory Authority Decision / Study May Proceed', shortCode: 'REG-APPR', level: 'Country', core: true, expires: false, keywords: ['study may proceed', 'competent authority approval', 'regulatory approval', 'cta approval', 'fda clearance'] },
    { artifactNumber: '03.03.01', zoneId: '03', zoneName: 'Regulatory', sectionId: '03.03', sectionName: 'Public Registration', artifactName: 'Public Registration (ClinicalTrials.gov)', shortCode: 'CTGOV-REG', level: 'Trial', core: true, expires: false, keywords: ['clinicaltrials.gov', 'nct0', 'prs registration'] },
    { artifactNumber: '03.04.01', zoneId: '03', zoneName: 'Regulatory', sectionId: '03.04', sectionName: 'Import or Export', artifactName: 'Import or Export License', shortCode: 'IMP-LIC', level: 'Country', core: false, expires: true, keywords: ['import license', 'export permit', 'customs clearance'] },

    // Zone 04 — IRB or IEC and Other Approvals
    { artifactNumber: '04.01.01', zoneId: '04', zoneName: 'IRB or IEC and Other Approvals', sectionId: '04.01', sectionName: 'IRB or IEC Trial Approval', artifactName: 'IRB / IEC Submission', shortCode: 'IRB-SUB', level: 'Site', core: true, expires: false, keywords: ['irb submission', 'iec submission', 'ethics application'] },
    { artifactNumber: '04.01.02', zoneId: '04', zoneName: 'IRB or IEC and Other Approvals', sectionId: '04.01', sectionName: 'IRB or IEC Trial Approval', artifactName: 'IRB / IEC Approval & Stamped Site ICF', shortCode: 'IRB-APPR', level: 'Site', core: true, expires: true, keywords: ['irb approval', 'iec favorable opinion', 'ethics approval', 'wcg irb', 'advarra', 'continuing review'] },
    { artifactNumber: '04.01.03', zoneId: '04', zoneName: 'IRB or IEC and Other Approvals', sectionId: '04.01', sectionName: 'IRB or IEC Trial Approval', artifactName: 'IRB / IEC Composition / Membership Roster', shortCode: 'IRB-ROSTER', level: 'Site', core: true, expires: false, keywords: ['irb roster', 'iec composition', 'irb membership', 'fwa'] },

    // Zone 05 — Site Management (Core Regulatory Quartet: 1572, CV, Med License, DOA + CDA, SQV, SIV, Monitoring)
    { artifactNumber: '05.01.01', zoneId: '05', zoneName: 'Site Management', sectionId: '05.01', sectionName: 'Site Selection', artifactName: 'Confidentiality Agreement (Executed Mutual CDA)', shortCode: 'CDA', level: 'Site', core: true, expires: false, keywords: ['confidentiality agreement', 'mutual cda', 'non-disclosure agreement', 'nda'] },
    { artifactNumber: '05.01.03', zoneId: '05', zoneName: 'Site Management', sectionId: '05.01', sectionName: 'Site Selection', artifactName: 'Feasibility Documentation / Site Questionnaire', shortCode: 'SFQ', level: 'Site', core: true, expires: false, keywords: ['feasibility questionnaire', 'sfq', 'site feasibility'] },
    { artifactNumber: '05.01.04', zoneId: '05', zoneName: 'Site Management', sectionId: '05.01', sectionName: 'Site Selection', artifactName: 'Pre-Trial Monitoring Visit Report (SQV / PSV)', shortCode: 'SQV-RPT', level: 'Site', core: true, expires: false, keywords: ['qualification visit', 'sqv report', 'pre-study visit', 'psv report', 'sqv waiver'] },
    { artifactNumber: '05.02.02', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Investigator Regulatory Agreement (Form FDA 1572 / IoR)', shortCode: '1572', level: 'Site', core: true, expires: false, reconcileRole: '1572', keywords: ['1572', 'form fda 1572', 'statement of investigator', 'investigator agreement', 'section 6 sub-investigators'] },
    { artifactNumber: '05.02.03', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Protocol Signature Page (Principal Investigator)', shortCode: 'PROT-SIG-PI', level: 'Site', core: true, expires: false, keywords: ['investigator protocol signature', 'pi signature page', 'protocol signature page'] },
    { artifactNumber: '05.02.04', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Curriculum Vitae (PI / Sub-Investigator / Site Staff)', shortCode: 'CV', level: 'Site', core: true, expires: true, reconcileRole: 'CV', keywords: ['curriculum vitae', 'biosketch', 'academic appointments', 'education and training', 'cv'] },
    { artifactNumber: '05.02.05', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Medical or Professional License', shortCode: 'MED-LIC', level: 'Site', core: true, expires: true, reconcileRole: 'MED_LICENSE', keywords: ['medical license', 'physician license', 'board of medicine', 'nursing license', 'pharmacy license', 'license number'] },
    { artifactNumber: '05.02.06', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Financial Disclosure Form (FDF — 21 CFR Part 54)', shortCode: 'FDF', level: 'Site', core: true, expires: true, reconcileRole: 'FDF', keywords: ['financial disclosure', '21 cfr part 54', 'form fda 3454', 'form fda 3455', 'equity interest'] },
    { artifactNumber: '05.02.07', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Site Evidence of Training (ICH GCP Certificate)', shortCode: 'GCP-CERT', level: 'Site', core: true, expires: true, reconcileRole: 'GCP', keywords: ['gcp certificate', 'good clinical practice', 'citi program', 'transcelerate gcp', 'ich e6 training'] },
    { artifactNumber: '05.02.10', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Clinical Trial Agreement (Executed CTA & Budget)', shortCode: 'CTA', level: 'Site', core: true, expires: false, keywords: ['clinical trial agreement', 'executed cta', 'site contract', 'per-patient budget'] },
    { artifactNumber: '05.02.12', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Indemnity & Clinical Trial Insurance Certificate', shortCode: 'INS-CERT', level: 'Country', core: true, expires: true, keywords: ['insurance certificate', 'indemnity', 'clinical trial liability'] },
    { artifactNumber: '05.02.18', zoneId: '05', zoneName: 'Site Management', sectionId: '05.02', sectionName: 'Site Set-Up', artifactName: 'Site Signature and Delegation of Authority Log (DOA)', shortCode: 'DOA', level: 'Site', core: true, expires: false, reconcileRole: 'DOA', keywords: ['delegation of authority', 'doa log', 'site signature and delegation', 'delegated tasks', 'responsibility log'] },
    { artifactNumber: '05.03.01', zoneId: '05', zoneName: 'Site Management', sectionId: '05.03', sectionName: 'Site Initiation', artifactName: 'Trial Initiation Monitoring Report (SIV Report)', shortCode: 'SIV-RPT', level: 'Site', core: true, expires: false, keywords: ['site initiation visit', 'siv report', 'greenlight activation'] },
    { artifactNumber: '05.04.02', zoneId: '05', zoneName: 'Site Management', sectionId: '05.04', sectionName: 'Site Management', artifactName: 'Monitoring Visit Report (IMV)', shortCode: 'IMV-RPT', level: 'Site', core: true, expires: false, keywords: ['interim monitoring visit', 'imv report', 'monitoring visit follow-up'] },
    { artifactNumber: '05.04.06', zoneId: '05', zoneName: 'Site Management', sectionId: '05.04', sectionName: 'Site Management', artifactName: 'Protocol Deviations Log', shortCode: 'PD-LOG', level: 'Site', core: false, expires: false, keywords: ['protocol deviation', 'deviation log'] },
    { artifactNumber: '05.05.01', zoneId: '05', zoneName: 'Site Management', sectionId: '05.05', sectionName: 'Site Close-Out', artifactName: 'Final Trial Close-Out Monitoring Report (COV)', shortCode: 'COV-RPT', level: 'Site', core: false, expires: false, keywords: ['close-out visit', 'cov report', 'site closure'] },

    // Zone 06 — IP and Trial Supplies
    { artifactNumber: '06.01.01', zoneId: '06', zoneName: 'IP and Trial Supplies', sectionId: '06.01', sectionName: 'IP Documentation', artifactName: 'IP Label & Packaging Sample', shortCode: 'IP-LABEL', level: 'Country', core: true, expires: false, keywords: ['ip label', 'investigational product label', 'annex 13 label'] },
    { artifactNumber: '06.01.04', zoneId: '06', zoneName: 'IP and Trial Supplies', sectionId: '06.01', sectionName: 'IP Documentation', artifactName: 'Pharmacy Manual & IP Handling Instructions', shortCode: 'PHARM-MAN', level: 'Trial', core: true, expires: false, keywords: ['pharmacy manual', 'ip handling', 'reconstitution instructions'] },
    { artifactNumber: '06.02.01', zoneId: '06', zoneName: 'IP and Trial Supplies', sectionId: '06.02', sectionName: 'IP Release Process', artifactName: 'Certificate of Analysis (CoA) & QP Release', shortCode: 'COA', level: 'Trial', core: true, expires: true, keywords: ['certificate of analysis', 'coa', 'qp release', 'batch release'] },
    { artifactNumber: '06.03.02', zoneId: '06', zoneName: 'IP and Trial Supplies', sectionId: '06.03', sectionName: 'IP Allocation Documentation', artifactName: 'IP Shipment, Receipt & Accountability Log', shortCode: 'IP-ACCT', level: 'Site', core: true, expires: false, keywords: ['ip accountability', 'drug receipt', 'temperature excursion', 'dispensing log'] },

    // Zone 07 — Safety Reporting
    { artifactNumber: '07.01.01', zoneId: '07', zoneName: 'Safety Reporting', sectionId: '07.01', sectionName: 'Safety Documentation', artifactName: 'Safety Management Plan', shortCode: 'SMP', level: 'Trial', core: true, expires: false, keywords: ['safety management plan', 'pharmacovigilance plan', 'sae reporting plan'] },
    { artifactNumber: '07.02.01', zoneId: '07', zoneName: 'Safety Reporting', sectionId: '07.02', sectionName: 'Trial Status Reporting', artifactName: 'Expedited Safety Report (SUSAR / IND Safety Report)', shortCode: 'SUSAR', level: 'Trial', core: false, expires: false, keywords: ['susar', 'ind safety report', 'cioms', 'medwatch'] },
    { artifactNumber: '07.02.03', zoneId: '07', zoneName: 'Safety Reporting', sectionId: '07.02', sectionName: 'Trial Status Reporting', artifactName: 'DSUR / Annual Safety Report', shortCode: 'DSUR', level: 'Trial', core: false, expires: false, keywords: ['dsur', 'development safety update report', 'annual safety report'] },

    // Zone 08 — Central and Local Testing
    { artifactNumber: '08.01.01', zoneId: '08', zoneName: 'Central and Local Testing', sectionId: '08.01', sectionName: 'Facility Documentation', artifactName: 'Lab Certification / Accreditation (CLIA / CAP / ISO 15189)', shortCode: 'LAB-CERT', level: 'Site', core: true, expires: true, keywords: ['clia certificate', 'cap accreditation', 'iso 15189', 'laboratory certification'] },
    { artifactNumber: '08.01.02', zoneId: '08', zoneName: 'Central and Local Testing', sectionId: '08.01', sectionName: 'Facility Documentation', artifactName: 'Laboratory Normal Ranges / Reference Values', shortCode: 'LAB-RANGES', level: 'Site', core: true, expires: true, keywords: ['normal ranges', 'reference ranges', 'local lab ranges'] },
    { artifactNumber: '08.01.04', zoneId: '08', zoneName: 'Central and Local Testing', sectionId: '08.01', sectionName: 'Facility Documentation', artifactName: 'Laboratory Manual', shortCode: 'LAB-MAN', level: 'Trial', core: true, expires: false, keywords: ['laboratory manual', 'central lab manual', 'biospecimen manual'] },

    // Zone 09 — Third Parties
    { artifactNumber: '09.01.01', zoneId: '09', zoneName: 'Third Parties', sectionId: '09.01', sectionName: 'Third Party Oversight', artifactName: 'Vendor Qualification & Oversight Plan', shortCode: 'VOP', level: 'Trial', core: true, expires: false, keywords: ['vendor oversight', 'vendor qualification', 'cro oversight'] },
    { artifactNumber: '09.02.01', zoneId: '09', zoneName: 'Third Parties', sectionId: '09.02', sectionName: 'Third Party Set-Up', artifactName: 'Third Party Agreement & Transfer of Regulatory Obligations (TORO)', shortCode: 'TORO', level: 'Trial', core: true, expires: false, keywords: ['transfer of obligations', 'toro', '21 cfr 312.52', 'vendor contract'] },

    // Zone 10 — Data Management
    { artifactNumber: '10.01.01', zoneId: '10', zoneName: 'Data Management', sectionId: '10.01', sectionName: 'Data Management Oversight', artifactName: 'Data Management Plan (DMP)', shortCode: 'DMP', level: 'Trial', core: true, expires: false, keywords: ['data management plan', 'dmp', 'database lock plan'] },
    { artifactNumber: '10.02.01', zoneId: '10', zoneName: 'Data Management', sectionId: '10.02', sectionName: 'Data Capture', artifactName: 'Annotated Case Report Form (aCRF) & EDC Spec', shortCode: 'ACRF', level: 'Trial', core: true, expires: false, keywords: ['annotated crf', 'acrf', 'ecrf specification', 'edc uat'] },

    // Zone 11 — Statistics
    { artifactNumber: '11.01.01', zoneId: '11', zoneName: 'Statistics', sectionId: '11.01', sectionName: 'Statistics Oversight', artifactName: 'Statistical Analysis Plan (SAP)', shortCode: 'SAP', level: 'Trial', core: true, expires: false, keywords: ['statistical analysis plan', 'sap', 'tlf shells'] },
    { artifactNumber: '11.02.01', zoneId: '11', zoneName: 'Statistics', sectionId: '11.02', sectionName: 'Randomization', artifactName: 'Randomization Plan & IRT Specification', shortCode: 'IRT-SPEC', level: 'Trial', core: true, expires: false, keywords: ['randomization specification', 'irt spec', 'iwrs'] },
  ];

  // Default 9-Pillar ALCOA+ Quality Gate Checks
  const DEFAULT_ALCOA_CHECKS = [
    { id: 'ALCOA-A1', code: 'A', pillar: 'Attributable', category: 'ALCOA+', title: 'Author, Signatory & Signature Block Identifiable', description: 'Verifies who created/executed the record, printed signatory name, credentials, and wet-ink or Part 11 signature block where required.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-L',  code: 'L', pillar: 'Legible', category: 'ALCOA+', title: 'Readable Scan / Text Clarity & Unobscured Content', description: 'Detects low-DPI unreadable scans, garbled OCR streams, cropped margins, or blacked-out regulatory text.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-C1', code: 'C', pillar: 'Contemporaneous', category: 'ALCOA+', title: 'Signature & Execution Dates Contemporaneous', description: 'Checks that signature dates are present, non-future, and aligned chronologically with the document effective window.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-O',  code: 'O', pillar: 'Original', category: 'ALCOA+', title: 'Original Source / Certified Copy (No DRAFT Watermarks)', description: 'Rejects unexecuted DRAFT / TRACKED-CHANGES / SAMPLE watermarks on documents submitted for final eTMF filing.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-A2', code: 'A', pillar: 'Accurate', category: 'ALCOA+', title: 'Internal Factual Accuracy & Header/Body Alignment', description: 'Verifies internal consistency across document header, body, investigator name, institution, and site number.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-C2', code: 'C+', pillar: 'Complete', category: 'ALCOA+', title: 'All Pages Present & Mandatory Fields Populated', description: 'Validates pagination continuity (e.g., Page 1..N of N) and ensures required regulatory sections (such as 1572 Sec 1–9) are populated.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-C3', code: 'C+', pillar: 'Consistent', category: 'ALCOA+', title: 'Unambiguous Date Format & Version Continuity', description: 'Checks unambiguous GCP date format (DD-MMM-YYYY or YYYY-MM-DD) and version sequence without supersession conflicts.', severity: 'warning', enabled: true, builtIn: true },
    { id: 'ALCOA-E',  code: 'E+', pillar: 'Enduring', category: 'ALCOA+', title: 'Archival File Format & SHA-256 Cryptographic Digest', description: 'Computes immutable SHA-256 digest on intake and verifies durable archival container integrity.', severity: 'blocker', enabled: true, builtIn: true },
    { id: 'ALCOA-A3', code: 'A+', pillar: 'Available', category: 'ALCOA+', title: 'Inspection-Ready Accessibility (No Password Lock)', description: 'Confirms document is unencrypted, machine-searchable, and immediately inspectable by QA / health authorities.', severity: 'blocker', enabled: true, builtIn: true },
  ];

  function createDefaultStudyCustomRules(studyCode, studyTitle, sponsorName) {
    return [
      {
        id: 'CUST-STUDY-ID',
        code: 'ST-01',
        pillar: 'Study Identity',
        category: 'Study Custom',
        title: `Exact Protocol Code (${studyCode}) & Study Name Verification`,
        description: `Rejects misfiled documents referencing another trial protocol code instead of ${studyCode} (${studyTitle}).`,
        ruleType: 'protocol_match',
        expectedValue: `${studyCode}|${studyTitle}`,
        scope: 'All Trial & Site Documents (except generic CVs & State Licenses)',
        severity: 'blocker',
        enabled: true,
        builtIn: false,
      },
      {
        id: 'CUST-SPONSOR',
        code: 'ST-02',
        pillar: 'Sponsor Entity',
        category: 'Study Custom',
        title: `Sponsor Legal Entity Match (${sponsorName})`,
        description: `Ensures contracts, CDAs, protocols, and 1572s name ${sponsorName} accurately.`,
        ruleType: 'sponsor_match',
        expectedValue: sponsorName,
        scope: 'Agreements, Protocols, ICFs & Regulatory Forms',
        severity: 'warning',
        enabled: true,
        builtIn: false,
      },
      {
        id: 'CUST-EXPIRY',
        code: 'ST-03',
        pillar: 'Credential Currency',
        category: 'Study Custom',
        title: 'Active Expiration Gate (Medical Licenses, Lab Certs, CVs < 24m)',
        description: 'Routes expired Medical Licenses, CLIA/CAP certificates, IRB approvals, or CVs older than 24 months to the Holding Pen.',
        ruleType: 'not_expired',
        expectedValue: 'today',
        scope: 'Expiring Credentials (04.01.02, 05.02.04, 05.02.05, 08.01.01)',
        severity: 'blocker',
        enabled: true,
        builtIn: false,
      },
      {
        id: 'CUST-DOA-XREF',
        code: 'ST-04',
        pillar: 'Cross-Doc DOA',
        category: 'Study Custom',
        title: 'Cross-Document DOA ↔ 1572 ↔ CV ↔ Medical License Alignment',
        description: 'Flags any site clinician listed on the DOA or 1572 who lacks matching 1572 Sec 6 listing, signed CV, or active Medical License.',
        ruleType: 'doa_cross_check',
        expectedValue: '05.02.18 <-> 05.02.02 / 05.02.04 / 05.02.05',
        scope: 'Zone 05 Site Essential Documents',
        severity: 'warning',
        enabled: true,
        builtIn: false,
      },
    ];
  }

  function cloneDefaultToc() {
    return JSON.parse(JSON.stringify(DEFAULT_DIA_ARTIFACTS));
  }

  function parseCustomTocFile(rawText, fileName) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) throw new Error('Uploaded TOC file is empty.');

    // Support JSON array or { artifacts: [...] }
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : (parsed.artifacts || []);
      if (!Array.isArray(list) || list.length === 0) throw new Error('JSON TOC must contain an array of artifacts.');
      return normalizeTocArtifacts(list);
    }

    // CSV or TSV parser
    const delim = fileName && fileName.toLowerCase().endsWith('.tsv') || trimmed.split('\n')[0].includes('\t') ? '\t' : ',';
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) throw new Error('CSV TOC needs a header row and at least one artifact row.');

    function splitCsvRow(line) {
      const out = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
          else inQuotes = !inQuotes;
        } else if (ch === delim && !inQuotes) {
          out.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      out.push(cur.trim());
      return out;
    }

    const headersRaw = splitCsvRow(lines[0]);
    const headers = headersRaw.map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
    const cleanHdr = headers.map((h) => h.replace(/_/g, ''));

    // Detect both standard DIA TOC columns AND native Veeva Vault eTMF Index / EDL / Hierarchy export columns!
    const idxVeevaType = cleanHdr.findIndex((h) => h === 'typev' || h === 'documenttype' || h === 'type' || h === 'veevatype');
    const idxVeevaSub = cleanHdr.findIndex((h) => h === 'subtypev' || h === 'documentsubtype' || h === 'subtype' || h === 'veevasubtype');
    const idxVeevaClass = cleanHdr.findIndex((h) => h === 'classificationv' || h === 'documentclassification' || h === 'classification' || h === 'veevaclassification');
    const idxVeevaLife = cleanHdr.findIndex((h) => h === 'lifecyclev' || h === 'documentlifecycle' || h === 'lifecycle');

    const isVeevaFormat = idxVeevaType >= 0 && (idxVeevaClass >= 0 || idxVeevaSub >= 0);

    const idxArt = cleanHdr.findIndex((h) =>
      h.includes('artifactnum') || h.includes('referencemodel') || h === 'artifactid' || h === 'tmfcode' || h === 'number' || h === 'code'
    );
    const idxName = cleanHdr.findIndex((h) =>
      h.includes('artifactname') || h === 'classificationv' || h === 'documentclassification' || h === 'classification' || h === 'name' || h === 'title' || h === 'artifact'
    );
    const idxZoneId = cleanHdr.findIndex((h) => h === 'zoneid' || h === 'zone' || h === 'zonenumber');
    const idxZoneName = cleanHdr.findIndex((h) => h.includes('zonename'));
    const idxSecId = cleanHdr.findIndex((h) => h === 'sectionid' || h === 'section' || h === 'sectionnumber');
    const idxSecName = cleanHdr.findIndex((h) => h.includes('sectionname'));
    const idxLevel = cleanHdr.findIndex((h) => h.includes('level') || h.includes('scope') || h.includes('hierarchylevel') || h.includes('owningobject'));
    const idxShort = cleanHdr.findIndex((h) => h.includes('short') || h.includes('abbrev'));
    const idxCore = cleanHdr.findIndex((h) => h.includes('core') || h.includes('required') || h.includes('expected') || h.includes('edl'));
    const idxExp = cleanHdr.findIndex((h) => h.includes('expir'));

    function inferZoneFromVeevaType(typeStr) {
      const low = String(typeStr || '').toLowerCase();
      const numLead = /^0?([1-9]|1[01])\b/.exec(low.trim());
      if (numLead) return numLead[1].padStart(2, '0');
      for (const z of DIA_ZONES) {
        const words = z.zoneName.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3);
        if (words.some((w) => low.includes(w))) return z.zoneId;
      }
      return '05';
    }

    const rows = [];
    for (let r = 1; r < lines.length; r++) {
      const cols = splitCsvRow(lines[r]);
      const vType = idxVeevaType >= 0 ? (cols[idxVeevaType] || '') : '';
      const vSub = idxVeevaSub >= 0 ? (cols[idxVeevaSub] || '') : '';
      const vClass = idxVeevaClass >= 0 ? (cols[idxVeevaClass] || '') : '';
      const vLife = idxVeevaLife >= 0 ? (cols[idxVeevaLife] || '') : '';

      let artNum = idxArt >= 0 ? (cols[idxArt] || '') : (isVeevaFormat ? '' : (cols[0] || ''));
      const artName = vClass || (idxName >= 0 ? cols[idxName] : cols[1]) || vSub || '';
      if (!artName) continue;

      const derivedZone = artNum
        ? artNum.split('.')[0].replace(/[^0-9]/g, '').padStart(2, '0')
        : (idxZoneId >= 0 && cols[idxZoneId] ? cols[idxZoneId].replace(/[^0-9]/g, '').padStart(2, '0') : inferZoneFromVeevaType(vType));
      const cleanZone = derivedZone || '05';
      if (!artNum) {
        artNum = `${cleanZone}.99.${String(r).padStart(2, '0')}`;
      }
      const zoneObj = DIA_ZONES.find((z) => z.zoneId === cleanZone);
      const derivedSec = artNum.split('.').slice(0, 2).join('.') || `${cleanZone}.01`;

      rows.push({
        artifactNumber: artNum,
        zoneId: cleanZone,
        zoneName: (idxZoneName >= 0 && cols[idxZoneName]) || vType || (zoneObj ? zoneObj.zoneName : 'Custom Zone'),
        sectionId: (idxSecId >= 0 && cols[idxSecId]) || derivedSec,
        sectionName: (idxSecName >= 0 && cols[idxSecName]) || vSub || 'General Documentation',
        artifactName: artName,
        veevaType: vType || (idxZoneName >= 0 && cols[idxZoneName]) || (zoneObj ? zoneObj.zoneName : 'Site Management'),
        veevaSubtype: vSub || (idxSecName >= 0 && cols[idxSecName]) || 'Site Set-Up',
        veevaClassification: vClass || artName,
        veevaLifecycle: vLife || 'TMF Document Lifecycle',
        isVeevaMirrored: isVeevaFormat || Boolean(vType || vClass),
        shortCode: (idxShort >= 0 && cols[idxShort]) || artName.replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).slice(0, 2).join('-').toUpperCase().slice(0, 12) || 'DOC',
        level: normalizeLevel(idxLevel >= 0 ? cols[idxLevel] : 'Site'),
        core: idxCore >= 0 ? /^(true|yes|1|y|core|required|[1-9]\d*)$/i.test(cols[idxCore] || '') : true,
        expires: idxExp >= 0 ? /^(true|yes|1|y|required)$/i.test(cols[idxExp] || '') : /license|cv|curriculum|gcp|irb|iec|approval|insurance/i.test(artName),
        keywords: `${artName} ${vSub} ${vType}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2),
      });
    }
    if (rows.length === 0) throw new Error('No valid artifact or Veeva classification rows found in uploaded Index.');
    const normalized = normalizeTocArtifacts(rows);
    normalized._detectedVeevaExport = isVeevaFormat;
    return normalized;
  }

  function normalizeLevel(raw) {
    const s = String(raw || '').trim().toLowerCase();
    if (s.includes('site')) return 'Site';
    if (s.includes('country')) return 'Country';
    if (s.includes('trial') || s.includes('study') || s.includes('general')) return 'Trial';
    return 'Site';
  }

  function normalizeTocArtifacts(list) {
    return list.map((a) => {
      const num = String(a.artifactNumber || '01.99.01').trim();
      const zId = String(a.zoneId || num.split('.')[0] || '01').padStart(2, '0');
      const zMeta = DIA_ZONES.find((z) => z.zoneId === zId);
      const zoneName = String(a.zoneName || (zMeta ? zMeta.zoneName : 'Custom Zone'));
      const sectionName = String(a.sectionName || 'General');
      const artifactName = String(a.artifactName || 'Untitled Artifact');
      return {
        artifactNumber: num,
        zoneId: zId,
        zoneName,
        sectionId: String(a.sectionId || num.split('.').slice(0, 2).join('.') || `${zId}.01`),
        sectionName,
        artifactName,
        veevaType: String(a.veevaType || zoneName),
        veevaSubtype: String(a.veevaSubtype || sectionName),
        veevaClassification: String(a.veevaClassification || artifactName),
        veevaLifecycle: String(a.veevaLifecycle || 'TMF Document Lifecycle'),
        isVeevaMirrored: Boolean(a.isVeevaMirrored),
        shortCode: String(a.shortCode || 'DOC').toUpperCase(),
        level: normalizeLevel(a.level),
        core: a.core !== false,
        expires: Boolean(a.expires),
        reconcileRole: a.reconcileRole || inferReconcileRole(num, artifactName),
        keywords: Array.isArray(a.keywords) && a.keywords.length > 0
          ? a.keywords
          : `${artifactName} ${a.veevaClassification || ''}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2),
      };
    });
  }

  function inferReconcileRole(num, name) {
    const n = `${num} ${name || ''}`.toLowerCase();
    if (num === '05.02.18' || n.includes('delegation') || n.includes('doa')) return 'DOA';
    if (num === '05.02.02' || n.includes('1572') || n.includes('statement of investigator') || n.includes('investigator registration')) return '1572';
    if (num === '05.02.04' || n.includes('curriculum vitae') || /\bcv\b/.test(n)) return 'CV';
    if (num === '05.02.05' || n.includes('medical license') || n.includes('professional license')) return 'MED_LICENSE';
    if (num === '05.02.07' || n.includes('gcp') || n.includes('training')) return 'GCP';
    if (num === '05.02.06' || n.includes('financial disclosure')) return 'FDF';
    return null;
  }

  function serializeTocToCsv(artifacts) {
    const header = [
      'type__v', 'subtype__v', 'classification__v', 'ArtifactNumber',
      'ZoneId', 'ZoneName', 'SectionId', 'SectionName', 'ArtifactName',
      'ShortCode', 'HierarchyLevel', 'lifecycle__v', 'EDLRequired', 'HasExpiration',
    ];
    const escCsv = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [header.join(',')];
    (artifacts || []).forEach((a) => {
      rows.push([
        a.veevaType || a.zoneName,
        a.veevaSubtype || a.sectionName,
        a.veevaClassification || a.artifactName,
        a.artifactNumber,
        a.zoneId,
        a.zoneName,
        a.sectionId,
        a.sectionName,
        a.artifactName,
        a.shortCode,
        a.level === 'Site' ? 'Study Site' : (a.level === 'Country' ? 'Study Country' : 'Study'),
        a.veevaLifecycle || 'TMF Document Lifecycle',
        a.core ? 'Yes' : 'No',
        a.expires ? 'Yes' : 'No',
      ].map(escCsv).join(','));
    });
    return rows.join('\n');
  }

  // Generates an authentic Veeva Vault Clinical eTMF Index / EDL CSV Export for 1-click mirroring or template download
  function generateSampleVeevaVaultIndexCsv() {
    const base = cloneDefaultToc();
    const header = ['type__v', 'subtype__v', 'classification__v', 'artifact_number__c', 'Hierarchy Level', 'lifecycle__v', 'EDL Required', 'Expiration Required', 'ShortCode'];
    const escCsv = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [header.join(',')];
    base.forEach((a) => {
      const vType = `${a.zoneId}. ${a.zoneName}`;
      const vSub = `${a.sectionId} ${a.sectionName}`;
      const vClass = a.artifactName;
      const vLevel = a.level === 'Site' ? 'Study Site' : (a.level === 'Country' ? 'Study Country' : 'Study');
      rows.push([
        vType,
        vSub,
        vClass,
        a.artifactNumber,
        vLevel,
        'TMF Document Lifecycle',
        a.core ? 'Yes' : 'No',
        a.expires ? 'Yes' : 'No',
        a.shortCode,
      ].map(escCsv).join(','));
    });
    return rows.join('\n');
  }

  function buildCanonicalFileName(opts) {
    const clean = (s) => String(s || '').trim().replace(/[^A-Za-z0-9.-]+/g, '').slice(0, 28);
    const parts = [clean(opts.studyCode || 'STUDY')];
    if (opts.level === 'Country' || opts.level === 'Site') {
      if (opts.country) parts.push(clean(opts.country).toUpperCase().slice(0, 3));
    }
    if (opts.level === 'Site' && opts.siteNumber) {
      parts.push('Site' + clean(opts.siteNumber).replace(/^site/i, ''));
    }
    parts.push(clean(opts.shortCode || opts.artifactNumber || 'DOC'));
    if (opts.personName) {
      const tokens = String(opts.personName).replace(/^(dr\.?|prof\.?|md|phd)\s+/i, '').replace(/,.*$/, '').trim().split(/\s+/);
      if (tokens.length > 0) {
        const last = clean(tokens[tokens.length - 1]);
        const firstInit = tokens.length > 1 ? clean(tokens[0]).slice(0, 1) : '';
        if (last) parts.push(last + firstInit);
      }
    }
    if (opts.version) {
      const v = clean(opts.version).replace(/^v/i, '');
      parts.push('v' + (v || '1.0'));
    }
    if (opts.documentDate) {
      parts.push(String(opts.documentDate).slice(0, 10));
    }
    const ext = (opts.originalExt || 'pdf').replace(/^\./, '').toLowerCase();
    return parts.filter(Boolean).join('_') + '.' + ext;
  }

  // Maps any DIA / Mirrored Veeva TMF Artifact + Record Metadata into exact Veeva Vault Clinical 3-Tier Document Hierarchy
  function mapDiaToVeevaHierarchy(docOrMeta, studyCode, studyToc) {
    const tocList = Array.isArray(studyToc) ? studyToc : DEFAULT_DIA_ARTIFACTS;
    const matchedToc = tocList.find((a) => a.artifactNumber === docOrMeta.artifactNumber);
    const zoneId = String(docOrMeta.zoneId || String(docOrMeta.artifactNumber || '01').split('.')[0] || '01').padStart(2, '0');
    const zoneLookup = DIA_ZONES.find((z) => z.zoneId === zoneId);

    const typeV = docOrMeta.veevaType || (matchedToc && matchedToc.veevaType) || docOrMeta.zoneName || (zoneLookup ? zoneLookup.zoneName : 'Trial Management');
    const subtypeV = docOrMeta.veevaSubtype || (matchedToc && matchedToc.veevaSubtype) || docOrMeta.sectionName || 'General Documentation';
    const classificationV = docOrMeta.veevaClassification || (matchedToc && matchedToc.veevaClassification) || docOrMeta.artifactName || 'Regulatory Document';
    const lifecycleV = docOrMeta.veevaLifecycle || (matchedToc && matchedToc.veevaLifecycle) || 'TMF Document Lifecycle';

    const rawVer = String(docOrMeta.version || '1.0').replace(/^v/i, '');
    const verParts = rawVer.split('.');
    const majorVer = parseInt(verParts[0] || '1', 10) || 1;
    const minorVer = parseInt(verParts[1] || '0', 10) || 0;
    const sha = String(docOrMeta.sha256 || '').slice(0, 16) || 'unhashed';
    const stCode = studyCode || docOrMeta.studyCode || 'STUDY';

    // Validate required Veeva picklist completeness before MCP write
    const missingRequired = [];
    if (!typeV || !classificationV) missingRequired.push('type__v / classification__v');
    if (docOrMeta.level === 'Site' && !docOrMeta.siteNumber) missingRequired.push('site__v (Site Number)');
    if ((docOrMeta.level === 'Site' || docOrMeta.level === 'Country') && !docOrMeta.country) missingRequired.push('study_country__v (Country)');
    if (matchedToc && matchedToc.expires && !docOrMeta.expirationDate) missingRequired.push('expiration_date__c (Credential Expiry)');

    return {
      type__v: typeV,
      subtype__v: subtypeV,
      classification__v: classificationV,
      lifecycle__v: lifecycleV,
      status__v: docOrMeta.veevaTargetState || 'Approved',
      name__v: docOrMeta.canonicalFileName || docOrMeta.originalFileName || 'TMF_Document.pdf',
      title__v: docOrMeta.description || classificationV,
      study__v: stCode,
      study_country__v: docOrMeta.country || '',
      site__v: docOrMeta.siteNumber || '',
      artifact_number__c: docOrMeta.artifactNumber || '',
      major_version_number__v: majorVer,
      minor_version_number__v: minorVer,
      document_date__c: docOrMeta.documentDate || '',
      expiration_date__c: docOrMeta.expirationDate || '',
      investigator_or_staff__c: docOrMeta.personName || docOrMeta.piName || '',
      external_id__v: `PTMF-${stCode}-${sha}`,
      validationReady: missingRequired.length === 0,
      missingRequiredFields: missingRequired,
    };
  }

  window.TMF_REF_MODEL = {
    DIA_ZONES,
    DEFAULT_DIA_ARTIFACTS,
    DEFAULT_ALCOA_CHECKS,
    createDefaultStudyCustomRules,
    cloneDefaultToc,
    parseCustomTocFile,
    normalizeTocArtifacts,
    serializeTocToCsv,
    generateSampleVeevaVaultIndexCsv,
    buildCanonicalFileName,
    mapDiaToVeevaHierarchy,
  };
})();
