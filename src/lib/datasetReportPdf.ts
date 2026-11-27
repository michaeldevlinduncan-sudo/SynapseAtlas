import { jsPDF } from 'jspdf';
import type { FormatValidationResult, ResearchDataset } from '../types/synapse';
import { computeDatasetValidation, type ValidationTier } from './datasetValidation';
import {
  buildDomainCorrelationGraph,
  DOMAIN_PALETTE,
  extractMetadataTags,
  extractPhysiologicalMarkers,
  type DomainGraphEdge,
} from './domainCorrelation';

export type DatasetReportPlotMode = 'focused-ego' | 'catalog-graph';

export interface DatasetReportOptions {
  plotMode: DatasetReportPlotMode;
  includeWaveform: boolean;
  includeServerValidation: boolean;
  liveSvgElement?: SVGSVGElement | null;
  liveVizMode?: 'network' | 'chord';
  serverValidation?: FormatValidationResult | null;
}

export interface GeneratedPdfReceipt {
  filename: string;
  bytes: number;
  pageCount: number;
  plotSource: 'live-svg' | 'focused-canvas';
  generatedAt: string;
}

const SLATE_900: [number, number, number] = [15, 23, 42];
const SLATE_700: [number, number, number] = [51, 65, 85];
const SLATE_500: [number, number, number] = [100, 116, 139];
const SLATE_300: [number, number, number] = [203, 213, 225];
const SLATE_200: [number, number, number] = [226, 232, 240];
const SLATE_50: [number, number, number] = [248, 250, 252];
const BLUE_600: [number, number, number] = [37, 99, 235];
const EMERALD_700: [number, number, number] = [4, 120, 87];
const AMBER_700: [number, number, number] = [180, 83, 9];
const ROSE_700: [number, number, number] = [190, 18, 60];

function tierRgb(tier: ValidationTier): [number, number, number] {
  if (tier === 'optimal') return EMERALD_700;
  if (tier === 'caution') return AMBER_700;
  return ROSE_700;
}

function safeFilenameSlug(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'dataset';
}

function formatDateIso(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  try {
    return new Date(ms).toISOString().slice(0, 10);
  } catch {
    return '—';
  }
}

/**
 * Serializes the live D3 SVG element from DomainCorrelationWidget into a high-DPI PNG data URL.
 * Returns null if the SVG cannot be rendered (e.g. empty graph or browser canvas taint).
 */
export async function captureLiveSvgToPngDataUrl(
  svgEl: SVGSVGElement | null | undefined,
  widthPx = 1520,
  heightPx = 780
): Promise<string | null> {
  if (!svgEl || typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    if (!clone.getAttribute('viewBox')) {
      clone.setAttribute('viewBox', '0 0 760 390');
    }
    clone.setAttribute('width', String(widthPx));
    clone.setAttribute('height', String(heightPx));

    // Prepend crisp white backdrop rect so transparency never renders dark
    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', '100%');
    bgRect.setAttribute('height', '100%');
    bgRect.setAttribute('fill', '#ffffff');
    clone.insertBefore(bgRect, clone.firstChild);

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(clone);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('SVG rasterization failed'));
        image.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = widthPx;
      canvas.height = heightPx;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, widthPx, heightPx);
      ctx.drawImage(img, 0, 0, widthPx, heightPx);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

/**
 * Renders a deterministic, publication-grade 2x DPI cross-domain correlation preview plot
 * centered on the selected dataset, showing weighted edges, shared physiological markers,
 * and domain palette legend.
 */
