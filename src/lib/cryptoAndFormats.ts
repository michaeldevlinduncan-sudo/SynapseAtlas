import type { NormalizationMode, ResearchDataset, StandardizedFormat } from '../types/synapse';

/**
 * Compute real SHA-256 hex digest in the browser using Web Crypto API.
 */
export async function computeSha256Hex(payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(payload);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Real client-side AES-GCM-256 envelope encryption using Web Crypto API + PBKDF2.
 */
export async function encryptEnvelopeAesGcm(
  plaintext: string,
  passphrase: string
): Promise<{ cipherBundle: string; ivHex: string; saltHex: string }> {
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );

  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plaintext));
  const toHex = (arr: Uint8Array) => Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
  const toB64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));

  const ivHex = toHex(iv);
  const saltHex = toHex(salt);
  const cipherBundle = `AES-GCM-256::${saltHex}::${ivHex}::${toB64(encrypted)}`;
  return { cipherBundle, ivHex, saltHex };
}

export async function decryptEnvelopeAesGcm(cipherBundle: string, passphrase: string): Promise<string> {
  const parts = cipherBundle.split('::');
  if (parts.length !== 4 || parts[0] !== 'AES-GCM-256') {
    throw new Error('Invalid AES-GCM-256 envelope structure.');
  }
  const [, saltHex, ivHex, b64] = parts;
  const fromHex = (hex: string) =>
    new Uint8Array((hex.match(/.{1,2}/g) || []).map((byte) => parseInt(byte, 16)));
  const rawBytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: fromHex(saltHex), iterations: 120000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );

  const decrypted = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(ivHex) }, key, rawBytes);
  return new TextDecoder().decode(decrypted);
}

/**
 * Canonical string representation for deterministic checksum computation.
 */
export function canonicalDatasetPayload(dataset: Pick<ResearchDataset, 'accession' | 'title' | 'format' | 'samplingRateHz' | 'subjectCount' | 'sampleSeries'>): string {
  return JSON.stringify({
    accession: dataset.accession,
    title: dataset.title,
    format: dataset.format,
    samplingRateHz: dataset.samplingRateHz,
    subjectCount: dataset.subjectCount,
    sampleSeries: dataset.sampleSeries,
  });
}

/**
 * Generate standardized interoperable export documents for cross-platform reuse.
 */
export function serializeDatasetFormat(
  dataset: ResearchDataset,
  targetFormat: StandardizedFormat
): { filename: string; mimeType: string; content: string } {
  const slug = dataset.accession.toLowerCase();
  const dt = dataset.timeStepSec ?? 2.5;

  if (targetFormat === 'BIDS') {
    const bids = {
      Name: dataset.title,
      BIDSVersion: '1.9.0',
      DatasetType: 'raw',
      License: dataset.license,
      Authors: [dataset.authorName],
      InstitutionName: dataset.institution,
      AccessionID: dataset.accession,
      Modality: dataset.modality,
      SamplingFrequency: dataset.samplingRateHz,
      SubjectCount: dataset.subjectCount,
      DeIdentificationStandard: dataset.complianceStandard,
      SHA256Checksum: dataset.sha256,
      Channels: dataset.channels ?? [dataset.modality],
      SeriesPreview: dataset.sampleSeries.map((val, i) => ({
        onset_sec: Number((i * dt).toFixed(2)),
        value: val,
        unit: dataset.unit,
      })),
    };
    return {
      filename: `${slug}_bids_dataset_description.json`,
      mimeType: 'application/json',
      content: JSON.stringify(bids, null, 2),
    };
  }

  if (targetFormat === 'NWB') {
    const nwb = {
      nwb_version: '2.6.0',
      identifier: dataset.accession,
      session_description: dataset.summary,
      institution: dataset.institution,
      experimenter: [dataset.authorName],
      keywords: [dataset.primaryDomain, ...dataset.linkedDomains],
      acquisition: {
        TimeSeries: {
          name: dataset.modality,
          unit: dataset.unit,
          rate: dataset.samplingRateHz,
          starting_time: 0.0,
          data_preview: dataset.sampleSeries,
        },
      },
      compliance: {
        standard: dataset.complianceStandard,
        license: dataset.license,
        sha256: dataset.sha256,
      },
    };
    return {
      filename: `${slug}_nwb_manifest.json`,
      mimeType: 'application/json',
      content: JSON.stringify(nwb, null, 2),
    };
  }

  if (targetFormat === 'EDF+') {
    const lines = [
      `EDF+_HEADER_VERSION: 0`,
      `LOCAL_SUBJECT_ID: X X X ${dataset.accession}_DEIDENTIFIED (${dataset.complianceStandard})`,
      `LOCAL_RECORDING_ID: Startdate 01-JAN-2026 ${dataset.accession} ${dataset.institution.replace(/\s+/g, '_')}`,
      `NUMBER_OF_SIGNALS: ${(dataset.channels ?? [dataset.modality]).length}`,
      `SAMPLING_RATE_HZ: ${dataset.samplingRateHz}`,
      `PHYSICAL_DIMENSION: ${dataset.unit}`,
      `SHA256_INTEGRITY: ${dataset.sha256}`,
      `---`,
      `time_sec,${dataset.modality.replace(/[^a-zA-Z0-9_]/g, '_')}`,
      ...dataset.sampleSeries.map((v, i) => `${(i * dt).toFixed(2)},${v}`),
    ];
    return {
      filename: `${slug}_edfplus_export.txt`,
      mimeType: 'text/plain',
      content: lines.join('\n'),
    };
  }

  if (targetFormat === 'WFDB') {
    const chs = dataset.channels ?? [dataset.modality];
    const lines = [
      `${slug} ${chs.length} ${dataset.samplingRateHz} ${dataset.sampleSeries.length}`,
      ...chs.map(
        (ch, idx) =>
          `${slug}.dat 16 1000/${dataset.unit} 12 0 ${Math.round(dataset.sampleSeries[0] ?? 0)} 0 0 ${ch} #ch${idx + 1}`
      ),
      `# Institution: ${dataset.institution}`,
      `# Compliance: ${dataset.complianceStandard}`,
      `# License: ${dataset.license}`,
      `# SHA256: ${dataset.sha256}`,
    ];
    return {
      filename: `${slug}.hea`,
      mimeType: 'text/plain',
      content: lines.join('\n'),
    };
  }

  if (targetFormat === 'C3D') {
    const c3d = {
      format: 'C3D-Biomechanics-JSON-Interchange',
      accession: dataset.accession,
      point_rate_hz: dataset.samplingRateHz,
      units: dataset.unit,
      markers_or_channels: dataset.channels ?? [dataset.modality],
      subjects_n: dataset.subjectCount,
      compliance: dataset.complianceStandard,
      frames: dataset.sampleSeries.map((v, i) => ({
        frame: i + 1,
        time_sec: Number((i * dt).toFixed(2)),
        primary_vector: v,
      })),
    };
    return {
      filename: `${slug}_c3d_kinematics.json`,
      mimeType: 'application/json',
      content: JSON.stringify(c3d, null, 2),
    };
  }

  // CSV-FAIR
  const csvLines = [
    `# FAIR-Metadata-Accession: ${dataset.accession}`,
    `# Title: ${dataset.title}`,
    `# Primary-Domain: ${dataset.primaryDomain}`,
    `# Compliance: ${dataset.complianceStandard} | License: ${dataset.license}`,
    `# SHA256: ${dataset.sha256}`,
    `sample_index,time_sec,value,unit`,
    ...dataset.sampleSeries.map((v, i) => `${i},${(i * dt).toFixed(2)},${v},"${dataset.unit}"`),
  ];
  return {
    filename: `${slug}_fair.csv`,
    mimeType: 'text/csv',
    content: csvLines.join('\n'),
  };
}

