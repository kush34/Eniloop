'use client';

import { useEffect, useState } from 'react';
import { showSuccessToast, type ToastAction } from '../components/toast';
import { SettingsGroup, SettingsRow, Toggle } from '../components/ui';
import type { getRunCompletions } from '../lib/runs';
import { pollInterval } from '../lib/view-cache';

const key = 'eniloo-completion-settings';
type Settings = { toast: boolean; sound: boolean };
const defaults: Settings = { toast: true, sound: true };
function readSettings(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return defaults; }
}

let audio: AudioContext | undefined;

async function unlockSound() {
  try {
    audio ??= new AudioContext();
    if (audio.state !== 'running') await audio.resume();
  } catch { /* Audio can be unavailable or blocked by the browser. */ }
}

function playSound() {
  if (audio?.state !== 'running') return;
  try {
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    const endsAt = audio.currentTime + 0.25;
    oscillator.frequency.value = 660;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, endsAt);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(endsAt);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  } catch { /* Audio can be unavailable or blocked by the browser. */ }
}

export function notifyThreadReply(title: string, href: string, id: string) {
  const settings = readSettings();
  if (settings.toast) showSuccessToast(`Reply ready: ${title}`, `thread-reply-${id}`, href);
  if (settings.sound) {
    if (audio?.state === 'running') playSound();
    else void unlockSound().then(playSound);
  }
}

/** Thread actions reuse the completion toast preference so muting notifications also mutes these. */
export function showActionToast(title: string, id: string, action?: ToastAction) {
  if (readSettings().toast) showSuccessToast(title, id, undefined, action);
}

const overlap = 30_000;
const cursorKey = 'eniloo-completion-cursor';
type CompletionCursor = { sessionKey: string; startedAt: number; checkedAt: number; seen: [string, number][] };

export function CompletionNotifications({ sessionKey, openedAt }: { sessionKey: string; openedAt: number }) {
  const [initialOpenedAt] = useState(openedAt);
  useEffect(() => {
    const controller = new AbortController();
    let seen = new Map<string, number>();
    let startedAt = initialOpenedAt;
    let checkedAt = initialOpenedAt;
    try {
      const saved: CompletionCursor | null = JSON.parse(sessionStorage.getItem(cursorKey) ?? 'null');
      if (saved?.sessionKey === sessionKey && Number.isFinite(saved.startedAt) && Number.isFinite(saved.checkedAt)) {
        seen = new Map(saved.seen);
        startedAt = saved.startedAt;
        checkedAt = saved.checkedAt;
      }
    } catch { /* Poll from the page's opening time if storage is unavailable. */ }

    let pending = false;
    let pendingSound = false;
    function saveCursor() {
      try {
        const cursor: CompletionCursor = { sessionKey, startedAt, checkedAt, seen: [...seen] };
        sessionStorage.setItem(cursorKey, JSON.stringify(cursor));
      } catch { /* Keep polling with the in-memory cursor. */ }
    }
    function playPendingSound() {
      if (!pendingSound || controller.signal.aborted || audio?.state !== 'running') return;
      pendingSound = false;
      if (readSettings().sound) playSound();
    }
    async function poll() {
      if (pending || controller.signal.aborted) return;
      pending = true;
      try {
        // Re-read a short window so a worker committing during a poll still gets picked up.
        const since = Math.max(startedAt, checkedAt - overlap);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
        const response = await fetch(`/api/runs/completions?since=${since}`, { cache: 'no-store', signal });
        if (response.status === 401) window.clearInterval(timer);
        if (!response.ok) return;
        const data: Awaited<ReturnType<typeof getRunCompletions>> = await response.json();
        if (controller.signal.aborted) return;
        checkedAt = data.checkedAt;
        const completed = data.runs.filter(run => !seen.has(run.id));
        for (const { id, finishedAt } of completed) seen.set(id, finishedAt);
        for (const [id, finishedAt] of seen) if (finishedAt < checkedAt - overlap) seen.delete(id);
        saveCursor();
        if (!completed.length) return;
        const settings = readSettings();
        if (settings.toast) {
          for (const { id, title } of completed) showSuccessToast(`Completed: ${title}`, `run-completed-${id}`, `/?tab=home&run=${id}`);
        }
        if (settings.sound) {
          pendingSound = true;
          playPendingSound();
        }
      } catch { /* Keep the cursor and retry on the next poll. */ }
      finally { pending = false; }
    }
    function onInteraction() {
      if (audio?.state === 'running') playPendingSound();
      else if (readSettings().sound) void unlockSound().then(playPendingSound);
    }
    function onVisibilityChange() {
      if (document.visibilityState === 'visible') void poll();
    }
    const timer = window.setInterval(poll, pollInterval);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('click', onInteraction, true);
    document.addEventListener('keydown', onInteraction, true);
    saveCursor();
    void poll();
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('click', onInteraction, true);
      document.removeEventListener('keydown', onInteraction, true);
    };
  }, [initialOpenedAt, sessionKey]);
  return null;
}
export function NotificationSettings() {
  const [settings, setSettings] = useState(defaults);
  const [error, setError] = useState('');
  useEffect(() => { setSettings(readSettings()); }, []);
  function update(name: keyof Settings, value: boolean) {
    const next = { ...settings, [name]: value };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setError('Unable to save preferences in this browser.');
      return;
    }
    setSettings(next);
    setError('');
    if (value) {
      showSuccessToast(name === 'toast' ? 'Completion notifications enabled' : 'Completion sound enabled', 'notification-settings');
      if (next.sound) void unlockSound().then(() => { if (readSettings().sound) playSound(); });
    }
  }
  return <SettingsGroup title="Notifications" description="When a run completes, a chat reply arrives, or you settle or snooze a thread while EniLoop is open.">
    <SettingsRow label="Show a toast" description="A small message in the corner with a link to the thread." htmlFor="notify-toast"><Toggle id="notify-toast" label="Show completion toast" checked={settings.toast} onChange={event => update('toast', event.target.checked)}/></SettingsRow>
    <SettingsRow label="Play a sound" description="A short chime after you interact with the app to enable browser audio." htmlFor="notify-sound"><Toggle id="notify-sound" label="Play completion sound" checked={settings.sound} onChange={event => update('sound', event.target.checked)}/></SettingsRow>
    {error && <p className="settings-error" role="alert">{error}</p>}
  </SettingsGroup>;
}
