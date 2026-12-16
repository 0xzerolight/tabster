-- Recently opened tabs: one row per tab, moved to the top when it is opened
-- again. `seq` orders them (higher is more recent) without depending on two
-- opens falling in different milliseconds.

CREATE TABLE history (
	tab_id INTEGER PRIMARY KEY REFERENCES tabs (id) ON DELETE CASCADE,
	seq INTEGER NOT NULL,
	opened_at TEXT NOT NULL
);

CREATE INDEX history_by_seq ON history (seq);
