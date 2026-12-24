-- Which editor wrote the draft last: an id the editor makes up when it opens
-- (drafts.ts). A save from another editor, a stale page or a second browser,
-- is told apart from the same editor sending its own save again after a lost
-- answer. NULL for drafts written before this column.

ALTER TABLE drafts ADD COLUMN writer TEXT;
