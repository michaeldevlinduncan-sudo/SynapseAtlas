import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  FileJson,
  Layers,
  MapPin,
  MessageSquare,
  Radio,
  RotateCcw,
  Upload,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import {
  applySmoothing,
  computeDomainRadarMetrics,
  normalizeSeries,
  pearsonCorrelation,
} from '../lib/cryptoAndFormats';
import {
  ALL_ANNOTATION_CATEGORIES,
  shiftSeriesByOffset,
  type ParsedPipelineResult,
} from '../lib/workbenchPipeline';
import {
  useWorkbenchAnnotations,
  WorkbenchAnnotationThreadPanel,
  type DraftPinState,
  type WorkbenchPinItem,
} from './WorkbenchAnnotationOverlay';
import { PipelineModal, type PipelineModalMode } from './PipelineModal';
import type {
  AnnotationCategory,
  DatasetAnnotation,
  NormalizationMode,
  ResearchDataset,
  WorkbenchPreset,
} from '../types/synapse';

interface WorkbenchViewProps {
  activeDatasetIds: string[];
  onChangeActiveDatasetIds: (ids: string[]) => void;
  incomingPreset?: WorkbenchPreset | null;
  onJumpToAnnotate: (datasetId: string, timeSec: number) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const TRACE_COLORS = ['#2563EB', '#0891B2', '#D97706', '#059669'];
const RADAR_AXES = ['Sampling', 'Cohort n', 'Cross-Links', 'Volatility', 'Peak Ratio', 'Stability'];

export function WorkbenchView({
  activeDatasetIds,
  onChangeActiveDatasetIds,
  incomingPreset,
  onJumpToAnnotate,
  onNotify,
}: WorkbenchViewProps) {
  const {
    user,
    datasets,
    publicProfile,
    saveCrossDomainStudy,
    addDatasetAnnotation,
    logActivityEvent,
    signInWithGoogle,
  } = useFirebase();

  const [normalization, setNormalization] = useState<NormalizationMode>(
    incomingPreset?.normalization ?? 'zscore'
  );
  const [smoothingWindow, setSmoothingWindow] = useState<number>(
    incomingPreset?.smoothingWindow ?? 3
  );
  const [windowStart, setWindowStart] = useState<number>(incomingPreset?.windowStart ?? 0);
  const [windowEnd, setWindowEnd] = useState<number>(incomingPreset?.windowEnd ?? 47);
  const [globalTimeOffsetSec, setGlobalTimeOffsetSec] = useState<number>(0);
  const [datasetOffsetsSec, setDatasetOffsetsSec] = useState<Record<string, number>>({});
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [lastBroadcastAt, setLastBroadcastAt] = useState<number | null>(null);

  const [showPinOverlay, setShowPinOverlay] = useState<boolean>(true);
  const [enabledCategories, setEnabledCategories] = useState<AnnotationCategory[]>([
    ...ALL_ANNOTATION_CATEGORIES,
  ]);
  const [importedPins, setImportedPins] = useState<DatasetAnnotation[]>([]);
  const [importedPipelineName, setImportedPipelineName] = useState<string | null>(null);
  const [pipelineModalMode, setPipelineModalMode] = useState<PipelineModalMode | null>(null);

  const [selectedPinRef, setSelectedPinRef] = useState<{
    datasetId: string;
    annotationId: string;
  } | null>(null);
  const [draftPin, setDraftPin] = useState<DraftPinState | null>(null);

  const [studyTitle, setStudyTitle] = useState('');
  const [studyHypothesis, setStudyHypothesis] = useState('');
  const [savingStudy, setSavingStudy] = useState(false);

  const lastAppliedPresetRef = useRef<number | null>(incomingPreset?.appliedAtMs ?? null);
  const suppressNextBroadcastRef = useRef<boolean>(false);
  const hasMountedParamsRef = useRef<boolean>(false);
  const prevParamsRef = useRef<{
    normalization: NormalizationMode;
    smoothingWindow: number;
    windowStart: number;
    windowEnd: number;
    layerKey: string;
  } | null>(null);

  // Sync incoming preset clicked from Recent Activity without echoing it back to Firestore
  useEffect(() => {
    if (!incomingPreset) return;
    if (lastAppliedPresetRef.current === incomingPreset.appliedAtMs) return;
    lastAppliedPresetRef.current = incomingPreset.appliedAtMs;
    suppressNextBroadcastRef.current = true;
    if (incomingPreset.normalization) setNormalization(incomingPreset.normalization);
    if (typeof incomingPreset.smoothingWindow === 'number') {
      setSmoothingWindow(incomingPreset.smoothingWindow);
    }
    if (typeof incomingPreset.windowStart === 'number') {
      setWindowStart(incomingPreset.windowStart);
    }
    if (typeof incomingPreset.windowEnd === 'number') {
      setWindowEnd(incomingPreset.windowEnd);
    }
  }, [incomingPreset]);

  const activeDatasets: ResearchDataset[] = useMemo(() => {
    const resolved = activeDatasetIds
      .map((id) => datasets.find((d) => d.id === id))
      .filter((d): d is ResearchDataset => Boolean(d));
    if (resolved.length >= 2) return resolved.slice(0, 4);
    return datasets.slice(0, 3);
  }, [activeDatasetIds, datasets]);

  const activeLayerKey = useMemo(
    () => activeDatasets.map((d) => d.id).join(','),
    [activeDatasets]
  );

  // Debounced real-time broadcast of workbench parameter changes to Cloud Firestore activity stream
  useEffect(() => {
    const currentSnapshot = {
      normalization,
      smoothingWindow,
      windowStart,
      windowEnd,
      layerKey: activeLayerKey,
    };

    if (!hasMountedParamsRef.current) {
      hasMountedParamsRef.current = true;
      prevParamsRef.current = currentSnapshot;
      return;
    }

    if (suppressNextBroadcastRef.current) {
      suppressNextBroadcastRef.current = false;
      prevParamsRef.current = currentSnapshot;
      return;
    }

    const prev = prevParamsRef.current;
    prevParamsRef.current = currentSnapshot;

    if (!user || !user.emailVerified || activeDatasets.length === 0) return;

    const changedParts: string[] = [];
    const normLabel =
      normalization === 'zscore' ? 'Z-Score' : normalization === 'minmax' ? 'Min-Max' : 'Raw';

    if (prev && prev.normalization !== normalization) {
      changedParts.push(`scaling to ${normLabel}`);
    }
    if (prev && prev.smoothingWindow !== smoothingWindow) {
      changedParts.push(`smoothing kernel to ${smoothingWindow} pts`);
    }
    if (prev && (prev.windowStart !== windowStart || prev.windowEnd !== windowEnd)) {
      changedParts.push(`time window to ${(windowStart * 2.5).toFixed(0)}s–${(windowEnd * 2.5).toFixed(0)}s`);
    }
    if (prev && prev.layerKey !== activeLayerKey) {
      changedParts.push(`active layers (${activeDatasets.length} datasets)`);
    }

    if (changedParts.length === 0) return;

    const summary = `Adjusted ${changedParts.join(', ')}`;
    const detail = `${normLabel} · ${smoothingWindow} pts · ${(windowStart * 2.5).toFixed(0)}s–${(windowEnd * 2.5).toFixed(0)}s`;
    const targetLabel = activeDatasets.map((d) => d.accession).join(' + ').slice(0, 160);
    const datasetIds = activeDatasets.map((d) => d.id);
    const targetId = activeDatasets[0].id;

    const timer = window.setTimeout(() => {
      void logActivityEvent({
        eventType: 'workbench_params_updated',
        targetId,
        targetLabel,
        summary,
        detail,
        datasetIds,
        normalization,
        smoothingWindow,
        windowStart,
        windowEnd,
      })
        .then(() => setLastBroadcastAt(Date.now()))
        .catch(() => {
          // Non-blocking activity broadcast
        });
    }, 850);

    return () => window.clearTimeout(timer);
  }, [
    user,
    normalization,
    smoothingWindow,
    windowStart,
    windowEnd,
    activeLayerKey,
    activeDatasets,
    logActivityEvent,
  ]);

  const toggleDatasetLayer = (id: string) => {
    const exists = activeDatasets.some((d) => d.id === id);
    if (exists) {
      if (activeDatasets.length <= 2) {
        onNotify('Cross-domain comparison requires at least 2 active datasets.', 'info');
        return;
      }
      onChangeActiveDatasetIds(activeDatasets.filter((d) => d.id !== id).map((d) => d.id));
    } else {
      if (activeDatasets.length >= 4) {
        onNotify('Maximum of 4 simultaneous signal layers supported in workbench.', 'info');
        return;
      }
      onChangeActiveDatasetIds([...activeDatasets.map((d) => d.id), id]);
    }
  };

  const processedLayers = useMemo(() => {
    const start = Math.max(0, Math.min(windowStart, windowEnd - 5));
    const end = Math.min(47, Math.max(windowEnd, start + 5));
    return activeDatasets.map((ds, idx) => {
      const smoothed = applySmoothing(ds.sampleSeries, smoothingWindow);
      const totalOffsetSec = globalTimeOffsetSec + (datasetOffsetsSec[ds.id] ?? 0);
      const shifted = shiftSeriesByOffset(smoothed, totalOffsetSec, 2.5);
      const sliced = shifted.slice(start, end + 1);
      const normalized = normalizeSeries(sliced, normalization);
      const radar = computeDomainRadarMetrics(ds, sliced);
      return {
        dataset: ds,
        color: TRACE_COLORS[idx % TRACE_COLORS.length],
        rawSlice: sliced,
        values: normalized,
        radar,
        offsetSec: datasetOffsetsSec[ds.id] ?? 0,
      };
    });
  }, [
    activeDatasets,
    normalization,
    smoothingWindow,
    windowStart,
    windowEnd,
    globalTimeOffsetSec,
    datasetOffsetsSec,
  ]);

  const sharedCohort = useMemo(() => {
    if (activeDatasets.length < 2) return false;
    const firstId = activeDatasets[0]?.cohortGroupId?.trim();
    if (!firstId) return false;
    return activeDatasets.every((ds) => ds.cohortGroupId?.trim() === firstId);
  }, [activeDatasets]);

  const correlationMatrix = useMemo(() => {
    if (!sharedCohort) return [];
    return processedLayers.map((row) =>
      processedLayers.map((col) => pearsonCorrelation(row.values, col.values))
    );
  }, [processedLayers, sharedCohort]);

  const strongestCrossPair = useMemo(() => {
    let best = { i: 0, j: 1, r: 0 };
    if (!sharedCohort) return best;
    for (let i = 0; i < correlationMatrix.length; i++) {
      for (let j = i + 1; j < correlationMatrix.length; j++) {
        const r = correlationMatrix[i][j];
        if (Math.abs(r) >= Math.abs(best.r)) {
          best = { i, j, r };
        }
      }
    }
    return best;
  }, [correlationMatrix, sharedCohort]);

  const handleSaveStudy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (studyTitle.trim().length < 3 || studyHypothesis.trim().length < 5) {
      onNotify('Enter a concise study title and cross-domain hypothesis before saving.', 'error');
      return;
    }
    setSavingStudy(true);
    try {
      await saveCrossDomainStudy({
        title: studyTitle,
        hypothesis: studyHypothesis,
        datasetIds: activeDatasets.map((d) => d.id),
        normalization,
        smoothingWindow,
        peakCorrelation: sharedCohort ? strongestCrossPair.r : 0,
        visibility: 'public',
      });
      setStudyTitle('');
      setStudyHypothesis('');
      onNotify('Saved shared cross-domain study to Cloud Firestore.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save study.', 'error');
    } finally {
      setSavingStudy(false);
    }
  };

