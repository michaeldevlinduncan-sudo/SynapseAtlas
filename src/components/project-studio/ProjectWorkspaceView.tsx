import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Lock,
  MessageSquare,
  Save,
  Trash2,
  UserCog,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import {
  PROJECT_STUDIO_LEVELS,
  RIGOUR_ITEMS,
  RIGOUR_STATES,
  RUBRIC_CRITERIA,
  RUBRIC_SCALE_LABELS,
  type Assessment,
  type CheckIn,
  type Cohort,
  type CohortMember,
  type Feedback,
  type MilestoneKey,
  type RigourEntry,
  type RigourKey,
  type RigourState,
  type SignOff,
  type StudentProject,
} from '../../types/projectStudio';
import {
  computeCurrentWeek,
  computeMilestoneDueDate,
  computeProjectStatus,
  formatIsoShortDate,
  formatShortDayMonth,
  startOfLocalDay,
} from '../../lib/projectStudioUtils';
import {
  createCheckIn,
  createFeedback,
  deleteCheckIn,
  deleteFeedback,
  deleteStudentProject,
  savePrivateAssessment,
  signOffMilestone,
  subscribePrivateAssessment,
  subscribeProjectCheckIns,
  subscribeProjectFeedback,
  subscribeProjectSignOffs,
  subscribeSingleProject,
  undoSignOffMilestone,
  updateProjectPeople,
  updateProjectProgressAndRigour,
  updateProjectStatus,
} from '../../lib/projectStudioService';
import { ProjectStatusLabel } from './ProjectStatusBadge';
import { AgentRunDossierPanel } from './AgentRunDossierPanel';

