import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldCheck, X } from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { encryptEnvelopeAesGcm } from '../lib/cryptoAndFormats';
import {
  ALL_DOMAINS,
  ALL_FORMATS,
  type ComplianceStandard,
  type DataLicense,
  type FormatValidationResult,
  type PhiScanResult,
  type ScientificDomain,
  type StandardizedFormat,
} from '../types/synapse';

interface PublishDatasetModalProps {
  open: boolean;
  onClose: () => void;
  onPublished: (datasetId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function PublishDatasetModal({ open, onClose, onPublished, onNotify }: PublishDatasetModalProps) {
  const { user, publicProfile, publishDataset, signInWithGoogle } = useFirebase();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [accession, setAccession] = useState(`SATL-NEURO-${Math.floor(600 + Math.random() * 350)}`);
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [primaryDomain, setPrimaryDomain] = useState<ScientificDomain>('Neuroscience');
  const [linkedDomains, setLinkedDomains] = useState<ScientificDomain[]>(['Physiology']);
  const [format, setFormat] = useState<StandardizedFormat>('BIDS');
  const [modality, setModality] = useState('EEG Cortical Bandpower');
  const [unit, setUnit] = useState('µV²/Hz');
  const [samplingRateHz, setSamplingRateHz] = useState<number>(256);
  const [subjectCount, setSubjectCount] = useState<number>(48);
  const [license, setLicense] = useState<DataLicense>('CC-BY-4.0');
  const [complianceStandard, setComplianceStandard] = useState<ComplianceStandard>('Dual HIPAA/GDPR');
  const [institution, setInstitution] = useState(publicProfile?.institution || 'Independent Research Lab');
  const [visibility, setVisibility] = useState<'public' | 'restricted'>('public');
  const [accessTier, setAccessTier] = useState<'open' | 'controlled'>('open');
  const [cohortGroupId, setCohortGroupId] = useState('');

  const [seriesCsv, setSeriesCsv] = useState(
    '12.4, 13.8, 15.6, 18.2, 21.4, 23.1, 22.0, 19.5, 16.4, 14.1, 12.9, 13.5, 15.2, 17.8, 20.5, 22.6, 21.8, 18.9, 16.1, 14.2, 13.0, 12.6, 14.0, 16.5'
  );
  const [validationReport, setValidationReport] = useState<FormatValidationResult | null>(null);
  const [phiReport, setPhiReport] = useState<PhiScanResult | null>(null);

  const [enableAes, setEnableAes] = useState(false);
  const [aesPassphrase, setAesPassphrase] = useState('');
  const [sensitiveNote, setSensitiveNote] = useState('');

  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const parsedSeries = seriesCsv
    .split(/[,\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n))
    .slice(0, 64);

  const toggleLinked = (domain: ScientificDomain) => {
    if (domain === primaryDomain) return;
    setLinkedDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain].slice(0, 5)
    );
  };

