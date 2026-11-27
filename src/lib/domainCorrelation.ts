import { ALL_DOMAINS, type ResearchDataset, type ScientificDomain } from '../types/synapse';

export interface DomainPaletteEntry {
  domain: ScientificDomain;
  shortLabel: string;
  color: string;
}

export const DOMAIN_PALETTE: Record<ScientificDomain, DomainPaletteEntry> = {
  Physiology: {
    domain: 'Physiology',
    shortLabel: 'Physiology',
    color: '#2563EB',
  },
  Neuroscience: {
    domain: 'Neuroscience',
    shortLabel: 'Neuroscience',
    color: '#0891B2',
  },
  'Cardiopulmonary & Autonomic': {
    domain: 'Cardiopulmonary & Autonomic',
    shortLabel: 'Cardiopulm.',
    color: '#D97706',
  },
  'Biomechanics & Motor Control': {
    domain: 'Biomechanics & Motor Control',
    shortLabel: 'Biomechanics',
    color: '#059669',
  },
  'Genomics & Molecular Biology': {
    domain: 'Genomics & Molecular Biology',
    shortLabel: 'Genomics',
    color: '#7C3AED',
  },
  'Cognitive & Computational Psychiatry': {
    domain: 'Cognitive & Computational Psychiatry',
    shortLabel: 'Cog. Psych.',
    color: '#DB2777',
  },
  'Endocrinology & Metabolic': {
    domain: 'Endocrinology & Metabolic',
    shortLabel: 'Endocrinology',
    color: '#0F766E',
  },
};

interface MarkerRule {
  label: string;
  pattern: RegExp;
}

const PHYSIOLOGICAL_MARKER_RULES: MarkerRule[] = [
  {
    label: 'EEG / Cortical Oscillations',
    pattern: /\b(eeg|theta|alpha|beta|delta|gamma|lfp|spike|cortical|cortex|scalp|frn|nrem|rem)\b/i,
  },
  {
    label: 'Autonomic / Vagal HRV',
    pattern: /\b(ecg|hrv|rmssd|vagal|autonomic|baroreflex|hr-?bpm|hr-?instant|pupil|noradrenergic|abp)\b/i,
  },
  {
    label: 'Respiratory / Oxygenation',
    pattern: /\b(resp|spo2|vo2|etco2|nirs|o2hb|hhb|tsi|ventilation|rer|chemoreflex|oximetry|capnography)\b/i,
  },
  {
    label: 'Neuromuscular / Motor',
    pattern: /\b(emg|semg|grf|torque|gait|kinematics|motor|corticomuscular|soleus|flexor|muscle|reach)\b/i,
  },
  {
    label: 'Endocrine / Metabolic',
    pattern: /\b(cortisol|glucose|cgm|insulin|glp-?1|acth|lactate|hpa|metabolic|calorimetry|postprandial)\b/i,
  },
  {
    label: 'Inflammatory / Molecular',
    pattern: /\b(il-?6|tnf|crp|rna|methyl|arntl|bmal1|per2|nr1d1|cytokine|transcript|proteomic|epigenetic)\b/i,
  },
  {
    label: 'Sleep / Circadian',
    pattern: /\b(sleep|polysomnography|circadian|melatonin|slow-wave|csf|glymphatic|coretemp|ultradian)\b/i,
  },
];

interface ProtocolTagRule {
  label: string;
  pattern: RegExp;
}

const PROTOCOL_TAG_RULES: ProtocolTagRule[] = [
  { label: 'Cognitive & Decision Load', pattern: /\b(working memory|n-back|decision|reinforcement|learning|cognitive)\b/i },
  { label: 'Stress & Perturbation', pattern: /\b(stress|perturbed|rebreathing|hypercapnic|hypoxic|phase-shift|postural)\b/i },
  { label: 'Exercise & Ergometry', pattern: /\b(ergometry|endurance|treadmill|walking|exercise|tracking|force)\b/i },
  { label: 'Circadian & Sleep Protocol', pattern: /\b(circadian|constant routine|whole-night|sleep|awakening|ultradian)\b/i },
  { label: 'Multi-Modal Co-Registration', pattern: /\b(synchronized|simultaneous|co-registered|paired|multi-modal|dual)\b/i },
];

export function extractPhysiologicalMarkers(dataset: ResearchDataset): string[] {
  const corpus = [
    dataset.title,
    dataset.summary,
    dataset.modality,
    dataset.unit,
    ...(dataset.channels || []),
  ].join(' ');

  const markers: string[] = [];
  for (const rule of PHYSIOLOGICAL_MARKER_RULES) {
    if (rule.pattern.test(corpus)) {
      markers.push(rule.label);
    }
  }
  return markers;
}

