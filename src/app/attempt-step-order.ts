'use client';

import { useSyncExternalStore } from 'react';

type StepOrder = 'newest-first' | 'chronological';
const defaultOrder: StepOrder = 'newest-first';
const key = 'eniloo-attempt-step-order';
const changeEvent = 'eniloo-attempt-step-order-change';
let sessionOrder: StepOrder | undefined;

function read(): StepOrder {
  if (sessionOrder) return sessionOrder;
  try { return localStorage.getItem(key) === 'chronological' ? 'chronological' : defaultOrder; }
  catch { return defaultOrder; }
}

function subscribe(callback: () => void) {
  window.addEventListener('storage', callback);
  window.addEventListener(changeEvent, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(changeEvent, callback);
  };
}

export function useAttemptStepOrder() {
  return useSyncExternalStore(subscribe, read, () => defaultOrder);
}

export function setAttemptStepOrder(order: StepOrder) {
  try {
    localStorage.setItem(key, order);
    sessionOrder = undefined;
  } catch {
    sessionOrder = order;
  }
  window.dispatchEvent(new Event(changeEvent));
}