export function renderFocusedCorrelationCanvas(
  dataset: ResearchDataset,
  allDatasets: ResearchDataset[],
  widthPx = 1520,
  heightPx = 780
): { dataUrl: string; neighborEdges: DomainGraphEdge[] } {
  const graph = buildDomainCorrelationGraph(allDatasets, {
    minScore: 0.15,
    crossDomainOnly: false,
    markerFilter: null,
  });

  const neighborEdges = graph.edges
    .filter((e) => e.sourceId === dataset.id || e.targetId === dataset.id)
    .sort((a, b) => {
      if (a.isCrossDomain !== b.isCrossDomain) return a.isCrossDomain ? -1 : 1;
      return b.score - a.score;
    })
    .slice(0, 8);

  if (typeof document === 'undefined') {
    return { dataUrl: '', neighborEdges };
  }

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: '', neighborEdges };
  }

  const datasetById = new Map<string, ResearchDataset>(allDatasets.map((d) => [d.id, d]));

  // White clinical canvas
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthPx, heightPx);

  // Subtle laboratory coordinate grid
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 1.5;
  for (let gx = 120; gx < widthPx; gx += 120) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, heightPx - 64);
    ctx.stroke();
  }
  for (let gy = 100; gy < heightPx - 64; gy += 100) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(widthPx, gy);
    ctx.stroke();
  }

  const cx = widthPx / 2;
  const cy = (heightPx - 64) / 2;

  // Concentric linkage reference rings (0.75, 0.50, 0.25)
  const rings = [
    { r: 145, label: 'r_link >= 0.70' },
    { r: 235, label: '0.45' },
    { r: 315, label: '0.20' },
  ];
  ctx.save();
  ctx.setLineDash([6, 6]);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  for (const ring of rings) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, ring.r * 1.48, ring.r * 0.88, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Compute neighbor positions around focus node
  const neighborNodes = neighborEdges
    .map((edge, idx) => {
      const peerId = edge.sourceId === dataset.id ? edge.targetId : edge.sourceId;
      const peer = datasetById.get(peerId);
      if (!peer) return null;
      const count = neighborEdges.length;
      const angle = (idx / Math.max(1, count)) * Math.PI * 2 - Math.PI / 2;
      // Stronger linkage sits closer to the focus node
      const radialFactor = 1.0 - Math.min(0.85, Math.max(0.15, edge.score)) * 0.45;
      const rx = 430 * radialFactor;
      const ry = 250 * radialFactor;
      const x = cx + Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      const color = DOMAIN_PALETTE[peer.primaryDomain]?.color || '#2563EB';
      return { edge, peer, x, y, color, angle };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  // Draw edges first
  for (const n of neighborNodes) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(n.x, n.y);
    ctx.strokeStyle = n.edge.isCrossDomain ? '#64748b' : '#94a3b8';
    ctx.lineWidth = 2 + n.edge.score * 5;
    if (!n.edge.isCrossDomain) {
      ctx.setLineDash([10, 7]);
    }
    ctx.globalAlpha = n.edge.isCrossDomain ? 0.72 : 0.5;
    ctx.stroke();
    ctx.restore();

    // Midpoint linkage score readout
    const mx = cx + (n.x - cx) * 0.52;
    const my = cy + (n.y - cy) * 0.52;
    const scoreText = n.edge.score.toFixed(2);
    ctx.save();
    ctx.font = '600 20px ui-monospace, SFMono-Regular, Menlo, monospace';
    const textW = ctx.measureText(scoreText).width;
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(mx - textW / 2 - 10, my - 15, textW + 20, 30, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = n.edge.isCrossDomain ? '#1d4ed8' : '#475569';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(scoreText, mx, my + 1);
    ctx.restore();
  }

  // Draw neighbor nodes & labels
  for (const n of neighborNodes) {
    const nodeR = Math.max(18, Math.min(30, 14 + Math.sqrt(n.peer.subjectCount) * 0.85));

    ctx.beginPath();
    ctx.arc(n.x, n.y, nodeR, 0, Math.PI * 2);
    ctx.fillStyle = n.color;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    // Accession & short domain + top marker
    const shortAcc = n.peer.accession.replace('SATL-', '');
    const shortDom = DOMAIN_PALETTE[n.peer.primaryDomain]?.shortLabel || n.peer.primaryDomain;
    const topMarker = n.edge.sharedMarkers[0] || n.edge.sharedMetadataTags[0] || 'Domain bridge';

    const labelY = n.y + nodeR + 24;
    ctx.font = '700 21px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(shortAcc, n.x, labelY);

    ctx.font = '500 17px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText(`${shortDom} · ${topMarker.slice(0, 26)}`, n.x, labelY + 22);
  }

  // Draw central focused dataset node
  const focusColor = DOMAIN_PALETTE[dataset.primaryDomain]?.color || '#2563EB';
  const focusR = 34;

  // Calibrated dashed focus halo
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.arc(cx, cy, focusR + 12, 0, Math.PI * 2);
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(cx, cy, focusR, 0, Math.PI * 2);
  ctx.fillStyle = focusColor;
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // Central accession readout
  ctx.font = '700 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#1d4ed8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(dataset.accession, cx, cy + focusR + 34);

  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText(
    `${DOMAIN_PALETTE[dataset.primaryDomain]?.shortLabel || dataset.primaryDomain} (Selected · n=${dataset.subjectCount})`,
    cx,
    cy + focusR + 58
  );

  // Empty-neighbors note
  if (neighborNodes.length === 0) {
    ctx.font = '500 22px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.fillText(
      'No peer datasets share metadata tags or physiological markers above index 0.15.',
      cx,
      cy + 145
    );
  }

  // Bottom domain legend strip
  const legendTop = heightPx - 58;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, legendTop, widthPx, 58);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, legendTop);
  ctx.lineTo(widthPx, legendTop);
  ctx.stroke();

  const legendDomains = Array.from(
    new Set([dataset.primaryDomain, ...neighborNodes.map((n) => n.peer.primaryDomain)])
  );
  let lx = 34;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  for (const dom of legendDomains) {
    const entry = DOMAIN_PALETTE[dom];
    if (!entry) continue;
    ctx.fillStyle = entry.color;
    ctx.fillRect(lx, legendTop + 21, 16, 16);
    lx += 24;
    ctx.fillStyle = '#334155';
    ctx.fillText(entry.shortLabel, lx, legendTop + 29);
    lx += ctx.measureText(entry.shortLabel).width + 30;
  }

  // Right-side edge key
  ctx.textAlign = 'right';
  ctx.font = '500 17px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#64748b';
  ctx.fillText('Solid: Cross-domain  |  Dashed: Intra-domain', widthPx - 32, legendTop + 29);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    neighborEdges,
  };
}

