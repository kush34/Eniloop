import { createSign } from 'node:crypto';
import { dig, type HttpFetch } from './shared.ts';

export async function installationToken(installation: number | string, request: HttpFetch = fetch): Promise<string> {
  const app = process.env.GITHUB_APP_ID, key = process.env.GITHUB_APP_PRIVATE_KEY?.replaceAll('\\n', '\n');
  if (!app || !/^\d+$/.test(app) || !key || !/^\d+$/.test(String(installation))) throw new Error('GitHub App ID or private key is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: now - 60, exp: now + 540, iss: app })}`;
  const sign = createSign('RSA-SHA256');
  sign.update(unsigned);
  const jwt = `${unsigned}.${sign.sign(key, 'base64url')}`;
  const response = await request(`https://api.github.com/app/installations/${installation}/access_tokens`, {
    method: 'POST', headers: { Authorization: `Bearer ${jwt}`, Accept: 'application/vnd.github+json', 'User-Agent': 'EniLoo' }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('Unable to authenticate the GitHub App installation.');
  const token = dig(await response.json(), 'token');
  if (typeof token !== 'string' || !token) throw new Error('Invalid GitHub App token response.');
  return token;
}