interface ProjectWorkspaceViewProps {
  cohort: Cohort;
  projectId: string;
  myRole: 'supervisor' | 'student';
  members: CohortMember[];
  displayNames: Record<string, string>;
  currentUserUid: string;
  onBackToBoard: () => void;
  onOpenCatalogDataset: (catalogId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProjectWorkspaceView({
  cohort,
  projectId,
  myRole,
  members,
  displayNames,
  currentUserUid,
  onBackToBoard,
  onOpenCatalogDataset,
  onNotify,
}: ProjectWorkspaceViewProps) {
  const { logAuditEvent: logAudit } = useFirebase();
  const isSupervisor = myRole === 'supervisor';

  const [project, setProject] = useState<StudentProject | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [checkIns, setCheckIns] = useState<CheckIn[]>([]);
  const [feedbackList, setFeedbackList] = useState<Feedback[]>([]);
  const [signOffs, setSignOffs] = useState<Partial<Record<MilestoneKey, SignOff>>>({});
  const [assessment, setAssessment] = useState<Assessment | null>(null);

  // Local rigour drafts so live onSnapshot updates never steal focus while typing
  const [rigourDraft, setRigourDraft] = useState<Record<RigourKey, RigourEntry> | null>(null);
  const [focusedRigourKey, setFocusedRigourKey] = useState<RigourKey | null>(null);
  const [savingRigour, setSavingRigour] = useState(false);

  // Header supervisor controls
  const [editingPeople, setEditingPeople] = useState(false);
  const [editStudentUids, setEditStudentUids] = useState<string[]>([]);
  const [editSupervisorUids, setEditSupervisorUids] = useState<string[]>([]);
  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  // Weekly check-in form
  const [ckDid, setCkDid] = useState('');
  const [ckNext, setCkNext] = useState('');
  const [ckBlockers, setCkBlockers] = useState('');
  const [ckHours, setCkHours] = useState<number>(6);
  const [ckBlocked, setCkBlocked] = useState(false);
  const [submittingCk, setSubmittingCk] = useState(false);

  // Supervisor feedback form
  const [fbText, setFbText] = useState('');
  const [fbMilestone, setFbMilestone] = useState<string>('');
  const [submittingFb, setSubmittingFb] = useState(false);

  // Supervisor private assessment form
  const [rubricScores, setRubricScores] = useState<Record<string, 1 | 2 | 3 | 4 | 5>>({});
  const [rubricNotes, setRubricNotes] = useState('');
  const [assessmentDirty, setAssessmentDirty] = useState(false);
  const [savingAssessment, setSavingAssessment] = useState(false);

  // Collapsible frozen brief
  const [briefExpanded, setBriefExpanded] = useState(false);

  useEffect(() => {
    setLoaded(false);
    const unsubProj = subscribeSingleProject(cohort.id, projectId, (p) => {
      setProject(p);
      setLoaded(true);
    });
    const unsubCk = subscribeProjectCheckIns(cohort.id, projectId, setCheckIns);
    const unsubFb = subscribeProjectFeedback(cohort.id, projectId, setFeedbackList);
    const unsubSo = subscribeProjectSignOffs(cohort.id, projectId, setSignOffs);

    // Strictly supervisor-only private assessment subscription
    let unsubAssess: (() => void) | null = null;
    if (isSupervisor) {
      unsubAssess = subscribePrivateAssessment(cohort.id, projectId, setAssessment);
    } else {
      setAssessment(null);
    }

    return () => {
      unsubProj();
      unsubCk();
      unsubFb();
      unsubSo();
      if (unsubAssess) unsubAssess();
    };
  }, [cohort.id, projectId, isSupervisor]);

  // Sync rigourDraft from project without clobbering the currently focused evidence field
  useEffect(() => {
    if (!project) return;
    setRigourDraft((prev) => {
      if (!prev) return { ...project.rigour };
      const merged = { ...project.rigour };
      if (focusedRigourKey && prev[focusedRigourKey]) {
        merged[focusedRigourKey] = prev[focusedRigourKey];
      }
      return merged;
    });
  }, [project, focusedRigourKey]);

  // Sync assessment draft from Firestore when not locally dirty
  useEffect(() => {
    if (!isSupervisor || assessmentDirty) return;
    if (assessment) {
      setRubricScores({ ...assessment.scores });
      setRubricNotes(assessment.notes);
    } else {
      setRubricScores({});
      setRubricNotes('');
    }
  }, [assessment, isSupervisor, assessmentDirty]);

  const currentWeek = useMemo(() => {
    if (!project) return 0;
    return computeCurrentWeek(project.startDate);
  }, [project]);

  const derivedStatus = useMemo(() => {
    if (!project) return 'Not started' as const;
    return computeProjectStatus(project, checkIns[0] || null);
  }, [project, checkIns]);

  const isAssignedStudent = Boolean(project?.studentUids.includes(currentUserUid));
  const canEditStudentWork = isAssignedStudent || isSupervisor;

  if (!loaded) {
    return (
      <div className="py-12 text-center text-xs text-slate-500">Loading project workspace...</div>
    );
  }

  if (!project) {
    return (
      <div className="bg-slate-50 border border-slate-200 rounded-lg p-8 text-center space-y-3">
        <p className="text-sm font-medium text-slate-900">Project not found or access restricted.</p>
        <button
          type="button"
          onClick={onBackToBoard}
          className="px-3.5 py-2 text-xs font-medium text-blue-600 hover:underline cursor-pointer"
        >
          Return to cohort board
        </button>
      </div>
    );
  }

  const totalWeeks = PROJECT_STUDIO_LEVELS[project.level].weeks;
  const todayStart = startOfLocalDay(new Date());

  const handleToggleMilestoneDone = async (key: MilestoneKey) => {
    if (!canEditStudentWork) return;
    // Signed-off milestone cannot be unticked
    if (signOffs[key]) {
      onNotify('A signed-off milestone cannot be unticked until a supervisor undoes sign-off.', 'info');
      return;
    }
    const prevDone = Boolean(project.progress?.[key]?.done);
    const nextProgress = {
      ...project.progress,
      [key]: {
        done: !prevDone,
        doneAtMs: !prevDone ? Date.now() : null,
      },
    };
    try {
      await updateProjectProgressAndRigour(
        cohort.id,
        project.id,
        nextProgress,
        rigourDraft || project.rigour
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update milestone.', 'error');
    }
  };

  const handleRigourStateChange = async (key: RigourKey, state: RigourState) => {
    if (!canEditStudentWork || !rigourDraft) return;
    const nextRigour: Record<RigourKey, RigourEntry> = {
      ...rigourDraft,
      [key]: { ...rigourDraft[key], state },
    };
    setRigourDraft(nextRigour);
    try {
      await updateProjectProgressAndRigour(cohort.id, project.id, project.progress, nextRigour);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update rigour item.', 'error');
    }
  };

  const handlePersistRigour = async (draftToSave?: Record<RigourKey, RigourEntry>) => {
    if (!canEditStudentWork) return;
    const payload = draftToSave || rigourDraft;
    if (!payload) return;
    setSavingRigour(true);
    try {
      await updateProjectProgressAndRigour(cohort.id, project.id, project.progress, payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save rigour checklist.', 'error');
    } finally {
      setSavingRigour(false);
    }
  };

  const handleSignOff = async (key: MilestoneKey) => {
    if (!isSupervisor) return;
    try {
      await signOffMilestone(cohort.id, project.id, key, currentUserUid, logAudit);
      onNotify(`Signed off milestone "${key}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to sign off milestone.', 'error');
    }
  };

  const handleUndoSignOff = async (key: MilestoneKey) => {
    if (!isSupervisor) return;
    try {
      await undoSignOffMilestone(cohort.id, project.id, key, logAudit);
      onNotify(`Removed sign-off on milestone "${key}".`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to undo sign-off.', 'error');
    }
  };

  const handleStatusChange = async (nextStatus: 'active' | 'paused' | 'completed') => {
    if (!isSupervisor) return;
    setBusyAction(true);
    try {
      await updateProjectStatus(cohort.id, project.id, nextStatus, logAudit);
      onNotify(`Project status set to ${nextStatus}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update status.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const openEditPeople = () => {
    setEditStudentUids([...project.studentUids]);
    setEditSupervisorUids([...project.supervisorUids]);
    setEditingPeople(true);
  };

  const handleSavePeople = async () => {
    if (!isSupervisor) return;
    setBusyAction(true);
    try {
      await updateProjectPeople(cohort.id, project.id, editStudentUids, editSupervisorUids);
      setEditingPeople(false);
      onNotify('Updated assigned students and supervisors.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update assigned people.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteProject = async () => {
    if (!isSupervisor) return;
    setBusyAction(true);
    try {
      await deleteStudentProject(cohort.id, project.id, project.title, logAudit);
      onNotify(`Deleted project "${project.title}".`, 'info');
      onBackToBoard();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete project.', 'error');
      setBusyAction(false);
    }
  };

  const handleSubmitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ckDid.trim()) return;
    setSubmittingCk(true);
    try {
      await createCheckIn(cohort.id, project.id, currentUserUid, {
        week: Math.max(1, currentWeek),
        did: ckDid,
        next: ckNext,
        blockers: ckBlockers,
        blocked: ckBlocked,
        hours: ckHours,
      });
      setCkDid('');
      setCkNext('');
      setCkBlockers('');
      setCkBlocked(false);
      onNotify('Weekly check-in saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to submit check-in.', 'error');
    } finally {
      setSubmittingCk(false);
    }
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupervisor || !fbText.trim()) return;
    setSubmittingFb(true);
    try {
      await createFeedback(
        cohort.id,
        project.id,
        currentUserUid,
        fbText,
        fbMilestone ? (fbMilestone as MilestoneKey) : undefined
      );
      setFbText('');
      setFbMilestone('');
      onNotify('Supervisor feedback posted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post feedback.', 'error');
    } finally {
      setSubmittingFb(false);
    }
  };

  const handleSaveAssessment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupervisor) return;
    setSavingAssessment(true);
    try {
      await savePrivateAssessment(
        cohort.id,
        project.id,
        currentUserUid,
        rubricScores,
        rubricNotes,
        logAudit
      );
      setAssessmentDirty(false);
      onNotify('Private formative assessment saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save assessment.', 'error');
    } finally {
      setSavingAssessment(false);
    }
  };

  const cohortStudents = members.filter((m) => m.role === 'student');
  const cohortSupervisors = members.filter((m) => m.role === 'supervisor');

  const formatNames = (uids: string[]) =>
    uids.map((uid) => displayNames[uid] || `Member ${uid.slice(0, 6)}`).join(', ');

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <button
              type="button"
              onClick={onBackToBoard}
              className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:underline cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to {cohort.name} board
            </button>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-semibold text-slate-900">{project.title}</h2>
              <ProjectStatusLabel status={derivedStatus} />
            </div>
            <div className="text-xs text-slate-600">
              {project.level} · {project.brief.domains.join(', ')} · Start {project.startDate} ·{' '}
              {currentWeek === 0
                ? 'Not yet started'
                : `Week ${Math.min(currentWeek, totalWeeks)} of ${totalWeeks}`}
            </div>
            <div className="text-xs text-slate-500">
              {project.agentRun ? (
                <>
                  Research Agent:{' '}
                  <span className="text-slate-800 font-medium">
                    {project.agentRun.agentName} ({project.agentRun.agentModel})
                  </span>{' '}
                  ·{' '}
                </>
              ) : (
                <>
                  Student(s): <span className="text-slate-800 font-medium">{formatNames(project.studentUids)}</span> ·{' '}
                </>
              )}
              Supervisor(s): <span className="text-slate-800 font-medium">{formatNames(project.supervisorUids)}</span>
            </div>
          </div>

          {isSupervisor && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {project.status !== 'completed' ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleStatusChange('completed')}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Mark completed
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleStatusChange('active')}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Set active
                </button>
              )}

              {project.status === 'active' && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleStatusChange('paused')}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Pause
                </button>
              )}
              {project.status === 'paused' && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => void handleStatusChange('active')}
                  className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Resume
                </button>
              )}

              <button
                type="button"
                onClick={openEditPeople}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer"
              >
                <UserCog className="w-3.5 h-3.5 text-slate-500" />
                Edit people
              </button>

              {!confirmDeleteStep ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteStep(true)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 hover:bg-rose-50 rounded-md cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 bg-rose-50 border border-rose-200 rounded-md px-2.5 py-1 text-xs">
                  <span className="text-rose-800 font-medium">Confirm delete?</span>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => void handleDeleteProject()}
                    className="font-semibold text-rose-700 hover:underline cursor-pointer"
                  >
                    Yes, delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteStep(false)}
                    className="text-slate-600 hover:underline cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Inline Edit People Panel (Supervisors only) */}
        {isSupervisor && editingPeople && (
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div>
              <div className="font-semibold text-slate-800 mb-1.5">Assigned students</div>
              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-36 overflow-y-auto">
                {cohortStudents.map((s) => (
                  <label key={s.uid} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={editStudentUids.includes(s.uid)}
                      onChange={() =>
                        setEditStudentUids((prev) =>
                          prev.includes(s.uid) ? prev.filter((id) => id !== s.uid) : [...prev, s.uid]
                        )
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>{displayNames[s.uid] || `Student ${s.uid.slice(0, 6)}`}</span>
                  </label>
                ))}
              </div>
            </div>
            <div>
              <div className="font-semibold text-slate-800 mb-1.5">Assigned supervisors</div>
              <div className="border border-slate-200 rounded-md divide-y divide-slate-100 max-h-36 overflow-y-auto">
                {cohortSupervisors.map((sup) => (
                  <label key={sup.uid} className="flex items-center gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={editSupervisorUids.includes(sup.uid)}
                      onChange={() =>
                        setEditSupervisorUids((prev) =>
                          prev.includes(sup.uid) ? prev.filter((id) => id !== sup.uid) : [...prev, sup.uid]
                        )
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>{displayNames[sup.uid] || `Supervisor ${sup.uid.slice(0, 6)}`}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="md:col-span-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPeople(false)}
                className="px-3 py-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction || editStudentUids.length === 0 || editSupervisorUids.length === 0}
                onClick={() => void handleSavePeople()}
                className="px-3.5 py-1.5 font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer"
              >
                Save assignments
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Research Agent Run Dossier & Cross-Model Referee */}
      {project.agentRun && (
        <AgentRunDossierPanel
          cohortId={cohort.id}
          project={project}
          isSupervisor={isSupervisor}
          onNotify={onNotify}
        />
      )}

      {/* Milestones Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Milestones</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Students mark milestones done; supervisors sign off. A signed-off milestone cannot be unticked.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-600">
            {project.milestones.filter((m) => Boolean(project.progress?.[m.key]?.done)).length}/{project.milestones.length} done ·{' '}
            {Object.keys(signOffs).length} signed off
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <th className="py-2.5 pl-5 pr-3 whitespace-nowrap">Done</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Week</th>
                <th className="py-2.5 px-3 whitespace-nowrap">Milestone</th>
                <th className="py-2.5 px-3">Focus</th>
                <th className="py-2.5 px-3 whitespace-nowrap">State</th>
                {isSupervisor && <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">Sign-off</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {project.milestones.map((m) => {
                const done = Boolean(project.progress?.[m.key]?.done);
                const signOff = signOffs[m.key];
                const due = computeMilestoneDueDate(project.startDate, m.week);
                const overdue = !done && due.getTime() < todayStart.getTime();
                return (
                  <tr key={m.key}>
                    <td className="py-3 pl-5 pr-3 align-top">
                      <input
                        type="checkbox"
                        checked={done}
                        disabled={!canEditStudentWork || Boolean(signOff)}
                        onChange={() => void handleToggleMilestoneDone(m.key)}
                        aria-label={`Mark ${m.title} done`}
                        className="rounded border-slate-300 text-blue-600 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                      />
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                      Wk {m.week}
                    </td>
                    <td className="py-3 px-3 font-medium text-slate-900 whitespace-nowrap align-top">
                      {m.title}
                    </td>
                    <td className="py-3 px-3 text-slate-600 align-top min-w-[220px]">{m.focus}</td>
                    <td className="py-3 px-3 whitespace-nowrap align-top">
                      {signOff ? (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                          <Check className="w-3.5 h-3.5" />
                          Signed off by {displayNames[signOff.byUid] || 'Supervisor'} on{' '}
                          {formatIsoShortDate(signOff.atMs)}
                        </span>
                      ) : done ? (
                        <span className="text-blue-700 font-medium">Awaiting sign-off</span>
                      ) : overdue ? (
                        <span className="text-amber-700 font-semibold">
                          Overdue (due {formatShortDayMonth(due)})
                        </span>
                      ) : (
                        <span className="text-slate-500">Due {formatShortDayMonth(due)}</span>
                      )}
                    </td>
                    {isSupervisor && (
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap align-top">
                        {signOff ? (
                          <button
                            type="button"
                            onClick={() => void handleUndoSignOff(m.key)}
                            className="text-xs text-slate-600 hover:text-rose-700 hover:underline cursor-pointer"
                          >
                            Undo sign-off
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSignOff(m.key)}
                            className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                          >
                            Sign off
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Rigour Checklist */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Rigour checklist (8 items)</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Track controls, confounders, effect sizes, and null results with links or short evidence notes.
            </p>
          </div>
          {canEditStudentWork && (
            <button
              type="button"
              disabled={savingRigour}
              onClick={() => void handlePersistRigour()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer self-start"
            >
              <Save className="w-3.5 h-3.5 text-slate-500" />
              {savingRigour ? 'Saving...' : 'Save evidence'}
            </button>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {RIGOUR_ITEMS.map((item) => {
            const entry = rigourDraft?.[item.key] || project.rigour[item.key] || { state: 'todo', evidence: '' };
            return (
              <div
                key={item.key}
                className="py-3 grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_130px_minmax(0,1fr)] gap-3 items-start text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900">{item.title}</div>
                  <div className="text-slate-500 mt-0.5">{item.detail}</div>
                </div>
                <select
                  aria-label={`${item.title} state`}
                  value={entry.state}
                  disabled={!canEditStudentWork}
                  onChange={(e) => void handleRigourStateChange(item.key, e.target.value as RigourState)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 disabled:bg-slate-50"
                >
                  {RIGOUR_STATES.map((st) => (
                    <option key={st.value} value={st.value}>
                      {st.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label={`${item.title} evidence`}
                  value={entry.evidence}
                  disabled={!canEditStudentWork}
                  onFocus={() => setFocusedRigourKey(item.key)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setRigourDraft((prev) => {
                      const base = prev || { ...project.rigour };
                      return {
                        ...base,
                        [item.key]: { ...base[item.key], evidence: val },
                      };
                    });
                  }}
                  onBlur={() => {
                    setFocusedRigourKey((curr) => (curr === item.key ? null : curr));
                    void handlePersistRigour();
                  }}
                  placeholder="Commit link, figure ref, or short note..."
                  maxLength={500}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 disabled:bg-slate-50"
                />
              </div>
            );
          })}
        </div>
      </section>

      {/* Weekly Check-ins & Supervisor Feedback */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* Weekly Check-ins */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900">Weekly check-ins ({checkIns.length})</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Don&apos;t include health or other sensitive personal information.
            </p>
          </div>

          {canEditStudentWork && (
            <form onSubmit={(e) => void handleSubmitCheckIn(e)} className="space-y-3 text-xs pb-4 border-b border-slate-100">
              <div>
                <label htmlFor="ck-did" className="block font-medium text-slate-700 mb-1">
                  What I did *
                </label>
                <textarea
                  id="ck-did"
                  rows={2}
                  required
                  value={ckDid}
                  onChange={(e) => setCkDid(e.target.value)}
                  maxLength={2000}
                  placeholder="Concrete progress completed this week..."
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="ck-next" className="block font-medium text-slate-700 mb-1">
                    What&apos;s next
                  </label>
                  <input
                    id="ck-next"
                    type="text"
                    value={ckNext}
                    onChange={(e) => setCkNext(e.target.value)}
                    maxLength={2000}
                    placeholder="Next week's milestone target"
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="ck-hours" className="block font-medium text-slate-700 mb-1">
                    Hours this week
                  </label>
                  <input
                    id="ck-hours"
                    type="number"
                    min={0}
                    max={168}
                    step={0.5}
                    value={ckHours}
                    onChange={(e) => setCkHours(Number(e.target.value))}
                    className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="ck-blockers" className="block font-medium text-slate-700 mb-1">
                  Blockers
                </label>
                <input
                  id="ck-blockers"
                  type="text"
                  value={ckBlockers}
                  onChange={(e) => setCkBlockers(e.target.value)}
                  maxLength={2000}
                  placeholder="Optional: data access, method questions, or pipeline errors"
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <label className="inline-flex items-center gap-2 text-xs text-rose-800 font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={ckBlocked}
                    onChange={(e) => setCkBlocked(e.target.checked)}
                    className="rounded border-rose-300 text-rose-600"
                  />
                  I&apos;m stuck and need help
                </label>
                <button
                  type="submit"
                  disabled={submittingCk || !ckDid.trim()}
                  className="px-3.5 py-1.5 font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer"
                >
                  {submittingCk ? 'Posting...' : 'Post check-in'}
                </button>
              </div>
            </form>
          )}

          {checkIns.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">No weekly check-ins recorded yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {checkIns.map((ck) => (
                <div key={ck.id} className="py-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 text-slate-500">
                      <span className="font-semibold text-slate-900">
                        {displayNames[ck.authorUid] || `Member ${ck.authorUid.slice(0, 6)}`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Wk {ck.week}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{ck.hours} h</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatIsoShortDate(ck.createdAtMs)}</span>
                    </div>
                    {(ck.authorUid === currentUserUid || isSupervisor) && (
                      <button
                        type="button"
                        onClick={() => void deleteCheckIn(cohort.id, project.id, ck.id)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Delete check-in"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {ck.blocked && (
                    <div className="inline-flex items-center gap-1.5 text-rose-700 font-semibold">
                      <AlertOctagon className="w-3.5 h-3.5" />
                      <span>Asked for help</span>
                    </div>
                  )}
                  <p className="text-slate-800 leading-relaxed">
                    <span className="font-medium text-slate-600">Did:</span> {ck.did}
                  </p>
                  {ck.next && (
                    <p className="text-slate-700 leading-relaxed">
                      <span className="font-medium text-slate-600">Next:</span> {ck.next}
                    </p>
                  )}
                  {ck.blockers && (
                    <p className="text-slate-700 leading-relaxed">
                      <span className="font-medium text-slate-600">Blockers:</span> {ck.blockers}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Supervisor Feedback */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
              <MessageSquare className="w-4 h-4 text-slate-500" />
              Supervisor feedback ({feedbackList.length})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Visible to assigned students and cohort supervisors. Don&apos;t include health or other sensitive personal information.
            </p>
          </div>

          {isSupervisor && (
            <form onSubmit={(e) => void handleSubmitFeedback(e)} className="space-y-3 text-xs pb-4 border-b border-slate-100">
              <div>
                <label htmlFor="fb-ms" className="block font-medium text-slate-700 mb-1">
                  Linked milestone (optional)
                </label>
                <select
                  id="fb-ms"
                  value={fbMilestone}
                  onChange={(e) => setFbMilestone(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                >
                  <option value="">General project feedback</option>
                  {project.milestones.map((m) => (
                    <option key={m.key} value={m.key}>
                      Wk {m.week}: {m.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fb-text" className="block font-medium text-slate-700 mb-1">
                  Feedback note
                </label>
                <textarea
                  id="fb-text"
                  rows={3}
                  required
                  value={fbText}
                  onChange={(e) => setFbText(e.target.value)}
                  maxLength={4000}
                  placeholder="Methodological guidance, control suggestions, or milestone comments..."
                  className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submittingFb || !fbText.trim()}
                  className="px-3.5 py-1.5 font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md cursor-pointer"
                >
                  {submittingFb ? 'Posting...' : 'Post feedback'}
                </button>
              </div>
            </form>
          )}

          {feedbackList.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">No supervisor feedback posted yet.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {feedbackList.map((fb) => {
                const ms = fb.milestoneKey
                  ? project.milestones.find((m) => m.key === fb.milestoneKey)
                  : undefined;
                return (
                  <div key={fb.id} className="py-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-slate-500">
                        <span className="font-semibold text-slate-900">
                          {displayNames[fb.authorUid] || `Supervisor ${fb.authorUid.slice(0, 6)}`}
                        </span>
                        {ms && (
                          <>
                            {' '}· <span className="text-blue-700 font-medium">Wk {ms.week}: {ms.title}</span>
                          </>
                        )}{' '}
                        · <span className="font-mono tabular-nums">{formatIsoShortDate(fb.createdAtMs)}</span>
                      </div>
                      {isSupervisor && (
                        <button
                          type="button"
                          onClick={() => void deleteFeedback(cohort.id, project.id, fb.id)}
                          className="text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Delete feedback"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="text-slate-800 leading-relaxed whitespace-pre-wrap">{fb.text}</p>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Private Formative Assessment — Rendered ONLY for supervisors */}
      {isSupervisor && (
        <section className="bg-slate-50 border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-slate-600" />
                Assessment (Supervisors only)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Visible to supervisors only. Formative: use your institution&apos;s marking scheme for grades.
              </p>
            </div>
            {assessment && (
              <span className="text-[11px] font-mono text-slate-500">
                Last saved {formatIsoShortDate(assessment.updatedAtMs)} by{' '}
                {displayNames[assessment.byUid] || 'Supervisor'}
              </span>
            )}
          </div>

          <form onSubmit={(e) => void handleSaveAssessment(e)} className="space-y-4 text-xs">
            <div className="divide-y divide-slate-200/80 bg-white border border-slate-200 rounded-md">
              {RUBRIC_CRITERIA.map((crit) => {
                const selected = rubricScores[crit.key];
                return (
                  <div
                    key={crit.key}
                    className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">{crit.title}</div>
                      <div className="text-slate-500 mt-0.5">{crit.detail}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {([1, 2, 3, 4, 5] as const).map((score) => (
                        <button
                          key={score}
                          type="button"
                          onClick={() => {
                            setRubricScores((prev) => ({ ...prev, [crit.key]: score }));
                            setAssessmentDirty(true);
                          }}
                          className={`px-2.5 py-1 text-xs rounded border cursor-pointer ${
                            selected === score
                              ? 'bg-slate-900 text-white border-slate-900 font-semibold'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {score} · {RUBRIC_SCALE_LABELS[score]}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>

            <div>
              <label htmlFor="assess-notes" className="block font-medium text-slate-700 mb-1">
                Private formative notes
              </label>
              <textarea
                id="assess-notes"
                rows={3}
                value={rubricNotes}
                onChange={(e) => {
                  setRubricNotes(e.target.value);
                  setAssessmentDirty(true);
                }}
                maxLength={4000}
                placeholder="Supervisor-only formative observations and viva preparation notes..."
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingAssessment}
                className="inline-flex items-center gap-1.5 px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingAssessment ? 'Saving assessment...' : 'Save assessment'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Collapsible Frozen Brief */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setBriefExpanded((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-50 cursor-pointer"
        >
          <div>
            <div className="text-sm font-semibold text-slate-900">Frozen project brief (read-only)</div>
            <div className="text-xs text-slate-500 mt-0.5">
              Snapshot captured when the project started; immune to later template edits.
            </div>
          </div>
          {briefExpanded ? (
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
          )}
        </button>

        {briefExpanded && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-200 space-y-4 text-xs text-slate-700 leading-relaxed">
            <div>
              <div className="font-semibold uppercase tracking-wide text-slate-500">Question</div>
              <p className="mt-1 text-slate-900 font-medium">{project.brief.question}</p>
            </div>
            {project.brief.why && (
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Why it matters</div>
                <p className="mt-1">{project.brief.why}</p>
              </div>
            )}
            {project.brief.borrowed && (
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">
                  Idea borrowed from another field
                </div>
                <p className="mt-1">{project.brief.borrowed}</p>
              </div>
            )}
            <div>
              <div className="font-semibold uppercase tracking-wide text-slate-500">
                Hypothesis &amp; falsification
              </div>
              <p className="mt-1">
                <span className="font-semibold text-slate-900">Prediction:</span> {project.brief.hypothesis}
              </p>
              <p className="mt-1">
                <span className="font-semibold text-slate-900">Falsification:</span> {project.brief.falsify || '—'}
              </p>
            </div>
            <div>
              <div className="font-semibold uppercase tracking-wide text-slate-500">Data</div>
              <ul className="mt-1 divide-y divide-slate-100 border-y border-slate-200">
                {project.brief.data.map((d, idx) => (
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
            {project.brief.methods.length > 0 && (
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Methods</div>
                <ol className="mt-1 list-decimal pl-5 space-y-1">
                  {project.brief.methods.map((m, i) => (
                    <li key={i}>{m}</li>
                  ))}
                </ol>
              </div>
            )}
            {project.brief.risks.length > 0 && (
              <div>
                <div className="font-semibold uppercase tracking-wide text-slate-500">Risks</div>
                <ul className="mt-1 list-disc pl-5 space-y-1">
                  {project.brief.risks.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
