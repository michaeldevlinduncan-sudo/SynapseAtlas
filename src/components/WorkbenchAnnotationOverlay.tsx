import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  LogIn,
  MapPin,
  MessageSquare,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useFirebase } from '../context/FirebaseContext';
import type {
  AnnotationCategory,
  AnnotationReply,
  DatasetAnnotation,
  ResearchDataset,
} from '../types/synapse';

const CATEGORIES: AnnotationCategory[] = [
  'Observation',
  'Artifact Flag',
  'Cross-Domain Link',
  'Protocol Note',
];

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = (val as { seconds?: number }).seconds;
    if (typeof s === 'number') return s * 1000;
  }
  return Date.now();
}

export interface WorkbenchPinItem extends DatasetAnnotation {
  dataset: ResearchDataset;
  color: string;
  pinNumber: number;
  isImported?: boolean;
}

export interface DraftPinState {
  datasetId: string;
  timeSec: number;
}

export function useWorkbenchAnnotations(
  layers: { dataset: ResearchDataset; color: string }[],
  selectedPin: { datasetId: string; annotationId: string } | null,
  importedPins: DatasetAnnotation[] = [],
  enabledCategories: AnnotationCategory[] = CATEGORIES
) {
  const { authReady } = useFirebase();
  const [annotationsByDataset, setAnnotationsByDataset] = useState<
    Record<string, DatasetAnnotation[]>
  >({});
  const [threadReplies, setThreadReplies] = useState<AnnotationReply[]>([]);
  const [loadingReplies, setLoadingReplies] = useState(false);

  const layerIdsKey = useMemo(
    () => layers.map((l) => sanitizeId(l.dataset.id)).join(','),
    [layers]
  );

  // Real-time listeners for public annotations on every active workbench stream
  useEffect(() => {
    if (!authReady || layers.length === 0) {
      setAnnotationsByDataset({});
      return;
    }

    const activeSanitizedIds = new Set(layers.map((l) => sanitizeId(l.dataset.id)));
    setAnnotationsByDataset((prev) => {
      const next: Record<string, DatasetAnnotation[]> = {};
      for (const key of Object.keys(prev)) {
        if (activeSanitizedIds.has(key)) next[key] = prev[key];
      }
      return next;
    });

    const unsubs = layers.map((layer) => {
      const dsId = sanitizeId(layer.dataset.id);
      return onSnapshot(
        query(
          collection(db, 'datasets', dsId, 'annotations'),
          where('visibility', '==', 'public'),
          limit(40)
        ),
        (snap) => {
          const items: DatasetAnnotation[] = snap.docs
            .map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                datasetId: String(d.datasetId || dsId),
                authorId: String(d.authorId || ''),
                authorName: String(d.authorName || 'Researcher'),
                category: (d.category as AnnotationCategory) || 'Observation',
                timeSec: Number(d.timeSec || 0),
                body: String(d.body || ''),
                visibility: (d.visibility === 'restricted' ? 'restricted' : 'public') as
                  | 'public'
                  | 'restricted',
                createdAtMs: toMillis(d.createdAt),
              };
            })
            .sort((a, b) => a.timeSec - b.timeSec || a.createdAtMs - b.createdAtMs);

          setAnnotationsByDataset((prev) => ({ ...prev, [dsId]: items }));
        },
        (err) => {
          console.warn(`Workbench annotations listener notice (${dsId}):`, err);
        }
      );
    });

    return () => {
      unsubs.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, layerIdsKey]);

  // Real-time listener for the currently selected pin's individual user reply thread
  useEffect(() => {
    if (!authReady || !selectedPin) {
      setThreadReplies([]);
      setLoadingReplies(false);
      return;
    }

    const dsId = sanitizeId(selectedPin.datasetId);
    const annId = sanitizeId(selectedPin.annotationId);
    setLoadingReplies(true);

    const unsub = onSnapshot(
      query(
        collection(db, 'datasets', dsId, 'annotations', annId, 'replies'),
        where('visibility', '==', 'public'),
        limit(60)
      ),
      (snap) => {
        const items: AnnotationReply[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            return {
              id: docSnap.id,
              datasetId: String(d.datasetId || dsId),
              annotationId: String(d.annotationId || annId),
              authorId: String(d.authorId || ''),
              authorName: String(d.authorName || 'Researcher'),
              body: String(d.body || ''),
              visibility: (d.visibility === 'restricted' ? 'restricted' : 'public') as
                | 'public'
                | 'restricted',
              createdAtMs: toMillis(d.createdAt),
            };
          })
          .sort((a, b) => a.createdAtMs - b.createdAtMs);
        setThreadReplies(items);
        setLoadingReplies(false);
      },
      (err) => {
        console.warn(`Annotation thread listener notice (${dsId}/${annId}):`, err);
        setThreadReplies([]);
        setLoadingReplies(false);
      }
    );

    return () => unsub();
  }, [authReady, selectedPin?.datasetId, selectedPin?.annotationId]);

  // Flatten, merge imported pipeline pins, filter by enabled annotation layers, and index chronologically
  const allPins: WorkbenchPinItem[] = useMemo(() => {
    const colorMap = new Map<string, { dataset: ResearchDataset; color: string }>();
    for (const l of layers) {
      colorMap.set(sanitizeId(l.dataset.id), l);
    }

    const all: Omit<WorkbenchPinItem, 'pinNumber'>[] = [];
    const seenKeys = new Set<string>();

    for (const [dsId, list] of Object.entries(annotationsByDataset)) {
      const meta = colorMap.get(dsId);
      if (!meta) continue;
      for (const ann of list) {
        seenKeys.add(ann.id);
        seenKeys.add(`${dsId}|${ann.timeSec.toFixed(1)}|${ann.body}`);
        all.push({
          ...ann,
          dataset: meta.dataset,
          color: meta.color,
          isImported: false,
        });
      }
    }

    for (const imp of importedPins) {
      const dsId = sanitizeId(imp.datasetId);
      const meta = colorMap.get(dsId);
      if (!meta) continue;
      const contentKey = `${dsId}|${imp.timeSec.toFixed(1)}|${imp.body}`;
      if (seenKeys.has(imp.id) || seenKeys.has(contentKey)) continue;
      seenKeys.add(imp.id);
      all.push({
        ...imp,
        datasetId: dsId,
        dataset: meta.dataset,
        color: meta.color,
        isImported: true,
      });
    }

    all.sort((a, b) => a.timeSec - b.timeSec || a.createdAtMs - b.createdAtMs);
    return all.map((item, idx) => ({
      ...item,
      pinNumber: idx + 1,
    }));
  }, [annotationsByDataset, importedPins, layers]);

  const pins: WorkbenchPinItem[] = useMemo(() => {
    const allowed = new Set(enabledCategories);
    return allPins.filter((p) => allowed.has(p.category));
  }, [allPins, enabledCategories]);

  return { pins, allPins, threadReplies, loadingReplies };
}

