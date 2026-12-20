export function limit(name: string, fallback: number): number {
  const value = process.env[name]?.trim();
  if (!value || !/^\d+$/.test(value)) return fallback;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const defaultThreadTextMaxChars = 16000;

export function threadTextLimit(): number {
  return limit('ENILOO_THREAD_TEXT_MAX_CHARS', defaultThreadTextMaxChars);
}
