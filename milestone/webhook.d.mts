export function verifyWebhook(raw: Buffer, signature: string | null, secret: string): boolean;
export function readWebhookBody(request: Request, limit: number): Promise<Buffer>;
