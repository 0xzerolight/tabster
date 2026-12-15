-- The editor's draft of a tab: at most one per tab, the edited score as a
-- Guitar Pro 7 file, saved while editing and turned into the tab's next
-- revision by "Save revision". Drafts change often, so the file lives in the
-- row rather than in the content-addressed blob store.

CREATE TABLE drafts (
	tab_id INTEGER PRIMARY KEY REFERENCES tabs (id) ON DELETE CASCADE,
	bytes BLOB NOT NULL,
	-- The revision the editing started from; NULL once that revision is gone.
	base_revision_id INTEGER REFERENCES revisions (id) ON DELETE SET NULL,
	updated_at TEXT NOT NULL
);
