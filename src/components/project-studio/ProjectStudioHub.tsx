import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Bot,
  Compass,
  FolderKanban,
  KeyRound,
  LogIn,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react';
import { useFirebase } from '../../context/FirebaseContext';
import type {
  Brief,
  CohortInvite,
  CohortMember,
  Level,
  ProjectStudioContentSeed,
  StudentProject,
} from '../../types/projectStudio';
import {
  createCohort,
  createCohortInvite,
  createStudentProject,
  joinCohortWithInvite,
  loadUserCohorts,
  markCohortTemplateReviewed,
  removeCohortMember,
  resolvePublicDisplayNames,
  revokeCohortInvite,
  saveCohortTemplate,
  seedCuratedTemplatesFromContentJson,
  subscribeCohortInvites,
  subscribeCohortMembers,
  subscribeCohortProjects,
  subscribeCohortTemplates,
  subscribeCuratedTemplates,
  type UserCohortSummary,
} from '../../lib/projectStudioService';
import {
  CURATED_PROJECT_STUDIO_VERIFIED_URLS,
  CURATED_PROJECT_TEMPLATES,
} from '../../data/projectStudioContent';
import { ProjectLibraryView } from './ProjectLibraryView';
import { CohortBoardView } from './CohortBoardView';
import { CohortMembersView } from './CohortMembersView';
import { ProjectWorkspaceView } from './ProjectWorkspaceView';
import { DraftBriefView } from './DraftBriefView';
import { ProjectMethodView } from './ProjectMethodView';
import { StartProjectModal } from './StartProjectModal';
import { ImportAgentRunModal } from './ImportAgentRunModal';

export type ProjectStudioRoute =
  | { view: 'landing' }
  | { view: 'library' }
  | { view: 'draft' }
  | { view: 'method' }
  | { view: 'join'; cohortId: string; code: string }
  | { view: 'board'; cohortId: string }
  | { view: 'members'; cohortId: string }
  | { view: 'workspace'; cohortId: string; projectId: string };

export function parseProjectStudioLocation(): ProjectStudioRoute {
  const path = window.location.pathname;
  const search = new URLSearchParams(window.location.search);

  if (path.startsWith('/collaborate/projects/join')) {
    return {
      view: 'join',
      cohortId: search.get('c') || '',
      code: search.get('code') || '',
    };
  }
  if (path.startsWith('/collaborate/projects/library')) {
    return { view: 'library' };
  }
  if (path.startsWith('/collaborate/projects/draft')) {
    return { view: 'draft' };
  }
  if (path.startsWith('/collaborate/projects/method')) {
    return { view: 'method' };
  }

  const wsMatch = /^\/collaborate\/projects\/c\/([^/]+)\/p\/([^/]+)/.exec(path);
  if (wsMatch) {
    return {
      view: 'workspace',
      cohortId: decodeURIComponent(wsMatch[1]),
      projectId: decodeURIComponent(wsMatch[2]),
    };
  }

  const membersMatch = /^\/collaborate\/projects\/c\/([^/]+)\/members/.exec(path);
  if (membersMatch) {
    return {
      view: 'members',
      cohortId: decodeURIComponent(membersMatch[1]),
    };
  }

  const boardMatch = /^\/collaborate\/projects\/c\/([^/]+)/.exec(path);
  if (boardMatch) {
    return {
      view: 'board',
      cohortId: decodeURIComponent(boardMatch[1]),
    };
  }

  return { view: 'landing' };
}

function routeToUrl(route: ProjectStudioRoute): string {
  switch (route.view) {
    case 'landing':
      return '/collaborate/projects';
    case 'library':
      return '/collaborate/projects/library';
    case 'draft':
      return '/collaborate/projects/draft';
    case 'method':
      return '/collaborate/projects/method';
    case 'join':
      return `/collaborate/projects/join?c=${encodeURIComponent(route.cohortId)}&code=${encodeURIComponent(route.code)}`;
    case 'board':
      return `/collaborate/projects/c/${encodeURIComponent(route.cohortId)}`;
    case 'members':
      return `/collaborate/projects/c/${encodeURIComponent(route.cohortId)}/members`;
    case 'workspace':
      return `/collaborate/projects/c/${encodeURIComponent(route.cohortId)}/p/${encodeURIComponent(route.projectId)}`;
  }
}

