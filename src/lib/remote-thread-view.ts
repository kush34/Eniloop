/** Keep following output only while the reader is close to the bottom. */
export function nearThreadBottom(scrollHeight: number, scrollTop: number, clientHeight: number) {
  return scrollHeight - scrollTop - clientHeight <= 64;
}

export function remoteNoticeType(text: string, tool?: string) {
  if (tool || text.startsWith('$ ')) return 'tool';
  if (/compact|thinking/i.test(text)) return 'thinking';
  if (/error|failed|cancelled/i.test(text)) return 'error';
  return 'info';
}
