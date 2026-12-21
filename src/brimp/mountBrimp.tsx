import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import './brimp.css';
import BrimpApp from './BrimpApp.tsx';

let brimpRoot: Root | null = null;

export function mountBrimpApp(container: HTMLElement | null): void {
  if (!container) return;
  if (!brimpRoot) {
    brimpRoot = createRoot(container);
  }
  brimpRoot.render(<BrimpApp />);
}
