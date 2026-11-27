export type Level = 'UG' | 'MSc';

export type MilestoneKey =
  | 'question'
  | 'data'
  | 'plan'
  | 'baseline'
  | 'neg'
  | 'sim'
  | 'main'
  | 'robust'
  | 'draft'
  | 'final';

export type RigourKey =
  | 'plan'
  | 'quality'
  | 'neg'
  | 'pos'
  | 'confound'
  | 'effect'
  | 'ident'
  | 'null';

export type RigourState = 'todo' | 'doing' | 'done' | 'na';

export type BriefDifficulty = 'Introductory' | 'Intermediate' | 'Advanced';

export type BriefOrigin = 'curated' | 'supervisor' | 'llm-draft';

export type ProjectLifecycleStatus = 'active' | 'paused' | 'completed' | 'archived';

export type DerivedProjectStatus =
  | 'Blocked'
  | 'Needs attention'
  | 'On track'
  | 'Not started'
  | 'Paused'
  | 'Completed';

export interface DatasetRef {
  name: string;
  url: string | null; // https only
  access: string; // e.g. "Open, PhysioNet", "Open, CC BY 4.0"
  verified: boolean; // true only if URL is curated or matches a verified Catalog entry
  catalogId?: string; // set when URL or DOI matches a SynapseAtlas Catalog dataset
}

export interface Brief {
  id?: string;
  title: string;
  domains: string[]; // subset of ALL_DOMAINS
  levels: Level[];
  difficulty?: BriefDifficulty;
  skills: string[];
  kind: 'open' | 'sim';
  question: string;
  why: string;
  borrowed: string;
  hypothesis: string;
  falsify: string;
  data: DatasetRef[];
  methods: string[];
  focus: Partial<Record<MilestoneKey, string>>;
  risks: string[];
  stretch?: string;
  lesson?: string;
  provenance?: string;
  origin: BriefOrigin;
  reviewedBy?: string; // uid; required before an llm-draft can be assigned
  reviewedAtMs?: number;
  cohortId?: string;
}

export interface Cohort {
  id: string;
  name: string;
  institution?: string;
  createdBy: string;
  createdAtMs: number;
  archivedAtMs?: number;
  retentionMonths?: number;
}

export interface CohortMember {
  uid: string;
  role: 'supervisor' | 'student';
  addedAtMs: number;
  inviteCode?: string;
}

export interface CohortInvite {
  code: string;
  role: 'supervisor' | 'student';
  createdBy: string;
  expiresAtMs: number;
  label?: string;
}

export interface ProjectMilestone {
  key: MilestoneKey;
  title: string;
  week: number;
  focus: string;
}

export interface MilestoneProgress {
  done: boolean;
  doneAtMs: number | null;
}

export interface RigourEntry {
  state: RigourState;
  evidence: string;
}

export type RefereeVerdict = 'pending' | 'accept' | 'minor revisions' | 'major revisions';

export type ReplicationStatus = 'matched' | 'mismatched' | 'not_run' | 'unknown';

export interface AgentHashCheckEntry {
  path: string;
  computedSha256: string;
  expectedSha256: string | null;
  source: 'manifest' | 'ledger-plan' | 'ledger-report' | 'ledger-code' | 'ledger-output' | 'unreferenced';
  status: 'verified' | 'mismatch' | 'computed-only';
}

export interface AgentHashVerification {
  checkedCount: number;
  verifiedCount: number;
  mismatchCount: number;
  planHashVerified: boolean | null;
  planMatchesLocked: boolean | null;
  reportHashVerified: boolean | null;
  manifestPresent: boolean;
  entries: AgentHashCheckEntry[];
}

export interface AgentRunSummary {
  runId: string;
  templateId: string;
  agentName: string;
  agentModel: string;
  planSha256: string | null;
  planVersionsCount: number;
  planPostHocAmended: boolean;
  ledgerEventCount: number;
  fetchCount: number;
  failedRunCount: number;
  deviationCount: number;
  citeCount: number;
  checkReportPassed: boolean;
  replicationMatched: boolean;
  hashVerifiedCount: number;
  hashMismatchCount: number;
  refereeVerdict: RefereeVerdict;
  refereeCount: number;
  hasAcceptVerdict: boolean;
  hasMajorRevisions: boolean;
  refereeModel?: string;
  refereeAtMs?: number;
  promotedStudyId?: string;
  importedAtMs: number;
}

