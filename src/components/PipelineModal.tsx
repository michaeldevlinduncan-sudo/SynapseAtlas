import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { triggerFileDownload } from '../lib/cryptoAndFormats';
import {
  buildPipelineFilename,
  buildWorkbenchPipelineSpec,
  parseAndValidatePipelineJson,
  type ParsedPipelineResult,
  type WorkbenchPipelineSpec,
} from '../lib/workbenchPipeline';
import type {
  AnnotationCategory,
  DatasetAnnotation,
  NormalizationMode,
  ResearchDataset,
} from '../types/synapse';

export type PipelineModalMode = 'save' | 'import';

interface PipelineModalProps {
  open: boolean;
  initialMode: PipelineModalMode;
  onClose: () => void;
  // Current workbench state for export
  activeDatasets: ResearchDataset[];
  allCatalogDatasets: ResearchDataset[];
  normalization: NormalizationMode;
  smoothingWindow: number;
  windowStart: number;
  windowEnd: number;
  globalTimeOffsetSec: number;
  datasetOffsetsSec: Record<string, number>;
  showPinOverlay: boolean;
  enabledCategories: AnnotationCategory[];
  activePins: (DatasetAnnotation & { datasetAccession?: string })[];
  exportedBy: string;
  // Import apply callback
  onImportPipeline: (result: ParsedPipelineResult) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function PipelineModal({
  open,
  initialMode,
  onClose,
  activeDatasets,
  allCatalogDatasets,
  normalization,
  smoothingWindow,
  windowStart,
  windowEnd,
  globalTimeOffsetSec,
  datasetOffsetsSec,
  showPinOverlay,
  enabledCategories,
  activePins,
  exportedBy,
  onImportPipeline,
  onNotify,
}: PipelineModalProps) {
  const [mode, setMode] = useState<PipelineModalMode>(initialMode);
  const [pipelineName, setPipelineName] = useState('');
  const [pipelineNotes, setPipelineNotes] = useState('');
  const [includePins, setIncludePins] = useState(true);
  const [builtSpec, setBuiltSpec] = useState<WorkbenchPipelineSpec | null>(null);
  const [copied, setCopied] = useState(false);

  const [importText, setImportText] = useState('');
  const [parsedResult, setParsedResult] = useState<ParsedPipelineResult | null>(null);
  const [importFilename, setImportFilename] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    if (!pipelineName) {
      const defaultName = activeDatasets
        .slice(0, 2)
        .map((d) => d.accession.replace('SATL-', ''))
        .join(' + ');
      setPipelineName(defaultName ? `${defaultName} Pipeline` : 'Workbench Pipeline');
    }
    setCopied(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialMode]);

  // Live build & hash the serialized pipeline JSON whenever save options change
  useEffect(() => {
    if (!open || mode !== 'save') return;
    let cancelled = false;
    void buildWorkbenchPipelineSpec({
      name: pipelineName,
      notes: pipelineNotes,
      exportedBy,
      normalization,
      smoothingWindow,
      windowStartIdx: windowStart,
      windowEndIdx: windowEnd,
      globalTimeOffsetSec,
      datasets: activeDatasets,
      datasetOffsetsSec,
      showPinOverlay,
      enabledCategories,
      pins: activePins,
      includePins,
    }).then((spec) => {
      if (!cancelled) setBuiltSpec(spec);
    });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    mode,
    pipelineName,
    pipelineNotes,
    exportedBy,
    normalization,
    smoothingWindow,
    windowStart,
    windowEnd,
    globalTimeOffsetSec,
    activeDatasets,
    datasetOffsetsSec,
    showPinOverlay,
    enabledCategories,
    activePins,
    includePins,
  ]);

  // Live validate pasted or uploaded pipeline JSON
  useEffect(() => {
    if (!open || mode !== 'import') return;
    const trimmed = importText.trim();
    if (!trimmed) {
      setParsedResult(null);
      return;
    }
    let cancelled = false;
    void parseAndValidatePipelineJson(trimmed, allCatalogDatasets).then((res) => {
      if (!cancelled) setParsedResult(res);
    });
    return () => {
      cancelled = true;
    };
  }, [open, mode, importText, allCatalogDatasets]);

  if (!open) return null;

  const serializedJson = builtSpec ? JSON.stringify(builtSpec, null, 2) : '';

