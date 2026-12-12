export default {
  // Keep production builds from overwriting the running development server.
  distDir: process.env.NODE_ENV === 'development' ? '.next-dev' : '.next',
  // Keep recently visited dynamic pages in the browser for quick navigation.
  experimental: { staleTimes: { dynamic: 30, static: 30 } },
  // CI runs the ESLint CLI, which applies the project's lint baseline.
  eslint: { ignoreDuringBuilds: true },
  outputFileTracingIncludes: Object.fromEntries([
    '/api/worker',
    '/api/worker/resume',
    '/api/runs',
    '/api/runs/retry',
    '/api/webhooks/github',
    '/api/webhooks/tasks',
  ].map(route => [route, ['./.worker/**/*']])),
};
