import { useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  ExternalLink,
  Play,
  Sparkles,
  Square,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import {
  PROJECT_STUDIO_DOMAINS,
  type Brief,
  type Level,
} from '../../types/projectStudio';
import type { UserCohortSummary } from '../../lib/projectStudioService';
import { buildMilestonesForBrief } from '../../lib/projectStudioUtils';

interface DraftBriefViewProps {
  supervisorCohorts: UserCohortSummary[];
  activeCohortId: string;
  onSelectCohort: (cohortId: string) => void;
  onSaveToCohort: (cohortId: string, brief: Brief) => Promise<Brief>;
  onMarkReviewed: (cohortId: string, brief: Brief) => Promise<Brief>;
  onStartProject: (brief: Brief) => void;
  onOpenCatalogDataset: (catalogId: string) => void;
  onGoToLanding: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function DraftBriefView({
  supervisorCohorts,
  activeCohortId,
  onSelectCohort,
  onSaveToCohort,
  onMarkReviewed,
  onStartProject,
  onOpenCatalogDataset,
  onGoToLanding,
  onNotify,
}: DraftBriefViewProps) {
  const { user, signInWithGoogle } = useFirebase();

  const [targetCohortId, setTargetCohortId] = useState(
    activeCohortId || supervisorCohorts[0]?.cohort.id || ''
  );
  const [level, setLevel] = useState<Level>('UG');
  const [selectedDomains, setSelectedDomains] = useState<string[]>([
    'Neuroscience',
    'Physiology',
  ]);
  const [topic, setTopic] = useState('');
  const [skills, setSkills] = useState('');
  const [dataPreference, setDataPreference] = useState<'any' | 'open' | 'sim'>('any');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Brief | null>(null);
  const [remainingThisHour, setRemainingThisHour] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  if (!user) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Sign in as a cohort supervisor to draft project briefs
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Drafting runs server-side behind verified authentication and requires supervisor review before assignment.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer shrink-0"
        >
          Sign In with Google
        </button>
      </div>
    );
  }

  if (supervisorCohorts.length === 0) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Supervisor cohort required</h2>
        <p className="text-xs text-slate-600">
          Only cohort supervisors can draft, review, and save project briefs. Create a cohort on the Student Projects overview page first.
        </p>
        <button
          type="button"
          onClick={onGoToLanding}
          className="px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
        >
          Create a cohort
        </button>
      </div>
    );
  }

  const effectiveCohortId =
    supervisorCohorts.some((c) => c.cohort.id === targetCohortId)
      ? targetCohortId
      : supervisorCohorts[0].cohort.id;

  const toggleDomain = (domain: string) => {
    setSelectedDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setError('Draft request stopped.');
  };

  const handleDraftSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const idToken = await user.getIdToken();
      const resp = await fetch('/api/v1/projects/draft', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          level,
          domains: selectedDomains,
          topic: topic.trim().slice(0, 600),
          skills: skills.trim().slice(0, 200),
          kind: dataPreference,
        }),
        signal: controller.signal,
      });

      const data = (await resp.json().catch(() => ({}))) as {
        draft?: Brief;
        remainingThisHour?: number;
        error?: string;
      };

      if (!resp.ok || !data.draft) {
        setError(data.error || 'Unable to generate a project brief right now. Try again.');
        return;
      }

      setDraft({ ...data.draft, origin: 'llm-draft', reviewedBy: undefined, reviewedAtMs: undefined });
      if (typeof data.remainingThisHour === 'number') {
        setRemainingThisHour(data.remainingThisHour);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Draft request stopped.');
      } else {
        setError(err instanceof Error ? err.message : 'Network error while requesting draft.');
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleSaveUnreviewed = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const saved = await onSaveToCohort(effectiveCohortId, {
        ...draft,
        origin: 'llm-draft',
        reviewedBy: undefined,
        reviewedAtMs: undefined,
      });
      setDraft(saved);
      onNotify('Saved draft to cohort library (awaiting supervisor review).', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save draft.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleMarkReviewed = async () => {
    if (!draft) return;
    setSaving(true);
    try {
      const reviewed = await onMarkReviewed(effectiveCohortId, draft);
      setDraft(reviewed);
      onNotify('Brief marked reviewed and saved to cohort library. Ready to start.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to mark brief reviewed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const isReviewed = Boolean(draft?.reviewedBy);
  const draftMilestones = draft ? buildMilestonesForBrief(draft, draft.levels[0] || level) : [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[360px_minmax(0,1fr)] gap-6 items-start">
      {/* Drafting Form */}
      <section className="bg-slate-50 border border-slate-200 rounded-lg p-5 space-y-4 text-xs">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Draft a cross-domain brief</h2>
          <p className="text-slate-600 mt-1 leading-relaxed">
            Generates a structured 6-step research brief using verified open datasets or simulation. Limited to 10 drafts per hour per supervisor.
          </p>
        </div>

        <form onSubmit={(e) => void handleDraftSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="dr-cohort" className="block font-medium text-slate-700 mb-1">
              Target cohort library
            </label>
            <select
              id="dr-cohort"
              value={effectiveCohortId}
              onChange={(e) => {
                setTargetCohortId(e.target.value);
                onSelectCohort(e.target.value);
              }}
              className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
            >
              {supervisorCohorts.map((c) => (
                <option key={c.cohort.id} value={c.cohort.id}>
                  {c.cohort.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="font-medium text-slate-700 mb-1">Level</div>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-md">
              {(['UG', 'MSc'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setLevel(lvl)}
                  className={`py-1.5 font-medium rounded-sm cursor-pointer ${
                    level === lvl ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  {lvl === 'UG' ? 'UG (10 wk)' : 'MSc (44 wk)'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="font-medium text-slate-700 mb-1">Domains</div>
            <div className="space-y-1">
              {PROJECT_STUDIO_DOMAINS.map((domain) => (
                <label key={domain} className="flex items-center gap-2 py-0.5 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedDomains.includes(domain)}
                    onChange={() => toggleDomain(domain)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>{domain}</span>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="dr-topic" className="block font-medium text-slate-700 mb-1">
              Topic or student interest ({topic.length}/600)
            </label>
            <textarea
              id="dr-topic"
              rows={3}
              maxLength={600}
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Heart-rate variability and cortical alpha modulation during breath-hold tasks"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <label htmlFor="dr-skills" className="block font-medium text-slate-700 mb-1">
              Student skills ({skills.length}/200)
            </label>
            <input
              id="dr-skills"
              type="text"
              maxLength={200}
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              placeholder="e.g., Python, NumPy, basic linear models"
              className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>

          <div>
            <div className="font-medium text-slate-700 mb-1">Data preference</div>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-md">
              {(
                [
                  { value: 'any', label: 'Any' },
                  { value: 'open', label: 'Open data' },
                  { value: 'sim', label: 'Simulation only' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDataPreference(opt.value)}
                  className={`py-1.5 text-[11px] font-medium rounded-sm cursor-pointer ${
                    dataPreference === opt.value
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            {!loading ? (
              <button
                type="submit"
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Generate draft
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStop}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                Stop
              </button>
            )}
          </div>

          {remainingThisHour !== null && (
            <p className="text-[11px] font-mono text-slate-500">
              Remaining drafts this hour: {remainingThisHour}/10
            </p>
          )}
        </form>
      </section>

      {/* Draft Output & Review Gate */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 min-w-0 space-y-5">
        {loading && (
          <div className="py-12 text-center space-y-2">
            <div className="text-sm font-medium text-slate-900">Thinking…</div>
            <p className="text-xs text-slate-500">
              Drafting brief and verifying dataset links against the checked allowlist.
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="bg-rose-50 border border-rose-200 rounded-md p-4 text-xs text-rose-900">
            {error}
          </div>
        )}

        {!loading && !draft && !error && (
          <div className="py-12 text-center text-xs text-slate-500 max-w-md mx-auto">
            Configure the level, domains, and topic on the left, then select{' '}
            <span className="font-medium text-slate-800">Generate draft</span>. Every draft requires supervisor review before a student can start it.
          </div>
        )}

        {!loading && draft && (
          <div className="space-y-5">
            {/* Mandatory Review-Gate Banner */}
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>
                  Draft from the model. A supervisor must check the question, data and methods before a student starts. Links marked unverified are not in the checked list.
                </p>
                {isReviewed && (
                  <p className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Marked reviewed by supervisor — ready to start.
                  </p>
                )}
              </div>
            </div>

            {/* Header & Review Actions */}
            <div className="pb-4 border-b border-slate-200 space-y-3">
              <div>
                <div className="text-xs text-slate-500">
                  {draft.domains.join(', ')} · {draft.levels.join(' / ')} · {draft.difficulty || 'Intermediate'} ·{' '}
                  {draft.kind === 'sim' ? 'Simulation' : 'Open data'}
                </div>
                <h3 className="text-lg font-semibold text-slate-900 mt-1">{draft.title}</h3>
                {draft.provenance && (
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5">{draft.provenance}</div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveUnreviewed()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Save to cohort library
                </button>
                <button
                  type="button"
                  disabled={saving || isReviewed}
                  onClick={() => void handleMarkReviewed()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-emerald-700 rounded-md cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {isReviewed ? 'Reviewed' : 'Mark reviewed'}
                </button>
                <button
                  type="button"
                  disabled={!isReviewed}
                  onClick={() => onStartProject(draft)}
                  title={
                    isReviewed
                      ? 'Assign this reviewed brief to a student'
                      : 'Mark reviewed first before starting a student project'
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start this project
                </button>
              </div>
            </div>

            {/* Brief Content */}
            <div className="space-y-4 text-xs text-slate-700 leading-relaxed">
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Question</div>
                <p className="mt-1 text-sm text-slate-900 font-medium">{draft.question}</p>
              </div>
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Why it matters</div>
                <p className="mt-1">{draft.why || '—'}</p>
              </div>
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">
                  Idea borrowed from another field
                </div>
                <p className="mt-1">{draft.borrowed || '—'}</p>
              </div>
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">
                  Hypothesis and falsification
                </div>
                <p className="mt-1">
                  <span className="font-semibold text-slate-900">Prediction:</span> {draft.hypothesis}
                </p>
                <p className="mt-1">
                  <span className="font-semibold text-slate-900">Falsification:</span> {draft.falsify || '—'}
                </p>
              </div>
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Data</div>
                <ul className="mt-1.5 divide-y divide-slate-100 border-y border-slate-200">
                  {draft.data.map((d, idx) => (
                    <li key={`${d.name}-${idx}`} className="py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-slate-900">{d.name}</div>
                        <div className="text-slate-500 flex flex-wrap items-center gap-x-1.5">
                          <span>{d.access}</span>
                          {d.url && (
                            <>
                              <span aria-hidden="true">·</span>
                              <a
                                href={d.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline font-mono break-all inline-flex items-center gap-1"
                              >
                                {d.url}
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </>
                          )}
                          {d.url && !d.verified && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                <AlertTriangle className="w-3 h-3" />
                                Unverified link
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                      {d.catalogId && (
                        <button
                          type="button"
                          onClick={() => onOpenCatalogDataset(d.catalogId!)}
                          className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded cursor-pointer"
                        >
                          Open in Catalog
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
              {draft.methods.length > 0 && (
                <div>
                  <div className="font-semibold uppercase tracking-wide text-slate-500">Methods</div>
                  <ol className="mt-1 list-decimal pl-5 space-y-1">
                    {draft.methods.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ol>
                </div>
              )}
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
                  Milestones ({draft.levels[0] || level})
                </div>
                <div className="overflow-x-auto border border-slate-200 rounded-md">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <th className="py-2 px-3 whitespace-nowrap">Week</th>
                        <th className="py-2 px-3 whitespace-nowrap">Milestone</th>
                        <th className="py-2 px-3">Focus</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {draftMilestones.map((m) => (
                        <tr key={m.key}>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                            Wk {m.week}
                          </td>
                          <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap align-top">
                            {m.title}
                          </td>
                          <td className="py-2 px-3 text-slate-600 align-top">{m.focus}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {draft.risks.length > 0 && (
                <div>
                  <div className="font-semibold uppercase tracking-wide text-slate-500">Risks</div>
                  <ul className="mt-1 list-disc pl-5 space-y-1">
                    {draft.risks.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}
              {draft.stretch && (
                <div>
                  <div className="font-semibold uppercase tracking-wide text-slate-500">Extension</div>
                  <p className="mt-1">{draft.stretch}</p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
