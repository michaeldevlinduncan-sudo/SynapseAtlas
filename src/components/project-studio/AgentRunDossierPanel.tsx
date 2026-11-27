import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Bot,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileCode2,
  FileJson,
  FileText,
  FlaskConical,
  ListChecks,
  Lock,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import type {
  AgentRefereeAudit,
  AgentRunBundle,
  RefereeVerdict,
  StudentProject,
} from '../../types/projectStudio';
import {
  markAgentRunPromotedStudy,
  saveAgentRefereeAudit,
  subscribeAgentRunBundle,
} from '../../lib/projectStudioService';
import { evaluateStudiesGate } from '../../lib/agentRunParser';
import { formatIsoShortDate } from '../../lib/projectStudioUtils';

interface AgentRunDossierPanelProps {
  cohortId: string;
  project: StudentProject;
  isSupervisor: boolean;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

type DossierTab = 'referee' | 'ledger' | 'report' | 'plan_code' | 'results';

const REFEREE_CHECK_LABELS: { key: keyof AgentRefereeAudit['checks']; label: string }[] = [
  { key: 'timelineOk', label: '1. Timeline & Lock' },
  { key: 'planMatchesCode', label: '2. Plan vs Code' },
  { key: 'numbersGrounded', label: '3. Numbers vs JSON' },
  { key: 'controlsAdequate', label: '5. Controls' },
  { key: 'statisticsSound', label: '6. Statistics' },
  { key: 'sourcesVerified', label: '7. Sources & Novelty' },
  { key: 'noOverclaiming', label: '8. Calibrated Claims' },
];

function VerdictInline({ verdict }: { verdict: RefereeVerdict }) {
  if (verdict === 'accept') {
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        Accept
      </span>
    );
  }
  if (verdict === 'minor revisions') {
    return (
      <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        Minor revisions
      </span>
    );
  }
  if (verdict === 'major revisions') {
    return (
      <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
        <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
        Major revisions
      </span>
    );
  }
  return <span className="text-slate-500 font-medium">Pending referee</span>;
}

function formatPrettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function AgentRunDossierPanel({
  cohortId,
  project,
  isSupervisor,
  onNotify,
}: AgentRunDossierPanelProps) {
  const { user, datasets, saveCrossDomainStudy, logAuditEvent } = useFirebase();
  const agentRun = project.agentRun;

  const [bundle, setBundle] = useState<AgentRunBundle | null>(null);
  const [bundleLoaded, setBundleLoaded] = useState(false);
  const [activeTab, setActiveTab] = useState<DossierTab>('referee');

  // Sub-document selectors
  const [selectedReviewIdx, setSelectedReviewIdx] = useState(0);
  const [reportDocKey, setReportDocKey] = useState<'report' | 'runlog' | 'deviations' | 'novelty' | 'quality'>('report');
  const [selectedCodeIdx, setSelectedCodeIdx] = useState(0);
  const [selectedResultIdx, setSelectedResultIdx] = useState(0);
  const [showRawRefereeMd, setShowRawRefereeMd] = useState(false);

  // Actions state
  const [runningReferee, setRunningReferee] = useState(false);
  const [refereeError, setRefereeError] = useState<string | null>(null);
  const [publishingStudy, setPublishingStudy] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    setBundleLoaded(false);
    const unsub = subscribeAgentRunBundle(cohortId, project.id, (b) => {
      setBundle(b);
      setBundleLoaded(true);
    });
    return () => unsub();
  }, [cohortId, project.id]);

  const reviews = useMemo<AgentRefereeAudit[]>(() => {
    if (!bundle) return [];
    if (Array.isArray(bundle.refereeReviews) && bundle.refereeReviews.length > 0) {
      return bundle.refereeReviews;
    }
    return bundle.refereeAudit ? [bundle.refereeAudit] : [];
  }, [bundle]);

  useEffect(() => {
    if (reviews.length > 0 && selectedReviewIdx >= reviews.length) {
      setSelectedReviewIdx(reviews.length - 1);
    }
  }, [reviews.length, selectedReviewIdx]);

  const activeAudit = reviews[selectedReviewIdx] || reviews[reviews.length - 1] || null;
  const hasGeminiReview = reviews.some((r) => r.source === 'cross-model-gemini');

  const studiesGate = useMemo(() => {
    if (!agentRun) {
      return { eligible: false, checks: [], blockReasons: [] };
    }
    return evaluateStudiesGate(agentRun, bundle);
  }, [agentRun, bundle]);

  const canPublishToStudies = Boolean(
    isSupervisor && agentRun && studiesGate.eligible && !agentRun.promotedStudyId
  );

  if (!agentRun) return null;

  const handleRunCrossModelReferee = async () => {
    if (!isSupervisor || !user || !bundle) return;
    setRunningReferee(true);
    setRefereeError(null);
    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/v1/projects/referee', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          runId: bundle.runId,
          templateId: bundle.templateId,
          agentName: bundle.agentName,
          planSha256: bundle.planSha256,
          planLockedMd: bundle.planLockedMd,
          reportMd: bundle.reportMd,
          runlogMd: bundle.runlogMd,
          deviationsMd: bundle.deviationsMd,
          noveltyMd: bundle.noveltyMd,
          ledgerEvents: bundle.ledgerEvents,
          resultsFiles: bundle.resultsFiles,
          codeFiles: bundle.codeFiles,
          deterministicChecks: bundle.deterministicChecks,
          hashVerification: bundle.hashVerification,
        }),
      });
      const json = (await resp.json()) as { audit?: AgentRefereeAudit; error?: string; remainingThisHour?: number };
      if (!resp.ok || !json.audit) {
        throw new Error(json.error || `Referee request failed (${resp.status}).`);
      }

      await saveAgentRefereeAudit(cohortId, project.id, agentRun, bundle, json.audit, logAuditEvent);
      setActiveTab('referee');
      setShowRawRefereeMd(false);
      // Focus the newly added Gemini review once snapshot arrives
      setSelectedReviewIdx(
        reviews.filter((r) => r.source !== 'cross-model-gemini').length
      );
      onNotify(
        `Gemini audit-only referee returned "${json.audit.verdict}" (${json.audit.issues.length} issue(s); Replication: not run).`,
        json.audit.verdict === 'accept' ? 'success' : 'info'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete audit-only referee.';
      setRefereeError(msg);
      onNotify(msg, 'error');
    } finally {
      setRunningReferee(false);
    }
  };

  const handleDownloadRefereeMd = () => {
    const md = activeAudit?.refereeMd || bundle?.importedRefereeMd || '';
    if (!md.trim()) return;
    const suffix = activeAudit?.source === 'cross-model-gemini' ? 'gemini-audit' : 'imported';
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `REFEREE-${agentRun.runId}-${suffix}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify(`Downloaded REFEREE-${agentRun.runId}-${suffix}.md`, 'info');
  };

  const handleCopyReplicationCmd = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      onNotify('Copy failed — select the command manually.', 'info');
    }
  };

  const handlePublishToStudies = async () => {
    if (!canPublishToStudies || !bundle) return;
    setPublishingStudy(true);
    try {
      const explicitCatalogIds = project.brief.data
        .map((d) => d.catalogId)
        .filter((id): id is string => Boolean(id) && datasets.some((ds) => ds.id === id));
      const briefDomainSet = new Set(project.brief.domains.map((d) => d.toLowerCase()));
      const matchedCatalogIds = datasets
        .filter(
          (ds) =>
            briefDomainSet.has(ds.primaryDomain.toLowerCase()) ||
            ds.linkedDomains.some((ld) => briefDomainSet.has(ld.toLowerCase()))
        )
        .map((ds) => ds.id);
      const selectedDatasetIds = Array.from(
        new Set([...explicitCatalogIds, ...matchedCatalogIds, ...datasets.map((d) => d.id)])
      ).slice(0, 2);

      if (selectedDatasetIds.length < 2) {
        throw new Error('At least two catalog datasets are required to publish a cross-domain study.');
      }

      const verdictSummary = reviews
        .map((r) => `${r.refereeModel}: ${r.verdict}`)
        .join('; ');

      const hypothesisText = [
        project.brief.hypothesis,
        activeAudit?.establishes ? `Referee finding: ${activeAudit.establishes}` : '',
        `Agent run ${agentRun.runId} · Plan SHA-256 ${agentRun.planSha256?.slice(0, 12) || 'n/a'} · Referees (${verdictSummary || agentRun.refereeVerdict}) · Matched replication verified.`,
      ]
        .filter(Boolean)
        .join(' ');

      const createdStudy = await saveCrossDomainStudy({
        title: `${project.title} [Agent Run ${agentRun.runId}]`.slice(0, 160),
        hypothesis: hypothesisText.slice(0, 1500),
        datasetIds: selectedDatasetIds,
        normalization: 'zscore',
        smoothingWindow: 3,
        peakCorrelation: 0,
        visibility: 'public',
      });

      await markAgentRunPromotedStudy(cohortId, project.id, agentRun, createdStudy.id, logAuditEvent);
      onNotify(`Published gated agent run to Studies (${createdStudy.id}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to publish agent run to Studies.', 'error');
    } finally {
      setPublishingStudy(false);
    }
  };

  const reportDocContent = useMemo(() => {
    if (!bundle) return '';
    switch (reportDocKey) {
      case 'report':
        return bundle.reportMd || 'REPORT.md was not included in this import.';
      case 'runlog':
        return bundle.runlogMd || 'RUNLOG.md was not included in this import.';
      case 'deviations':
        return bundle.deviationsMd || 'No deviations recorded in DEVIATIONS.md.';
      case 'novelty':
        return bundle.noveltyMd || 'notes/novelty.md was not included in this import.';
      case 'quality':
        return bundle.qualityMd || 'notes/quality.md was not included in this import.';
    }
  }, [bundle, reportDocKey]);

  const activeCodeFile = bundle?.codeFiles[selectedCodeIdx] || null;
  const activeResultFile = bundle?.resultsFiles[selectedResultIdx] || null;
  const hv = bundle?.hashVerification;

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Top Dossier Header & Telemetry Strip */}
      <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Bot className="w-4 h-4 text-blue-600 shrink-0" />
              <span className="font-semibold text-slate-900">Research Agent Run Dossier</span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="font-mono text-slate-700">{agentRun.runId}</span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <VerdictInline verdict={agentRun.refereeVerdict} />
              {reviews.length > 1 && (
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  ({reviews.length} referees)
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>Agent: {agentRun.agentName} ({agentRun.agentModel})</span>
              <span aria-hidden="true">·</span>
              <span>Plan SHA-256: {agentRun.planSha256 ? agentRun.planSha256.slice(0, 12) : 'NONE'}</span>
              {agentRun.planPostHocAmended && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-amber-700 font-semibold">Post-hoc amended</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className={agentRun.hashMismatchCount > 0 ? 'text-rose-700 font-semibold' : 'text-emerald-700'}>
                SHA-256: {agentRun.hashVerifiedCount} ok / {agentRun.hashMismatchCount} mismatch
              </span>
              <span aria-hidden="true">·</span>
              <span>{agentRun.ledgerEventCount} ledger events</span>
              <span aria-hidden="true">·</span>
              <span className={agentRun.checkReportPassed ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>
                check-report: {agentRun.checkReportPassed ? 'PASS' : 'FAIL'}
              </span>
            </div>
          </div>

          {/* Supervisor Action Buttons */}
          {isSupervisor && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={runningReferee || !bundle}
                onClick={() => void handleRunCrossModelReferee()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {runningReferee
                  ? 'Auditing (Checks 1–3, 5–8)...'
                  : hasGeminiReview
                  ? 'Re-run Gemini Audit-Only'
                  : 'Run Gemini Audit-Only Referee'}
              </button>

              {(activeAudit?.refereeMd || bundle?.importedRefereeMd) && (
                <button
                  type="button"
                  onClick={handleDownloadRefereeMd}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  REFEREE.md
                </button>
              )}

              {agentRun.promotedStudyId ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md whitespace-nowrap">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  Published to Studies
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!canPublishToStudies || publishingStudy}
                  title={
                    studiesGate.eligible
                      ? 'All 4 Studies gate checks passed — publish to SynapseAtlas Studies'
                      : studiesGate.blockReasons.join(' | ')
                  }
                  onClick={() => void handlePublishToStudies()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 rounded-md cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  {canPublishToStudies ? (
                    <FlaskConical className="w-3.5 h-3.5" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  {publishingStudy ? 'Publishing...' : 'Publish to Studies'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* 4-Part Studies Publication Gate Checklist */}
        <div className="pt-2 border-t border-slate-200/80 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px]">
          {studiesGate.checks.map((gate) => (
            <div
              key={gate.key}
              title={gate.detail}
              className="flex items-center gap-1.5 text-slate-700"
            >
              {gate.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span className={gate.passed ? 'text-slate-900 font-medium' : 'text-slate-500'}>
                {gate.label}
              </span>
            </div>
          ))}
        </div>

        <div className="text-[11px] text-slate-500">
          Referee verdicts are advisory only — agents never create milestone sign-offs. Gemini runs audit-only (checks 1–3 and 5–8; Replication: not run); Claude&apos;s referee performs the execution rerun.
        </div>

        {refereeError && (
          <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md text-xs text-rose-800 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{refereeError}</span>
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="px-5 border-b border-slate-200 flex flex-wrap items-center gap-1 bg-white text-xs">
        {(
          [
            { id: 'referee', label: `Referees (${reviews.length})`, icon: ShieldCheck },
            { id: 'ledger', label: `Ledger & Hashes (${bundle?.ledgerEvents.length ?? agentRun.ledgerEventCount})`, icon: ListChecks },
            { id: 'report', label: 'Report & Notes', icon: FileText },
            { id: 'plan_code', label: `Plan & Code (${bundle?.codeFiles.length ?? 0})`, icon: FileCode2 },
            { id: 'results', label: `Results JSON (${bundle?.resultsFiles.length ?? 0})`, icon: FileJson },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2.5 border-b-2 font-medium cursor-pointer whitespace-nowrap transition-colors ${
                isActive
                  ? 'border-blue-600 text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="p-5 text-xs">
        {!bundleLoaded ? (
          <div className="py-8 text-center text-slate-500">Loading agent run bundle...</div>
        ) : !bundle ? (
          <div className="py-8 text-center text-slate-500">
            Agent run bundle document not found for this project.
          </div>
        ) : (
          <>
            {/* TAB 1: Multi-Referee Reviews (Claude rerun + Gemini audit-only) */}
            {activeTab === 'referee' && (
              <div className="space-y-5">
                {reviews.length === 0 ? (
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-6 text-center space-y-2.5">
                    <ShieldCheck className="w-6 h-6 text-slate-400 mx-auto" />
                    <div className="text-sm font-semibold text-slate-900">
                      No referee reviews recorded yet
                    </div>
                    <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
                      Run the audit-only Gemini Cross-Model Referee (checks 1–3 and 5–8 in{' '}
                      <span className="font-mono">REFEREE.md</span>;{' '}
                      <span className="font-mono">Replication: not run</span>). To unlock Studies publication, also include Claude&apos;s rerun{' '}
                      <span className="font-mono">REFEREE.md</span> and a matched{' '}
                      <span className="font-mono">replicate</span> ledger run in the imported zip bundle.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-5">
                    {/* Referee Review Switcher when multiple reviews exist (e.g. Claude rerun + Gemini audit-only) */}
                    {reviews.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
                        {reviews.map((rev, idx) => (
                          <button
                            key={`${rev.refereeModel}-${idx}`}
                            type="button"
                            onClick={() => setSelectedReviewIdx(idx)}
                            className={`px-3 py-1 text-[11px] rounded-sm cursor-pointer whitespace-nowrap ${
                              selectedReviewIdx === idx
                                ? 'bg-white text-slate-900 shadow-xs font-semibold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {rev.refereeModel} · {rev.verdict}
                          </button>
                        ))}
                      </div>
                    )}

                    {activeAudit && (
                      <>
                        {/* Verdict Header & Toggle */}
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-slate-200">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-slate-500">Verdict:</span>
                              <VerdictInline verdict={activeAudit.verdict} />
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-700">
                                {activeAudit.refereeModel}
                              </span>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-600">
                                Replication:{' '}
                                <span
                                  className={
                                    activeAudit.replicationStatus === 'matched'
                                      ? 'text-emerald-700 font-semibold'
                                      : activeAudit.replicationStatus === 'mismatched'
                                      ? 'text-rose-700 font-semibold'
                                      : 'text-slate-700 font-semibold'
                                  }
                                >
                                  {activeAudit.replicationStatus === 'not_run'
                                    ? 'not run'
                                    : activeAudit.replicationStatus}
                                </span>
                              </span>
                              <span className="text-slate-300" aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                                {formatIsoShortDate(activeAudit.auditedAtMs)}
                              </span>
                            </div>
                            <p className="text-slate-800 leading-relaxed pt-1">{activeAudit.rationale}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowRawRefereeMd((v) => !v)}
                            className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap self-start"
                          >
                            {showRawRefereeMd ? 'Structured view' : 'Raw REFEREE.md'}
                          </button>
                        </div>

                        {showRawRefereeMd ? (
                          <pre className="p-4 bg-slate-50 border border-slate-200 rounded-md font-mono text-[11px] text-slate-800 whitespace-pre-wrap overflow-x-auto max-h-[520px] overflow-y-auto">
                            {activeAudit.refereeMd || bundle.importedRefereeMd || 'No raw REFEREE.md text available.'}
                          </pre>
                        ) : (
                          <>
                            {/* What the work establishes */}
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-900">What the work establishes</div>
                              <p className="text-slate-700 leading-relaxed">{activeAudit.establishes}</p>
                            </div>

                            {/* Audit Checklist (Checks 1-3, 5-8 + Check 4 Replication status) */}
                            <div className="space-y-2">
                              <div className="font-semibold text-slate-900">REFEREE.md checks</div>
                              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                                {REFEREE_CHECK_LABELS.map((item) => {
                                  const ok = Boolean(activeAudit.checks[item.key]);
                                  return (
                                    <div
                                      key={item.key}
                                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between gap-2"
                                    >
                                      <span className="text-slate-700">{item.label}</span>
                                      {ok ? (
                                        <span className="inline-flex items-center gap-1 text-emerald-700 font-mono font-semibold">
                                          <CheckCircle2 className="w-3.5 h-3.5" />
                                          Pass
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-rose-700 font-mono font-semibold">
                                          <XCircle className="w-3.5 h-3.5" />
                                          Flag
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                                <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between gap-2">
                                  <span className="text-slate-700">4. Replication</span>
                                  <span
                                    className={`font-mono font-semibold ${
                                      activeAudit.replicationStatus === 'matched'
                                        ? 'text-emerald-700'
                                        : activeAudit.replicationStatus === 'mismatched'
                                        ? 'text-rose-700'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {activeAudit.replicationStatus === 'not_run'
                                      ? 'Not run'
                                      : activeAudit.replicationStatus === 'matched'
                                      ? 'Matched'
                                      : activeAudit.replicationStatus === 'mismatched'
                                      ? 'Mismatch'
                                      : 'Unknown'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Numbered Issues */}
                            <div className="space-y-2">
                              <div className="font-semibold text-slate-900">
                                Numbered issues ({activeAudit.issues.length})
                              </div>
                              {activeAudit.issues.length === 0 ? (
                                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md text-emerald-900">
                                  {activeAudit.source === 'imported'
                                    ? 'Switch to "Raw REFEREE.md" above to read the full narrative issues from the imported referee report.'
                                    : 'No blocking, important, or minor issues reported.'}
                                </div>
                              ) : (
                                <div className="border border-slate-200 rounded-md divide-y divide-slate-200">
                                  {activeAudit.issues.map((iss) => (
                                    <div key={iss.id} className="p-3.5 space-y-1.5">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono tabular-nums text-slate-500">#{iss.id}</span>
                                        <span
                                          className={`font-semibold uppercase text-[11px] font-mono ${
                                            iss.severity === 'blocking'
                                              ? 'text-rose-700'
                                              : iss.severity === 'important'
                                              ? 'text-amber-700'
                                              : 'text-slate-600'
                                          }`}
                                        >
                                          {iss.severity}
                                        </span>
                                        <span className="text-slate-300" aria-hidden="true">·</span>
                                        <span className="font-semibold text-slate-900">{iss.category}</span>
                                      </div>
                                      <p className="text-slate-700 leading-relaxed">
                                        <span className="font-medium text-slate-900">Evidence:</span> {iss.evidence}
                                      </p>
                                      <p className="text-slate-700 leading-relaxed">
                                        <span className="font-medium text-slate-900">Fix:</span> {iss.fix}
                                      </p>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Replication Block */}
                            <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">
                                  Replication:{' '}
                                  <span className="font-mono font-normal text-slate-700">
                                    {activeAudit.replicationStatus === 'not_run'
                                      ? 'not run'
                                      : activeAudit.replicationStatus}
                                  </span>
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyReplicationCmd(activeAudit.replicationCommand)}
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                                >
                                  {copiedCmd ? <Check className="w-3 h-3" /> : <ClipboardCopy className="w-3 h-3" />}
                                  {copiedCmd ? 'Copied' : 'Copy command'}
                                </button>
                              </div>
                              <code className="block font-mono text-[11px] text-slate-800 bg-white border border-slate-200 rounded px-2.5 py-1.5 overflow-x-auto">
                                {activeAudit.replicationCommand}
                              </code>
                              <p className="text-[11px] text-slate-600 leading-relaxed">{activeAudit.replicationNote}</p>
                            </div>
                          </>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Ledger, Gates & Recomputed SHA-256 Hashes */}
            {activeTab === 'ledger' && (
              <div className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  {[
                    { label: 'Plan locked first', ok: bundle.deterministicChecks.planLockedBeforeAnalysis },
                    { label: 'Neg & Sim before Main', ok: bundle.deterministicChecks.negAndSimBeforeMain },
                    { label: 'Plan SHA in Report', ok: bundle.deterministicChecks.planHashInReport },
                    { label: 'Deviations discussed', ok: bundle.deterministicChecks.allDeviationsInReport },
                    { label: 'Replication matched', ok: bundle.deterministicChecks.replicationMatched },
                  ].map((chk) => (
                    <div
                      key={chk.label}
                      className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md flex items-center justify-between gap-2"
                    >
                      <span className="text-slate-700">{chk.label}</span>
                      {chk.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      )}
                    </div>
                  ))}
                </div>

                {bundle.deterministicChecks.replicationDetail && (
                  <div className="text-[11px] text-slate-600">
                    Replication check: <span className="text-slate-900 font-medium">{bundle.deterministicChecks.replicationDetail}</span>
                  </div>
                )}

                {bundle.deterministicChecks.missingReportSections.length > 0 && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-amber-900">
                    Missing required REPORT.md sections:{' '}
                    <span className="font-mono">{bundle.deterministicChecks.missingReportSections.join(', ')}</span>
                  </div>
                )}

                {bundle.deterministicChecks.unloggedUrls.length > 0 && (
                  <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md text-amber-900">
                    Unlogged URLs in REPORT.md:{' '}
                    <span className="font-mono break-all">{bundle.deterministicChecks.unloggedUrls.join(', ')}</span>
                  </div>
                )}

                {/* Recomputed File SHA-256 Verification Table */}
                {hv && hv.entries.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        Recomputed import file hashes (SHA-256)
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-600">
                        {hv.verifiedCount}/{hv.checkedCount} verified · {hv.mismatchCount} mismatch(es)
                        {hv.manifestPresent ? ' · manifest.json present' : ''}
                      </span>
                    </div>
                    <div className="border border-slate-200 rounded-md overflow-x-auto max-h-[240px] overflow-y-auto">
                      <table className="w-full text-left border-collapse text-[11px] font-mono">
                        <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                          <tr>
                            <th className="py-2 pl-3 pr-2">File</th>
                            <th className="py-2 px-2">Recomputed SHA-256</th>
                            <th className="py-2 px-2">Expected Source</th>
                            <th className="py-2 pl-2 pr-3 text-right">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {hv.entries.map((entry) => (
                            <tr key={entry.path} className="hover:bg-slate-50">
                              <td className="py-1.5 pl-3 pr-2 text-slate-900">{entry.path}</td>
                              <td className="py-1.5 px-2 text-slate-600 tabular-nums" title={entry.computedSha256}>
                                {entry.computedSha256.slice(0, 16)}
                              </td>
                              <td className="py-1.5 px-2 text-slate-500">{entry.source}</td>
                              <td className="py-1.5 pl-2 pr-3 text-right whitespace-nowrap">
                                {entry.status === 'verified' ? (
                                  <span className="text-emerald-700 font-semibold">verified</span>
                                ) : entry.status === 'mismatch' ? (
                                  <span className="text-rose-700 font-semibold">MISMATCH</span>
                                ) : (
                                  <span className="text-slate-400">computed</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Append-Only Ledger Table */}
                <div className="space-y-2">
                  <div className="font-semibold text-slate-900">
                    Append-only ledger.jsonl ({bundle.ledgerEvents.length} events)
                  </div>
                  <div className="border border-slate-200 rounded-md overflow-x-auto max-h-[380px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[11px] font-mono">
                      <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-500">
                        <tr>
                          <th className="py-2 pl-3 pr-2 whitespace-nowrap">Timestamp</th>
                          <th className="py-2 px-2 whitespace-nowrap">Event</th>
                          <th className="py-2 px-2 whitespace-nowrap">Stage / ID</th>
                          <th className="py-2 px-2 whitespace-nowrap">Status</th>
                          <th className="py-2 px-2">Script / Detail</th>
                          <th className="py-2 pl-2 pr-3 whitespace-nowrap">SHA-256</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bundle.ledgerEvents.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-6 text-center text-slate-500 font-sans">
                              No ledger events found in this run bundle.
                            </td>
                          </tr>
                        ) : (
                          bundle.ledgerEvents.map((ev, i) => (
                            <tr key={i} className="hover:bg-slate-50">
                              <td className="py-1.5 pl-3 pr-2 text-slate-500 whitespace-nowrap tabular-nums">
                                {ev.ts ? ev.ts.replace('T', ' ').slice(0, 19) : '—'}
                              </td>
                              <td className="py-1.5 px-2 font-semibold text-slate-900 whitespace-nowrap">
                                {ev.event}
                              </td>
                              <td className="py-1.5 px-2 text-slate-700 whitespace-nowrap">
                                {ev.stage || ev.id || '—'}
                              </td>
                              <td className="py-1.5 px-2 whitespace-nowrap">
                                {ev.status === 'ok' ? (
                                  <span className="text-emerald-700 font-semibold">ok</span>
                                ) : ev.status ? (
                                  <span className="text-rose-700 font-semibold">{ev.status}</span>
                                ) : ev.post_hoc ? (
                                  <span className="text-amber-700 font-semibold">post-hoc</span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-slate-700 max-w-md truncate" title={ev.script || ev.url || ev.text || ''}>
                                {ev.script || ev.url || ev.text || '—'}
                              </td>
                              <td className="py-1.5 pl-2 pr-3 text-slate-500 whitespace-nowrap tabular-nums">
                                {(ev.sha256 || ev.code_sha256 || ev.report_sha256 || '').slice(0, 12) || '—'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: Report & Notes */}
            {activeTab === 'report' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
                  {(
                    [
                      { key: 'report', label: 'REPORT.md' },
                      { key: 'runlog', label: 'RUNLOG.md' },
                      { key: 'deviations', label: 'DEVIATIONS.md' },
                      { key: 'novelty', label: 'notes/novelty.md' },
                      { key: 'quality', label: 'notes/quality.md' },
                    ] as const
                  ).map((docOpt) => (
                    <button
                      key={docOpt.key}
                      type="button"
                      onClick={() => setReportDocKey(docOpt.key)}
                      className={`px-2.5 py-1 text-[11px] font-mono rounded-sm cursor-pointer ${
                        reportDocKey === docOpt.key
                          ? 'bg-white text-slate-900 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {docOpt.label}
                    </button>
                  ))}
                </div>
                <pre className="p-4 bg-slate-50 border border-slate-200 rounded-md font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[520px] overflow-y-auto">
                  {reportDocContent}
                </pre>
              </div>
            )}

            {/* TAB 4: Plan & Code */}
            {activeTab === 'plan_code' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">PLAN.locked.md</span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      {bundle.planSha256 ? `sha256 ${bundle.planSha256.slice(0, 12)}` : 'Unlocked'}
                    </span>
                  </div>
                  <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[480px] overflow-y-auto">
                    {bundle.planLockedMd || 'PLAN.locked.md was not included in this run bundle.'}
                  </pre>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">Analysis scripts</span>
                    {bundle.codeFiles.length > 0 && (
                      <select
                        aria-label="Select code file"
                        value={selectedCodeIdx}
                        onChange={(e) => setSelectedCodeIdx(Number(e.target.value))}
                        className="px-2 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded-md"
                      >
                        {bundle.codeFiles.map((f, idx) => (
                          <option key={f.filename} value={idx}>
                            {f.filename}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[480px] overflow-y-auto">
                    {activeCodeFile ? activeCodeFile.content : 'No code/*.py scripts included in this run bundle.'}
                  </pre>
                </div>
              </div>
            )}

            {/* TAB 5: Results JSON & Figures */}
            {activeTab === 'results' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Ground-truth results files ({bundle.resultsFiles.length})
                  </span>
                  {bundle.resultsFiles.length > 0 && (
                    <select
                      aria-label="Select results JSON file"
                      value={selectedResultIdx}
                      onChange={(e) => setSelectedResultIdx(Number(e.target.value))}
                      className="px-2.5 py-1 text-[11px] font-mono bg-white border border-slate-200 rounded-md"
                    >
                      {bundle.resultsFiles.map((f, idx) => (
                        <option key={f.filename} value={idx}>
                          {f.filename}
                        </option>
                      ))}
                    </select>
                  )}
                </div>

                <pre className="p-3.5 bg-slate-50 border border-slate-200 rounded-md font-mono text-[11px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-[420px] overflow-y-auto">
                  {activeResultFile
                    ? formatPrettyJson(activeResultFile.content)
                    : 'No results/*.json files included in this run bundle.'}
                </pre>

                {bundle.figureNames.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-slate-900">
                      Logged figure artifacts ({bundle.figureNames.length})
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                      {bundle.figureNames.map((fig) => (
                        <span key={fig}>{fig}</span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
