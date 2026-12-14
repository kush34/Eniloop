import { SIEClient } from '@superlinked/sie-sdk';
import { interactiveSession } from './interactive.ts';

const model = process.argv[2];
const base = process.env.SIE_BASE_URL?.trim();
if (!base || !model) throw new Error('SIE_BASE_URL and SIE_CODE_MODEL are required.');
const client = new SIEClient(base, { apiKey: process.env.SIE_API_KEY, timeoutMs: 60000, waitForCapacity: false });
await interactiveSession(client, model);
