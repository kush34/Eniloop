'use client';

import { useSyncExternalStore } from 'react';

const key = 'eniloo-developer-mode';
const changeEvent = 'eniloo-developer-mode-change';
let fallback = false;

function read() {
  try { return localStorage.getItem(key) === 'true'; } catch { return fallback; }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changeEvent, callback);
  return () => { window.removeEventListener('storage', callback); window.removeEventListener(changeEvent, callback); };
}

export function useDeveloperMode() {
  return useSyncExternalStore(subscribe, read, () => false);
}

export function setDeveloperMode(enabled: boolean) {
  fallback = enabled;
  try { localStorage.setItem(key, String(enabled)); } catch { /* Keep the preference for this session. */ }
  window.dispatchEvent(new Event(changeEvent));
}
