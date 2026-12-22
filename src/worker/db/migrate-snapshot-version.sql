-- Lets remote control skip snapshots a caller already holds. The database derives the version from the
-- stored snapshot, so it stays correct whichever app version writes it. Apply before deploying the app.
ALTER TABLE remote_machines ADD COLUMN IF NOT EXISTS snapshot_version text GENERATED ALWAYS AS (md5(snapshot::text)) STORED;
