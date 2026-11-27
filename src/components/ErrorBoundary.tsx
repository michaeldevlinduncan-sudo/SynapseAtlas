import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
  detail: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '', detail: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let message = 'An unexpected workspace error occurred.';
    let detail = error.message || 'Unknown error';
    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed && parsed.operationType) {
        message = `Cloud Firestore permission or sync error during ${parsed.operationType.toUpperCase()} on ${parsed.path || 'collection'}.`;
        detail = parsed.error || error.message;
      }
    } catch {
      // Standard runtime error
    }
    return { hasError: true, message, detail };
  }

  handleReset = () => {
    this.setState({ hasError: false, message: '', detail: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex items-center gap-3 text-rose-700 mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-semibold">Workspace Recovery Required</h2>
            </div>
            <p className="text-sm text-slate-700 mb-3">{this.state.message}</p>
            <pre className="text-xs font-mono bg-slate-50 border border-slate-200 rounded p-3 text-slate-600 overflow-x-auto mb-5 whitespace-pre-wrap break-words">
              {this.state.detail}
            </pre>
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
