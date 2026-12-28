import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './brimp.css';
import BrimpApp, { type BrimpDevUser, type BrimpPageId } from './BrimpApp.tsx';

export type { BrimpDevUser, BrimpPageId };

interface ErrorBoundaryState {
  hasError: boolean;
}

class BrimpErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('BRIMP render error:', error);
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
            border: '1px solid var(--border-strong, #b7d2c6)',
            background: 'var(--bg-surface, #ffffff)',
            color: 'var(--text-primary, #0f172a)',
            textAlign: 'center',
            fontFamily: 'inherit',
          }}
        >
          <h3 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 800 }}>
            Something went wrong loading this screen
          </h3>
          <p
            style={{
              margin: '0 0 14px',
              fontSize: '12.5px',
              color: 'var(--text-muted, #64748b)',
            }}
          >
            Tap reload to restore your dashboard safely.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              padding: '9px 18px',
              borderRadius: '10px',
              border: 'none',
              background: 'var(--accent-emerald, #059669)',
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

let brimpRoot: Root | null = null;

export function mountBrimpApp(
  container: HTMLElement | null,
  devUser: BrimpDevUser | null = null,
  initialPage: BrimpPageId = 'dashboard-page',
  onPageChange?: (page: BrimpPageId) => void,
  getApiUrl?: () => string
): void {
  if (!container) return;
  if (!brimpRoot) {
    brimpRoot = createRoot(container);
  }
  brimpRoot.render(
    <BrimpErrorBoundary>
      <BrimpApp
        devUser={devUser}
        initialPage={initialPage}
        onPageChange={onPageChange}
        getApiUrl={getApiUrl}
      />
    </BrimpErrorBoundary>
  );
}