  const runServerValidation = async () => {
    const resp = await fetch(`/api/v1/validate/${encodeURIComponent(format)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accession,
        title,
        unit,
        samplingRateHz,
        subjectCount,
        complianceStandard,
        sampleSeries: parsedSeries,
      }),
    });
    if (resp.ok) {
      const report = (await resp.json()) as FormatValidationResult;
      setValidationReport(report);
      return report;
    }
    return null;
  };

  const runServerPhiScan = async () => {
    const combinedText = `${title}\n${summary}\n${institution}`;
    const resp = await fetch('/api/v1/privacy/scan-phi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: combinedText }),
    });
    if (resp.ok) {
      const result = (await resp.json()) as PhiScanResult;
      setPhiReport(result);
      return result;
    }
    return null;
  };

  const handleAdvanceToStep2 = () => {
    if (title.trim().length < 4 || accession.trim().length < 5) {
      onNotify('Enter a valid accession ID and descriptive title (min 4 chars).', 'error');
      return;
    }
    setStep(2);
  };

  const handleAdvanceToStep3 = async () => {
    if (summary.trim().length < 10 || parsedSeries.length < 4) {
      onNotify('Enter a study summary (min 10 chars) and at least 4 numeric signal values.', 'error');
      return;
    }
    await runServerValidation();
    await runServerPhiScan();
    setStep(3);
  };

  const handlePublish = async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    const scan = await runServerPhiScan();
    if (scan && !scan.passed) {
      onNotify('Resolve flagged HIPAA Safe Harbor identifiers before publishing.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      let cipherPayload: string | undefined;
      if (enableAes) {
        if (aesPassphrase.length < 6) {
          throw new Error('AES-GCM-256 passphrase must be at least 6 characters.');
        }
        const encrypted = await encryptEnvelopeAesGcm(
          sensitiveNote.trim() || `Encrypted cohort manifest for ${accession}`,
          aesPassphrase
        );
        cipherPayload = encrypted.cipherBundle;
      }

      const created = await publishDataset({
        accession,
        title,
        summary,
        primaryDomain,
        linkedDomains,
        format,
        modality,
        unit,
        samplingRateHz,
        subjectCount,
        license,
        complianceStandard,
        accessTier: primaryDomain === 'Genomics & Molecular Biology' ? 'controlled' : accessTier,
        cohortGroupId: cohortGroupId.trim() || undefined,
        encryptedEnvelope: enableAes,
        cipherPayload,
        institution,
        visibility,
        sampleSeries: parsedSeries,
      });

      onNotify(`Published ${created.accession} to Cloud Firestore with SHA-256 integrity hash.`, 'success');
      onPublished(created.id);
      onClose();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Publication failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="publish-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 id="publish-modal-title" className="text-base font-semibold text-slate-900">
              Publish Standardized Research Dataset
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Step {step} of 3 — {step === 1 ? 'Metadata & Interdisciplinary Domains' : step === 2 ? 'Format Schema & Signal Series' : 'HIPAA/GDPR PHI Gate & Encrypted Cloud Commit'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 text-xs">
          {step === 1 && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-acc" className="block font-medium text-slate-700 mb-1">
                    Accession Identifier
                  </label>
                  <input
                    id="pub-acc"
                    type="text"
                    value={accession}
                    onChange={(e) => setAccession(e.target.value.toUpperCase())}
                    maxLength={40}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="pub-fmt" className="block font-medium text-slate-700 mb-1">
                    Standardized Format
                  </label>
                  <select
                    id="pub-fmt"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as StandardizedFormat)}
                    className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    {ALL_FORMATS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pub-title" className="block font-medium text-slate-700 mb-1">
                  Dataset Title
                </label>
                <input
                  id="pub-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Cortico-Autonomic EEG & Baroreflex Coupling Under Orthostatic Tilt"
                  maxLength={180}
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pub-domain" className="block font-medium text-slate-700 mb-1">
                    Primary Domain
                  </label>
                  <select
                    id="pub-domain"
                    value={primaryDomain}
                    onChange={(e) => {
                      const nextDomain = e.target.value as ScientificDomain;
                      setPrimaryDomain(nextDomain);
                      if (nextDomain === 'Genomics & Molecular Biology') {
                        setAccessTier('controlled');
                      }
                    }}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    {ALL_DOMAINS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pub-inst" className="block font-medium text-slate-700 mb-1">
                    Institution / Consortium
                  </label>
                  <input
                    id="pub-inst"
                    type="text"
                    value={institution}
                    onChange={(e) => setInstitution(e.target.value)}
                    maxLength={120}
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <span className="block font-medium text-slate-700 mb-1.5">
                  Linked Adjacent Domains (for Cross-Domain Discovery)
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {ALL_DOMAINS.filter((d) => d !== primaryDomain).map((d) => (
                    <label key={d} className="flex items-center gap-2 text-slate-700 cursor-pointer py-0.5">
                      <input
                        type="checkbox"
                        checked={linkedDomains.includes(d)}
                        onChange={() => toggleLinked(d)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span className="truncate">{d}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="pub-mod" className="block font-medium text-slate-700 mb-1">
                    Modality
                  </label>
                  <input
                    id="pub-mod"
                    type="text"
                    value={modality}
                    onChange={(e) => setModality(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="pub-unit" className="block font-medium text-slate-700 mb-1">
                    SI / Unit
                  </label>
                  <input
                    id="pub-unit"
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="pub-fs" className="block font-medium text-slate-700 mb-1">
                    Rate (Hz)
                  </label>
                  <input
                    id="pub-fs"
                    type="number"
                    min={0}
                    max={100000}
                    step="any"
                    value={samplingRateHz}
                    onChange={(e) => setSamplingRateHz(Number(e.target.value))}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div>
                  <label htmlFor="pub-n" className="block font-medium text-slate-700 mb-1">
                    Subjects (n)
                  </label>
                  <input
                    id="pub-n"
                    type="number"
                    min={1}
                    max={1000000}
                    value={subjectCount}
                    onChange={(e) => setSubjectCount(Number(e.target.value))}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md"
                  />
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div>
                <label htmlFor="pub-summary" className="block font-medium text-slate-700 mb-1">
                  Methodology &amp; Cohort Abstract (De-Identified)
                </label>
                <textarea
                  id="pub-summary"
                  rows={4}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Describe recording protocol, sensor montage, preprocessing, and intended cross-domain hypotheses..."
                  maxLength={2000}
                  className="w-full p-3 bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="pub-lic" className="block font-medium text-slate-700 mb-1">
                    Open License
                  </label>
                  <select
                    id="pub-lic"
                    value={license}
                    onChange={(e) => setLicense(e.target.value as DataLicense)}
                    className="w-full px-2.5 py-2 font-mono bg-white border border-slate-200 rounded-md"
                  >
                    <option value="CC0-1.0">CC0-1.0</option>
                    <option value="CC-BY-4.0">CC-BY-4.0</option>
                    <option value="ODC-BY">ODC-BY</option>
                    <option value="MIT-Data">MIT-Data</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pub-comp" className="block font-medium text-slate-700 mb-1">
                    De-Identification Attestation
                  </label>
                  <select
                    id="pub-comp"
                    value={complianceStandard}
                    onChange={(e) => setComplianceStandard(e.target.value as ComplianceStandard)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
                  >
                    <option value="Dual HIPAA/GDPR">De-identified (Safe Harbor &amp; Art. 89)</option>
                    <option value="HIPAA Safe Harbor">De-identified (Safe Harbor)</option>
                    <option value="GDPR Pseudonymized">De-identified (Pseudonymized)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pub-vis" className="block font-medium text-slate-700 mb-1">
                    Access Tier &amp; Visibility
                  </label>
                  <select
                    id="pub-vis"
                    value={primaryDomain === 'Genomics & Molecular Biology' ? 'controlled' : `${visibility}:${accessTier}`}
                    onChange={(e) => {
                      if (e.target.value === 'controlled') {
                        setAccessTier('controlled');
                        setVisibility('restricted');
                      } else if (e.target.value === 'restricted:open') {
                        setVisibility('restricted');
                        setAccessTier('open');
                      } else {
                        setVisibility('public');
                        setAccessTier('open');
                      }
                    }}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-md"
                  >
                    {primaryDomain === 'Genomics & Molecular Biology' ? (
                      <option value="controlled">Controlled Access (Genomics Tier)</option>
                    ) : (
                      <>
                        <option value="public:open">Public Open-Source</option>
                        <option value="restricted:open">Restricted (Owner Only)</option>
                        <option value="controlled">Controlled-Access Tier</option>
                      </>
                    )}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="pub-cohort-id" className="block font-medium text-slate-700 mb-1">
                  Shared Cohort ID (optional — set only if measured in the same participants &amp; time base)
                </label>
                <input
                  id="pub-cohort-id"
                  type="text"
                  value={cohortGroupId}
                  onChange={(e) => setCohortGroupId(e.target.value)}
                  placeholder="e.g., cohort-zurich-2026-a"
                  maxLength={64}
                  className="w-full px-3 py-2 font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="pub-series" className="font-medium text-slate-700">
                    Summary Signal Preview Vector (4–64 pts; raw recordings stay in Cloud Storage/source repo)
                  </label>
                  <span className="font-mono text-slate-500">{parsedSeries.length} points parsed</span>
                </div>
                <textarea
                  id="pub-series"
                  rows={3}
                  value={seriesCsv}
                  onChange={(e) => setSeriesCsv(e.target.value)}
                  className="w-full p-2.5 font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  De-identified data only; publishers attest. Firestore documents cap at 1 MiB and store metadata plus compact previews only.
                </p>
              </div>
            </>
          )}

          {step === 3 && (
            <div className="space-y-4">
              {/* Schema Validation Summary */}
              {validationReport && (
                <div className="bg-slate-50 border border-slate-200 rounded-md p-3.5 space-y-2">
                  <div className="flex items-center justify-between font-semibold text-slate-900">
                    <span>{validationReport.format} Schema Conformance</span>
                    <span className="font-mono text-emerald-700">{validationReport.score}% passed</span>
                  </div>
                  <ul className="space-y-1 text-[11px]">
                    {validationReport.checks.map((c) => (
                      <li key={c.rule} className="flex items-center justify-between gap-2">
                        <span className={c.passed ? 'text-slate-700' : 'text-rose-700'}>
                          {c.passed ? '●' : '✖'} {c.rule}
                        </span>
                        <span className="text-slate-500 truncate max-w-[260px]">{c.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* PHI De-Identification Gate */}
              {phiReport && (
                <div
                  className={`border rounded-md p-3.5 space-y-2 ${
                    phiReport.passed ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      {phiReport.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-600" />
                      )}
                      HIPAA Safe Harbor &amp; GDPR PHI Gate
                    </span>
                    <span className="font-mono text-[11px]">
                      {phiReport.passed ? 'CLEARED' : `${phiReport.findingsCount} FLAGGED`}
                    </span>
                  </div>
                  {!phiReport.passed && (
                    <div className="space-y-2">
                      <p className="text-amber-900">
                        Direct identifiers were detected in your metadata. Scrub them automatically before committing to cloud storage.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const lines = phiReport.redactedText.split('\n');
                          setTitle(lines[0] || title);
                          setSummary(lines[1] || summary);
                          setInstitution(lines[2] || institution);
                          void runServerPhiScan();
                        }}
                        className="px-3 py-1.5 bg-amber-700 text-white rounded text-xs font-medium cursor-pointer"
                      >
                        Auto-Redact Flagged Identifiers
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Optional AES-GCM-256 Envelope Encryption */}
              <div className="border border-slate-200 rounded-md p-3.5 space-y-3">
                <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableAes}
                    onChange={(e) => setEnableAes(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <Lock className="w-3.5 h-3.5 text-slate-600" />
                  <span>Attach Client-Side AES-GCM-256 Encrypted Protocol Envelope</span>
                </label>

                {enableAes && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label htmlFor="aes-key" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Encryption Passphrase (min 6 chars)
                      </label>
                      <input
                        id="aes-key"
                        type="password"
                        value={aesPassphrase}
                        onChange={(e) => setAesPassphrase(e.target.value)}
                        className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label htmlFor="aes-note" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Sensitive Cohort Linkage Note
                      </label>
                      <input
                        id="aes-note"
                        type="text"
                        value={sensitiveNote}
                        onChange={(e) => setSensitiveNote(e.target.value)}
                        placeholder="Encrypted before Cloud Firestore write"
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <div>
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                Back
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
            >
              Cancel
            </button>
            {step === 1 && (
              <button
                type="button"
                onClick={handleAdvanceToStep2}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
              >
                Continue to Schema
              </button>
            )}
            {step === 2 && (
              <button
                type="button"
                onClick={() => void handleAdvanceToStep3()}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
              >
                Validate &amp; Run PHI Scan
              </button>
            )}
            {step === 3 && (
              <button
                type="button"
                disabled={submitting || Boolean(phiReport && !phiReport.passed)}
                onClick={() => void handlePublish()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {submitting ? 'Publishing to Cloud...' : 'Commit to Cloud Firestore'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
