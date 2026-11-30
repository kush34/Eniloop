import { cookies } from 'next/headers';
import './style.css';
export const metadata = { title: 'EniLoo' };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('eniloo-theme')?.value === 'light' ? 'light' : 'dark';
  return <html lang="en" data-theme={theme}><body>{children}</body></html>;
}
