-- Playlists: named, ordered lists of tabs. A tab is in a playlist at most
-- once; `position` orders the entries (gaps allowed: deleting a tab leaves
-- one, and a reorder renumbers the playlist from 0).

CREATE TABLE playlists (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE playlist_tabs (
	playlist_id INTEGER NOT NULL REFERENCES playlists (id) ON DELETE CASCADE,
	tab_id INTEGER NOT NULL REFERENCES tabs (id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	added_at TEXT NOT NULL,
	PRIMARY KEY (playlist_id, tab_id)
) WITHOUT ROWID;

CREATE INDEX playlist_tabs_by_position ON playlist_tabs (playlist_id, position);
CREATE INDEX playlist_tabs_by_tab ON playlist_tabs (tab_id);
