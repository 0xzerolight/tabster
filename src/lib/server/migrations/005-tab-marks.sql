-- What the owner marks on a tab: a difficulty (their own files carry no
-- rating), favourite and learned. The marks are timestamps, NULL when unset,
-- so "My tabs" can list them most recent first. Setting them does not touch
-- updated_at, which follows the tab's metadata and revisions.

ALTER TABLE tabs ADD COLUMN difficulty TEXT
	CHECK (difficulty IN ('beginner', 'intermediate', 'advanced'));
ALTER TABLE tabs ADD COLUMN favourited_at TEXT;
ALTER TABLE tabs ADD COLUMN learned_at TEXT;

CREATE INDEX tabs_by_favourited ON tabs (favourited_at) WHERE favourited_at IS NOT NULL;
CREATE INDEX tabs_by_learned ON tabs (learned_at) WHERE learned_at IS NOT NULL;
