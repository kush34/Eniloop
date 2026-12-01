'use client';

import { useEffect, useRef, useState } from 'react';
import { showSuccessToast } from '../components/toast';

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
  useEffect(() => {
    if (previousScope.current !== scope) { previous.current = null; previousScope.current = scope; }
    const current = Object.fromEntries(runs.map(run => [run.id, run.status]));
    if (previous.current) {
      const completed = runs.filter(run => run.status === 'completed' && ['queued', 'inspecting', 'awaiting_approval'].includes(previous.current?.[run.id] ?? ''));
      if (completed.length) {
        const settings = readSettings();
        if (settings.toast) showSuccessToast(completed.length === 1 ? `Completed: ${completed[0].title}` : `${completed.length} threads completed`, 'thread-completion');
        if (settings.sound) playSound();
      }
    }
    previous.current = current;
  }, [runs, scope]);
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
      if (next.sound) playSound();
    }
  }
  return <section className="settings-section">
    <div className="settings-heading"><h2>Notifications</h2></div>
    <p className="settings-details">While Home is open, notify me when a thread completes.</p>
    <label className="settings-row">
      <span>Show completion toast</span>
      <input type="checkbox" role="switch" className="setting-switch" checked={settings.toast} onChange={event => update('toast', event.target.checked)}/>
    </label>
    <label className="settings-row">
      <span>Play completion sound</span>
      <input type="checkbox" role="switch" className="setting-switch" checked={settings.sound} onChange={event => update('sound', event.target.checked)}/>
    </label>
    {error && <p className="settings-details" role="alert">{error}</p>}
  </section>;
}