interface WorkbenchAnnotationThreadPanelProps {
  layers: { dataset: ResearchDataset; color: string }[];
  pins: WorkbenchPinItem[];
  enabledCategories: AnnotationCategory[];
  onToggleCategory: (category: AnnotationCategory) => void;
  importedPipelineName: string | null;
  importedPinsCount: number;
  onClearImportedLayer: () => void;
  onPersistImportedPin: (pin: WorkbenchPinItem) => Promise<void>;
  selectedPinId: string | null;
  onSelectPin: (pin: WorkbenchPinItem | null) => void;
  draftPin: DraftPinState | null;
  onChangeDraftPin: (draft: DraftPinState | null) => void;
  threadReplies: AnnotationReply[];
  loadingReplies: boolean;
  windowStartSec: number;
  windowEndSec: number;
  onRevealTimestampInWindow: (timeSec: number) => void;
  onJumpToCollaborate: (datasetId: string, timeSec: number) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function WorkbenchAnnotationThreadPanel({
  layers,
  pins,
  enabledCategories,
  onToggleCategory,
  importedPipelineName,
  importedPinsCount,
  onClearImportedLayer,
  onPersistImportedPin,
  selectedPinId,
  onSelectPin,
  draftPin,
  onChangeDraftPin,
  threadReplies,
  loadingReplies,
  windowStartSec,
  windowEndSec,
  onRevealTimestampInWindow,
  onJumpToCollaborate,
  onNotify,
}: WorkbenchAnnotationThreadPanelProps) {
  const {
    user,
    isAdmin,
    signInWithGoogle,
    addDatasetAnnotation,
    deleteDatasetAnnotation,
    addAnnotationReply,
    deleteAnnotationReply,
  } = useFirebase();

  const [streamFilter, setStreamFilter] = useState<string>('ALL');
  const [draftCategory, setDraftCategory] = useState<AnnotationCategory>('Observation');
  const [draftBody, setDraftBody] = useState('');
  const [submittingPin, setSubmittingPin] = useState(false);

  const [replyBody, setReplyBody] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  const filteredPins = useMemo(() => {
    if (streamFilter === 'ALL') return pins;
    return pins.filter((p) => p.dataset.id === streamFilter);
  }, [pins, streamFilter]);

  const activePin = useMemo(
    () => pins.find((p) => p.id === selectedPinId) || null,
    [pins, selectedPinId]
  );

  // Reset stream filter if previously selected stream was removed from workbench
  useEffect(() => {
    if (streamFilter !== 'ALL' && !layers.some((l) => l.dataset.id === streamFilter)) {
      setStreamFilter('ALL');
    }
  }, [layers, streamFilter]);

  const handleSubmitPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftPin) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const targetLayer =
      layers.find((l) => l.dataset.id === draftPin.datasetId) || layers[0];
    if (!targetLayer) return;

