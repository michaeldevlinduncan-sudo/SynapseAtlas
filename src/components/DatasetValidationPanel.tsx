import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { FormatValidationResult, ResearchDataset } from '../types/synapse';
import {
  computeCatalogValidationSummary,
  computeDatasetValidation,
  type ValidationTier,
} from '../lib/datasetValidation';

interface DatasetValidationPanelProps {
  activeDataset: ResearchDataset | undefined;
  filteredDatasets: ResearchDataset[];
  onSelectDataset: (datasetId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  onServerReportReady?: (datasetId: string, report: FormatValidationResult) => void;
}

function ValidationStatusText({ tier, label }: { tier: ValidationTier; label: string }) {
  if (tier === 'optimal') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (tier === 'caution') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 whitespace-nowrap">
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

function tierBarFillClass(tier: ValidationTier): string {
  if (tier === 'optimal') return 'bg-emerald-600';
  if (tier === 'caution') return 'bg-amber-500';
  return 'bg-rose-600';
}

function tierArcStroke(tier: ValidationTier): string {
  if (tier === 'optimal') return '#059669';
  if (tier === 'caution') return '#d97706';
  return '#dc2626';
}

export function DatasetValidationPanel({
  activeDataset,
  filteredDatasets,
  onSelectDataset,
  onNotify,
  onServerReportReady,
}: DatasetValidationPanelProps) {
  const [scope, setScope] = useState<'dataset' | 'catalog'>('dataset');
  const [checklistOpen, setChecklistOpen] = useState(false);
  const [validatingServer, setValidatingServer] = useState(false);
  const [serverReportById, setServerReportById] = useState<Record<string, FormatValidationResult>>({});

  const activeMetrics = useMemo(
    () => (activeDataset ? computeDatasetValidation(activeDataset) : null),
    [activeDataset]
  );

  const catalogSummary = useMemo(
    () => computeCatalogValidationSummary(filteredDatasets),
    [filteredDatasets]
  );

  const runServerSchemaValidation = async () => {
    if (!activeDataset) return;
    setValidatingServer(true);
    try {
      const resp = await fetch(`/api/v1/validate/${encodeURIComponent(activeDataset.format)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accession: activeDataset.accession,
          title: activeDataset.title,
          unit: activeDataset.unit,
          samplingRateHz: activeDataset.samplingRateHz,
          subjectCount: activeDataset.subjectCount,
          sampleSeries: activeDataset.sampleSeries,
          complianceStandard: activeDataset.complianceStandard,
        }),
      });
      if (!resp.ok) throw new Error('Schema validation request failed.');
      const report = (await resp.json()) as FormatValidationResult;
      setServerReportById((prev) => ({ ...prev, [activeDataset.id]: report }));
      onServerReportReady?.(activeDataset.id, report);
      setChecklistOpen(true);
      onNotify(
        `Server ${report.format} schema check for ${activeDataset.accession}: ${report.score}% (${report.valid ? 'Passed' : 'Attention required'}).`,
        report.valid ? 'success' : 'info'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to run server validator.', 'error');
    } finally {
      setValidatingServer(false);
    }
  };

  if (!activeDataset && filteredDatasets.length === 0) {
    return null;
  }

  const activeServerReport = activeDataset ? serverReportById[activeDataset.id] : undefined;

  // Radial arc geometry for Protocol Completeness gauge
  const arcRadius = 22;
  const arcCircumference = 2 * Math.PI * arcRadius;
  const protocolPct = activeMetrics?.protocolScorePct ?? 0;
  const arcOffset = arcCircumference * (1 - protocolPct / 100);

  return (
    <section
      aria-label="Data validation summary"
      className="bg-white border border-slate-200 rounded-lg overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">Data Validation Summary</h2>
          <p className="text-xs text-slate-500 mt-0.5 truncate">
            {scope === 'dataset' && activeDataset
              ? `${activeDataset.accession} · ${activeDataset.format} · Signal quality, sample continuity, and protocol completeness`
              : `Aggregate validation across ${catalogSummary.datasetCount} visible catalog dataset${catalogSummary.datasetCount === 1 ? '' : 's'}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/70 rounded-md">
            <button
              type="button"
              onClick={() => setScope('dataset')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                scope === 'dataset'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Selected Dataset
            </button>
            <button
              type="button"
              onClick={() => setScope('catalog')}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                scope === 'catalog'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Catalog Overview ({catalogSummary.datasetCount})
            </button>
          </div>

          {scope === 'dataset' && activeDataset && (
            <button
              type="button"
              disabled={validatingServer}
              onClick={() => void runServerSchemaValidation()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              {validatingServer ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>{validatingServer ? 'Validating...' : `Validate ${activeDataset.format}`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Mode 1: Selected Dataset Calibrated Indicators */}
      {scope === 'dataset' && activeMetrics && (
        <div>
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-slate-200">
            {/* 1. Signal-to-Noise Ratio (SNR) */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Signal-to-Noise Ratio</span>
                <ValidationStatusText tier={activeMetrics.snrTier} label={activeMetrics.snrLabel} />
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {activeMetrics.snrDb.toFixed(1)}
                </span>
                <span className="text-xs font-mono text-slate-400">dB</span>
              </div>

              {/* Calibrated SNR Scale Bar (0 - 35 dB) */}
              <div className="space-y-1">
                <div
                  className="relative h-2 bg-slate-100 rounded-sm overflow-hidden"
                  role="meter"
                  aria-label="Signal-to-noise ratio in decibels"
                  aria-valuemin={0}
                  aria-valuemax={35}
                  aria-valuenow={Number(activeMetrics.snrDb.toFixed(1))}
                >
                  <div
                    className={`h-full transition-all duration-150 ${tierBarFillClass(activeMetrics.snrTier)}`}
                    style={{ width: `${activeMetrics.snrNormalizedPct.toFixed(1)}%` }}
                  />
                  {/* Threshold tick at 10 dB and 18 dB */}
                  <span
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 w-px bg-slate-300"
                    style={{ left: `${(10 / 35) * 100}%` }}
                  />
                  <span
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 w-px bg-slate-400"
                    style={{ left: `${(18 / 35) * 100}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
                  <span>0 dB</span>
                  <span>10</span>
                  <span>18</span>
                  <span>35+ dB</span>
                </div>
              </div>

              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                Signal RMS {activeMetrics.signalRms.toFixed(2)} · Noise RMS {activeMetrics.noiseRms.toFixed(2)}
              </div>
            </div>

            {/* 2. Missing Value Percentage */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Missing Values</span>
                <ValidationStatusText
                  tier={activeMetrics.missingTier}
                  label={activeMetrics.missingLabel}
                />
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {activeMetrics.missingPct.toFixed(2)}
                </span>
                <span className="text-xs font-mono text-slate-400">%</span>
              </div>

              {/* Per-Sample Continuity Barcode Strip */}
              <div className="space-y-1">
                <div
                  className="flex items-center gap-[1px] h-2 bg-slate-100 rounded-sm overflow-hidden"
                  role="img"
                  aria-label={`Sample continuity strip: ${activeMetrics.finiteSamples} of ${activeMetrics.totalSamples} finite samples`}
                >
                  {activeMetrics.sampleStatus.map((status, idx) => (
                    <span
                      key={idx}
                      className={`flex-1 h-full ${
                        status === 'valid'
                          ? 'bg-emerald-600'
                          : status === 'flatline'
                          ? 'bg-amber-400'
                          : 'bg-rose-600'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Valid continuity</span>
                  <span className="font-mono tabular-nums">
                    {activeMetrics.finiteSamples}/{activeMetrics.totalSamples} finite
                  </span>
                </div>
              </div>

              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {activeMetrics.missingCount} NaN/null · {activeMetrics.flatlinePct.toFixed(1)}% flatline plateaus
              </div>
            </div>

            {/* 3. Protocol Completeness Score */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Protocol Completeness</span>
                <ValidationStatusText
                  tier={activeMetrics.protocolTier}
                  label={activeMetrics.protocolLabel}
                />
              </div>

              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                      {activeMetrics.protocolScorePct}
                    </span>
                    <span className="text-xs font-mono text-slate-400">%</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                    {activeMetrics.passedChecks}/{activeMetrics.totalChecks} FAIR criteria passed
                  </div>
                </div>

                {/* Calibrated Radial Gauge */}
                <svg
                  width="56"
                  height="56"
                  viewBox="0 0 56 56"
                  className="shrink-0"
                  role="img"
                  aria-label={`Protocol completeness ${activeMetrics.protocolScorePct} percent`}
                >
                  <circle
                    cx="28"
                    cy="28"
                    r={arcRadius}
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth="4.5"
                  />
                  <circle
                    cx="28"
                    cy="28"
                    r={arcRadius}
                    fill="none"
                    stroke={tierArcStroke(activeMetrics.protocolTier)}
                    strokeWidth="4.5"
                    strokeLinecap="round"
                    strokeDasharray={arcCircumference}
                    strokeDashoffset={arcOffset}
                    transform="rotate(-90 28 28)"
                  />
                  <text
                    x="28"
                    y="31"
                    textAnchor="middle"
                    className="fill-slate-800 font-mono text-[11px] font-semibold"
                  >
                    {activeMetrics.passedChecks}/{activeMetrics.totalChecks}
                  </text>
                </svg>
              </div>

              <button
                type="button"
                onClick={() => setChecklistOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline cursor-pointer"
              >
                {checklistOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <span>
                  {checklistOpen ? 'Hide criteria breakdown' : 'Inspect protocol criteria'}
                </span>
              </button>
            </div>
          </div>

          {/* Expandable Protocol & Server Schema Checklist */}
          {checklistOpen && (
            <div className="px-5 py-4 border-t border-slate-200 bg-slate-50/50 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-2 text-xs">
                {activeMetrics.checks.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-3 py-1.5 border-b border-slate-200/70"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {item.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <span className="font-medium text-slate-800">{item.label}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 text-right truncate max-w-[190px]">
                      {item.detail}
                    </span>
                  </div>
                ))}
              </div>

              {activeServerReport && (
                <div className="pt-3 border-t border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900">
                      Live Server {activeServerReport.format} Schema Validation
                    </span>
                    <span className="font-mono tabular-nums text-slate-700">
                      Score: {activeServerReport.score}% ·{' '}
                      {activeServerReport.valid ? 'All schema checks passed' : 'Review failed checks'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5 text-xs">
                    {activeServerReport.checks.map((chk) => (
                      <div key={chk.rule} className="flex items-start gap-2 py-1">
                        {chk.passed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <span className="font-medium text-slate-800">{chk.rule}: </span>
                          <span className="text-slate-600">{chk.detail}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Mode 2: Filtered Catalog Aggregate & Per-Dataset Matrix */}
      {scope === 'catalog' && (
        <div>
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-b border-slate-200 text-xs">
            <div className="p-4">
              <div className="text-slate-500">Mean SNR</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {catalogSummary.meanSnrDb.toFixed(1)}
                <span className="text-xs font-normal text-slate-400 ml-1">dB</span>
              </div>
            </div>
            <div className="p-4">
              <div className="text-slate-500">Mean Missing</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {catalogSummary.meanMissingPct.toFixed(2)}
                <span className="text-xs font-normal text-slate-400 ml-1">%</span>
              </div>
            </div>
            <div className="p-4">
              <div className="text-slate-500">Mean Protocol Score</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {catalogSummary.meanProtocolScorePct.toFixed(0)}
                <span className="text-xs font-normal text-slate-400 ml-1">%</span>
              </div>
            </div>
            <div className="p-4">
              <div className="text-slate-500">All-Optimal Datasets</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {catalogSummary.allOptimalCount}
                <span className="text-xs font-normal text-slate-400 ml-1">
                  / {catalogSummary.datasetCount}
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500">
                  <th className="py-2 pl-5 pr-3 whitespace-nowrap">Accession</th>
                  <th className="py-2 px-3 whitespace-nowrap">SNR (dB)</th>
                  <th className="py-2 px-3 whitespace-nowrap">Missing (%)</th>
                  <th className="py-2 pl-3 pr-5 whitespace-nowrap">Protocol Completeness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {catalogSummary.items.map((item) => {
                  const isCurrent = activeDataset?.id === item.datasetId;
                  return (
                    <tr
                      key={item.datasetId}
                      onClick={() => {
                        onSelectDataset(item.datasetId);
                        setScope('dataset');
                      }}
                      className={`cursor-pointer transition-colors ${
                        isCurrent ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                        <span className="font-mono font-medium text-blue-700">{item.accession}</span>
                        <span className="text-slate-400 ml-2 font-mono text-[11px]">{item.format}</span>
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <div className="w-16 h-1.5 bg-slate-200 rounded-sm overflow-hidden">
                            <div
                              className={`h-full ${tierBarFillClass(item.snrTier)}`}
                              style={{ width: `${item.snrNormalizedPct.toFixed(0)}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-800">
                            {item.snrDb.toFixed(1)} dB
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap">
                        <span
                          className={
                            item.missingTier === 'optimal'
                              ? 'text-emerald-700'
                              : item.missingTier === 'caution'
                              ? 'text-amber-700'
                              : 'text-rose-700'
                          }
                        >
                          {item.missingPct.toFixed(2)}%
                        </span>
                      </td>
                      <td className="py-2.5 pl-3 pr-5 whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <div className="w-20 h-1.5 bg-slate-200 rounded-sm overflow-hidden">
                            <div
                              className={`h-full ${tierBarFillClass(item.protocolTier)}`}
                              style={{ width: `${item.protocolScorePct}%` }}
                            />
                          </div>
                          <span className="font-mono tabular-nums text-slate-800">
                            {item.protocolScorePct}%
                          </span>
                          <span className="text-slate-400 font-mono text-[11px]">
                            ({item.passedChecks}/{item.totalChecks})
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
