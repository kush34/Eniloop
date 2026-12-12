import nodemailer from 'nodemailer';

type Mailer = { sendMail(message: { from: string; to: string; subject: string; text: string }): Promise<unknown> };

export function smtpConfig(env: Record<string, string | undefined> = process.env) {
  const host = env.SMTP_HOST?.trim(), user = env.SMTP_USER?.trim(), pass = env.SMTP_PASSWORD;
  const from = env.SMTP_FROM?.trim() || user, port = Number(env.SMTP_PORT || '587');
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535 || /[\r\n]/.test(from)) throw new Error('SMTP configuration is incomplete.');
  return { host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass }, from };
}

export async function sendWhatsAppVerificationEmail(to: string, code: string, env: Record<string, string | undefined> = process.env, createMailer: (config: ReturnType<typeof smtpConfig>) => Mailer = config => nodemailer.createTransport(config)) {
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || /[\r\n]/.test(to) || !/^\d{8}$/.test(code)) throw new Error('Invalid verification email.');
  const config = smtpConfig(env);
  await createMailer(config).sendMail({ from: config.from, to, subject: 'Your Eniloop WhatsApp verification code', text: `Your Eniloop verification code is ${code}. Enter it in your WhatsApp conversation. If you did not request this code, ignore this email.` });
}
