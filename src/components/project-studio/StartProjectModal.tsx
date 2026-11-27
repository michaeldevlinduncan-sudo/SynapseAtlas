import { useEffect, useState } from 'react';
import { AlertTriangle, Play, X } from 'lucide-react';
import type { Brief, CohortMember, Level } from '../../types/projectStudio';
import type { UserCohortSummary } from '../../lib/projectStudioService';
import { todayIsoDate } from '../../lib/projectStudioUtils';

interface StartProjectModalProps {
  open: boolean;
  brief: Brief | null;
  supervisorCohorts: UserCohortSummary[];
  initialCohortId: string;
  membersByCohort: Record<string, CohortMember[]>;
  displayNames: Record<string, string>;
  currentUserUid: string;
  onSelectCohort: (cohortId: string) => void;
  onClose: () => void;
  onSubmit: (input: {
    cohortId: string;
    title: string;
    level: Level;
    startDate: string;
    studentUids: string[];
    supervisorUids: string[];
  }) => Promise<void>;
}

export function StartProjectModal({
  open,
  brief,
  supervisorCohorts,
  initialCohortId,
  membersByCohort,
  displayNames,
  currentUserUid,
  onSelectCohort,
  onClose,
  onSubmit,
}: StartProjectModalProps) {
  const [cohortId, setCohortId] = useState(initialCohortId || supervisorCohorts[0]?.cohort.id || '');
  const [title, setTitle] = useState(brief?.title || '');
  const [level, setLevel] = useState<Level>(brief?.levels[0] || 'UG');
  const [startDate, setStartDate] = useState(todayIsoDate());
  const [studentUids, setStudentUids] = useState<string[]>([]);
  const [supervisorUids, setSupervisorUids] = useState<string[]>([currentUserUid]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !brief) return;
    setTitle(brief.title);
    setLevel(brief.levels[0] || 'UG');
    setStartDate(todayIsoDate());
    setStudentUids([]);
    setSupervisorUids([currentUserUid]);
    setError(null);
    const targetCohort = initialCohortId || supervisorCohorts[0]?.cohort.id || '';
    setCohortId(targetCohort);
    if (targetCohort) onSelectCohort(targetCohort);
  }, [open, brief, initialCohortId, supervisorCohorts, currentUserUid, onSelectCohort]);

  if (!open || !brief) return null;

  const members = membersByCohort[cohortId] || [];
  const students = members.filter((m) => m.role === 'student');
  const supervisors = members.filter((m) => m.role === 'supervisor');
  const isUnreviewedDraft = brief.origin === 'llm-draft' && !brief.reviewedBy;

  const toggleStudent = (uid: string) => {
    setStudentUids((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  const toggleSupervisor = (uid: string) => {
    setSupervisorUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (isUnreviewedDraft) {
      setError('Mark this LLM draft as reviewed before starting a student project.');
      return;
    }
    if (!cohortId) {
      setError('Create or select a cohort first.');
      return;
    }
    if (title.trim().length < 3) {
      setError('Project title must be at least 3 characters.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      setError('Enter a valid start date.');
      return;
    }
    if (studentUids.length === 0) {
      setError('Select at least one student from this cohort.');
      return;
    }
    if (supervisorUids.length === 0) {
      setError('Select at least one supervisor.');
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit({
        cohortId,
        title: title.trim(),
        level,
        startDate,
        studentUids,
        supervisorUids,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="start-project-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 id="start-project-title" className="text-base font-semibold text-slate-900">
              Start student project
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Freezes a copy of the brief, builds milestones, and assigns students from the cohort.
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="p-5 overflow-y-auto space-y-4 text-xs">
          {isUnreviewedDraft && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>An LLM draft cannot be started until a supervisor marks it reviewed.</span>
            </div>
          )}

          {error && (
            <div className="bg-rose-50 border border-rose-200 rounded-md p-3 text-rose-800">{error}</div>
          )}

          <div>
            <label htmlFor="sp-cohort" className="block font-medium text-slate-700 mb-1">
              Cohort
            </label>
            <select
              id="sp-cohort"
              value={cohortId}
              onChange={(e) => {
                setCohortId(e.target.value);
                setStudentUids([]);
                onSelectCohort(e.target.value);
              }}
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            >
              {supervisorCohorts.length === 0 ? (
                <option value="">No supervisor cohorts yet</option>
              ) : (
                supervisorCohorts.map((c) => (
                  <option key={c.cohort.id} value={c.cohort.id}>
                    {c.cohort.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label htmlFor="sp-title" className="block font-medium text-slate-700 mb-1">
              Project title
            </label>
            <input
              id="sp-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={180}
              required
              className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="sp-level" className="block font-medium text-slate-700 mb-1">
                Level
              </label>
              <select
                id="sp-level"
                value={level}
                onChange={(e) => setLevel(e.target.value as Level)}
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              >
                <option value="UG">UG (10 weeks)</option>
                <option value="MSc">MSc (44 weeks)</option>
              </select>
            </div>
            <div>
              <label htmlFor="sp-start" className="block font-medium text-slate-700 mb-1">
                Start date
              </label>
              <input
                id="sp-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
                className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          <div>
            <div className="font-medium text-slate-700 mb-1.5">Students (existing cohort members only)</div>
            {students.length === 0 ? (
              <p className="text-slate-500 bg-slate-50 border border-slate-200 rounded-md p-3">
                No students in this cohort yet. Open the cohort&apos;s Members page and share a student invite code first.
              </p>
            ) : (
              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-36 overflow-y-auto">
                {students.map((s) => (
                  <label key={s.uid} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={studentUids.includes(s.uid)}
                      onChange={() => toggleStudent(s.uid)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span className="text-slate-900 font-medium">{displayNames[s.uid] || `Student ${s.uid.slice(0, 6)}`}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="font-medium text-slate-700 mb-1.5">Supervisors</div>
            <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-32 overflow-y-auto">
              {supervisors.map((sup) => (
                <label key={sup.uid} className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={supervisorUids.includes(sup.uid)}
                    onChange={() => toggleSupervisor(sup.uid)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span className="text-slate-900 font-medium">
                    {displayNames[sup.uid] || `Supervisor ${sup.uid.slice(0, 6)}`}
                    {sup.uid === currentUserUid ? ' (you)' : ''}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || isUnreviewedDraft || students.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              {submitting ? 'Creating project...' : 'Start project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
