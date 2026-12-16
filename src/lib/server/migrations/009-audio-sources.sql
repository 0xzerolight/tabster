-- Audio to play a tab against: an uploaded file (stored by content hash in
-- blobs/, like tab files) or a YouTube video. Each source has a label and its
-- own sync points, a JSON list of where bars start in that audio (validated
-- in src/lib/player/sync.ts). A blob stays while a revision or a source uses it.

CREATE TABLE audio_sources (
	id INTEGER PRIMARY KEY,
	tab_id INTEGER NOT NULL REFERENCES tabs (id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('file', 'youtube')),
	label TEXT NOT NULL,
	-- A file: its blob's SHA-256, its size and the media type its bytes show.
	hash TEXT,
	size INTEGER,
	media_type TEXT,
	-- A YouTube video: its 11-character id.
	video_id TEXT,
	sync TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(sync)),
	created_at TEXT NOT NULL,
	CHECK (
		kind = 'file' AND hash IS NOT NULL AND size IS NOT NULL AND media_type IS NOT NULL
			AND video_id IS NULL
		OR kind = 'youtube' AND video_id IS NOT NULL AND hash IS NULL AND size IS NULL
			AND media_type IS NULL
	)
);

CREATE INDEX audio_sources_by_tab ON audio_sources (tab_id, id);
CREATE INDEX audio_sources_by_hash ON audio_sources (hash) WHERE hash IS NOT NULL;