export interface AgentRunLedgerEvent {
  ts: string;
  event: string;
  stage?: string;
  script?: string;
  status?: string;
  exit_code?: number;
  seconds?: number;
  code_sha256?: string;
  plan_sha256?: string;
  report_sha256?: string;
  sha256?: string;
  id?: string;
  kind?: string;
  text?: string;
  url?: string;
  title?: string;
  supports?: string;
  bytes?: number;
  post_hoc?: boolean;
  reason?: string;
  outputs?: Record<string, string>;
}

export interface AgentRunResultFile {
  filename: string;
  content: string;
  sha256?: string;
}

export interface AgentRunCodeFile {
  filename: string;
  content: string;
  sha256?: string;
}

export interface AgentRefereeIssue {
  id: number;
  severity: 'blocking' | 'important' | 'minor';
  category: string;
  evidence: string;
  fix: string;
}

export interface AgentRefereeAudit {
  verdict: Exclude<RefereeVerdict, 'pending'>;
  rationale: string;
  establishes: string;
  issues: AgentRefereeIssue[];
  checks: {
    timelineOk: boolean;
    planMatchesCode: boolean;
    numbersGrounded: boolean;
    controlsAdequate: boolean;
    statisticsSound: boolean;
    sourcesVerified: boolean;
    noOverclaiming: boolean;
  };
  mode: 'audit-only' | 'full-rerun';
  replicationStatus: ReplicationStatus;
  replicationCommand: string;
  replicationNote: string;
  refereeMd: string;
  refereeModel: string;
  auditedAtMs: number;
  source: 'imported' | 'cross-model-gemini';
}

export interface AgentDeterministicChecks {
  planLockedBeforeAnalysis: boolean;
  negAndSimBeforeMain: boolean;
  allDeviationsInReport: boolean;
  planHashInReport: boolean;
  replicationMatched: boolean;
  replicationDetail: string;
  missingReportSections: string[];
  unloggedUrls: string[];
  summary: string;
}

export interface AgentRunBundle {
  runId: string;
  templateId: string;
  agentName: string;
  agentModel: string;
  created: string;
  bundleFormat: 'zip' | 'folder' | 'json';
  planSha256: string | null;
  planLockedMd: string;
  reportMd: string;
  runlogMd: string;
  deviationsMd: string;
  noveltyMd: string;
  qualityMd: string;
  importedRefereeMd: string;
  ledgerEvents: AgentRunLedgerEvent[];
  resultsFiles: AgentRunResultFile[];
  codeFiles: AgentRunCodeFile[];
  figureNames: string[];
  deterministicChecks: AgentDeterministicChecks;
  hashVerification: AgentHashVerification;
  refereeReviews: AgentRefereeAudit[];
  refereeAudit: AgentRefereeAudit | null;
  updatedAtMs: number;
}

