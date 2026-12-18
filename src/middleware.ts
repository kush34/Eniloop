import { postHogMiddleware, withPostHogProxy } from '@posthog/next';
import { posthogHost, posthogProjectToken } from './lib/posthog-config';

const options = { projectToken: posthogProjectToken(), host: posthogHost() };

export default withPostHogProxy(postHogMiddleware({ projectToken: options.projectToken, proxy: { host: options.host } }), options);

export const config = {
  // Vercel services reject Edge output.
  runtime: 'nodejs',
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
