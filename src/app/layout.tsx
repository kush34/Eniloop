import { cookies } from 'next/headers';
import { Toaster } from '../components/toast';
import './style.css';
export const metadata = { title: 'EniLoo' };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('eniloo-theme')?.value === 'light' ? 'light' : 'dark';
  return <html lang="en" data-theme={theme}><body><script dangerouslySetInnerHTML={{ __html: `try { var m = localStorage.getItem('eniloo-sidebar'); var c = document.cookie.match(/(?:^|; )eniloo-sidebar=([^;]*)/); if (['full','collapsed','hidden','hover'].includes(m) && m !== (c ? c[1] : 'full')) document.documentElement.classList.add('sidebar-pending'); } catch (_) {}` }}/>{children}<Toaster/></body></html>;
}
