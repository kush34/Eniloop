'use client';

import { useSyncExternalStore } from 'react';

export const homeGradientColors = ['Copper', 'Amber', 'Green', 'Teal', 'Blue', 'Violet', 'Rose'] as const;
type GradientColor = typeof homeGradientColors[number];
type HomeGradientPreference = { enabled: boolean; color: GradientColor; allPages: boolean; intensity: number };

export const defaultHomeGradient: HomeGradientPreference = { enabled: true, color: 'Copper', allPages: false, intensity: 100 };
const key = 'eniloo-home-gradient';
const changeEvent = 'eniloo-home-gradient-change';
const defaultSnapshot = JSON.stringify(defaultHomeGradient);
let fallback = defaultSnapshot;

function readSnapshot() {
  try { return localStorage.getItem(key) ?? defaultSnapshot; } catch { return fallback; }
}

function parse(snapshot: string): HomeGradientPreference {
  try {
    const saved = JSON.parse(snapshot);
    return {
      enabled: saved?.enabled !== false,
      color: homeGradientColors.find(color => color === saved?.color) ?? defaultHomeGradient.color,
      allPages: saved?.allPages === true,
      intensity: Number.isFinite(saved?.intensity) ? Math.min(100, Math.max(0, Math.round(saved.intensity))) : defaultHomeGradient.intensity,
    };
  } catch {
    return defaultHomeGradient;
  }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(changeEvent, callback);
  };
}

export function useHomeGradientPreference() {
  const snapshot = useSyncExternalStore(subscribe, readSnapshot, () => null);
  return snapshot === null ? null : parse(snapshot);
}

export function setHomeGradientPreference(update: Partial<HomeGradientPreference>) {
  fallback = JSON.stringify({ ...parse(readSnapshot()), ...update });
  try { localStorage.setItem(key, fallback); } catch { /* Keep the preference for this session. */ }
  window.dispatchEvent(new Event(changeEvent));
}
