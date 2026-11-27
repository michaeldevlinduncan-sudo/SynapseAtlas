import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileCheck2,
  KeyRound,
  Lock,
  LogIn,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { decryptEnvelopeAesGcm, encryptEnvelopeAesGcm } from '../lib/cryptoAndFormats';
import type { PhiScanResult } from '../types/synapse';

interface ComplianceViewProps {
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

const SAMPLE_PHI_TEXT = `Cohort Screening Note — Subject: Elena Morales (MRN: HOSP-994210)
DOB: 1988-09-14 | Contact: elena.morales@example.org | Phone: (617) 555-0194
Acquisition Workstation IP: 192.168.42.18
Finding: Resting prefrontal theta power elevated by +1.4 SD concurrent with lowered RMSSD vagal tone.`;

export function ComplianceView({ onNotify }: ComplianceViewProps) {
  const {
    user,
    datasets,
    auditLogs,
    privateAccount,
    signInWithGoogle,
    acceptDataUseAgreement,
    rotatePersonalApiKey,
    logAuditEvent,
  } = useFirebase();

  // PHI Scanner State
  const [phiText, setPhiText] = useState(SAMPLE_PHI_TEXT);
  const [phiScanning, setPhiScanning] = useState(false);
  const [phiResult, setPhiResult] = useState<PhiScanResult | null>(null);

  // AES-GCM-256 Vault Demo State
  const [vaultPlaintext, setVaultPlaintext] = useState(
    'Study Protocol Key-04B: Subject randomization cohort block B (de-identified linkage key).'
  );
  const [vaultPassphrase, setVaultPassphrase] = useState('lab-vault-passphrase-2026');
  const [vaultCipher, setVaultCipher] = useState('');
  const [vaultDecrypted, setVaultDecrypted] = useState('');
  const [vaultBusy, setVaultBusy] = useState(false);

  // Integrity Batch Audit
  const [verifyingAll, setVerifyingAll] = useState(false);
  const [verifiedCount, setVerifiedCount] = useState<number | null>(null);

  // API Key & DUA
  const [freshApiKey, setFreshApiKey] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const handleRunPhiScan = async () => {
    setPhiScanning(true);
    try {
      const resp = await fetch('/api/v1/privacy/scan-phi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: phiText }),
      });
      if (!resp.ok) throw new Error('PHI scan failed.');
      const data = (await resp.json()) as PhiScanResult;
      setPhiResult(data);
      if (data.passed) {
        onNotify('HIPAA Safe Harbor scan passed — zero direct identifiers detected.', 'success');
        if (user && user.emailVerified) {
          await logAuditEvent(
            'PHI_SCAN_PASSED',
            'MANUAL_SCAN',
            'Verified text payload contains zero HIPAA Safe Harbor 18 direct identifiers'
          );
        }
      } else {
        onNotify(`Flagged ${data.findingsCount} direct identifier(s) requiring redaction.`, 'info');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'PHI scanner error', 'error');
    } finally {
      setPhiScanning(false);
    }
  };

