-- Guitar Pro keeps a tuning on every singer, violin and flute, and `tracks` has
-- it from files imported before Tabster asked whether the file shows tablature.
-- Only the file tells a singer from a banjo, so the server reads those files
-- again after its start (revisions.ts, `rereadTracks`): the tabs still waiting.

CREATE TABLE tracks_to_read (
	tab_id INTEGER PRIMARY KEY REFERENCES tabs (id) ON DELETE CASCADE
);

-- Guitars and basses (24 to 39) always have their tuning.
INSERT INTO tracks_to_read (tab_id)
SELECT DISTINCT tab_id FROM tracks
WHERE is_percussion = 0 AND tuning != '' AND instrument NOT BETWEEN 24 AND 39;
