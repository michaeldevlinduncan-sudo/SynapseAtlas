import { useEffect, useMemo, useState } from 'react';
import { BookOpen, Bot, Users } from 'lucide-react';
import {
  PROJECT_STUDIO_LEVELS,
  type CheckIn,
  type Cohort,
  type StudentProject,
} from '../../types/projectStudio';
import {
  computeCurrentWeek,
  computeProjectStatus,
  countOverdueMilestones,
  formatIsoShortDate,
  getNextMilestoneSummary,
  sortProjectsByDerivedStatus,
} from '../../lib/projectStudioUtils';
import { subscribeProjectCheckIns } from '../../lib/projectStudioService';
import { ProjectStatusLabel } from './ProjectStatusBadge';

interface CohortBoardViewProps {
  cohort: Cohort;
  myRole: 'supervisor' | 'student';
  projects: StudentProject[];
  displayNames: Record<string, string>;
  currentUserUid: string;
  onOpenProject: (projectId: string) => void;
  onOpenMembers: () => void;
  onOpenLibrary: () => void;
  onImportAgentRun?: () => void;
}

const MS_SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

export function CohortBoardView({
  cohort,
  myRole,
  projects,
  displayNames,
  currentUserUid,
  onOpenProject,
  onOpenMembers,
  onOpenLibrary,
  onImportAgentRun,
}: CohortBoardViewProps) {
  const isSupervisor = myRole === 'supervisor';
  const [filterMode, setFilterMode] = useState<'active' | 'mine' | 'all'>('active');
  const [checkInsByProject, setCheckInsByProject] = useState<Record<string, CheckIn[]>>({});

  // Subscribe to live check-ins for each visible project so derived status & 7-day metrics stay accurate
  const projectIdsKey = useMemo(() => projects.map((p) => p.id).sort().join(','), [projects]);

  useEffect(() => {
    if (projects.length === 0) {
      setCheckInsByProject({});
      return;
    }

    const unsubs = projects.map((p) =>
      subscribeProjectCheckIns(cohort.id, p.id, (items) => {
        setCheckInsByProject((prev) => ({ ...prev, [p.id]: items }));
      })
    );

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [cohort.id, projectIdsKey]);

  const enrichedRows = useMemo(() => {
    const now = new Date();
    return projects.map((project) => {
      const checkIns = checkInsByProject[project.id] || [];
      const latestCheckIn = checkIns[0] || null;
      const derivedStatus = computeProjectStatus(project, latestCheckIn, now);
      const doneCount = project.milestones.filter((m) => Boolean(project.progress?.[m.key]?.done)).length;
      const totalMilestones = project.milestones.length || 10;
      const nextMilestone = getNextMilestoneSummary(project, now);
      const overdueCount = countOverdueMilestones(project, now);
      const currentWeek = computeCurrentWeek(project.startDate, now);
      return {
        project,
        checkIns,
        latestCheckIn,
        derivedStatus,
        doneCount,
        totalMilestones,
        nextMilestone,
        overdueCount,
        currentWeek,
      };
    });
  }, [projects, checkInsByProject]);

  const summary = useMemo(() => {
    const cutoff = Date.now() - MS_SEVEN_DAYS;
    let activeCount = 0;
    let attentionCount = 0;
    let recentCheckIns = 0;
    let overdueMilestones = 0;

    for (const row of enrichedRows) {
      if (row.project.status === 'active') activeCount++;
      if (row.derivedStatus === 'Blocked' || row.derivedStatus === 'Needs attention') {
        attentionCount++;
      }
      overdueMilestones += row.overdueCount;
      for (const ck of row.checkIns) {
        if (ck.createdAtMs >= cutoff) recentCheckIns++;
      }
    }

    return { activeCount, attentionCount, recentCheckIns, overdueMilestones };
  }, [enrichedRows]);

  const filteredSortedRows = useMemo(() => {
    const filtered = enrichedRows.filter((row) => {
      if (!isSupervisor) return true;
      if (filterMode === 'mine') {
        return (
          row.project.supervisorUids.includes(currentUserUid) ||
          row.project.studentUids.includes(currentUserUid)
        );
      }
      if (filterMode === 'active') {
        return row.project.status === 'active' || row.project.status === 'paused';
      }
      return true;
    });
    return sortProjectsByDerivedStatus(filtered);
  }, [enrichedRows, filterMode, isSupervisor, currentUserUid]);

  const formatStudents = (uids: string[]) => {
    if (uids.length === 0) return 'Unassigned';
    return uids.map((uid) => displayNames[uid] || `Member ${uid.slice(0, 6)}`).join(', ');
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary Line */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <div className="text-xs text-slate-500">
            Cohort board
            {cohort.institution ? ` · ${cohort.institution}` : ''} · Role: {myRole}
          </div>
          <h2 className="text-xl font-semibold text-slate-900 mt-0.5">{cohort.name}</h2>
          <p className="text-xs text-slate-600 mt-1 font-mono tabular-nums">
            {summary.activeCount} active · {summary.attentionCount} need attention · {summary.recentCheckIns}{' '}
            check-ins in last 7 days · {summary.overdueMilestones} milestones overdue
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isSupervisor && (
            <>
              {onImportAgentRun && (
                <button
                  type="button"
                  onClick={onImportAgentRun}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Bot className="w-3.5 h-3.5 text-blue-600" />
                  Import Agent Run
                </button>
              )}
              <button
                type="button"
                onClick={onOpenMembers}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Users className="w-3.5 h-3.5 text-slate-500" />
                Members &amp; Invites
              </button>
              <button
                type="button"
                onClick={onOpenLibrary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Open Library
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter Bar (Supervisors) */}
      {isSupervisor && (
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
            {(
              [
                { value: 'mine', label: 'Mine' },
                { value: 'active', label: 'Active' },
                { value: 'all', label: 'All' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setFilterMode(opt.value)}
                className={`px-3 py-1 text-xs font-medium rounded-sm cursor-pointer ${
                  filterMode === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Showing {filteredSortedRows.length} of {projects.length} projects
          </span>
        </div>
      )}

      {/* Board Table or Empty State */}
      {filteredSortedRows.length === 0 ? (
        <div className="bg-slate-50 border border-slate-200 rounded-lg p-8 text-center space-y-3">
          <p className="text-sm font-medium text-slate-900">
            {projects.length === 0 ? 'No projects in this cohort yet' : 'No projects match this filter'}
          </p>
          <p className="text-xs text-slate-600 max-w-md mx-auto">
            {isSupervisor
              ? 'Open the library, choose a project and select Start this project.'
              : 'When a supervisor starts a project with you as the student, it appears here.'}
          </p>
          {isSupervisor && (
            <button
              type="button"
              onClick={onOpenLibrary}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Open Library
            </button>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                  <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Student(s)</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Project</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Progress</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Next milestone</th>
                  <th className="py-2.5 px-3 whitespace-nowrap">Last check-in</th>
                  <th className="py-2.5 pl-3 pr-4 whitespace-nowrap text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSortedRows.map((row) => {
                  const pct = Math.round((row.doneCount / row.totalMilestones) * 100);
                  const totalWeeks = PROJECT_STUDIO_LEVELS[row.project.level].weeks;
                  return (
                    <tr
                      key={row.project.id}
                      onClick={() => onOpenProject(row.project.id)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-3 pl-4 pr-3 font-medium text-slate-900 whitespace-nowrap align-top">
                        {row.project.agentRun ? (
                          <span className="inline-flex items-center gap-1.5 text-slate-900">
                            <Bot className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>Agent · {row.project.agentRun.agentName}</span>
                          </span>
                        ) : (
                          formatStudents(row.project.studentUids)
                        )}
                      </td>
                      <td className="py-3 px-3 align-top min-w-[220px]">
                        <div className="font-semibold text-slate-900 leading-snug">
                          {row.project.title}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                          {row.project.level} ·{' '}
                          {row.project.agentRun ? (
                            <>
                              run {row.project.agentRun.runId} ·{' '}
                              <span
                                className={
                                  row.project.agentRun.refereeVerdict === 'accept'
                                    ? 'text-emerald-700 font-semibold'
                                    : row.project.agentRun.refereeVerdict === 'major revisions'
                                    ? 'text-rose-700 font-semibold'
                                    : row.project.agentRun.refereeVerdict === 'minor revisions'
                                    ? 'text-amber-700 font-semibold'
                                    : 'text-slate-500'
                                }
                              >
                                Referee: {row.project.agentRun.refereeVerdict}
                              </span>
                            </>
                          ) : row.currentWeek === 0 ? (
                            `starts ${row.project.startDate}`
                          ) : (
                            `week ${Math.min(row.currentWeek, totalWeeks)} of ${totalWeeks}`
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        <div className="flex items-center gap-2">
                          <div className="w-20 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-600 rounded-full"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-700">
                            {row.doneCount}/{row.totalMilestones}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap align-top">
                        <span
                          className={
                            row.nextMilestone.overdueCount > 0
                              ? 'font-semibold text-amber-700'
                              : 'text-slate-600'
                          }
                        >
                          {row.nextMilestone.text}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                        {row.latestCheckIn
                          ? formatIsoShortDate(row.latestCheckIn.createdAtMs)
                          : 'No check-ins'}
                      </td>
                      <td className="py-3 pl-3 pr-4 text-right whitespace-nowrap align-top">
                        <ProjectStatusLabel status={row.derivedStatus} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
