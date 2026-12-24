import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './brimp.css';
import BrimpApp, { type BrimpDevUser, type BrimpPageId } from './BrimpApp.tsx';

export type { BrimpDevUser, BrimpPageId };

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
    <BrimpApp
      devUser={devUser}
      initialPage={initialPage}
      onPageChange={onPageChange}
      getApiUrl={getApiUrl}
    />
  );
}
