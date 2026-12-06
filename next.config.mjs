export default {
  // CI runs the ESLint CLI, which applies the project's lint baseline.
  eslint: { ignoreDuringBuilds: true },
  outputFileTracingIncludes: Object.fromEntries([
    '/api/worker',
    '/api/worker/resume',
    '/api/runs',
    '/api/runs/retry',
    '/api/webhooks/github',
    '/api/webhooks/tasks',
  ].map(route => [route, ['./worker-git-runtime/**/*']])),
};
