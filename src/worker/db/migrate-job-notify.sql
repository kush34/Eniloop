-- Safe to run more than once, before or after the matching worker is deployed.
BEGIN;
-- Wake an idle worker when a coding job may have become claimable (see runtime/job-wake.ts). The worker also checks
-- on a timer, so lease expiry needs no trigger. Claims and lease renewals match none of these conditions.
CREATE OR REPLACE FUNCTION notify_job_claimable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('eniloop_jobs', '');
  RETURN NULL;
END $$;
-- New runs, webhooks and child threads.
DROP TRIGGER IF EXISTS jobs_notify_new ON jobs;
CREATE TRIGGER jobs_notify_new AFTER INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION notify_job_claimable();
-- A worker released an unfinished job, for example to hand it to the next worker.
DROP TRIGGER IF EXISTS jobs_notify_released ON jobs;
CREATE TRIGGER jobs_notify_released AFTER UPDATE OF lease_until ON jobs FOR EACH ROW
  WHEN (OLD.lease_until IS NOT NULL AND NEW.lease_until IS NULL AND NEW.finished_at IS NULL) EXECUTE FUNCTION notify_job_claimable();
-- Retries and approvals. Some approvals change only the run.
DROP TRIGGER IF EXISTS runs_notify_queued ON runs;
CREATE TRIGGER runs_notify_queued AFTER UPDATE OF status ON runs FOR EACH ROW
  WHEN (NEW.status = 'queued' AND OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION notify_job_claimable();
COMMIT;
