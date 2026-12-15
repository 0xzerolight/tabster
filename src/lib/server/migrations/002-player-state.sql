-- What the player remembers, as JSON documents validated in code
-- (src/lib/player/state.ts), so a new remembered field needs no migration.

-- Per tab: the shown track, speed, pitch and notation.
CREATE TABLE tab_states (
	tab_id INTEGER PRIMARY KEY REFERENCES tabs (id) ON DELETE CASCADE,
	state TEXT NOT NULL CHECK (json_valid(state)),
	updated_at TEXT NOT NULL
);

-- Global preferences by name; "player" holds the player's.
CREATE TABLE preferences (
	name TEXT PRIMARY KEY,
	value TEXT NOT NULL CHECK (json_valid(value)),
	updated_at TEXT NOT NULL
) WITHOUT ROWID;
