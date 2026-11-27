import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Download, Quote, X } from 'lucide-react';
import type { ResearchDataset } from '../types/synapse';
import {
  generateApaCitation,
  generateBibtexCitation,
  getCitationFilename,
  getDatasetYear,
} from '../lib/datasetCitations';
import { triggerFileDownload } from '../lib/cryptoAndFormats';

interface CiteDatasetModalProps {
  open: boolean;
  dataset: ResearchDataset | null;
  onClose: () => void;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function CiteDatasetModal({ open, dataset, onClose, onNotify }: CiteDatasetModalProps) {
  const [style, setStyle] = useState<'bibtex' | 'apa'>('bibtex');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setCopied(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const bibtexText = useMemo(
    () => (dataset ? generateBibtexCitation(dataset) : ''),
    [dataset]
  );

  const apaText = useMemo(
    () => (dataset ? generateApaCitation(dataset) : ''),
    [dataset]
  );

  if (!open || !dataset) return null;

  const activeText = style === 'bibtex' ? bibtexText : apaText;
  const year = getDatasetYear(dataset);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      onNotify(
        `Copied ${style === 'bibtex' ? 'BibTeX' : 'APA'} citation for ${dataset.accession}.`,
        'success'
      );
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Unable to copy citation to clipboard.', 'error');
    }
  };

  const handleDownload = () => {
    const ext = style === 'bibtex' ? 'bib' : 'txt';
    const filename = getCitationFilename(dataset, ext);
    const mime = style === 'bibtex' ? 'application/x-bibtex' : 'text/plain';
    triggerFileDownload(filename, activeText, mime);
    onNotify(`Downloaded ${filename}.`, 'success');
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cite-dataset-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono">
              <Quote className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="text-blue-700 font-semibold">{dataset.accession}</span>
              <span aria-hidden="true">·</span>
              <span>{dataset.format}</span>
              <span aria-hidden="true">·</span>
              <span>{year}</span>
              <span aria-hidden="true">·</span>
              <span>{dataset.license}</span>
            </div>
            <h2 id="cite-dataset-title" className="text-base font-semibold text-slate-900 mt-1 truncate">
              Cite Dataset
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close citation dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {dataset.provenance === 'synthetic-demo' && (
            <div className="bg-amber-50 border border-amber-200 rounded-md p-3 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                This record is labelled <span className="font-mono font-semibold">synthetic-demo</span>. Generated citations explicitly mark it as a synthetic demonstration dataset rather than empirical observations.
              </span>
            </div>
          )}

          {/* Format Switcher & Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-md">
              <button
                type="button"
                onClick={() => {
                  setStyle('bibtex');
                  setCopied(false);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                  style === 'bibtex'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                BibTeX (.bib)
              </button>
              <button
                type="button"
                onClick={() => {
                  setStyle('apa');
                  setCopied(false);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                  style === 'apa'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                APA (7th ed.)
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy Citation'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>{style === 'bibtex' ? 'Download .bib' : 'Download .txt'}</span>
              </button>
            </div>
          </div>

          {/* Generated Citation Output */}
          {style === 'bibtex' ? (
            <pre className="bg-slate-50 border border-slate-200 rounded-md p-4 text-xs font-mono text-slate-800 overflow-x-auto leading-relaxed select-all">
              {bibtexText}
            </pre>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-md p-4 text-sm text-slate-800 leading-relaxed select-all">
              {apaText}
            </div>
          )}

          {/* Metadata Provenance Summary */}
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Lead Author</span>
              <span className="font-medium text-slate-900 truncate">{dataset.authorName}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Institution</span>
              <span className="font-medium text-slate-900 truncate">{dataset.institution}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Persistent Identifier</span>
              <span className="font-mono text-slate-800 truncate">
                {dataset.doi || dataset.accession}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Canonical SHA-256</span>
              <span className="font-mono text-slate-800">{dataset.sha256.slice(0, 16)}…</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