interface ProjectStudioHubProps {
  onOpenCatalogDataset: (catalogId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProjectStudioHub({ onOpenCatalogDataset, onNotify }: ProjectStudioHubProps) {
  const { user, authReady, isAdmin, datasets, signInWithGoogle, logAuditEvent: logAudit } = useFirebase();

  const [route, setRoute] = useState<ProjectStudioRoute>(() => parseProjectStudioLocation());
  const [firestoreCuratedTemplates, setFirestoreCuratedTemplates] = useState<Brief[]>([]);
  const [userCohorts, setUserCohorts] = useState<UserCohortSummary[]>([]);
  const [cohortsLoading, setCohortsLoading] = useState(false);

  // Merge built-in 12 curated templates from reference-implementation.html with any Firestore /projectTemplates updates
  const curatedTemplates = useMemo<Brief[]>(() => {
    const byId = new Map<string, Brief>();
    for (const tpl of CURATED_PROJECT_TEMPLATES) {
      byId.set(tpl.id || tpl.title, tpl);
    }
    for (const fsTpl of firestoreCuratedTemplates) {
      byId.set(fsTpl.id || fsTpl.title, fsTpl);
    }
    return Array.from(byId.values());
  }, [firestoreCuratedTemplates]);

  const [selectedCohortId, setSelectedCohortId] = useState<string>('');
  const [cohortTemplates, setCohortTemplates] = useState<Brief[]>([]);
  const [cohortProjects, setCohortProjects] = useState<StudentProject[]>([]);
  const [membersByCohort, setMembersByCohort] = useState<Record<string, CohortMember[]>>({});
  const [invitesByCohort, setInvitesByCohort] = useState<Record<string, CohortInvite[]>>({});
  const [displayNames, setDisplayNames] = useState<Record<string, string>>({});

  // Start project & Import agent run modals
  const [startModalBrief, setStartModalBrief] = useState<Brief | null>(null);
  const [importAgentModalOpen, setImportAgentModalOpen] = useState(false);

  // Create cohort form
  const [newCohortName, setNewCohortName] = useState('');
  const [newCohortInst, setNewCohortInst] = useState('');
  const [creatingCohort, setCreatingCohort] = useState(false);

  // Join cohort form
  const [joinCohortId, setJoinCohortId] = useState(() =>
    route.view === 'join' ? route.cohortId : ''
  );
  const [joinCode, setJoinCode] = useState(() => (route.view === 'join' ? route.code : ''));
  const [joiningCohort, setJoiningCohort] = useState(false);

  const navigate = useCallback((next: ProjectStudioRoute) => {
    setRoute(next);
    const nextUrl = routeToUrl(next);
    if (window.location.pathname + window.location.search !== nextUrl) {
      window.history.pushState({ projectStudio: true }, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    const onPop = () => {
      const parsed = parseProjectStudioLocation();
      setRoute(parsed);
      if (parsed.view === 'join') {
        setJoinCohortId(parsed.cohortId);
        setJoinCode(parsed.code);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Subscribe to public /projectTemplates (overrides/extends built-in curated seed)
  useEffect(() => {
    return subscribeCuratedTemplates(setFirestoreCuratedTemplates);
  }, []);

  // Load user's cohorts
  const refreshCohorts = useCallback(async () => {
    if (!user) {
      setUserCohorts([]);
      return;
    }
    setCohortsLoading(true);
    try {
      const list = await loadUserCohorts(user.uid);
      setUserCohorts(list);
      setSelectedCohortId((prev) =>
        prev && list.some((c) => c.cohort.id === prev) ? prev : list[0]?.cohort.id || ''
      );
    } catch (err) {
      console.warn('Unable to load cohorts:', err);
    } finally {
      setCohortsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authReady) return;
    void refreshCohorts();
  }, [authReady, refreshCohorts]);

  const activeCohortId = useMemo(() => {
    if (route.view === 'board' || route.view === 'members' || route.view === 'workspace') {
      return route.cohortId;
    }
    return selectedCohortId || userCohorts[0]?.cohort.id || '';
  }, [route, selectedCohortId, userCohorts]);

  const activeCohortSummary = useMemo(
    () => userCohorts.find((c) => c.cohort.id === activeCohortId) || null,
    [userCohorts, activeCohortId]
  );

  const supervisorCohorts = useMemo(
    () => userCohorts.filter((c) => c.myRole === 'supervisor'),
    [userCohorts]
  );

  // Subscribe to active cohort templates, members, invites, and projects
  useEffect(() => {
    if (!user || !activeCohortSummary) {
      setCohortTemplates([]);
      setCohortProjects([]);
      return;
    }
    const cid = activeCohortSummary.cohort.id;
    const isSup = activeCohortSummary.myRole === 'supervisor';

    const unsubs: (() => void)[] = [];
    unsubs.push(subscribeCohortTemplates(cid, setCohortTemplates));
    unsubs.push(subscribeCohortProjects(cid, user.uid, isSup, setCohortProjects));
    unsubs.push(
      subscribeCohortMembers(cid, (members) => {
        setMembersByCohort((prev) => ({ ...prev, [cid]: members }));
      })
    );
    if (isSup) {
      unsubs.push(
        subscribeCohortInvites(cid, (invites) => {
          setInvitesByCohort((prev) => ({ ...prev, [cid]: invites }));
        })
      );
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [user, activeCohortSummary]);

  // Also ensure members are loaded for any cohort selected inside StartProjectModal
  const ensureCohortMembersLoaded = useCallback((cid: string) => {
    if (!cid || membersByCohort[cid]) return;
    const unsub = subscribeCohortMembers(cid, (members) => {
      setMembersByCohort((prev) => ({ ...prev, [cid]: members }));
      unsub();
    });
  }, [membersByCohort]);

  // Resolve public display names whenever member lists or projects change
  useEffect(() => {
    const uids = new Set<string>();
    if (user) uids.add(user.uid);
    for (const list of Object.values(membersByCohort)) {
      for (const m of list) uids.add(m.uid);
    }
    for (const p of cohortProjects) {
      for (const id of p.studentUids) uids.add(id);
      for (const id of p.supervisorUids) uids.add(id);
    }
    if (uids.size === 0) return;
    let active = true;
    void resolvePublicDisplayNames(Array.from(uids)).then((resolved) => {
      if (active) {
        setDisplayNames((prev) => ({ ...prev, ...resolved }));
      }
    });
    return () => {
      active = false;
    };
  }, [membersByCohort, cohortProjects, user]);

  // Allowed verified URLs (built-in curated templates + Firestore curated templates + external-verified Catalog datasets)
  const allowedVerifiedUrls = useMemo(() => {
    const set = new Set<string>(CURATED_PROJECT_STUDIO_VERIFIED_URLS);
    for (const tpl of curatedTemplates) {
      for (const d of tpl.data) {
        if (d.verified && d.url && d.url.startsWith('https://')) {
          set.add(d.url.trim());
        }
      }
    }
    for (const ds of datasets) {
      if (ds.provenance === 'external-verified' && ds.sourceUrl && ds.sourceUrl.startsWith('https://')) {
        set.add(ds.sourceUrl.trim());
      }
    }
    return set;
  }, [curatedTemplates, datasets]);

  const handleCreateCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setCreatingCohort(true);
    try {
      const created = await createCohort(user.uid, newCohortName, newCohortInst, logAudit);
      setNewCohortName('');
      setNewCohortInst('');
      await refreshCohorts();
      setSelectedCohortId(created.id);
      navigate({ view: 'board', cohortId: created.id });
      onNotify(`Created cohort "${created.name}".`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create cohort.', 'error');
    } finally {
      setCreatingCohort(false);
    }
  };

  const handleJoinCohort = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setJoiningCohort(true);
    try {
      const result = await joinCohortWithInvite(user.uid, joinCohortId, joinCode, logAudit);
      await refreshCohorts();
      setSelectedCohortId(result.cohortId);
      setJoinCohortId('');
      setJoinCode('');
      navigate({ view: 'board', cohortId: result.cohortId });
      onNotify(`Joined cohort as ${result.role}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to join cohort.', 'error');
    } finally {
      setJoiningCohort(false);
    }
  };

  const handleStartProjectSubmit = async (input: {
    cohortId: string;
    title: string;
    level: Level;
    startDate: string;
    studentUids: string[];
    supervisorUids: string[];
  }) => {
    if (!user || !startModalBrief) return;
    const created = await createStudentProject(
      input.cohortId,
      user.uid,
      {
        title: input.title,
        level: input.level,
        brief: startModalBrief,
        studentUids: input.studentUids,
        supervisorUids: input.supervisorUids,
        startDate: input.startDate,
      },
      logAudit
    );
    onNotify(`Started "${created.title}" for ${created.studentUids.length} student(s).`, 'success');
    navigate({ view: 'workspace', cohortId: input.cohortId, projectId: created.id });
  };

  const handleImportBriefToCohort = async (brief: Brief) => {
    const cid = activeCohortSummary?.myRole === 'supervisor'
      ? activeCohortSummary.cohort.id
      : supervisorCohorts[0]?.cohort.id;
    if (!cid) {
      throw new Error('Create or select a supervisor cohort first.');
    }
    await saveCohortTemplate(cid, brief);
  };

  const handleMarkBriefReviewed = async (brief: Brief) => {
    if (!user) return;
    const cid = brief.cohortId || activeCohortSummary?.cohort.id || supervisorCohorts[0]?.cohort.id;
    if (!cid) return;
    await markCohortTemplateReviewed(cid, brief, user.uid);
    onNotify(`Marked "${brief.title}" as reviewed.`, 'success');
  };

  const handleSeedCurated = async (seed: ProjectStudioContentSeed) => {
    const count = await seedCuratedTemplatesFromContentJson(seed);
    onNotify(`Seeded ${count} curated project templates into /projectTemplates.`, 'success');
  };

  return (
    <div className="pt-5 space-y-5">
      {/* Sub-navigation Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <button
            type="button"
            onClick={() => navigate({ view: 'landing' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              route.view === 'landing' || route.view === 'join'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <FolderKanban className="w-3.5 h-3.5" />
            Overview
          </button>

          <button
            type="button"
            onClick={() => navigate({ view: 'library' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              route.view === 'library'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Library ({curatedTemplates.length + cohortTemplates.length})
          </button>

          {activeCohortSummary && (
            <button
              type="button"
              onClick={() => navigate({ view: 'board', cohortId: activeCohortSummary.cohort.id })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
                route.view === 'board' || route.view === 'members' || route.view === 'workspace'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              {activeCohortSummary.cohort.name}
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate({ view: 'draft' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              route.view === 'draft'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            Draft Brief
          </button>

          <button
            type="button"
            onClick={() => navigate({ view: 'method' })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium cursor-pointer ${
              route.view === 'method'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            Method &amp; Guardrails
          </button>
        </div>

        {userCohorts.length > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="ps-cohort-switch" className="text-slate-500">
              Cohort:
            </label>
            <select
              id="ps-cohort-switch"
              value={activeCohortId}
              onChange={(e) => {
                const nextCid = e.target.value;
                setSelectedCohortId(nextCid);
                if (route.view === 'board' || route.view === 'members' || route.view === 'workspace') {
                  navigate({ view: 'board', cohortId: nextCid });
                }
              }}
              className="px-2.5 py-1 bg-white border border-slate-200 rounded-md text-slate-900"
            >
              {userCohorts.map((c) => (
                <option key={c.cohort.id} value={c.cohort.id}>
                  {c.cohort.name} ({c.myRole})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Landing & Join Flow */}
      {(route.view === 'landing' || route.view === 'join') && (
        <div className="space-y-6">
          {/* Quick Public Intro */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">
                SynapseAtlas Project Studio
              </h2>
              <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                Structured undergraduate (10-week) and master&apos;s (44-week) cross-domain research briefs, milestone sign-offs, rigour checklists, and weekly student check-ins. Browse the public Library and Method guide without signing in, or sign in to manage cohorts.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {supervisorCohorts.length > 0 && (
                <button
                  type="button"
                  onClick={() => setImportAgentModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Bot className="w-3.5 h-3.5 text-blue-600" />
                  Import Agent Run
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate({ view: 'library' })}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                Browse Library
              </button>
              <button
                type="button"
                onClick={() => navigate({ view: 'method' })}
                className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
              >
                Read 6-step method
              </button>
            </div>
          </div>

          {!user ? (
            <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {route.view === 'join'
                    ? 'Sign in with Google to accept your cohort invite'
                    : 'Sign in to create or join a research cohort'}
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Supervisors create cohorts and start student projects; students join with an invite code to track milestones and submit weekly check-ins.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signInWithGoogle()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In with Google
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
              {/* My Cohorts */}
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4 lg:col-span-1">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">Your cohorts</h3>
                  <span className="text-xs font-mono tabular-nums text-slate-500">{userCohorts.length}</span>
                </div>
                {cohortsLoading ? (
                  <p className="text-xs text-slate-500">Loading cohorts...</p>
                ) : userCohorts.length === 0 ? (
                  <p className="text-xs text-slate-500 leading-relaxed">
                    You are not a member of any cohort yet. Create a supervisor cohort or join using an invite code.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border-y border-slate-100">
                    {userCohorts.map((c) => (
                      <div key={c.cohort.id} className="py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {c.cohort.name}
                          </div>
                          <div className="text-[11px] text-slate-500 capitalize">
                            {c.myRole}
                            {c.cohort.institution ? ` · ${c.cohort.institution}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCohortId(c.cohort.id);
                            navigate({ view: 'board', cohortId: c.cohort.id });
                          }}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline shrink-0 cursor-pointer"
                        >
                          Open
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Join Cohort with Invite Code */}
              <section
                className={`bg-white border rounded-lg p-5 space-y-4 ${
                  route.view === 'join' ? 'border-blue-600 ring-1 ring-blue-600/20' : 'border-slate-200'
                }`}
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-slate-500" />
                    Join a cohort with an invite code
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Enter the cohort ID and 12+ character invite code provided by your supervisor.
                  </p>
                </div>

                <form onSubmit={(e) => void handleJoinCohort(e)} className="space-y-3 text-xs">
                  <div>
                    <label htmlFor="join-cid" className="block font-medium text-slate-700 mb-1">
                      Cohort ID
                    </label>
                    <input
                      id="join-cid"
                      type="text"
                      required
                      value={joinCohortId}
                      onChange={(e) => setJoinCohortId(e.target.value)}
                      placeholder="cohort_..."
                      className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="join-code" className="block font-medium text-slate-700 mb-1">
                      Invite code
                    </label>
                    <input
                      id="join-code"
                      type="text"
                      required
                      minLength={12}
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      placeholder="16-character invite code"
                      className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={joiningCohort || !joinCohortId.trim() || joinCode.trim().length < 12}
                    className="w-full px-4 py-2 font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer"
                  >
                    {joiningCohort ? 'Joining cohort...' : 'Join cohort'}
                  </button>
                </form>
              </section>

              {/* Create Cohort (Supervisors) */}
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-slate-500" />
                    Create a new cohort
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Sets you up as supervisor for a course, lab group, or dissertation intake.
                  </p>
                </div>

                <form onSubmit={(e) => void handleCreateCohort(e)} className="space-y-3 text-xs">
                  <div>
                    <label htmlFor="new-cname" className="block font-medium text-slate-700 mb-1">
                      Cohort name
                    </label>
                    <input
                      id="new-cname"
                      type="text"
                      required
                      maxLength={120}
                      value={newCohortName}
                      onChange={(e) => setNewCohortName(e.target.value)}
                      placeholder="e.g., Neurophysiology MSc 2026–27"
                      className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-cinst" className="block font-medium text-slate-700 mb-1">
                      Institution (optional)
                    </label>
                    <input
                      id="new-cinst"
                      type="text"
                      maxLength={120}
                      value={newCohortInst}
                      onChange={(e) => setNewCohortInst(e.target.value)}
                      placeholder="e.g., Department of Physiology"
                      className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={creatingCohort || newCohortName.trim().length < 2}
                    className="w-full px-4 py-2 font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 rounded-md cursor-pointer"
                  >
                    {creatingCohort ? 'Creating cohort...' : 'Create cohort as supervisor'}
                  </button>
                </form>
              </section>
            </div>
          )}
        </div>
      )}

      {/* Library View (Public) */}
      {route.view === 'library' && (
        <ProjectLibraryView
          curatedTemplates={curatedTemplates}
          cohortTemplates={cohortTemplates}
          activeCohortName={activeCohortSummary?.cohort.name}
          canSupervise={supervisorCohorts.length > 0}
          isAdmin={isAdmin}
          allowedVerifiedUrls={allowedVerifiedUrls}
          onStartProject={(brief) => setStartModalBrief(brief)}
          onMarkReviewed={supervisorCohorts.length > 0 ? handleMarkBriefReviewed : undefined}
          onImportBriefToCohort={supervisorCohorts.length > 0 ? handleImportBriefToCohort : undefined}
          onSeedCuratedJson={isAdmin ? handleSeedCurated : undefined}
          onOpenCatalogDataset={onOpenCatalogDataset}
          onNotify={onNotify}
        />
      )}

      {/* Cohort Board View */}
      {route.view === 'board' && activeCohortSummary && user && (
        <CohortBoardView
          cohort={activeCohortSummary.cohort}
          myRole={activeCohortSummary.myRole}
          projects={cohortProjects}
          displayNames={displayNames}
          currentUserUid={user.uid}
          onOpenProject={(pid) =>
            navigate({ view: 'workspace', cohortId: activeCohortSummary.cohort.id, projectId: pid })
          }
          onOpenMembers={() =>
            navigate({ view: 'members', cohortId: activeCohortSummary.cohort.id })
          }
          onOpenLibrary={() => navigate({ view: 'library' })}
          onImportAgentRun={
            activeCohortSummary.myRole === 'supervisor'
              ? () => setImportAgentModalOpen(true)
              : undefined
          }
        />
      )}

      {/* Cohort Members & Invites View (Supervisors) */}
      {route.view === 'members' && activeCohortSummary && user && (
        activeCohortSummary.myRole === 'supervisor' ? (
          <CohortMembersView
            cohort={activeCohortSummary.cohort}
            members={membersByCohort[activeCohortSummary.cohort.id] || []}
            invites={invitesByCohort[activeCohortSummary.cohort.id] || []}
            displayNames={displayNames}
            currentUserUid={user.uid}
            onBackToBoard={() =>
              navigate({ view: 'board', cohortId: activeCohortSummary.cohort.id })
            }
            onRemoveMember={async (uid) => {
              await removeCohortMember(activeCohortSummary.cohort.id, uid, logAudit);
              onNotify('Removed member from cohort.', 'info');
            }}
            onCreateInvite={(role, expiryDays, label) =>
              createCohortInvite(activeCohortSummary.cohort.id, user.uid, role, expiryDays, label, logAudit)
            }
            onRevokeInvite={async (code) => {
              await revokeCohortInvite(activeCohortSummary.cohort.id, code);
              onNotify('Revoked invite code.', 'info');
            }}
            onNotify={onNotify}
          />
        ) : (
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-6 text-xs text-slate-600">
            Only cohort supervisors can manage members and invite codes.
          </div>
        )
      )}

      {/* Project Workspace View */}
      {route.view === 'workspace' && activeCohortSummary && user && (
        <ProjectWorkspaceView
          cohort={activeCohortSummary.cohort}
          projectId={route.projectId}
          myRole={activeCohortSummary.myRole}
          members={membersByCohort[activeCohortSummary.cohort.id] || []}
          displayNames={displayNames}
          currentUserUid={user.uid}
          onBackToBoard={() =>
            navigate({ view: 'board', cohortId: activeCohortSummary.cohort.id })
          }
          onOpenCatalogDataset={onOpenCatalogDataset}
          onNotify={onNotify}
        />
      )}

      {/* Draft Brief View (Supervisors) */}
      {route.view === 'draft' && (
        <DraftBriefView
          supervisorCohorts={supervisorCohorts}
          activeCohortId={activeCohortId}
          onSelectCohort={(cid) => setSelectedCohortId(cid)}
          onSaveToCohort={(cid, brief) => saveCohortTemplate(cid, brief)}
          onMarkReviewed={async (cid, brief) => {
            if (!user) throw new Error('Sign in required.');
            return markCohortTemplateReviewed(cid, brief, user.uid);
          }}
          onStartProject={(brief) => setStartModalBrief(brief)}
          onOpenCatalogDataset={onOpenCatalogDataset}
          onGoToLanding={() => navigate({ view: 'landing' })}
          onNotify={onNotify}
        />
      )}

      {/* Method & Guardrails View (Public) */}
      {route.view === 'method' && (
        <ProjectMethodView onOpenLibrary={() => navigate({ view: 'library' })} />
      )}

      {/* Start Project Dialog */}
      {user && (
        <StartProjectModal
          open={Boolean(startModalBrief)}
          brief={startModalBrief}
          supervisorCohorts={supervisorCohorts}
          initialCohortId={
            activeCohortSummary?.myRole === 'supervisor'
              ? activeCohortSummary.cohort.id
              : supervisorCohorts[0]?.cohort.id || ''
          }
          membersByCohort={membersByCohort}
          displayNames={displayNames}
          currentUserUid={user.uid}
          onSelectCohort={ensureCohortMembersLoaded}
          onClose={() => setStartModalBrief(null)}
          onSubmit={handleStartProjectSubmit}
        />
      )}

      {/* Import Research Agent Run Dialog */}
      {user && (
        <ImportAgentRunModal
          open={importAgentModalOpen}
          supervisorCohorts={supervisorCohorts}
          initialCohortId={
            activeCohortSummary?.myRole === 'supervisor'
              ? activeCohortSummary.cohort.id
              : supervisorCohorts[0]?.cohort.id || ''
          }
          onClose={() => setImportAgentModalOpen(false)}
          onImportSuccess={(cid, pid) => {
            setSelectedCohortId(cid);
            navigate({ view: 'workspace', cohortId: cid, projectId: pid });
          }}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