export function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/**
 * Signal mathematics for Cross-Domain Workbench
 */
export function applySmoothing(series: number[], windowSize: number): number[] {
  if (windowSize <= 1) return series;
  const half = Math.floor(windowSize / 2);
  return series.map((_, i) => {
    let sum = 0;
    let count = 0;
    for (let k = i - half; k <= i + half; k++) {
      if (k >= 0 && k < series.length) {
        sum += series[k];
        count++;
      }
    }
    return Number((sum / count).toFixed(4));
  });
}

export function normalizeSeries(series: number[], mode: NormalizationMode): number[] {
  if (mode === 'raw') return series;
  const n = series.length;
  if (n === 0) return [];
  if (mode === 'zscore') {
    const mean = series.reduce((a, b) => a + b, 0) / n;
    const std = Math.sqrt(series.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / n) || 1;
    return series.map((v) => Number(((v - mean) / std).toFixed(4)));
  }
  const min = Math.min(...series);
  const max = Math.max(...series);
  const span = max - min || 1;
  return series.map((v) => Number(((v - min) / span).toFixed(4)));
}

export function pearsonCorrelation(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 2) return 0;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  if (den === 0) return 0;
  return Number(Math.max(-1, Math.min(1, num / den)).toFixed(3));
}

export function computeDomainRadarMetrics(dataset: ResearchDataset, processed: number[]): number[] {
  if (processed.length === 0) return [0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
  const mean = processed.reduce((a, b) => a + b, 0) / processed.length;
  const std = Math.sqrt(processed.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / processed.length) || 0.001;
  const min = Math.min(...processed);
  const max = Math.max(...processed);
  const span = max - min || 1;

  // Spectral slope proxy (sum of absolute first differences)
  let diffSum = 0;
  for (let i = 1; i < processed.length; i++) {
    diffSum += Math.abs(processed[i] - processed[i - 1]);
  }
  const volatility = Math.min(1, diffSum / (processed.length * span * 0.6));
  const peakRatio = Math.min(1, Math.abs(max - mean) / (span || 1));
  const sampleFidelity = Math.min(1, Math.log10(Math.max(1, dataset.samplingRateHz) + 1) / 4.5);
  const cohortPower = Math.min(1, Math.log10(Math.max(1, dataset.subjectCount) + 1) / 3.0);
  const crossLinks = Math.min(1, (dataset.linkedDomains.length + 1) / 5);
  const stability = Math.max(0.12, Math.min(1, 1 - std / (Math.abs(mean) + span + 1)));

  return [
    Number(sampleFidelity.toFixed(2)),
    Number(cohortPower.toFixed(2)),
    Number(crossLinks.toFixed(2)),
    Number(volatility.toFixed(2)),
    Number(peakRatio.toFixed(2)),
    Number(stability.toFixed(2)),
  ];
}
