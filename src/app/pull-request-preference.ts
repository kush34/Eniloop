'use client';

import { useSyncExternalStore } from 'react';

const key = 'eniloo-create-pull-request';
const changeEvent = 'eniloo-create-pull-request-change';
let fallback = true;

function read() {
  try { return localStorage.getItem(key) !== 'false'; } catch { return fallback; }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changeEvent, callback);
  return () => { window.removeEventListener('storage', callback); window.removeEventListener(changeEvent, callback); };
}

export function usePullRequestPreference() {
  return useSyncExternalStore(subscribe, read, () => true);
}

export function setPullRequestPreference(enabled: boolean) {
  fallback = enabled;
  try { localStorage.setItem(key, String(enabled)); } catch { /* Keep the preference for this session. */ }
  window.dispatchEvent(new Event(changeEvent));
}
