-- The ids of tabs and audio sources are never reused. SQLite gives the id of
-- a deleted newest row to the next one, so another device still showing the
-- deleted tab would write to the new one, or keep playing the removed audio's
-- stored copy. Each table's last id is kept here, an insert takes the one
-- after it (db.ts, nextId), and the triggers raise it. (AUTOINCREMENT would
-- need both tables rebuilt under their foreign keys and search index.)

CREATE TABLE last_ids (
	table_name TEXT PRIMARY KEY,
	id INTEGER NOT NULL
) WITHOUT ROWID;

INSERT INTO last_ids (table_name, id) VALUES
	('tabs', (SELECT coalesce(max(id), 0) FROM tabs)),
	('audio_sources', (SELECT coalesce(max(id), 0) FROM audio_sources));

CREATE TRIGGER tabs_last_id AFTER INSERT ON tabs BEGIN
	UPDATE last_ids SET id = max(id, new.id) WHERE table_name = 'tabs';
END;

CREATE TRIGGER audio_sources_last_id AFTER INSERT ON audio_sources BEGIN
	UPDATE last_ids SET id = max(id, new.id) WHERE table_name = 'audio_sources';
END;
