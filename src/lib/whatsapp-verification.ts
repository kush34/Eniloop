import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/** Hash the code with a server-held key; never persist the email verification code itself. */
export function verificationDigest(secret: string, phone: string, userId: string, code: string): string {
  if (Buffer.byteLength(secret) < 32 || !/^[1-9]\d{4,14}$/.test(phone) || !/^\d{1,20}$/.test(userId) || !/^\d{8}$/.test(code)) throw new Error('Invalid verification data.');
  return createHmac('sha256', secret).update(JSON.stringify([phone, userId, code])).digest('hex');
}

export function newVerificationCode(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, '0');
}

export function verifyCode(secret: string, phone: string, userId: string, code: string, storedDigest: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(storedDigest) || !/^\d{8}$/.test(code)) return false;
  const expected = Buffer.from(verificationDigest(secret, phone, userId, code), 'hex');
  return timingSafeEqual(expected, Buffer.from(storedDigest, 'hex'));
}
