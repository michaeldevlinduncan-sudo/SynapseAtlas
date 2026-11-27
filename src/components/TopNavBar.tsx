import { Search, X } from 'lucide-react';
import { ALL_DOMAINS, type NavSection, type ScientificDomain } from '../types/synapse';

interface TopNavBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  isSignedIn: boolean;
  onPrimaryAction: () => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  selectedDomains: ScientificDomain[];
  onSelectSingleDomain: (domain: ScientificDomain | 'ALL') => void;
  matchedCount: number;
  totalCount: number;
}

const NAV_ITEMS: { id: NavSection; label: string }[] = [
  { id: 'catalog', label: 'Catalog' },
  { id: 'workbench', label: 'Workbench' },
  { id: 'collaborate', label: 'Collaborate' },
  { id: 'api-plugins', label: 'API & Plugins' },
  { id: 'compliance', label: 'Compliance' },
];

const SHORT_DOMAIN_LABELS: Record<ScientificDomain, string> = {
  Physiology: 'Physiology',
  Neuroscience: 'Neuroscience',
  'Cardiopulmonary & Autonomic': 'Cardiopulmonary',
  'Biomechanics & Motor Control': 'Biomechanics',
  'Genomics & Molecular Biology': 'Genomics',
  'Cognitive & Computational Psychiatry': 'Cognitive & Psych',
  'Endocrinology & Metabolic': 'Endocrinology',
};

export function TopNavBar({
  activeSection,
  onSelectSection,
  isSignedIn,
  onPrimaryAction,
  searchQuery,
  onSearchQueryChange,
  selectedDomains,
  onSelectSingleDomain,
  matchedCount,
  totalCount,
}: TopNavBarProps) {
  const domainSelectValue =
    selectedDomains.length === 0
      ? 'ALL'
      : selectedDomains.length === 1
      ? selectedDomains[0]
      : '__MULTI__';

  const hasActiveGlobalFilter = searchQuery.trim().length > 0 || selectedDomains.length > 0;

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-6 h-14 flex items-center justify-between gap-6">
        {/* Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectSection('catalog')}
          className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 cursor-pointer"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          SynapseAtlas
        </button>

        {/* Primary Navigation Links */}
        <nav aria-label="Primary navigation" className="hidden xl:flex items-center gap-5 shrink-0">
          {NAV_ITEMS.map((item) => {
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  active ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Global Dataset Search & Domain Filter Bar */}
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            onSelectSection('catalog');
          }}
          className="flex-1 max-w-md min-w-[220px] flex items-center h-9 bg-slate-50 border border-slate-200 rounded-md focus-within:bg-white focus-within:border-blue-600 transition-colors overflow-hidden"
        >
          <select
            aria-label="Filter catalog by research domain"
            value={domainSelectValue}
            onChange={(e) => {
              const val = e.target.value;
              if (val === '__MULTI__') return;
              onSelectSingleDomain(val as ScientificDomain | 'ALL');
              onSelectSection('catalog');
            }}
            className="h-full pl-2.5 pr-1.5 text-xs font-medium text-slate-700 bg-transparent border-r border-slate-200 focus:outline-none cursor-pointer max-w-[144px] truncate shrink-0"
          >
            <option value="ALL">All Domains</option>
            {selectedDomains.length > 1 && (
              <option value="__MULTI__">{selectedDomains.length} Domains</option>
            )}
            {ALL_DOMAINS.map((domain) => (
              <option key={domain} value={domain}>
                {SHORT_DOMAIN_LABELS[domain]}
              </option>
            ))}
          </select>

          <div className="relative flex-1 flex items-center min-w-0 h-full">
            <Search className="w-3.5 h-3.5 text-slate-400 ml-2.5 shrink-0 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                onSearchQueryChange(e.target.value);
                if (activeSection !== 'catalog' && e.target.value.trim().length > 0) {
                  onSelectSection('catalog');
                }
              }}
              placeholder="Search keywords, modalities, accessions..."
              aria-label="Search datasets by keyword"
              className="w-full h-full px-2 text-xs bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none min-w-0"
            />
            {hasActiveGlobalFilter && (
              <span className="text-[11px] font-mono tabular-nums text-slate-400 pr-1.5 whitespace-nowrap shrink-0">
                {matchedCount}/{totalCount}
              </span>
            )}
            {hasActiveGlobalFilter && (
              <button
                type="button"
                onClick={() => {
                  onSearchQueryChange('');
                  onSelectSingleDomain('ALL');
                }}
                aria-label="Clear global search and domain filter"
                className="h-full px-2 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </form>

        {/* Primary Action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onPrimaryAction}
            className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {isSignedIn ? 'Publish Dataset' : 'Sign In'}
          </button>
        </div>
      </div>

      {/* Compact single-row nav fallback on viewports < 1280px so search + links never crowd */}
      <nav
        aria-label="Secondary navigation"
        className="flex xl:hidden items-center gap-5 px-6 border-t border-slate-100 overflow-x-auto"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={`relative py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'text-blue-600' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-blue-600" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}