/**
 * Renders a 2x DPI waveform preview plot of dataset.sampleSeries for embedding in the PDF.
 */
export function renderSignalWaveformCanvas(
  dataset: ResearchDataset,
  widthPx = 1520,
  heightPx = 340
): string | null {
  if (typeof document === 'undefined') return null;
  const finite = (dataset.sampleSeries || []).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  if (finite.length < 2) return null;

  const canvas = document.createElement('canvas');
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthPx, heightPx);

  const padL = 112;
  const padR = 32;
  const padT = 34;
  const padB = 46;
  const plotW = widthPx - padL - padR;
  const plotH = heightPx - padT - padB;

  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
  const span = max - min || 1;

  // Gridlines
  ctx.strokeStyle = '#f1f5f9';
  ctx.lineWidth = 1.5;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  }

  // Mean dashed reference
  const meanY = padT + plotH - ((mean - min) / span) * plotH;
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padL, meanY);
  ctx.lineTo(padL + plotW, meanY);
  ctx.stroke();
  ctx.restore();

  // Axes
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padL, padT);
  ctx.lineTo(padL, padT + plotH);
  ctx.lineTo(padL + plotW, padT + plotH);
  ctx.stroke();

  // Waveform polyline
  ctx.beginPath();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 3.2;
  ctx.lineJoin = 'round';
  for (let i = 0; i < finite.length; i++) {
    const x = padL + (i / Math.max(1, finite.length - 1)) * plotW;
    const y = padT + plotH - ((finite[i] - min) / span) * plotH;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Y-axis numeric labels
  ctx.fillStyle = '#475569';
  ctx.font = '500 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(max.toFixed(2), padL - 12, padT + 4);
  ctx.fillText(mean.toFixed(2), padL - 12, meanY);
  ctx.fillText(min.toFixed(2), padL - 12, padT + plotH - 4);

  // X-axis & unit annotations
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#64748b';
  ctx.fillText(`Sample 0 (${dataset.unit})`, padL, padT + plotH + 12);

  ctx.textAlign = 'right';
  const stepSec = dataset.timeStepSec || (dataset.samplingRateHz > 0 ? 1 / dataset.samplingRateHz : 1);
  const totalDur = (finite.length - 1) * stepSec;
  ctx.fillText(
    `Sample ${finite.length - 1} · Span ${totalDur >= 60 ? `${(totalDur / 60).toFixed(1)} min` : `${totalDur.toFixed(2)} s`}`,
    padL + plotW,
    padT + plotH + 12
  );

  return canvas.toDataURL('image/png');
}

function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Generates and downloads a multi-page scientific Summary PDF report for a selected dataset,
 * including complete metadata, validation scores (SNR, missing values, FAIR protocol & server checks),
 * a high-resolution cross-domain correlation plot preview, correlated peers table, and signal waveform.
 */