  // Real-time time-aligned annotations & linked user thread subscription (merged with imported pipeline layers)
  const { pins, allPins, threadReplies, loadingReplies } = useWorkbenchAnnotations(
    processedLayers,
    selectedPinRef,
    importedPins,
    enabledCategories
  );

  const handleToggleAnnotationCategory = (cat: AnnotationCategory) => {
    setEnabledCategories((prev) => {
      if (prev.includes(cat)) {
        if (prev.length === 1) {
          onNotify('Keep at least one annotation layer active, or toggle Pins Overlay Off.', 'info');
          return prev;
        }
        return prev.filter((c) => c !== cat);
      }
      return [...prev, cat];
    });
  };

  const handleImportPipeline = (result: ParsedPipelineResult) => {
    if (!result.valid || !result.spec) return;
    const { spec } = result;
    suppressNextBroadcastRef.current = true;
    onChangeActiveDatasetIds(result.matchedDatasetIds);
    setNormalization(spec.calibration.normalization);
    setSmoothingWindow(spec.calibration.smoothingWindow);
    setWindowStart(spec.calibration.windowStartIdx);
    setWindowEnd(spec.calibration.windowEndIdx);
    setGlobalTimeOffsetSec(spec.calibration.globalTimeOffsetSec);

    const nextOffsets: Record<string, number> = {};
    for (const ds of spec.datasets) {
      if (Math.abs(ds.timeOffsetSec) > 0.01) {
        nextOffsets[ds.id] = ds.timeOffsetSec;
      }
    }
    setDatasetOffsetsSec(nextOffsets);
    setShowPinOverlay(spec.annotationLayers.visible);
    setEnabledCategories(spec.annotationLayers.enabledCategories);
    setImportedPins(result.importedAnnotations);
    setImportedPipelineName(spec.name);
    setSelectedPinRef(null);
    setDraftPin(null);

    onNotify(
      `Imported pipeline "${spec.name}" (${result.matchedDatasetIds.length} datasets, ${result.importedAnnotations.length} pins).`,
      'success'
    );
  };

