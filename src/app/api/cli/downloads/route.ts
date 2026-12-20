export type DownloadDay = { day: string; downloads: number };

function isDownloadDay(value: unknown): value is DownloadDay {
  if (!value || typeof value !== 'object' || !('day' in value) || !('downloads' in value)) return false;
  return typeof value.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.day)
    && Number.isFinite(Date.parse(value.day))
    && typeof value.downloads === 'number' && Number.isSafeInteger(value.downloads) && value.downloads >= 0;
}

export async function GET() {
  try {
    const response = await fetch('https://api.npmjs.org/downloads/range/last-month/eniloop', {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('npm downloads request failed');

    const data = await response.json() as { downloads?: unknown };
    if (!Array.isArray(data.downloads) || data.downloads.length !== 30 || !data.downloads.every(isDownloadDay)) {
      throw new Error('Invalid npm downloads response');
    }
    return Response.json(data.downloads);
  } catch {
    return Response.json({ error: 'Download stats are unavailable.' }, { status: 502 });
  }
}