export interface StudentProject {
  id: string;
  cohortId: string;
  title: string;
  level: Level;
  templateId: string | null;
  brief: Brief; // frozen copy at creation
  studentUids: string[];
  supervisorUids: string[];
  startDate: string; // "YYYY-MM-DD", local date
  status: ProjectLifecycleStatus;
  milestones: ProjectMilestone[]; // supervisor-owned
  progress: Partial<Record<MilestoneKey, MilestoneProgress>>; // student-writable
  rigour: Record<RigourKey, RigourEntry>; // student-writable
  agentRun?: AgentRunSummary;
  createdBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CheckIn {
  id: string;
  authorUid: string;
  createdAtMs: number;
  week: number;
  did: string;
  next: string;
  blockers: string;
  blocked: boolean;
  hours: number;
}

export interface Feedback {
  id: string;
  authorUid: string;
  createdAtMs: number;
  text: string;
  milestoneKey?: MilestoneKey;
}

export interface SignOff {
  milestoneKey: MilestoneKey;
  byUid: string;
  atMs: number;
}

export interface Assessment {
  scores: Record<string, 1 | 2 | 3 | 4 | 5>;
  notes: string;
  byUid: string;
  updatedAtMs: number;
}

export interface SynapseAtlasStudentProjectExportV01 {
  schema: 'synapseatlas.student-project/0.1';
  source: 'SynapseAtlas Project Studio';
  title: string;
  level: Level;
  domains: string[];
  question: string;
  why?: string;
  hypothesis: string;
  falsification: string;
  borrowedIdea: string;
  skills?: string[];
  difficulty?: BriefDifficulty;
  kind?: 'open' | 'sim';
  methods?: string[];
  risks?: string[];
  stretch?: string;
  datasets: {
    name: string;
    url: string | null;
    access: string;
    linkVerified: boolean;
  }[];
  milestones: {
    key: MilestoneKey;
    title: string;
    week: number;
    focus: string;
  }[];
  rigourChecklist: RigourKey[];
}

export interface ProjectStudioContentSeed {
  domains?: string[];
  levels?: Record<Level, { weeks: number; label?: string }>;
  milestones?: MilestoneSkeletonItem[];
  rigour?: RigourItemDef[];
  rigourStates?: RigourState[];
  rubric?: RubricCriterionDef[];
  templates: Brief[];
}

export interface MilestoneSkeletonItem {
  key: MilestoneKey;
  title: string;
  weekUG: number;
  weekMSc: number;
  defaultFocus: string;
}

export interface RigourItemDef {
  key: RigourKey;
  title: string;
  detail: string;
}

export interface RubricCriterionDef {
  key: string;
  title: string;
  detail: string;
}

export const PROJECT_STUDIO_DOMAINS: string[] = [
  'Physiology',
  'Neuroscience',
  'Cardiopulmonary & Autonomic',
  'Biomechanics & Motor Control',
  'Genomics & Molecular Biology',
  'Cognitive Science & Computational Psychiatry',
  'Endocrinology & Metabolic',
];

export const PROJECT_STUDIO_LEVELS: Record<Level, { weeks: number; label: string; shortLabel: string }> = {
  UG: { weeks: 10, label: 'Undergraduate · 10 weeks', shortLabel: 'UG · 10 wk' },
  MSc: { weeks: 44, label: "Master's · 44 weeks", shortLabel: 'MSc · 44 wk' },
};

export const MILESTONE_SKELETON: MilestoneSkeletonItem[] = [
  {
    key: 'question',
    title: 'Question and reading',
    weekUG: 1,
    weekMSc: 4,
    defaultFocus: 'One-page statement of the question and why it matters, with 3 to 5 key papers.',
  },
  {
    key: 'data',
    title: 'Data access and quality check',
    weekUG: 2,
    weekMSc: 8,
    defaultFocus: 'Data downloaded and documented, with a short quality report: missing data, units, timing, artefacts.',
  },
  {
    key: 'plan',
    title: 'Analysis plan, written before the main analysis',
    weekUG: 3,
    weekMSc: 12,
    defaultFocus: 'Hypothesis, primary outcome, tests and controls, fixed before looking at the main result.',
  },
  {
    key: 'baseline',
    title: 'Reproduce a known result',
    weekUG: 4,
    weekMSc: 18,
    defaultFocus: 'Reproduce a published or descriptive result to show the pipeline works.',
  },
  {
    key: 'neg',
    title: 'Negative control',
    weekUG: 5,
    weekMSc: 22,
    defaultFocus: "Run a test that should find nothing, and show that it doesn't.",
  },
  {
    key: 'sim',
    title: 'Positive control or simulation',
    weekUG: 6,
    weekMSc: 26,
    defaultFocus: 'Recover a known effect from simulated data at your real sample size.',
  },
  {
    key: 'main',
    title: 'Main analysis',
    weekUG: 7,
    weekMSc: 32,
    defaultFocus: 'The planned analysis, with effect sizes and confidence intervals.',
  },
  {
    key: 'robust',
    title: 'Robustness checks',
    weekUG: 8,
    weekMSc: 36,
    defaultFocus: 'The sensitivity analyses named in the plan, and what changes.',
  },
  {
    key: 'draft',
    title: 'Full draft',
    weekUG: 9,
    weekMSc: 40,
    defaultFocus: 'A complete draft report or thesis chapter for supervisor feedback.',
  },
  {
    key: 'final',
    title: 'Final report and talk',
    weekUG: 10,
    weekMSc: 44,
    defaultFocus: 'Submitted report, shared code and a short presentation.',
  },
];

export const RIGOUR_ITEMS: RigourItemDef[] = [
  {
    key: 'plan',
    title: 'Analysis plan written before the main analysis',
    detail: 'Hypothesis, primary outcome, tests and controls recorded before looking at the main result.',
  },
  {
    key: 'quality',
    title: 'Data quality and contamination checked',
    detail: 'Missing data, units, timing, signal leakage, and artefacts documented.',
  },
  {
    key: 'neg',
    title: 'Negative control run',
    detail: "A test that should find nothing, showing the pipeline doesn't raise false alarms.",
  },
  {
    key: 'pos',
    title: 'Positive control or simulation with a known answer',
    detail: 'Verification that the method recovers a known effect at your real sample size.',
  },
  {
    key: 'confound',
    title: 'Main confounder named and handled',
    detail: 'Explicit handling of key confounders, feedback loops, and cohort boundaries.',
  },
  {
    key: 'effect',
    title: 'Effect sizes with confidence intervals reported',
    detail: 'Report magnitude and uncertainty rather than p-values alone.',
  },
  {
    key: 'ident',
    title: 'Model parameters shown to be recoverable (model projects)',
    detail: 'Parameter-recovery verification on simulated data before interpreting fitted values.',
  },
  {
    key: 'null',
    title: 'Results reported whatever the outcome',
    detail: 'Full reporting of falsified predictions and null results.',
  },
];

export const RIGOUR_STATES: { value: RigourState; label: string }[] = [
  { value: 'todo', label: 'Not started' },
  { value: 'doing', label: 'In progress' },
  { value: 'done', label: 'Evidence linked' },
  { value: 'na', label: 'Not applicable' },
];

export const RUBRIC_CRITERIA: RubricCriterionDef[] = [
  { key: 'Question and rationale', title: 'Question and rationale', detail: 'Clarity of the open problem, borrowed idea, prediction, and falsification criterion.' },
  { key: 'Data handling and quality', title: 'Data handling and quality', detail: 'Data access, quality checks, contamination screening, and cohort boundaries.' },
  { key: 'Controls and rigour', title: 'Controls and rigour', detail: 'Pre-specified plan, negative control, positive control or simulation recovery.' },
  { key: 'Analysis and statistics', title: 'Analysis and statistics', detail: 'Appropriate modelling, confounder handling, effect sizes, and confidence intervals.' },
  { key: 'Interpretation and limitations', title: 'Interpretation and limitations', detail: 'Calibrated claims, limitations, and honest reporting of null or unexpected findings.' },
  { key: 'Communication', title: 'Communication', detail: 'Clear writing, reproducible figures, and presentation.' },
  { key: 'Independence and process', title: 'Independence and process', detail: 'Weekly check-ins, responsiveness to feedback, and code organisation.' },
];

export const RUBRIC_SCALE_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: 'Not yet',
  2: 'Developing',
  3: 'Competent',
  4: 'Strong',
  5: 'Exceptional',
};

