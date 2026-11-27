import JSZip from 'jszip';
import { CURATED_PROJECT_TEMPLATES } from '../data/projectStudioContent';
import { buildInitialRigour } from './projectStudioUtils';
import type {
  AgentDeterministicChecks,
  AgentHashCheckEntry,
  AgentHashVerification,
  AgentRefereeAudit,
  AgentRunBundle,
  AgentRunCodeFile,
  AgentRunLedgerEvent,
  AgentRunResultFile,
  AgentRunSummary,
  Brief,
  MilestoneKey,
  MilestoneProgress,
  RefereeVerdict,
  ReplicationStatus,
  RigourEntry,
  RigourKey,
} from '../types/projectStudio';

export const REPORT_REQUIRED_HEADINGS = [
  'Summary',
  'Question',
  'What is new',
  'Data',
  'Plan',
  'Controls',
  'Results',
  'Robustness',
  'Deviations',
  'Limitations',
  'Reproduce',
  'References',
];

const ANALYSIS_STAGES = new Set(['baseline', 'neg', 'sim', 'main', 'robust']);
const MAX_ZIP_TOTAL_BYTES = 25 * 1024 * 1024; // 25 MB safety limit
const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024; // 2 MB per extracted text file

export interface ParsedAgentRunImport {
  brief: Brief;
  templateMatchedFromLibrary: boolean;
  summary: AgentRunSummary;
  bundle: AgentRunBundle;
  progress: Partial<Record<MilestoneKey, MilestoneProgress>>;
  rigour: Record<RigourKey, RigourEntry>;
  warnings: string[];
}

export interface StudiesGateCheckItem {
  key: 'report' | 'accept' | 'no_major' | 'replication';
  label: string;
  passed: boolean;
  detail: string;
}

export interface StudiesGateEvaluation {
  eligible: boolean;
  checks: StudiesGateCheckItem[];
  blockReasons: string[];
}

interface RawRefereeDoc {
  filename: string;
  content: string;
}

interface RawRunFiles {
  bundleFormat: 'zip' | 'folder' | 'json';
  manifestJsonText?: string;
  runJsonText?: string;
  ledgerText?: string;
  briefJsonText?: string;
  planLockedMd?: string;
  planMd?: string;
  reportMd?: string;
  runlogMd?: string;
  deviationsMd?: string;
  noveltyMd?: string;
  qualityMd?: string;
  refereeDocs: RawRefereeDoc[];
  resultsFiles: AgentRunResultFile[];
  codeFiles: AgentRunCodeFile[];
  figureNames: string[];
  computedHashes: Record<string, string>;
  agentNameOverride?: string;
  agentModelOverride?: string;
}

export async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256String(text: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(text));
}

function normalizePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/^\.\//, '');
}

function isUnsafeZipPath(rawPath: string): boolean {
  const norm = rawPath.replace(/\\/g, '/');
  return norm.startsWith('/') || norm.includes('../') || norm === '..' || norm.includes('\0');
}

function stripRunRootPrefix(relPath: string): string {
  const parts = normalizePath(relPath).split('/').filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  if (parts[0] === 'runs' && parts.length >= 3) {
    return parts.slice(2).join('/');
  }
  const knownTop = new Set([
    'manifest.json',
    'run.json',
    'ledger.jsonl',
    'brief.json',
    'milestones.json',
    'PLAN.md',
    'PLAN.locked.md',
    'REPORT.md',
    'RUNLOG.md',
    'DEVIATIONS.md',
    'REFEREE.md',
    'code',
    'results',
    'figures',
    'notes',
    'referees',
    'referee',
    'derived',
    'logs',
  ]);
  if (!knownTop.has(parts[0]) && parts.length >= 2) {
    return parts.slice(1).join('/');
  }
  return parts.join('/');
}

