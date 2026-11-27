import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import { LogIn, MapPin, MessageSquare, Send, Trash2, Users } from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
  AnnotationCategory,
  DatasetAnnotation,
  DatasetPresence,
  StudyComment,
} from '../types/synapse';

import { ProjectStudioHub } from './project-studio/ProjectStudioHub';

interface CollaborateViewProps {
  selectedDatasetId: string;
  initialTimeSec?: number;
  initialMode?: 'dataset' | 'study' | 'projects';
  onSelectDataset: (datasetId: string) => void;
  onLoadStudyInWorkbench: (datasetIds: string[]) => void;
  onOpenCatalogDataset: (catalogId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const CATEGORIES: AnnotationCategory[] = [
  'Observation',
  'Artifact Flag',
  'Cross-Domain Link',
  'Protocol Note',
];

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = (val as { seconds?: number }).seconds;
    if (typeof s === 'number') return s * 1000;
  }
  return Date.now();
}

export function CollaborateView({
  selectedDatasetId,
  initialTimeSec,
  initialMode = 'dataset',
  onSelectDataset,
  onLoadStudyInWorkbench,
  onOpenCatalogDataset,
  onNotify,
}: CollaborateViewProps) {
  const {
    user,
    authReady,
    isAdmin,
    datasets,
    studies,
    signInWithGoogle,
    addDatasetAnnotation,
    deleteDatasetAnnotation,
    heartbeatPresence,
    addStudyComment,
    deleteStudyComment,
  } = useFirebase();

  const [mode, setMode] = useState<'dataset' | 'study' | 'projects'>(initialMode);
  const [selectedStudyId, setSelectedStudyId] = useState<string>('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const activeDataset = datasets.find((d) => d.id === selectedDatasetId) || datasets[0];
  const activeStudy = studies.find((s) => s.id === selectedStudyId) || studies[0];

  const [annotations, setAnnotations] = useState<DatasetAnnotation[]>([]);
  const [presenceList, setPresenceList] = useState<DatasetPresence[]>([]);
  const [studyComments, setStudyComments] = useState<StudyComment[]>([]);

  const [category, setCategory] = useState<AnnotationCategory>('Observation');
  const [timeSec, setTimeSec] = useState<number>(initialTimeSec ?? 30);
  const [noteBody, setNoteBody] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [commentBody, setCommentBody] = useState('');

  useEffect(() => {
    if (typeof initialTimeSec === 'number') {
      setTimeSec(initialTimeSec);
    }
  }, [initialTimeSec]);

  // Real-time Firestore onSnapshot for Dataset Annotations & Presence (authenticated only)
  useEffect(() => {
    if (!authReady || !user || !activeDataset) {
      setAnnotations([]);
      setPresenceList([]);
      return;
    }
    const dsId = activeDataset.id.replace(/[^a-zA-Z0-9_-]/g, '_');

    const unsubNotes = onSnapshot(
      query(collection(db, 'datasets', dsId, 'annotations'), where('visibility', '==', 'public'), limit(100)),
      (snap) => {
        const list: DatasetAnnotation[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              datasetId: String(data.datasetId || dsId),
              authorId: String(data.authorId || ''),
              authorName: String(data.authorName || 'Researcher'),
              category: (data.category as AnnotationCategory) || 'Observation',
              timeSec: Number(data.timeSec || 0),
              body: String(data.body || ''),
              visibility: (data.visibility === 'restricted' ? 'restricted' : 'public') as 'public' | 'restricted',
              createdAtMs: toMs(data.createdAt),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setAnnotations(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `datasets/${dsId}/annotations`)
    );

    const unsubPresence = onSnapshot(
      query(collection(db, 'datasets', dsId, 'presence'), where('visibility', '==', 'public'), limit(30)),
      (snap) => {
        const list: DatasetPresence[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              datasetId: String(data.datasetId || dsId),
              userId: String(data.userId || d.id),
              displayName: String(data.displayName || 'Researcher'),
              activeView: String(data.activeView || 'Collaborate'),
              visibility: 'public' as const,
              lastSeenAtMs: toMs(data.lastSeenAt),
            };
          })
          .sort((a, b) => b.lastSeenAtMs - a.lastSeenAtMs);
        setPresenceList(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `datasets/${dsId}/presence`)
    );

    // Real presence heartbeat for verified users
    void heartbeatPresence(activeDataset, 'Collaborate');
    const timer = window.setInterval(() => {
      void heartbeatPresence(activeDataset, 'Collaborate');
    }, 45000);

    return () => {
      unsubNotes();
      unsubPresence();
      window.clearInterval(timer);
    };
  }, [authReady, user, activeDataset, heartbeatPresence]);

  // Real-time Firestore onSnapshot for Study Discussion Comments
  useEffect(() => {
    if (!authReady || !user || !activeStudy) {
      setStudyComments([]);
      return;
    }
    const sId = activeStudy.id.replace(/[^a-zA-Z0-9_-]/g, '_');
    const unsub = onSnapshot(
      query(collection(db, 'studies', sId, 'comments'), where('visibility', '==', 'public'), limit(100)),
      (snap) => {
        const list: StudyComment[] = snap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              studyId: String(data.studyId || sId),
              authorId: String(data.authorId || ''),
              authorName: String(data.authorName || 'Researcher'),
              body: String(data.body || ''),
              visibility: (data.visibility === 'restricted' ? 'restricted' : 'public') as 'public' | 'restricted',
              createdAtMs: toMs(data.createdAt),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setStudyComments(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, `studies/${sId}/comments`)
    );
    return () => unsub();
  }, [authReady, user, activeStudy]);

  const handlePostAnnotation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!activeDataset) return;
    setSubmitting(true);
    try {
      await addDatasetAnnotation(activeDataset, category, timeSec, noteBody);
      setNoteBody('');
      onNotify(`Pinned ${category} at t = ${timeSec.toFixed(1)}s on ${activeDataset.accession}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save annotation.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePostStudyComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (!activeStudy || commentBody.trim().length < 2) return;
    setSubmitting(true);
    try {
      await addStudyComment(activeStudy.id, commentBody);
      setCommentBody('');
      onNotify('Posted team discussion note to shared study.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post comment.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const series = activeDataset?.sampleSeries ?? [];
  const totalDurationSec = Math.max(1, (series.length - 1) * 2.5);
  const svgW = 820;
  const svgH = 190;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 28;

  const yMin = series.length ? Math.min(...series) : 0;
  const yMax = series.length ? Math.max(...series) : 1;
  const ySpan = yMax - yMin || 1;

  const xForTime = (t: number) =>
    padL + (Math.max(0, Math.min(totalDurationSec, t)) / totalDurationSec) * (svgW - padL - padR);
  const yForVal = (v: number) =>
    svgH - padB - ((v - yMin) / ySpan) * (svgH - padT - padB);

  const waveformPts = useMemo(() => {
    return series
      .map((v, i) => `${xForTime(i * 2.5).toFixed(1)},${yForVal(v).toFixed(1)}`)
      .join(' ');
  }, [series]);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * svgW;
    const frac = Math.max(0, Math.min(1, (relX - padL) / (svgW - padL - padR)));
    setTimeSec(Number((frac * totalDurationSec).toFixed(1)));
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Real-Time Remote Team Collaboration
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Synchronize pinned timepoint annotations, live collaborator presence, and peer-review study threads in real time via Cloud Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md w-fit shrink-0">
          <button
            type="button"
            onClick={() => setMode('dataset')}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
              mode === 'dataset' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Dataset Signal Annotations
          </button>
          <button
            type="button"
            onClick={() => setMode('study')}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
              mode === 'study' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Shared Cross-Domain Studies ({studies.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('projects');
              if (!window.location.pathname.startsWith('/collaborate/projects')) {
                window.history.pushState({ projectStudio: true }, '', '/collaborate/projects');
              }
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
              mode === 'projects' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Student Projects
          </button>
        </div>
      </div>

      {!user && mode !== 'projects' && (
        <div className="mt-6 bg-slate-50 border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Sign in with Google to activate real-time Cloud Firestore collaboration
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Remote team presence, pinned waveform annotations, and shared study threads synchronize live once authenticated with a verified Google account.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In with Google
          </button>
        </div>
      )}

      {mode === 'projects' ? (
        <ProjectStudioHub
          onOpenCatalogDataset={onOpenCatalogDataset}
          onNotify={onNotify}
        />
      ) : mode === 'dataset' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-6 pt-6 items-start">
          {/* Dataset Channel List */}
          <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-4">
            <div className="text-xs font-semibold text-slate-800">Dataset Workspaces</div>
            <div className="space-y-1 max-h-[420px] overflow-y-auto pr-1">
              {datasets.map((ds) => {
                const active = activeDataset?.id === ds.id;
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => onSelectDataset(ds.id)}
                    className={`w-full text-left p-2.5 rounded-md border text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-white border-blue-600 text-slate-900'
                        : 'bg-transparent border-transparent hover:bg-white text-slate-600'
                    }`}
                  >
                    <div className="font-mono font-medium text-blue-700">{ds.accession}</div>
                    <div className="text-slate-800 font-medium truncate mt-0.5">{ds.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{ds.primaryDomain}</div>
                  </button>
                );
              })}
            </div>

            {/* Active Collaborators Roster */}
            <div className="pt-4 border-t border-slate-200">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-800 mb-2">
                <span className="inline-flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  Synced Collaborators
                </span>
                <span className="font-mono tabular-nums text-slate-500">{presenceList.length}</span>
              </div>
              {presenceList.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {user ? 'Broadcasting your active session to Firestore.' : 'Sign in to join live workspace presence.'}
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs">
                  {presenceList.map((p) => (
                    <li key={p.id} className="flex items-center justify-between text-slate-700">
                      <span className="truncate font-medium">{p.displayName}</span>
                      <span className="font-mono text-[11px] text-slate-400 shrink-0">
                        {new Date(p.lastSeenAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>

          {/* Interactive Timeline & Live Annotations Feed */}
          <div className="space-y-6 min-w-0">
            {activeDataset && (
              <section className="bg-white border border-slate-200 rounded-lg p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="text-xs font-mono text-blue-700 font-semibold">
                      {activeDataset.accession} · {activeDataset.modality} ({activeDataset.unit})
                    </div>
                    <h2 className="text-base font-semibold text-slate-900 mt-0.5">{activeDataset.title}</h2>
                  </div>
                  <div className="text-xs font-mono tabular-nums text-slate-600 bg-slate-50 border border-slate-200 rounded px-2.5 py-1">
                    Selected pin: t = {timeSec.toFixed(1)} s
                  </div>
                </div>

                <p className="text-xs text-slate-500 mb-2">
                  Click anywhere on the waveform below to position your collaborative timepoint marker.
                </p>

                <div className="border border-slate-200 rounded-md bg-slate-50/40 overflow-hidden">
                  <svg
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="w-full h-auto block cursor-crosshair"
                    onClick={handleSvgClick}
                    role="img"
                    aria-label="Interactive collaborative signal annotation timeline"
                  >
                    <line x1={padL} y1={svgH / 2} x2={svgW - padR} y2={svgH / 2} stroke="#e2e8f0" strokeDasharray="3 3" />
                    <polyline fill="none" stroke="#2563eb" strokeWidth="2" points={waveformPts} />

                    {/* Existing synced annotation pins */}
                    {annotations.map((ann) => {
                      const x = xForTime(ann.timeSec);
                      const stroke =
                        ann.category === 'Artifact Flag'
                          ? '#dc2626'
                          : ann.category === 'Cross-Domain Link'
                          ? '#0891b2'
                          : '#d97706';
                      return (
                        <g key={ann.id}>
                          <line x1={x} y1={padT} x2={x} y2={svgH - padB} stroke={stroke} strokeWidth="1.5" />
                          <circle cx={x} cy={padT} r={4} fill={stroke} />
                        </g>
                      );
                    })}

                    {/* Current composer cursor */}
                    <line
                      x1={xForTime(timeSec)}
                      y1={padT}
                      x2={xForTime(timeSec)}
                      y2={svgH - padB}
                      stroke="#0f172a"
                      strokeWidth="1.5"
                      strokeDasharray="4 2"
                    />
                  </svg>
                </div>

                {/* Annotation Composer */}
                <form onSubmit={handlePostAnnotation} className="mt-4 pt-4 border-t border-slate-100 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label htmlFor="ann-cat" className="block text-xs font-medium text-slate-700 mb-1">
                        Category
                      </label>
                      <select
                        id="ann-cat"
                        value={category}
                        onChange={(e) => setCategory(e.target.value as AnnotationCategory)}
                        className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      >
                        {CATEGORIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="ann-time" className="block text-xs font-medium text-slate-700 mb-1">
                        Timepoint (sec)
                      </label>
                      <input
                        id="ann-time"
                        type="number"
                        step="0.5"
                        min={0}
                        max={totalDurationSec}
                        value={timeSec}
                        onChange={(e) => setTimeSec(Number(e.target.value))}
                        className="w-full px-2.5 py-2 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={submitting || !noteBody.trim()}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        {submitting ? 'Syncing...' : 'Pin Live Annotation'}
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    value={noteBody}
                    onChange={(e) => setNoteBody(e.target.value)}
                    placeholder="Record an empirical observation, artifact flag, or cross-domain physiological link..."
                    maxLength={1000}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 resize-none"
                  />
                </form>
              </section>
            )}

            {/* Real-Time Synced Annotations List */}
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">
                  Live Timepoint Annotations ({annotations.length})
                </h3>
                <span className="text-xs text-slate-500">Cloud Firestore real-time stream</span>
              </div>

              {annotations.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No timepoint annotations pinned on {activeDataset?.accession} yet. Click the waveform above and submit the first note.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {annotations.map((ann) => (
                    <div key={ann.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-blue-700 tabular-nums">
                            t = {ann.timeSec.toFixed(1)}s
                          </span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-medium text-slate-800">{ann.category}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="text-slate-600">{ann.authorName}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="font-mono text-[11px] text-slate-400">
                            {new Date(ann.createdAtMs).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700 mt-1 leading-relaxed">{ann.body}</p>
                      </div>
                      {user && (ann.authorId === user.uid || isAdmin) && (
                        <button
                          type="button"
                          onClick={() => void deleteDatasetAnnotation(ann.datasetId, ann.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                          title="Delete annotation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* Shared Cross-Domain Studies Thread View */
        <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-6 pt-6 items-start">
          <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-800">Saved Cross-Domain Studies</div>
            {studies.length === 0 ? (
              <p className="text-xs text-slate-500 leading-relaxed">
                No shared studies saved yet. Configure a multi-domain overlay in the Workbench and click Save to Cloud Firestore.
              </p>
            ) : (
              <div className="space-y-1.5">
                {studies.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedStudyId(s.id)}
                    className={`w-full text-left p-2.5 rounded-md border text-xs cursor-pointer ${
                      activeStudy?.id === s.id
                        ? 'bg-white border-blue-600 text-slate-900'
                        : 'bg-transparent border-transparent hover:bg-white text-slate-600'
                    }`}
                  >
                    <div className="font-semibold text-slate-900 truncate">{s.title}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5 font-mono">
                      {s.datasetIds.length} systems · r = {s.peakCorrelation.toFixed(2)} · {s.ownerName}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>

          <section className="bg-white border border-slate-200 rounded-lg p-5">
            {!activeStudy ? (
              <div className="py-12 text-center">
                <MessageSquare className="w-6 h-6 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-900">Select or create a Cross-Domain Study</p>
                <p className="text-xs text-slate-500 mt-1">
                  Studies saved from the Workbench appear here for live team peer-review discussions.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200">
                  <div>
                    <h2 className="text-lg font-semibold text-slate-900">{activeStudy.title}</h2>
                    <p className="text-sm text-slate-600 mt-1">{activeStudy.hypothesis}</p>
                    <div className="text-xs text-slate-500 font-mono mt-2">
                      Lead: {activeStudy.ownerName} · Normalization: {activeStudy.normalization} · Peak r ={' '}
                      {activeStudy.peakCorrelation.toFixed(3)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onLoadStudyInWorkbench(activeStudy.datasetIds)}
                    className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Load in Workbench
                  </button>
                </div>

                <form onSubmit={handlePostStudyComment} className="flex gap-2">
                  <input
                    type="text"
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    placeholder="Add peer-review note or follow-up protocol suggestion..."
                    maxLength={1200}
                    className="flex-1 px-3 py-2 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={submitting || !commentBody.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Post Note
                  </button>
                </form>

                <div className="divide-y divide-slate-100">
                  {studyComments.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No discussion notes on this study yet.
                    </p>
                  ) : (
                    studyComments.map((c) => (
                      <div key={c.id} className="py-3 flex items-start justify-between gap-3">
                        <div>
                          <div className="text-xs text-slate-500">
                            <span className="font-semibold text-slate-800">{c.authorName}</span> ·{' '}
                            <span className="font-mono text-[11px]">
                              {new Date(c.createdAtMs).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-sm text-slate-700 mt-1">{c.body}</p>
                        </div>
                        {user && (c.authorId === user.uid || isAdmin) && (
                          <button
                            type="button"
                            onClick={() => void deleteStudyComment(c.studyId, c.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
