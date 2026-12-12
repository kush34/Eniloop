import { verifyWebhook } from '../worker/github/webhook.ts';

export type WhatsAppMessage = { id: string; from: string; text: string };

/** Meta signs the exact raw body, before JSON parsing. */
export function verifyWhatsAppWebhook(raw: Buffer, signature: string | null, appSecret: string): boolean {
  return verifyWebhook(raw, signature, appSecret);
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

/** Ignore status updates, unsupported message types, and other business phone numbers. */
export function whatsAppMessages(payload: unknown, phoneNumberId: string): WhatsAppMessage[] {
  const root = record(payload);
  if (!phoneNumberId || root?.object !== 'whatsapp_business_account' || !Array.isArray(root.entry)) return [];
  const result: WhatsAppMessage[] = [];
  for (const item of root.entry) {
    const changes = record(item)?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const entry = record(change), value = record(entry?.value);
      if (entry?.field !== 'messages' || record(value?.metadata)?.phone_number_id !== phoneNumberId || !Array.isArray(value?.messages)) continue;
      for (const item of value.messages) {
        const message = record(item), text = record(message?.text)?.body;
        if (message?.type !== 'text' || typeof message.id !== 'string' || !message.id || message.id.length > 256 ||
            typeof message.from !== 'string' || !/^[1-9]\d{4,14}$/.test(message.from) ||
            typeof text !== 'string' || !text.trim() || text.length > 4096) continue;
        result.push({ id: message.id, from: message.from, text });
      }
    }
  }
  return result;
}
