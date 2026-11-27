import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Network,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { FormatValidationResult, ResearchDataset } from '../types/synapse';
import { computeDatasetValidation, type ValidationTier } from '../lib/datasetValidation';
import {
  captureLiveSvgToPngDataUrl,
  generateDatasetSummaryPdf,
  renderFocusedCorrelationCanvas,
  type DatasetReportPlotMode,
  type GeneratedPdfReceipt,
} from '../lib/datasetReportPdf';
import { DOMAIN_PALETTE, extractPhysiologicalMarkers } from '../lib/domainCorrelation';

interface DatasetReportModalProps {
  open: boolean;
  dataset: ResearchDataset | null;
  allDatasets: ResearchDataset[];
  liveGraphInfo: {
    svg: SVGSVGElement | null;
    vizMode: 'network' | 'chord';
    edgeCount: number;
  };
  serverValidation?: FormatValidationResult | null;
  onServerValidationComplete?: (datasetId: string, report: FormatValidationResult) => void;
  onReportDownloaded?: (dataset: ResearchDataset, receipt: GeneratedPdfReceipt) => void;
  onClose: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

function tierTextClass(tier: ValidationTier): string {
  if (tier === 'optimal') return 'text-emerald-700';
  if (tier === 'caution') return 'text-amber-700';
  return 'text-rose-700';
}

export function DatasetReportModal({
  open,
  dataset,
  allDatasets,
  liveGraphInfo,
  serverValidation,
  onServerValidationComplete,
  onReportDownloaded,
  onClose,
  onNotify,
}: DatasetReportModalProps) {
  const hasLiveGraph = Boolean(liveGraphInfo.svg && liveGraphInfo.edgeCount > 0);
  const [plotMode, setPlotMode] = useState<DatasetReportPlotMode>('focused-ego');
  const [includeWaveform, setIncludeWaveform] = useState(true);
  const [includeServerValidation, setIncludeServerValidation] = useState(true);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [runningServerCheck, setRunningServerCheck] = useState(false);
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<GeneratedPdfReceipt | null>(null);

  useEffect(() => {
    if (!open) return;
    setLastReceipt(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    if (!hasLiveGraph && plotMode === 'catalog-graph') {
      setPlotMode('focused-ego');
    }
  }, [open, hasLiveGraph, plotMode]);

  useEffect(() => {
    let cancelled = false;
    if (!open || plotMode !== 'catalog-graph' || !liveGraphInfo.svg) {
      setLivePreviewUrl(null);
      return;
    }
    void captureLiveSvgToPngDataUrl(liveGraphInfo.svg).then((url) => {
      if (!cancelled) setLivePreviewUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [open, plotMode, liveGraphInfo.svg, liveGraphInfo.vizMode, liveGraphInfo.edgeCount]);

  const validation = useMemo(
    () => (dataset ? computeDatasetValidation(dataset) : null),
    [dataset]
  );

  const detectedMarkers = useMemo(
    () => (dataset ? extractPhysiologicalMarkers(dataset) : []),
    [dataset]
  );

  const focusedPlot = useMemo(() => {
    if (!open || !dataset) return { dataUrl: '', neighborEdges: [] };
    return renderFocusedCorrelationCanvas(dataset, allDatasets);
  }, [open, dataset, allDatasets]);

  const datasetById = useMemo(
    () => new Map<string, ResearchDataset>(allDatasets.map((d) => [d.id, d])),
    [allDatasets]
  );

  if (!open || !dataset || !validation) return null;

  const activePreviewUrl =
    plotMode === 'catalog-graph' && livePreviewUrl ? livePreviewUrl : focusedPlot.dataUrl;

  const handleRunServerCheck = async () => {
    setRunningServerCheck(true);
    try {
      const resp = await fetch(`/api/v1/validate/${encodeURIComponent(dataset.format)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accession: dataset.accession,
          title: dataset.title,
          unit: dataset.unit,
          samplingRateHz: dataset.samplingRateHz,
          subjectCount: dataset.subjectCount,
          sampleSeries: dataset.sampleSeries,
          complianceStandard: dataset.complianceStandard,
        }),
      });
      if (!resp.ok) throw new Error('Schema validation request failed.');
      const report = (await resp.json()) as FormatValidationResult;
      onServerValidationComplete?.(dataset.id, report);
      setIncludeServerValidation(true);
      onNotify(
        `Included live ${report.format} schema validation (${report.score}%) in report.`,
        report.valid ? 'success' : 'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to run server validation.', 'error');
    } finally {
      setRunningServerCheck(false);
    }
  };

  const handleGeneratePdf = async () => {
    setGeneratingPdf(true);
    try {
      const receipt = await generateDatasetSummaryPdf(dataset, allDatasets, {
        plotMode,
        includeWaveform,
        includeServerValidation,
        liveSvgElement: plotMode === 'catalog-graph' ? liveGraphInfo.svg : null,
        liveVizMode: liveGraphInfo.vizMode,
        serverValidation: serverValidation ?? null,
      });
      setLastReceipt(receipt);
      onReportDownloaded?.(dataset, receipt);
      onNotify(
        `Generated ${receipt.filename} (${receipt.pageCount} pages · ${(receipt.bytes / 1024).toFixed(1)} KB).`,
        'success'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to generate dataset summary PDF.',
        'error'
      );
    } finally {
      setGeneratingPdf(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dataset-report-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 font-mono">
              <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="text-blue-700 font-semibold">{dataset.accession}</span>
              <span aria-hidden="true">·</span>
              <span>{dataset.format}</span>
              <span aria-hidden="true">·</span>
              <span>{dataset.primaryDomain}</span>
              <span aria-hidden="true">·</span>
              <span>n={dataset.subjectCount}</span>
            </div>
            <h2
              id="dataset-report-modal-title"
              className="text-base font-semibold text-slate-900 mt-1 truncate"
            >
              Dataset Summary PDF Report
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report preview dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Metadata & Title Strip */}
          <div className="space-y-1.5">
            <div className="text-sm font-semibold text-slate-900 leading-snug">{dataset.title}</div>
            <div className="text-xs text-slate-500">
              {dataset.institution} · Lead: {dataset.authorName} · {dataset.modality} ({dataset.unit}) ·{' '}
              {dataset.samplingRateHz} Hz · {dataset.license} · {dataset.complianceStandard}
            </div>
          </div>

          {/* 3-Column Calibrated Validation Score Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">Signal-to-Noise</span>
                <span className={`font-medium ${tierTextClass(validation.snrTier)}`}>
                  {validation.snrLabel}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {validation.snrDb.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-400">dB</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                RMS {validation.signalRms.toFixed(2)} / Noise {validation.noiseRms.toFixed(2)}
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">Missing Values</span>
                <span className={`font-medium ${tierTextClass(validation.missingTier)}`}>
                  {validation.missingLabel}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {validation.missingPct.toFixed(2)}
                </span>
                <span className="text-xs font-mono text-slate-400">%</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {validation.finiteSamples}/{validation.totalSamples} finite · {validation.flatlinePct.toFixed(1)}% flat
              </div>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">Protocol Score</span>
                <span className={`font-medium ${tierTextClass(validation.protocolTier)}`}>
                  {validation.protocolLabel}
                </span>
              </div>
              <div className="mt-1 flex items-baseline gap-1">
                <span className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                  {validation.protocolScorePct}
                </span>
                <span className="text-xs font-mono text-slate-400">%</span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                {validation.passedChecks}/{validation.totalChecks} FAIR criteria passed
              </div>
            </div>
          </div>

          {/* Cross-Domain Correlation Plot Preview */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Network className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                <span>Cross-Domain Correlation Plot Preview</span>
              </div>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setPlotMode('focused-ego')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                    plotMode === 'focused-ego'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Focused Dataset Graph
                </button>
                <button
                  type="button"
                  disabled={!hasLiveGraph}
                  onClick={() => setPlotMode('catalog-graph')}
                  title={
                    hasLiveGraph
                      ? `Capture current ${liveGraphInfo.vizMode === 'chord' ? 'Domain Chord' : 'Dataset Network'} view`
                      : 'Active catalog graph has no visible links to capture'
                  }
                  className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    plotMode === 'catalog-graph'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Active Catalog {liveGraphInfo.vizMode === 'chord' ? 'Chord' : 'Network'}
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              {activePreviewUrl ? (
                <img
                  src={activePreviewUrl}
                  alt={`Cross-domain correlation plot preview for ${dataset.accession}`}
                  className="w-full h-auto block"
                />
              ) : (
                <div className="h-44 flex items-center justify-center text-xs text-slate-500">
                  Rendering correlation plot preview...
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span>
                Detected markers:{' '}
                <span className="text-slate-700 font-medium">
                  {detectedMarkers.length > 0 ? detectedMarkers.join(' · ') : 'General physiological stream'}
                </span>
              </span>
              <span className="font-mono tabular-nums">
                {focusedPlot.neighborEdges.length} peer match
                {focusedPlot.neighborEdges.length === 1 ? '' : 'es'} included in table
              </span>
            </div>

            {focusedPlot.neighborEdges.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 pt-2 border-t border-slate-100 text-[11px]">
                {focusedPlot.neighborEdges.slice(0, 4).map((edge) => {
                  const peerId = edge.sourceId === dataset.id ? edge.targetId : edge.sourceId;
                  const peer = datasetById.get(peerId);
                  if (!peer) return null;
                  return (
                    <div
                      key={edge.id}
                      className="flex items-center justify-between gap-2 py-1 border-b border-slate-100"
                    >
                      <span className="truncate text-slate-700">
                        <span className="font-mono font-medium text-blue-700">{peer.accession}</span>
                        <span className="text-slate-400 mx-1">·</span>
                        <span>{DOMAIN_PALETTE[peer.primaryDomain]?.shortLabel || peer.primaryDomain}</span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                        {edge.score.toFixed(2)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Report Content Options */}
          <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeWaveform}
                  onChange={(e) => setIncludeWaveform(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>Include signal waveform preview</span>
              </label>

              {serverValidation ? (
                <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeServerValidation}
                    onChange={(e) => setIncludeServerValidation(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                  />
                  <span>
                    Include server {serverValidation.format} check ({serverValidation.score}%)
                  </span>
                </label>
              ) : (
                <button
                  type="button"
                  disabled={runningServerCheck}
                  onClick={() => void handleRunServerCheck()}
                  className="inline-flex items-center gap-1.5 text-blue-700 hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {runningServerCheck ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {runningServerCheck
                      ? `Validating ${dataset.format}...`
                      : `Attach live ${dataset.format} schema validation`}
                  </span>
                </button>
              )}
            </div>
          </div>

          {dataset.provenance === 'synthetic-demo' && (
            <div className="bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>
                PDF header explicitly flags this record as <span className="font-mono font-semibold">synthetic-demo</span>.
              </span>
            </div>
          )}

          {lastReceipt && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-md px-3.5 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate font-mono">{lastReceipt.filename}</span>
              </div>
              <span className="font-mono tabular-nums text-emerald-800 shrink-0">
                {lastReceipt.pageCount} pages · {(lastReceipt.bytes / 1024).toFixed(1)} KB
              </span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono">
            <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span>A4 multi-page PDF · Metadata + FAIR scores + correlation plot</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              disabled={generatingPdf}
              onClick={() => void handleGeneratePdf()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {generatingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{generatingPdf ? 'Generating PDF...' : 'Download Summary PDF'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
