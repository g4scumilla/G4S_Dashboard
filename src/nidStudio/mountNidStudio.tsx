import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './nidStudio.css';
import { NidStudioApp } from './NidStudioApp.tsx';

interface ErrorBoundaryState {
  hasError: boolean;
}

class NidStudioErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('NID Studio BD render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          style={{
            margin: '24px auto',
            maxWidth: '420px',
            padding: '20px 18px',
            borderRadius: '14px',
            border: '1px solid #bfdbfe',
            background: '#ffffff',
            color: '#0f172a',
            textAlign: 'center',
            fontFamily: 'inherit',
          }}
        >
          <h3 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 800 }}>
            Something went wrong loading NID Studio BD
          </h3>
          <p style={{ margin: '0 0 14px', fontSize: '12.5px', color: '#475569' }}>
            Tap reload to restore the educational demo workspace safely.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '9px 18px',
              borderRadius: '10px',
              border: 'none',
              background: '#2563eb',
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Reload App
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

let nidStudioRoot: Root | null = null;

export function mountNidStudioApp(container: HTMLElement | null): void {
  if (!container) return;
  if (!nidStudioRoot) {
    nidStudioRoot = createRoot(container);
  }
  nidStudioRoot.render(
    <React.StrictMode>
      <NidStudioErrorBoundary>
        <NidStudioApp />
      </NidStudioErrorBoundary>
    </React.StrictMode>
  );
}
