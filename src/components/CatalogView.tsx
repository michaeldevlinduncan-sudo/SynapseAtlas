import { useCallback, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Layers,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MessageSquare,
  Quote,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import {
  ALL_DOMAINS,
  ALL_FORMATS,
  type ComplianceStandard,
  type FormatValidationResult,
  type ResearchDataset,
  type ScientificDomain,
  type StandardizedFormat,
  type WorkbenchPreset,
} from '../types/synapse';
import { computeSha256Hex, serializeDatasetFormat, triggerFileDownload } from '../lib/cryptoAndFormats';
import { generateDatasetSummaryPdf, type GeneratedPdfReceipt } from '../lib/datasetReportPdf';
import { DatasetValidationPanel } from './DatasetValidationPanel';
import { CiteDatasetModal } from './CiteDatasetModal';
import { DatasetReportModal } from './DatasetReportModal';
import { RecentActivityPanel } from './RecentActivityPanel';
import { DomainCorrelationWidget } from './DomainCorrelationWidget';

interface CatalogViewProps {
  selectedDatasetId: string;
  onSelectDataset: (datasetId: string) => void;
  onOpenInWorkbench: (datasetId: string) => void;
  onApplyWorkbenchPreset: (preset: WorkbenchPreset) => void;
  onOpenInCollaborate: (datasetId: string, timeSec?: number) => void;
  onOpenCollaborateStudies: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  queryText: string;
  onQueryTextChange: (value: string) => void;
  selectedDomains: ScientificDomain[];
  onSelectedDomainsChange: (domains: ScientificDomain[]) => void;
}

type SortKey = 'accession' | 'subjectCount' | 'samplingRateHz' | 'updatedAtMs';

export function CatalogView({
  selectedDatasetId,
  onSelectDataset,
  onOpenInWorkbench,
  onApplyWorkbenchPreset,
  onOpenInCollaborate,
  onOpenCollaborateStudies,
  onNotify,
  queryText,
  onQueryTextChange,
  selectedDomains,
  onSelectedDomainsChange,
}: CatalogViewProps) {
  const {
    user,
    isAdmin,
    datasets,
    publicProfile,
    signInWithGoogle,
    signOutUser,
    deleteDataset,
    logAuditEvent,
  } = useFirebase();

  const [selectedFormat, setSelectedFormat] = useState<StandardizedFormat | 'ALL'>('ALL');
  const [selectedCompliance, setSelectedCompliance] = useState<ComplianceStandard | 'ALL'>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('updatedAtMs');
  const [sortAsc, setSortAsc] = useState(false);

  const [inspectorTab, setInspectorTab] = useState<'overview' | 'manifest' | 'export'>('overview');
  const [exportFormat, setExportFormat] = useState<StandardizedFormat>('BIDS');
  const [citeOpen, setCiteOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [generatingQuickPdf, setGeneratingQuickPdf] = useState(false);
  const [liveGraphInfo, setLiveGraphInfo] = useState<{
    svg: SVGSVGElement | null;
    vizMode: 'network' | 'chord';
    edgeCount: number;
  }>({ svg: null, vizMode: 'network', edgeCount: 0 });
  const [serverReportsById, setServerReportsById] = useState<
    Record<string, FormatValidationResult>
  >({});
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [verifiedMap, setVerifiedMap] = useState<
    Record<string, { computedSha256: string; verified: boolean; verifiedAt: string }>
  >({});
  const [downloadReceipts, setDownloadReceipts] = useState<
    Record<
      string,
      {
        filename: string;
        format: StandardizedFormat;
        bytes: number;
        canonicalSha256: string;
        fileSha256: string;
        verified: boolean;
        verifiedAt: string;
        error?: string;
      }
    >
  >({});

  const toggleDomain = (domain: ScientificDomain) => {
    onSelectedDomainsChange(
      selectedDomains.includes(domain)
        ? selectedDomains.filter((d) => d !== domain)
        : [...selectedDomains, domain]
    );
  };

  const resetFilters = () => {
    onQueryTextChange('');
    onSelectedDomainsChange([]);
    setSelectedFormat('ALL');
    setSelectedCompliance('ALL');
  };

  const filteredDatasets = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = datasets.filter((ds) => {
      if (selectedDomains.length > 0) {
        const matchesDomain =
          selectedDomains.includes(ds.primaryDomain) ||
          ds.linkedDomains.some((d) => selectedDomains.includes(d));
        if (!matchesDomain) return false;
      }
      if (selectedFormat !== 'ALL' && ds.format !== selectedFormat) return false;
      if (selectedCompliance !== 'ALL' && ds.complianceStandard !== selectedCompliance) return false;
      if (q) {
        const hay = `${ds.accession} ${ds.title} ${ds.summary} ${ds.modality} ${ds.primaryDomain} ${ds.linkedDomains.join(' ')} ${ds.institution} ${ds.authorName} ${ds.format}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      const av = a[sortKey];
      const bv = b[sortKey];
      if (typeof av === 'string' && typeof bv === 'string') {
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      return sortAsc ? Number(av) - Number(bv) : Number(bv) - Number(av);
    });
  }, [datasets, queryText, selectedDomains, selectedFormat, selectedCompliance, sortKey, sortAsc]);

  const activeDataset: ResearchDataset | undefined =
    datasets.find((d) => d.id === selectedDatasetId) || filteredDatasets[0] || datasets[0];

  const domainCounts = useMemo(() => {
    const counts = new Map<ScientificDomain, number>();
    for (const d of ALL_DOMAINS) counts.set(d, 0);
    for (const ds of datasets) {
      counts.set(ds.primaryDomain, (counts.get(ds.primaryDomain) || 0) + 1);
    }
    return counts;
  }, [datasets]);

  const totalSubjects = useMemo(
    () => datasets.reduce((acc, d) => acc + d.subjectCount, 0),
    [datasets]
  );

  const totalCrossLinks = useMemo(
    () => datasets.reduce((acc, d) => acc + d.linkedDomains.length, 0),
    [datasets]
  );

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
  };

  const verifyDatasetOnServer = async (dataset: ResearchDataset) => {
    const resp = await fetch('/api/v1/integrity/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accession: dataset.accession,
        expectedSha256: dataset.sha256,
        payload: {
          accession: dataset.accession,
          title: dataset.title,
          format: dataset.format,
          samplingRateHz: dataset.samplingRateHz,
          subjectCount: dataset.subjectCount,
          sampleSeries: dataset.sampleSeries,
        },
      }),
    });
    if (!resp.ok) throw new Error('Integrity verification request failed.');
    return (await resp.json()) as {
      computedSha256: string;
      verified: boolean;
      verifiedAt: string;
    };
  };

  const handleVerifiedDownload = async (
    dataset: ResearchDataset,
    targetFmt: StandardizedFormat = dataset.format
  ) => {
    setDownloadingId(dataset.id);
    try {
      // Step 1: Automated server-side canonical SHA-256 integrity verification
      const verification = await verifyDatasetOnServer(dataset);
      setVerifiedMap((prev) => ({ ...prev, [dataset.id]: verification }));

      if (!verification.verified) {
        setDownloadReceipts((prev) => ({
          ...prev,
          [dataset.id]: {
            filename: '',
            format: targetFmt,
            bytes: 0,
            canonicalSha256: verification.computedSha256,
            fileSha256: '',
            verified: false,
            verifiedAt: verification.verifiedAt,
            error: 'SHA-256 checksum mismatch detected. Download aborted for data integrity.',
          },
        }));
        onNotify(`Checksum verification failed for ${dataset.accession}. Download aborted.`, 'error');
        return;
      }

      // Step 2: Serialize in requested / original standard format & hash exact output bytes
      const exported = serializeDatasetFormat(dataset, targetFmt);
      const fileSha256 = await computeSha256Hex(exported.content);
      const bytes = new Blob([exported.content]).size;

      // Step 3: Trigger standardized dataset download
      triggerFileDownload(exported.filename, exported.content, exported.mimeType);

      setDownloadReceipts((prev) => ({
        ...prev,
        [dataset.id]: {
          filename: exported.filename,
          format: targetFmt,
          bytes,
          canonicalSha256: verification.computedSha256,
          fileSha256,
          verified: true,
          verifiedAt: verification.verifiedAt,
        },
      }));

      onNotify(
        `Checksum verified and downloaded ${dataset.accession} in ${targetFmt} (${exported.filename}).`,
        'success'
      );

      // Step 4: Append immutable audit log when authenticated
      if (user && user.emailVerified) {
        try {
          await logAuditEvent(
            'FORMAT_EXPORTED',
            dataset.accession,
            `Verified SHA-256 and exported ${targetFmt} dataset (${exported.filename}, ${bytes} B)`,
            fileSha256
          );
        } catch {
          // Non-blocking audit log
        }
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Automated checksum verification failed.',
        'error'
      );
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadChecksumSidecar = (dataset: ResearchDataset) => {
    const receipt = downloadReceipts[dataset.id];
    if (!receipt || !receipt.verified) return;
    const content = [
      `${receipt.fileSha256}  ${receipt.filename}`,
      `# Canonical-Dataset-SHA256: ${receipt.canonicalSha256}`,
      `# Accession: ${dataset.accession} | Format: ${receipt.format} | Verified-At: ${receipt.verifiedAt}`,
    ].join('\n');
    triggerFileDownload(`${receipt.filename}.sha256`, content, 'text/plain');
    onNotify(`Downloaded SHA-256 checksum sidecar for ${receipt.filename}.`, 'info');
  };

  const handleVerifyChecksum = async (dataset: ResearchDataset) => {
    setVerifyingId(dataset.id);
    try {
      const data = await verifyDatasetOnServer(dataset);
      setVerifiedMap((prev) => ({ ...prev, [dataset.id]: data }));
      onNotify(`SHA-256 cryptographic integrity verified for ${dataset.accession}.`, 'success');
      if (user && user.emailVerified) {
        await logAuditEvent(
          'CHECKSUM_VERIFIED',
          dataset.accession,
          `Verified canonical SHA-256 digest via server endpoint (${data.computedSha256.slice(0, 12)}...)`,
          data.computedSha256
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Verification error', 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleDeleteOwned = async (dataset: ResearchDataset) => {
    try {
      await deleteDataset(dataset.id);
      onNotify(`Removed dataset ${dataset.accession} from Cloud Firestore.`, 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete dataset.', 'error');
    }
  };

  const handleSvgReady = useCallback(
    (info: { svg: SVGSVGElement | null; vizMode: 'network' | 'chord'; edgeCount: number }) => {
      setLiveGraphInfo(info);
    },
    []
  );

  const handleServerReportReady = useCallback((datasetId: string, report: FormatValidationResult) => {
    setServerReportsById((prev) => ({ ...prev, [datasetId]: report }));
  }, []);

  const handlePdfAuditLog = useCallback(
    (dataset: ResearchDataset, receipt: GeneratedPdfReceipt) => {
      if (user && user.emailVerified) {
        void logAuditEvent(
          'FORMAT_EXPORTED',
          dataset.accession,
          `Exported summary PDF report (${receipt.filename}, ${receipt.pageCount} pages, ${receipt.bytes} B)`,
          dataset.sha256
        ).catch(() => {
          // Non-blocking audit log
        });
      }
    },
    [user, logAuditEvent]
  );

  const handleQuickSummaryPdf = async (dataset: ResearchDataset) => {
    setGeneratingQuickPdf(true);
    try {
      const receipt = await generateDatasetSummaryPdf(dataset, datasets, {
        plotMode: liveGraphInfo.svg && liveGraphInfo.edgeCount > 0 ? 'catalog-graph' : 'focused-ego',
        includeWaveform: true,
        includeServerValidation: true,
        liveSvgElement: liveGraphInfo.svg,
        liveVizMode: liveGraphInfo.vizMode,
        serverValidation: serverReportsById[dataset.id] ?? null,
      });
      handlePdfAuditLog(dataset, receipt);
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
      setGeneratingQuickPdf(false);
    }
  };

  const previewManifest = useMemo(() => {
    if (!activeDataset) return '';
    return serializeDatasetFormat(activeDataset, exportFormat).content;
  }, [activeDataset, exportFormat]);

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6">
      {/* Repository Header & 4-Column Quantitative Strip */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Interdisciplinary Open-Source Research Repository
          </h1>
          <p className="text-sm text-slate-600 mt-1 max-w-3xl">
            FAIR-compliant Physiology, Neuroscience, and multi-system biological datasets standardized in BIDS, NWB, EDF+, WFDB, and C3D for cross-domain coupling analysis.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 shrink-0">
          <div>
            <div className="text-xs text-slate-500">Datasets</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {datasets.length}
              <span className="text-xs font-normal text-slate-400 ml-1">records</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Total Cohort</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {totalSubjects.toLocaleString()}
              <span className="text-xs font-normal text-slate-400 ml-1">n</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Cross-Links</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              {totalCrossLinks}
              <span className="text-xs font-normal text-slate-400 ml-1">edges</span>
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Standards</div>
            <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
              6<span className="text-xs font-normal text-slate-400 ml-1">schemas</span>
            </div>
          </div>
        </div>
      </div>

      {/* Asymmetric Split Console */}
      <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-6 pt-6 items-start">
        {/* Left Faceted Filter Rail */}
        <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-5">
          {/* Search */}
          <div>
            <label htmlFor="catalog-search" className="block text-xs font-semibold text-slate-700 mb-1.5">
              Search Repository
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="catalog-search"
                type="text"
                value={queryText}
                onChange={(e) => onQueryTextChange(e.target.value)}
                placeholder="Accession, modality, domain..."
                className="w-full pl-8 pr-3 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
              />
            </div>
          </div>

          {/* Domain Checklist */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-slate-700">Scientific Domains</span>
              {selectedDomains.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSelectedDomainsChange([])}
                  className="text-xs text-blue-600 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {ALL_DOMAINS.map((domain) => {
                const checked = selectedDomains.includes(domain);
                return (
                  <label
                    key={domain}
                    className="flex items-center justify-between gap-2 py-1 text-xs text-slate-700 hover:text-slate-900 cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDomain(domain)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                      />
                      <span className="truncate">{domain}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-400 shrink-0">
                      {domainCounts.get(domain) ?? 0}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* Format Segmented Filter */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2">Standardized Format</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['ALL', ...ALL_FORMATS] as const).map((fmt) => {
                const active = selectedFormat === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setSelectedFormat(fmt)}
                    className={`px-2.5 py-1.5 text-xs font-mono rounded-md border text-left transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    {fmt === 'ALL' ? 'All Formats' : fmt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Compliance Filter */}
          <div>
            <label htmlFor="compliance-filter" className="block text-xs font-semibold text-slate-700 mb-1.5">
              De-Identification Attestation
            </label>
            <select
              id="compliance-filter"
              value={selectedCompliance}
              onChange={(e) => setSelectedCompliance(e.target.value as ComplianceStandard | 'ALL')}
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
            >
              <option value="ALL">All Attestations</option>
              <option value="Dual HIPAA/GDPR">Dual Safe Harbor / Art. 89</option>
              <option value="HIPAA Safe Harbor">Safe Harbor Attested</option>
              <option value="GDPR Pseudonymized">Pseudonymized Attested</option>
            </select>
            <p className="text-[11px] text-slate-500 mt-1.5 leading-snug">
              De-identified data only; publishers attest. Generated seed entries are labelled synthetic-demo.
            </p>
          </div>

          {(queryText || selectedDomains.length > 0 || selectedFormat !== 'ALL' || selectedCompliance !== 'ALL') && (
            <button
              type="button"
              onClick={resetFilters}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset All Filters
            </button>
          )}

          {/* Researcher Cloud Session Box */}
          <div className="pt-4 border-t border-slate-200">
            <div className="text-xs font-semibold text-slate-700 mb-1.5">Cloud Researcher Session</div>
            {user ? (
              <div className="space-y-2">
                <div className="text-xs text-slate-900 font-medium truncate">
                  {publicProfile?.displayName || user.displayName || 'Verified Researcher'}
                </div>
                <div className="text-xs text-slate-500 truncate">
                  {publicProfile?.institution || 'Cloud Firestore Sync Active'}
                  {isAdmin ? ' · Admin' : ''}
                </div>
                <button
                  type="button"
                  onClick={() => void signOutUser()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-slate-500 leading-relaxed">
                  Sign in with Google to publish datasets, collaborate in real time, and write audit logs to Cloud Firestore.
                </p>
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md transition-colors cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Sign In with Google
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* Main Fluid Viewport */}
        <div className="space-y-6 min-w-0">
          {/* High-Density Data Table */}
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
              <div className="text-xs text-slate-600">
                Showing <span className="font-mono font-semibold text-slate-900 tabular-nums">{filteredDatasets.length}</span> of{' '}
                <span className="font-mono tabular-nums">{datasets.length}</span> standardized datasets
              </div>
              <div className="flex items-center gap-3 text-xs text-slate-500">
                <button
                  type="button"
                  onClick={() => handleSort('accession')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                >
                  Accession <ArrowUpDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSort('subjectCount')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                >
                  Cohort <ArrowUpDown className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSort('samplingRateHz')}
                  className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                >
                  Rate <ArrowUpDown className="w-3 h-3" />
                </button>
              </div>
            </div>

            {filteredDatasets.length === 0 ? (
              <div className="p-10 text-center">
                <p className="text-sm font-medium text-slate-900">No datasets match the active filter combination.</p>
                <p className="text-xs text-slate-500 mt-1">
                  Broaden your scientific domain selection or reset the search query.
                </p>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-slate-500 bg-white">
                      <th className="py-2.5 pl-4 pr-3 whitespace-nowrap">Accession</th>
                      <th className="py-2.5 px-3">Dataset Title &amp; Cross-Domain Metadata</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Format</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Rate (Hz)</th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap">Cohort (n)</th>
                      <th className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap">Export</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {filteredDatasets.map((ds) => {
                      const isSelected = activeDataset?.id === ds.id;
                      const isRowDownloading = downloadingId === ds.id;
                      const rowReceipt = downloadReceipts[ds.id];
                      return (
                        <tr
                          key={ds.id}
                          onClick={() => {
                            onSelectDataset(ds.id);
                            setExportFormat(ds.format);
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 pl-4 pr-3 font-mono font-medium text-blue-700 whitespace-nowrap align-top">
                            {ds.accession}
                            {ds.encryptedEnvelope && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] text-slate-500 ml-1.5" title="AES-GCM-256 Encrypted Envelope">
                                <Lock className="w-3 h-3" />
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 align-top">
                            <div className="font-medium text-slate-900 leading-snug">{ds.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span className="text-slate-700 font-medium">{ds.primaryDomain}</span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={
                                  ds.provenance === 'external-verified'
                                    ? 'text-emerald-700 font-medium'
                                    : ds.provenance === 'synthetic-demo'
                                    ? 'text-amber-700 font-medium'
                                    : 'text-slate-600'
                                }
                              >
                                {ds.provenance === 'synthetic-demo'
                                  ? 'Synthetic demo'
                                  : ds.provenance === 'external-verified'
                                  ? 'External verified'
                                  : 'User published'}
                              </span>
                              {(ds.accessTier === 'controlled' || ds.primaryDomain === 'Genomics & Molecular Biology') && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-rose-700 font-medium">Controlled access</span>
                                </>
                              )}
                              {ds.linkedDomains.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>Linked: {ds.linkedDomains.slice(0, 2).join(', ')}</span>
                                </>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700 whitespace-nowrap align-top">
                            {ds.format}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-700 whitespace-nowrap align-top">
                            {ds.samplingRateHz >= 1 ? ds.samplingRateHz.toFixed(1) : ds.samplingRateHz.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-right text-slate-900 font-medium whitespace-nowrap align-top">
                            {ds.subjectCount}
                          </td>
                          <td className="py-2.5 pl-3 pr-4 text-right whitespace-nowrap align-top">
                            <button
                              type="button"
                              disabled={isRowDownloading}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectDataset(ds.id);
                                void handleVerifiedDownload(ds, ds.format);
                              }}
                              title={`Verify SHA-256 and download ${ds.accession} in original ${ds.format} format`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 disabled:opacity-50 rounded transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {isRowDownloading ? (
                                <Loader2 className="w-3 h-3 animate-spin text-blue-600" />
                              ) : rowReceipt?.verified ? (
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Download className="w-3 h-3 text-slate-500" />
                              )}
                              <span>{isRowDownloading ? 'Verifying...' : ds.format}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* D3 Cross-Domain Correlation & Shared Physiological Marker Graph */}
          <DomainCorrelationWidget
            datasets={filteredDatasets.length >= 2 ? filteredDatasets : datasets}
            activeDataset={activeDataset}
            selectedDomains={selectedDomains}
            onSelectDataset={(datasetId) => {
              onSelectDataset(datasetId);
              const found = datasets.find((d) => d.id === datasetId);
              if (found) setExportFormat(found.format);
            }}
            onFilterByDomain={toggleDomain}
            onComparePairInWorkbench={(pairIds) => {
              onApplyWorkbenchPreset({
                datasetIds: pairIds,
                appliedAtMs: Date.now(),
              });
              onNotify('Loaded correlated dataset pair in Workbench for comparison', 'success');
            }}
            onSvgReady={handleSvgReady}
          />

          {/* Real-Time Collaborator Activity Feed */}
          <RecentActivityPanel
            onOpenAnnotation={(datasetId, timeSec) => onOpenInCollaborate(datasetId, timeSec)}
            onApplyWorkbenchPreset={onApplyWorkbenchPreset}
            onOpenDataset={(datasetId) => {
              onSelectDataset(datasetId);
              const found = datasets.find((d) => d.id === datasetId);
              if (found) setExportFormat(found.format);
            }}
            onOpenCollaborateStudies={onOpenCollaborateStudies}
          />

          {/* Data Validation Summary Panel (SNR, Missing Values & Protocol Completeness) */}
          <DatasetValidationPanel
            activeDataset={activeDataset}
            filteredDatasets={filteredDatasets}
            onSelectDataset={(datasetId) => {
              onSelectDataset(datasetId);
              const found = datasets.find((d) => d.id === datasetId);
              if (found) setExportFormat(found.format);
            }}
            onNotify={onNotify}
            onServerReportReady={handleServerReportReady}
          />

          {/* Active Dataset Scientific Dossier Inspector */}
          {activeDataset && (
            <section className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono">
                    <span className="text-blue-700 font-semibold">{activeDataset.accession}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDataset.format}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDataset.license}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        activeDataset.provenance === 'external-verified'
                          ? 'text-emerald-700 font-semibold'
                          : activeDataset.provenance === 'synthetic-demo'
                          ? 'text-amber-700 font-semibold'
                          : 'text-slate-700'
                      }
                    >
                      {activeDataset.provenance}
                    </span>
                    {(activeDataset.accessTier === 'controlled' ||
                      activeDataset.primaryDomain === 'Genomics & Molecular Biology') && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-rose-700 font-semibold">controlled-access tier</span>
                      </>
                    )}
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 mt-1">{activeDataset.title}</h2>
                  <p className="text-xs text-slate-500 mt-1">
                    {activeDataset.institution} · Lead: {activeDataset.authorName} · Modality: {activeDataset.modality} ({activeDataset.unit}) · De-identified data only; publishers attest
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={downloadingId === activeDataset.id}
                    onClick={() => void handleVerifiedDownload(activeDataset, activeDataset.format)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {downloadingId === activeDataset.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {downloadingId === activeDataset.id
                      ? 'Verifying Checksum...'
                      : `Download Dataset (${activeDataset.format})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:border-blue-600 hover:text-blue-700 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Summary PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setCiteOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Quote className="w-3.5 h-3.5" />
                    Cite Dataset
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInWorkbench(activeDataset.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Cross-Domain Workbench
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenInCollaborate(activeDataset.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    Collaborate
                  </button>
                  {user && !activeDataset.isCurated && (activeDataset.ownerId === user.uid || isAdmin) && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteOwned(activeDataset)}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-medium text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                      title="Delete owned dataset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Automated Checksum Verification & Download Receipt Banner */}
              {downloadReceipts[activeDataset.id] && (
                <div
                  className={`mt-4 rounded-md border p-3.5 text-xs ${
                    downloadReceipts[activeDataset.id].verified
                      ? 'bg-emerald-50/70 border-emerald-200 text-slate-800'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {downloadReceipts[activeDataset.id].verified ? (
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-medium text-emerald-800">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span>Checksum Verified &amp; Exported</span>
                          <span aria-hidden="true" className="text-emerald-300">·</span>
                          <span className="font-mono text-slate-900">
                            {downloadReceipts[activeDataset.id].filename}
                          </span>
                          <span aria-hidden="true" className="text-emerald-300">·</span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {downloadReceipts[activeDataset.id].bytes.toLocaleString()} bytes
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 truncate">
                          File SHA-256: {downloadReceipts[activeDataset.id].fileSha256}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDownloadChecksumSidecar(activeDataset)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:border-slate-300 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <FileCheck2 className="w-3.5 h-3.5 text-emerald-600" />
                        Download .sha256 Sidecar
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 font-medium">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                      <span>{downloadReceipts[activeDataset.id].error}</span>
                    </div>
                  )}
                </div>
              )}

              {/* Inspector Tabs */}
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit my-4">
                {(
                  [
                    { id: 'overview', label: 'Overview & Signal' },
                    { id: 'manifest', label: 'Standardized Manifest' },
                    { id: 'export', label: 'Export & Integrity' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setInspectorTab(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                      inspectorTab === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {inspectorTab === 'overview' && (
                <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-6">
                  <div className="space-y-4">
                    <p className="text-sm text-slate-700 leading-relaxed">{activeDataset.summary}</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-slate-100 text-xs">
                      <div>
                        <div className="text-slate-500">Sampling Rate</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                          {activeDataset.samplingRateHz} <span className="text-slate-400 font-normal">Hz</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Cohort Size</div>
                        <div className="font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                          {activeDataset.subjectCount} <span className="text-slate-400 font-normal">subjects</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">Signal Unit</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">{activeDataset.unit}</div>
                      </div>
                      <div>
                        <div className="text-slate-500">Cloud Vault</div>
                        <div className="font-mono font-semibold text-slate-900 mt-0.5">
                          {activeDataset.encryptedEnvelope ? 'AES-GCM-256' : 'TLS + Cloud KMS'}
                        </div>
                      </div>
                    </div>
                    <div className="text-xs text-slate-600 space-y-1.5">
                      <div>
                        <span className="font-semibold text-slate-800">Interdisciplinary Couplings:</span>{' '}
                        {activeDataset.primaryDomain}
                        {activeDataset.linkedDomains.length > 0
                          ? ` ↔ ${activeDataset.linkedDomains.join(' · ')}`
                          : ' (Standalone Primary Domain)'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Storage policy: raw recordings remain in Cloud Storage or at the source repository; Firestore stores metadata and compact preview series (&lt;1 MiB document cap).
                        {activeDataset.provenance === 'synthetic-demo' && (
                          <span className="text-amber-700">
                            {' '}This entry is a generated synthetic-demo preview and is excluded from student project briefs.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Preview Waveform Box */}
                  <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5">
                    <div className="flex items-center justify-between text-xs mb-2">
                      <span className="font-medium text-slate-800">{activeDataset.modality}</span>
                      <span className="font-mono text-slate-500">{activeDataset.unit}</span>
                    </div>
                    <MiniSignalPlot series={activeDataset.sampleSeries} unit={activeDataset.unit} />
                    <div className="grid grid-cols-3 gap-2 pt-2 mt-2 border-t border-slate-200 text-[11px] font-mono tabular-nums text-slate-600">
                      <div>Min: {Math.min(...activeDataset.sampleSeries).toFixed(2)}</div>
                      <div className="text-center">
                        Mean:{' '}
                        {(
                          activeDataset.sampleSeries.reduce((a, b) => a + b, 0) /
                          activeDataset.sampleSeries.length
                        ).toFixed(2)}
                      </div>
                      <div className="text-right">Max: {Math.max(...activeDataset.sampleSeries).toFixed(2)}</div>
                    </div>
                  </div>
                </div>
              )}

              {inspectorTab === 'manifest' && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-600">
                      Inspect cross-platform serialization preview in any supported scientific standard:
                    </span>
                    <div className="flex items-center gap-1">
                      {ALL_FORMATS.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setExportFormat(fmt)}
                          className={`px-2 py-1 text-[11px] font-mono rounded border cursor-pointer whitespace-nowrap ${
                            exportFormat === fmt
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>
                  <pre className="bg-slate-50 border border-slate-200 rounded-md p-3.5 text-xs font-mono text-slate-800 overflow-x-auto max-h-72 leading-relaxed">
                    {previewManifest}
                  </pre>
                </div>
              )}

              {inspectorTab === 'export' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-3">
                    <h3 className="text-xs font-semibold text-slate-900">
                      Verified Standardized Export (Original: <span className="font-mono text-blue-700">{activeDataset.format}</span>)
                    </h3>
                    <p className="text-xs text-slate-600">
                      Every export runs automated server-side SHA-256 verification and computes the exact downloaded file digest prior to saving.
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {ALL_FORMATS.map((fmt) => {
                        const isOriginal = fmt === activeDataset.format;
                        return (
                          <button
                            key={fmt}
                            type="button"
                            disabled={downloadingId === activeDataset.id}
                            onClick={() => void handleVerifiedDownload(activeDataset, fmt)}
                            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-mono font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                              isOriginal
                                ? 'bg-blue-600 text-white border-blue-600 hover:bg-blue-700'
                                : 'text-slate-800 bg-white border-slate-200 hover:border-blue-600 hover:text-blue-700'
                            }`}
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{fmt}{isOriginal ? ' *' : ''}</span>
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      * Indicates the dataset&apos;s native archival standard format.
                    </p>

                    <div className="pt-3 border-t border-slate-200 space-y-2">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Dataset Summary Report (PDF)
                      </h4>
                      <p className="text-xs text-slate-600">
                        Export a formatted multi-page A4 report containing complete metadata, SNR &amp; FAIR validation scores, and a preview of the cross-domain correlation plot.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={generatingQuickPdf}
                          onClick={() => void handleQuickSummaryPdf(activeDataset)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          {generatingQuickPdf ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <FileText className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {generatingQuickPdf ? 'Generating PDF...' : 'Download Summary PDF'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setReportOpen(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                        >
                          Configure &amp; Preview Plot
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-3 bg-slate-50 border border-slate-200 rounded-md p-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-slate-900">Cryptographic Integrity Verification</h3>
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 break-all bg-white border border-slate-200 rounded p-2">
                      SHA-256: {activeDataset.sha256}
                    </div>
                    {verifiedMap[activeDataset.id] && (
                      <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          Verified at {new Date(verifiedMap[activeDataset.id].verifiedAt).toLocaleTimeString()} · Digest matches canonical payload
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={verifyingId === activeDataset.id}
                      onClick={() => void handleVerifyChecksum(activeDataset)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {verifyingId === activeDataset.id ? 'Verifying Digest...' : 'Verify SHA-256 on Server'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <CiteDatasetModal
        open={citeOpen}
        dataset={activeDataset || null}
        onClose={() => setCiteOpen(false)}
        onNotify={onNotify}
      />

      <DatasetReportModal
        open={reportOpen}
        dataset={activeDataset || null}
        allDatasets={datasets}
        liveGraphInfo={liveGraphInfo}
        serverValidation={activeDataset ? serverReportsById[activeDataset.id] ?? null : null}
        onServerValidationComplete={handleServerReportReady}
        onReportDownloaded={handlePdfAuditLog}
        onClose={() => setReportOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}

function MiniSignalPlot({ series, unit }: { series: number[]; unit: string }) {
  const width = 300;
  const height = 96;
  const pad = 8;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;

  const points = series
    .map((v, i) => {
      const x = pad + (i / Math.max(1, series.length - 1)) * (width - pad * 2);
      const y = height - pad - ((v - min) / span) * (height - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-24 bg-white border border-slate-200 rounded"
      role="img"
      aria-label={`Signal preview in ${unit}`}
    >
      <line x1={pad} y1={height / 2} x2={width - pad} y2={height / 2} stroke="#e2e8f0" strokeDasharray="3 3" />
      <polyline fill="none" stroke="#2563eb" strokeWidth="1.75" points={points} />
    </svg>
  );
}
