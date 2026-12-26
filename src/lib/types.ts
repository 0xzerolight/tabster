// Shapes shared by the server and the browser: what the API answers and what
// the pages receive. No runtime code, so browser code can import it freely.

/** The file formats alphaTab reads, by the revision's `format` value. */
export type ScoreFormat =
	'gp3' | 'gp4' | 'gp5' | 'gpx' | 'gp' | 'musicxml' | 'mxl' | 'capx' | 'alphatex';

/** Where a revision came from. */
export type RevisionSource = 'upload' | 'edit' | 'restore';

export interface Track {
	/** Index in the score, from 0. */
	position: number;
	/** The track's name, or its instrument's name when the file has none. */
	name: string;
	/** General MIDI program, 0-127. */
	instrument: number;
	isPercussion: boolean;
	/** 0 for percussion and for instruments without strings. */
	stringCount: number;
	/** Note names from the lowest string to the highest, e.g. ["D2", "A2", "D3", "G3", "B3", "E4"]. */
	tuning: string[];
	/** "E Standard", "Drop D", "DADGAD", ...; null when not recognised or no strings. */
	tuningName: string | null;
	capo: number;
}

export interface Revision {
	id: number;
	tabId: number;
	/** 1, 2, 3, ... within its tab. */
	number: number;
	/** SHA-256 of the file, lowercase hex. */
	hash: string;
	/** File size in bytes. */
	size: number;
	format: ScoreFormat;
	source: RevisionSource;
	note: string;
	tempo: number;
	barCount: number;
	/** ISO 8601, UTC. */
	createdAt: string;
}

/** How hard a tab is, as the owner rates it. */
export type Difficulty = 'beginner' | 'intermediate' | 'advanced';

/** The owner's marks on a tab. */
export interface TabMarks {
	/** Null until the owner sets one. */
	difficulty: Difficulty | null;
	favourite: boolean;
	learned: boolean;
}

/** A tab with its current revision and that revision's tracks: `GET /api/tabs/[id]`. */
export interface Tab extends TabMarks {
	id: number;
	title: string;
	artist: string;
	album: string;
	/** ISO 8601, UTC. */
	createdAt: string;
	updatedAt: string;
	revision: Revision;
	revisionCount: number;
	/** The highest revision number given so far, even if deleted: the next one gets the one after it. */
	lastRevisionNumber: number;
	tracks: Track[];
}

export type LibrarySort = 'title' | 'artist' | 'added' | 'opened' | 'difficulty';
export type SortDirection = 'asc' | 'desc';

/** One row of the library table. */
export interface LibraryItem extends TabMarks {
	id: number;
	title: string;
	artist: string;
	album: string;
	createdAt: string;
	trackCount: number;
	/** Distinct instrument families in track order, e.g. ["Guitar", "Bass", "Drums"]. */
	instruments: string[];
	/** Tuning of the first stringed track: its name, or its note letters; null if none. */
	tuning: string | null;
	/** When its player was last opened, while the history remembers it; ISO 8601, UTC. */
	openedAt: string | null;
}

/** A tab in the history (`GET /api/history`). */
export interface HistoryItem extends LibraryItem {
	/** When its player was last opened; ISO 8601, UTC. */
	openedAt: string;
}

/** A playlist without its tabs (`GET /api/playlists`). */
export interface Playlist {
	id: number;
	name: string;
	tabCount: number;
	/** ISO 8601, UTC. */
	createdAt: string;
	updatedAt: string;
	/** With `?tab=<id>`: whether that tab is in the playlist. */
	hasTab?: boolean;
}

/** A playlist and its tabs in order (`GET /api/playlists/[id]`). */
export interface PlaylistDetail extends Playlist {
	items: LibraryItem[];
}

/** Where a tab is in a playlist, for the player's previous and next links. */
export interface PlaylistPosition {
	playlist: { id: number; name: string };
	/** 1-based. */
	position: number;
	count: number;
	previous: { id: number; title: string } | null;
	next: { id: number; title: string } | null;
}

/** What the library's filters offer. */
export interface FilterOptions {
	/** Guitar, bass and drums, then the other instrument families present, by name. */
	instruments: { slug: string; name: string }[];
	/** The tuning names present, A-Z. */
	tunings: string[];
}

export interface LibraryPage {
	items: LibraryItem[];
	/** Tabs matching the search (all tabs without one). */
	total: number;
	/** 1-based, clamped to the last page. */
	page: number;
	pageSize: number;
	pageCount: number;
}

