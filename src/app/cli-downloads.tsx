'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import type { DownloadDay } from './api/cli/downloads/route';
import styles from './cli-downloads.module.css';

const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const numberFormat = new Intl.NumberFormat('en-US');
const axisFormat = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

function DownloadsChart({ days }: { days: DownloadDay[] }) {
  const total = days.reduce((sum, day) => sum + day.downloads, 0);
  const peak = Math.max(...days.map(day => day.downloads));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, peak / 2)));
  const step = Math.ceil(peak / (2 * magnitude)) * magnitude || 1;
  const scale = step * 2;
  const dates = [days[0], days[Math.floor(days.length / 2)], days[days.length - 1]];

  return <figure className={styles.chart}>
    <figcaption className={styles.summary}>
      <strong>{numberFormat.format(total)}</strong>
      <span>downloads in the last 30 days</span>
    </figcaption>
    <div className={styles.plot}>
      <div className={styles.axis} aria-hidden="true">
        {[scale, step, 0].map(tick => <span key={tick}>{axisFormat.format(tick)}</span>)}
      </div>
      <div className={styles.series}>
        <div className={styles.grid} aria-hidden="true"><i/><i/><i/></div>
        <ol className={styles.bars} aria-label="Daily downloads">
          {days.map(({ day, downloads }) => {
            const label = `${dateFormat.format(new Date(day))}: ${numberFormat.format(downloads)} ${downloads === 1 ? 'download' : 'downloads'}`;
            return <li key={day} title={label}>
              <span className="sr-only">{label}</span>
              <span className={styles.bar} style={{ height: `${downloads / scale * 100}%` }} aria-hidden="true"/>
            </li>;
          })}
        </ol>
      </div>
      <div className={styles.dates} aria-hidden="true">
        {dates.map(({ day }) => <time dateTime={day} key={day}>{dateFormat.format(new Date(day))}</time>)}
      </div>
    </div>
  </figure>;
}

export function CliDownloads() {
  const [days, setDays] = useState<DownloadDay[] | null>();

  useEffect(() => {
    const controller = new AbortController();
    async function loadDownloads() {
      try {
        const response = await fetch('/api/cli/downloads', { signal: controller.signal });
        if (!response.ok) throw new Error('Download stats are unavailable');
        const data: DownloadDay[] = await response.json();
        if (!controller.signal.aborted) setDays(data);
      } catch {
        if (!controller.signal.aborted) setDays(null);
      }
    }
    void loadDownloads();
    return () => controller.abort();
  }, []);

  return <section className={styles.card} aria-labelledby="cli-downloads-title">
    <header className={styles.heading}>
      <Download size={19} aria-hidden="true"/>
      <h2 id="cli-downloads-title">CLI downloads</h2>
      <a href="https://www.npmjs.com/package/eniloop" aria-label="View eniloop on npm">npm</a>
    </header>
    {days ? <DownloadsChart days={days}/> : <p className={styles.status} role="status">
      {days === null ? 'Download stats are unavailable right now.' : 'Loading download stats…'}
    </p>}
  </section>;
}
