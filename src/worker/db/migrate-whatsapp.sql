BEGIN;

CREATE TABLE IF NOT EXISTS whatsapp_connections (
  github_user_id text PRIMARY KEY,
  generation integer NOT NULL DEFAULT 0,
  sender_jid text,
  credentials text,
  state text NOT NULL DEFAULT 'disconnected'
    CHECK (state IN ('disconnected', 'linking', 'connected')),
  qr_code text,
  qr_updated_at timestamptz,
  connected_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE whatsapp_connections ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS whatsapp_inbox (
  message_id text NOT NULL,
  github_user_id text NOT NULL,
  remote_jid text NOT NULL,
  message text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  failed_at timestamptz,
  last_error text,
  PRIMARY KEY (github_user_id,message_id)
);
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS available_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS lease_token uuid;
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS lease_until timestamptz;
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS failed_at timestamptz;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='whatsapp_inbox'::regclass AND contype='p'
      AND pg_get_constraintdef(oid)='PRIMARY KEY (github_user_id, message_id)'
  ) THEN
    ALTER TABLE whatsapp_inbox DROP CONSTRAINT IF EXISTS whatsapp_inbox_pkey;
    ALTER TABLE whatsapp_inbox ADD CONSTRAINT whatsapp_inbox_pkey PRIMARY KEY (github_user_id,message_id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS whatsapp_inbox_pending ON whatsapp_inbox (received_at) WHERE processed_at IS NULL;

CREATE TABLE IF NOT EXISTS whatsapp_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  github_user_id text NOT NULL,
  run_id bigint REFERENCES runs(id),
  kind text NOT NULL,
  recipient_jid text NOT NULL,
  message text NOT NULL,
  dedupe_key text,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_token uuid,
  lease_until timestamptz,
  delivered_at timestamptz,
  failed_at timestamptz,
  last_error text
);
ALTER TABLE whatsapp_outbox ADD COLUMN IF NOT EXISTS dedupe_key text;
ALTER TABLE whatsapp_outbox ADD COLUMN IF NOT EXISTS lease_token uuid;
ALTER TABLE whatsapp_outbox ADD COLUMN IF NOT EXISTS lease_until timestamptz;
ALTER TABLE whatsapp_outbox ADD COLUMN IF NOT EXISTS failed_at timestamptz;
UPDATE whatsapp_outbox SET dedupe_key='run:' || github_user_id || ':' || run_id::text || ':' || kind
  WHERE run_id IS NOT NULL;
UPDATE whatsapp_outbox SET dedupe_key='legacy:' || id::text WHERE dedupe_key IS NULL;
ALTER TABLE whatsapp_outbox ALTER COLUMN dedupe_key SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_outbox_dedupe ON whatsapp_outbox (dedupe_key);
CREATE UNIQUE INDEX IF NOT EXISTS whatsapp_outbox_run_dedup
  ON whatsapp_outbox (github_user_id, run_id, kind) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS whatsapp_outbox_pending ON whatsapp_outbox (available_at) WHERE delivered_at IS NULL;

COMMIT;