    const trimmed = draftBody.trim();
    if (trimmed.length < 2) {
      onNotify('Enter at least 2 characters for the timestamp annotation.', 'error');
      return;
    }

    setSubmittingPin(true);
    try {
      const createdId = await addDatasetAnnotation(
        targetLayer.dataset,
        draftCategory,
        draftPin.timeSec,
        trimmed
      );
      setDraftBody('');
      onChangeDraftPin(null);
      onSelectPin({
        id: createdId,
        datasetId: sanitizeId(targetLayer.dataset.id),
        authorId: user.uid,
        authorName: user.displayName || 'Researcher',
        category: draftCategory,
        timeSec: draftPin.timeSec,
        body: trimmed,
        visibility: 'public',
        createdAtMs: Date.now(),
        dataset: targetLayer.dataset,
        color: targetLayer.color,
        pinNumber: pins.length + 1,
      });
      onNotify(
        `Dropped annotation pin on ${targetLayer.dataset.accession} at t = ${draftPin.timeSec.toFixed(1)}s.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save annotation pin.', 'error');
    } finally {
      setSubmittingPin(false);
    }
  };

  const handleDeletePin = async (pin: WorkbenchPinItem) => {
    try {
      await deleteDatasetAnnotation(pin.dataset.id, pin.id);
      if (selectedPinId === pin.id) onSelectPin(null);
      onNotify(`Removed pin at t = ${pin.timeSec.toFixed(1)}s.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to remove pin.', 'error');
    }
  };

  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePin) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const trimmed = replyBody.trim();
    if (!trimmed) {
      onNotify('Enter a reply before posting to this thread.', 'error');
      return;
    }
    setSubmittingReply(true);
    try {
      await addAnnotationReply(activePin.dataset, activePin, trimmed);
      setReplyBody('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to post thread reply.', 'error');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleDeleteReply = async (reply: AnnotationReply) => {
    if (!activePin) return;
    try {
      await deleteAnnotationReply(activePin.dataset.id, activePin.id, reply.id);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete reply.', 'error');
    }
  };

  return (
    <section
      aria-label="Time-aligned workbench annotations and linked threads"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-blue-600 shrink-0" />
          <h3 className="text-sm font-semibold text-slate-900 whitespace-nowrap">
            Time-Aligned Annotations &amp; Linked Threads
          </h3>
          <span className="text-xs text-slate-300" aria-hidden="true">
            ·
          </span>
          <span className="text-xs font-mono tabular-nums text-slate-600 whitespace-nowrap">
            {pins.length} {pins.length === 1 ? 'pin' : 'pins'} across {layers.length} streams
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Stream Filter Segmented Buttons */}
          <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md overflow-x-auto">
            <button
              type="button"
              onClick={() => setStreamFilter('ALL')}
              className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                streamFilter === 'ALL'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All
            </button>
            {layers.map((layer) => {
              const active = streamFilter === layer.dataset.id;
              return (
                <button
                  key={layer.dataset.id}
                  type="button"
                  onClick={() => setStreamFilter(layer.dataset.id)}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-mono rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-xs shrink-0"
                    style={{ backgroundColor: layer.color }}
                    aria-hidden="true"
                  />
                  {layer.dataset.accession.replace('SATL-', '')}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              if (draftPin) {
                onChangeDraftPin(null);
              } else if (layers[0]) {
                const midSec = Number(((windowStartSec + windowEndSec) / 2).toFixed(1));
                onChangeDraftPin({
                  datasetId:
                    streamFilter !== 'ALL' ? streamFilter : layers[0].dataset.id,
                  timeSec: midSec,
                });
              }
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5" />
            {draftPin ? 'Close Composer' : 'Drop Pin'}
          </button>
        </div>
      </div>

      {/* Annotation Layer Category Toggles & Imported Pipeline Banner */}
      <div className="px-4 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-slate-500 font-medium">Annotation Layers:</span>
          {CATEGORIES.map((cat) => {
            const active = enabledCategories.includes(cat);
            return (
              <button
                key={cat}
                type="button"
                onClick={() => onToggleCategory(cat)}
                className={`px-2 py-0.5 rounded-sm border transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-500 border-slate-200 hover:text-slate-800'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {importedPipelineName && (
          <div className="flex items-center gap-2 text-blue-800">
            <span>
              Pipeline layer: <strong className="font-semibold">{importedPipelineName}</strong>{' '}
              <span className="font-mono tabular-nums">({importedPinsCount} imported)</span>
            </span>
            <button
              type="button"
              onClick={onClearImportedLayer}
              className="text-slate-500 hover:text-slate-900 underline cursor-pointer whitespace-nowrap"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* 2-Column Split: Left Pin Index & Composer | Right Linked User Thread */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        {/* Left Column: Draft Composer + Chronological Pin List */}
        <div className="min-w-0 flex flex-col">
          {/* Inline Drop Pin Composer */}
          {draftPin && (
            <form
              onSubmit={handleSubmitPin}
              className="p-4 bg-blue-50/40 border-b border-slate-200 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" />
                  <span>New Timestamp Pin</span>
                  <span className="text-slate-400 font-normal">·</span>
                  <span className="font-mono tabular-nums text-blue-700">
                    t = {draftPin.timeSec.toFixed(1)} s
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onChangeDraftPin(null)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Cancel new pin"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label
                    htmlFor="wb-pin-stream"
                    className="block text-[11px] font-medium text-slate-600 mb-1"
                  >
                    Physiological Stream
                  </label>
                  <select
                    id="wb-pin-stream"
                    value={draftPin.datasetId}
                    onChange={(e) =>
                      onChangeDraftPin({ ...draftPin, datasetId: e.target.value })
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md font-mono text-slate-900 focus:outline-none focus:border-blue-600"
                  >
                    {layers.map((layer) => (
                      <option key={layer.dataset.id} value={layer.dataset.id}>
                        {layer.dataset.accession} — {layer.dataset.modality}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="wb-pin-time"
                    className="block text-[11px] font-medium text-slate-600 mb-1"
                  >
                    Timestamp (seconds)
                  </label>
                  <input
                    id="wb-pin-time"
                    type="number"
                    min={0}
                    max={120}
                    step={0.5}
                    value={draftPin.timeSec}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val)) {
                        onChangeDraftPin({
                          ...draftPin,
                          timeSec: Math.max(0, Math.min(120, val)),
                        });
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Category selector */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-0.5 bg-slate-200/70 rounded-md">
                {CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setDraftCategory(cat)}
                    className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap truncate cursor-pointer ${
                      draftCategory === cat
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <textarea
                rows={2}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                maxLength={1000}
                placeholder="Document signal inflection, artifact, phase lock, or physiological hypothesis at this timestamp..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 resize-none"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-500">
                  Syncs live to Cloud Firestore &amp; opens linked thread
                </span>
                <button
                  type="submit"
                  disabled={submittingPin}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  {!user ? (
                    <>
                      <LogIn className="w-3.5 h-3.5" />
                      Sign In to Drop Pin
                    </>
                  ) : submittingPin ? (
                    'Pinning...'
                  ) : (
                    <>
                      <MapPin className="w-3.5 h-3.5" />
                      Pin at t = {draftPin.timeSec.toFixed(1)}s
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Chronological Pin Index */}
          {filteredPins.length === 0 ? (
            <div className="p-6 text-xs text-slate-500 space-y-2">
              <p className="font-medium text-slate-800">
                No timestamped pins on the active physiological streams yet.
              </p>
              <p className="leading-relaxed">
                Click any point directly along the waveform canvas above to drop a time-aligned pin and start a linked researcher thread.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
              {filteredPins.map((pin) => {
                const isSelected = activePin?.id === pin.id;
                const inWindow =
                  pin.timeSec >= windowStartSec && pin.timeSec <= windowEndSec;
                return (
                  <button
                    key={pin.id}
                    type="button"
                    onClick={() => onSelectPin(pin)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer flex items-start gap-3 ${
                      isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-sm text-[11px] font-mono font-semibold tabular-nums text-white flex items-center justify-center shrink-0 mt-0.5"
                      style={{ backgroundColor: pin.color }}
                    >
                      {pin.pinNumber}
                    </span>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-mono font-semibold tabular-nums text-slate-900">
                          t = {pin.timeSec.toFixed(1)}s
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-slate-700">
                          {pin.dataset.accession}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-600">{pin.category}</span>
                        {!inWindow && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="text-[11px] text-amber-700 font-medium">
                              outside window
                            </span>
                          </>
                        )}
                      </div>

                      <p className="text-xs text-slate-700 line-clamp-2 leading-relaxed">
                        {pin.body}
                      </p>

                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        {pin.authorName} ·{' '}
                        {new Date(pin.createdAtMs).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                        {pin.isImported && (
                          <span className="text-blue-600 font-sans ml-1.5">· imported</span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Linked User Discussion Thread */}
        <div className="min-w-0 flex flex-col bg-slate-50/40">
          {!activePin ? (
            <div className="p-6 flex-1 flex flex-col justify-center items-start space-y-2 text-xs text-slate-500">
              <div className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                <span>Linked Annotation Thread</span>
              </div>
              <p className="leading-relaxed max-w-md">
                Select any numbered pin marker on the waveform plot or from the chronological index to inspect its full note and collaborate in its dedicated researcher thread.
              </p>
            </div>
          ) : (
            <div className="flex flex-col h-full">
              {/* Parent Pin Dossier Header */}
              <div className="p-4 bg-white border-b border-slate-200 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-5 h-5 rounded-sm text-[11px] font-mono font-semibold tabular-nums text-white flex items-center justify-center shrink-0"
                      style={{ backgroundColor: activePin.color }}
                    >
                      {activePin.pinNumber}
                    </span>
                    <div className="text-xs min-w-0">
                      <span className="font-mono font-semibold tabular-nums text-slate-900">
                        t = {activePin.timeSec.toFixed(1)}s
                      </span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono text-slate-700">
                        {activePin.dataset.accession}
                      </span>
                      <span className="text-slate-300 mx-1.5" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-blue-700 font-medium">{activePin.category}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(activePin.timeSec < windowStartSec ||
                      activePin.timeSec > windowEndSec) && (
                      <button
                        type="button"
                        onClick={() => onRevealTimestampInWindow(activePin.timeSec)}
                        className="text-[11px] font-medium text-amber-700 hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Reveal on plot
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onJumpToCollaborate(activePin.dataset.id, activePin.timeSec)
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap cursor-pointer"
                    >
                      Full View
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                    {user && (user.uid === activePin.authorId || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => void handleDeletePin(activePin)}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Delete annotation pin"
                        aria-label="Delete annotation pin"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <p className="text-xs text-slate-800 leading-relaxed">{activePin.body}</p>

                <div className="text-[11px] text-slate-500">
                  Pinned by <span className="font-medium text-slate-700">{activePin.authorName}</span> ·{' '}
                  {activePin.dataset.modality} ({activePin.dataset.unit}) ·{' '}
                  <span className="font-mono tabular-nums">
                    {new Date(activePin.createdAtMs).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                </div>
              </div>

              {/* Linked Thread Replies List OR Imported Pin Sync Prompt */}
              {activePin.isImported ? (
                <div className="p-4 space-y-3 flex-1">
                  <p className="text-xs text-slate-600 leading-relaxed">
                    This pin was loaded from a shared pipeline JSON file. Save it to Cloud Firestore to enable live collaborative user replies on this timestamp.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onPersistImportedPin(activePin)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    {user ? 'Persist Pin to Cloud Firestore' : 'Sign In & Persist Pin'}
                  </button>
                </div>
              ) : (
                <>
                  <div className="p-4 space-y-3 flex-1 max-h-[240px] overflow-y-auto">
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                      <span>
                        Thread Replies{' '}
                        <span className="font-mono tabular-nums text-slate-400">
                          ({threadReplies.length})
                        </span>
                      </span>
                      {loadingReplies && (
                        <span className="font-normal text-slate-400">Syncing...</span>
                      )}
                    </div>

                    {!loadingReplies && threadReplies.length === 0 ? (
                      <p className="text-xs text-slate-500 leading-relaxed">
                        No follow-up replies on this pin yet. Add a comment below to start a time-linked discussion thread.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {threadReplies.map((reply) => (
                          <div
                            key={reply.id}
                            className="bg-white border border-slate-200 rounded-md px-3 py-2 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <div className="min-w-0 truncate">
                                <span className="font-semibold text-slate-900">
                                  {reply.authorName}
                                </span>
                                <span className="text-slate-300 mx-1.5" aria-hidden="true">
                                  ·
                                </span>
                                <span className="font-mono tabular-nums text-slate-400">
                                  {new Date(reply.createdAtMs).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    hour12: false,
                                  })}
                                </span>
                              </div>
                              {user && (user.uid === reply.authorId || isAdmin) && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteReply(reply)}
                                  className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                                  title="Delete reply"
                                  aria-label="Delete reply"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                            <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-wrap">
                              {reply.body}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Reply Composer */}
                  <form
                    onSubmit={handleSubmitReply}
                    className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={replyBody}
                      onChange={(e) => setReplyBody(e.target.value)}
                      maxLength={1000}
                      placeholder={
                        user
                          ? `Reply to ${activePin.authorName}'s pin at t = ${activePin.timeSec.toFixed(1)}s...`
                          : 'Sign in with Google to post in this thread...'
                      }
                      className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={submittingReply}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {!user ? (
                        <>
                          <LogIn className="w-3.5 h-3.5" />
                          Sign In
                        </>
                      ) : submittingReply ? (
                        'Posting...'
                      ) : (
                        <>
                          <Send className="w-3 h-3" />
                          Reply
                        </>
                      )}
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
