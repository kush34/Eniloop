'use client';

import { useEffect, useRef, useState } from 'react';

const key = 'eniloo-completion-settings';
type Settings = { toast: boolean; sound: boolean };
const defaults: Settings = { toast: true, sound: true };
function readSettings(): Settings {
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch { return defaults; }
}
function playSound() {
  try {
    const audio = new AudioContext();
    const oscillator = audio.createOscillator(), gain = audio.createGain();
    oscillator.frequency.value = 660; gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
    oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + 0.25);
    oscillator.onended = () => { void audio.close(); };
  } catch { /* Audio can be unavailable or blocked by the browser. */ }
}
export function CompletionNotifications({ runs, scope }: { runs: { id: string; status: string; title: string }[]; scope: string }) {
  const previous = useRef<Record<string, string> | null>(null);
  const previousScope = useRef(scope);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (previousScope.current !== scope) { previous.current = null; previousScope.current = scope; }
    const current = Object.fromEntries(runs.map(run => [run.id, run.status]));
    if (previous.current) {
      const completed = runs.filter(run => run.status === 'completed' && ['queued', 'inspecting', 'awaiting_approval'].includes(previous.current?.[run.id] ?? ''));
      if (completed.length) {
        const settings = readSettings();
        if (settings.toast) setMessage(completed.length === 1 ? `Completed: ${completed[0].title}` : `${completed.length} threads completed`);
        if (settings.sound) playSound();
      }
    }
    previous.current = current;
  }, [runs, scope]);
  useEffect(() => { if (!message) return; const timer = window.setTimeout(() => setMessage(''), 7000); return () => clearTimeout(timer); }, [message]);
  return message ? <div className="completion-toast" role="status">{message}<button type="button" aria-label="Dismiss notification" onClick={() => setMessage('')}>×</button></div> : null;
}
export function NotificationSettings() {
  const [settings, setSettings] = useState(defaults);
  const [error, setError] = useState('');
  useEffect(() => { setSettings(readSettings()); }, []);
  function update(name: keyof Settings, value: boolean) {
    const next = { ...settings, [name]: value };
    try { localStorage.setItem(key, JSON.stringify(next)); setSettings(next); setError(''); }
    catch { setError('Unable to save preferences in this browser.'); }
  }
  return <section className="sidebar-settings notification-settings"><div className="settings-heading"><h2>Notifications</h2></div><p>While Home is open, notify me when a thread completes.</p><label className="setting-option"><input type="checkbox" checked={settings.toast} onChange={e => update('toast', e.target.checked)}/><span><strong>Show completion toast</strong></span></label><label className="setting-option"><input type="checkbox" checked={settings.sound} onChange={e => update('sound', e.target.checked)}/><span><strong>Play completion sound</strong></span></label>{error && <p role="alert">{error}</p>}</section>;
}