  const handleDownloadJson = () => {
    if (!builtSpec || !serializedJson) return;
    const filename = buildPipelineFilename(builtSpec.name);
    triggerFileDownload(filename, serializedJson, 'application/json');
    onNotify(`Saved pipeline JSON (${filename}) ready to share with collaborators.`, 'success');
  };

  const handleCopyJson = async () => {
    if (!serializedJson) return;
    try {
      await navigator.clipboard.writeText(serializedJson);
      setCopied(true);
      onNotify('Copied shareable pipeline JSON to clipboard.', 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Clipboard access blocked. Download the JSON file instead.', 'error');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setImportText(content);
    };
    reader.onerror = () => {
      onNotify('Unable to read the selected JSON file.', 'error');
    };
    reader.readAsText(file);
  };

  const handleApplyImport = () => {
    if (!parsedResult || !parsedResult.valid) return;
    onImportPipeline(parsedResult);
    setImportText('');
    setImportFilename(null);
    setParsedResult(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pipeline-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
          <div className="flex items-center gap-2 min-w-0">
            <FileJson className="w-4 h-4 text-blue-600 shrink-0" />
            <h2 id="pipeline-modal-title" className="text-sm font-semibold text-slate-900 truncate">
              Workbench Pipeline Serialization &amp; Import
            </h2>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
              <button
                type="button"
                onClick={() => setMode('save')}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'save'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Save Pipeline
              </button>
              <button
                type="button"
                onClick={() => setMode('import')}
                className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                  mode === 'import'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Import Pipeline
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 flex-1">
          {mode === 'save' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="pipeline-name"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Pipeline Name
                  </label>
                  <input
                    id="pipeline-name"
                    type="text"
                    value={pipelineName}
                    onChange={(e) => setPipelineName(e.target.value)}
                    maxLength={120}
                    placeholder="e.g., Cortico-Vagal Lag Alignment"
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pipeline-notes"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Protocol Notes (Optional)
                  </label>
                  <input
                    id="pipeline-notes"
                    type="text"
                    value={pipelineNotes}
                    onChange={(e) => setPipelineNotes(e.target.value)}
                    maxLength={600}
                    placeholder="Lag rationale, filter parameters, cohort context..."
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Compact Summary Grid */}
              <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800">Captured Workbench Snapshot</span>
                  {builtSpec?.sha256 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      SHA-256: {builtSpec.sha256.slice(0, 12)}…
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-[11px]">
                  <div>
                    <div className="text-slate-500">Datasets &amp; Per-Stream Δt</div>
                    <div className="mt-1 space-y-0.5 font-mono tabular-nums text-slate-800">
                      {activeDatasets.map((ds) => {
                        const off = datasetOffsetsSec[ds.id] ?? 0;
                        return (
                          <div key={ds.id} className="truncate">
                            {ds.accession} ({off >= 0 ? `+${off.toFixed(1)}` : off.toFixed(1)}s)
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Calibration &amp; Time Offset</div>
                    <div className="mt-1 space-y-0.5 font-mono tabular-nums text-slate-800">
                      <div>Scaling: {normalization}</div>
                      <div>Smoothing: {smoothingWindow} pts</div>
                      <div>
                        Window: {(windowStart * 2.5).toFixed(0)}s–{(windowEnd * 2.5).toFixed(0)}s
                      </div>
                      <div>
                        Global Δt: {globalTimeOffsetSec >= 0 ? `+${globalTimeOffsetSec.toFixed(1)}` : globalTimeOffsetSec.toFixed(1)}s
                      </div>
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Annotation Layers</div>
                    <div className="mt-1 space-y-0.5 text-slate-800">
                      <div>Overlay: {showPinOverlay ? 'Visible' : 'Hidden'}</div>
                      <div>Categories: {enabledCategories.length}/4 active</div>
                      <div className="font-mono tabular-nums">
                        Pins: {includePins ? activePins.length : 0} exported
                      </div>
                    </div>
                  </div>
                </div>

                <label className="pt-2 border-t border-slate-200 flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePins}
                    onChange={(e) => setIncludePins(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>
                    Include <span className="font-mono tabular-nums">{activePins.length}</span> time-aligned annotation pins in exported JSON
                  </span>
                </label>
              </div>

              {/* Serialized JSON Preview */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-semibold text-slate-700">Shareable Pipeline JSON</span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400">
                    {new Blob([serializedJson]).size.toLocaleString()} bytes
                  </span>
                </div>
                <pre className="p-3 bg-slate-900 text-slate-100 rounded-md text-[11px] font-mono overflow-x-auto max-h-56 leading-relaxed">
                  {serializedJson}
                </pre>
              </div>
            </>
          ) : (
            <>
              {/* Import Drop / File Picker */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-md">
                <div className="text-xs text-slate-700">
                  <div className="font-semibold text-slate-900">Load a Collaborator&apos;s Pipeline JSON</div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Select a <span className="font-mono">.json</span> file exported from SynapseAtlas or paste raw JSON below to restore datasets, time-offsets, and annotation layers.
                  </p>
                </div>
                <div className="shrink-0">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".json,application/json"
                    onChange={handleFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Choose JSON File
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="pipeline-import-json" className="text-xs font-semibold text-slate-700">
                    Pipeline JSON Payload
                  </label>
                  {importFilename && (
                    <span className="text-[11px] font-mono text-slate-500">{importFilename}</span>
                  )}
                </div>
                <textarea
                  id="pipeline-import-json"
                  rows={6}
                  value={importText}
                  onChange={(e) => {
                    setImportFilename(null);
                    setImportText(e.target.value);
                  }}
                  placeholder='{"schema": "synapseatlas.workbench-pipeline.v1", ...}'
                  className="w-full p-3 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 resize-y"
                />
              </div>

              {/* Validation & Preview Box */}
              {parsedResult && (
                parsedResult.valid && parsedResult.spec ? (
                  <div className="p-3.5 bg-emerald-50/60 border border-emerald-200 rounded-md space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                        <span>Ready to import: {parsedResult.spec.name}</span>
                      </div>
                      <span
                        className={`text-[11px] font-mono ${
                          parsedResult.checksumStatus === 'verified'
                            ? 'text-emerald-700'
                            : parsedResult.checksumStatus === 'mismatch'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {parsedResult.checksumStatus === 'verified'
                          ? 'SHA-256 verified'
                          : parsedResult.checksumStatus === 'mismatch'
                          ? 'Modified after export'
                          : 'No digest'}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-700 space-y-1">
                      <div>
                        Exported by <span className="font-medium">{parsedResult.spec.exportedBy}</span> ·{' '}
                        <span className="font-mono tabular-nums">
                          {parsedResult.matchedDatasetIds.length} datasets matched
                        </span>{' '}
                        ·{' '}
                        <span className="font-mono tabular-nums">
                          {parsedResult.importedAnnotations.length} annotation pins
                        </span>
                      </div>
                      <div className="font-mono tabular-nums text-slate-600">
                        {parsedResult.spec.datasets
                          .map(
                            (d) =>
                              `${d.accession} (${d.timeOffsetSec >= 0 ? `+${d.timeOffsetSec}` : d.timeOffsetSec}s)`
                          )
                          .join(' · ')}
                      </div>
                      <div className="font-mono tabular-nums text-slate-600">
                        {parsedResult.spec.calibration.normalization} ·{' '}
                        {parsedResult.spec.calibration.smoothingWindow} pts · window{' '}
                        {parsedResult.spec.calibration.windowStartSec}s–
                        {parsedResult.spec.calibration.windowEndSec}s · global Δt{' '}
                        {parsedResult.spec.calibration.globalTimeOffsetSec >= 0
                          ? `+${parsedResult.spec.calibration.globalTimeOffsetSec}`
                          : parsedResult.spec.calibration.globalTimeOffsetSec}
                        s
                      </div>
                      {parsedResult.unmatchedAccessions.length > 0 && (
                        <div className="text-amber-800">
                          Skipped unmatched datasets: {parsedResult.unmatchedAccessions.join(', ')}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-md flex items-start gap-2 text-xs text-rose-900">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{parsedResult.error}</span>
                  </div>
                )
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            Close
          </button>

          {mode === 'save' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyJson()}
                disabled={!builtSpec}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied JSON' : 'Copy JSON'}
              </button>
              <button
                type="button"
                onClick={handleDownloadJson}
                disabled={!builtSpec}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download Pipeline (.json)
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleApplyImport}
              disabled={!parsedResult?.valid}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Load into Workbench
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
