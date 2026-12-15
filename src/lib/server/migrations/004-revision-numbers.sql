-- Revision numbers are never reused: a deleted revision's number stays
-- retired, so "revision 3" always means the same file. Each tab counts the
-- numbers it has handed out.

ALTER TABLE tabs ADD COLUMN last_revision_number INTEGER NOT NULL DEFAULT 0;

UPDATE tabs
SET last_revision_number = (SELECT coalesce(max(number), 0) FROM revisions WHERE tab_id = tabs.id);
