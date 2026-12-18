import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { posthogHost, posthogProjectToken, posthogUiHost } from './posthog-config.ts';

test('resolves PostHog settings from canonical or legacy variables', t => {
  const previous = { ...process.env };
  t.after(() => { for (const key of ['NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN', 'POSTHOG_PROJECT_TOKEN', 'NEXT_PUBLIC_POSTHOG_KEY', 'NEXT_PUBLIC_POSTHOG_HOST', 'POSTHOG_INGEST_HOST']) {
    if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
  } });
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;
  delete process.env.NEXT_PUBLIC_POSTHOG_HOST;
  process.env.POSTHOG_PROJECT_TOKEN = 'phc_legacy';
  process.env.POSTHOG_INGEST_HOST = 'https://eu.i.posthog.com';
  assert.equal(posthogProjectToken(), 'phc_legacy');
  assert.equal(posthogHost(), 'https://eu.i.posthog.com');
  assert.equal(posthogUiHost(), 'https://eu.posthog.com');
  process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = ' phc_canonical ';
  process.env.NEXT_PUBLIC_POSTHOG_HOST = 'https://us.i.posthog.com';
  assert.equal(posthogProjectToken(), 'phc_canonical');
  assert.equal(posthogHost(), 'https://us.i.posthog.com');
  assert.equal(posthogUiHost(), 'https://us.posthog.com');
});