export function getSamplingRegimeTag(samplingRateHz: number): string {
  if (samplingRateHz >= 100) return 'High-Rate (≥100 Hz)';
  if (samplingRateHz >= 1) return 'Mid-Rate (1–99 Hz)';
  return 'Ultradian / Slow (<1 Hz)';
}

export function extractMetadataTags(dataset: ResearchDataset): string[] {
  const tags = new Set<string>();
  tags.add(`Format: ${dataset.format}`);
  tags.add(getSamplingRegimeTag(dataset.samplingRateHz));

  const corpus = `${dataset.title} ${dataset.summary} ${dataset.modality}`;
  for (const rule of PROTOCOL_TAG_RULES) {
    if (rule.pattern.test(corpus)) {
      tags.add(rule.label);
    }
  }

  if (dataset.accessTier === 'controlled' || dataset.primaryDomain === 'Genomics & Molecular Biology') {
    tags.add('Controlled Access');
  }

  return Array.from(tags);
}

export interface DomainGraphNode {
  id: string;
  dataset: ResearchDataset;
  accession: string;
  title: string;
  domain: ScientificDomain;
  color: string;
  subjectCount: number;
  markers: string[];
  metadataTags: string[];
  degree: number;
  // Mutable simulation coordinates managed by d3-force
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface DomainGraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceDomain: ScientificDomain;
  targetDomain: ScientificDomain;
  isCrossDomain: boolean;
  sameCohort: boolean;
  score: number; // 0..1 composite metadata & marker linkage index
  sharedMarkers: string[];
  sharedMetadataTags: string[];
  sharedDomainBridges: ScientificDomain[];
  directDomainLink: boolean;
}

export interface DomainPairAggregate {
  domainA: ScientificDomain;
  domainB: ScientificDomain;
  weight: number;
  edgeCount: number;
  edges: DomainGraphEdge[];
  topMarkers: string[];
}

export interface DomainCorrelationResult {
  nodes: DomainGraphNode[];
  edges: DomainGraphEdge[];
  allEdges: DomainGraphEdge[];
  activeDomains: ScientificDomain[];
  chordMatrix: number[][];
  domainPairs: DomainPairAggregate[];
  availableMarkers: { label: string; count: number }[];
  crossDomainEdgeCount: number;
  strongestEdge: DomainGraphEdge | null;
}

function computePairEdge(
  a: ResearchDataset,
  aMarkers: string[],
  aTags: string[],
  b: ResearchDataset,
  bMarkers: string[],
  bTags: string[]
): DomainGraphEdge | null {
  const aMarkerSet = new Set(aMarkers);
  const sharedMarkers = bMarkers.filter((m) => aMarkerSet.has(m));
  const markerUnion = new Set([...aMarkers, ...bMarkers]).size || 1;
  const markerJaccard = sharedMarkers.length / markerUnion;

  const aTagSet = new Set(aTags);
  const sharedMetadataTags = bTags.filter((t) => aTagSet.has(t));
  const tagUnion = new Set([...aTags, ...bTags]).size || 1;
  const tagJaccard = sharedMetadataTags.length / tagUnion;

  const aDomains = new Set<ScientificDomain>([a.primaryDomain, ...a.linkedDomains]);
  const bDomains = new Set<ScientificDomain>([b.primaryDomain, ...b.linkedDomains]);
  const sharedDomainBridges = ALL_DOMAINS.filter((d) => aDomains.has(d) && bDomains.has(d));

  const directDomainLink =
    a.linkedDomains.includes(b.primaryDomain) || b.linkedDomains.includes(a.primaryDomain);
  const mutualDomainLink =
    a.linkedDomains.includes(b.primaryDomain) && b.linkedDomains.includes(a.primaryDomain);

  const isCrossDomain = a.primaryDomain !== b.primaryDomain;
  const sameCohort = Boolean(
    a.cohortGroupId && b.cohortGroupId && a.cohortGroupId.trim() === b.cohortGroupId.trim()
  );

  // Composite potential relationship index (0.00 to 1.00) grounded strictly in
  // shared physiological markers, declared cross-domain links, and shared metadata tags.
  let score = 0;
  score += Math.min(0.45, sharedMarkers.length * 0.16 + markerJaccard * 0.2);
  score += mutualDomainLink ? 0.3 : directDomainLink ? 0.2 : Math.min(0.14, sharedDomainBridges.length * 0.07);
  score += Math.min(0.25, sharedMetadataTags.length * 0.06 + tagJaccard * 0.12);
  if (sameCohort) score += 0.1;

  const clamped = Number(Math.min(0.99, score).toFixed(2));
  if (clamped < 0.12) return null;

  return {
    id: `${a.id}__${b.id}`,
    sourceId: a.id,
    targetId: b.id,
    sourceDomain: a.primaryDomain,
    targetDomain: b.primaryDomain,
    isCrossDomain,
    sameCohort,
    score: clamped,
    sharedMarkers,
    sharedMetadataTags,
    sharedDomainBridges,
    directDomainLink,
  };
}

