import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Play,
  Search,
  Upload,
} from 'lucide-react';
import {
  PROJECT_STUDIO_DOMAINS,
  type Brief,
  type Level,
  type ProjectStudioContentSeed,
} from '../../types/projectStudio';
import {
  briefMarkdown,
  briefToSynapseAtlasJson,
  buildMilestonesForBrief,
  parseImportedBriefJson,
} from '../../lib/projectStudioUtils';
import { triggerFileDownload } from '../../lib/cryptoAndFormats';

interface ProjectLibraryViewProps {
  curatedTemplates: Brief[];
  cohortTemplates: Brief[];
  activeCohortName?: string;
  canSupervise: boolean;
  isAdmin: boolean;
  allowedVerifiedUrls: Set<string>;
  onStartProject: (brief: Brief) => void;
  onMarkReviewed?: (brief: Brief) => Promise<void>;
  onImportBriefToCohort?: (brief: Brief) => Promise<void>;
  onSeedCuratedJson?: (seed: ProjectStudioContentSeed) => Promise<void>;
  onOpenCatalogDataset: (catalogId: string) => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProjectLibraryView({
  curatedTemplates,
  cohortTemplates,
  activeCohortName,
  canSupervise,
  isAdmin,
  allowedVerifiedUrls,
  onStartProject,
  onMarkReviewed,
  onImportBriefToCohort,
  onSeedCuratedJson,
  onOpenCatalogDataset,
  onNotify,
}: ProjectLibraryViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState<'Any' | Level>('Any');
  const [dataFilter, setDataFilter] = useState<'Any' | 'open' | 'sim'>('Any');
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [milestoneLevel, setMilestoneLevel] = useState<Level>('UG');
  const [busyImport, setBusyImport] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const seedInputRef = useRef<HTMLInputElement | null>(null);

  const toggleDomain = (domain: string) => {
    setSelectedDomains((prev) =>
      prev.includes(domain) ? prev.filter((d) => d !== domain) : [...prev, domain]
    );
  };

  const filterBrief = (b: Brief) => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const hay = `${b.title} ${b.question}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (levelFilter !== 'Any' && !b.levels.includes(levelFilter)) return false;
    if (dataFilter !== 'Any' && b.kind !== dataFilter) return false;
    if (selectedDomains.length > 0 && !b.domains.some((d) => selectedDomains.includes(d))) {
      return false;
    }
    return true;
  };

  const filteredCurated = useMemo(
    () => curatedTemplates.filter(filterBrief),
    [curatedTemplates, searchQuery, levelFilter, dataFilter, selectedDomains]
  );

  const filteredCohort = useMemo(
    () => cohortTemplates.filter(filterBrief),
    [cohortTemplates, searchQuery, levelFilter, dataFilter, selectedDomains]
  );

  const allVisible = useMemo(
    () => [...filteredCurated, ...filteredCohort],
    [filteredCurated, filteredCohort]
  );

  const activeBrief: Brief | undefined = useMemo(() => {
    const found = allVisible.find((b) => (b.id || b.title) === selectedId);
    return found || allVisible[0];
  }, [allVisible, selectedId]);

  const inspectorMilestones = useMemo(() => {
    if (!activeBrief) return [];
    return buildMilestonesForBrief(activeBrief, milestoneLevel);
  }, [activeBrief, milestoneLevel]);

  const handleCopyMarkdown = async (brief: Brief) => {
    try {
      await navigator.clipboard.writeText(briefMarkdown(brief, milestoneLevel));
      onNotify('Copied project brief as Markdown.', 'success');
    } catch {
      onNotify('Unable to copy to clipboard.', 'error');
    }
  };

  const handleCopyJson = async (brief: Brief) => {
    try {
      const payload = JSON.stringify(briefToSynapseAtlasJson(brief, milestoneLevel), null, 2);
      await navigator.clipboard.writeText(payload);
      onNotify('Copied project brief as synapseatlas.student-project/0.1 JSON.', 'success');
    } catch {
      onNotify('Unable to copy JSON to clipboard.', 'error');
    }
  };

  const handleDownloadMd = (brief: Brief) => {
    const slug = brief.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60);
    triggerFileDownload(`${slug || 'project-brief'}-${milestoneLevel.toLowerCase()}.md`, briefMarkdown(brief, milestoneLevel), 'text/markdown');
    onNotify('Downloaded project brief Markdown file.', 'success');
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportBriefToCohort) return;
    setBusyImport(true);
    try {
      const text = await file.text();
      const imported = parseImportedBriefJson(text, allowedVerifiedUrls);
      await onImportBriefToCohort(imported);
      onNotify(`Imported "${imported.title}" into ${activeCohortName || 'cohort'} library.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to import JSON brief.', 'error');
    } finally {
      setBusyImport(false);
    }
  };

  const handleSeedCuratedFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onSeedCuratedJson) return;
    setBusyImport(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ProjectStudioContentSeed;
      await onSeedCuratedJson(parsed);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to parse project-studio-content.json.', 'error');
    } finally {
      setBusyImport(false);
    }
  };

  const isUnreviewedDraft = Boolean(activeBrief && activeBrief.origin === 'llm-draft' && !activeBrief.reviewedBy);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-6 items-start">
      {/* Left Filter Rail */}
      <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-5">
        <div>
          <label htmlFor="ps-lib-search" className="block text-xs font-semibold text-slate-800 mb-1.5">
            Search briefs
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="ps-lib-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Title or research question..."
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
            />
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-800 mb-1.5">Level</div>
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-md">
            {(['Any', 'UG', 'MSc'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setLevelFilter(lvl)}
                className={`py-1 text-xs font-medium rounded-sm cursor-pointer ${
                  levelFilter === lvl ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold text-slate-800 mb-1.5">Data</div>
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-200/70 rounded-md">
            {(
              [
                { value: 'Any', label: 'Any' },
                { value: 'open', label: 'Open data' },
                { value: 'sim', label: 'Simulation' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setDataFilter(opt.value)}
                className={`py-1 text-[11px] font-medium rounded-sm cursor-pointer whitespace-nowrap ${
                  dataFilter === opt.value
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-slate-800">Domains</span>
            {selectedDomains.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedDomains([])}
                className="text-xs text-blue-600 hover:underline cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="space-y-1">
            {PROJECT_STUDIO_DOMAINS.map((domain) => (
              <label
                key={domain}
                className="flex items-center gap-2 py-0.5 text-xs text-slate-700 hover:text-slate-900 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={selectedDomains.includes(domain)}
                  onChange={() => toggleDomain(domain)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span className="truncate">{domain}</span>
              </label>
            ))}
          </div>
        </div>

        {canSupervise && onImportBriefToCohort && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-slate-800">Cohort library import</div>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleImportJsonFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={busyImport}
              onClick={() => importInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON Brief
            </button>
          </div>
        )}

        {isAdmin && onSeedCuratedJson && (
          <div className="pt-3 border-t border-slate-200 space-y-2">
            <div className="text-xs font-semibold text-slate-800">Repository admin seed</div>
            <input
              ref={seedInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleSeedCuratedFile(e)}
              className="hidden"
            />
            <button
              type="button"
              disabled={busyImport}
              onClick={() => seedInputRef.current?.click()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
            >
              <FileJson className="w-3.5 h-3.5" />
              Load project-studio-content.json
            </button>
          </div>
        )}

        <p className="text-[11px] text-slate-500 pt-3 border-t border-slate-200 leading-relaxed">
          Every dataset link in the built-in library was checked on 26 Nov 2026.
        </p>
      </aside>

      {/* Main Split: Template List + 10-Section Brief Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start min-w-0">
        {/* Template List */}
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-900">Project Briefs</span>
            <span className="font-mono tabular-nums text-slate-500">{allVisible.length}</span>
          </div>

          {allVisible.length === 0 ? (
            <div className="p-5 text-xs text-slate-600 space-y-2">
              {curatedTemplates.length === 0 && cohortTemplates.length === 0 ? (
                <>
                  <p className="font-medium text-slate-900">Curated library seed not yet loaded.</p>
                  <p className="leading-relaxed">
                    SynapseAtlas never fabricates templates, dataset URLs, or pilot lessons. Load{' '}
                    <span className="font-mono">project-studio-content.json</span> as a repository admin to seed the 12 curated templates into{' '}
                    <span className="font-mono">/projectTemplates</span>, or draft/import a brief in your cohort.
                  </p>
                </>
              ) : (
                <p>No briefs match the active filters.</p>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 max-h-[680px] overflow-y-auto">
              {filteredCurated.map((b) => {
                const key = b.id || b.title;
                const active = (activeBrief?.id || activeBrief?.title) === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setSelectedId(key);
                      if (b.levels.length === 1) setMilestoneLevel(b.levels[0]);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 leading-snug">{b.title}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      {b.domains.join(', ')} · {b.levels.join(' / ')} · {b.kind === 'sim' ? 'Simulation' : 'Open data'}
                    </div>
                  </button>
                );
              })}

              {filteredCohort.length > 0 && (
                <div className="px-4 py-2 bg-slate-50 text-[11px] font-semibold text-slate-600">
                  Saved by a supervisor{activeCohortName ? ` · ${activeCohortName}` : ''}
                </div>
              )}

              {filteredCohort.map((b) => {
                const key = b.id || b.title;
                const active = (activeBrief?.id || activeBrief?.title) === key;
                return (
                  <button
                    key={`cohort-${key}`}
                    type="button"
                    onClick={() => {
                      setSelectedId(key);
                      if (b.levels.length === 1) setMilestoneLevel(b.levels[0]);
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                      active ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 leading-snug">{b.title}</div>
                    <div className="text-[11px] text-slate-500 mt-1">
                      Saved by a supervisor · {b.domains.join(', ')} · {b.levels.join(' / ')} ·{' '}
                      {b.kind === 'sim' ? 'Simulation' : 'Open data'}
                    </div>
                    {b.origin === 'llm-draft' && !b.reviewedBy && (
                      <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                        Awaiting supervisor review
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 10-Section Brief Inspector */}
        <section className="bg-white border border-slate-200 rounded-lg p-5 min-w-0">
          {!activeBrief ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Select a brief from the library to inspect its question, falsification criteria, verified datasets, and milestones.
            </div>
          ) : (
            <div className="space-y-5">
              {/* Header & Actions */}
              <div className="pb-4 border-b border-slate-200 space-y-3">
                <div>
                  <div className="text-xs text-slate-500">
                    {activeBrief.domains.join(', ')} · {activeBrief.levels.join(' / ')} ·{' '}
                    {activeBrief.difficulty || 'Intermediate'} ·{' '}
                    {activeBrief.kind === 'sim' ? 'Simulation' : 'Open data'}
                    {activeBrief.origin !== 'curated' ? ' · Saved by a supervisor' : ''}
                  </div>
                  <h2 className="text-lg font-semibold text-slate-900 mt-1">{activeBrief.title}</h2>
                  {activeBrief.skills.length > 0 && (
                    <div className="text-xs text-slate-600 mt-1">
                      Skills: {activeBrief.skills.join(' · ')}
                    </div>
                  )}
                </div>

                {activeBrief.origin === 'llm-draft' && (
                  <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <span>
                        Draft from the model. A supervisor must check the question, data and methods before a student starts. Links marked unverified are not in the checked list.
                      </span>
                    </div>
                    {canSupervise && isUnreviewedDraft && onMarkReviewed && (
                      <button
                        type="button"
                        onClick={() => void onMarkReviewed(activeBrief)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Mark reviewed
                      </button>
                    )}
                    {activeBrief.reviewedBy && (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold whitespace-nowrap shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Reviewed
                      </span>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {canSupervise && (
                    <button
                      type="button"
                      disabled={isUnreviewedDraft}
                      onClick={() => onStartProject(activeBrief)}
                      title={
                        isUnreviewedDraft
                          ? 'Mark this draft as reviewed before starting a student project'
                          : 'Assign this brief to a student in your cohort'
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      Start this project
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyMarkdown(activeBrief)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy brief
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyJson(activeBrief)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <FileJson className="w-3.5 h-3.5" />
                    Copy as SynapseAtlas JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadMd(activeBrief)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download .md
                  </button>
                </div>
              </div>

              {/* Exact 10 Brief Sections */}
              <div className="space-y-4 text-sm text-slate-700 leading-relaxed">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">1. Question</h3>
                  <p className="mt-1 text-slate-900 font-medium">{activeBrief.question}</p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">2. Why it matters</h3>
                  <p className="mt-1">{activeBrief.why || '—'}</p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    3. Idea borrowed from another field
                  </h3>
                  <p className="mt-1">{activeBrief.borrowed || '—'}</p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    4. Hypothesis and what would prove it wrong
                  </h3>
                  <p className="mt-1">
                    <span className="font-semibold text-slate-900">Prediction:</span> {activeBrief.hypothesis}
                  </p>
                  <p className="mt-1">
                    <span className="font-semibold text-slate-900">Falsification:</span> {activeBrief.falsify || '—'}
                  </p>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">5. Data</h3>
                  <ul className="mt-1.5 divide-y divide-slate-100 border-y border-slate-200 text-xs">
                    {activeBrief.data.map((d, idx) => (
                      <li key={`${d.name}-${idx}`} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900">{d.name}</div>
                          <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5">
                            <span>{d.access}</span>
                            {d.url && (
                              <>
                                <span aria-hidden="true">·</span>
                                <a
                                  href={d.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-600 hover:underline font-mono break-all inline-flex items-center gap-1"
                                >
                                  {d.url}
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </>
                            )}
                            {d.url && !d.verified && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                                  <AlertTriangle className="w-3 h-3" />
                                  Unverified link
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        {d.catalogId && (
                          <button
                            type="button"
                            onClick={() => onOpenCatalogDataset(d.catalogId!)}
                            className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Open in Catalog
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">6. Methods</h3>
                  <ol className="mt-1.5 list-decimal pl-5 space-y-1 text-xs text-slate-700">
                    {activeBrief.methods.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ol>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">7. Milestones</h3>
                    <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                      {(['UG', 'MSc'] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setMilestoneLevel(lvl)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-sm cursor-pointer ${
                            milestoneLevel === lvl ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                          }`}
                        >
                          {lvl === 'UG' ? 'UG (10 wk)' : 'MSc (44 wk)'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="overflow-x-auto border border-slate-200 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-500">
                          <th className="py-2 px-3 whitespace-nowrap">Week</th>
                          <th className="py-2 px-3 whitespace-nowrap">Milestone</th>
                          <th className="py-2 px-3">Focus</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {inspectorMilestones.map((m) => (
                          <tr key={m.key}>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap align-top">
                              Wk {m.week}
                            </td>
                            <td className="py-2 px-3 font-medium text-slate-900 whitespace-nowrap align-top">
                              {m.title}
                            </td>
                            <td className="py-2 px-3 text-slate-600 align-top">{m.focus}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">8. Risks</h3>
                  <ul className="mt-1.5 list-disc pl-5 space-y-1 text-xs text-slate-700">
                    {activeBrief.risks.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>

                {activeBrief.stretch && (
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">9. Extension</h3>
                    <p className="mt-1 text-xs text-slate-700">{activeBrief.stretch}</p>
                  </div>
                )}

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    10. Lesson from our pilot work
                  </h3>
                  <p className="mt-1 text-xs text-slate-700">
                    {activeBrief.lesson || 'No pilot lesson recorded for this brief yet.'}
                  </p>
                  {activeBrief.provenance && (
                    <p className="mt-1 text-[11px] font-mono text-slate-500">
                      Provenance: {activeBrief.provenance}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
