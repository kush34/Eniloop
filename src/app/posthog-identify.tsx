'use client';

import { useEffect } from 'react';
import { usePostHog } from '@posthog/next';

/** Ties browser events to the signed-in GitHub user, and clears the identity after logout. */
export function PostHogIdentify({ userId, login }: { userId?: string; login?: string }) {
  const posthog = usePostHog();
  useEffect(() => {
    if (!posthog.__loaded) return;
    if (userId) posthog.identify(userId, login ? { github_login: login } : undefined);
    else if (posthog._isIdentified()) posthog.reset();
  }, [posthog, userId, login]);
  return null;
}