export async function generateDatasetSummaryPdf(
  dataset: ResearchDataset,
  allDatasets: ResearchDataset[],
  partialOptions?: Partial<DatasetReportOptions>
): Promise<GeneratedPdfReceipt> {
  const options: DatasetReportOptions = {
    plotMode: partialOptions?.plotMode ?? 'focused-ego',
    includeWaveform: partialOptions?.includeWaveform ?? true,
    includeServerValidation: partialOptions?.includeServerValidation ?? true,
    liveSvgElement: partialOptions?.liveSvgElement ?? null,
    liveVizMode: partialOptions?.liveVizMode ?? 'network',
    serverValidation: partialOptions?.serverValidation ?? null,
  };

  const generatedAt = new Date().toISOString();
  const validation = computeDatasetValidation(dataset);
  const detectedMarkers = extractPhysiologicalMarkers(dataset);
  const metadataTags = extractMetadataTags(dataset);
  const focusedPlot = renderFocusedCorrelationCanvas(dataset, allDatasets);

  let plotDataUrl = focusedPlot.dataUrl;
  let plotSource: 'live-svg' | 'focused-canvas' = 'focused-canvas';

  if (options.plotMode === 'catalog-graph' && options.liveSvgElement) {
    const captured = await captureLiveSvgToPngDataUrl(options.liveSvgElement);
    if (captured) {
      plotDataUrl = captured;
      plotSource = 'live-svg';
    }
  }

  const waveformDataUrl = options.includeWaveform ? renderSignalWaveformCanvas(dataset) : null;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - 18;
  let y = 14;

  const drawPageChrome = (isContinuation: boolean) => {
    // Crisp calibrated cobalt top accent rule
    doc.setFillColor(...BLUE_600);
    doc.rect(0, 0, pageW, 2, 'F');

    if (isContinuation) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...SLATE_900);
      doc.text('SynapseAtlas · Dataset Summary Report', margin, 10);

      doc.setFont('courier', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...SLATE_500);
      doc.text(`${dataset.accession} · ${dataset.format}`, pageW - margin, 10, { align: 'right' });

      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.3);
      doc.line(margin, 12.5, pageW - margin, 12.5);
      y = 18;
    }
  };

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      drawPageChrome(true);
    }
  };

  const drawSectionHeading = (num: string, title: string, subtitle?: string) => {
    ensureSpace(14);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...SLATE_900);
    doc.text(`${num}. ${title}`, margin, y);

    if (subtitle) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...SLATE_500);
      doc.text(subtitle, pageW - margin, y, { align: 'right' });
    }

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.35);
    doc.line(margin, y + 2, pageW - margin, y + 2);
    y += 6.5;
  };

  // =========================================================================
  // PAGE 1: HEADER, ABSTRACT, COMPLETE METADATA, VALIDATION SCORES
  // =========================================================================
  drawPageChrome(false);

  // Header bar
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...BLUE_600);
  doc.text('SYNAPSEATLAS RESEARCH REPOSITORY', margin, y);

  doc.setFont('courier', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...SLATE_500);
  doc.text(`Generated ${generatedAt.replace('T', ' ').slice(0, 19)} UTC`, pageW - margin, y, {
    align: 'right',
  });
  y += 4;

  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.35);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  // Accession kicker
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...BLUE_600);
  const kickerParts = [
    dataset.accession,
    dataset.format,
    dataset.license,
    dataset.provenance,
    dataset.accessTier === 'controlled' || dataset.primaryDomain === 'Genomics & Molecular Biology'
      ? 'controlled-access'
      : 'open-tier',
  ];
  doc.text(kickerParts.join('  ·  '), margin, y);
  y += 5.5;

  // Dataset Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(...SLATE_900);
  const titleLines = doc.splitTextToSize(dataset.title, contentW) as string[];
  doc.text(titleLines, margin, y);
  y += titleLines.length * 5.8 + 1;

  // Attribution & modality subtitle
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_500);
  const subText = `${dataset.institution}  ·  Lead: ${dataset.authorName}  ·  Modality: ${dataset.modality} (${dataset.unit})`;
  const subLines = doc.splitTextToSize(subText, contentW) as string[];
  doc.text(subLines, margin, y);
  y += subLines.length * 4 + 2.5;

  // Provenance advisory banner if synthetic-demo
  if (dataset.provenance === 'synthetic-demo') {
    doc.setFillColor(255, 251, 235);
    doc.setDrawColor(252, 211, 77);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, y, contentW, 8.5, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...AMBER_700);
    doc.text(
      'Synthetic Demo Notice: Generated demonstration series for platform evaluation; excluded from empirical student project briefs.',
      margin + 3,
      y + 5.2
    );
    y += 11.5;
  }

  // Abstract
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...SLATE_700);
  const summaryLines = doc.splitTextToSize(dataset.summary || 'No summary provided.', contentW) as string[];
  doc.text(summaryLines, margin, y);
  y += summaryLines.length * 4.3 + 5;

  // -------------------------------------------------------------------------
  // SECTION 1: COMPLETE DATASET METADATA
  // -------------------------------------------------------------------------
  drawSectionHeading('01', 'Dataset Metadata Specification', 'FAIR & Archival Provenance');

  const metadataRows: [string, string][] = [
    ['Accession ID', dataset.accession],
    ['Standardized Schema', dataset.format],
    ['Primary Domain', dataset.primaryDomain],
    [
      'Linked Domains',
      dataset.linkedDomains.length > 0 ? dataset.linkedDomains.join(', ') : 'None (Standalone)',
    ],
    ['Signal Modality', dataset.modality],
    ['Physical Unit', dataset.unit],
    [
      'Sampling Rate / Step',
      `${dataset.samplingRateHz} Hz${dataset.timeStepSec ? ` (dt = ${dataset.timeStepSec} s)` : ''}`,
    ],
    [
      'Cohort Size & Group',
      `n = ${dataset.subjectCount}${dataset.cohortGroupId ? ` · ${dataset.cohortGroupId}` : ' · Unassigned cohort'}`,
    ],
    ['Institution', dataset.institution],
    ['Lead Author', dataset.authorName],
    ['Open Data License', dataset.license],
    ['De-Identification', dataset.complianceStandard],
    [
      'Provenance / Visibility',
      `${dataset.provenance} · ${dataset.visibility}${dataset.isCurated ? ' (Curated)' : ''}`,
    ],
    ['Cloud Vault Security', dataset.encryptedEnvelope ? 'AES-GCM-256 Envelope' : 'TLS + Cloud KMS'],
    ['Persistent DOI', dataset.doi || 'Not assigned'],
    ['Source Repository URL', dataset.sourceUrl || 'SynapseAtlas Cloud Vault'],
    [
      'Channels Documented',
      dataset.channels && dataset.channels.length > 0
        ? `${dataset.channels.length} ch (${dataset.channels.slice(0, 6).join(', ')}${dataset.channels.length > 6 ? ', …' : ''})`
        : 'Single primary preview stream',
    ],
    [
      'Record Timestamps',
      `Created ${formatDateIso(dataset.createdAtMs)} · Updated ${formatDateIso(dataset.updatedAtMs)}`,
    ],
  ];

  // Draw crisp 2-column specification table
  const colW = contentW / 2;
  const labelW = 36;
  const valW = colW - labelW - 4;
  const rowPairs = Math.ceil(metadataRows.length / 2);

  for (let r = 0; r < rowPairs; r++) {
    const left = metadataRows[r * 2];
    const right = metadataRows[r * 2 + 1];

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    const leftValLines = doc.splitTextToSize(left[1], valW) as string[];
    const rightValLines = right ? (doc.splitTextToSize(right[1], valW) as string[]) : [''];
    const rowLines = Math.max(leftValLines.length, rightValLines.length);
    const rowH = Math.max(6.2, rowLines * 3.5 + 2.4);

    ensureSpace(rowH + 2);

    // Subtle alternating row shading
    if (r % 2 === 0) {
      doc.setFillColor(...SLATE_50);
      doc.rect(margin, y - 3.6, contentW, rowH, 'F');
    }

    // Left cell
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...SLATE_500);
    doc.text(left[0], margin + 2, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(...SLATE_900);
    doc.text(leftValLines, margin + labelW + 2, y);

    // Right cell
    if (right) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...SLATE_500);
      doc.text(right[0], margin + colW + 2, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      doc.setTextColor(...SLATE_900);
      doc.text(rightValLines, margin + colW + labelW + 2, y);
    }

    // Hairline bottom divider
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(margin, y - 3.6 + rowH, margin + contentW, y - 3.6 + rowH);

    y += rowH;
  }

  // Full-width metadata rows: Physiological Markers, Metadata Tags, Canonical SHA-256
  const fullWidthMeta: [string, string, boolean][] = [
    [
      'Physiological Markers',
      detectedMarkers.length > 0 ? detectedMarkers.join('  ·  ') : 'General physiological stream',
      false,
    ],
    ['Extracted Metadata Tags', metadataTags.join('  ·  '), false],
    ['Canonical SHA-256', dataset.sha256, true],
  ];

  for (const [k, v, isMono] of fullWidthMeta) {
    doc.setFont(isMono ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(isMono ? 7.3 : 7.8);
    const lines = doc.splitTextToSize(v, contentW - 40) as string[];
    const rowH = Math.max(6.2, lines.length * 3.5 + 2.4);
    ensureSpace(rowH + 2);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...SLATE_500);
    doc.text(k, margin + 2, y);

    doc.setFont(isMono ? 'courier' : 'helvetica', 'normal');
    doc.setFontSize(isMono ? 7.3 : 7.8);
    doc.setTextColor(...SLATE_900);
    doc.text(lines, margin + 38, y);

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.2);
    doc.line(margin, y - 3.6 + rowH, margin + contentW, y - 3.6 + rowH);
    y += rowH;
  }

  y += 4;

  // -------------------------------------------------------------------------
  // SECTION 2: DATA VALIDATION SCORES
  // -------------------------------------------------------------------------
  drawSectionHeading(
    '02',
    'Data Validation Scores',
    'Signal Fidelity, Continuity & FAIR Protocol Completeness'
  );

  ensureSpace(34);
  const cardGap = 4;
  const cardW = (contentW - cardGap * 2) / 3;
  const cardH = 30;

  // Card 1: Signal-to-Noise Ratio
  const c1x = margin;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.setLineWidth(0.3);
  doc.roundedRect(c1x, y, cardW, cardH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_500);
  doc.text('Signal-to-Noise Ratio', c1x + 3.5, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...tierRgb(validation.snrTier));
  doc.text(validation.snrLabel, c1x + cardW - 3.5, y + 5.5, { align: 'right' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...SLATE_900);
  doc.text(`${validation.snrDb.toFixed(1)}`, c1x + 3.5, y + 14.5);
  doc.setFont('courier', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...SLATE_500);
  doc.text('dB', c1x + 21, y + 14.5);

  // Calibrated SNR meter bar (0..35 dB)
  const barX = c1x + 3.5;
  const barY = y + 18.5;
  const barW = cardW - 7;
  doc.setFillColor(...SLATE_200);
  doc.rect(barX, barY, barW, 2.6, 'F');
  doc.setFillColor(...tierRgb(validation.snrTier));
  doc.rect(barX, barY, (barW * validation.snrNormalizedPct) / 100, 2.6, 'F');

  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...SLATE_500);
  doc.text(
    `Sig RMS ${validation.signalRms.toFixed(2)} · Noise ${validation.noiseRms.toFixed(2)}`,
    c1x + 3.5,
    y + 26.5
  );

  // Card 2: Missing Values
  const c2x = margin + cardW + cardGap;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(c2x, y, cardW, cardH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_500);
  doc.text('Missing Values', c2x + 3.5, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...tierRgb(validation.missingTier));
  doc.text(validation.missingLabel, c2x + cardW - 3.5, y + 5.5, { align: 'right' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...SLATE_900);
  doc.text(`${validation.missingPct.toFixed(2)}%`, c2x + 3.5, y + 14.5);

  // Continuity strip
  const stripX = c2x + 3.5;
  const stripW = cardW - 7;
  const segCount = Math.max(1, validation.sampleStatus.length);
  const segW = stripW / segCount;
  for (let i = 0; i < validation.sampleStatus.length; i++) {
    const st = validation.sampleStatus[i];
    if (st === 'valid') doc.setFillColor(...EMERALD_700);
    else if (st === 'flatline') doc.setFillColor(...AMBER_700);
    else doc.setFillColor(...ROSE_700);
    doc.rect(stripX + i * segW, barY, Math.max(0.25, segW - 0.12), 2.6, 'F');
  }

  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...SLATE_500);
  doc.text(
    `${validation.finiteSamples}/${validation.totalSamples} finite · ${validation.flatlinePct.toFixed(1)}% flat`,
    c2x + 3.5,
    y + 26.5
  );

  // Card 3: Protocol Completeness
  const c3x = margin + (cardW + cardGap) * 2;
  doc.setFillColor(...SLATE_50);
  doc.setDrawColor(...SLATE_200);
  doc.roundedRect(c3x, y, cardW, cardH, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...SLATE_500);
  doc.text('Protocol Completeness', c3x + 3.5, y + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(...tierRgb(validation.protocolTier));
  doc.text(validation.protocolLabel, c3x + cardW - 3.5, y + 5.5, { align: 'right' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(...SLATE_900);
  doc.text(`${validation.protocolScorePct}%`, c3x + 3.5, y + 14.5);

  doc.setFillColor(...SLATE_200);
  doc.rect(c3x + 3.5, barY, barW, 2.6, 'F');
  doc.setFillColor(...tierRgb(validation.protocolTier));
  doc.rect(c3x + 3.5, barY, (barW * validation.protocolScorePct) / 100, 2.6, 'F');

  doc.setFont('courier', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...SLATE_500);
  doc.text(
    `${validation.passedChecks}/${validation.totalChecks} FAIR criteria passed`,
    c3x + 3.5,
    y + 26.5
  );

  y += cardH + 5;

  // FAIR Protocol Checklist (compact 2-column grid)
  const checkRows = Math.ceil(validation.checks.length / 2);
  for (let i = 0; i < checkRows; i++) {
    ensureSpace(6.2);
    const left = validation.checks[i * 2];
    const right = validation.checks[i * 2 + 1];

    const drawCheck = (item: typeof left, xOffset: number) => {
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...(item.passed ? EMERALD_700 : AMBER_700));
      doc.text(item.passed ? '[PASS]' : '[WARN]', xOffset, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...SLATE_900);
      doc.text(item.label, xOffset + 12.5, y);

      doc.setFont('courier', 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(...SLATE_500);
      const detail = item.detail.length > 32 ? `${item.detail.slice(0, 31)}…` : item.detail;
      doc.text(detail, xOffset + colW - 2, y, { align: 'right' });
    };

    drawCheck(left, margin + 1);
    if (right) drawCheck(right, margin + colW + 2);

    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.18);
    doc.line(margin, y + 1.8, margin + contentW, y + 1.8);
    y += 5.4;
  }

  // Optional live server schema validation report
  if (options.includeServerValidation && options.serverValidation) {
    const srv = options.serverValidation;
    y += 3;
    ensureSpace(14 + srv.checks.length * 5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...SLATE_900);
    doc.text(
      `Live Server ${srv.format} Schema Validation — Score: ${srv.score}% (${srv.valid ? 'Passed' : 'Attention Required'})`,
      margin,
      y
    );
    y += 4.5;

    for (const chk of srv.checks) {
      ensureSpace(5.5);
      doc.setFont('courier', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(...(chk.passed ? EMERALD_700 : ROSE_700));
      doc.text(chk.passed ? '[PASS]' : '[FAIL]', margin + 1, y);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...SLATE_900);
      doc.text(`${chk.rule}:`, margin + 13, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(...SLATE_700);
      const detailLines = doc.splitTextToSize(chk.detail, contentW - 56) as string[];
      doc.text(detailLines, margin + 54, y);
      y += Math.max(4.8, detailLines.length * 3.6 + 1.2);
    }
  }

  // =========================================================================
  // PAGE 2: CROSS-DOMAIN CORRELATION PLOT PREVIEW, TOP PEERS & SIGNAL WAVEFORM
  // =========================================================================
  doc.addPage();
  drawPageChrome(true);

  const plotModeLabel =
    plotSource === 'live-svg'
      ? options.liveVizMode === 'chord'
        ? 'Active Catalog Domain Chord View'
        : 'Active Catalog Dataset Network View'
      : 'Focused Dataset Ego-Network Preview';

  drawSectionHeading('03', 'Cross-Domain Correlation Plot Preview', plotModeLabel);

  const plotBoxW = contentW;
  const plotBoxH = 92;
  ensureSpace(plotBoxH + 14);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...SLATE_300);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, y, plotBoxW, plotBoxH, 1.2, 1.2, 'FD');

  if (plotDataUrl) {
    doc.addImage(plotDataUrl, 'PNG', margin + 0.6, y + 0.6, plotBoxW - 1.2, plotBoxH - 1.2);
  }
  y += plotBoxH + 3.5;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.6);
  doc.setTextColor(...SLATE_500);
  const captionLines = doc.splitTextToSize(
    `Figure 1. ${plotModeLabel} for ${dataset.accession} (${dataset.primaryDomain}). Edge weights reflect composite linkage from shared physiological markers, declared cross-domain bridges, and common metadata tags. Different cohorts remain comparison-only in the Workbench.`,
    contentW
  ) as string[];
  doc.text(captionLines, margin, y);
  y += captionLines.length * 3.6 + 5;

  // -------------------------------------------------------------------------
  // SECTION 4: TOP CORRELATED DATASETS TABLE
  // -------------------------------------------------------------------------
  drawSectionHeading(
    '04',
    'Strongest Cross-Domain & Peer Matches',
    `${focusedPlot.neighborEdges.length} linked dataset${focusedPlot.neighborEdges.length === 1 ? '' : 's'} shown`
  );

  const datasetById = new Map<string, ResearchDataset>(allDatasets.map((d) => [d.id, d]));

  if (focusedPlot.neighborEdges.length === 0) {
    ensureSpace(10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...SLATE_500);
    doc.text(
      'No peer datasets currently exceed the minimum metadata and physiological marker linkage threshold (0.15).',
      margin,
      y
    );
    y += 8;
  } else {
    // Table Header
    ensureSpace(12);
    doc.setFillColor(...SLATE_50);
    doc.rect(margin, y - 3.6, contentW, 6.2, 'F');
    doc.setDrawColor(...SLATE_200);
    doc.line(margin, y + 2.6, margin + contentW, y + 2.6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(...SLATE_500);
    doc.text('Peer Accession', margin + 2, y);
    doc.text('Primary Domain', margin + 32, y);
    doc.text('Linkage', margin + 74, y, { align: 'right' });
    doc.text('Shared Markers & Metadata Tags', margin + 79, y);
    doc.text('Cohort Pairing', pageW - margin - 2, y, { align: 'right' });
    y += 6.2;

    for (const edge of focusedPlot.neighborEdges) {
      const peerId = edge.sourceId === dataset.id ? edge.targetId : edge.sourceId;
      const peer = datasetById.get(peerId);
      if (!peer) continue;

      const markersSummary = [
        ...edge.sharedMarkers.slice(0, 2),
        ...edge.sharedMetadataTags.slice(0, 1),
      ].join(' · ') || 'Declared domain bridge';

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const markerLines = doc.splitTextToSize(markersSummary, 72) as string[];
      const rowH = Math.max(6.2, markerLines.length * 3.4 + 2.2);
      ensureSpace(rowH + 2);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...BLUE_600);
      doc.text(peer.accession, margin + 2, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...SLATE_900);
      const shortDom = DOMAIN_PALETTE[peer.primaryDomain]?.shortLabel || peer.primaryDomain;
      doc.text(shortDom, margin + 32, y);

      doc.setFont('courier', 'bold');
      doc.setFontSize(7.6);
      doc.setTextColor(...SLATE_900);
      doc.text(edge.score.toFixed(2), margin + 74, y, { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.4);
      doc.setTextColor(...SLATE_700);
      doc.text(markerLines, margin + 79, y);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...(edge.sameCohort ? EMERALD_700 : SLATE_500));
      doc.text(edge.sameCohort ? 'Same cohort' : 'Comparison-only', pageW - margin - 2, y, {
        align: 'right',
      });

      doc.setDrawColor(...SLATE_200);
      doc.setLineWidth(0.18);
      doc.line(margin, y - 3.6 + rowH, margin + contentW, y - 3.6 + rowH);
      y += rowH;
    }
    y += 5;
  }

  // -------------------------------------------------------------------------
  // SECTION 5: SIGNAL WAVEFORM PREVIEW
  // -------------------------------------------------------------------------
  if (waveformDataUrl) {
    const waveH = 40;
    ensureSpace(waveH + 24);
    drawSectionHeading(
      '05',
      'Physiological Signal Preview',
      `${dataset.modality} · ${dataset.samplingRateHz} Hz · ${dataset.unit}`
    );

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SLATE_300);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, y, contentW, waveH, 1.2, 1.2, 'FD');
    doc.addImage(waveformDataUrl, 'PNG', margin + 0.5, y + 0.5, contentW - 1, waveH - 1);
    y += waveH + 4;

    const finite = dataset.sampleSeries.filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (finite.length > 0) {
      const min = Math.min(...finite);
      const max = Math.max(...finite);
      const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
      const variance = finite.reduce((acc, v) => acc + (v - mean) ** 2, 0) / finite.length;
      const std = Math.sqrt(variance);

      doc.setFont('courier', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...SLATE_700);
      doc.text(
        `Preview Statistics (n=${finite.length} samples):   Min ${min.toFixed(3)} ${dataset.unit}   ·   Max ${max.toFixed(3)} ${dataset.unit}   ·   Mean ${mean.toFixed(3)} ${dataset.unit}   ·   SD ${std.toFixed(3)} ${dataset.unit}`,
        margin,
        y
      );
      y += 6;
    }
  }

  // Running footer across every page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setDrawColor(...SLATE_200);
    doc.setLineWidth(0.25);
    doc.line(margin, pageH - 12, pageW - margin, pageH - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...SLATE_500);
    doc.text(
      `SynapseAtlas Interdisciplinary Research Repository · ${dataset.accession} · SHA-256 ${dataset.sha256.slice(0, 16)}…`,
      margin,
      pageH - 7.5
    );
    doc.setFont('courier', 'normal');
    doc.text(`Page ${p} of ${pageCount}`, pageW - margin, pageH - 7.5, { align: 'right' });
  }

  const filename = `SynapseAtlas_${safeFilenameSlug(dataset.accession)}_Summary_Report.pdf`;
  const pdfBlob = doc.output('blob');
  triggerBlobDownload(filename, pdfBlob);

  return {
    filename,
    bytes: pdfBlob.size,
    pageCount,
    plotSource,
    generatedAt,
  };
}
