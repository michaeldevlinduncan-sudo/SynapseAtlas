import { useMemo, useState } from 'react';
import { Code2, Copy, Play, Plus, Save, Terminal, Trash2 } from 'lucide-react';
import { useFirebase } from '../context/FirebaseContext';
import { runPluginInSandbox, type PluginExecutionResult } from '../lib/pluginSandbox';
import { ALL_FORMATS, type StandardizedFormat } from '../types/synapse';

interface ApiPluginsViewProps {
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

interface EndpointPreset {
  id: string;
  method: 'GET' | 'POST';
  path: string;
  label: string;
  description: string;
  defaultBody?: string;
}

const ENDPOINTS: EndpointPreset[] = [
  {
    id: 'datasets-list',
    method: 'GET',
    path: '/api/v1/datasets?domain=Neuroscience',
    label: 'List Standardized Datasets',
    description: 'Query curated open-source datasets filtered by scientific domain, format, or keyword.',
  },
  {
    id: 'dataset-single',
    method: 'GET',
    path: '/api/v1/datasets/SATL-NEURO-0142',
    label: 'Fetch Dataset Dossier',
    description: 'Retrieve complete metadata, signal preview, checksum, and interoperable format list.',
  },
  {
    id: 'validate-bids',
    method: 'POST',
    path: '/api/v1/validate/BIDS',
    label: 'Validate BIDS Schema',
    description: 'Run server-side schema conformance checks against BIDS v1.9 / NWB / EDF+ / WFDB / C3D rules.',
    defaultBody: JSON.stringify(
      {
        accession: 'SATL-NEURO-0710',
        title: 'Cortical Gamma-Theta Coupling in Auditory Oddball',
        unit: 'µV²/Hz',
        samplingRateHz: 512,
        subjectCount: 64,
        complianceStandard: 'Dual HIPAA/GDPR',
        sampleSeries: [12.4, 15.1, 18.7, 16.2, 13.8, 11.9],
      },
      null,
      2
    ),
  },
  {
    id: 'convert-format',
    method: 'POST',
    path: '/api/v1/convert',
    label: 'Cross-Format Conversion',
    description: 'Convert an existing repository accession into another standardized scientific schema.',
    defaultBody: JSON.stringify(
      {
        accession: 'SATL-CARDIO-0208',
        targetFormat: 'BIDS',
      },
      null,
      2
    ),
  },
  {
    id: 'scan-phi',
    method: 'POST',
    path: '/api/v1/privacy/scan-phi',
    label: 'HIPAA Safe Harbor PHI Scan',
    description: 'Detect and redact direct identifiers (SSN, email, phone, MRN, DOB, IP) prior to cloud ingestion.',
    defaultBody: JSON.stringify(
      {
        text: 'Subject: John Mercer (MRN-884120) recorded on DOB: 1984-05-12; contact j.mercer@clinic.org or 555-392-1180.',
      },
      null,
      2
    ),
  },
  {
    id: 'verify-integrity',
    method: 'POST',
    path: '/api/v1/integrity/verify',
    label: 'Verify SHA-256 Checksum',
    description: 'Compute canonical SHA-256 digest on server and confirm cryptographic integrity.',
    defaultBody: JSON.stringify(
      {
        accession: 'SATL-NEURO-0142',
      },
      null,
      2
    ),
  },
  {
    id: 'openapi',
    method: 'GET',
    path: '/api/v1/openapi.json',
    label: 'OpenAPI 3.1 Specification',
    description: 'Machine-readable OpenAPI schema for automated client SDK and plug-in generation.',
  },
];

export function ApiPluginsView({ onNotify }: ApiPluginsViewProps) {
  const { user, isAdmin, datasets, plugins, saveCustomPlugin, deleteCustomPlugin, signInWithGoogle } =
    useFirebase();

  const [activeTab, setActiveTab] = useState<'plugins' | 'api'>('plugins');

  // REST API Explorer State
  const [selectedEndpointId, setSelectedEndpointId] = useState<string>(ENDPOINTS[0].id);
  const currentEndpoint = ENDPOINTS.find((e) => e.id === selectedEndpointId) || ENDPOINTS[0];
  const [requestPath, setRequestPath] = useState<string>(ENDPOINTS[0].path);
  const [requestBody, setRequestBody] = useState<string>('');
  const [apiResponse, setApiResponse] = useState<{ status: number; ms: number; body: string } | null>(null);
  const [runningApi, setRunningApi] = useState(false);

  // Plug-In Studio State
  const [selectedPluginId, setSelectedPluginId] = useState<string>(plugins[0]?.id || 'builtin-zscore');
  const activePlugin = plugins.find((p) => p.id === selectedPluginId) || plugins[0];

  const [pluginName, setPluginName] = useState<string>(activePlugin?.name || '');
  const [pluginDesc, setPluginDesc] = useState<string>(activePlugin?.description || '');
  const [pluginFormat, setPluginFormat] = useState<StandardizedFormat | 'ALL'>(
    activePlugin?.targetFormat || 'ALL'
  );
  const [pluginVersion, setPluginVersion] = useState<string>(activePlugin?.version || '1.0.0');
  const [pluginCode, setPluginCode] = useState<string>(activePlugin?.code || '');
  const [testDatasetId, setTestDatasetId] = useState<string>(datasets[0]?.id || '');

  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [sandboxOutput, setSandboxOutput] = useState<PluginExecutionResult | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [savingPlugin, setSavingPlugin] = useState(false);

  const testDataset = datasets.find((d) => d.id === testDatasetId) || datasets[0];

  const selectEndpoint = (ep: EndpointPreset) => {
    setSelectedEndpointId(ep.id);
    setRequestPath(ep.path);
    setRequestBody(ep.defaultBody || '');
    setApiResponse(null);
  };

  const handleExecuteApi = async () => {
    setRunningApi(true);
    const t0 = performance.now();
    try {
      const init: RequestInit = {
        method: currentEndpoint.method,
        headers: { 'Content-Type': 'application/json' },
      };
      if (currentEndpoint.method === 'POST') {
        init.body = requestBody || '{}';
      }
      const res = await fetch(requestPath, init);
      const text = await res.text();
      let pretty = text;
      try {
        pretty = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        // Leave plain text
      }
      setApiResponse({
        status: res.status,
        ms: Number((performance.now() - t0).toFixed(1)),
        body: pretty,
      });
    } catch (err) {
      setApiResponse({
        status: 0,
        ms: Number((performance.now() - t0).toFixed(1)),
        body: err instanceof Error ? err.message : 'Network error',
      });
    } finally {
      setRunningApi(false);
    }
  };

  const curlSnippet = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://synapseatlas.org';
    if (currentEndpoint.method === 'GET') {
      return `curl -s "${origin}${requestPath}" -H "Accept: application/json"`;
    }
    const compact = requestBody.replace(/\s+/g, ' ').trim();
    return `curl -s -X POST "${origin}${requestPath}" \\\n  -H "Content-Type: application/json" \\\n  -d '${compact}'`;
  }, [currentEndpoint.method, requestPath, requestBody]);

  const loadPluginIntoEditor = (id: string) => {
    const p = plugins.find((item) => item.id === id);
    if (!p) return;
    setSelectedPluginId(p.id);
    setPluginName(p.name);
    setPluginDesc(p.description);
    setPluginFormat(p.targetFormat);
    setPluginVersion(p.version);
    setPluginCode(p.code);
    setSandboxOutput(null);
    setSandboxError(null);
  };

  const handleNewBlankPlugin = () => {
    setSelectedPluginId('new');
    setPluginName('Custom Band-Threshold Analyzer');
    setPluginDesc('Computes demeaned rectified envelope and excursion index across standardized series.');
    setPluginFormat('ALL');
    setPluginVersion('1.0.0');
    setPluginCode(`function transform(series, meta) {
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const output = series.map((v) => Number(Math.abs(v - mean).toFixed(4)));
  const maxExcursion = Math.max(...output);
  return {
    transformed: output,
    metrics: {
      meanBaseline: Number(mean.toFixed(3)),
      maxExcursion: Number(maxExcursion.toFixed(3)),
      samplingRateHz: meta.samplingRateHz
    },
    notes: 'Computed rectified excursion trace for ' + meta.accession
  };
}`);
    setSandboxOutput(null);
    setSandboxError(null);
  };

  const handleRunSandbox = async () => {
    if (!testDataset) return;
    setSandboxRunning(true);
    setSandboxError(null);
    try {
      const res = await runPluginInSandbox(pluginCode, testDataset.sampleSeries, {
        accession: testDataset.accession,
        modality: testDataset.modality,
        unit: testDataset.unit,
        samplingRateHz: testDataset.samplingRateHz,
        timeStepSec: testDataset.timeStepSec ?? 2.5,
      });
      setSandboxOutput(res);
      onNotify(`Plug-in executed cleanly inside isolated Web Worker (${res.elapsedMs} ms).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sandbox error';
      setSandboxError(msg);
      setSandboxOutput(null);
      onNotify(msg, 'error');
    } finally {
      setSandboxRunning(false);
    }
  };

  const handleRegisterPlugin = async () => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    if (pluginName.trim().length < 3 || pluginCode.trim().length < 10) {
      onNotify('Provide a valid plug-in name and transform(series, meta) implementation.', 'error');
      return;
    }
    setSavingPlugin(true);
    try {
      const created = await saveCustomPlugin({
        name: pluginName,
        description: pluginDesc,
        targetFormat: pluginFormat,
        version: pluginVersion,
        code: pluginCode,
        visibility: 'public',
      });
      setSelectedPluginId(created.id);
      onNotify(`Registered plug-in "${created.name}" v${created.version} in Cloud Firestore.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to register plug-in.', 'error');
    } finally {
      setSavingPlugin(false);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 py-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Developer API &amp; Sandboxed Plug-In SDK
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Extend analytical pipelines with zero-DOM Web Worker plug-ins and integrate SynapseAtlas via standardized REST endpoints.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('plugins')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
              activeTab === 'plugins' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            Plug-In SDK &amp; Sandbox ({plugins.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('api')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-sm cursor-pointer whitespace-nowrap ${
              activeTab === 'api' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            REST API Explorer
          </button>
        </div>
      </div>

      {activeTab === 'plugins' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-6 pt-6 items-start">
          {/* Plug-in Registry Sidebar */}
          <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800">Registered Plug-Ins</span>
              <button
                type="button"
                onClick={handleNewBlankPlugin}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> New
              </button>
            </div>

            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {plugins.map((p) => {
                const active = selectedPluginId === p.id;
                return (
                  <div
                    key={p.id}
                    className={`p-2.5 rounded-md border text-xs transition-colors ${
                      active ? 'bg-white border-blue-600' : 'bg-transparent border-transparent hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => loadPluginIntoEditor(p.id)}
                        className="text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          v{p.version} · {p.targetFormat} · {p.authorName}
                        </div>
                      </button>
                      {user && !p.isBuiltIn && (p.authorId === user.uid || isAdmin) && (
                        <button
                          type="button"
                          onClick={() => void deleteCustomPlugin(p.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Remove custom plug-in"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Plug-In Code Editor & Isolated Worker Execution Stage */}
          <div className="space-y-6 min-w-0">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div className="md:col-span-2">
                  <label htmlFor="plg-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Plug-In Name
                  </label>
                  <input
                    id="plg-name"
                    type="text"
                    value={pluginName}
                    onChange={(e) => setPluginName(e.target.value)}
                    maxLength={100}
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="plg-fmt" className="block text-xs font-medium text-slate-700 mb-1">
                    Target Format
                  </label>
                  <select
                    id="plg-fmt"
                    value={pluginFormat}
                    onChange={(e) => setPluginFormat(e.target.value as StandardizedFormat | 'ALL')}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  >
                    <option value="ALL">ALL</option>
                    {ALL_FORMATS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="plg-ver" className="block text-xs font-medium text-slate-700 mb-1">
                    SemVer
                  </label>
                  <input
                    id="plg-ver"
                    type="text"
                    value={pluginVersion}
                    onChange={(e) => setPluginVersion(e.target.value)}
                    placeholder="1.0.0"
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="plg-desc" className="block text-xs font-medium text-slate-700 mb-1">
                  Methodology Description
                </label>
                <input
                  id="plg-desc"
                  type="text"
                  value={pluginDesc}
                  onChange={(e) => setPluginDesc(e.target.value)}
                  maxLength={600}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="plg-code" className="text-xs font-medium text-slate-700">
                    Sandboxed Transform Contract — <span className="font-mono text-slate-500">transform(series, meta)</span>
                  </label>
                  <span className="text-[11px] text-slate-500">
                    Isolated Web Worker · Zero DOM / Network Access · 2000ms Hard Limit
                  </span>
                </div>
                <textarea
                  id="plg-code"
                  rows={12}
                  value={pluginCode}
                  onChange={(e) => setPluginCode(e.target.value)}
                  spellCheck={false}
                  className="w-full p-3 text-xs font-mono leading-relaxed bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>

              {/* Execution Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2 min-w-0">
                  <label htmlFor="test-ds" className="text-xs font-medium text-slate-700 whitespace-nowrap">
                    Input Dataset:
                  </label>
                  <select
                    id="test-ds"
                    value={testDataset?.id || ''}
                    onChange={(e) => setTestDatasetId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md max-w-xs truncate focus:outline-none focus:border-blue-600"
                  >
                    {datasets.map((ds) => (
                      <option key={ds.id} value={ds.id}>
                        {ds.accession} — {ds.modality}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={sandboxRunning}
                    onClick={() => void handleRunSandbox()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {sandboxRunning ? 'Executing...' : 'Run in Isolated Worker'}
                  </button>
                  <button
                    type="button"
                    disabled={savingPlugin}
                    onClick={() => void handleRegisterPlugin()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {!user ? 'Sign In to Save' : savingPlugin ? 'Saving...' : 'Publish Plug-In'}
                  </button>
                </div>
              </div>
            </section>

            {/* Sandbox Result Output */}
            {sandboxError && (
              <div className="bg-rose-50 border border-rose-200 rounded-lg p-4 text-xs text-rose-800 font-mono">
                Sandbox Termination Error: {sandboxError}
              </div>
            )}

            {sandboxOutput && testDataset && (
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Worker Execution Output</h3>
                    <p className="text-xs text-slate-600 mt-0.5">{sandboxOutput.notes}</p>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-emerald-700 font-medium">
                    Completed in {sandboxOutput.elapsedMs} ms
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <CompareTrace
                    label={`Input: ${testDataset.accession} (${testDataset.unit})`}
                    series={testDataset.sampleSeries}
                    stroke="#64748b"
                  />
                  <CompareTrace
                    label={`Transformed Output (${pluginName})`}
                    series={sandboxOutput.transformed}
                    stroke="#2563eb"
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                  {Object.entries(sandboxOutput.metrics).map(([k, v]) => (
                    <div key={k} className="bg-slate-50 border border-slate-200 rounded p-2.5">
                      <div className="text-[11px] text-slate-500 font-mono truncate">{k}</div>
                      <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                        {String(v)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      ) : (
        /* REST API Explorer */
        <div className="grid grid-cols-1 lg:grid-cols-[290px_minmax(0,1fr)] gap-6 pt-6 items-start">
          <aside className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2">
            <div className="text-xs font-semibold text-slate-800 mb-2">Interoperability Endpoints</div>
            {ENDPOINTS.map((ep) => {
              const active = ep.id === currentEndpoint.id;
              return (
                <button
                  key={ep.id}
                  type="button"
                  onClick={() => selectEndpoint(ep)}
                  className={`w-full text-left p-2.5 rounded-md border text-xs transition-colors cursor-pointer ${
                    active ? 'bg-white border-blue-600 text-slate-900' : 'bg-transparent border-transparent hover:bg-white text-slate-600'
                  }`}
                >
                  <div className="flex items-center gap-2 font-mono">
                    <span className={ep.method === 'POST' ? 'text-amber-700 font-semibold' : 'text-blue-700 font-semibold'}>
                      {ep.method}
                    </span>
                    <span className="truncate text-slate-800">{ep.label}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">{ep.path}</div>
                </button>
              );
            })}
          </aside>

          <div className="space-y-5 min-w-0">
            <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">{currentEndpoint.label}</h2>
                <p className="text-xs text-slate-600 mt-0.5">{currentEndpoint.description}</p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <span className="px-3 py-2 text-xs font-mono font-semibold bg-slate-100 border border-slate-200 rounded-md text-slate-800 shrink-0 text-center">
                  {currentEndpoint.method}
                </span>
                <input
                  type="text"
                  value={requestPath}
                  onChange={(e) => setRequestPath(e.target.value)}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                />
                <button
                  type="button"
                  disabled={runningApi}
                  onClick={() => void handleExecuteApi()}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {runningApi ? 'Sending...' : 'Execute Request'}
                </button>
              </div>

              {currentEndpoint.method === 'POST' && (
                <div>
                  <label htmlFor="api-json-body" className="block text-xs font-medium text-slate-700 mb-1">
                    JSON Request Payload
                  </label>
                  <textarea
                    id="api-json-body"
                    rows={8}
                    value={requestBody}
                    onChange={(e) => setRequestBody(e.target.value)}
                    spellCheck={false}
                    className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:border-blue-600"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-700">cURL Example</span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(curlSnippet);
                      onNotify('Copied cURL command to clipboard.', 'info');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
                <pre className="p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700 overflow-x-auto">
                  {curlSnippet}
                </pre>
              </div>
            </section>

            {apiResponse && (
              <section className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-900">Live Server Response</span>
                  <span className="font-mono tabular-nums text-slate-600">
                    HTTP {apiResponse.status} · {apiResponse.ms} ms
                  </span>
                </div>
                <pre className="p-3.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-800 overflow-x-auto max-h-96 leading-relaxed">
                  {apiResponse.body}
                </pre>
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CompareTrace({ label, series, stroke }: { label: string; series: number[]; stroke: string }) {
  const w = 360;
  const h = 110;
  const pad = 10;
  const min = series.length ? Math.min(...series) : 0;
  const max = series.length ? Math.max(...series) : 1;
  const span = max - min || 1;
  const pts = series
    .map((v, i) => {
      const x = pad + (i / Math.max(1, series.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-md p-3">
      <div className="text-xs font-medium text-slate-800 mb-2 truncate">{label}</div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-24 bg-white border border-slate-200 rounded">
        <polyline fill="none" stroke={stroke} strokeWidth="1.8" points={pts} />
      </svg>
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-500 mt-1.5">
        <span>Min: {min.toFixed(3)}</span>
        <span>Max: {max.toFixed(3)}</span>
      </div>
    </div>
  );
}
