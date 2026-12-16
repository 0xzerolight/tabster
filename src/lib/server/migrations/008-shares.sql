-- Share links: an unguessable token that opens a read-only player for one tab.
-- At most one live link per tab; revoking deletes the row, so the token stops
-- working, and sharing again makes a new one.

CREATE TABLE shares (
	token TEXT PRIMARY KEY,
	tab_id INTEGER NOT NULL UNIQUE REFERENCES tabs (id) ON DELETE CASCADE,
	created_at TEXT NOT NULL
) WITHOUT ROWID;
