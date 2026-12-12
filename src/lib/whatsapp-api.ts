export type WhatsAppConfig = { apiVersion: string; phoneNumberId: string; accessToken: string };
export type WhatsAppBody =
  | { type: 'text'; text: { body: string } }
  | { type: 'interactive'; interactive: { type: 'list'; body: { text: string }; action: { button: string; sections: { title: string; rows: { id: string; title: string; description: string }[] }[] } } }
  | { type: 'template'; template: { name: string; language: { code: string }; components: { type: 'body'; parameters: { type: 'text'; text: string }[] }[] } };

/** Send through Meta's Cloud API; callers choose a template for business-initiated notifications. */
export async function sendWhatsApp(config: WhatsAppConfig, to: string, message: WhatsAppBody, request: typeof fetch = fetch): Promise<string> {
  if (!/^v\d{1,2}\.0$/.test(config.apiVersion) || !/^\d+$/.test(config.phoneNumberId) || !config.accessToken || !/^[1-9]\d{4,14}$/.test(to)) throw new Error('Invalid WhatsApp configuration or recipient.');
  const response = await request(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, ...message }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`WhatsApp message delivery failed (HTTP ${response.status}).`);
  const body: unknown = await response.json();
  const data = body as { messages?: { id?: unknown }[] };
  const id = data?.messages?.[0]?.id;
  if (typeof id !== 'string' || !id) throw new Error('WhatsApp returned an invalid message receipt.');
  return id;
}
