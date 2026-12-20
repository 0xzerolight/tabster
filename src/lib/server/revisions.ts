// Revisions: each is one stored file of a tab. A tab's current revision is the
// one the player loads, and its tracks fill the `tracks` table. Revisions can
// be restored (copied as the newest) and deleted, never the last one; a
// deleted revision's file goes to the archive (archive.ts). Whenever another
// revision becomes the current one, the sync points of the tab's audio move
// to its bars (sync-remap.ts).

import type { Revision, RevisionSource, ScoreFormat, Track } from '#lib/types.js';
import { archiveUnreferenced, revisionName, tabFolder, unreferencedHashes } from './archive';
import { deleteBlob, hashBytes, readBlob, writeBlob } from './blobs';
import type { Db } from './db';
import type { Library } from './library';
import { checkSize, parseScore, readMetadata, readTracks, type ScoreMetadata } from './score';
import { followBars } from './sync-remap';

export interface RevisionRow {
	id: number;
	tab_id: number;
	number: number;
	hash: string;
	size: number;
	format: ScoreFormat;
	source: RevisionSource;
	note: string;
	tempo: number;
	bar_count: number;
	created_at: string;
}

export const REVISION_COLUMNS =
	'id, tab_id, number, hash, size, format, source, note, tempo, bar_count, created_at';

export function toRevision(row: RevisionRow): Revision {
	return {
		id: row.id,
		tabId: row.tab_id,
		number: row.number,
		hash: row.hash,
		size: row.size,
		format: row.format,
		source: row.source,
		note: row.note,
		tempo: row.tempo,
		barCount: row.bar_count,
		createdAt: row.created_at
	};
}

export interface TrackRow {
	tab_id: number;
	position: number;
	name: string;
	instrument: number;
	is_percussion: 0 | 1;
	string_count: number;
	tuning: string;
	tuning_name: string | null;
	capo: number;
}

export function toTrack(row: TrackRow): Track {
	return {
		position: row.position,
		name: row.name,
		instrument: row.instrument,
		isPercussion: row.is_percussion === 1,
		stringCount: row.string_count,
		tuning: row.tuning === '' ? [] : row.tuning.split(' '),
		tuningName: row.tuning_name,
		capo: row.capo
	};
}

export const now = () => new Date().toISOString();

/** A file that alphaTab has read, ready to be stored as a revision. */
export interface ParsedFile {
	bytes: Uint8Array;
	hash: string;
	format: ScoreFormat;
	metadata: ScoreMetadata;
}

/** Checks the size, then parses. Throws ScoreRejectedError for a file that cannot be stored. */
export function parseFile(
	library: Library,
	bytes: Uint8Array,
	hash = hashBytes(bytes)
): ParsedFile {
	checkSize(bytes, library.maxFileBytes);
	const { score, format } = parseScore(bytes);
	return { bytes, hash, format, metadata: readMetadata(score) };
}

/**
 * Removes the blob files of these hashes that nothing references any more:
 * no revision of any tab and no attached audio.
 */
export function removeUnreferencedBlobs(library: Library, hashes: Iterable<string>): void {
	for (const hash of unreferencedHashes(library, hashes)) deleteBlob(library.blobDir, hash);
}

/**
 * Writes the file's blob, then runs `write` in a transaction. If the
 * transaction fails, a blob this call created is removed again.
 */
export function storeFile<T>(
	library: Library,
	file: Pick<ParsedFile, 'bytes' | 'hash'>,
	write: () => T
): T {
	writeBlob(library.blobDir, file.hash, file.bytes);
	try {
		return library.db.transaction(write)();
	} catch (error) {
		removeUnreferencedBlobs(library, [file.hash]);
		throw error;
	}
}

