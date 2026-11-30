import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sessions = new Map();
const random = () => randomBytes(32).toString('hex');
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
async function github(path, token) {
  const response = await fetch('https://api.github.com' + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo' }, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`GitHub request failed (${response.status}). Reconnect if access has expired.`);
  return response.json();
}
async function pages(path, token, key) {
  const items = [];
  for (let page = 1; page <= 100; page++) {
    const data = await github(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, token);
    const batch = key ? data[key] : data;
    if (!Array.isArray(batch)) throw new Error('Unexpected GitHub response.');
    items.push(...batch);
    if (batch.length < 100) return items;
  }
  throw new Error('Too many GitHub results; narrow the app installation.');
}
export async function repositories(token) {
  const installations = await pages('/user/installations', token, 'installations');
  const repos = [];
  for (const installation of installations) {
    const list = await pages(`/user/installations/${installation.id}/repositories`, token, 'repositories');
    repos.push(...list.map(repo => ({ id: repo.id, name: repo.full_name, installation: installation.id })));
  }
  return repos;
}
function html(body) { return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>EniLoo · GitHub</title><style>body{background:#191918;color:#eee;font:16px system-ui;margin:0}main{max-width:720px;margin:9vh auto;padding:24px}a,button{color:#ffad76}button{background:#333;border:1px solid #666;padding:10px;cursor:pointer}select{max-width:100%;padding:10px}section{background:#252524;padding:24px;border-radius:12px}p{line-height:1.5}</style><main><h1>EniLoo</h1><section>${body}</section></main></html>`; }
function cookie(req) { return (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('eniloo='))?.slice(7); }
function setCookie(res, id, secure, age = 28800) { res.setHeader('Set-Cookie', `eniloo=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`); }
async function body(req) {
  let data = '';
  for await (const part of req) { data += part; if (data.length > 4096) throw new Error('Request too large.'); }
  return new URLSearchParams(data);
}
export function createServer(config) {
  const base = new URL(config.baseUrl);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(base.hostname))) throw new Error('BASE_URL must use HTTPS except on localhost.');
  const secure = base.protocol === 'https:';
  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const redirect = url => { res.writeHead(303, { Location: url }); res.end(); };
    const send = (status, text) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html(text)); };
    const url = new URL(req.url, config.baseUrl);
    let id = cookie(req), session = sessions.get(id);
    if (session && session.expires < Date.now()) { sessions.delete(id); session = null; }
    try {
      if (req.method === 'GET' && url.pathname === '/login') {
        if (id) sessions.delete(id);
        id = random(); session = { state: random(), expires: Date.now() + 600000 }; sessions.set(id, session); setCookie(res, id, secure, 600);
        const auth = new URL('https://github.com/login/oauth/authorize');
        auth.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: new URL('/callback', base).href, state: session.state }).toString();
        return redirect(auth.href);
      }
      if (req.method === 'GET' && url.pathname === '/callback') {
        if (!session?.state || !same(session.state, url.searchParams.get('state')) || !url.searchParams.get('code')) return send(400, 'Authorization failed or expired. <a href="/login">Try again</a>.');
        const state = session.state; delete session.state;
        const response = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code: url.searchParams.get('code'), redirect_uri: new URL('/callback', base).href, state }), signal: AbortSignal.timeout(15000) });
        const data = await response.json();
        if (!response.ok || !data.access_token) throw new Error('GitHub authorization failed. Try signing in again.');
        const user = await github('/user', data.access_token);
        sessions.delete(id); id = random(); session = { token: data.access_token, user: user.login, csrf: random(), expires: Date.now() + Math.min((data.expires_in || 28800), 28800) * 1000 }; sessions.set(id, session); setCookie(res, id, secure);
        return redirect('/');
      }
      if (req.method === 'POST') {
        if (!session?.token || req.headers.origin !== base.origin) return send(403, 'Forbidden.');
        const params = await body(req);
        if (!same(params.get('csrf'), session.csrf)) return send(403, 'Forbidden.');
        if (url.pathname === '/logout') { sessions.delete(id); setCookie(res, '', secure, 0); return redirect('/'); }
        if (url.pathname === '/select') {
          const repos = await repositories(session.token);
          const selected = repos.find(repo => String(repo.id) === params.get('repository'));
          if (!selected) return send(403, 'Repository access is unavailable.');
          session.selected = selected; return redirect('/');
        }
        return send(404, 'Not found.');
      }
      if (req.method !== 'GET' || url.pathname !== '/') return send(404, 'Not found.');
      if (!session?.token) return send(200, '<h2>Connect GitHub</h2><p>Sign in to select a repository available to your GitHub App installation.</p><a href="/login">Sign in with GitHub</a>');
      const repos = await repositories(session.token);
      if (session.selected && !repos.some(r => r.id === session.selected.id && r.installation === session.selected.installation)) session.selected = null;
      const options = repos.map(r => `<option value="${r.id}"${session.selected?.id === r.id ? ' selected' : ''}>${escape(r.name)}</option>`).join('');
      return send(200, `<h2>GitHub connection</h2><p>Signed in as ${escape(session.user)}.</p><p><a href="https://github.com/apps/${encodeURIComponent(config.appSlug)}/installations/new">Install or configure the GitHub App</a>, then reload this page.</p>${options ? `<form method="post" action="/select"><input type="hidden" name="csrf" value="${session.csrf}"><label for="repository">Repository</label> <select id="repository" name="repository">${options}</select> <button>Connect repository</button></form>` : '<p>No repositories available. Install the app and grant repository access.</p>'}${session.selected ? `<p>Connected for this session: <strong>${escape(session.selected.name)}</strong></p>` : ''}<p>Repository access is read-only. This connection is not yet linked to the worker.</p><form method="post" action="/logout"><input type="hidden" name="csrf" value="${session.csrf}"><button>Sign out</button></form>`);
    } catch (error) { return send(502, `${escape(error.message)} <a href="/">Return home</a>`); }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = { baseUrl: process.env.BASE_URL, clientId: process.env.GITHUB_CLIENT_ID, clientSecret: process.env.GITHUB_CLIENT_SECRET, appSlug: process.env.GITHUB_APP_SLUG };
  if (Object.values(config).some(x => !x)) throw new Error('Set BASE_URL, GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET and GITHUB_APP_SLUG.');
  createServer(config).listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log(`Listening at ${config.baseUrl}`));
}
