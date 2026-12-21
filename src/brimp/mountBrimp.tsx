import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './brimp.css';
import BrimpApp, { type BrimpDevUser } from './BrimpApp.tsx';

export type { BrimpDevUser };

let brimpRoot: Root | null = null;

export function mountBrimpApp(
  container: HTMLElement | null,
  devUser: BrimpDevUser | null = null
): void {
  if (!container) return;
  if (!brimpRoot) {
    brimpRoot = createRoot(container);
  }
  brimpRoot.render(<BrimpApp devUser={devUser} />);
}
