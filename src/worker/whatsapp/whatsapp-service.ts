import pg from 'pg';
import { pathToFileURL } from 'node:url';
import {
  createWhatsAppRunNotifications,
  processWhatsAppInbox,
  processWhatsAppOutbox,
  shutdownWhatsAppConnections,
  startWhatsAppConnections,
} from './whatsapp.ts';
import { errorField, errorMessage } from '../runtime/shared.ts';

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function main(): Promise<void> {
  if (process.env.WHATSAPP_ENABLED !== 'true') {
    throw new Error("WHATSAPP_ENABLED must be set to 'true' to start the WhatsApp service.");
  }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required.');
  if (!process.env.CREDENTIAL_ENCRYPTION_KEY) throw new Error('CREDENTIAL_ENCRYPTION_KEY is required.');
  if (!process.env.SIE_BASE_URL || !process.env.SIE_CODE_MODEL) {
    throw new Error('SIE_BASE_URL and SIE_CODE_MODEL are required for WhatsApp conversation replies.');
  }
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  let stopping = false;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });

  try {
    while (!stopping) {
      try {
        await startWhatsAppConnections(pool);
        await processWhatsAppInbox(pool);
        await createWhatsAppRunNotifications(pool);
        await processWhatsAppOutbox(pool);
      } catch (error) {
        if (errorField(error, 'code') !== '42P01') {
          console.error(`WhatsApp service failed: ${errorMessage(error)}`);
        } else {
          console.error('WhatsApp tables are missing. Apply src/worker/db/migrate-whatsapp.sql.');
        }
      }
      await sleep(3000);
    }
  } finally {
    try {
      await shutdownWhatsAppConnections();
    } finally {
      await pool.end();
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
