import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bot,
  CheckCircle2,
  Download,
  FolderUp,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import type { Level } from '../../types/projectStudio';
import {
  PACK_RUN_HELPER_SCRIPT,
  parseAgentRunFiles,
  type ParsedAgentRunImport,
} from '../../lib/agentRunParser';
import {
  importAgentRunProject,
  type UserCohortSummary,
} from '../../lib/projectStudioService';

interface ImportAgentRunModalProps {
  open: boolean;
  supervisorCohorts: UserCohortSummary[];
  initialCohortId: string;
  onClose: () => void;
  onImportSuccess: (cohortId: string, projectId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const STAGE_ORDER: { key: 'question' | 'data' | 'plan' | 'baseline' | 'neg' | 'sim' | 'main' | 'robust' | 'final'; label: string }[] = [
  { key: 'question', label: 'Novelty / Cite' },
  { key: 'data', label: 'Quality' },
  { key: 'plan', label: 'Lock Plan' },
  { key: 'baseline', label: 'Baseline' },
  { key: 'neg', label: 'Neg Control' },
  { key: 'sim', label: 'Sim Control' },
  { key: 'main', label: 'Main' },
  { key: 'robust', label: 'Robustness' },
  { key: 'final', label: 'Check-Report' },
];

export function ImportAgentRunModal({
  open,
  supervisorCohorts,
  initialCohortId,
  onClose,
  onImportSuccess,
  onNotify,
}: ImportAgentRunModalProps) {
  const { user, logAuditEvent } = useFirebase();
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  const [cohortId, setCohortId] = useState(initialCohortId || supervisorCohorts[0]?.cohort.id || '');
  const [parsed, setParsed] = useState<ParsedAgentRunImport | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);

  const [title, setTitle] = useState('');
  const [level, setLevel] = useState<Level>('MSc');
  const [agentName, setAgentName] = useState('synapse-researcher (Claude)');
  const [agentModel, setAgentModel] = useState('Claude Code Agent');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCohortId(initialCohortId || supervisorCohorts[0]?.cohort.id || '');
    setParsed(null);
    setParseError(null);
    setTitle('');
    setLevel('MSc');
    setAgentName('synapse-researcher (Claude)');
    setAgentModel('Claude Code Agent');
  }, [open, initialCohortId, supervisorCohorts]);

  if (!open) return null;

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setParsing(true);
    setParseError(null);
    try {
      const result = await parseAgentRunFiles(files);
      setParsed(result);
      setTitle(result.brief.title);
      setLevel(result.brief.levels.includes('MSc') ? 'MSc' : result.brief.levels[0] || 'MSc');
      setAgentName(result.summary.agentName);
      setAgentModel(result.summary.agentModel);
    } catch (err) {
      setParsed(null);
      setParseError(err instanceof Error ? err.message : 'Unable to parse selected agent run bundle.');
    } finally {
      setParsing(false);
    }
  };

  const handleDownloadPackHelper = () => {
    const blob = new Blob([PACK_RUN_HELPER_SCRIPT], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'pack_run.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    onNotify('Downloaded pack_run.py zip-bundle helper script.', 'info');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !parsed || !cohortId) return;
    setSubmitting(true);
    setParseError(null);
    try {
      const cleanAgentName = agentName.trim().slice(0, 120) || 'synapse-researcher (Claude)';
      const cleanAgentModel = agentModel.trim().slice(0, 120) || 'Claude Code Agent';
      const startDate =
        parsed.bundle.created && /^\d{4}-\d{2}-\d{2}/.test(parsed.bundle.created)
          ? parsed.bundle.created.slice(0, 10)
          : new Date().toISOString().slice(0, 10);

      const created = await importAgentRunProject(
        cohortId,
        user.uid,
        {
          title: title.trim() || parsed.brief.title,
          level,
          brief: parsed.brief,
          startDate,
          progress: parsed.progress,
          rigour: parsed.rigour,
          summary: {
            ...parsed.summary,
            agentName: cleanAgentName,
            agentModel: cleanAgentModel,
          },
          bundle: {
            ...parsed.bundle,
            agentName: cleanAgentName,
            agentModel: cleanAgentModel,
          },
        },
        logAuditEvent
      );
      onNotify(`Imported agent run "${created.agentRun?.runId || created.title}" into Project Studio.`, 'success');
      onClose();
      onImportSuccess(cohortId, created.id);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to import agent run.');
    } finally {
      setSubmitting(false);
    }
  };

  const folderInputExtraProps = {
    webkitdirectory: '',
    directory: '',
  } as React.InputHTMLAttributes<HTMLInputElement>;

  const hv = parsed?.bundle.hashVerification;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-agent-run-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Bot className="w-4 h-4 text-blue-600 shrink-0" />
              <h3 id="import-agent-run-title" className="text-base font-semibold text-slate-900">
                Import Research Agent Run
              </h3>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Upload a <code className="font-mono text-slate-700">ra_export.py</code>{' '}
              <code className="font-mono text-slate-700">.zip</code> bundle, a{' '}
              <code className="font-mono text-slate-700">runs/&lt;run-id&gt;/</code> directory, or a JSON bundle. File SHA-256 hashes are recomputed on import.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import dialog"
            className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {supervisorCohorts.length === 0 ? (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-md text-slate-700">
              Create or join a cohort as a supervisor first to import agent runs into Project Studio.
            </div>
          ) : (
            <>
              {/* Target Cohort */}
              <div>
                <label htmlFor="iar-cohort" className="block font-medium text-slate-700 mb-1">
                  Target supervisor cohort
                </label>
                <select
                  id="iar-cohort"
                  value={cohortId}
                  onChange={(e) => setCohortId(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {supervisorCohorts.map((c) => (
                    <option key={c.cohort.id} value={c.cohort.id}>
                      {c.cohort.name}
                      {c.cohort.institution ? ` · ${c.cohort.institution}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Upload Controls */}
              <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium text-slate-900">Select ra_export.py .zip or run folder</div>
                  <button
                    type="button"
                    onClick={handleDownloadPackHelper}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    Download pack_run.py
                  </button>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Recomputes SHA-256 digests locally for <span className="font-mono">PLAN.locked.md</span>,{' '}
                  <span className="font-mono">PLAN.md</span>, <span className="font-mono">REPORT.md</span>,{' '}
                  <span className="font-mono">results/*.json</span>, and <span className="font-mono">code/*.py</span>{' '}
                  against <span className="font-mono">manifest.json</span> and <span className="font-mono">ledger.jsonl</span>.
                  Imports never create milestone sign-offs.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={bundleInputRef}
                    type="file"
                    multiple
                    accept=".zip,.json,.jsonl,.md,.py,.txt"
                    onChange={(e) => void handleFilesSelected(e.target.files)}
                    className="hidden"
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    {...folderInputExtraProps}
                    onChange={(e) => void handleFilesSelected(e.target.files)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => bundleInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    {parsing ? 'Verifying SHA-256...' : 'Select ra_export.py .zip bundle'}
                  </button>
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <FolderUp className="w-3.5 h-3.5 text-slate-500" />
                    Select runs/&lt;id&gt;/ folder
                  </button>
                </div>
              </div>

              {parseError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-md text-rose-800 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Live Parsed Preview */}
              {parsed && hv && (
                <div className="space-y-4 border-t border-slate-200 pt-4">
                  <div className="space-y-1">
                    <div className="text-[11px] font-mono text-slate-500">
                      Run ID: <span className="text-slate-900 font-semibold">{parsed.summary.runId}</span> · Format:{' '}
                      <span className="text-slate-900 uppercase">{parsed.bundle.bundleFormat}</span> · Template:{' '}
                      <span className="text-slate-900">{parsed.summary.templateId}</span>
                      {parsed.templateMatchedFromLibrary ? ' (curated library match)' : ' (custom brief)'}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-600">
                      Plan SHA-256:{' '}
                      {parsed.summary.planSha256 ? parsed.summary.planSha256.slice(0, 16) : 'MISSING'} ·{' '}
                      {parsed.summary.ledgerEventCount} ledger events · {parsed.bundle.resultsFiles.length} results JSON ·{' '}
                      {parsed.bundle.codeFiles.length} scripts · {parsed.bundle.refereeReviews.length} imported referee(s) ·{' '}
                      {parsed.summary.deviationCount} deviations
                    </div>
                  </div>

                  {/* Recomputed SHA-256 Verification Strip */}
                  <div
                    className={`p-3 rounded-md border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] ${
                      hv.mismatchCount > 0
                        ? 'bg-rose-50 border-rose-200 text-rose-900'
                        : 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    }`}
                  >
                    <div className="flex items-center gap-2 font-medium">
                      {hv.mismatchCount > 0 ? (
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      ) : (
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      <span className="font-mono tabular-nums">
                        SHA-256 recomputed: {hv.verifiedCount}/{hv.checkedCount} matched ledger/manifest ·{' '}
                        {hv.mismatchCount} mismatch(es)
                        {hv.manifestPresent ? ' · manifest.json verified' : ''}
                      </span>
                    </div>
                    <span className="font-mono">
                      Replication: {parsed.summary.replicationMatched ? 'MATCHED' : 'NOT MATCHED'}
                    </span>
                  </div>

                  {/* Stage Gate Verification Matrix */}
                  <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-700">
                      Parsed ra.py stage gates mapped to Project Studio progress (zero sign-offs created)
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {STAGE_ORDER.map((stage) => {
                        const done = Boolean(parsed.progress[stage.key]?.done);
                        return (
                          <div
                            key={stage.key}
                            className="flex items-center gap-1.5 text-[11px] font-mono"
                          >
                            {done ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                            )}
                            <span className={done ? 'text-slate-900 font-medium' : 'text-slate-400'}>
                              {stage.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                      Deterministic check: <span className="font-medium text-slate-800">{parsed.bundle.deterministicChecks.summary}</span>
                    </div>
                  </div>

                  {parsed.warnings.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-md space-y-1 text-[11px] text-amber-900">
                      {parsed.warnings.map((w, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Editable Metadata */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="iar-title" className="block font-medium text-slate-700 mb-1">
                        Project title
                      </label>
                      <input
                        id="iar-title"
                        type="text"
                        required
                        maxLength={180}
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label htmlFor="iar-level" className="block font-medium text-slate-700 mb-1">
                        Level
                      </label>
                      <select
                        id="iar-level"
                        value={level}
                        onChange={(e) => setLevel(e.target.value as Level)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      >
                        <option value="MSc">MSc (44 wk)</option>
                        <option value="UG">UG (10 wk)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="iar-agent-name" className="block font-medium text-slate-700 mb-1">
                        Research agent label
                      </label>
                      <input
                        id="iar-agent-name"
                        type="text"
                        required
                        maxLength={120}
                        value={agentName}
                        onChange={(e) => setAgentName(e.target.value)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label htmlFor="iar-agent-model" className="block font-medium text-slate-700 mb-1">
                        Agent runtime / model
                      </label>
                      <input
                        id="iar-agent-model"
                        type="text"
                        required
                        maxLength={120}
                        value={agentModel}
                        onChange={(e) => setAgentModel(e.target.value)}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </form>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3 text-xs">
          <span className="text-[11px] text-slate-500">
            Milestone sign-offs remain human-only. Gemini referee runs audit-only (checks 1–3, 5–8).
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!parsed || !cohortId || submitting || supervisorCohorts.length === 0}
              onClick={(e) => void handleSubmit(e)}
              className="px-4 py-1.5 font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Importing...' : 'Import into Cohort'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
