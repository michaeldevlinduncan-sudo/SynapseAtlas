import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  ArrowUpRight,
  GitFork,
  Layers,
  Network,
  RotateCcw,
} from 'lucide-react';
import type { ResearchDataset, ScientificDomain } from '../types/synapse';
import {
  buildDomainCorrelationGraph,
  DOMAIN_PALETTE,
  type DomainGraphEdge,
  type DomainGraphNode,
  type DomainPairAggregate,
} from '../lib/domainCorrelation';

interface DomainCorrelationWidgetProps {
  datasets: ResearchDataset[];
  activeDataset?: ResearchDataset;
  selectedDomains: ScientificDomain[];
  onSelectDataset: (datasetId: string) => void;
  onFilterByDomain: (domain: ScientificDomain) => void;
  onComparePairInWorkbench: (datasetIds: [string, string]) => void;
  onSvgReady?: (info: {
    svg: SVGSVGElement | null;
    vizMode: 'network' | 'chord';
    edgeCount: number;
  }) => void;
}

type VizMode = 'network' | 'chord';

interface ForceLinkDatum extends d3.SimulationLinkDatum<DomainGraphNode> {
  edge: DomainGraphEdge;
}

export function DomainCorrelationWidget({
  datasets,
  activeDataset,
  selectedDomains,
  onSelectDataset,
  onFilterByDomain,
  onComparePairInWorkbench,
  onSvgReady,
}: DomainCorrelationWidgetProps) {
  const [vizMode, setVizMode] = useState<VizMode>('network');
  const [crossDomainOnly, setCrossDomainOnly] = useState<boolean>(true);
  const [minScore, setMinScore] = useState<number>(0.25);
  const [markerFilter, setMarkerFilter] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedDomainPair, setSelectedDomainPair] = useState<{
    domainA: ScientificDomain;
    domainB: ScientificDomain;
  } | null>(null);
  const [hoveredLabel, setHoveredLabel] = useState<string | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);

  const graph = useMemo(
    () =>
      buildDomainCorrelationGraph(datasets, {
        minScore,
        crossDomainOnly,
        markerFilter,
      }),
    [datasets, minScore, crossDomainOnly, markerFilter]
  );

  const datasetById = useMemo(
    () => new Map<string, ResearchDataset>(datasets.map((d) => [d.id, d])),
    [datasets]
  );

  const selectedEdge: DomainGraphEdge | null = useMemo(() => {
    if (!selectedEdgeId) return null;
    return graph.edges.find((e) => e.id === selectedEdgeId) || null;
  }, [graph.edges, selectedEdgeId]);

  const activeNodeEdges = useMemo(() => {
    if (!activeDataset) return [];
    return graph.edges
      .filter((e) => e.sourceId === activeDataset.id || e.targetId === activeDataset.id)
      .slice(0, 5);
  }, [graph.edges, activeDataset]);

  const activeDomainAggregate: DomainPairAggregate | null = useMemo(() => {
    if (!selectedDomainPair) return graph.domainPairs[0] || null;
    return (
      graph.domainPairs.find(
        (p) =>
          (p.domainA === selectedDomainPair.domainA && p.domainB === selectedDomainPair.domainB) ||
          (p.domainA === selectedDomainPair.domainB && p.domainB === selectedDomainPair.domainA)
      ) || null
    );
  }, [graph.domainPairs, selectedDomainPair]);

  // D3 Force-Directed Dataset Network & Domain Chord rendering
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = 760;
    const height = 390;

    if (graph.nodes.length === 0) return;

    if (vizMode === 'network') {
      const nodes: DomainGraphNode[] = graph.nodes.map((n) => ({ ...n }));
      const nodeMap = new Map<string, DomainGraphNode>(nodes.map((n) => [n.id, n]));
      const links: ForceLinkDatum[] = graph.edges
        .filter((e) => nodeMap.has(e.sourceId) && nodeMap.has(e.targetId))
        .map((edge) => ({
          source: edge.sourceId,
          target: edge.targetId,
          edge,
        }));

      const radiusScale = d3
        .scaleSqrt()
        .domain([
          d3.min(nodes, (d) => d.subjectCount) || 20,
          d3.max(nodes, (d) => d.subjectCount) || 400,
        ])
        .range([9, 17]);

      const strokeScale = d3.scaleLinear().domain([0.15, 0.95]).range([1.1, 4.2]).clamp(true);

      // Subtle laboratory coordinate grid backdrop
      const gridG = svg.append('g').attr('class', 'grid').attr('pointer-events', 'none');
      for (let gx = 76; gx < width; gx += 76) {
        gridG
          .append('line')
          .attr('x1', gx)
          .attr('y1', 0)
          .attr('x2', gx)
          .attr('y2', height)
          .attr('stroke', '#f1f5f9')
          .attr('stroke-width', 1);
      }
      for (let gy = 65; gy < height; gy += 65) {
        gridG
          .append('line')
          .attr('x1', 0)
          .attr('y1', gy)
          .attr('x2', width)
          .attr('y2', gy)
          .attr('stroke', '#f1f5f9')
          .attr('stroke-width', 1);
      }

      const rootG = svg.append('g');

      const linkHitG = rootG
        .append('g')
        .selectAll<SVGLineElement, ForceLinkDatum>('line')
        .data(links)
        .join('line')
        .attr('stroke', 'transparent')
        .attr('stroke-width', 14)
        .style('cursor', 'pointer');

      const linkG = rootG
        .append('g')
        .selectAll<SVGLineElement, ForceLinkDatum>('line')
        .data(links)
        .join('line')
        .attr('stroke', (d) => {
          if (selectedEdgeId && d.edge.id === selectedEdgeId) return '#2563EB';
          if (d.edge.isCrossDomain) return '#94a3b8';
          return '#cbd5e1';
        })
        .attr('stroke-opacity', (d) => {
          if (selectedEdgeId) return d.edge.id === selectedEdgeId ? 0.95 : 0.28;
          return d.edge.isCrossDomain ? 0.62 : 0.45;
        })
        .attr('stroke-width', (d) =>
          selectedEdgeId && d.edge.id === selectedEdgeId
            ? strokeScale(d.edge.score) + 1.2
            : strokeScale(d.edge.score)
        )
        .attr('stroke-dasharray', (d) => (d.edge.isCrossDomain ? null : '4 3'))
        .attr('pointer-events', 'none');

      const nodeG = rootG
        .append('g')
        .selectAll<SVGGElement, DomainGraphNode>('g')
        .data(nodes)
        .join('g')
        .style('cursor', 'pointer');

      // Outer focus ring for the currently selected dataset in CatalogView
      nodeG
        .filter((d) => d.id === activeDataset?.id)
        .append('circle')
        .attr('r', (d) => radiusScale(d.subjectCount) + 5)
        .attr('fill', 'none')
        .attr('stroke', '#2563EB')
        .attr('stroke-width', 1.75)
        .attr('stroke-dasharray', '3 2');

      nodeG
        .append('circle')
        .attr('r', (d) => radiusScale(d.subjectCount))
        .attr('fill', (d) => d.color)
        .attr('fill-opacity', (d) => (d.degree === 0 ? 0.45 : 0.92))
        .attr('stroke', '#ffffff')
        .attr('stroke-width', 2);

      // Compact accession label under node
      nodeG
        .append('text')
        .text((d) => d.accession.replace('SATL-', ''))
        .attr('y', (d) => radiusScale(d.subjectCount) + 12)
        .attr('text-anchor', 'middle')
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .attr('font-size', '9.5px')
        .attr('font-weight', (d) => (d.id === activeDataset?.id ? '700' : '500'))
        .attr('fill', (d) => (d.id === activeDataset?.id ? '#1d4ed8' : '#334155'))
        .attr('pointer-events', 'none');

      const highlightNeighbors = (focusId: string | null) => {
        if (!focusId) {
          nodeG.attr('opacity', 1);
          linkG
            .attr('stroke', (d) =>
              selectedEdgeId && d.edge.id === selectedEdgeId
                ? '#2563EB'
                : d.edge.isCrossDomain
                ? '#94a3b8'
                : '#cbd5e1'
            )
            .attr('stroke-opacity', (d) => {
              if (selectedEdgeId) return d.edge.id === selectedEdgeId ? 0.95 : 0.28;
              return d.edge.isCrossDomain ? 0.62 : 0.45;
            });
          return;
        }
        const connectedIds = new Set<string>([focusId]);
        for (const l of links) {
          if (l.edge.sourceId === focusId) connectedIds.add(l.edge.targetId);
          if (l.edge.targetId === focusId) connectedIds.add(l.edge.sourceId);
        }
        nodeG.attr('opacity', (d) => (connectedIds.has(d.id) ? 1 : 0.22));
        linkG
          .attr('stroke', (d) =>
            d.edge.sourceId === focusId || d.edge.targetId === focusId ? '#2563EB' : '#cbd5e1'
          )
          .attr('stroke-opacity', (d) =>
            d.edge.sourceId === focusId || d.edge.targetId === focusId ? 0.9 : 0.1
          );
      };

      nodeG
        .on('mouseenter', (_event, d) => {
          highlightNeighbors(d.id);
          setHoveredLabel(
            `${d.accession} · ${d.domain} · ${d.degree} link${d.degree === 1 ? '' : 's'} · n=${d.subjectCount}`
          );
        })
        .on('mouseleave', () => {
          highlightNeighbors(null);
          setHoveredLabel(null);
        })
        .on('click', (_event, d) => {
          setSelectedEdgeId(null);
          onSelectDataset(d.id);
        });

      linkHitG
        .on('mouseenter', (_event, d) => {
          const s = nodeMap.get(d.edge.sourceId);
          const t = nodeMap.get(d.edge.targetId);
          linkG
            .attr('stroke', (l) => (l.edge.id === d.edge.id ? '#2563EB' : '#cbd5e1'))
            .attr('stroke-opacity', (l) => (l.edge.id === d.edge.id ? 0.95 : 0.18));
          nodeG.attr('opacity', (n) =>
            n.id === d.edge.sourceId || n.id === d.edge.targetId ? 1 : 0.28
          );
          setHoveredLabel(
            `${s?.accession || ''} ↔ ${t?.accession || ''} · Linkage ${d.edge.score.toFixed(2)} · ${d.edge.sharedMarkers.length} shared markers`
          );
        })
        .on('mouseleave', () => {
          highlightNeighbors(null);
          setHoveredLabel(null);
        })
        .on('click', (_event, d) => {
          setSelectedEdgeId((prev) => (prev === d.edge.id ? null : d.edge.id));
        });

      // Group domains softly on an ellipse so cross-domain links radiate cleanly
      const domIndex = new Map<ScientificDomain, number>(
        graph.activeDomains.map((dom, idx) => [dom, idx])
      );
      const domCount = Math.max(1, graph.activeDomains.length);

      const simulation = d3
        .forceSimulation<DomainGraphNode>(nodes)
        .force(
          'link',
          d3
            .forceLink<DomainGraphNode, ForceLinkDatum>(links)
            .id((d) => d.id)
            .distance((d) => 150 - d.edge.score * 65)
            .strength((d) => 0.18 + d.edge.score * 0.28)
        )
        .force('charge', d3.forceManyBody().strength(-240))
        .force('center', d3.forceCenter(width / 2, height / 2))
        .force(
          'x',
          d3
            .forceX<DomainGraphNode>((d) => {
              const idx = domIndex.get(d.domain) ?? 0;
              const angle = (idx / domCount) * Math.PI * 2 - Math.PI / 2;
              return width / 2 + Math.cos(angle) * 210;
            })
            .strength(0.16)
        )
        .force(
          'y',
          d3
            .forceY<DomainGraphNode>((d) => {
              const idx = domIndex.get(d.domain) ?? 0;
              const angle = (idx / domCount) * Math.PI * 2 - Math.PI / 2;
              return height / 2 + Math.sin(angle) * 115;
            })
            .strength(0.16)
        )
        .force(
          'collide',
          d3.forceCollide<DomainGraphNode>((d) => radiusScale(d.subjectCount) + 22)
        );

      const dragBehavior = d3
        .drag<SVGGElement, DomainGraphNode>()
        .on('start', (event, d) => {
          if (!event.active) simulation.alphaTarget(0.25).restart();
          d.fx = d.x;
          d.fy = d.y;
        })
        .on('drag', (event, d) => {
          d.fx = Math.max(36, Math.min(width - 36, event.x));
          d.fy = Math.max(32, Math.min(height - 36, event.y));
        })
        .on('end', (event, d) => {
          if (!event.active) simulation.alphaTarget(0);
          d.fx = null;
          d.fy = null;
        });

      nodeG.call(dragBehavior);

      const clampX = (v: number) => Math.max(36, Math.min(width - 36, v));
      const clampY = (v: number) => Math.max(30, Math.min(height - 34, v));

      simulation.on('tick', () => {
        for (const n of nodes) {
          n.x = clampX(n.x ?? width / 2);
          n.y = clampY(n.y ?? height / 2);
        }

        const updateLine = (sel: d3.Selection<SVGLineElement, ForceLinkDatum, SVGGElement, unknown>) =>
          sel
            .attr('x1', (d) => (d.source as DomainGraphNode).x ?? 0)
            .attr('y1', (d) => (d.source as DomainGraphNode).y ?? 0)
            .attr('x2', (d) => (d.target as DomainGraphNode).x ?? 0)
            .attr('y2', (d) => (d.target as DomainGraphNode).y ?? 0);

        updateLine(linkG);
        updateLine(linkHitG);

        nodeG.attr('transform', (d) => `translate(${d.x ?? 0},${d.y ?? 0})`);
      });

      return () => {
        simulation.stop();
      };
    }

    // Mode 2: D3 Domain Chord Diagram
    const domains = graph.activeDomains;
    if (domains.length < 2) return;

    const totalMatrixWeight = graph.chordMatrix.flat().reduce((a, b) => a + b, 0);
    if (totalMatrixWeight <= 0) return;

    const outerRadius = Math.min(width, height) * 0.39;
    const innerRadius = outerRadius - 16;

    const chordLayout = d3
      .chord()
      .padAngle(0.06)
      .sortSubgroups(d3.descending);

    const chords = chordLayout(graph.chordMatrix);

    const arcGen = d3
      .arc<d3.ChordGroup>()
      .innerRadius(innerRadius)
      .outerRadius(outerRadius);

    const ribbonGen = d3.ribbon<d3.Chord, d3.ChordSubgroup>().radius(innerRadius - 2);

    const g = svg.append('g').attr('transform', `translate(${width / 2},${height / 2})`);

    const ribbons = g
      .append('g')
      .selectAll<SVGPathElement, d3.Chord>('path')
      .data(chords)
      .join('path')
      .attr('d', (d) => {
        const path = ribbonGen(d) as unknown;
        return typeof path === 'string' ? path : '';
      })
      .attr('fill', (d) => DOMAIN_PALETTE[domains[d.source.index]]?.color || '#2563EB')
      .attr('fill-opacity', (d) => {
        const dA = domains[d.source.index];
        const dB = domains[d.target.index];
        if (
          selectedDomainPair &&
          ((selectedDomainPair.domainA === dA && selectedDomainPair.domainB === dB) ||
            (selectedDomainPair.domainA === dB && selectedDomainPair.domainB === dA))
        ) {
          return 0.78;
        }
        return 0.28;
      })
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 0.75)
      .style('cursor', 'pointer');

    const groupG = g
      .append('g')
      .selectAll<SVGGElement, d3.ChordGroup>('g')
      .data(chords.groups)
      .join('g')
      .style('cursor', 'pointer');

    groupG
      .append('path')
      .attr('d', (d) => arcGen(d) || '')
      .attr('fill', (d) => DOMAIN_PALETTE[domains[d.index]]?.color || '#2563EB')
      .attr('stroke', (d) =>
        selectedDomains.includes(domains[d.index]) ? '#0f172a' : '#ffffff'
      )
      .attr('stroke-width', (d) => (selectedDomains.includes(domains[d.index]) ? 2.5 : 1.5));

    groupG
      .append('text')
      .each((d) => {
        (d as d3.ChordGroup & { midAngle: number }).midAngle = (d.startAngle + d.endAngle) / 2;
      })
      .attr('dy', '0.35em')
      .attr('transform', (d) => {
        const angle = (d.startAngle + d.endAngle) / 2;
        const deg = (angle * 180) / Math.PI - 90;
        const flip = angle > Math.PI ? 'rotate(180)' : '';
        return `rotate(${deg}) translate(${outerRadius + 10}) ${flip}`;
      })
      .attr('text-anchor', (d) => ((d.startAngle + d.endAngle) / 2 > Math.PI ? 'end' : 'start'))
      .attr('font-size', '11px')
      .attr('font-weight', '600')
      .attr('fill', '#1e293b')
      .text((d) => DOMAIN_PALETTE[domains[d.index]]?.shortLabel || domains[d.index]);

    ribbons
      .on('mouseenter', (_event, d) => {
        const dA = domains[d.source.index];
        const dB = domains[d.target.index];
        ribbons.attr('fill-opacity', (r) => (r === d ? 0.82 : 0.1));
        setHoveredLabel(`${dA} ↔ ${dB} · Aggregate linkage ${d.source.value.toFixed(2)}`);
      })
      .on('mouseleave', () => {
        ribbons.attr('fill-opacity', (r) => {
          const dA = domains[r.source.index];
          const dB = domains[r.target.index];
          if (
            selectedDomainPair &&
            ((selectedDomainPair.domainA === dA && selectedDomainPair.domainB === dB) ||
              (selectedDomainPair.domainA === dB && selectedDomainPair.domainB === dA))
          ) {
            return 0.78;
          }
          return 0.28;
        });
        setHoveredLabel(null);
      })
      .on('click', (_event, d) => {
        setSelectedDomainPair({
          domainA: domains[d.source.index],
          domainB: domains[d.target.index],
        });
      });

    groupG
      .on('mouseenter', (_event, d) => {
        ribbons.attr('fill-opacity', (r) =>
          r.source.index === d.index || r.target.index === d.index ? 0.72 : 0.08
        );
        setHoveredLabel(
          `${domains[d.index]} · Total cross-domain weight ${d.value.toFixed(2)} (click arc to filter catalog)`
        );
      })
      .on('mouseleave', () => {
        ribbons.attr('fill-opacity', 0.28);
        setHoveredLabel(null);
      })
      .on('click', (_event, d) => {
        onFilterByDomain(domains[d.index]);
      });
  }, [
    graph,
    vizMode,
    activeDataset?.id,
    selectedEdgeId,
    selectedDomainPair,
    selectedDomains,
    onSelectDataset,
    onFilterByDomain,
  ]);

  useEffect(() => {
    onSvgReady?.({
      svg: graph.edges.length > 0 ? svgRef.current : null,
      vizMode,
      edgeCount: graph.edges.length,
    });
  }, [onSvgReady, vizMode, graph.edges.length]);

  const resetControls = () => {
    setMinScore(0.25);
    setCrossDomainOnly(true);
    setMarkerFilter(null);
    setSelectedEdgeId(null);
    setSelectedDomainPair(null);
  };

  return (
    <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
      {/* Header & Controls Bar */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-blue-600 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900">
              Domain Correlation &amp; Physiological Marker Graph
            </h2>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Potential cross-domain dataset relationships mapped from shared metadata tags, declared domain links, and common physiological markers (hypothesis discovery; different cohorts remain comparison-only).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {/* Visualization Mode Switcher */}
          <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md" role="group" aria-label="Visualization mode">
            <button
              type="button"
              onClick={() => setVizMode('network')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                vizMode === 'network'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Dataset Network
            </button>
            <button
              type="button"
              onClick={() => setVizMode('chord')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                vizMode === 'chord'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitFork className="w-3.5 h-3.5" />
              Domain Chord
            </button>
          </div>

          {/* Cross-Domain Scope Toggle */}
          <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-md" role="group" aria-label="Edge scope">
            <button
              type="button"
              onClick={() => setCrossDomainOnly(true)}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                crossDomainOnly
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cross-Domain
            </button>
            <button
              type="button"
              onClick={() => setCrossDomainOnly(false)}
              className={`px-2.5 py-1 text-xs font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
                !crossDomainOnly
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Pairs
            </button>
          </div>

          {/* Minimum Linkage Threshold */}
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 whitespace-nowrap">
            <span>Min index</span>
            <input
              type="range"
              min={0.15}
              max={0.65}
              step={0.05}
              value={minScore}
              onChange={(e) => setMinScore(Number(e.target.value))}
              className="w-20 accent-blue-600 cursor-pointer"
              aria-label="Minimum relationship linkage index"
            />
            <span className="font-mono tabular-nums font-semibold text-slate-900 w-8">
              {minScore.toFixed(2)}
            </span>
          </label>
        </div>
      </div>

      {/* Physiological Marker Interactive Filter Strip */}
      <div className="px-5 py-2.5 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-slate-500 font-medium mr-1">Common marker:</span>
          <button
            type="button"
            onClick={() => setMarkerFilter(null)}
            className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              markerFilter === null
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:border-slate-300'
            }`}
          >
            All Markers
          </button>
          {graph.availableMarkers.map((m) => (
            <button
              key={m.label}
              type="button"
              onClick={() => setMarkerFilter((prev) => (prev === m.label ? null : m.label))}
              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                markerFilter === m.label
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:border-blue-600 hover:text-blue-700'
              }`}
            >
              {m.label} <span className="font-mono tabular-nums opacity-75">({m.count})</span>
            </button>
          ))}
        </div>

        {(markerFilter !== null || minScore !== 0.25 || !crossDomainOnly || selectedEdgeId !== null) && (
          <button
            type="button"
            onClick={resetControls}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset graph
          </button>
        )}
      </div>

      {/* Main Split: D3 Canvas + Relationship Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_310px] divide-y xl:divide-y-0 xl:divide-x divide-slate-200">
        {/* Left: D3 SVG Stage */}
        <div className="p-4 flex flex-col justify-between min-w-0">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 mb-2 min-h-[18px]">
            <span className="truncate font-mono">
              {hoveredLabel ||
                (vizMode === 'network'
                  ? 'Drag nodes to rearrange · Click node to inspect dataset · Click link to inspect shared markers'
                  : 'Hover ribbon to trace domain coupling · Click ribbon for pairs · Click arc to filter catalog')}
            </span>
            <span className="font-mono tabular-nums text-slate-600 shrink-0">
              {graph.nodes.length} datasets · {graph.edges.length} links
            </span>
          </div>

          {graph.edges.length === 0 ? (
            <div className="h-[340px] flex flex-col items-center justify-center text-center bg-slate-50/50 border border-slate-200 rounded-md px-6">
              <p className="text-sm font-medium text-slate-900">
                No cross-domain relationships exceed index {minScore.toFixed(2)}
                {markerFilter ? ` for "${markerFilter}"` : ''}.
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Lower the minimum linkage index or clear the active physiological marker filter.
              </p>
              <button
                type="button"
                onClick={resetControls}
                className="mt-3 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer"
              >
                Reset Graph Threshold
              </button>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-md overflow-hidden">
              <svg
                ref={svgRef}
                viewBox="0 0 760 390"
                className="w-full h-[350px] sm:h-[385px] block select-none"
                role="img"
                aria-label={
                  vizMode === 'network'
                    ? 'D3 force-directed network of cross-domain dataset relationships'
                    : 'D3 chord diagram of cross-domain relationships across scientific domains'
                }
              />
            </div>
          )}

          {/* Unboxed Domain Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-3 text-[11px] text-slate-600">
            {graph.activeDomains.map((dom) => {
              const entry = DOMAIN_PALETTE[dom];
              const isFiltered = selectedDomains.includes(dom);
              return (
                <button
                  key={dom}
                  type="button"
                  onClick={() => onFilterByDomain(dom)}
                  title={`Filter catalog by ${dom}`}
                  className={`inline-flex items-center gap-1.5 hover:text-slate-900 cursor-pointer whitespace-nowrap ${
                    isFiltered ? 'font-semibold text-blue-700 underline underline-offset-2' : ''
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span>{entry.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Relationship & Shared Marker Inspector */}
        <aside className="p-4 bg-slate-50/40 flex flex-col justify-between gap-4 min-w-0">
          {vizMode === 'network' && selectedEdge ? (
            (() => {
              const dsA = datasetById.get(selectedEdge.sourceId);
              const dsB = datasetById.get(selectedEdge.targetId);
              if (!dsA || !dsB) return null;
              return (
                <div className="space-y-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
                    <div>
                      <div className="text-[11px] text-slate-500">Selected Relationship</div>
                      <div className="font-mono font-semibold text-slate-900 mt-0.5">
                        {dsA.accession} ↔ {dsB.accession}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[11px] text-slate-500">Linkage</div>
                      <div className="font-mono font-semibold tabular-nums text-blue-700 text-sm">
                        {selectedEdge.score.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectDataset(dsA.id)}
                      className="block text-left w-full hover:text-blue-700 cursor-pointer"
                    >
                      <div className="font-medium text-slate-900 leading-snug">{dsA.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {dsA.primaryDomain} · {dsA.format} · n={dsA.subjectCount}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectDataset(dsB.id)}
                      className="block text-left w-full pt-1.5 border-t border-slate-200/80 hover:text-blue-700 cursor-pointer"
                    >
                      <div className="font-medium text-slate-900 leading-snug">{dsB.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {dsB.primaryDomain} · {dsB.format} · n={dsB.subjectCount}
                      </div>
                    </button>
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 space-y-1.5">
                    <div className="font-semibold text-slate-800">Common Physiological Markers</div>
                    {selectedEdge.sharedMarkers.length > 0 ? (
                      <div className="text-slate-700 leading-relaxed">
                        {selectedEdge.sharedMarkers.join(' · ')}
                      </div>
                    ) : (
                      <div className="text-slate-500">No overlapping signal markers detected.</div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 space-y-1.5">
                    <div className="font-semibold text-slate-800">Shared Metadata Tags</div>
                    <div className="text-slate-700 leading-relaxed">
                      {selectedEdge.sharedMetadataTags.length > 0
                        ? selectedEdge.sharedMetadataTags.join(' · ')
                        : 'Cross-domain bridge only'}
                    </div>
                    {selectedEdge.sharedDomainBridges.length > 0 && (
                      <div className="text-[11px] text-slate-500">
                        Domain overlap: {selectedEdge.sharedDomainBridges.join(' · ')}
                      </div>
                    )}
                  </div>

                  <div className="pt-2.5 border-t border-slate-200 text-[11px] text-slate-600">
                    {selectedEdge.sameCohort
                      ? 'Shared cohort group: eligible for coupled Workbench correlation.'
                      : 'Different cohorts: side-by-side comparison only in Workbench (no direct correlation).'}
                  </div>

                  <button
                    type="button"
                    onClick={() => onComparePairInWorkbench([dsA.id, dsB.id])}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Compare Pair in Workbench
                  </button>
                </div>
              );
            })()
          ) : vizMode === 'chord' && activeDomainAggregate ? (
            <div className="space-y-3.5 text-xs">
              <div className="pb-2.5 border-b border-slate-200 flex items-start justify-between gap-2">
                <div>
                  <div className="text-[11px] text-slate-500">Domain Pair Coupling</div>
                  <div className="font-semibold text-slate-900 mt-0.5 leading-snug">
                    {DOMAIN_PALETTE[activeDomainAggregate.domainA]?.shortLabel} ↔{' '}
                    {DOMAIN_PALETTE[activeDomainAggregate.domainB]?.shortLabel}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] text-slate-500">Weight</div>
                  <div className="font-mono font-semibold tabular-nums text-blue-700 text-sm">
                    {activeDomainAggregate.weight.toFixed(2)}
                  </div>
                </div>
              </div>

              {activeDomainAggregate.topMarkers.length > 0 && (
                <div className="space-y-1">
                  <div className="font-semibold text-slate-800">Top Shared Markers</div>
                  <div className="text-slate-600 leading-relaxed">
                    {activeDomainAggregate.topMarkers.join(' · ')}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="font-semibold text-slate-800">
                  Contributing Dataset Pairs ({activeDomainAggregate.edgeCount})
                </div>
                <div className="divide-y divide-slate-200/80">
                  {activeDomainAggregate.edges.slice(0, 4).map((edge) => {
                    const a = datasetById.get(edge.sourceId);
                    const b = datasetById.get(edge.targetId);
                    if (!a || !b) return null;
                    return (
                      <div key={edge.id} className="py-2 first:pt-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-medium text-slate-900 text-[11px]">
                            {a.accession.replace('SATL-', '')} ↔ {b.accession.replace('SATL-', '')}
                          </span>
                          <span className="font-mono tabular-nums text-blue-700 font-semibold text-[11px]">
                            {edge.score.toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {edge.sharedMarkers[0] || edge.sharedMetadataTags[0] || 'Declared domain bridge'}
                        </div>
                        <button
                          type="button"
                          onClick={() => onComparePairInWorkbench([a.id, b.id])}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:underline cursor-pointer"
                        >
                          Open pair in Workbench
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5 text-xs">
              <div className="pb-2.5 border-b border-slate-200">
                <div className="text-[11px] text-slate-500">Focused Dataset Connections</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {activeDataset?.accession || 'Select a node'}
                </div>
                {activeDataset && (
                  <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    {activeDataset.title}
                  </div>
                )}
              </div>

              {activeDataset && (
                <div className="space-y-1">
                  <div className="font-semibold text-slate-800">Detected Markers</div>
                  <div className="text-slate-600 leading-relaxed">
                    {(graph.nodes.find((n) => n.id === activeDataset.id)?.markers || []).join(' · ') ||
                      'General physiological stream'}
                  </div>
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">Strongest Matches</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {activeNodeEdges.length} shown
                  </span>
                </div>

                {activeNodeEdges.length === 0 ? (
                  <p className="text-slate-500 leading-relaxed">
                    No neighbors above index {minScore.toFixed(2)}. Lower the slider or switch to All Pairs to explore links.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200/80">
                    {activeNodeEdges.map((edge) => {
                      const peerId =
                        edge.sourceId === activeDataset?.id ? edge.targetId : edge.sourceId;
                      const peer = datasetById.get(peerId);
                      if (!peer) return null;
                      return (
                        <button
                          key={edge.id}
                          type="button"
                          onClick={() => setSelectedEdgeId(edge.id)}
                          className="w-full text-left py-2 first:pt-0 hover:bg-white/80 rounded transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-medium text-blue-700 text-[11px]">
                              {peer.accession}
                            </span>
                            <span className="font-mono tabular-nums font-semibold text-slate-900 text-[11px]">
                              {edge.score.toFixed(2)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-700 truncate mt-0.5">
                            {peer.primaryDomain}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {edge.sharedMarkers.slice(0, 2).join(' · ') ||
                              edge.sharedMetadataTags.slice(0, 2).join(' · ')}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Compact Quantitative Summary Footer */}
          <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-3 text-[11px]">
            <div>
              <div className="text-slate-500">Cross-Domain Links</div>
              <div className="font-mono tabular-nums font-semibold text-slate-900 text-sm">
                {graph.crossDomainEdgeCount}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Peak Linkage</div>
              <div className="font-mono tabular-nums font-semibold text-blue-700 text-sm">
                {graph.strongestEdge ? graph.strongestEdge.score.toFixed(2) : '0.00'}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
}
