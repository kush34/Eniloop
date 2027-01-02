import { createHash } from 'node:crypto';
import { cookies } from 'next/headers';
import Script from 'next/script';
import { PostHogPageView, PostHogProvider } from '@posthog/next';
import { ExecutionCacheProvider } from './execution-cache';
import { HomeCacheProvider } from './thread-navigation';
import { Toaster } from '../components/toast';
import { CompletionNotifications } from './completion-notifications';
import { GradientBackdrop } from './gradient-backdrop';
import { posthogProjectToken, posthogUiHost } from '../lib/posthog-config';
import './style.css';
import './redesign.css';
export const metadata = { title: 'Eniloop' };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const openedAt = Date.now();
  const cookieStore = await cookies();
  const saved = cookieStore.get('eniloo-theme')?.value;
  const theme = saved === 'light' || saved === 'dark' ? saved : 'midnight'; // 'system' is resolved before first paint; no cookie or an old 't3' value gets the default
  const session = cookieStore.get('eniloo')?.value;
  const notificationKey = session ? createHash('sha256').update('completion-notifications:').update(session).digest('hex') : undefined;
  const clientOptions = {
    api_host: '/ingest',
    ui_host: posthogUiHost(),
    capture_exceptions: true,
    // Keep PostHog extensions out of the body while React hydrates the theme script.
    external_scripts_inject_target: 'head' as const,
  };
  // Seabird loads once from the root layout (it is not remounted on client navigation) and only when configured.
  const seabirdId = process.env.SEA_BIRD_DATA_WEBSITE_ID;
  // "system" is resolved in the browser by the script below, before first paint.
  return <html lang="en" data-theme={theme} suppressHydrationWarning><head><link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin=""/><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap"/></head><body><script dangerouslySetInnerHTML={{ __html: `try { var t = document.cookie.match(/(?:^|; )eniloo-theme=([^;]*)/); if (t && t[1] === 'system') document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (_) {} try { var m = localStorage.getItem('eniloo-sidebar'); var c = document.cookie.match(/(?:^|; )eniloo-sidebar=([^;]*)/); if (['full','collapsed','hidden','hover'].includes(m) && m !== (c ? c[1] : 'full')) document.documentElement.classList.add('sidebar-pending'); } catch (_) {}` }}/><GradientBackdrop/><PostHogProvider projectToken={posthogProjectToken()} clientOptions={clientOptions}><PostHogPageView captureRouteTemplate/><HomeCacheProvider><ExecutionCacheProvider>{children}</ExecutionCacheProvider></HomeCacheProvider><Toaster/>{notificationKey && <CompletionNotifications key={notificationKey} sessionKey={notificationKey} openedAt={openedAt}/>}</PostHogProvider>{seabirdId && <Script data-website-id={seabirdId} src="https://tryseabird.com/js/script.js" strategy="afterInteractive"/>}</body></html>;
}
