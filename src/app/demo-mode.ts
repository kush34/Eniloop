'use client';

import { useSyncExternalStore } from 'react';

const key = 'eniloo-demo-mode';
const changeEvent = 'eniloo-demo-mode-change';
let fallback = false;

function read() {
  try { return localStorage.getItem(key) === 'true'; } catch { return fallback; }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changeEvent, callback);
  return () => { window.removeEventListener('storage', callback); window.removeEventListener(changeEvent, callback); };
}

export function useDemoMode() {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function setDemoMode(enabled: boolean) {
  fallback = enabled;
  try { localStorage.setItem(key, String(enabled)); } catch { /* Keep the preference for this session. */ }
  window.dispatchEvent(new Event(changeEvent));
}
