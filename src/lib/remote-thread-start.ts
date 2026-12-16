export async function startRemoteThread(csrf: string, machineId: string, text: string, model?: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const session = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  const response = await fetch('/api/remote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'command', id: machineId, csrf, command: { type: 'new', session, text, ...(model ? { model } : {}) } }) });
  const data = await response.json() as { error?: string };
  if (!response.ok) throw new Error(data.error || 'Unable to start thread.');
  return session;
}
