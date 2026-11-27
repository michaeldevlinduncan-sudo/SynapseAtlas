import { computeSha256Hex } from './cryptoAndFormats';
import type {
  AnnotationCategory,
  DatasetAnnotation,
  NormalizationMode,
  ResearchDataset,
  ScientificDomain,
  StandardizedFormat,
} from '../types/synapse';

export const PIPELINE_SCHEMA_VERSION = 'synapseatlas.workbench-pipeline.v1' as const;

export const ALL_ANNOTATION_CATEGORIES: AnnotationCategory[] = [
  'Observation',
  'Artifact Flag',
  'Cross-Domain Link',
  'Protocol Note',
];

export interface SerializedPipelineDataset {
  id: string;
  accession: string;
  title: string;
  primaryDomain: ScientificDomain;
  format: StandardizedFormat;
  timeOffsetSec: number;
}

export interface SerializedPipelineAnnotation {
  id: string;
  datasetId: string;
  datasetAccession: string;
  category: AnnotationCategory;
  timeSec: number;
  body: string;
  authorName: string;
  createdAtIso: string;
}

export interface WorkbenchPipelineSpec {
  schema: typeof PIPELINE_SCHEMA_VERSION;
  name: string;
  notes?: string;
  exportedAt: string;
  exportedBy: string;
  sha256?: string;
  calibration: {
    normalization: NormalizationMode;
    smoothingWindow: number;
    windowStartIdx: number;
    windowEndIdx: number;
    windowStartSec: number;
    windowEndSec: number;
    globalTimeOffsetSec: number;
  };
  datasets: SerializedPipelineDataset[];
  annotationLayers: {
    visible: boolean;
    enabledCategories: AnnotationCategory[];
    pins: SerializedPipelineAnnotation[];
  };
}

export interface BuildPipelineInput {
  name: string;
  notes?: string;
  exportedBy: string;
  normalization: NormalizationMode;
  smoothingWindow: number;
  windowStartIdx: number;
  windowEndIdx: number;
  globalTimeOffsetSec: number;
  datasets: ResearchDataset[];
  datasetOffsetsSec: Record<string, number>;
  showPinOverlay: boolean;
  enabledCategories: AnnotationCategory[];
  pins: (DatasetAnnotation & { datasetAccession?: string })[];
  includePins: boolean;
}

export interface ParsedPipelineResult {
  valid: boolean;
  error?: string;
  spec?: WorkbenchPipelineSpec;
  matchedDatasetIds: string[];
  unmatchedAccessions: string[];
  checksumStatus: 'verified' | 'mismatch' | 'absent';
  importedAnnotations: DatasetAnnotation[];
}

/**
 * Shifts a discrete 2.5s-sampled series by a time offset in seconds.
 * Positive offset shifts the trace forward (later in time); negative shifts earlier.
 */
export function shiftSeriesByOffset(series: number[], offsetSec: number, stepSec = 2.5): number[] {
  if (!series.length || Math.abs(offsetSec) < 0.01) return series;
  const shiftSamples = Math.round(offsetSec / stepSec);
  if (shiftSamples === 0) return series;
  const n = series.length;
  return series.map((_, i) => {
    const srcIdx = Math.max(0, Math.min(n - 1, i - shiftSamples));
    return series[srcIdx];
  });
}

function canonicalPipelineBody(spec: Omit<WorkbenchPipelineSpec, 'sha256'>): string {
  return JSON.stringify({
    schema: spec.schema,
    name: spec.name,
    notes: spec.notes ?? '',
    calibration: spec.calibration,
    datasets: spec.datasets,
    annotationLayers: spec.annotationLayers,
  });
}