  const handlePersistImportedPin = async (pin: WorkbenchPinItem) => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    try {
      const createdId = await addDatasetAnnotation(
        pin.dataset,
        pin.category,
        pin.timeSec,
        pin.body
      );
      setImportedPins((prev) => prev.filter((item) => item.id !== pin.id));
      setSelectedPinRef({ datasetId: pin.dataset.id, annotationId: createdId });
      onNotify(`Persisted imported pin at t = ${pin.timeSec.toFixed(1)}s to Cloud Firestore.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to persist imported pin.', 'error');
    }
  };

  // SVG Chart Geometry
  const chartW = 860;
  const chartH = 306;
  const padL = 54;
  const padR = 20;
  const padT = 32;
  const padB = 34;

  const effectiveStart = Math.max(0, Math.min(windowStart, windowEnd - 5));
  const effectiveEnd = Math.min(47, Math.max(windowEnd, effectiveStart + 5));
  const winStartSec = effectiveStart * 2.5;
  const winEndSec = effectiveEnd * 2.5;
  const winSpanSec = Math.max(0.1, winEndSec - winStartSec);

  const allValues = processedLayers.flatMap((l) => l.values);
  const yMin = allValues.length ? Math.min(...allValues) : -1;
  const yMax = allValues.length ? Math.max(...allValues) : 1;
  const ySpan = yMax - yMin || 1;
  const sampleCount = processedLayers[0]?.values.length ?? 0;

  const xAt = (i: number) =>
    padL + (i / Math.max(1, sampleCount - 1)) * (chartW - padL - padR);
  const yAt = (v: number) =>
    chartH - padB - ((v - yMin) / ySpan) * (chartH - padT - padB);
  const xAtTimeSec = (tSec: number) =>
    padL + ((tSec - winStartSec) / winSpanSec) * (chartW - padL - padR);

  const yAtLayerTimeSec = (layerValues: number[], tSec: number): number => {
    if (layerValues.length === 0) return (padT + chartH - padB) / 2;
    const exactIdx = (tSec - winStartSec) / 2.5;
    const clamped = Math.max(0, Math.min(layerValues.length - 1, exactIdx));
    const lo = Math.floor(clamped);
    const hi = Math.min(layerValues.length - 1, Math.ceil(clamped));
    const frac = clamped - lo;
    const interpolated = layerValues[lo] + (layerValues[hi] - layerValues[lo]) * frac;
    return yAt(interpolated);
  };

  const visibleChartPins = useMemo(
    () => pins.filter((p) => p.timeSec >= winStartSec && p.timeSec <= winEndSec),
    [pins, winStartSec, winEndSec]
  );

  const handleSelectPin = (pin: WorkbenchPinItem | null) => {
    if (!pin) {
      setSelectedPinRef(null);
      return;
    }
    setSelectedPinRef({ datasetId: pin.dataset.id, annotationId: pin.id });
    setDraftPin(null);
  };

  const handleRevealTimestampInWindow = (timeSec: number) => {
    const centerIdx = Math.round(timeSec / 2.5);
    const halfSpan = Math.max(6, Math.round((effectiveEnd - effectiveStart) / 2));
    const nextStart = Math.max(0, Math.min(36, centerIdx - halfSpan));
    const nextEnd = Math.min(47, Math.max(nextStart + 6, centerIdx + halfSpan));
    setWindowStart(nextStart);
    setWindowEnd(nextEnd);
  };

  const handleChartPointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (sampleCount < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartW;
    const frac = (relX - padL) / (chartW - padL - padR);
    const idx = Math.max(0, Math.min(sampleCount - 1, Math.round(frac * (sampleCount - 1))));
    setHoverIdx(idx);
  };

  const handleSynchronizedChartClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (sampleCount < 2 || processedLayers.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartW;
    const relY = ((e.clientY - rect.top) / rect.height) * chartH;
    const frac = Math.max(0, Math.min(1, (relX - padL) / (chartW - padL - padR)));
    const clickedSec = Number((winStartSec + frac * winSpanSec).toFixed(1));

    // Snap target dataset to the physiological trace nearest vertically to click Y
    let nearestLayer = processedLayers[0];
    let nearestDist = Number.POSITIVE_INFINITY;
    for (const layer of processedLayers) {
      const ly = yAtLayerTimeSec(layer.values, clickedSec);
      const dist = Math.abs(ly - relY);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearestLayer = layer;
      }
    }

    setShowPinOverlay(true);
    setDraftPin({
      datasetId: nearestLayer.dataset.id,
      timeSec: clickedSec,
    });
  };

  const activeTimeSec = hoverIdx !== null ? Number(((effectiveStart + hoverIdx) * 2.5).toFixed(1)) : null;

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Cross-Domain Multi-Modal Integration Workbench
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Compare physiological, neural, endocrine, biomechanical, and genomic signals. Correlation and phase-coupling views unlock only when datasets share participants and a common time base.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 shrink-0">
          <div>
            <div className="text-xs text-slate-500">Active Systems</div>
            <div className="text-xl font-mono font-semibold tabular-nums text-slate-900">
              {activeDatasets.length}
              <span className="text-xs font-normal text-slate-400 ml-1">/ 4 max</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Peak Coupling (r)</div>
            {sharedCohort ? (
              <div className="text-xl font-mono font-semibold tabular-nums text-blue-700">
                {strongestCrossPair.r >= 0 ? `+${strongestCrossPair.r.toFixed(3)}` : strongestCrossPair.r.toFixed(3)}
              </div>
            ) : (
              <div className="text-sm font-medium text-amber-800 mt-1">
                Comparison only
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
            <button
              type="button"
              onClick={() => setPipelineModalMode('save')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5" />
              Save Current Pipeline
            </button>
            <button
              type="button"
              onClick={() => setPipelineModalMode('import')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Pipeline
            </button>
          </div>
        </div>
      </div>

      {/* Asymmetric Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-6 pt-6 items-start">
        {/* Left Parameter & Layer Rail */}
        <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-5">
          {/* Layer Selector */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-800">Integrated Dataset Layers</span>
              <span className="text-[11px] font-mono text-slate-500">{activeDatasets.length}/4</span>
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
              {datasets.map((ds) => {
                const layerIdx = activeDatasets.findIndex((a) => a.id === ds.id);
                const active = layerIdx >= 0;
                return (
                  <button
                    key={ds.id}
                    type="button"
                    onClick={() => toggleDatasetLayer(ds.id)}
                    className={`w-full text-left p-2 rounded-md border text-xs transition-colors cursor-pointer ${
                      active
                        ? 'bg-white border-slate-300 text-slate-900'
                        : 'bg-transparent border-transparent hover:bg-white/70 text-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0 border"
                          style={{
                            backgroundColor: active ? TRACE_COLORS[layerIdx % TRACE_COLORS.length] : 'transparent',
                            borderColor: active ? TRACE_COLORS[layerIdx % TRACE_COLORS.length] : '#cbd5e1',
                          }}
                        />
                        <span className="font-mono font-medium truncate">{ds.accession}</span>
                      </span>
                      {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5 pl-4">
                      {ds.primaryDomain} · {ds.modality}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Normalization Mode */}
          <div>
            <div className="text-xs font-semibold text-slate-800 mb-1.5">Axis Scaling &amp; Normalization</div>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-md">
              {(
                [
                  { id: 'zscore', label: 'Z-Score' },
                  { id: 'minmax', label: 'Min-Max' },
                  { id: 'raw', label: 'Raw' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setNormalization(m.id)}
                  className={`py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                    normalization === m.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {/* Smoothing Kernel */}
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="smooth-slider" className="font-semibold text-slate-800">
                Smoothing Kernel
              </label>
              <span className="font-mono tabular-nums text-slate-600">{smoothingWindow} pts</span>
            </div>
            <input
              id="smooth-slider"
              type="range"
              min={1}
              max={9}
              step={2}
              value={smoothingWindow}
              onChange={(e) => setSmoothingWindow(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
          </div>

          {/* Time Window Scrubber */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-800">Time Window</span>
              <span className="font-mono tabular-nums text-slate-600">
                {(windowStart * 2.5).toFixed(0)}s – {(windowEnd * 2.5).toFixed(0)}s
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="win-start" className="block text-[11px] text-slate-500">
                  Start index
                </label>
                <input
                  id="win-start"
                  type="range"
                  min={0}
                  max={36}
                  value={windowStart}
                  onChange={(e) => setWindowStart(Math.min(Number(e.target.value), windowEnd - 6))}
                  className="w-full accent-blue-600"
                />
              </div>
              <div>
                <label htmlFor="win-end" className="block text-[11px] text-slate-500">
                  End index
                </label>
                <input
                  id="win-end"
                  type="range"
                  min={10}
                  max={47}
                  value={windowEnd}
                  onChange={(e) => setWindowEnd(Math.max(Number(e.target.value), windowStart + 6))}
                  className="w-full accent-blue-600"
                />
              </div>
            </div>
            {/* Time-Offset Alignment (Global + Per-Stream Lag/Lead Δt) */}
            <div className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="global-offset-slider" className="font-semibold text-slate-800">
                  Time-Offset Alignment (Δt)
                </label>
                <span className="font-mono tabular-nums text-slate-600">
                  {globalTimeOffsetSec >= 0 ? `+${globalTimeOffsetSec.toFixed(1)}` : globalTimeOffsetSec.toFixed(1)}s
                </span>
              </div>
              <input
                id="global-offset-slider"
                type="range"
                min={-30}
                max={30}
                step={2.5}
                value={globalTimeOffsetSec}
                onChange={(e) => setGlobalTimeOffsetSec(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
              <div className="space-y-1.5">
                {processedLayers.map((layer) => {
                  const off = datasetOffsetsSec[layer.dataset.id] ?? 0;
                  return (
                    <div key={layer.dataset.id} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="flex items-center gap-1.5 font-mono text-slate-700 truncate">
                          <span
                            className="w-2 h-2 rounded-xs shrink-0"
                            style={{ backgroundColor: layer.color }}
                            aria-hidden="true"
                          />
                          {layer.dataset.accession.replace('SATL-', '')}
                        </span>
                        <span className="font-mono tabular-nums text-slate-500">
                          {off >= 0 ? `+${off.toFixed(1)}` : off.toFixed(1)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-25}
                        max={25}
                        step={2.5}
                        value={off}
                        aria-label={`Time offset for ${layer.dataset.accession}`}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setDatasetOffsetsSec((prev) => ({
                            ...prev,
                            [layer.dataset.id]: val,
                          }));
                        }}
                        className="w-full accent-blue-600"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setNormalization('zscore');
                setSmoothingWindow(3);
                setWindowStart(0);
                setWindowEnd(47);
                setGlobalTimeOffsetSec(0);
                setDatasetOffsetsSec({});
              }}
              className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset calibration
            </button>
            <div className="pt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
              <Radio className={`w-3 h-3 shrink-0 ${user ? 'text-emerald-600' : 'text-slate-400'}`} />
              <span>
                {user
                  ? lastBroadcastAt
                    ? `Broadcast to Recent Activity at ${new Date(lastBroadcastAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`
                    : 'Parameter edits stream live to Recent Activity'
                  : 'Sign in to broadcast calibration updates'}
              </span>
            </div>
          </div>

          {/* Save Shared Study Form */}
          <form onSubmit={handleSaveStudy} className="pt-4 border-t border-slate-200 space-y-2.5">
            <div className="text-xs font-semibold text-slate-800">Save Cross-Domain Study</div>
            <input
              type="text"
              value={studyTitle}
              onChange={(e) => setStudyTitle(e.target.value)}
              placeholder="Study title (e.g., Fronto-Vagal Coupling)"
              maxLength={160}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
            <textarea
              rows={2}
              value={studyHypothesis}
              onChange={(e) => setStudyHypothesis(e.target.value)}
              placeholder="Document hypothesis & observed phase alignment..."
              maxLength={1500}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600 resize-none"
            />
            <button
              type="submit"
              disabled={savingStudy}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              {!user ? 'Sign In to Save Study' : savingStudy ? 'Persisting Study...' : 'Save to Cloud Firestore'}
            </button>
          </form>
        </aside>

        {/* Main Viewport Stage */}
        <div className="space-y-6 min-w-0">
          {!sharedCohort && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-2.5 text-xs text-amber-900">
              <Layers className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Different people: comparison only, no correlation.</div>
                <p className="text-amber-800 mt-0.5">
                  Selected datasets come from separate participant cohorts ({activeDatasets.map((d) => d.cohortGroupId || d.accession).join(' · ')}). Signals are shown side by side for visual reference only; correlation and phase-coupling views unlock only when datasets share participants and a common time base.
                </p>
              </div>
            </div>
          )}

          {/* Synchronized Multi-Channel Waveform Canvas OR Side-by-Side Comparison */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {sharedCohort
                    ? 'Synchronized Multi-Domain Signal Overlay'
                    : 'Side-by-Side Signal Comparison (Separate Cohorts)'}
                </h2>
                <p className="text-xs text-slate-500">
                  {sharedCohort
                    ? 'Click any timestamp along a waveform to drop an annotation pin, or click a numbered pin to open its user thread.'
                    : 'Different people: comparison only, no correlation. Click any waveform to drop a time-aligned pin on that stream.'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPinOverlay((prev) => !prev)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                    showPinOverlay
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>
                    {showPinOverlay ? 'Pins Overlay On' : 'Pins Overlay Off'}{' '}
                    <span className="font-mono tabular-nums">({pins.length})</span>
                  </span>
                </button>
                {sharedCohort && activeTimeSec !== null && (
                  <div className="text-xs font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 rounded px-2.5 py-1">
                    t = {activeTimeSec.toFixed(1)} s
                  </div>
                )}
              </div>
            </div>

            {sharedCohort ? (
              <>
                {/* Legend */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 mb-3 text-xs">
                  {processedLayers.map((layer) => {
                    const probeVal =
                      hoverIdx !== null ? layer.values[hoverIdx] : layer.values[layer.values.length - 1];
                    const rawVal =
                      hoverIdx !== null ? layer.rawSlice[hoverIdx] : layer.rawSlice[layer.rawSlice.length - 1];
                    return (
                      <div key={layer.dataset.id} className="flex items-center gap-2">
                        <span
                          className="w-3 h-0.5 inline-block"
                          style={{ backgroundColor: layer.color }}
                          aria-hidden="true"
                        />
                        <span className="font-medium text-slate-800">{layer.dataset.accession}</span>
                        <span className="text-slate-500">{layer.dataset.primaryDomain.split(' ')[0]}</span>
                        <span className="font-mono tabular-nums text-slate-900 font-medium">
                          {probeVal !== undefined ? probeVal.toFixed(2) : '—'}
                          {normalization === 'raw' ? ` ${layer.dataset.unit}` : normalization === 'zscore' ? ' σ' : ' norm'}
                        </span>
                        {normalization !== 'raw' && rawVal !== undefined && (
                          <span className="font-mono tabular-nums text-[11px] text-slate-400">
                            ({rawVal.toFixed(2)} {layer.dataset.unit})
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Interactive SVG Plot with Time-Aligned Pin Overlay */}
                <div className="border border-slate-200 rounded-md bg-slate-50/40 overflow-hidden">
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="w-full h-auto block cursor-crosshair select-none"
                    onMouseMove={handleChartPointerMove}
                    onMouseLeave={() => setHoverIdx(null)}
                    onClick={handleSynchronizedChartClick}
                    role="img"
                    aria-label="Synchronized multi-domain scientific waveform overlay with time-aligned annotation pins"
                  >
                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const y = padT + frac * (chartH - padT - padB);
                      const val = yMax - frac * ySpan;
                      return (
                        <g key={frac}>
                          <line x1={padL} y1={y} x2={chartW - padR} y2={y} stroke="#e2e8f0" strokeWidth="1" />
                          <text
                            x={padL - 8}
                            y={y + 3}
                            textAnchor="end"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {val.toFixed(1)}
                          </text>
                        </g>
                      );
                    })}

                    {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                      const idx = Math.round(frac * Math.max(1, sampleCount - 1));
                      const x = xAt(idx);
                      const tSec = ((effectiveStart + idx) * 2.5).toFixed(0);
                      return (
                        <g key={frac}>
                          <line x1={x} y1={padT} x2={x} y2={chartH - padB} stroke="#f1f5f9" strokeWidth="1" />
                          <text
                            x={x}
                            y={chartH - 12}
                            textAnchor="middle"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {tSec}s
                          </text>
                        </g>
                      );
                    })}

                    {processedLayers.map((layer, lIdx) => {
                      const pts = layer.values
                        .map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`)
                        .join(' ');
                      return (
                        <polyline
                          key={layer.dataset.id}
                          fill="none"
                          stroke={layer.color}
                          strokeWidth={lIdx === 0 ? 2.2 : 1.8}
                          strokeDasharray={lIdx === 2 ? '5 3' : undefined}
                          points={pts}
                        />
                      );
                    })}

                    {/* Hover Crosshair */}
                    {hoverIdx !== null && (
                      <g className="pointer-events-none">
                        <line
                          x1={xAt(hoverIdx)}
                          y1={padT}
                          x2={xAt(hoverIdx)}
                          y2={chartH - padB}
                          stroke="#0f172a"
                          strokeWidth="1"
                          strokeDasharray="3 3"
                          opacity="0.55"
                        />
                        {processedLayers.map((layer) => {
                          const val = layer.values[hoverIdx];
                          if (val === undefined) return null;
                          return (
                            <circle
                              key={layer.dataset.id}
                              cx={xAt(hoverIdx)}
                              cy={yAt(val)}
                              r={3.5}
                              fill="#ffffff"
                              stroke={layer.color}
                              strokeWidth="2"
                            />
                          );
                        })}
                      </g>
                    )}

                    {/* Draft Pin Preview Marker */}
                    {draftPin &&
                      draftPin.timeSec >= winStartSec &&
                      draftPin.timeSec <= winEndSec && (() => {
                        const targetLayer =
                          processedLayers.find((l) => l.dataset.id === draftPin.datasetId) ||
                          processedLayers[0];
                        if (!targetLayer) return null;
                        const dx = xAtTimeSec(draftPin.timeSec);
                        const dy = yAtLayerTimeSec(targetLayer.values, draftPin.timeSec);
                        return (
                          <g className="pointer-events-none">
                            <line
                              x1={dx}
                              y1={14}
                              x2={dx}
                              y2={chartH - padB}
                              stroke="#2563EB"
                              strokeWidth="1.5"
                              strokeDasharray="4 2"
                            />
                            <circle
                              cx={dx}
                              cy={dy}
                              r={5}
                              fill="#2563EB"
                              stroke="#ffffff"
                              strokeWidth="2"
                            />
                            <rect
                              x={Math.min(chartW - padR - 54, Math.max(padL, dx - 27))}
                              y={4}
                              width={54}
                              height={16}
                              rx={3}
                              fill="#2563EB"
                            />
                            <text
                              x={Math.min(chartW - padR - 27, Math.max(padL + 27, dx))}
                              y={15}
                              textAnchor="middle"
                              className="fill-white text-[9px] font-mono font-semibold"
                            >
                              +{draftPin.timeSec.toFixed(1)}s
                            </text>
                          </g>
                        );
                      })()}

                    {/* Time-Aligned Collaborative Pin Markers */}
                    {showPinOverlay &&
                      visibleChartPins.map((pin) => {
                        const layer = processedLayers.find((l) => l.dataset.id === pin.dataset.id);
                        if (!layer) return null;
                        const px = xAtTimeSec(pin.timeSec);
                        const py = yAtLayerTimeSec(layer.values, pin.timeSec);
                        const isSelected = selectedPinRef?.annotationId === pin.id;
                        return (
                          <g
                            key={pin.id}
                            role="button"
                            tabIndex={0}
                            aria-label={`Pin ${pin.pinNumber} on ${pin.dataset.accession} at ${pin.timeSec.toFixed(1)} seconds by ${pin.authorName}`}
                            className="cursor-pointer"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectPin(pin);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectPin(pin);
                              }
                            }}
                          >
                            <title>
                              {`#${pin.pinNumber} · t = ${pin.timeSec.toFixed(1)}s · ${pin.dataset.accession} (${pin.category}) — ${pin.authorName}: ${pin.body}`}
                            </title>
                            <line
                              x1={px}
                              y1={20}
                              x2={px}
                              y2={py}
                              stroke={pin.color}
                              strokeWidth={isSelected ? 1.8 : 1.1}
                              strokeDasharray={isSelected ? undefined : '2 2'}
                              opacity={isSelected ? 1 : 0.75}
                            />
                            {isSelected && (
                              <circle
                                cx={px}
                                cy={py}
                                r={8}
                                fill={pin.color}
                                opacity={0.18}
                              />
                            )}
                            <circle
                              cx={px}
                              cy={py}
                              r={isSelected ? 4.5 : 3.5}
                              fill={pin.color}
                              stroke="#ffffff"
                              strokeWidth="1.5"
                            />
                            <rect
                              x={px - 9}
                              y={5}
                              width={18}
                              height={16}
                              rx={3}
                              fill={isSelected ? '#0f172a' : pin.color}
                              stroke="#ffffff"
                              strokeWidth="1.2"
                            />
                            <text
                              x={px}
                              y={16}
                              textAnchor="middle"
                              className="fill-white text-[9px] font-mono font-semibold pointer-events-none"
                            >
                              {pin.pinNumber}
                            </text>
                          </g>
                        );
                      })}
                  </svg>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 mt-3 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-slate-400" />
                    Strongest observed coupling:{' '}
                    <strong className="text-slate-800 font-medium">
                      {activeDatasets[strongestCrossPair.i]?.accession} ↔ {activeDatasets[strongestCrossPair.j]?.accession}
                    </strong>{' '}
                    (r = {strongestCrossPair.r.toFixed(3)})
                  </span>
                  {activeDatasets[0] && (
                    <button
                      type="button"
                      onClick={() => onJumpToAnnotate(activeDatasets[0].id, activeTimeSec ?? 30)}
                      className="inline-flex items-center gap-1 text-blue-600 hover:underline cursor-pointer whitespace-nowrap"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      Open Full Collaborate View
                    </button>
                  )}
                </div>
              </>
            ) : (
              /* Side-by-Side Separate Panels for Non-Shared Cohorts */
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {processedLayers.map((layer) => {
                  const lMin = Math.min(...layer.values);
                  const lMax = Math.max(...layer.values);
                  const lSpan = lMax - lMin || 1;
                  const pts = layer.values
                    .map((v, i) => {
                      const px = 12 + (i / Math.max(1, layer.values.length - 1)) * 316;
                      const py = 104 - ((v - lMin) / lSpan) * 78;
                      return `${px.toFixed(1)},${py.toFixed(1)}`;
                    })
                    .join(' ');
                  const layerPins = visibleChartPins.filter((p) => p.dataset.id === layer.dataset.id);
                  const layerDraft =
                    draftPin &&
                    draftPin.datasetId === layer.dataset.id &&
                    draftPin.timeSec >= winStartSec &&
                    draftPin.timeSec <= winEndSec
                      ? draftPin
                      : null;

                  const xMini = (tSec: number) =>
                    12 + ((tSec - winStartSec) / winSpanSec) * 316;
                  const yMini = (tSec: number) => {
                    if (layer.values.length === 0) return 60;
                    const exactIdx = (tSec - winStartSec) / 2.5;
                    const clamped = Math.max(0, Math.min(layer.values.length - 1, exactIdx));
                    const lo = Math.floor(clamped);
                    const hi = Math.min(layer.values.length - 1, Math.ceil(clamped));
                    const frac = clamped - lo;
                    const v = layer.values[lo] + (layer.values[hi] - layer.values[lo]) * frac;
                    return 104 - ((v - lMin) / lSpan) * 78;
                  };

                  return (
                    <div key={layer.dataset.id} className="border border-slate-200 rounded-md p-3 bg-slate-50/40">
                      <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                        <span className="font-mono font-semibold text-slate-900 truncate">
                          {layer.dataset.accession}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500 shrink-0">
                          n = {layer.dataset.subjectCount} · {layer.dataset.unit}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate mb-2">
                        {layer.dataset.primaryDomain} · {layer.dataset.modality}
                      </div>
                      <svg
                        viewBox="0 0 340 116"
                        className="w-full h-28 block bg-white border border-slate-100 rounded-xs cursor-crosshair select-none"
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const relX = ((e.clientX - rect.left) / rect.width) * 340;
                          const frac = Math.max(0, Math.min(1, (relX - 12) / 316));
                          const clickedSec = Number((winStartSec + frac * winSpanSec).toFixed(1));
                          setShowPinOverlay(true);
                          setDraftPin({ datasetId: layer.dataset.id, timeSec: clickedSec });
                        }}
                      >
                        <polyline fill="none" stroke={layer.color} strokeWidth="2" points={pts} />
                        {layerDraft && (
                          <g className="pointer-events-none">
                            <line
                              x1={xMini(layerDraft.timeSec)}
                              y1={14}
                              x2={xMini(layerDraft.timeSec)}
                              y2={108}
                              stroke="#2563EB"
                              strokeWidth="1.2"
                              strokeDasharray="3 2"
                            />
                            <circle
                              cx={xMini(layerDraft.timeSec)}
                              cy={yMini(layerDraft.timeSec)}
                              r={4}
                              fill="#2563EB"
                              stroke="#ffffff"
                              strokeWidth="1.5"
                            />
                          </g>
                        )}
                        {showPinOverlay &&
                          layerPins.map((pin) => {
                            const px = xMini(pin.timeSec);
                            const py = yMini(pin.timeSec);
                            const isSelected = selectedPinRef?.annotationId === pin.id;
                            return (
                              <g
                                key={pin.id}
                                role="button"
                                className="cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleSelectPin(pin);
                                }}
                              >
                                <title>{`#${pin.pinNumber} · t = ${pin.timeSec.toFixed(1)}s — ${pin.authorName}: ${pin.body}`}</title>
                                <line
                                  x1={px}
                                  y1={16}
                                  x2={px}
                                  y2={py}
                                  stroke={pin.color}
                                  strokeWidth={isSelected ? 1.6 : 1}
                                  strokeDasharray={isSelected ? undefined : '2 2'}
                                />
                                <circle cx={px} cy={py} r={3} fill={pin.color} stroke="#ffffff" strokeWidth="1" />
                                <rect
                                  x={px - 7}
                                  y={3}
                                  width={14}
                                  height={13}
                                  rx={2}
                                  fill={isSelected ? '#0f172a' : pin.color}
                                />
                                <text
                                  x={px}
                                  y={12}
                                  textAnchor="middle"
                                  className="fill-white text-[8px] font-mono font-semibold pointer-events-none"
                                >
                                  {pin.pinNumber}
                                </text>
                              </g>
                            );
                          })}
                      </svg>
                      <div className="flex items-center justify-between mt-2 text-[11px] text-slate-500">
                        <span className="font-mono">
                          {layer.dataset.cohortGroupId || 'Independent cohort'} · {layerPins.length} pins
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftPin({
                              datasetId: layer.dataset.id,
                              timeSec: Number(((winStartSec + winEndSec) / 2).toFixed(1)),
                            })
                          }
                          className="text-blue-600 hover:underline cursor-pointer"
                        >
                          Drop Pin
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Time-Aligned Annotation Index & Linked User Discussion Thread */}
          <WorkbenchAnnotationThreadPanel
            layers={processedLayers}
            pins={pins}
            enabledCategories={enabledCategories}
            onToggleCategory={handleToggleAnnotationCategory}
            importedPipelineName={importedPipelineName}
            importedPinsCount={importedPins.length}
            onClearImportedLayer={() => {
              setImportedPins([]);
              setImportedPipelineName(null);
              onNotify('Cleared imported pipeline annotation layer.', 'info');
            }}
            onPersistImportedPin={handlePersistImportedPin}
            selectedPinId={selectedPinRef?.annotationId ?? null}
            onSelectPin={handleSelectPin}
            draftPin={draftPin}
            onChangeDraftPin={setDraftPin}
            threadReplies={threadReplies}
            loadingReplies={loadingReplies}
            windowStartSec={winStartSec}
            windowEndSec={winEndSec}
            onRevealTimestampInWindow={handleRevealTimestampInWindow}
            onJumpToCollaborate={onJumpToAnnotate}
            onNotify={onNotify}
          />

