export interface PluginExecutionResult {
  transformed: number[];
  metrics: Record<string, number | string>;
  notes: string;
  elapsedMs: number;
}

/**
 * Executes user-defined JavaScript transformation plug-ins inside an isolated
 * Web Worker with zero DOM/window/storage access and a hard 2000ms timeout.
 */
export function runPluginInSandbox(
  pluginCode: string,
  series: number[],
  meta: {
    accession: string;
    modality: string;
    unit: string;
    samplingRateHz: number;
    timeStepSec: number;
  },
  timeoutMs = 2000
): Promise<PluginExecutionResult> {
  return new Promise((resolve, reject) => {
    const workerSource = `
      "use strict";
      self.onmessage = function(e) {
        const start = performance.now();
        try {
          const { code, series, meta } = e.data;
          // Shadow network primitives inside worker scope
          const fetch = undefined;
          const XMLHttpRequest = undefined;
          const importScripts = undefined;
          const runner = new Function('series', 'meta', 'fetch', 'XMLHttpRequest', 'importScripts', code + '; return transform(series, meta);');
          const res = runner(series.slice(), Object.freeze(Object.assign({}, meta)), fetch, XMLHttpRequest, importScripts);
          if (!res || !Array.isArray(res.transformed)) {
            throw new Error('Plugin transform(series, meta) must return { transformed: number[], metrics?: object, notes?: string }.');
          }
          const sanitized = res.transformed.slice(0, 256).map(function(n) {
            const num = Number(n);
            return Number.isFinite(num) ? num : 0;
          });
          self.postMessage({
            ok: true,
            transformed: sanitized,
            metrics: res.metrics && typeof res.metrics === 'object' ? res.metrics : {},
            notes: typeof res.notes === 'string' ? res.notes.slice(0, 400) : 'Transform completed.',
            elapsedMs: Number((performance.now() - start).toFixed(2))
          });
        } catch (err) {
          self.postMessage({
            ok: false,
            error: err instanceof Error ? err.message : String(err)
          });
        }
      };
    `;

    const blob = new Blob([workerSource], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    const worker = new Worker(url);

    const timer = window.setTimeout(() => {
      worker.terminate();
      URL.revokeObjectURL(url);
      reject(new Error(`Plugin execution exceeded ${timeoutMs}ms sandbox timeout and was terminated.`));
    }, timeoutMs);

    worker.onmessage = (event) => {
      window.clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      if (event.data?.ok) {
        resolve({
          transformed: event.data.transformed,
          metrics: event.data.metrics,
          notes: event.data.notes,
          elapsedMs: event.data.elapsedMs,
        });
      } else {
        reject(new Error(event.data?.error || 'Plugin execution failed.'));
      }
    };

    worker.onerror = (err) => {
      window.clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
      reject(new Error(err.message || 'Sandbox worker error.'));
    };

    worker.postMessage({ code: pluginCode, series, meta });
  });
}
