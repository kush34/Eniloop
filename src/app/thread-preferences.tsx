'use client';

import { useEffect, useRef, useState } from 'react';
import { SettingsGroup, SettingsRow } from '../components/ui';
import { showActionToast } from './completion-notifications';
import { threadVersionMatches, type ThreadDisposition as Disposition } from '../lib/threads';

type Presets = { evening: string; morning: string; hours: number };
const defaults: Presets = { evening: '18:00', morning: '09:00', hours: 1 };
const settingsKey = 'eniloo-snooze-presets';
const stateKey = 'eniloo-thread-dispositions';
const emptyDispositions: Record<string, Disposition> = {};
let shared: Record<string, Disposition> = {};
let csrfToken: string | undefined;
let listeners = 0;
let poll: ReturnType<typeof setInterval> | undefined;
let refresh: Promise<void> | undefined;
let revision = 0;
let writes: Promise<void> = Promise.resolve();
const changed = () => window.dispatchEvent(new Event('thread-preferences'));
async function refreshShared() {
  if (refresh) return refresh;
  const started = revision;
  refresh = (async () => {
    const response = await fetch('/api/thread-dispositions', { cache: 'no-store' });
    if (response.status === 401) { csrfToken = undefined; shared = {}; changed(); return; }
    if (!response.ok) throw new Error('Shared thread preferences are unavailable.');
    let data = await response.json() as { dispositions: Record<string, Disposition>; csrf?: string; owner: string };
    // Import only entries belonging to this account, without overwriting newer shared state.
    const local = read<Record<string, Disposition>>(stateKey, emptyDispositions);
    const migrated: string[] = [];
    if (data.csrf && local && typeof local === 'object' && !Array.isArray(local)) {
      for (const [key, disposition] of Object.entries(local)) {
        if (!key.startsWith(`${data.owner}:`)) continue;
        const sharedKey = key.replace(/^[^:]+:[^:]+:(remote:)/, '$1');
        const result = await fetch('/api/thread-dispositions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: data.csrf, key: sharedKey, disposition, ifAbsent: true }) });
        if (result.ok) migrated.push(key);
      }
    }
    if (migrated.length) {
      const latest = await fetch('/api/thread-dispositions', { cache: 'no-store' });
      if (!latest.ok) throw new Error('Shared thread preferences are unavailable.');
      data = await latest.json() as typeof data;
      try {
        const remaining = read<Record<string, Disposition>>(stateKey, emptyDispositions);
        for (const key of migrated) if (JSON.stringify(remaining[key]) === JSON.stringify(local[key])) delete remaining[key];
        localStorage.setItem(stateKey, JSON.stringify(remaining));
      } catch { /* Retry migration if browser storage is unavailable. */ }
    }
    if (started === revision) { shared = data.dispositions; csrfToken = data.csrf; changed(); }
  })().finally(() => { refresh = undefined; });
  return refresh;
}
function updateShared(key: string, disposition: Disposition) {
  const write = writes.then(async () => {
    if (!csrfToken) await refreshShared();
    if (!csrfToken) throw new Error('Sign in to sync thread preferences.');
    const response = await fetch('/api/thread-dispositions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csrf: csrfToken, key, disposition }) });
    if (!response.ok) throw new Error('Shared thread preferences are unavailable.');
    revision++; shared = { ...shared, [key]: disposition }; changed();
  });
  writes = write.catch(() => {});
  return write;
}
function read<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; } }
function save(key: string, value: unknown) { localStorage.setItem(key, JSON.stringify(value)); window.dispatchEvent(new Event('thread-preferences')); }
function useStored<T>(key: string, fallback: T) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    const update = () => setValue(read(key, fallback));
    update(); window.addEventListener('thread-preferences', update); window.addEventListener('storage', update);
    return () => { window.removeEventListener('thread-preferences', update); window.removeEventListener('storage', update); };
  }, [key, fallback]);
  return value;
}
export function useDispositions() {
  const local = useStored<Record<string, Disposition>>(stateKey, emptyDispositions);
  const [remote, setRemote] = useState(shared);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const update = () => setRemote(shared);
    window.addEventListener('thread-preferences', update);
    if (++listeners === 1) { void refreshShared().catch(() => {}); poll = setInterval(() => { void refreshShared().catch(() => {}); }, 15000); }
    return () => { window.removeEventListener('thread-preferences', update); if (--listeners === 0 && poll) { clearInterval(poll); poll = undefined; } };
  }, []);
  useEffect(() => { setNow(Date.now()); const timer = window.setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  return { values: { ...local, ...remote }, now };
}
function nextTime(value: string) {
  const [hours, minutes] = value.split(':').map(Number);
  const date = new Date(); date.setHours(hours, minutes, 0, 0);
  if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  return date.getTime();
}
export function ThreadActions({ id, legacyId, naturallySettled, version, settleChildren = [], needsChildSettlement = false, compact = false }: { id: string; legacyId?: string; naturallySettled: boolean; version?: string; settleChildren?: { id: string; version?: string }[]; needsChildSettlement?: boolean; compact?: boolean }) {
  const { values, now } = useDispositions();
  const presets = useStored<Presets>(settingsKey, defaults);
  const saved = values[id] ?? (legacyId ? values[legacyId] : undefined);
  const disposition = !threadVersionMatches(saved?.version, version) && !saved?.until ? undefined : saved;
  const [custom, setCustom] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const failed = () => setError('Unable to save shared thread state. Check the connection and database migration.');
  // Undo restores the dispositions that were in place before the toast fired, including "no explicit preference".
  function restore(entries: { id: string; disposition: Disposition }[]) {
    void (async () => { for (const entry of entries) await updateShared(entry.id, entry.disposition); })().then(() => setError('')).catch(failed);
  }
  function update(value: Disposition, after?: { title: string; ids: string[] }) {
    const previous = (after?.ids ?? [id]).map(key => ({ id: key, disposition: values[key] ?? (key === id && legacyId ? values[legacyId] : undefined) ?? {} }));
    void (async () => { if (value.settled === true) for (const child of settleChildren) await updateShared(child.id, { settled: true, version: child.version }); await updateShared(id, { ...value, version }); })().then(() => {
      setError('');
      if (after) showActionToast(after.title, `thread-action-${id}`, { label: 'Undo', onClick: () => restore(previous) });
    }).catch(failed);
  }
  function snooze(until: number) { if (!Number.isFinite(until) || until <= Date.now()) { setError('Choose a future date and time.'); return; } update({ until }, { title: `Snoozed until ${new Date(until).toLocaleString()}`, ids: [id] }); dialog.current?.close(); }
  const snoozed = !!disposition?.until && disposition.until > now;
  const settled = (disposition?.settled ?? naturallySettled) && !needsChildSettlement;
  if (compact) return <div className="thread-card-actions">
    {snoozed ? <button type="button" title="Wake thread" aria-label="Wake thread" onClick={() => update({}, { title: 'Thread woken', ids: [id] })}>◷</button> : <button type="button" title="Snooze thread" aria-label="Snooze thread" onClick={() => dialog.current?.showModal()}><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></button>}
    <button type="button" title={settled ? 'Reopen thread' : 'Settle thread'} onClick={() => settled ? update({ settled: false }, { title: 'Thread reopened', ids: [id] }) : update({ settled: true }, { title: 'Thread settled', ids: [id, ...settleChildren.map(child => child.id)] })}><span aria-hidden="true">✓</span> {settled ? 'Reopen' : 'Settle'}</button>
    <dialog ref={dialog} className="thread-snooze-dialog" onClick={event => event.stopPropagation()}><div className="snooze-dialog-heading"><strong>Snooze thread</strong><button type="button" aria-label="Close" onClick={() => dialog.current?.close()}>×</button></div><div className="snooze-dialog-options">
      <button type="button" onClick={() => snooze(Date.now() + presets.hours * 3600000)}>For {presets.hours} {presets.hours === 1 ? 'hour' : 'hours'}</button><button type="button" onClick={() => snooze(nextTime(presets.evening))}>Next {presets.evening}</button><button type="button" onClick={() => snooze(nextTime(presets.morning))}>Next {presets.morning}</button>
      <label>Choose date and time<input type="datetime-local" value={custom} onChange={event => setCustom(event.target.value)}/></label><button type="button" onClick={() => snooze(new Date(custom).getTime())}>Snooze until selected time</button>{error && <p role="alert">{error}</p>}
    </div></dialog>{error && <span role="alert" className="thread-card-error">{error}</span>}
  </div>;
  return <div className="thread-disposition">
    <div className="thread-action-buttons"><button type="button" className="secondary" onClick={() => settled ? update({ settled: false }, { title: 'Thread reopened', ids: [id] }) : update({ settled: true }, { title: 'Thread settled', ids: [id, ...settleChildren.map(child => child.id)] })}>{settled ? 'Reopen thread' : 'Settle thread'}</button>
    {snoozed ? <button type="button" className="secondary" onClick={() => update({}, { title: 'Thread woken', ids: [id] })}>Wake thread</button> : <details><summary className="button secondary">Snooze</summary><div className="snooze-menu">
      <button type="button" onClick={() => snooze(Date.now() + presets.hours * 3600000)}>For {presets.hours} {presets.hours === 1 ? 'hour' : 'hours'}</button>
      <button type="button" onClick={() => snooze(nextTime(presets.evening))}>Next {presets.evening}</button><button type="button" onClick={() => snooze(nextTime(presets.morning))}>Next {presets.morning}</button>
      <label>Choose date and time <input type="datetime-local" value={custom} onChange={event => setCustom(event.target.value)}/></label><button type="button" onClick={() => snooze(new Date(custom).getTime())}>Snooze until selected time</button>
    </div></details>}</div>
    {snoozed && <p>Snoozed until {new Date(disposition.until!).toLocaleString()}</p>}{error && <p role="alert">{error}</p>}
  </div>;
}
export function SnoozeSettings() {
  const presets = useStored<Presets>(settingsKey, defaults);
  const [error, setError] = useState('');
  function update(value: Presets) { try { save(settingsKey, value); setError(''); } catch { setError('Unable to save preferences in this browser.'); } }
  return <SettingsGroup title="Snooze" description="Default times for snoozing a thread, in your local time.">
    <SettingsRow label="This evening" htmlFor="snooze-evening"><input id="snooze-evening" type="time" value={presets.evening} onChange={event => { if (event.target.value) update({ ...presets, evening: event.target.value }); }}/></SettingsRow>
    <SettingsRow label="Tomorrow morning" htmlFor="snooze-morning"><input id="snooze-morning" type="time" value={presets.morning} onChange={event => { if (event.target.value) update({ ...presets, morning: event.target.value }); }}/></SettingsRow>
    <SettingsRow label="Later today" htmlFor="snooze-hours"><input id="snooze-hours" type="number" min="1" max="168" value={presets.hours} onChange={event => {
      const hours = Number(event.target.value);
      if (Number.isInteger(hours) && hours >= 1 && hours <= 168) update({ ...presets, hours });
    }}/>hours from now</SettingsRow>
    {error && <p className="settings-error" role="alert">{error}</p>}
  </SettingsGroup>;
}
