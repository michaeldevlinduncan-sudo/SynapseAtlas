import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Info, AlertCircle, X } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseProvider, useFirebase } from './context/FirebaseContext';
import { TopNavBar } from './components/TopNavBar';
import { CatalogView } from './components/CatalogView';
import { WorkbenchView } from './components/WorkbenchView';
import { CollaborateView } from './components/CollaborateView';
import { ApiPluginsView } from './components/ApiPluginsView';
import { ComplianceView } from './components/ComplianceView';
import { PublishDatasetModal } from './components/PublishDatasetModal';
import type { NavSection, ScientificDomain, WorkbenchPreset } from './types/synapse';

interface ToastItem {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

function SynapseAtlasShell() {
  const { user, datasets, signInWithGoogle } = useFirebase();

  const isProjectStudioUrl =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/collaborate/projects');

  const [activeSection, setActiveSection] = useState<NavSection>(
    isProjectStudioUrl ? 'collaborate' : 'catalog'
  );
  const [collaborateMode, setCollaborateMode] = useState<'dataset' | 'study' | 'projects'>(
    isProjectStudioUrl ? 'projects' : 'dataset'
  );
  const [selectedDatasetId, setSelectedDatasetId] = useState<string>('satl-neuro-0142');
  const [globalSearchQuery, setGlobalSearchQuery] = useState<string>('');
  const [globalSelectedDomains, setGlobalSelectedDomains] = useState<ScientificDomain[]>([]);
  const [workbenchIds, setWorkbenchIds] = useState<string[]>([
    'satl-neuro-0142',
    'satl-cardio-0208',
    'satl-endo-0174',
  ]);
  const [workbenchPreset, setWorkbenchPreset] = useState<WorkbenchPreset | null>(null);
  const [annotateTimeSec, setAnnotateTimeSec] = useState<number | undefined>(undefined);
  const [publishOpen, setPublishOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const onPop = () => {
      if (window.location.pathname.startsWith('/collaborate/projects')) {
        setActiveSection('collaborate');
        setCollaborateMode('projects');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const globalMatchedCount = useMemo(() => {
    const q = globalSearchQuery.trim().toLowerCase();
    return datasets.filter((ds) => {
      if (globalSelectedDomains.length > 0) {
        const matchesDomain =
          globalSelectedDomains.includes(ds.primaryDomain) ||
          ds.linkedDomains.some((d) => globalSelectedDomains.includes(d));
        if (!matchesDomain) return false;
      }
      if (q) {
        const hay = `${ds.accession} ${ds.title} ${ds.summary} ${ds.modality} ${ds.primaryDomain} ${ds.linkedDomains.join(' ')} ${ds.institution} ${ds.authorName} ${ds.format}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).length;
  }, [datasets, globalSearchQuery, globalSelectedDomains]);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const handlePrimaryHeaderAction = async () => {
    if (!user) {
      try {
        await signInWithGoogle();
        notify('Signed in with Google — Cloud Firestore sync active.', 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Sign-in cancelled.', 'error');
      }
      return;
    }
    setPublishOpen(true);
  };

  const handleOpenInWorkbench = (datasetId: string) => {
    setWorkbenchIds((prev) => {
      if (prev.includes(datasetId)) return prev;
      return [datasetId, ...prev.slice(0, 3)];
    });
    setActiveSection('workbench');
  };

  const handleApplyWorkbenchPreset = (preset: WorkbenchPreset) => {
    if (preset.datasetIds.length >= 2) {
      setWorkbenchIds(preset.datasetIds.slice(0, 4));
    } else if (preset.datasetIds.length === 1) {
      const targetId = preset.datasetIds[0];
      setWorkbenchIds((prev) => (prev.includes(targetId) ? prev : [targetId, ...prev.slice(0, 3)]));
    }
    setWorkbenchPreset(preset);
    setActiveSection('workbench');
    notify('Applied collaborator workbench parameters.', 'info');
  };

  const handleOpenInCollaborate = (datasetId: string, timeSec?: number) => {
    setSelectedDatasetId(datasetId);
    setAnnotateTimeSec(timeSec);
    setCollaborateMode('dataset');
    setActiveSection('collaborate');
  };

  const handleOpenCollaborateStudies = () => {
    setCollaborateMode('study');
    setActiveSection('collaborate');
  };

  return (
    <div className="min-h-screen flex flex-col bg-white text-slate-900">
      <TopNavBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        isSignedIn={Boolean(user)}
        onPrimaryAction={() => void handlePrimaryHeaderAction()}
        searchQuery={globalSearchQuery}
        onSearchQueryChange={setGlobalSearchQuery}
        selectedDomains={globalSelectedDomains}
        onSelectSingleDomain={(domain) =>
          setGlobalSelectedDomains(domain === 'ALL' ? [] : [domain])
        }
        matchedCount={globalMatchedCount}
        totalCount={datasets.length}
      />

      <main className="flex-1 bg-white">
        {activeSection === 'catalog' && (
          <CatalogView
            selectedDatasetId={selectedDatasetId}
            onSelectDataset={setSelectedDatasetId}
            onOpenInWorkbench={handleOpenInWorkbench}
            onApplyWorkbenchPreset={handleApplyWorkbenchPreset}
            onOpenInCollaborate={(id, timeSec) => handleOpenInCollaborate(id, timeSec)}
            onOpenCollaborateStudies={handleOpenCollaborateStudies}
            onNotify={notify}
            queryText={globalSearchQuery}
            onQueryTextChange={setGlobalSearchQuery}
            selectedDomains={globalSelectedDomains}
            onSelectedDomainsChange={setGlobalSelectedDomains}
          />
        )}

        {activeSection === 'workbench' && (
          <WorkbenchView
            activeDatasetIds={workbenchIds}
            onChangeActiveDatasetIds={setWorkbenchIds}
            incomingPreset={workbenchPreset}
            onJumpToAnnotate={(id, tSec) => handleOpenInCollaborate(id, tSec)}
            onNotify={notify}
          />
        )}

        {activeSection === 'collaborate' && (
          <CollaborateView
            selectedDatasetId={selectedDatasetId}
            initialTimeSec={annotateTimeSec}
            initialMode={collaborateMode}
            onSelectDataset={setSelectedDatasetId}
            onLoadStudyInWorkbench={(ids) => {
              setWorkbenchIds(ids);
              setActiveSection('workbench');
            }}
            onOpenCatalogDataset={(catalogId) => {
              setSelectedDatasetId(catalogId);
              setActiveSection('catalog');
            }}
            onNotify={notify}
          />
        )}

        {activeSection === 'api-plugins' && <ApiPluginsView onNotify={notify} />}

        {activeSection === 'compliance' && <ComplianceView onNotify={notify} />}
      </main>

      <footer className="border-t border-slate-200 bg-slate-50/60 mt-12">
        <div className="max-w-[1440px] mx-auto px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div>
            SynapseAtlas Open Research Commons · BIDS / NWB / EDF+ / WFDB / C3D Interoperable Repository
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setActiveSection('api-plugins')}
              className="hover:text-slate-900 cursor-pointer"
            >
              OpenAPI &amp; Plug-In SDK
            </button>
              <button
                type="button"
                onClick={() => setActiveSection('compliance')}
                className="hover:text-slate-900 cursor-pointer"
              >
                De-Identification &amp; Governance
              </button>
          </div>
        </div>
      </footer>

      <PublishDatasetModal
        open={publishOpen}
        onClose={() => setPublishOpen(false)}
        onPublished={(newId) => {
          setSelectedDatasetId(newId);
          setActiveSection('catalog');
        }}
        onNotify={notify}
      />

      {/* Non-intrusive bottom-right toast stack */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-sm w-full pointer-events-none">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2.5 p-3 rounded-md border text-xs shadow-sm bg-white ${
                t.tone === 'success'
                  ? 'border-emerald-200 text-slate-900'
                  : t.tone === 'error'
                  ? 'border-rose-200 text-rose-900'
                  : 'border-slate-200 text-slate-800'
              }`}
            >
              {t.tone === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />}
              {t.tone === 'error' && <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />}
              {t.tone === 'info' && <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />}
              <span className="flex-1 leading-snug">{t.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <SynapseAtlasShell />
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
