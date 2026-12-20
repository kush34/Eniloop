import { withPostHogConfig } from '@posthog/nextjs-config';
import { readFileSync } from 'node:fs';

const nextConfig = {
  // Keep production builds from overwriting the running development server.
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  // Keep recently visited dynamic pages in the browser for quick navigation.
  experimental: { staleTimes: { dynamic: 30, static: 30 } },
  // PostHog API paths end with a slash; let the /ingest proxy forward them without a redirect.
  skipTrailingSlashRedirect: true,
  // CI runs the ESLint CLI, which applies the project's lint baseline.
  eslint: { ignoreDuringBuilds: true },
  outputFileTracingIncludes: Object.fromEntries([
    '/api/worker',
    '/api/worker/resume',
    '/api/runs',
    '/api/runs/retry',
    '/api/webhooks/github',
    '/api/webhooks/tasks',
    '/api/webhooks/posthog',
  ].map(route => [route, ['./.worker/**/*']])),
};

const posthog = JSON.parse(readFileSync(new URL('./posthog.json', import.meta.url), 'utf8'));
const release = process.env.VERCEL_GIT_COMMIT_SHA || process.env.NEXT_PUBLIC_ENILOOP_RELEASE;

export default process.env.HOG_PERSONAL_API_KEY
  ? withPostHogConfig(nextConfig, {
    host: posthog.host,
    projectId: String(posthog.projectId),
    sourcemaps: { releaseName: 'Eniloop', releaseVersion: release, deleteAfterUpload: true },
  })
  : nextConfig;
