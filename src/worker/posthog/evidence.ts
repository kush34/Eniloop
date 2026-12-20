import { postHogProjectUrl, type PostHogConfig } from './issues.ts';

const credentialPrefix = /\b(?:ph[a-z]_|gh[pousr]_|github_pat_|sk-)/i;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const permissionMessage = 'Exception details require a PostHog connector key with query:read access. Update the key in Connectors and try again.';

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function label(value: unknown): string {
  return typeof value === 'string' && /^[\w.$ ()<>:/-]{1,100}$/.test(value) && !credentialPrefix.test(value) ? value : '';
}

function version(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : label(value);
}

function sourcePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 500 || credentialPrefix.test(value)) return '';
  const path = value.split(/[?#]/, 1)[0]!.replaceAll('\\', '/');
  // Preserve repository-relative and bundle paths. Drop URL hosts and machine-specific prefixes.
  const relative = path.match(/(?:^|\/)(src\/|app\/|pages\/|packages\/|\.next\/|_next\/|node_modules\/)([\w./[\]()-]+)$/)?.[0].replace(/^\//, '');
  return relative ?? path.match(/^[\w.-]+\.[\w]+$/)?.[0] ?? '';
}

function location(frame: Record<string, unknown>): string {
  const file = sourcePath(frame.filename ?? frame.source);
  const fn = label(frame.resolved_name ?? frame.function ?? frame.mangled_name);
  const lineNumber = frame.line ?? frame.lineno;
  const columnNumber = frame.column ?? frame.colno;
  const line = typeof lineNumber === 'number' && Number.isSafeInteger(lineNumber) && lineNumber > 0 ? `:${lineNumber}` : '';
  const column = line && typeof columnNumber === 'number' && Number.isSafeInteger(columnNumber) && columnNumber >= 0 ? `:${columnNumber}` : '';
  const position = file || line ? `${file || 'Unknown source'}${line}${column}` : '';
  return [fn, position].filter(Boolean).join(' at ');
}

function records(value: unknown, limit: number): Record<string, unknown>[] {
  if (typeof value === 'string' && value.length <= 250000) {
    try { value = JSON.parse(value); } catch { return []; }
  }
  return Array.isArray(value) ? value.slice(-limit).map(object) : [];
}

function frames(exception: Record<string, unknown>) {
  const value = object(exception.stacktrace).frames;
  return Array.isArray(value) ? value.slice(-16).reverse().map(object) : [];
}

// These SDK checkpoints are fixed app labels. Their arbitrary custom properties are excluded.
const checkpointNames = new Set([
  'Model picker opened', 'Model picker content resized', 'Prompt composer width changed',
  'Chat reply requested', 'Chat reply stream opened',
]);

function checkpoints(value: unknown, occurredAt = NaN): string[] {
  return records(value, 8).flatMap(step => {
    const message = label(step.$message);
    if (!checkpointNames.has(message)) return [];
    const when = typeof step.$timestamp === 'number' ? step.$timestamp
      : typeof step.$timestamp === 'string' ? Date.parse(step.$timestamp) : NaN;
    const age = occurredAt - when;
    if (Number.isFinite(age) && (age < 0 || age > 120000)) return [];
    const details = [
      typeof step.width_px === 'number' && step.width_px >= 0 && step.width_px <= 10000 && `width ${step.width_px}px`,
      typeof step.height_px === 'number' && step.height_px >= 0 && step.height_px <= 10000 && `height ${step.height_px}px`,
      typeof step.http_status === 'number' && Number.isInteger(step.http_status) && step.http_status >= 100 && step.http_status < 600 && `HTTP ${step.http_status}`,
    ].filter(Boolean).join(', ');
    const context = [Number.isFinite(age) && `${Math.round(age / 1000)}s before error`, details].filter(Boolean).join(', ');
    return [context ? `${message} (${context})` : message];
  });
}

function selectOccurrences(rows: unknown[][]): unknown[][] {
  const scored = rows.map(row => {
    const trace = records(row[1], 3);
    const original = trace.some(exception => object(exception.mechanism).synthetic !== true
      && frames(exception).some(frame => location(frame)));
    const steps = checkpoints(row[14], typeof row[0] === 'string' ? Date.parse(row[0]) : NaN);
    const score = (original ? 8 : 0) + (steps.length ? 4 : 0) + (row[3] ? 2 : 0) + (row[7] ? 1 : 0);
    const key = JSON.stringify([row[2], row[3], row[6], row[7], row[8], row[11], row[12], steps,
      trace.map(exception => [exception.type, frames(exception).map(location)])]);
    return { row, key, score };
  }).sort((a, b) => b.score - a.score);
  const unique = new Map<string, unknown[]>();
  for (const { row, key } of scored) {
    if (!unique.has(key)) unique.set(key, row);
    if (unique.size === 3) break;
  }
  return [...unique.values()];
}

function safePage(pathname: unknown): string {
  return typeof pathname === 'string' && /^\/(?:[a-z][a-z-]{0,23}\/){0,3}[a-z-]{0,24}$/i.test(pathname)
    && !credentialPrefix.test(pathname) ? pathname : '';
}

type Query = (query: string) => Promise<Response>;

async function precedingActivity(row: unknown[], query: Query): Promise<string[]> {
  const [timestamp] = row;
  const session = row[13];
  if (typeof session !== 'string' || !uuid.test(session) || typeof timestamp !== 'string') return [];
  const occurredAt = Date.parse(timestamp);
  if (!Number.isFinite(occurredAt)) return [];
  const before = new Date(occurredAt).toISOString().replace('T', ' ').replace('Z', '');
  try {
    const response = await query(`
      SELECT event, properties.$event_type, properties.$pathname,
          dateDiff('second', timestamp, toDateTime64('${before}', 3, 'UTC'))
      FROM events
      WHERE properties.$session_id = '${session}'
        AND timestamp < toDateTime64('${before}', 3, 'UTC')
        AND timestamp >= toDateTime64('${before}', 3, 'UTC') - INTERVAL 2 MINUTE
        AND event IN ('$pageview', '$autocapture')
      ORDER BY timestamp DESC LIMIT 8`);
    if (!response.ok) return [];
    const results = object(await response.json()).results;
    if (!Array.isArray(results)) return [];
    return results.slice(0, 8).reverse().filter(Array.isArray).flatMap(([event, eventType, pathname, seconds]) => {
      const page = safePage(pathname);
      const action = event === '$pageview' ? 'Opened page' : event === '$autocapture' && eventType === 'click' ? 'Clicked on page' : '';
      if (!page || !action || !Number.isInteger(seconds) || seconds < 0 || seconds > 120) return [];
      return [`${seconds}s before error: ${action} ${page}`];
    });
  } catch { return []; }
}

function formatOccurrence(row: unknown[], resolved: Map<string, Record<string, unknown>>, replays: Map<string, string>, activity: string[]): string {
  const [timestamp, list, route, operation, runtime, release, method, browser, os, digest, pathname, browserVersion, osVersion, session, steps, reactComponents] = row;
  const time = typeof timestamp === 'string' && timestamp.length <= 45 ? Date.parse(timestamp) : NaN;
  const routeTemplate = typeof route === 'string' && /^\/[\w/[\]().-]{0,160}$/.test(route) && !credentialPrefix.test(route) ? route : '';
  const page = safePage(pathname);
  const browserLabel = [label(browser), version(browserVersion)].filter(Boolean).join(' ');
  const osLabel = [label(os), version(osVersion)].filter(Boolean).join(' ');
  const replay = typeof session === 'string' ? replays.get(session) : undefined;
  const observedSteps = checkpoints(steps, time);
  const lines = [
    Number.isFinite(time) && `Observed: ${new Date(time).toISOString()}`,
    routeTemplate && `Route: ${[label(method), routeTemplate].filter(Boolean).join(' ')}`,
    !routeTemplate && page && `Page: ${page}`,
    label(operation) && `Operation: ${label(operation)}`,
    label(runtime) && `Runtime: ${label(runtime)}`,
    label(release) && `Release: ${label(release)}`,
    (browserLabel || osLabel) && `Client: ${[browserLabel, osLabel].filter(Boolean).join(' / ')}`,
    label(digest) && `Error reference: ${label(digest)}`,
    replay && `PostHog replay: ${replay}`,
    label(reactComponents) && `React components at capture: ${label(reactComponents)}`,
    ...(activity.length ? ['Recent session activity (observed):', ...activity.map(event => `  - ${event}`)] : []),
    ...(observedSteps.length ? ['Recent checkpoints (observed):', ...observedSteps.map(step => `  - ${step}`)] : []),
  ].filter(Boolean);
  for (const exception of records(list, 3).reverse()) {
    const trace = frames(exception).map(frame => {
      const mapped = typeof frame.raw_id === 'string' ? resolved.get(frame.raw_id) : undefined;
      const source = mapped ?? frame;
      const text = location(source) || location(frame);
      return text && `  ${(source.in_app ?? frame.in_app) === true ? '[IN-APP] ' : ''}at ${text}`;
    }).filter(Boolean);
    const type = label(exception.type);
    const synthetic = object(exception.mechanism).synthetic === true;
    if (type || trace.length) {
      lines.push(type || 'Stack trace');
      if (synthetic) lines.push('Synthetic stack recorded at exception capture.');
      lines.push(...trace);
    }
  }
  return lines.join('\n');
}

/** Fetch only selected diagnostics for one issue. Raw properties and replay contents stay in PostHog. */
export async function fetchPostHogEvidence(config: PostHogConfig, issueId: string, fetcher: typeof fetch = fetch, onPreview?: (evidence: string) => void): Promise<string> {
  if (!uuid.test(issueId)) return 'No exception sample is available for this issue.';
  const base = postHogProjectUrl(config);
  const post = (path: string, body: unknown) => fetcher(new URL(path, base), {
    method: 'POST', headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  const query: Query = query => post('query/', { query: { kind: 'HogQLQuery', query } });
  try {
    const response = await query(`
      SELECT timestamp, properties.$exception_list,
          coalesce(properties.nextjs_route_path, properties.eniloop_route, properties.$route),
          coalesce(properties.eniloop_operation, properties.eniloop_source, properties.nextjs_route_type),
          properties.$lib, coalesce(properties.eniloop_release, nullIf(JSONExtractString(toString(properties.$exception_release), 'version'), ''), properties.$app_version),
          properties.$request_method, coalesce(properties.$browser, properties.eniloop_browser), coalesce(properties.$os, properties.eniloop_os),
          coalesce(properties.nextjs_error_digest, properties.eniloop_digest, properties.digest), properties.$pathname,
          coalesce(toString(properties.$browser_version), properties.eniloop_browser_version),
          toString(properties.$os_version), properties.$session_id, properties.$exception_steps, properties.eniloop_react_components
      FROM events
      WHERE event = '$exception' AND issue_id = toUUID('${issueId}')
      ORDER BY timestamp DESC LIMIT 15`);
    if (response.status === 401 || response.status === 403) return permissionMessage;
    if (!response.ok) return 'PostHog could not load exception details. See the linked PostHog issue.';
    const result = object(await response.json()).results;
    if (!Array.isArray(result)) return 'PostHog did not return exception details. See the linked PostHog issue.';
    const rows = selectOccurrences(result.slice(0, 15).filter(Array.isArray));
    if (onPreview && rows.length) {
      const preview = rows.map(row => formatOccurrence(row, new Map(), new Map(), []).slice(0, 3000)).filter(Boolean).join('\n\n');
      if (preview) onPreview(preview);
    }
    const activities = Promise.all(rows.map(row => precedingActivity(row, query)));
    const rawIds = rows.flatMap(row => records(row[1], 3).flatMap(exception => frames(exception)
      .map(frame => frame.raw_id).filter(id => typeof id === 'string' && /^[\w/-]{1,200}$/.test(id))));
    const sessions = [...new Set(rows.map(row => row[13]).filter((id): id is string => typeof id === 'string' && uuid.test(id)))];
    const replayLookups = Promise.all(sessions.map(async session => {
      try {
        const recording = await fetcher(new URL(`session_recordings/${session}/`, base), {
          headers: { Authorization: `Bearer ${config.apiKey}` }, redirect: 'error', signal: AbortSignal.timeout(4000),
        });
        await recording.body?.cancel();
        if (recording.ok) return [session, new URL(`/project/${config.projectId}/replay/${session}`, base).href] as const;
      } catch { /* Replay access is optional. */ }
      return undefined;
    }));
    const resolved = new Map<string, Record<string, unknown>>();
    if (rawIds.length) {
      try {
        const lookup = await post('error_tracking/stack_frames/batch_get/', { raw_ids: [...new Set(rawIds)] });
        if (lookup.ok) {
          const mapped = object(await lookup.json()).results;
          if (Array.isArray(mapped)) for (const value of mapped) {
            const frame = object(value);
            if (frame.resolved === true && typeof frame.raw_id === 'string') resolved.set(frame.raw_id, object(frame.contents));
          }
        }
      } catch { /* Keep the original frames when symbolication is unavailable. */ }
    }
    const [recordings, timeline] = await Promise.all([replayLookups, activities]);
    const replays = new Map(recordings.filter(entry => entry !== undefined));
    return rows.map((row, index) => formatOccurrence(row, resolved, replays, timeline[index] ?? []).slice(0, 3000)).filter(Boolean).join('\n\n')
      || 'PostHog returned no exception sample for this issue.';
  } catch {
    return 'PostHog could not load exception details. See the linked PostHog issue.';
  }
}