export function replaceTracks(db: Db, tabId: number, tracks: Track[]): void {
	db.prepare('DELETE FROM tracks WHERE tab_id = ?').run(tabId);
	const insert = db.prepare(
		`INSERT INTO tracks (tab_id, position, name, instrument, is_percussion, string_count, tuning, tuning_name, capo)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
	);
	for (const track of tracks) {
		insert.run(
			tabId,
			track.position,
			track.name,
			track.instrument,
			track.isPercussion ? 1 : 0,
			track.stringCount,
			track.tuning.join(' '),
			track.tuningName,
			track.capo
		);
	}
}

/** The file of the tab's current revision, by its hash; null for a tab without one yet. */
function currentHash(db: Db, tabId: number): string | null {
	const hash = db
		.prepare(
			`SELECT revisions.hash FROM tabs JOIN revisions ON revisions.id = tabs.current_revision_id
			 WHERE tabs.id = ?`
		)
		.pluck()
		.get(tabId) as string | undefined;
	return hash ?? null;
}

/**
 * Inserts the next revision of a tab and makes it the current one, tracks
 * included; the audio's sync points move to its bars. Runs inside the
 * caller's transaction, with the file's blob already written.
 */
export function insertRevision(
	library: Library,
	tabId: number,
	file: ParsedFile,
	source: RevisionSource,
	note: string,
	createdAt = now()
): Revision {
	const { db } = library;
	const before = currentHash(db, tabId);
	// Numbers are never reused, even after the newest revision was deleted.
	const next = db
		.prepare(
			`UPDATE tabs SET last_revision_number = last_revision_number + 1 WHERE id = ?
			 RETURNING last_revision_number`
		)
		.pluck()
		.get(tabId) as number;
	const row = db
		.prepare(
			`INSERT INTO revisions (tab_id, number, hash, size, format, source, note, tempo, bar_count, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 RETURNING ${REVISION_COLUMNS}`
		)
		.get(
			tabId,
			next,
			file.hash,
			file.bytes.length,
			file.format,
			source,
			note,
			file.metadata.tempo,
			file.metadata.barCount,
			createdAt
		) as RevisionRow;
	db.prepare('UPDATE tabs SET current_revision_id = ?, updated_at = ? WHERE id = ?').run(
		row.id,
		createdAt,
		tabId
	);
	replaceTracks(db, tabId, file.metadata.tracks);
	if (before) followBars(library, tabId, before, file.hash);
	return toRevision(row);
}

export interface AddRevisionOptions {
	source: RevisionSource;
	note?: string;
}

/**
 * Stores the bytes as the tab's next revision and makes it current. Returns
 * null when the tab does not exist; throws ScoreRejectedError when the file is
 * empty, too large or unreadable. Bytes identical to an earlier revision are
 * allowed (a restore is exactly that) and share its blob.
 */
export function addRevision(
	library: Library,
	tabId: number,
	bytes: Uint8Array,
	options: AddRevisionOptions
): Revision | null {
	if (!library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId)) return null;
	const file = parseFile(library, bytes);
	return storeFile(library, file, () =>
		insertRevision(library, tabId, file, options.source, options.note?.trim() ?? '')
	);
}

/** A tab's revisions, newest first; empty when the tab does not exist. */
export function listRevisions(library: Library, tabId: number): Revision[] {
	const rows = library.db
		.prepare(`SELECT ${REVISION_COLUMNS} FROM revisions WHERE tab_id = ? ORDER BY number DESC`)
		.all(tabId) as RevisionRow[];
	return rows.map(toRevision);
}

export function getRevision(library: Library, revisionId: number): Revision | null {
	const row = library.db
		.prepare(`SELECT ${REVISION_COLUMNS} FROM revisions WHERE id = ?`)
		.get(revisionId) as RevisionRow | undefined;
	return row ? toRevision(row) : null;
}

/** The revision's file, or null when there is no such revision. */
export function readRevision(library: Library, revisionId: number): NonSharedBuffer | null {
	const revision = getRevision(library, revisionId);
	return revision ? readBlob(library.blobDir, revision.hash) : null;
}

/**
 * Makes an existing revision of the tab the current one, rebuilds the tracks
 * from its file and moves the audio's sync points to its bars. Returns null
 * when the tab has no such revision.
 */
export function setCurrentRevision(
	library: Library,
	tabId: number,
	revisionId: number
): Revision | null {
	const revision = getRevision(library, revisionId);
	if (!revision || revision.tabId !== tabId) return null;
	const tracks = readTracks(parseScore(readBlob(library.blobDir, revision.hash)).score);
	library.db.transaction(() => {
		const before = currentHash(library.db, tabId);
		library.db
			.prepare('UPDATE tabs SET current_revision_id = ?, updated_at = ? WHERE id = ?')
			.run(revision.id, now(), tabId);
		replaceTracks(library.db, tabId, tracks);
		if (before) followBars(library, tabId, before, revision.hash);
	})();
	return revision;
}

/** A tab's revision by its number, or null. */
export function getRevisionByNumber(
	library: Library,
	tabId: number,
	number: number
): Revision | null {
	const row = library.db
		.prepare(`SELECT ${REVISION_COLUMNS} FROM revisions WHERE tab_id = ? AND number = ?`)
		.get(tabId, number) as RevisionRow | undefined;
	return row ? toRevision(row) : null;
}

/** The note a restored revision gets when none is given. */
export const restoreNote = (number: number) => `Restored from revision ${number}`;

/**
 * Copies an earlier revision as the tab's newest one (source "restore"), which
 * becomes current. The file is the same, so the blob is shared. Returns null
 * when the tab has no revision with that number.
 */
export function restoreRevision(
	library: Library,
	tabId: number,
	number: number,
	note = ''
): Revision | null {
	const revision = getRevisionByNumber(library, tabId, number);
	if (!revision) return null;
	return addRevision(library, tabId, readBlob(library.blobDir, revision.hash), {
		source: 'restore',
		note: note.trim() || restoreNote(number)
	});
}

export type DeleteRevisionResult =
	{ status: 'deleted'; current: Revision } | { status: 'not-found' } | { status: 'only-revision' };

/**
 * Deletes one revision of a tab, never its only one. When it was the current
 * revision, the newest one older than it becomes current (or, failing that,
 * the oldest newer one), and the tracks and sync points follow. When nothing else uses its
 * file, the file is copied to the archive and its blob goes; throws
 * ArchiveError, deleting nothing, when that copy fails. `current` is the tab's
 * current revision afterwards.
 */
export function deleteRevision(
	library: Library,
	tabId: number,
	number: number
): DeleteRevisionResult {
	const { db } = library;
	const revision = getRevisionByNumber(library, tabId, number);
	if (!revision) return { status: 'not-found' };
	const count = db
		.prepare('SELECT count(*) FROM revisions WHERE tab_id = ?')
		.pluck()
		.get(tabId) as number;
	if (count === 1) return { status: 'only-revision' };
	const currentId = db
		.prepare('SELECT current_revision_id FROM tabs WHERE id = ?')
		.pluck()
		.get(tabId) as number;
	const folder = tabFolder(library, tabId)!;
	let current = getRevision(library, currentId)!;
	let tracks: Track[] | null = null;
	if (currentId === revision.id) {
		const row = db
			.prepare(
				`SELECT ${REVISION_COLUMNS} FROM revisions WHERE tab_id = ? AND id != ?
				 ORDER BY number < ? DESC, abs(number - ?) LIMIT 1`
			)
			.get(tabId, revision.id, number, number) as RevisionRow;
		current = toRevision(row);
		tracks = readTracks(parseScore(readBlob(library.blobDir, current.hash)).score);
	}
	db.transaction(() => {
		if (tracks) {
			db.prepare('UPDATE tabs SET current_revision_id = ?, updated_at = ? WHERE id = ?').run(
				current.id,
				now(),
				tabId
			);
			replaceTracks(db, tabId, tracks);
			followBars(library, tabId, revision.hash, current.hash);
		}
		db.prepare('DELETE FROM revisions WHERE id = ?').run(revision.id);
		archiveUnreferenced(library, folder, [
			{ name: revisionName(revision.number, revision.format), hash: revision.hash }
		]);
	})();
	removeUnreferencedBlobs(library, [revision.hash]);
	return { status: 'deleted', current };
}
