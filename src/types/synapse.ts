export type ScientificDomain =
  | 'Physiology'
  | 'Neuroscience'
  | 'Cardiopulmonary & Autonomic'
  | 'Biomechanics & Motor Control'
  | 'Genomics & Molecular Biology'
  | 'Cognitive & Computational Psychiatry'
  | 'Endocrinology & Metabolic';

export const ALL_DOMAINS: ScientificDomain[] = [
  'Physiology',
  'Neuroscience',
  'Cardiopulmonary & Autonomic',
  'Biomechanics & Motor Control',
  'Genomics & Molecular Biology',
  'Cognitive & Computational Psychiatry',
  'Endocrinology & Metabolic',
];

export type StandardizedFormat = 'BIDS' | 'NWB' | 'EDF+' | 'WFDB' | 'C3D' | 'CSV-FAIR';

export const ALL_FORMATS: StandardizedFormat[] = [
  'BIDS',
  'NWB',
  'EDF+',
  'WFDB',
  'C3D',
  'CSV-FAIR',
];

export type DataLicense = 'CC0-1.0' | 'CC-BY-4.0' | 'ODC-BY' | 'MIT-Data';
export type ComplianceStandard = 'HIPAA Safe Harbor' | 'GDPR Pseudonymized' | 'Dual HIPAA/GDPR';
export type DatasetProvenance = 'external-verified' | 'user-published' | 'synthetic-demo';
export type DataAccessTier = 'open' | 'controlled';
export type AnnotationCategory = 'Observation' | 'Artifact Flag' | 'Cross-Domain Link' | 'Protocol Note';
export type NormalizationMode = 'raw' | 'zscore' | 'minmax';

export type NavSection = 'catalog' | 'workbench' | 'collaborate' | 'api-plugins' | 'compliance';

export interface ResearchDataset {
  id: string;
  accession: string;
  title: string;
  summary: string;
  primaryDomain: ScientificDomain;
  linkedDomains: ScientificDomain[];
  format: StandardizedFormat;
  modality: string;
  unit: string;
  samplingRateHz: number;
  subjectCount: number;
  license: DataLicense;
  complianceStandard: ComplianceStandard;
  provenance: DatasetProvenance;
  accessTier?: DataAccessTier;
  cohortGroupId?: string;
  sourceUrl?: string;
  doi?: string;
  sha256: string;
  encryptedEnvelope: boolean;
  cipherPayload?: string;
  institution: string;
  authorName: string;
  ownerId: string;
  visibility: 'public' | 'restricted';
  isCurated: boolean;
  sampleSeries: number[];
  createdAtMs: number;
  updatedAtMs: number;
  channels?: string[];
  timeStepSec?: number;
}

export interface DatasetAnnotation {
  id: string;
  datasetId: string;
  authorId: string;
  authorName: string;
  category: AnnotationCategory;
  timeSec: number;
  body: string;
  visibility: 'public' | 'restricted';
  createdAtMs: number;
}

export interface AnnotationReply {
  id: string;
  datasetId: string;
  annotationId: string;
  authorId: string;
  authorName: string;
  body: string;
  visibility: 'public' | 'restricted';
  createdAtMs: number;
}

export interface DatasetPresence {
  id: string;
  datasetId: string;
  userId: string;
  displayName: string;
  activeView: string;
  visibility: 'public';
  lastSeenAtMs: number;
}

export interface CrossDomainStudy {
  id: string;
  title: string;
  hypothesis: string;
  datasetIds: string[];
  normalization: NormalizationMode;
  smoothingWindow: number;
  peakCorrelation: number;
  ownerId: string;
  ownerName: string;
  visibility: 'public' | 'restricted';
  createdAtMs: number;
  updatedAtMs: number;
}

export interface StudyComment {
  id: string;
  studyId: string;
  authorId: string;
  authorName: string;
  body: string;
  visibility: 'public' | 'restricted';
  createdAtMs: number;
}

export interface AnalysisPlugin {
  id: string;
  name: string;
  description: string;
  targetFormat: StandardizedFormat | 'ALL';
  version: string;
  code: string;
  authorId: string;
  authorName: string;
  visibility: 'public' | 'private';
  createdAtMs: number;
  updatedAtMs: number;
  isBuiltIn?: boolean;
}

export type AuditAction =
  | 'DATASET_PUBLISHED'
  | 'PHI_SCAN_PASSED'
  | 'CHECKSUM_VERIFIED'
  | 'FORMAT_EXPORTED'
  | 'PLUGIN_REGISTERED'
  | 'DUA_SIGNED'
  | 'API_KEY_ROTATED'
  | 'project.created'
  | 'project.deleted'
  | 'project.status'
  | 'milestone.signoff'
  | 'milestone.signoff_removed'
  | 'assessment.saved'
  | 'cohort.member_added'
  | 'cohort.member_removed'
  | 'invite.created'
  | 'agent.imported'
  | 'agent.refereed'
  | 'agent.promoted_study';

export interface AuditLogEntry {
  id: string;
  action: AuditAction;
  targetId: string;
  summary: string;
  actorId: string;
  actorName: string;
  sha256: string;
  createdAtMs: number;
}

export type ActivityEventType =
  | 'annotation_added'
  | 'annotation_deleted'
  | 'annotation_reply_added'
  | 'workbench_params_updated'
  | 'study_saved'
  | 'study_comment_added';

export interface WorkbenchPreset {
  datasetIds: string[];
  normalization?: NormalizationMode;
  smoothingWindow?: number;
  windowStart?: number;
  windowEnd?: number;
  appliedAtMs: number;
}

export interface ActivityEvent {
  id: string;
  eventType: ActivityEventType;
  actorId: string;
  actorName: string;
  targetId: string;
  targetLabel: string;
  summary: string;
  detail?: string;
  datasetIds?: string[];
  timeSec?: number;
  normalization?: NormalizationMode;
  smoothingWindow?: number;
  windowStart?: number;
  windowEnd?: number;
  visibility: 'public';
  createdAtMs: number;
}

export interface UserPublicProfile {
  userId: string;
  displayName: string;
  institution: string;
  specialty: string;
}

export interface UserPrivateAccount {
  userId: string;
  email: string;
  duaAccepted: boolean;
  apiKeyPrefix?: string;
  apiKeyHash?: string;
}

export interface PhiScanFinding {
  category: string;
  match: string;
  index: number;
  severity: 'High' | 'Medium';
}

export interface PhiScanResult {
  passed: boolean;
  findingsCount: number;
  findings: PhiScanFinding[];
  redactedText: string;
  standard: string;
}

export interface FormatValidationResult {
  format: StandardizedFormat;
  valid: boolean;
  score: number;
  checks: {
    rule: string;
    passed: boolean;
    detail: string;
  }[];
}