export async function buildWorkbenchPipelineSpec(
  input: BuildPipelineInput
): Promise<WorkbenchPipelineSpec> {
  const cleanName = input.name.trim().slice(0, 120) || 'Untitled Cross-Domain Pipeline';
  const cleanNotes = input.notes?.trim().slice(0, 600);

  const accessionById = new Map<string, string>();
  for (const ds of input.datasets) {
    accessionById.set(ds.id, ds.accession);
  }

  const serializedDatasets: SerializedPipelineDataset[] = input.datasets.map((ds) => ({
    id: ds.id,
    accession: ds.accession,
    title: ds.title,
    primaryDomain: ds.primaryDomain,
    format: ds.format,
    timeOffsetSec: Number((input.datasetOffsetsSec[ds.id] ?? 0).toFixed(1)),
  }));

  const serializedPins: SerializedPipelineAnnotation[] = input.includePins
    ? input.pins.map((p) => ({
        id: p.id,
        datasetId: p.datasetId,
        datasetAccession: p.datasetAccession || accessionById.get(p.datasetId) || p.datasetId,
        category: p.category,
        timeSec: Number(p.timeSec.toFixed(1)),
        body: p.body,
        authorName: p.authorName,
        createdAtIso: new Date(p.createdAtMs || Date.now()).toISOString(),
      }))
    : [];

  const unsignedSpec: Omit<WorkbenchPipelineSpec, 'sha256'> = {
    schema: PIPELINE_SCHEMA_VERSION,
    name: cleanName,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    exportedAt: new Date().toISOString(),
    exportedBy: input.exportedBy.trim().slice(0, 100) || 'SynapseAtlas Researcher',
    calibration: {
      normalization: input.normalization,
      smoothingWindow: input.smoothingWindow,
      windowStartIdx: input.windowStartIdx,
      windowEndIdx: input.windowEndIdx,
      windowStartSec: Number((input.windowStartIdx * 2.5).toFixed(1)),
      windowEndSec: Number((input.windowEndIdx * 2.5).toFixed(1)),
      globalTimeOffsetSec: Number(input.globalTimeOffsetSec.toFixed(1)),
    },
    datasets: serializedDatasets,
    annotationLayers: {
      visible: input.showPinOverlay,
      enabledCategories:
        input.enabledCategories.length > 0 ? input.enabledCategories : [...ALL_ANNOTATION_CATEGORIES],
      pins: serializedPins,
    },
  };

  const sha256 = await computeSha256Hex(canonicalPipelineBody(unsignedSpec));
  return { ...unsignedSpec, sha256 };
}

export function buildPipelineFilename(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return `synapseatlas-pipeline-${slug || 'workbench'}.json`;
}

function isValidNormalization(val: unknown): val is NormalizationMode {
  return val === 'raw' || val === 'zscore' || val === 'minmax';
}

function isValidCategory(val: unknown): val is AnnotationCategory {
  return (
    val === 'Observation' ||
    val === 'Artifact Flag' ||
    val === 'Cross-Domain Link' ||
    val === 'Protocol Note'
  );
}

