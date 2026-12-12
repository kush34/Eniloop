-- Phone numbers are linked only after proof of access to the account's verified email.
CREATE TABLE IF NOT EXISTS whatsapp_links (
  github_user_id text PRIMARY KEY,
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[1-9][0-9]{4,14}$'),
  model text,
  linked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS whatsapp_verification_challenges (
  phone text PRIMARY KEY CHECK (phone ~ '^[1-9][0-9]{4,14}$'),
  github_user_id text NOT NULL,
  code_digest text NOT NULL CHECK (code_digest ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0)
);

CREATE TABLE IF NOT EXISTS whatsapp_verified_emails (
  email_hash text PRIMARY KEY,
  github_user_id text NOT NULL
);
CREATE INDEX IF NOT EXISTS whatsapp_verified_emails_owner ON whatsapp_verified_emails (github_user_id);
ALTER TABLE whatsapp_links ADD COLUMN IF NOT EXISTS pending_request jsonb;
CREATE TABLE IF NOT EXISTS whatsapp_inbox (
  message_id text PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  phone text NOT NULL,
  body text NOT NULL,
  response jsonb,
  sent_count integer NOT NULL DEFAULT 0,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  completed_at timestamptz,
  last_error text
);
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS sequence bigint GENERATED ALWAYS AS IDENTITY;
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS response jsonb;
ALTER TABLE whatsapp_inbox ADD COLUMN IF NOT EXISTS sent_count integer NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS whatsapp_inbox_pending ON whatsapp_inbox (available_at) WHERE completed_at IS NULL;
CREATE TABLE IF NOT EXISTS whatsapp_notifications (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id bigint NOT NULL REFERENCES runs(id),
  phone text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  lease_token uuid,
  completed_at timestamptz,
  last_error text
);
ALTER TABLE whatsapp_notifications DROP CONSTRAINT IF EXISTS whatsapp_notifications_run_id_status_key;
CREATE INDEX IF NOT EXISTS whatsapp_notifications_pending ON whatsapp_notifications (available_at) WHERE completed_at IS NULL;
CREATE OR REPLACE FUNCTION whatsapp_queue_run_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('completed', 'failed', 'stopped') AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO whatsapp_notifications (run_id, phone, status)
    SELECT NEW.id, phone, NEW.status FROM whatsapp_links WHERE github_user_id=NEW.requester;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS whatsapp_run_notification ON runs;
CREATE TRIGGER whatsapp_run_notification AFTER UPDATE OF status ON runs FOR EACH ROW EXECUTE FUNCTION whatsapp_queue_run_notification();
