import { cookies } from 'next/headers';
import { ExecutionCacheProvider } from './execution-cache';
import { HomeCacheProvider } from './thread-navigation';
import { Toaster } from '../components/toast';
import './style.css';
import './redesign.css';
export const metadata = { title: 'EniLoo' };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('eniloo-theme')?.value === 'light' ? 'light' : 'dark';
  // "system" is resolved in the browser by the script below, before first paint.
  return <html lang="en" data-theme={theme} suppressHydrationWarning><head><link rel="preconnect" href="https://fonts.googleapis.com"/><link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin=""/><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap"/></head><body><script dangerouslySetInnerHTML={{ __html: `try { var t = document.cookie.match(/(?:^|; )eniloo-theme=([^;]*)/); if (t && t[1] === 'system') document.documentElement.dataset.theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (_) {} try { var m = localStorage.getItem('eniloo-sidebar'); var c = document.cookie.match(/(?:^|; )eniloo-sidebar=([^;]*)/); if (['full','collapsed','hidden','hover'].includes(m) && m !== (c ? c[1] : 'full')) document.documentElement.classList.add('sidebar-pending'); } catch (_) {}` }}/><HomeCacheProvider><ExecutionCacheProvider>{children}</ExecutionCacheProvider></HomeCacheProvider><Toaster/></body></html>;
}