export async function parseAndValidatePipelineJson(
  rawJson: string,
  catalogDatasets: ResearchDataset[]
): Promise<ParsedPipelineResult> {
  const emptyFail = (error: string): ParsedPipelineResult => ({
    valid: false,
    error,
    matchedDatasetIds: [],
    unmatchedAccessions: [],
    checksumStatus: 'absent',
    importedAnnotations: [],
  });

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return emptyFail('Invalid JSON syntax. Please provide a valid SynapseAtlas pipeline file.');
  }

  if (!parsed || typeof parsed !== 'object') {
    return emptyFail('Pipeline JSON root must be an object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schema !== PIPELINE_SCHEMA_VERSION) {
    return emptyFail(
      `Unsupported pipeline schema. Expected "${PIPELINE_SCHEMA_VERSION}".`
    );
  }

  const cal = obj.calibration as Record<string, unknown> | undefined;
  if (!cal || typeof cal !== 'object' || !isValidNormalization(cal.normalization)) {
    return emptyFail('Missing or invalid calibration block (normalization required).');
  }

  const rawDatasets = Array.isArray(obj.datasets) ? obj.datasets : [];
  if (rawDatasets.length < 2 || rawDatasets.length > 4) {
    return emptyFail('Pipeline must specify between 2 and 4 datasets for workbench loading.');
  }

  const byId = new Map<string, ResearchDataset>();
  const byAccession = new Map<string, ResearchDataset>();
  for (const ds of catalogDatasets) {
    byId.set(ds.id, ds);
    byAccession.set(ds.accession.toUpperCase(), ds);
  }

  const matchedDatasetIds: string[] = [];
  const unmatchedAccessions: string[] = [];
  const normalizedDatasets: SerializedPipelineDataset[] = [];
  const resolvedIdByImportedId = new Map<string, string>();

  for (const item of rawDatasets) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    const rawId = typeof d.id === 'string' ? d.id.trim() : '';
    const rawAcc = typeof d.accession === 'string' ? d.accession.trim() : '';
    const offsetRaw = typeof d.timeOffsetSec === 'number' && Number.isFinite(d.timeOffsetSec)
      ? Math.max(-25, Math.min(25, d.timeOffsetSec))
      : 0;

    const found =
      (rawId ? byId.get(rawId) : undefined) ||
      (rawAcc ? byAccession.get(rawAcc.toUpperCase()) : undefined);

    if (found) {
      if (!matchedDatasetIds.includes(found.id)) {
        matchedDatasetIds.push(found.id);
      }
      if (rawId) resolvedIdByImportedId.set(rawId, found.id);
      if (rawAcc) resolvedIdByImportedId.set(rawAcc.toUpperCase(), found.id);
      normalizedDatasets.push({
        id: found.id,
        accession: found.accession,
        title: found.title,
        primaryDomain: found.primaryDomain,
        format: found.format,
        timeOffsetSec: Number(offsetRaw.toFixed(1)),
      });
    } else {
      unmatchedAccessions.push(rawAcc || rawId || 'unknown');
    }
  }

  if (matchedDatasetIds.length < 2) {
    return emptyFail(
      `Only ${matchedDatasetIds.length} dataset(s) matched the current repository catalog (${unmatchedAccessions.join(', ')} not found).`
    );
  }

  const smoothingRaw = Number(cal.smoothingWindow ?? 3);
  const smoothingWindow = Math.max(1, Math.min(9, Math.round(smoothingRaw) | 1));
  const winStartIdx = Math.max(0, Math.min(36, Math.round(Number(cal.windowStartIdx ?? 0))));
  const winEndIdx = Math.max(
    winStartIdx + 6,
    Math.min(47, Math.round(Number(cal.windowEndIdx ?? 47)))
  );
  const globalTimeOffsetSec =
    typeof cal.globalTimeOffsetSec === 'number' && Number.isFinite(cal.globalTimeOffsetSec)
      ? Number(Math.max(-30, Math.min(30, cal.globalTimeOffsetSec)).toFixed(1))
      : 0;

  const rawLayers = (obj.annotationLayers ?? {}) as Record<string, unknown>;
  const visible = typeof rawLayers.visible === 'boolean' ? rawLayers.visible : true;
  const rawCats = Array.isArray(rawLayers.enabledCategories)
    ? rawLayers.enabledCategories.filter(isValidCategory)
    : [];
  const enabledCategories =
    rawCats.length > 0 ? rawCats : [...ALL_ANNOTATION_CATEGORIES];

  const rawPins = Array.isArray(rawLayers.pins) ? rawLayers.pins : [];
  const normalizedPins: SerializedPipelineAnnotation[] = [];
  const importedAnnotations: DatasetAnnotation[] = [];

  for (let i = 0; i < rawPins.length && i < 80; i++) {
    const p = rawPins[i];
    if (!p || typeof p !== 'object') continue;
    const rec = p as Record<string, unknown>;
    const rawDsId = typeof rec.datasetId === 'string' ? rec.datasetId.trim() : '';
    const rawAcc = typeof rec.datasetAccession === 'string' ? rec.datasetAccession.trim() : '';
    const resolvedDsId =
      resolvedIdByImportedId.get(rawDsId) ||
      resolvedIdByImportedId.get(rawAcc.toUpperCase()) ||
      (matchedDatasetIds.includes(rawDsId) ? rawDsId : undefined);
    if (!resolvedDsId) continue;

    const body = typeof rec.body === 'string' ? rec.body.trim().slice(0, 1000) : '';
    if (body.length < 2) continue;

    const timeSec =
      typeof rec.timeSec === 'number' && Number.isFinite(rec.timeSec)
        ? Math.max(0, Math.min(86400, rec.timeSec))
        : 0;
    const category: AnnotationCategory = isValidCategory(rec.category)
      ? rec.category
      : 'Observation';
    const authorName =
      typeof rec.authorName === 'string' && rec.authorName.trim().length > 0
        ? rec.authorName.trim().slice(0, 100)
        : 'Collaborator';
    const createdAtIso =
      typeof rec.createdAtIso === 'string' && !Number.isNaN(Date.parse(rec.createdAtIso))
        ? rec.createdAtIso
        : new Date().toISOString();
    const id =
      typeof rec.id === 'string' && rec.id.trim().length > 0
        ? rec.id.trim().slice(0, 96)
        : `imp_${Date.now()}_${i}`;

    normalizedPins.push({
      id,
      datasetId: resolvedDsId,
      datasetAccession: byId.get(resolvedDsId)?.accession || rawAcc || resolvedDsId,
      category,
      timeSec: Number(timeSec.toFixed(1)),
      body,
      authorName,
      createdAtIso,
    });

    importedAnnotations.push({
      id,
      datasetId: resolvedDsId,
      authorId: 'imported-pipeline',
      authorName,
      category,
      timeSec: Number(timeSec.toFixed(1)),
      body,
      visibility: 'public',
      createdAtMs: Date.parse(createdAtIso),
    });
  }

  // Verify SHA-256 integrity if present in the original payload
  let checksumStatus: 'verified' | 'mismatch' | 'absent' = 'absent';
  if (typeof obj.sha256 === 'string' && /^[a-f0-9]{64}$/.test(obj.sha256)) {
    const unsignedOriginal: Omit<WorkbenchPipelineSpec, 'sha256'> = {
      schema: PIPELINE_SCHEMA_VERSION,
      name: typeof obj.name === 'string' ? obj.name : '',
      ...(typeof obj.notes === 'string' && obj.notes.length > 0 ? { notes: obj.notes } : {}),
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : '',
      exportedBy: typeof obj.exportedBy === 'string' ? obj.exportedBy : '',
      calibration: obj.calibration as WorkbenchPipelineSpec['calibration'],
      datasets: obj.datasets as SerializedPipelineDataset[],
      annotationLayers: obj.annotationLayers as WorkbenchPipelineSpec['annotationLayers'],
    };
    const expectedHash = await computeSha256Hex(canonicalPipelineBody(unsignedOriginal));
    checksumStatus = expectedHash === obj.sha256 ? 'verified' : 'mismatch';
  }

  const spec: WorkbenchPipelineSpec = {
    schema: PIPELINE_SCHEMA_VERSION,
    name:
      typeof obj.name === 'string' && obj.name.trim().length > 0
        ? obj.name.trim().slice(0, 120)
        : 'Imported Workbench Pipeline',
    ...(typeof obj.notes === 'string' && obj.notes.trim().length > 0
      ? { notes: obj.notes.trim().slice(0, 600) }
      : {}),
    exportedAt:
      typeof obj.exportedAt === 'string' && obj.exportedAt.length > 0
        ? obj.exportedAt
        : new Date().toISOString(),
    exportedBy:
      typeof obj.exportedBy === 'string' && obj.exportedBy.trim().length > 0
        ? obj.exportedBy.trim().slice(0, 100)
        : 'Collaborator',
    ...(typeof obj.sha256 === 'string' ? { sha256: obj.sha256 } : {}),
    calibration: {
      normalization: cal.normalization,
      smoothingWindow,
      windowStartIdx: winStartIdx,
      windowEndIdx: winEndIdx,
      windowStartSec: Number((winStartIdx * 2.5).toFixed(1)),
      windowEndSec: Number((winEndIdx * 2.5).toFixed(1)),
      globalTimeOffsetSec,
    },
    datasets: normalizedDatasets,
    annotationLayers: {
      visible,
      enabledCategories,
      pins: normalizedPins,
    },
  };

  return {
    valid: true,
    spec,
    matchedDatasetIds,
    unmatchedAccessions,
    checksumStatus,
    importedAnnotations,
  };
}
