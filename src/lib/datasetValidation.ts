import type { ResearchDataset } from '../types/synapse';

export type ValidationTier = 'optimal' | 'caution' | 'critical';

export interface ProtocolCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface DatasetValidationMetrics {
  datasetId: string;
  accession: string;
  title: string;
  format: string;
  // Signal-to-noise ratio (dB)
  snrDb: number;
  snrNormalizedPct: number; // 0-100 mapped across 0..35 dB
  signalRms: number;
  noiseRms: number;
  snrTier: ValidationTier;
  snrLabel: string;
  // Missing value percentage & dropout diagnostics
  totalSamples: number;
  finiteSamples: number;
  missingCount: number;
  missingPct: number;
  flatlineCount: number;
  flatlinePct: number;
  missingTier: ValidationTier;
  missingLabel: string;
  // Protocol completeness score
  protocolScorePct: number;
  passedChecks: number;
  totalChecks: number;
  protocolTier: ValidationTier;
  protocolLabel: string;
  checks: ProtocolCheckItem[];
  // Per-sample validity flags for timeline strip visualization
  sampleStatus: ('valid' | 'missing' | 'flatline')[];
}

export interface CatalogValidationAggregate {
  datasetCount: number;
  meanSnrDb: number;
  meanMissingPct: number;
  meanProtocolScorePct: number;
  allOptimalCount: number;
  items: DatasetValidationMetrics[];
}

/**
 * Computes deterministic signal quality (SNR via local smooth baseline vs high-frequency residual),
 * missing/non-finite & flatline percentages, and FAIR/protocol completeness from a ResearchDataset.
 */