          {/* Bottom 2-Column Quantitative Panels: Heatmap + Radar */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {/* Pearson Coupling Heatmap (Strictly guarded by sharedCohort) */}
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Cross-Domain Pearson Coupling Matrix
                </h3>
                <span className="text-[11px] font-mono text-slate-500">
                  {sharedCohort ? 'r ∈ [-1.00, +1.00]' : 'Guarded'}
                </span>
              </div>

              {!sharedCohort ? (
                <div className="py-10 px-4 text-center border border-slate-200 rounded-md bg-slate-50">
                  <p className="text-sm font-semibold text-slate-900">
                    Different people: comparison only, no correlation.
                  </p>
                  <p className="text-xs text-slate-600 mt-1.5 max-w-md mx-auto leading-relaxed">
                    Correlating signals measured in different people or across unrelated time bases produces spurious results. Select datasets sharing a common cohort identifier (<span className="font-mono">cohortGroupId</span>) and synchronized time base to compute Pearson coupling.
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full border-separate border-spacing-1 text-xs font-mono tabular-nums">
                      <thead>
                        <tr>
                          <th className="p-1.5 text-left text-slate-400 font-normal">System</th>
                          {processedLayers.map((col) => (
                            <th key={col.dataset.id} className="p-1.5 text-center text-slate-600 font-medium truncate max-w-[96px]">
                              {col.dataset.accession.replace('SATL-', '')}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {processedLayers.map((row, rIdx) => (
                          <tr key={row.dataset.id}>
                            <td className="p-1.5 text-slate-700 font-medium whitespace-nowrap">
                              {row.dataset.accession.replace('SATL-', '')}
                            </td>
                            {processedLayers.map((col, cIdx) => {
                              const r = correlationMatrix[rIdx]?.[cIdx] ?? 0;
                              const bg =
                                rIdx === cIdx
                                  ? '#f1f5f9'
                                  : r >= 0.5
                                  ? '#dbeafe'
                                  : r >= 0.15
                                  ? '#eff6ff'
                                  : r <= -0.5
                                  ? '#fef3c7'
                                  : r <= -0.15
                                  ? '#fffbeb'
                                  : '#f8fafc';
                              const textColor =
                                rIdx === cIdx
                                  ? '#64748b'
                                  : r >= 0.5
                                  ? '#1d4ed8'
                                  : r <= -0.5
                                  ? '#b45309'
                                  : '#334155';
                              return (
                                <td
                                  key={col.dataset.id}
                                  style={{ backgroundColor: bg, color: textColor }}
                                  className="p-2.5 text-center rounded-xs font-semibold border border-slate-200/70"
                                >
                                  {r >= 0 ? `+${r.toFixed(2)}` : r.toFixed(2)}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-3 pt-3 border-t border-slate-100">
                    <span>Amber: Inverse Coupling (-1.0)</span>
                    <span>Slate: Orthogonal (0.0)</span>
                    <span>Cobalt: Positive Coupling (+1.0)</span>
                  </div>
                </>
              )}
            </section>

            {/* Multi-System Radial Calibration Radar Chart */}
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Multi-System Parameter Calibration
                </h3>
                <span className="text-[11px] font-mono text-slate-500">6-Axis Normalized Profile</span>
              </div>

              <div className="flex flex-col sm:flex-row items-center gap-4">
                <RadarChart layers={processedLayers} />
                <div className="space-y-2 text-xs min-w-0 flex-1">
                  {processedLayers.map((layer) => (
                    <div key={layer.dataset.id} className="border-b border-slate-100 pb-2 last:border-b-0">
                      <div className="flex items-center gap-2 font-medium text-slate-900">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: layer.color }}
                        />
                        <span className="font-mono">{layer.dataset.accession}</span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 pl-4">
                        {layer.dataset.primaryDomain} · {layer.dataset.format} · {layer.dataset.samplingRateHz} Hz
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      <PipelineModal
        open={pipelineModalMode !== null}
        initialMode={pipelineModalMode ?? 'save'}
        onClose={() => setPipelineModalMode(null)}
        activeDatasets={activeDatasets}
        allCatalogDatasets={datasets}
        normalization={normalization}
        smoothingWindow={smoothingWindow}
        windowStart={effectiveStart}
        windowEnd={effectiveEnd}
        globalTimeOffsetSec={globalTimeOffsetSec}
        datasetOffsetsSec={datasetOffsetsSec}
        showPinOverlay={showPinOverlay}
        enabledCategories={enabledCategories}
        activePins={allPins.map((p) => ({
          ...p,
          datasetAccession: p.dataset.accession,
        }))}
        exportedBy={publicProfile?.displayName || user?.displayName || 'SynapseAtlas Researcher'}
        onImportPipeline={handleImportPipeline}
        onNotify={onNotify}
      />
    </div>
  );
}

function RadarChart({
  layers,
}: {
  layers: { dataset: ResearchDataset; color: string; radar: number[] }[];
}) {
  const size = 240;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 84;
  const count = RADAR_AXES.length;

  const pointFor = (axisIdx: number, value: number) => {
    const angle = (Math.PI * 2 * axisIdx) / count - Math.PI / 2;
    return {
      x: cx + Math.cos(angle) * radius * value,
      y: cy + Math.sin(angle) * radius * value,
    };
  };

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="w-56 h-56 shrink-0" role="img" aria-label="6-axis scientific calibration radar chart">
      {[0.25, 0.5, 0.75, 1].map((ring) => {
        const pts = RADAR_AXES.map((_, i) => {
          const p = pointFor(i, ring);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        }).join(' ');
        return <polygon key={ring} points={pts} fill="none" stroke="#e2e8f0" strokeWidth="1" />;
      })}

      {RADAR_AXES.map((label, i) => {
        const end = pointFor(i, 1);
        const lbl = pointFor(i, 1.18);
        return (
          <g key={label}>
            <line x1={cx} y1={cy} x2={end.x} y2={end.y} stroke="#cbd5e1" strokeWidth="1" />
            <text
              x={lbl.x}
              y={lbl.y + 3}
              textAnchor="middle"
              className="fill-slate-500 text-[9px] font-mono"
            >
              {label}
            </text>
          </g>
        );
      })}

      {layers.map((layer) => {
        const pts = layer.radar
          .map((val, i) => {
            const p = pointFor(i, Math.max(0.1, val));
            return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
          })
          .join(' ');
        return (
          <polygon
            key={layer.dataset.id}
            points={pts}
            fill={layer.color}
            fillOpacity={0.12}
            stroke={layer.color}
            strokeWidth="1.75"
          />
        );
      })}
    </svg>
  );
}
