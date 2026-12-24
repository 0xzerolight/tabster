-- The ids of playlists and revisions are never reused either, in the way of
-- migration 011: another device may still show the deleted playlist, or hold a
-- draft made from the deleted revision.

INSERT INTO last_ids (table_name, id) VALUES
	('playlists', (SELECT coalesce(max(id), 0) FROM playlists)),
	('revisions', (SELECT coalesce(max(id), 0) FROM revisions));

CREATE TRIGGER playlists_last_id AFTER INSERT ON playlists BEGIN
	UPDATE last_ids SET id = max(id, new.id) WHERE table_name = 'playlists';
END;

CREATE TRIGGER revisions_last_id AFTER INSERT ON revisions BEGIN
	UPDATE last_ids SET id = max(id, new.id) WHERE table_name = 'revisions';
END;