/** `POST /api/tabs` answers one of these for each file. */
export type UploadResult =
	| { status: 'imported'; id: number; title: string; artist: string }
	| { status: 'duplicate'; id: number; title: string; artist: string; reason: string }
	| { status: 'rejected'; reason: string };

/** Body of `PATCH /api/tabs/[id]`: any subset, at least one field. */
export interface TabPatch {
	title?: string;
	artist?: string;
	album?: string;
	/** null clears it. */
	difficulty?: Difficulty | null;
}

/**
 * The editor's unsaved work on a tab (`PUT /api/tabs/[id]/draft`): a Guitar Pro
 * 7 file that becomes the tab's next revision when saved.
 */
export interface Draft {
	tabId: number;
	/** File size in bytes. */
	size: number;
	/** The revision the editing started from; null once that revision is deleted. */
	baseRevisionId: number | null;
	/** That revision's number; null once it is deleted. */
	baseRevisionNumber: number | null;
	/** ISO 8601, UTC. */
	updatedAt: string;
}

/**
 * Which editor changes a draft, and what it takes the tab to be: a change made
 * over something it has not seen is refused with a {@link DraftConflict}. Sent
 * as JSON, in the header DRAFT_WRITER_HEADER or a body's `writer`.
 */
export interface DraftWriter {
	/** The editor's own id, made up when it starts: what it wrote itself it may always replace. */
	id: string;
	/** The tab's current revision, as far as it knows. */
	current: number;
	/** The revision its draft was made from; null when that is deleted. */
	base: number | null;
	/** `updatedAt` of the draft it loaded or was told of; null when it knows none. */
	draft: string | null;
	/**
	 * When it saves its draft: which of its saves this is. Two can be on their way
	 * at once as a page is left, and the later one stays whichever arrives last.
	 */
	save?: number;
}

/** The 409 answer when a tab changed in another window or browser: what it has now. */
export interface DraftConflict {
	message: string;
	/** The tab's current revision. */
	revision: Revision;
	/** The highest revision number the tab has given. */
	lastRevisionNumber: number;
	/** The draft another editor saved; null when the tab has none or the asking editor's own. */
	draft: Draft | null;
}

/** Where a {@link DraftWriter} goes in a draft request. */
export const DRAFT_WRITER_HEADER = 'x-draft-writer';
/** The {@link Draft} whose file an answer holds. */
export const DRAFT_HEADER = 'x-draft';

/** A tab's share link: `/s/<token>` opens a read-only player for it. */
export interface Share {
	token: string;
	/** ISO 8601, UTC. */
	createdAt: string;
}

/**
 * Where a bar starts in an attached audio: the bar (a masterbar index, from 0)
 * on its nth play (`occurrence`, from 0: repeats play a bar again) starts at
 * `time` milliseconds into the audio.
 */
export interface SyncPoint {
	bar: number;
	occurrence: number;
	time: number;
}

export type AudioKind = 'file' | 'youtube';

/** Audio attached to a tab to play it against (`GET /api/tabs/[id]/audio`). */
export interface AudioSource {
	id: number;
	tabId: number;
	kind: AudioKind;
	/** "Original", "Backing track", ... */
	label: string;
	/** A file's media type, from its bytes ("audio/mpeg"); null for YouTube. */
	mediaType: string | null;
	/** A file's size in bytes; null for YouTube. */
	size: number | null;
	/** A YouTube video's id; null for files. */
	videoId: string | null;
	/** Where bars start in this audio, by time; empty: bar 1 at 0:00 and the tab's tempo. */
	sync: SyncPoint[];
	/** ISO 8601, UTC. */
	createdAt: string;
}

/** A file of a folder import that did not become a new tab. */
export interface FolderImportEntry {
	/** Relative to the import folder. */
	path: string;
	status: 'duplicate' | 'rejected';
	reason: string;
	/** The tab a duplicate is already in. */
	id?: number;
}

/** A folder import run on the server (`GET /api/import-folder`). */
export interface FolderImport {
	state: 'scanning' | 'importing' | 'done' | 'failed';
	/** ISO 8601, UTC. */
	startedAt: string;
	finishedAt: string | null;
	/** Tab files found (known once the scan is over). */
	total: number;
	/** Tab files handled so far. */
	done: number;
	imported: number;
	duplicates: number;
	rejected: number;
	/** Other files in the folder, left alone. */
	skipped: number;
	/** The file being imported, relative to the folder. */
	current: string | null;
	/** Why the import stopped, when it failed. */
	error: string | null;
	/** Once finished: the duplicates and rejected files, in folder order. */
	entries?: FolderImportEntry[];
}

/** Error body of the JSON endpoints. */
export interface ApiError {
	message: string;
}