export const SIX_STEP_METHOD = [
  {
    step: 1,
    title: 'Start from an open problem with real consequences.',
    detail: 'Labour onset, post-exertional malaise and relapse in depression are all unresolved and matter clinically.',
  },
  {
    step: 2,
    title: 'Borrow a tool from another field.',
    detail: 'Early-warning signals from ecology, distributed-lag models from environmental epidemiology, surrogate data from physics.',
  },
  {
    step: 3,
    title: 'Predict a shape, and say what would prove it wrong.',
    detail: 'Competing theories often differ in the timing or form of an effect, not just its size.',
  },
  {
    step: 4,
    title: 'Use open data first, with the plan written before the main analysis.',
    detail: 'Students learn on public datasets with stable links and licences.',
  },
  {
    step: 5,
    title: 'Prove the method works.',
    detail: 'A positive control (simulation with a known answer) and a negative control (a test that should find nothing) come before the main result.',
  },
  {
    step: 6,
    title: 'Report what you find.',
    detail: 'Effect sizes with confidence intervals, and null results reported in full.',
  },
];

export const BOARD_STATUS_ORDER: Record<DerivedProjectStatus, number> = {
  Blocked: 0,
  'Needs attention': 1,
  'On track': 2,
  'Not started': 3,
  Paused: 4,
  Completed: 5,
};