export function computeDatasetValidation(dataset: ResearchDataset): DatasetValidationMetrics {
  const rawSeries = Array.isArray(dataset.sampleSeries) ? dataset.sampleSeries : [];
  const totalSamples = rawSeries.length;

  const sampleStatus: ('valid' | 'missing' | 'flatline')[] = [];
  const finiteValues: number[] = [];
  let missingCount = 0;
  let flatlineCount = 0;

  for (let i = 0; i < totalSamples; i++) {
    const v = rawSeries[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      missingCount++;
      sampleStatus.push('missing');
    } else {
      finiteValues.push(v);
      const isFlat =
        i > 0 &&
        typeof rawSeries[i - 1] === 'number' &&
        Number.isFinite(rawSeries[i - 1]) &&
        Math.abs(v - rawSeries[i - 1]) < 1e-9;
      if (isFlat) {
        flatlineCount++;
        sampleStatus.push('flatline');
      } else {
        sampleStatus.push('valid');
      }
    }
  }

  const finiteSamples = finiteValues.length;
  const missingPct = totalSamples > 0 ? (missingCount / totalSamples) * 100 : 100;
  const flatlinePct = totalSamples > 0 ? (flatlineCount / totalSamples) * 100 : 0;

  // Compute Signal-to-Noise Ratio (dB) using centered weighted smoothing (1-2-1 kernel) vs residual
  let signalRms = 0;
  let noiseRms = 0;
  let snrDb = 0;

  if (finiteValues.length >= 3) {
    const mean = finiteValues.reduce((acc, v) => acc + v, 0) / finiteValues.length;
    const smooth: number[] = [];
    const residual: number[] = [];

    for (let i = 0; i < finiteValues.length; i++) {
      const prev = i > 0 ? finiteValues[i - 1] : finiteValues[i];
      const curr = finiteValues[i];
      const next = i < finiteValues.length - 1 ? finiteValues[i + 1] : finiteValues[i];
      const s = (prev + 2 * curr + next) / 4;
      smooth.push(s - mean);
      residual.push(curr - s);
    }

    const sigVar = smooth.reduce((acc, v) => acc + v * v, 0) / smooth.length;
    const noiseVar = residual.reduce((acc, v) => acc + v * v, 0) / residual.length;
    signalRms = Math.sqrt(sigVar);
    noiseRms = Math.sqrt(noiseVar);

    if (sigVar > 1e-12 && noiseVar > 1e-12) {
      snrDb = 10 * Math.log10(sigVar / noiseVar);
    } else if (sigVar > 1e-12 && noiseVar <= 1e-12) {
      snrDb = 35;
    } else {
      snrDb = 0;
    }
    snrDb = Math.max(0, Math.min(40, snrDb));
  }

  const snrNormalizedPct = Math.max(0, Math.min(100, (snrDb / 35) * 100));
  const snrTier: ValidationTier = snrDb >= 18 ? 'optimal' : snrDb >= 10 ? 'caution' : 'critical';
  const snrLabel =
    snrTier === 'optimal' ? 'High fidelity' : snrTier === 'caution' ? 'Moderate noise' : 'Low SNR';

  const missingTier: ValidationTier =
    missingPct === 0 && flatlinePct < 5
      ? 'optimal'
      : missingPct <= 5 && flatlinePct < 15
      ? 'caution'
      : 'critical';
  const missingLabel =
    missingTier === 'optimal'
      ? 'Complete series'
      : missingTier === 'caution'
      ? 'Minor gaps'
      : 'Data dropouts';

  // Evaluate 8 transparent protocol & FAIR metadata completeness criteria
  const hasCanonicalAccession = /^[A-Z0-9-]{5,40}$/i.test(dataset.accession || '');
  const hasProtocolSummary =
    (dataset.summary || '').trim().length >= 24 && (dataset.modality || '').trim().length >= 2;
  const hasCalibrationMeta =
    (dataset.unit || '').trim().length >= 1 &&
    Number.isFinite(dataset.samplingRateHz) &&
    dataset.samplingRateHz > 0;
  const hasCohortBoundary =
    Number.isFinite(dataset.subjectCount) &&
    dataset.subjectCount >= 1 &&
    Boolean(dataset.cohortGroupId && dataset.cohortGroupId.trim().length > 0);
  const hasStandardAndLicense = Boolean(dataset.format) && Boolean(dataset.license);
  const hasDeidAttestation = Boolean(dataset.complianceStandard);
  const hasSha256 = typeof dataset.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(dataset.sha256);
  const hasChannelOrLinkage =
    (Array.isArray(dataset.channels) && dataset.channels.length > 0) ||
    typeof dataset.timeStepSec === 'number' ||
    Boolean(dataset.sourceUrl) ||
    Boolean(dataset.doi) ||
    (Array.isArray(dataset.linkedDomains) && dataset.linkedDomains.length > 0);

  const checks: ProtocolCheckItem[] = [
    {
      id: 'accession',
      label: 'Persistent accession ID',
      passed: hasCanonicalAccession,
      detail: hasCanonicalAccession ? dataset.accession : 'Missing canonical accession format',
    },
    {
      id: 'summary',
      label: 'Modality & protocol abstract',
      passed: hasProtocolSummary,
      detail: hasProtocolSummary ? `${dataset.modality}` : 'Protocol summary or modality incomplete',
    },
    {
      id: 'calibration',
      label: 'Sampling rate & physical unit',
      passed: hasCalibrationMeta,
      detail: hasCalibrationMeta
        ? `${dataset.samplingRateHz} Hz · ${dataset.unit}`
        : 'Requires positive sampling rate and unit',
    },
    {
      id: 'cohort',
      label: 'Cohort size & group identifier',
      passed: hasCohortBoundary,
      detail: hasCohortBoundary
        ? `n = ${dataset.subjectCount} · ${dataset.cohortGroupId}`
        : `n = ${dataset.subjectCount || 0} (missing cohort group ID)`,
    },
    {
      id: 'format',
      label: 'Standard schema & open licence',
      passed: hasStandardAndLicense,
      detail: `${dataset.format} · ${dataset.license}`,
    },
    {
      id: 'deid',
      label: 'De-identification attestation',
      passed: hasDeidAttestation,
      detail: dataset.complianceStandard || 'Not attested',
    },
    {
      id: 'sha256',
      label: 'Canonical SHA-256 digest',
      passed: hasSha256,
      detail: hasSha256 ? `${dataset.sha256.slice(0, 14)}…` : 'Missing 64-char SHA-256 hash',
    },
    {
      id: 'linkage',
      label: 'Channel / cross-domain linkage',
      passed: hasChannelOrLinkage,
      detail:
        dataset.channels && dataset.channels.length > 0
          ? `${dataset.channels.length} channels documented`
          : dataset.linkedDomains.length > 0
          ? `${dataset.linkedDomains.length} linked domain(s)`
          : 'No channel or cross-domain metadata',
    },
  ];

  const passedChecks = checks.filter((c) => c.passed).length;
  const totalChecks = checks.length;
  const protocolScorePct = Math.round((passedChecks / totalChecks) * 100);
  const protocolTier: ValidationTier =
    protocolScorePct >= 88 ? 'optimal' : protocolScorePct >= 63 ? 'caution' : 'critical';
  const protocolLabel =
    protocolTier === 'optimal'
      ? 'Protocol ready'
      : protocolTier === 'caution'
      ? 'Partial metadata'
      : 'Metadata gaps';

  return {
    datasetId: dataset.id,
    accession: dataset.accession,
    title: dataset.title,
    format: dataset.format,
    snrDb,
    snrNormalizedPct,
    signalRms,
    noiseRms,
    snrTier,
    snrLabel,
    totalSamples,
    finiteSamples,
    missingCount,
    missingPct,
    flatlineCount,
    flatlinePct,
    missingTier,
    missingLabel,
    protocolScorePct,
    passedChecks,
    totalChecks,
    protocolTier,
    protocolLabel,
    checks,
    sampleStatus,
  };
}

export function computeCatalogValidationSummary(
  datasets: ResearchDataset[]
): CatalogValidationAggregate {
  const items = datasets.map(computeDatasetValidation);
  const count = items.length;
  if (count === 0) {
    return {
      datasetCount: 0,
      meanSnrDb: 0,
      meanMissingPct: 0,
      meanProtocolScorePct: 0,
      allOptimalCount: 0,
      items: [],
    };
  }

  const meanSnrDb = items.reduce((acc, it) => acc + it.snrDb, 0) / count;
  const meanMissingPct = items.reduce((acc, it) => acc + it.missingPct, 0) / count;
  const meanProtocolScorePct = items.reduce((acc, it) => acc + it.protocolScorePct, 0) / count;
  const allOptimalCount = items.filter(
    (it) => it.snrTier === 'optimal' && it.missingTier === 'optimal' && it.protocolTier === 'optimal'
  ).length;

  return {
    datasetCount: count,
    meanSnrDb,
    meanMissingPct,
    meanProtocolScorePct,
    allOptimalCount,
    items,
  };
}
