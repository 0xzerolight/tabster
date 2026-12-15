-- The library: tabs, their revisions (one file each, stored by content hash),
-- the tracks of each tab's current revision, and a full-text index over the
-- searchable tab fields.

CREATE TABLE tabs (
	id INTEGER PRIMARY KEY,
	title TEXT NOT NULL,
	artist TEXT NOT NULL DEFAULT '',
	album TEXT NOT NULL DEFAULT '',
	-- Set in the same transaction that inserts the tab's first revision.
	current_revision_id INTEGER REFERENCES revisions (id),
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX tabs_by_title ON tabs (title COLLATE NOCASE, id);
CREATE INDEX tabs_by_artist ON tabs (artist COLLATE NOCASE, title COLLATE NOCASE, id);
CREATE INDEX tabs_by_created ON tabs (created_at, id);
CREATE INDEX tabs_by_current_revision ON tabs (current_revision_id);

CREATE TABLE revisions (
	id INTEGER PRIMARY KEY,
	tab_id INTEGER NOT NULL REFERENCES tabs (id) ON DELETE CASCADE,
	-- 1, 2, 3, ... within its tab.
	number INTEGER NOT NULL,
	-- SHA-256 of the file, lowercase hex; the file is blobs/<hash>.
	hash TEXT NOT NULL,
	size INTEGER NOT NULL,
	format TEXT NOT NULL,
	source TEXT NOT NULL CHECK (source IN ('upload', 'edit', 'restore')),
	note TEXT NOT NULL DEFAULT '',
	tempo REAL NOT NULL,
	bar_count INTEGER NOT NULL,
	created_at TEXT NOT NULL,
	UNIQUE (tab_id, number)
);

CREATE INDEX revisions_by_hash ON revisions (hash);

-- Describes the tab's current revision; replaced whenever that changes.
CREATE TABLE tracks (
	tab_id INTEGER NOT NULL REFERENCES tabs (id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	name TEXT NOT NULL,
	-- General MIDI program, 0-127.
	instrument INTEGER NOT NULL,
	is_percussion INTEGER NOT NULL CHECK (is_percussion IN (0, 1)),
	string_count INTEGER NOT NULL,
	-- Note names from the lowest string to the highest, space-separated
	-- ("D2 A2 D3 G3 B3 E4"); empty when the track has no strings.
	tuning TEXT NOT NULL,
	-- "E Standard", "Drop D", ...; NULL when the tuning is not recognised.
	tuning_name TEXT,
	capo INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (tab_id, position)
) WITHOUT ROWID;

CREATE INDEX tracks_by_tuning_name ON tracks (tuning_name);

CREATE VIRTUAL TABLE tabs_fts USING fts5 (
	title,
	artist,
	album,
	content = 'tabs',
	content_rowid = 'id',
	tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TRIGGER tabs_fts_insert AFTER INSERT ON tabs BEGIN
	INSERT INTO tabs_fts (rowid, title, artist, album)
	VALUES (new.id, new.title, new.artist, new.album);
END;

CREATE TRIGGER tabs_fts_delete AFTER DELETE ON tabs BEGIN
	INSERT INTO tabs_fts (tabs_fts, rowid, title, artist, album)
	VALUES ('delete', old.id, old.title, old.artist, old.album);
END;

CREATE TRIGGER tabs_fts_update AFTER UPDATE OF title, artist, album ON tabs BEGIN
	INSERT INTO tabs_fts (tabs_fts, rowid, title, artist, album)
	VALUES ('delete', old.id, old.title, old.artist, old.album);
	INSERT INTO tabs_fts (rowid, title, artist, album)
	VALUES (new.id, new.title, new.artist, new.album);
END;