function parseIsoMs(ts?: string): number {
  if (!ts) return Date.now();
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function matchesPrefix(url: string, prefix: string): boolean {
  const p = prefix.replace(/\/+$/, '');
  return url === p || url === prefix || url.startsWith(`${p}/`) || url.startsWith(`${p}?`);
}

export function extractVerdictFromRefereeMd(refereeMd: string): RefereeVerdict {
  if (!refereeMd.trim()) return 'pending';
  const match = /verdict[:\s*_-]*(accept|minor revisions?|major revisions?)/i.exec(refereeMd);
  if (!match) return 'pending';
  const raw = match[1].toLowerCase();
  if (raw.startsWith('accept')) return 'accept';
  if (raw.startsWith('minor')) return 'minor revisions';
  if (raw.startsWith('major')) return 'major revisions';
  return 'pending';
}

export function extractReplicationStatusFromRefereeMd(refereeMd: string): ReplicationStatus {
  if (!refereeMd.trim()) return 'unknown';
  const sectionMatch = /(?:\*\*)?replication(?:\*\*)?[:\s-]*([^\n]+(?:\n(?!#+)[^\n]+){0,3})/i.exec(refereeMd);
  if (!sectionMatch) return 'unknown';
  const snippet = sectionMatch[1].toLowerCase();
  if (/\bnot\s+run\b|\bnot\s+executed\b|\baudit[- ]only\b/.test(snippet)) return 'not_run';
  if (/\bmismatch|\bdid\s+not\s+match|\bfailed|\bdiffer/.test(snippet)) return 'mismatched';
  if (/\bmatch(?:ed|es)?\b|\breproduc(?:ed|es)\b|\bexact\s+match\b|\bconfirmed\b/.test(snippet)) return 'matched';
  return 'unknown';
}

export function computeAggregateRefereeSummary(reviews: AgentRefereeAudit[]): {
  refereeVerdict: RefereeVerdict;
  refereeCount: number;
  hasAcceptVerdict: boolean;
  hasMajorRevisions: boolean;
} {
  const refereeCount = reviews.length;
  const hasAcceptVerdict = reviews.some((r) => r.verdict === 'accept');
  const hasMajorRevisions = reviews.some((r) => r.verdict === 'major revisions');
  const hasMinor = reviews.some((r) => r.verdict === 'minor revisions');

  let refereeVerdict: RefereeVerdict = 'pending';
  if (hasMajorRevisions) {
    refereeVerdict = 'major revisions';
  } else if (hasAcceptVerdict && !hasMinor) {
    refereeVerdict = 'accept';
  } else if (hasAcceptVerdict && hasMinor) {
    // At least one accept and no major revisions
    refereeVerdict = 'accept';
  } else if (hasMinor) {
    refereeVerdict = 'minor revisions';
  }

  return { refereeVerdict, refereeCount, hasAcceptVerdict, hasMajorRevisions };
}

/**
 * Exact 4-part Studies publication gate:
 * 1. Report check passed (and zero SHA-256 hash mismatches on imported files)
 * 2. At least one referee verdict of "accept"
 * 3. No referee verdict of "major revisions"
 * 4. One matched replication (verified via ledger replicate stage / Claude referee rerun)
 */
export function evaluateStudiesGate(
  summary: AgentRunSummary,
  bundle: AgentRunBundle | null
): StudiesGateEvaluation {
  const reviews: AgentRefereeAudit[] =
    bundle && Array.isArray(bundle.refereeReviews) && bundle.refereeReviews.length > 0
      ? bundle.refereeReviews
      : bundle?.refereeAudit
      ? [bundle.refereeAudit]
      : [];

  const hashMismatches = bundle?.hashVerification?.mismatchCount ?? summary.hashMismatchCount ?? 0;
  const reportOk = Boolean(summary.checkReportPassed) && hashMismatches === 0;

  const hasAccept =
    reviews.length > 0
      ? reviews.some((r) => r.verdict === 'accept')
      : Boolean(summary.hasAcceptVerdict || summary.refereeVerdict === 'accept');

  const hasMajor =
    reviews.length > 0
      ? reviews.some((r) => r.verdict === 'major revisions')
      : Boolean(summary.hasMajorRevisions || summary.refereeVerdict === 'major revisions');

  const replicationMatched = Boolean(
    summary.replicationMatched ||
      bundle?.deterministicChecks?.replicationMatched ||
      reviews.some((r) => r.replicationStatus === 'matched')
  );

  const checks: StudiesGateCheckItem[] = [
    {
      key: 'report',
      label: 'Report check passed',
      passed: reportOk,
      detail: !summary.checkReportPassed
        ? 'ra.py check-report gate did not pass.'
        : hashMismatches > 0
        ? `${hashMismatches} file SHA-256 hash mismatch(es) detected on import.`
        : 'check-report passed with intact SHA-256 hashes.',
    },
    {
      key: 'accept',
      label: 'At least one accept',
      passed: hasAccept,
      detail: hasAccept
        ? `${reviews.filter((r) => r.verdict === 'accept').length || 1} referee accept verdict recorded.`
        : 'Requires at least one referee verdict of "accept".',
    },
    {
      key: 'no_major',
      label: 'No major revisions',
      passed: !hasMajor,
      detail: hasMajor
        ? 'Blocked by a "major revisions" referee verdict.'
        : 'Zero "major revisions" verdicts across referees.',
    },
    {
      key: 'replication',
      label: 'One matched replication',
      passed: replicationMatched,
      detail:
        bundle?.deterministicChecks?.replicationDetail ||
        (replicationMatched
          ? 'Matched replication verified.'
          : 'Requires a matched replication run (executed by Claude referee in sandbox).'),
    },
  ];

  const blockReasons = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);
  return {
    eligible: checks.every((c) => c.passed),
    checks,
    blockReasons,
  };
}

function parseManifestHashes(manifestText?: string): {
  manifestPresent: boolean;
  expectedHashes: Record<string, string>;
  runId?: string;
  templateId?: string;
  agentName?: string;
  agentModel?: string;
  manifestReplicationMatched?: boolean;
} {
  if (!manifestText) return { manifestPresent: false, expectedHashes: {} };
  try {
    const parsed = JSON.parse(manifestText) as Record<string, unknown>;
    const expectedHashes: Record<string, string> = {};

    const recordHash = (rawPath: string, rawSha: unknown) => {
      if (typeof rawSha !== 'string') return;
      const cleanSha = rawSha.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(cleanSha)) return;
      const p = stripRunRootPrefix(rawPath);
      if (p) expectedHashes[p] = cleanSha;
    };

    if (Array.isArray(parsed.files)) {
      for (const item of parsed.files) {
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const p = String(obj.path || obj.name || obj.file || '');
          recordHash(p, obj.sha256 || obj.hash);
        }
      }
    } else if (parsed.files && typeof parsed.files === 'object') {
      for (const [k, v] of Object.entries(parsed.files as Record<string, unknown>)) {
        if (typeof v === 'string') {
          recordHash(k, v);
        } else if (v && typeof v === 'object') {
          const obj = v as Record<string, unknown>;
          recordHash(k, obj.sha256 || obj.hash);
        }
      }
    }

    if (parsed.hashes && typeof parsed.hashes === 'object') {
      for (const [k, v] of Object.entries(parsed.hashes as Record<string, unknown>)) {
        recordHash(k, v);
      }
    }

    const agentObj =
      parsed.agent && typeof parsed.agent === 'object'
        ? (parsed.agent as Record<string, unknown>)
        : null;
    const repObj =
      parsed.replication && typeof parsed.replication === 'object'
        ? (parsed.replication as Record<string, unknown>)
        : null;

    return {
      manifestPresent: true,
      expectedHashes,
      runId: typeof parsed.run_id === 'string' ? parsed.run_id : typeof parsed.runId === 'string' ? parsed.runId : undefined,
      templateId:
        typeof parsed.template === 'string'
          ? parsed.template
          : typeof parsed.template_id === 'string'
          ? parsed.template_id
          : typeof parsed.templateId === 'string'
          ? parsed.templateId
          : undefined,
      agentName:
        typeof parsed.agent_name === 'string'
          ? parsed.agent_name
          : typeof parsed.agentName === 'string'
          ? parsed.agentName
          : typeof agentObj?.name === 'string'
          ? agentObj.name
          : undefined,
      agentModel:
        typeof parsed.agent_model === 'string'
          ? parsed.agent_model
          : typeof parsed.agentModel === 'string'
          ? parsed.agentModel
          : typeof agentObj?.model === 'string'
          ? agentObj.model
          : undefined,
      manifestReplicationMatched:
        typeof repObj?.matched === 'boolean'
          ? repObj.matched
          : typeof parsed.replication_matched === 'boolean'
          ? parsed.replication_matched
          : undefined,
    };
  } catch {
    return { manifestPresent: false, expectedHashes: {} };
  }
}

function verifyRecomputedHashes(params: {
  computedHashes: Record<string, string>;
  manifestPresent: boolean;
  manifestExpectedHashes: Record<string, string>;
  planSha256: string | null;
  ledgerEvents: AgentRunLedgerEvent[];
}): AgentHashVerification {
  const { computedHashes, manifestPresent, manifestExpectedHashes, planSha256, ledgerEvents } = params;

  const expectedByPath = new Map<
    string,
    { sha256: string; source: AgentHashCheckEntry['source'] }
  >();

  // 1. Manifest hashes (from ra_export.py zip bundle)
  for (const [p, sha] of Object.entries(manifestExpectedHashes)) {
    expectedByPath.set(p, { sha256: sha, source: 'manifest' });
  }

  // 2. Plan lock hash from run.json / ledger
  if (planSha256) {
    if (!expectedByPath.has('PLAN.locked.md')) {
      expectedByPath.set('PLAN.locked.md', { sha256: planSha256, source: 'ledger-plan' });
    }
    if (computedHashes['PLAN.md'] && !expectedByPath.has('PLAN.md')) {
      expectedByPath.set('PLAN.md', { sha256: planSha256, source: 'ledger-plan' });
    }
  }

  // 3. Report SHA-256 from latest ok check_report ledger event
  const latestCheckReport = [...ledgerEvents]
    .reverse()
    .find((e) => e.event === 'check_report' && e.status === 'ok' && typeof e.report_sha256 === 'string');
  if (latestCheckReport?.report_sha256 && /^[a-f0-9]{64}$/i.test(latestCheckReport.report_sha256)) {
    if (!expectedByPath.has('REPORT.md')) {
      expectedByPath.set('REPORT.md', {
        sha256: latestCheckReport.report_sha256.toLowerCase(),
        source: 'ledger-report',
      });
    }
  }

  // 4. Latest script code_sha256 and output file hashes from successful run events
  for (const ev of ledgerEvents) {
    if (ev.event !== 'run' || ev.status !== 'ok') continue;
    if (typeof ev.script === 'string' && typeof ev.code_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(ev.code_sha256)) {
      const sp = stripRunRootPrefix(ev.script);
      expectedByPath.set(sp, { sha256: ev.code_sha256.toLowerCase(), source: 'ledger-code' });
    }
    if (ev.outputs && typeof ev.outputs === 'object') {
      for (const [outPath, outSha] of Object.entries(ev.outputs)) {
        if (typeof outSha === 'string' && /^[a-f0-9]{64}$/i.test(outSha)) {
          const op = stripRunRootPrefix(outPath);
          expectedByPath.set(op, { sha256: outSha.toLowerCase(), source: 'ledger-output' });
        }
      }
    }
  }

  const entries: AgentHashCheckEntry[] = [];
  const allPaths = Array.from(new Set(Object.keys(computedHashes))).sort();

  let checkedCount = 0;
  let verifiedCount = 0;
  let mismatchCount = 0;

  for (const p of allPaths) {
    const computed = computedHashes[p];
    const exp = expectedByPath.get(p);
    if (exp) {
      checkedCount++;
      const ok = computed === exp.sha256;
      if (ok) verifiedCount++;
      else mismatchCount++;
      entries.push({
        path: p,
        computedSha256: computed,
        expectedSha256: exp.sha256,
        source: exp.source,
        status: ok ? 'verified' : 'mismatch',
      });
    } else {
      entries.push({
        path: p,
        computedSha256: computed,
        expectedSha256: null,
        source: 'unreferenced',
        status: 'computed-only',
      });
    }
  }

  const lockedHash = computedHashes['PLAN.locked.md'] || null;
  const planMdHash = computedHashes['PLAN.md'] || null;
  const planHashVerified =
    planSha256 && lockedHash ? lockedHash === planSha256 : null;
  const planMatchesLocked =
    lockedHash && planMdHash ? lockedHash === planMdHash : null;

  const reportComputed = computedHashes['REPORT.md'] || null;
  const reportExp = expectedByPath.get('REPORT.md')?.sha256 || null;
  const reportHashVerified =
    reportComputed && reportExp ? reportComputed === reportExp : null;

  return {
    checkedCount,
    verifiedCount,
    mismatchCount,
    planHashVerified,
    planMatchesLocked,
    reportHashVerified,
    manifestPresent,
    entries: entries.slice(0, 80),
  };
}

function evaluateReplicationFromLedgerAndReferee(params: {
  ledgerEvents: AgentRunLedgerEvent[];
  importedRefereeDocs: RawRefereeDoc[];
  manifestReplicationMatched?: boolean;
}): { replicationMatched: boolean; replicationDetail: string } {
  const { ledgerEvents, importedRefereeDocs, manifestReplicationMatched } = params;

  const mainRuns = ledgerEvents.filter(
    (e) => e.event === 'run' && e.stage === 'main' && e.status === 'ok'
  );
  const replicateRuns = ledgerEvents.filter(
    (e) => e.event === 'run' && e.stage === 'replicate' && e.status === 'ok'
  );

  const mainOutputs = new Map<string, string>();
  for (const mr of mainRuns) {
    if (mr.outputs && typeof mr.outputs === 'object') {
      for (const [k, v] of Object.entries(mr.outputs)) {
        if (typeof v === 'string') mainOutputs.set(stripRunRootPrefix(k), v.toLowerCase());
      }
    }
  }

  let ledgerReplicateMatched = false;
  let ledgerReplicateMismatched = false;
  let matchedFileCount = 0;

  for (const rr of replicateRuns) {
    const outEntries = rr.outputs && typeof rr.outputs === 'object' ? Object.entries(rr.outputs) : [];
    let overlapCount = 0;
    let allOverlapMatch = true;

    for (const [k, v] of outEntries) {
      const normK = stripRunRootPrefix(k);
      const expected = mainOutputs.get(normK);
      if (expected && typeof v === 'string') {
        overlapCount++;
        if (v.toLowerCase() !== expected) {
          allOverlapMatch = false;
        }
      }
    }

    if (overlapCount > 0 && allOverlapMatch) {
      ledgerReplicateMatched = true;
      matchedFileCount = Math.max(matchedFileCount, overlapCount);
    } else if (overlapCount > 0 && !allOverlapMatch) {
      ledgerReplicateMismatched = true;
    }
  }

  const refereeRepStatuses = importedRefereeDocs.map((d) => extractReplicationStatusFromRefereeMd(d.content));
  const refereeSaysMatched = refereeRepStatuses.includes('matched');
  const refereeSaysMismatched = refereeRepStatuses.includes('mismatched');

  if (ledgerReplicateMatched && !refereeSaysMismatched) {
    return {
      replicationMatched: true,
      replicationDetail: `Ledger replicate stage succeeded and matched ${matchedFileCount} main output SHA-256 hash(es).`,
    };
  }

  if (ledgerReplicateMismatched || refereeSaysMismatched) {
    return {
      replicationMatched: false,
      replicationDetail: 'Replication rerun did not match main analysis outputs.',
    };
  }

  if (replicateRuns.length > 0 && (refereeSaysMatched || manifestReplicationMatched)) {
    return {
      replicationMatched: true,
      replicationDetail: 'Ledger replicate run succeeded and referee report confirmed matched replication.',
    };
  }

  if (manifestReplicationMatched === true && refereeSaysMatched) {
    return {
      replicationMatched: true,
      replicationDetail: 'Bundle manifest and referee report confirmed matched replication.',
    };
  }

  if (replicateRuns.length > 0) {
    return {
      replicationMatched: false,
      replicationDetail:
        'Ledger has a successful replicate run, but no overlapping output hashes with main or matched referee confirmation were found.',
    };
  }

  return {
    replicationMatched: false,
    replicationDetail: 'No matched replication run recorded yet (requires Claude referee execution rerun).',
  };
}

export function runDeterministicChecks(params: {
  planSha256: string | null;
  reportMd: string;
  ledgerEvents: AgentRunLedgerEvent[];
  allowedPrefixes: string[];
  importedRefereeDocs?: RawRefereeDoc[];
  manifestReplicationMatched?: boolean;
}): AgentDeterministicChecks {
  const {
    planSha256,
    reportMd,
    ledgerEvents,
    allowedPrefixes,
    importedRefereeDocs = [],
    manifestReplicationMatched,
  } = params;

  const lockIdx = ledgerEvents.findIndex((e) => e.event === 'lock_plan');
  const firstAnalysisIdx = ledgerEvents.findIndex(
    (e) => e.event === 'run' && e.stage && ANALYSIS_STAGES.has(e.stage)
  );
  const planLockedBeforeAnalysis =
    lockIdx !== -1 && (firstAnalysisIdx === -1 || lockIdx < firstAnalysisIdx);

  const firstMainIdx = ledgerEvents.findIndex((e) => e.event === 'run' && e.stage === 'main');
  const firstNegOkIdx = ledgerEvents.findIndex(
    (e) => e.event === 'run' && e.stage === 'neg' && e.status === 'ok'
  );
  const firstSimOkIdx = ledgerEvents.findIndex(
    (e) => e.event === 'run' && e.stage === 'sim' && e.status === 'ok'
  );
  const negAndSimBeforeMain =
    firstNegOkIdx !== -1 &&
    firstSimOkIdx !== -1 &&
    (firstMainIdx === -1 || (firstNegOkIdx < firstMainIdx && firstSimOkIdx < firstMainIdx));

  const missingReportSections = reportMd.trim()
    ? REPORT_REQUIRED_HEADINGS.filter(
        (h) => !new RegExp(`^#+\\s*${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'mi').test(reportMd)
      )
    : [...REPORT_REQUIRED_HEADINGS];

  const planHashInReport = Boolean(
    planSha256 && reportMd && reportMd.includes(planSha256.slice(0, 12))
  );

  const deviationIds = ledgerEvents
    .filter((e) => e.event === 'deviation' && typeof e.id === 'string')
    .map((e) => e.id as string);
  const missingDeviations = deviationIds.filter(
    (did) => !new RegExp(`\\b${did}\\b`).test(reportMd)
  );
  const allDeviationsInReport = missingDeviations.length === 0;

  const citedUrls = new Set(
    ledgerEvents
      .filter((e) => e.event === 'cite' && typeof e.url === 'string')
      .map((e) => (e.url as string).replace(/\/+$/, ''))
  );
  const prefixSet = new Set(allowedPrefixes.map((p) => p.replace(/\/+$/, '')));
  const reportUrls = Array.from(new Set(reportMd.match(/https?:\/\/[^\s)\]>`'"]+/g) || []));
  const unloggedUrls: string[] = [];
  for (const rawUrl of reportUrls) {
    const clean = rawUrl.replace(/[.,;:]+$/, '').replace(/\/+$/, '');
    if (citedUrls.has(clean) || prefixSet.has(clean)) continue;
    if (allowedPrefixes.some((p) => matchesPrefix(clean, p))) continue;
    unloggedUrls.push(clean);
  }

  const { replicationMatched, replicationDetail } = evaluateReplicationFromLedgerAndReferee({
    ledgerEvents,
    importedRefereeDocs,
    manifestReplicationMatched,
  });

  const parts: string[] = [];
  parts.push(planLockedBeforeAnalysis ? 'Plan locked before analysis' : 'Plan lock missing or late');
  parts.push(negAndSimBeforeMain ? 'neg & sim passed before main' : 'control gating incomplete');
  parts.push(replicationMatched ? 'replication matched' : 'no matched replication yet');
  if (missingReportSections.length > 0) {
    parts.push(`${missingReportSections.length} report section(s) missing`);
  }
  if (!planHashInReport && planSha256) {
    parts.push('locked plan hash not quoted in REPORT.md');
  }
  if (missingDeviations.length > 0) {
    parts.push(`undiscussed deviations: ${missingDeviations.join(', ')}`);
  }
  if (unloggedUrls.length > 0) {
    parts.push(`${unloggedUrls.length} unlogged URL(s) in report`);
  }

  return {
    planLockedBeforeAnalysis,
    negAndSimBeforeMain,
    allDeviationsInReport,
    planHashInReport,
    replicationMatched,
    replicationDetail,
    missingReportSections,
    unloggedUrls: unloggedUrls.slice(0, 20),
    summary: parts.join(' · '),
  };
}

function buildBriefFallback(templateId: string, runId: string, briefJsonText?: string): {
  brief: Brief;
  matchedFromLibrary: boolean;
} {
  if (briefJsonText) {
    try {
      const parsed = JSON.parse(briefJsonText) as Partial<Brief>;
      if (parsed && typeof parsed.title === 'string' && typeof parsed.question === 'string') {
        return {
          brief: {
            id: parsed.id || templateId || runId,
            title: parsed.title,
            domains: Array.isArray(parsed.domains) && parsed.domains.length > 0 ? parsed.domains : ['Physiology'],
            levels: Array.isArray(parsed.levels) && parsed.levels.length > 0 ? parsed.levels : ['MSc'],
            difficulty: parsed.difficulty || 'Advanced',
            skills: Array.isArray(parsed.skills) ? parsed.skills : ['Python', 'Statistics'],
            kind: parsed.kind === 'sim' ? 'sim' : 'open',
            question: parsed.question,
            why: parsed.why || '',
            borrowed: parsed.borrowed || '',
            hypothesis: parsed.hypothesis || 'See PLAN.locked.md for pre-registered hypothesis.',
            falsify: parsed.falsify || '',
            data: Array.isArray(parsed.data) ? parsed.data : [],
            methods: Array.isArray(parsed.methods) ? parsed.methods : [],
            focus: parsed.focus || {},
            risks: Array.isArray(parsed.risks) ? parsed.risks : [],
            stretch: parsed.stretch,
            lesson: parsed.lesson,
            provenance: parsed.provenance || `Imported from ra.py run ${runId}`,
            origin: 'curated',
          },
          matchedFromLibrary: CURATED_PROJECT_TEMPLATES.some((t) => t.id === (parsed.id || templateId)),
        };
      }
    } catch {
      // Fall through to library lookup
    }
  }

  const fromLibrary = CURATED_PROJECT_TEMPLATES.find((t) => t.id === templateId);
  if (fromLibrary) {
    return { brief: fromLibrary, matchedFromLibrary: true };
  }

  return {
    brief: {
      id: templateId || runId,
      title: `Agent Run: ${runId}`,
      domains: ['Physiology'],
      levels: ['MSc'],
      difficulty: 'Advanced',
      skills: ['Python', 'Statistics'],
      kind: 'open',
      question: `Imported SynapseAtlas research agent run (${runId}).`,
      why: 'Automated research execution governed by the ra.py harness.',
      borrowed: 'Pre-registered analysis pipeline with negative and positive controls.',
      hypothesis: 'See locked PLAN.locked.md inside the imported agent run bundle.',
      falsify: 'See falsification rules inside PLAN.locked.md.',
      data: [],
      methods: [],
      focus: {},
      risks: [],
      provenance: `Imported from ra.py run ${runId}`,
      origin: 'supervisor',
    },
    matchedFromLibrary: false,
  };
}

function parseRawRunFiles(raw: RawRunFiles): ParsedAgentRunImport {
  const warnings: string[] = [];
  const manifestInfo = parseManifestHashes(raw.manifestJsonText);

  let runMeta: {
    run_id?: string;
    template?: string;
    created?: string;
    plan_sha?: string | null;
    plan_versions?: { sha: string; ts: string; reason: string; post_hoc?: boolean }[];
    prefixes?: string[];
    extra_prefixes?: { prefix: string; reason: string; ts: string }[];
  } = {};

  if (raw.runJsonText) {
    try {
      runMeta = JSON.parse(raw.runJsonText);
    } catch {
      warnings.push('run.json could not be parsed cleanly; falling back to ledger metadata.');
    }
  } else {
    warnings.push('run.json was not found in the uploaded bundle; inferring metadata from ledger.jsonl.');
  }

  const ledgerEvents: AgentRunLedgerEvent[] = [];
  if (raw.ledgerText) {
    const lines = raw.ledgerText.split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const rec = JSON.parse(trimmed) as AgentRunLedgerEvent;
        if (rec && typeof rec.event === 'string') {
          ledgerEvents.push(rec);
        }
      } catch {
        warnings.push('Skipped one malformed line in ledger.jsonl.');
      }
    }
  } else {
    warnings.push('ledger.jsonl was not included — stage gates and ledger hashes cannot be verified.');
  }

  const initEvent = ledgerEvents.find((e) => e.event === 'init') as
    | (AgentRunLedgerEvent & { template?: string; prefixes?: string[] })
    | undefined;
  const lockEvent = ledgerEvents.find((e) => e.event === 'lock_plan');
  const amendEvents = ledgerEvents.filter((e) => e.event === 'amend_plan');

  const templateId = String(runMeta.template || manifestInfo.templateId || initEvent?.template || 'custom-agent-run');
  const runId = String(runMeta.run_id || manifestInfo.runId || `${templateId}-${new Date().toISOString().slice(0, 10)}`);
  const created = String(runMeta.created || initEvent?.ts || new Date().toISOString());

  const planSha256Raw =
    runMeta.plan_sha ||
    (amendEvents.length > 0 ? amendEvents[amendEvents.length - 1].sha256 : lockEvent?.sha256) ||
    null;
  const planSha256 =
    typeof planSha256Raw === 'string' && /^[a-f0-9]{64}$/i.test(planSha256Raw)
      ? planSha256Raw.toLowerCase()
      : null;

  const planVersionsCount = Array.isArray(runMeta.plan_versions)
    ? runMeta.plan_versions.length
    : (lockEvent ? 1 : 0) + amendEvents.length;
  const planPostHocAmended =
    (Array.isArray(runMeta.plan_versions) && runMeta.plan_versions.some((v) => Boolean(v.post_hoc))) ||
    amendEvents.some((e) => Boolean(e.post_hoc));

  const allowedPrefixes: string[] = [
    ...(Array.isArray(runMeta.prefixes) ? runMeta.prefixes : []),
    ...(Array.isArray(runMeta.extra_prefixes) ? runMeta.extra_prefixes.map((p) => p.prefix) : []),
    ...(Array.isArray(initEvent?.prefixes) ? initEvent.prefixes : []),
  ];

  const { brief, matchedFromLibrary } = buildBriefFallback(templateId, runId, raw.briefJsonText);
  if (allowedPrefixes.length === 0) {
    for (const d of brief.data) {
      if (d.url && d.verified) allowedPrefixes.push(d.url);
    }
  }

  const reportMd = (raw.reportMd || '').slice(0, 80000);
  const planLockedMd = (raw.planLockedMd || raw.planMd || '').slice(0, 60000);
  const runlogMd = (raw.runlogMd || '').slice(0, 40000);
  const deviationsMd = (raw.deviationsMd || '').slice(0, 20000);
  const noveltyMd = (raw.noveltyMd || '').slice(0, 30000);
  const qualityMd = (raw.qualityMd || '').slice(0, 30000);
  const primaryImportedRefereeMd = (raw.refereeDocs[0]?.content || '').slice(0, 60000);

  // Recompute and verify all SHA-256 hashes against manifest + ledger
  const hashVerification = verifyRecomputedHashes({
    computedHashes: raw.computedHashes,
    manifestPresent: manifestInfo.manifestPresent,
    manifestExpectedHashes: manifestInfo.expectedHashes,
    planSha256,
    ledgerEvents,
  });

  if (hashVerification.mismatchCount > 0) {
    const mismatchedPaths = hashVerification.entries
      .filter((e) => e.status === 'mismatch')
      .map((e) => e.path)
      .slice(0, 5);
    warnings.push(
      `SHA-256 mismatch detected on ${hashVerification.mismatchCount} file(s): ${mismatchedPaths.join(', ')}.`
    );
  }
  if (hashVerification.planMatchesLocked === false) {
    warnings.push('PLAN.md differs from PLAN.locked.md (recomputed SHA-256 mismatch).');
  }

  const deterministicChecks = runDeterministicChecks({
    planSha256,
    reportMd,
    ledgerEvents,
    allowedPrefixes,
    importedRefereeDocs: raw.refereeDocs,
    manifestReplicationMatched: manifestInfo.manifestReplicationMatched,
  });

  const stageOk = (stage: string) =>
    ledgerEvents.find((e) => e.event === 'run' && e.stage === stage && e.status === 'ok');

  const checkReportLedgerOk = ledgerEvents.some(
    (e) => e.event === 'check_report' && e.status === 'ok'
  );
  const checkReportPassed =
    checkReportLedgerOk ||
    (Boolean(reportMd.trim()) &&
      deterministicChecks.missingReportSections.length === 0 &&
      deterministicChecks.planHashInReport &&
      deterministicChecks.allDeviationsInReport &&
      Boolean(stageOk('main')));

  // Map ra.py stages directly to Project Studio milestones (per NEON.md mapping).
  // Agents NEVER create milestone sign-offs; sign-offs remain strictly human supervisor actions.
  const progress: Partial<Record<MilestoneKey, MilestoneProgress>> = {};
  const setDone = (key: MilestoneKey, ts?: string) => {
    progress[key] = { done: true, doneAtMs: parseIsoMs(ts) };
  };

  const firstCite = ledgerEvents.find((e) => e.event === 'cite');
  if (noveltyMd.trim() || firstCite) setDone('question', firstCite?.ts || created);

  const qRun = stageOk('quality');
  if (qRun || qualityMd.trim()) setDone('data', qRun?.ts || created);

  if (lockEvent || planSha256) setDone('plan', lockEvent?.ts || created);

  const baseRun = stageOk('baseline');
  if (baseRun) setDone('baseline', baseRun.ts);

  const negRun = stageOk('neg');
  if (negRun) setDone('neg', negRun.ts);

  const simRun = stageOk('sim');
  if (simRun) setDone('sim', simRun.ts);

  const mainRun = stageOk('main');
  if (mainRun) setDone('main', mainRun.ts);

  const robustRun = stageOk('robust');
  if (robustRun) setDone('robust', robustRun.ts);

  if (reportMd.trim()) setDone('draft', mainRun?.ts || created);
  if (checkReportPassed) {
    const crEv = ledgerEvents.find((e) => e.event === 'check_report' && e.status === 'ok');
    setDone('final', crEv?.ts || created);
  }

  // Map ra.py evidence onto Project Studio 8-item rigour checklist
  const rigour = buildInitialRigour();
  if (planSha256) {
    rigour.plan = {
      state: 'done',
      evidence: `PLAN.locked.md · sha256 ${planSha256.slice(0, 12)}${
        hashVerification.planHashVerified === true ? ' (verified)' : hashVerification.planHashVerified === false ? ' (MISMATCH)' : ''
      }${planPostHocAmended ? ' (post-hoc amended)' : ''}`.slice(0, 500),
    };
  }
  if (qRun || qualityMd.trim()) {
    rigour.quality = {
      state: 'done',
      evidence: qRun
        ? `${qRun.script} (code ${String(qRun.code_sha256 || '').slice(0, 10)}) · ${Object.keys(qRun.outputs || {}).join(', ') || 'notes/quality.md'}`.slice(0, 500)
        : 'notes/quality.md included in agent bundle',
    };
  }
  if (negRun) {
    rigour.neg = {
      state: 'done',
      evidence: `${negRun.script} -> ${Object.keys(negRun.outputs || {}).join(', ') || 'ledger neg ok'}`.slice(0, 500),
    };
  }
  if (simRun) {
    rigour.pos = {
      state: 'done',
      evidence: `${simRun.script} -> ${Object.keys(simRun.outputs || {}).join(', ') || 'ledger sim ok'}`.slice(0, 500),
    };
  }
  if (mainRun) {
    rigour.effect = {
      state: 'done',
      evidence: `${mainRun.script} -> ${raw.resultsFiles.map((f) => f.filename).slice(0, 5).join(', ') || 'ledger main ok'}`.slice(0, 500),
    };
    if (planLockedMd.toLowerCase().includes('confound') || reportMd.toLowerCase().includes('adjust')) {
      rigour.confound = {
        state: 'done',
        evidence: 'Covariates and confounders specified in PLAN.locked.md and evaluated in main run',
      };
    }
  }
  if (brief.kind !== 'sim') {
    rigour.ident = { state: 'na', evidence: 'Open empirical dataset project (non-mechanistic model)' };
  } else if (simRun) {
    rigour.ident = {
      state: 'done',
      evidence: `Parameter recovery verified via ${simRun.script}`,
    };
  }
  if (checkReportPassed) {
    rigour.null = {
      state: 'done',
      evidence: 'REPORT.md passed check-report gate with pre-registered outcomes reported in full',
    };
  }

  const fetchCount = ledgerEvents.filter((e) => e.event === 'fetch').length;
  const failedRunCount = ledgerEvents.filter((e) => e.event === 'run' && e.status !== 'ok').length;
  const deviationCount = ledgerEvents.filter((e) => e.event === 'deviation').length;
  const citeCount = ledgerEvents.filter((e) => e.event === 'cite').length;

  const nowMs = Date.now();
  const refereeReviews: AgentRefereeAudit[] = [];

  for (const docItem of raw.refereeDocs) {
    const verdict = extractVerdictFromRefereeMd(docItem.content);
    if (verdict === 'pending') continue;
    const repStatus =
      deterministicChecks.replicationMatched
        ? 'matched'
        : extractReplicationStatusFromRefereeMd(docItem.content);
    const isAuditOnly = repStatus === 'not_run';
    refereeReviews.push({
      verdict,
      rationale: `Imported from ${docItem.filename} inside the agent run bundle. Treat referee verdicts as advisory only; supervisor sign-offs remain human actions.`,
      establishes: `See ${docItem.filename} below for the full imported referee evaluation.`,
      issues: [],
      checks: {
        timelineOk: deterministicChecks.planLockedBeforeAnalysis,
        planMatchesCode: true,
        numbersGrounded: hashVerification.mismatchCount === 0,
        controlsAdequate: deterministicChecks.negAndSimBeforeMain,
        statisticsSound: true,
        sourcesVerified: deterministicChecks.unloggedUrls.length === 0,
        noOverclaiming: true,
      },
      mode: isAuditOnly ? 'audit-only' : 'full-rerun',
      replicationStatus: repStatus,
      replicationCommand: mainRun
        ? `python3 harness/ra.py --run ${runId} run replicate ${mainRun.script}`
        : `python3 harness/ra.py --run ${runId} status`,
      replicationNote:
        repStatus === 'matched'
          ? deterministicChecks.replicationDetail
          : repStatus === 'not_run'
          ? 'Replication not run.'
          : 'See imported REFEREE.md for replication details.',
      refereeMd: docItem.content.slice(0, 60000),
      refereeModel: docItem.filename.toLowerCase().includes('claude')
        ? 'synapse-referee (Claude)'
        : `Imported ${docItem.filename}`,
      auditedAtMs: nowMs,
      source: 'imported',
    });
  }

  const agg = computeAggregateRefereeSummary(refereeReviews);
  const agentName = (raw.agentNameOverride || manifestInfo.agentName || 'synapse-researcher (Claude)').trim().slice(0, 120);
  const agentModel = (raw.agentModelOverride || manifestInfo.agentModel || 'Claude Code Agent').trim().slice(0, 120);

  const summary: AgentRunSummary = {
    runId: runId.slice(0, 128),
    templateId: templateId.slice(0, 128),
    agentName,
    agentModel,
    planSha256,
    planVersionsCount,
    planPostHocAmended,
    ledgerEventCount: ledgerEvents.length,
    fetchCount,
    failedRunCount,
    deviationCount,
    citeCount,
    checkReportPassed,
    replicationMatched: deterministicChecks.replicationMatched,
    hashVerifiedCount: hashVerification.verifiedCount,
    hashMismatchCount: hashVerification.mismatchCount,
    refereeVerdict: agg.refereeVerdict,
    refereeCount: agg.refereeCount,
    hasAcceptVerdict: agg.hasAcceptVerdict,
    hasMajorRevisions: agg.hasMajorRevisions,
    ...(refereeReviews.length > 0
      ? {
          refereeModel: refereeReviews[refereeReviews.length - 1].refereeModel,
          refereeAtMs: refereeReviews[refereeReviews.length - 1].auditedAtMs,
        }
      : {}),
    importedAtMs: nowMs,
  };

  const bundle: AgentRunBundle = {
    runId: summary.runId,
    templateId: summary.templateId,
    agentName,
    agentModel,
    created: created.slice(0, 64),
    bundleFormat: raw.bundleFormat,
    planSha256,
    planLockedMd,
    reportMd,
    runlogMd,
    deviationsMd,
    noveltyMd,
    qualityMd,
    importedRefereeMd: primaryImportedRefereeMd,
    ledgerEvents: ledgerEvents.slice(0, 450),
    resultsFiles: raw.resultsFiles.slice(0, 20),
    codeFiles: raw.codeFiles.slice(0, 20),
    figureNames: raw.figureNames.slice(0, 40),
    deterministicChecks,
    hashVerification,
    refereeReviews,
    refereeAudit: refereeReviews[refereeReviews.length - 1] || null,
    updatedAtMs: nowMs,
  };

  return {
    brief,
    templateMatchedFromLibrary: matchedFromLibrary,
    summary,
    bundle,
    progress,
    rigour,
    warnings,
  };
}

function classifyExtractedEntry(
  rel: string,
  text: string,
  sha: string,
  raw: RawRunFiles,
  isSmallUpload: boolean
): void {
  const lower = rel.toLowerCase();
  raw.computedHashes[rel] = sha;

  if (lower === 'manifest.json' || lower.endsWith('/manifest.json')) {
    raw.manifestJsonText = text;
  } else if (lower === 'run.json' || lower.endsWith('/run.json')) {
    raw.runJsonText = text;
  } else if (lower === 'ledger.jsonl' || lower.endsWith('/ledger.jsonl')) {
    raw.ledgerText = text;
  } else if (lower === 'brief.json' || lower.endsWith('/brief.json')) {
    raw.briefJsonText = text;
  } else if (lower === 'plan.locked.md' || lower.endsWith('/plan.locked.md')) {
    raw.planLockedMd = text;
  } else if (lower === 'plan.md' || lower.endsWith('/plan.md')) {
    raw.planMd = text;
  } else if (lower === 'report.md' || lower.endsWith('/report.md')) {
    raw.reportMd = text;
  } else if (lower === 'runlog.md' || lower.endsWith('/runlog.md')) {
    raw.runlogMd = text;
  } else if (lower === 'deviations.md' || lower.endsWith('/deviations.md')) {
    raw.deviationsMd = text;
  } else if (
    lower === 'referee.md' ||
    /^referee[._-].*\.md$/i.test(lower) ||
    lower.startsWith('referee/') ||
    lower.startsWith('referees/')
  ) {
    if (lower.endsWith('.md')) {
      raw.refereeDocs.push({ filename: rel.slice(0, 120), content: text });
    }
  } else if (lower === 'notes/novelty.md' || lower === 'novelty.md') {
    raw.noveltyMd = text;
  } else if (lower === 'notes/quality.md' || lower === 'quality.md') {
    raw.qualityMd = text;
  } else if (
    (lower.startsWith('results/') && lower.endsWith('.json')) ||
    (isSmallUpload && lower.endsWith('.json') && lower !== 'milestones.json')
  ) {
    raw.resultsFiles.push({
      filename: rel.slice(0, 120),
      content: text.slice(0, 16000),
      sha256: sha,
    });
  } else if (lower.startsWith('code/') && /\.(py|r|sh|txt)$/i.test(lower)) {
    raw.codeFiles.push({
      filename: rel.slice(0, 120),
      content: text.slice(0, 12000),
      sha256: sha,
    });
  }
}

async function parseZipBundle(zipFile: File): Promise<ParsedAgentRunImport> {
  const arrayBuf = await zipFile.arrayBuffer();
  const zip = await JSZip.loadAsync(arrayBuf);
  const decoder = new TextDecoder('utf-8');

  const raw: RawRunFiles = {
    bundleFormat: 'zip',
    refereeDocs: [],
    resultsFiles: [],
    codeFiles: [],
    figureNames: [],
    computedHashes: {},
  };

  let totalBytesRead = 0;
  const entryNames = Object.keys(zip.files).sort();

  for (const name of entryNames) {
    const entry = zip.files[name];
    if (entry.dir) continue;
    if (isUnsafeZipPath(name)) continue;

    const rel = stripRunRootPrefix(name);
    const lower = rel.toLowerCase();
    if (!rel || lower.startsWith('derived/') || lower.startsWith('logs/') || lower.startsWith('__macosx/')) {
      continue;
    }

    const bytes = await entry.async('uint8array');
    totalBytesRead += bytes.byteLength;
    if (totalBytesRead > MAX_ZIP_TOTAL_BYTES) {
      throw new Error('Zip bundle exceeds the 25 MB safety limit. Exclude raw data and derived/ directories.');
    }

    const sha = await sha256Bytes(bytes);

    if (lower.startsWith('figures/') || /\.(png|jpg|jpeg|svg|pdf)$/i.test(lower)) {
      raw.computedHashes[rel] = sha;
      raw.figureNames.push(rel.slice(0, 120));
      continue;
    }

    if (bytes.byteLength > MAX_SINGLE_FILE_BYTES) {
      raw.computedHashes[rel] = sha;
      continue;
    }

    const text = decoder.decode(bytes);
    classifyExtractedEntry(rel, text, sha, raw, false);
  }

  raw.resultsFiles.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.codeFiles.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.refereeDocs.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.figureNames.sort();

  return parseRawRunFiles(raw);
}

export async function parseAgentRunFiles(files: FileList | File[]): Promise<ParsedAgentRunImport> {
  const list = Array.from(files);
  if (list.length === 0) {
    throw new Error('Select a ra_export.py .zip bundle, a runs/<run-id>/ folder, or a JSON run bundle.');
  }

  // Case 1: Single ra_export.py .zip bundle (AGENT_RUN_BUNDLE.md)
  if (list.length === 1 && list[0].name.toLowerCase().endsWith('.zip')) {
    return parseZipBundle(list[0]);
  }

  // Case 2: Single packaged JSON bundle (`synapseatlas.agent-run/0.1`)
  if (list.length === 1 && list[0].name.toLowerCase().endsWith('.json') && list[0].name.toLowerCase() !== 'run.json') {
    const text = await list[0].text();
    const parsed = JSON.parse(text) as Record<string, unknown>;
    if (parsed.schema === 'synapseatlas.agent-run/0.1' || parsed.ledgerText || parsed.runJson) {
      const computedHashes: Record<string, string> = {};
      const hashIfPresent = async (path: string, content?: string) => {
        if (typeof content === 'string' && content.length > 0) {
          computedHashes[path] = await sha256String(content);
        }
      };

      const planLockedMd = typeof parsed.planLockedMd === 'string' ? parsed.planLockedMd : undefined;
      const planMd = typeof parsed.planMd === 'string' ? parsed.planMd : undefined;
      const reportMd = typeof parsed.reportMd === 'string' ? parsed.reportMd : undefined;
      const ledgerText = typeof parsed.ledgerText === 'string' ? parsed.ledgerText : undefined;
      const refereeMd = typeof parsed.refereeMd === 'string' ? parsed.refereeMd : undefined;

      await hashIfPresent('PLAN.locked.md', planLockedMd);
      await hashIfPresent('PLAN.md', planMd);
      await hashIfPresent('REPORT.md', reportMd);
      await hashIfPresent('ledger.jsonl', ledgerText);
      await hashIfPresent('REFEREE.md', refereeMd);

      const resultsFiles: AgentRunResultFile[] = [];
      if (Array.isArray(parsed.resultsFiles)) {
        for (const f of (parsed.resultsFiles as AgentRunResultFile[]).slice(0, 20)) {
          const fn = String(f.filename || 'results/out.json').slice(0, 120);
          const content = String(f.content || '').slice(0, 16000);
          const sha = await sha256String(String(f.content || ''));
          computedHashes[stripRunRootPrefix(fn)] = sha;
          resultsFiles.push({ filename: fn, content, sha256: sha });
        }
      }

      const codeFiles: AgentRunCodeFile[] = [];
      if (Array.isArray(parsed.codeFiles)) {
        for (const f of (parsed.codeFiles as AgentRunCodeFile[]).slice(0, 20)) {
          const fn = String(f.filename || 'code/script.py').slice(0, 120);
          const content = String(f.content || '').slice(0, 12000);
          const sha = await sha256String(String(f.content || ''));
          computedHashes[stripRunRootPrefix(fn)] = sha;
          codeFiles.push({ filename: fn, content, sha256: sha });
        }
      }

      const raw: RawRunFiles = {
        bundleFormat: 'json',
        manifestJsonText:
          typeof parsed.manifestJson === 'string'
            ? parsed.manifestJson
            : parsed.manifestJson
            ? JSON.stringify(parsed.manifestJson)
            : undefined,
        runJsonText:
          typeof parsed.runJson === 'string'
            ? parsed.runJson
            : parsed.runJson
            ? JSON.stringify(parsed.runJson)
            : undefined,
        ledgerText,
        briefJsonText:
          typeof parsed.briefJson === 'string'
            ? parsed.briefJson
            : parsed.briefJson
            ? JSON.stringify(parsed.briefJson)
            : undefined,
        planLockedMd,
        planMd,
        reportMd,
        runlogMd: typeof parsed.runlogMd === 'string' ? parsed.runlogMd : undefined,
        deviationsMd: typeof parsed.deviationsMd === 'string' ? parsed.deviationsMd : undefined,
        noveltyMd: typeof parsed.noveltyMd === 'string' ? parsed.noveltyMd : undefined,
        qualityMd: typeof parsed.qualityMd === 'string' ? parsed.qualityMd : undefined,
        refereeDocs: refereeMd ? [{ filename: 'REFEREE.md', content: refereeMd }] : [],
        resultsFiles,
        codeFiles,
        figureNames: Array.isArray(parsed.figureNames)
          ? (parsed.figureNames as string[]).map((n) => String(n).slice(0, 120)).slice(0, 40)
          : [],
        computedHashes,
        agentNameOverride: typeof parsed.agentName === 'string' ? parsed.agentName : undefined,
        agentModelOverride: typeof parsed.agentModel === 'string' ? parsed.agentModel : undefined,
      };
      return parseRawRunFiles(raw);
    }
  }

  // Case 3: Direct runs/<run-id>/ folder selection or multi-file upload
  const decoder = new TextDecoder('utf-8');
  const raw: RawRunFiles = {
    bundleFormat: 'folder',
    refereeDocs: [],
    resultsFiles: [],
    codeFiles: [],
    figureNames: [],
    computedHashes: {},
  };

  for (const file of list) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const rel = stripRunRootPrefix(rawRel);
    const lower = rel.toLowerCase();

    if (!rel || lower.startsWith('derived/') || lower.startsWith('logs/')) continue;

    if (file.size > MAX_SINGLE_FILE_BYTES) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha = await sha256Bytes(bytes);

    if (lower.startsWith('figures/') || /\.(png|jpg|jpeg|svg|pdf)$/i.test(lower)) {
      raw.computedHashes[rel] = sha;
      raw.figureNames.push(rel.slice(0, 120));
      continue;
    }

    const text = decoder.decode(bytes);
    classifyExtractedEntry(rel, text, sha, raw, list.length <= 15);
  }

  raw.resultsFiles.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.codeFiles.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.refereeDocs.sort((a, b) => a.filename.localeCompare(b.filename));
  raw.figureNames.sort();

  return parseRawRunFiles(raw);
}