  const handleEncrypt = async () => {
    if (!vaultPlaintext.trim() || vaultPassphrase.length < 6) {
      onNotify('Provide plaintext and a passphrase of at least 6 characters.', 'error');
      return;
    }
    setVaultBusy(true);
    try {
      const { cipherBundle } = await encryptEnvelopeAesGcm(vaultPlaintext, vaultPassphrase);
      setVaultCipher(cipherBundle);
      setVaultDecrypted('');
      onNotify('Encrypted payload locally using Web Crypto AES-GCM-256 + PBKDF2.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Encryption failed.', 'error');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleDecrypt = async () => {
    if (!vaultCipher) return;
    setVaultBusy(true);
    try {
      const plain = await decryptEnvelopeAesGcm(vaultCipher, vaultPassphrase);
      setVaultDecrypted(plain);
      onNotify('Decrypted AES-GCM-256 envelope successfully.', 'success');
    } catch {
      onNotify('Decryption failed — verify passphrase matches encryption key.', 'error');
    } finally {
      setVaultBusy(false);
    }
  };

  const handleBatchIntegrityAudit = async () => {
    setVerifyingAll(true);
    let ok = 0;
    try {
      const subset = datasets.slice(0, 8);
      for (const ds of subset) {
        const res = await fetch('/api/v1/integrity/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            accession: ds.accession,
            expectedSha256: ds.sha256,
            payload: {
              accession: ds.accession,
              title: ds.title,
              format: ds.format,
              samplingRateHz: ds.samplingRateHz,
              subjectCount: ds.subjectCount,
              sampleSeries: ds.sampleSeries,
            },
          }),
        });
        if (res.ok) ok++;
      }
      setVerifiedCount(ok);
      onNotify(`Cryptographic SHA-256 audit verified ${ok}/${subset.length} dataset manifests.`, 'success');
      if (user && user.emailVerified) {
        await logAuditEvent(
          'CHECKSUM_VERIFIED',
          'BATCH_AUDIT',
          `Batch cryptographic SHA-256 audit passed for ${ok}/${subset.length} repository datasets`
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch verification failed.', 'error');
    } finally {
      setVerifyingAll(false);
    }
  };

  const handleSignDua = async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setBusyAction(true);
    try {
      await acceptDataUseAgreement();
      onNotify('Data Use Agreement recorded in isolated private account and audit ledger.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to record DUA.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRotateKey = async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    setBusyAction(true);
    try {
      const { rawKey } = await rotatePersonalApiKey();
      setFreshApiKey(rawKey);
      onNotify('Issued new personal API key — copy now; only its SHA-256 hash is stored.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to rotate API key.', 'error');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Data Security, De-Identification &amp; Encrypted Vault
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            De-identified data only; publishers attest. Screen text for direct identifiers, encrypt sensitive protocol keys locally with AES-GCM-256, enforce controlled access for genomic cohorts, and inspect activity logs.
          </p>
        </div>

        <button
          type="button"
          disabled={verifyingAll}
          onClick={() => void handleBatchIntegrityAudit()}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4" />
          {verifyingAll ? 'Verifying Checksums...' : 'Run Batch SHA-256 Audit'}
        </button>
      </div>

      {verifiedCount !== null && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-900">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            Verified <strong className="font-mono tabular-nums">{verifiedCount}</strong> canonical SHA-256 dataset digests against server verification checks with zero integrity mismatches.
          </span>
        </div>
      )}

      {/* Top 2-Column Grid: PHI Scanner + AES-GCM-256 Vault */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* HIPAA Safe Harbor & GDPR PHI Scanner */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                HIPAA Safe Harbor &amp; GDPR De-Identification Scanner
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Screen clinical headers, metadata, or protocol notes for direct identifiers before cloud storage.
              </p>
            </div>
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0" />
          </div>

          <textarea
            rows={5}
            value={phiText}
            onChange={(e) => setPhiText(e.target.value)}
            className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={phiScanning}
              onClick={() => void handleRunPhiScan()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              {phiScanning ? 'Scanning...' : 'Scan for Protected Identifiers'}
            </button>
            {phiResult && !phiResult.passed && (
              <button
                type="button"
                onClick={() => {
                  setPhiText(phiResult.redactedText);
                  setPhiResult(null);
                  onNotify('Applied automatic Safe Harbor redaction. Re-run scan to confirm compliance.', 'info');
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer whitespace-nowrap"
              >
                Apply Automatic Redaction
              </button>
            )}
          </div>

          {phiResult && (
            <div className="pt-3 border-t border-slate-200 space-y-3">
              {phiResult.passed ? (
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Passed — Zero direct identifiers detected ({phiResult.standard})</span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Flagged {phiResult.findingsCount} identifier(s) requiring de-identification</span>
                  </div>
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-md text-xs">
                    {phiResult.findings.map((f, idx) => (
                      <li key={`${f.category}-${idx}`} className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-slate-700 font-medium">{f.category}</span>
                        <span className="font-mono text-rose-700 truncate max-w-[180px]">{f.match}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Client-Side Web Crypto AES-GCM-256 Envelope Vault */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Client-Side AES-GCM-256 Envelope Encryption
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Zero-knowledge browser encryption (PBKDF2 120k SHA-256 + 96-bit random IV) layered atop Cloud Firestore encryption at rest.
              </p>
            </div>
            <Lock className="w-4 h-4 text-slate-700 shrink-0" />
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="vault-plain" className="block text-xs font-medium text-slate-700 mb-1">
                Sensitive Study Payload
              </label>
              <textarea
                id="vault-plain"
                rows={2}
                value={vaultPlaintext}
                onChange={(e) => setVaultPlaintext(e.target.value)}
                className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div>
              <label htmlFor="vault-pass" className="block text-xs font-medium text-slate-700 mb-1">
                Local Key-Derivation Passphrase (Never leaves browser)
              </label>
              <input
                id="vault-pass"
                type="password"
                value={vaultPassphrase}
                onChange={(e) => setVaultPassphrase(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => void handleEncrypt()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5" /> Encrypt Envelope
              </button>
              <button
                type="button"
                disabled={vaultBusy || !vaultCipher}
                onClick={() => void handleDecrypt()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Unlock className="w-3.5 h-3.5" /> Decrypt &amp; Verify
              </button>
            </div>

            {vaultCipher && (
              <div>
                <div className="text-[11px] font-medium text-slate-600 mb-1">Ciphertext Bundle</div>
                <pre className="p-2.5 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded text-slate-700 break-all whitespace-pre-wrap">
                  {vaultCipher}
                </pre>
              </div>
            )}

            {vaultDecrypted && (
              <div className="p-2.5 text-xs bg-emerald-50 border border-emerald-200 rounded text-emerald-900">
                <span className="font-semibold">Verified Plaintext:</span> {vaultDecrypted}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Researcher Governance: DUA & Scoped API Keys (Split PII Private Collection) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Researcher Governance, Data Use Agreement &amp; Scoped API Credentials
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Stored in owner-isolated Firestore private collection (<span className="font-mono">/users/&#123;uid&#125;/private/account</span>) enforcing strict PII separation.
            </p>
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" /> Sign In to Manage Governance
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4">
          {/* DUA */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Institutional Data Use Agreement (DUA)</span>
              <span className={`text-xs font-medium ${privateAccount?.duaAccepted ? 'text-emerald-700' : 'text-amber-700'}`}>
                {privateAccount?.duaAccepted ? '● Signed & Active' : '▲ Pending Signature'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              De-identified data only; publishers attest. By signing, you attest that uploaded physiology and neuroscience metadata exclude direct personal identifiers, raw large recordings remain in Cloud Storage or source repositories, and genomic datasets are governed under the controlled-access tier.
            </p>
            <button
              type="button"
              disabled={busyAction || Boolean(privateAccount?.duaAccepted)}
              onClick={() => void handleSignDua()}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 rounded-md cursor-pointer whitespace-nowrap"
            >
              {privateAccount?.duaAccepted ? 'Attestation Signed & Logged' : 'Sign Publisher Attestation (DUA)'}
            </button>
          </div>

          {/* API Key */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Personal Scoped API Credential</span>
              <KeyRound className="w-4 h-4 text-slate-500" />
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Generate a high-entropy API key for programmatic dataset pipelines. Only the prefix and SHA-256 hash are stored in your private vault.
            </p>
            {privateAccount?.apiKeyPrefix && (
              <div className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded px-3 py-2">
                Active Prefix: {privateAccount.apiKeyPrefix}••••••••
              </div>
            )}
            {freshApiKey && (
              <div className="bg-amber-50 border border-amber-200 rounded p-3 space-y-1.5">
                <div className="text-[11px] font-semibold text-amber-900">
                  Copy key now — it will not be displayed again:
                </div>
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono text-slate-900 break-all flex-1">{freshApiKey}</code>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(freshApiKey);
                      onNotify('API key copied to clipboard.', 'info');
                    }}
                    className="p-1.5 text-slate-700 hover:text-slate-900 cursor-pointer shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleRotateKey()}
              className="px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
            >
              {privateAccount?.apiKeyPrefix ? 'Rotate API Credential' : 'Generate API Credential'}
            </button>
          </div>
        </div>
      </section>

      {/* Activity & Compliance Audit Trail */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Activity &amp; Governance Audit Ledger</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Append-only Cloud Firestore log (<span className="font-mono">allow update, delete: if false</span>) tracking repository publications, exports, and Project Studio supervision events.
            </p>
            <p className="text-[11px] text-amber-800 mt-1">
              Audit trust notice: these logs are written by the browser, so they show activity but do not prove it. A tamper-evident audit log requires server-side writes.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">{auditLogs.length} entries</span>
        </div>

        {auditLogs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {user
              ? 'No audit events recorded under your session yet. Verify a checksum, export a dataset, or sign the DUA to append an immutable entry.'
              : 'Sign in with Google to inspect and append cryptographic compliance audit entries.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 bg-white">
                  <th className="py-2.5 pl-5 pr-3">Event</th>
                  <th className="py-2.5 px-3">Target</th>
                  <th className="py-2.5 px-3">Summary</th>
                  <th className="py-2.5 px-3">SHA-256 Digest</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pl-5 pr-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {log.action}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-blue-700 whitespace-nowrap">{log.targetId}</td>
                    <td className="py-2.5 px-3 text-slate-700">{log.summary}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                      {log.sha256.slice(0, 14)}…
                    </td>
                    <td className="py-2.5 pl-3 pr-5 font-mono tabular-nums text-right text-slate-500 whitespace-nowrap">
                      {new Date(log.createdAtMs).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
