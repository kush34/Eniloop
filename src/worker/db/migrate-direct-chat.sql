BEGIN;
ALTER TABLE chats ALTER COLUMN repository DROP NOT NULL;
ALTER TABLE chats ALTER COLUMN repository_id DROP NOT NULL;
ALTER TABLE chats DROP CONSTRAINT IF EXISTS chats_repository_scope;
ALTER TABLE chats ADD CONSTRAINT chats_repository_scope CHECK ((repository IS NULL) = (repository_id IS NULL));
COMMIT;