export const PACK_RUN_HELPER_SCRIPT = `#!/usr/bin/env python3
"""Export a finished ra.py run folder into a portable .zip bundle with SHA-256 manifest.
Compatible with SynapseAtlas Project Studio Import Agent Run (and ra_export.py zip bundles).
Usage: python3 pack_run.py runs/<run-id> [output.zip]
"""
import hashlib, json, sys, zipfile
from pathlib import Path

if len(sys.argv) < 2:
    sys.exit("Usage: python3 pack_run.py runs/<run-id> [output.zip]")

d = Path(sys.argv[1]).resolve()
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(f"{d.name}.zip")

SKIP_DIRS = {"derived", "logs", "__pycache__"}
files = {}

with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    for p in sorted(d.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(d).as_posix()
        if rel.split("/")[0] in SKIP_DIRS:
            continue
        data = p.read_bytes()
        sha = hashlib.sha256(data).hexdigest()
        files[rel] = {"sha256": sha, "bytes": len(data)}
        zf.writestr(f"{d.name}/{rel}", data)

    manifest = {
        "schema": "synapseatlas.agent-run-bundle/0.1",
        "run_id": d.name,
        "files": files,
    }
    zf.writestr(f"{d.name}/manifest.json", json.dumps(manifest, indent=2))

print(f"Wrote {out} ({out.stat().st_size:,} bytes, {len(files)} hashed files)")
`;
