-- Indexes for the sidebar, thread list and WhatsApp run lookups. Safe to apply more than once.
-- CONCURRENTLY keeps runs writable but cannot run in a transaction: apply with psql -f or stdin, without -1.
-- A failed build leaves an invalid index that IF NOT EXISTS skips. Find one with
--   SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
-- then DROP INDEX CONCURRENTLY it and apply this file again.
-- runs_requester_status is partial so the thread list's source-run lookup, which has no status filter, does not use it.
CREATE INDEX CONCURRENTLY IF NOT EXISTS runs_requester_status ON runs (requester, status) WHERE status IN ('queued', 'inspecting', 'awaiting_approval', 'failed');
CREATE INDEX CONCURRENTLY IF NOT EXISTS runs_repository ON runs (repository, id DESC);
