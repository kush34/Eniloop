import { limit } from '../worker/limits.ts';
import { readFileSync, statSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import type { ChatMessage } from '@superlinked/sie-sdk';

type Part = Exclude<ChatMessage['content'], string | null>[number];
export type Attachment = { name: string; parts: Part[]; size: number };
export const attachmentMaxBytes = () => limit('ENILOO_CLI_ATTACHMENT_MAX_BYTES', 512 * 1024);
export const attachmentSizeLabel = (bytes: number) => bytes % 1024 === 0 ? `${bytes / 1024} KiB` : `${bytes} bytes`;
const media: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo' };

export function readAttachment(path: string): Attachment {
  const file = resolve(path.trim().replace(/^(['"])(.*)\1$/, '$2'));
  const info = statSync(file);
  const maxSize = attachmentMaxBytes();
  if (!info.isFile()) throw new Error('Choose a regular file.');
  if (info.size > maxSize) throw new Error(`Each attachment must be at most ${attachmentSizeLabel(maxSize)}.`);
  const bytes = readFileSync(file);
  if (bytes.length > maxSize) throw new Error(`Each attachment must be at most ${attachmentSizeLabel(maxSize)}.`);
  const name = basename(file), mime = media[extname(file).toLowerCase()];
  const label: Part = { type: 'text', text: `Reference file: ${name}` };
  if (mime) {
    const url = `data:${mime};base64,${bytes.toString('base64')}`;
    return { name, size: bytes.length, parts: [label, mime.startsWith('image/') ? { type: 'image_url', image_url: { url } } : { type: 'video_url', video_url: { url } }] };
  }
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new Error('Unsupported file type. Attach UTF-8 text, an image, or a supported video.'); }
  if (text.includes('\0')) throw new Error('Unsupported file type. Attach UTF-8 text, an image, or a supported video.');
  return { name, size: bytes.length, parts: [{ type: 'text', text: `Reference file: ${name}\n${text}` }] };
}

export function attachmentContent(prompt: string, attachments: Attachment[]): ChatMessage['content'] {
  return attachments.length ? [{ type: 'text', text: prompt }, ...attachments.flatMap(item => item.parts)] : prompt;
}