export function buildDomainCorrelationGraph(
  datasets: ResearchDataset[],
  options: {
    minScore: number;
    crossDomainOnly: boolean;
    markerFilter: string | null;
  }
): DomainCorrelationResult {
  const markersById = new Map<string, string[]>();
  const tagsById = new Map<string, string[]>();
  const markerCounts = new Map<string, number>();

  for (const ds of datasets) {
    const markers = extractPhysiologicalMarkers(ds);
    const tags = extractMetadataTags(ds);
    markersById.set(ds.id, markers);
    tagsById.set(ds.id, tags);
    for (const m of markers) {
      markerCounts.set(m, (markerCounts.get(m) || 0) + 1);
    }
  }

  const allEdges: DomainGraphEdge[] = [];
  for (let i = 0; i < datasets.length; i++) {
    for (let j = i + 1; j < datasets.length; j++) {
      const a = datasets[i];
      const b = datasets[j];
      const edge = computePairEdge(
        a,
        markersById.get(a.id) || [],
        tagsById.get(a.id) || [],
        b,
        markersById.get(b.id) || [],
        tagsById.get(b.id) || []
      );
      if (edge) allEdges.push(edge);
    }
  }

  allEdges.sort((x, y) => y.score - x.score);

  const edges = allEdges.filter((edge) => {
    if (edge.score < options.minScore) return false;
    if (options.crossDomainOnly && !edge.isCrossDomain) return false;
    if (options.markerFilter && !edge.sharedMarkers.includes(options.markerFilter)) return false;
    return true;
  });

  const degreeMap = new Map<string, number>();
  for (const e of edges) {
    degreeMap.set(e.sourceId, (degreeMap.get(e.sourceId) || 0) + 1);
    degreeMap.set(e.targetId, (degreeMap.get(e.targetId) || 0) + 1);
  }

  const nodes: DomainGraphNode[] = datasets.map((ds) => ({
    id: ds.id,
    dataset: ds,
    accession: ds.accession,
    title: ds.title,
    domain: ds.primaryDomain,
    color: DOMAIN_PALETTE[ds.primaryDomain]?.color || '#2563EB',
    subjectCount: ds.subjectCount,
    markers: markersById.get(ds.id) || [],
    metadataTags: tagsById.get(ds.id) || [],
    degree: degreeMap.get(ds.id) || 0,
  }));

  // Build domain-by-domain chord matrix over ALL_DOMAINS that appear in datasets
  const activeDomains = ALL_DOMAINS.filter((d) => datasets.some((ds) => ds.primaryDomain === d));
  const domainIdx = new Map<ScientificDomain, number>(activeDomains.map((d, i) => [d, i]));
  const nDom = activeDomains.length;
  const chordMatrix: number[][] = Array.from({ length: nDom }, () => Array(nDom).fill(0));
  const pairMap = new Map<string, DomainPairAggregate>();

  for (const edge of edges) {
    const i = domainIdx.get(edge.sourceDomain);
    const j = domainIdx.get(edge.targetDomain);
    if (i === undefined || j === undefined) continue;
    chordMatrix[i][j] = Number((chordMatrix[i][j] + edge.score).toFixed(3));
    if (i !== j) {
      chordMatrix[j][i] = Number((chordMatrix[j][i] + edge.score).toFixed(3));
    }

    const [dA, dB] = i <= j ? [edge.sourceDomain, edge.targetDomain] : [edge.targetDomain, edge.sourceDomain];
    const key = `${dA}__${dB}`;
    const existing = pairMap.get(key);
    if (existing) {
      existing.weight = Number((existing.weight + edge.score).toFixed(2));
      existing.edgeCount += 1;
      existing.edges.push(edge);
    } else {
      pairMap.set(key, {
        domainA: dA,
        domainB: dB,
        weight: edge.score,
        edgeCount: 1,
        edges: [edge],
        topMarkers: [],
      });
    }
  }

  const domainPairs = Array.from(pairMap.values()).map((agg) => {
    const counts = new Map<string, number>();
    for (const e of agg.edges) {
      for (const m of e.sharedMarkers) {
        counts.set(m, (counts.get(m) || 0) + 1);
      }
    }
    const topMarkers = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([m]) => m);
    return { ...agg, topMarkers };
  });

  domainPairs.sort((a, b) => b.weight - a.weight);

  const availableMarkers = Array.from(markerCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([label, count]) => ({ label, count }));

  return {
    nodes,
    edges,
    allEdges,
    activeDomains,
    chordMatrix,
    domainPairs,
    availableMarkers,
    crossDomainEdgeCount: edges.filter((e) => e.isCrossDomain).length,
    strongestEdge: edges[0] || null,
  };
}
