// Revisions: each is one stored file of a tab. A tab's current revision is the
// one the player loads, and its tracks fill the `tracks` table.

import type { Revision, RevisionSource, ScoreFormat, Track } from '#lib/types.js';
import { deleteBlob, hashBytes, readBlob, writeBlob } from './blobs';
import type { Db } from './db';
import type { Library } from './library';
import { checkSize, parseScore, readMetadata, readTracks, type ScoreMetadata } from './score';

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

/** Removes the blob files of these hashes that no revision references any more. */
export function removeUnreferencedBlobs(library: Library, hashes: Iterable<string>): void {
	const referenced = library.db.prepare('SELECT 1 FROM revisions WHERE hash = ? LIMIT 1');
	for (const hash of new Set(hashes)) {
		if (!referenced.get(hash)) deleteBlob(library.blobDir, hash);
	}
}

/**
 * Writes the file's blob, then runs `write` in a transaction. If the
 * transaction fails, a blob this call created is removed again.
 */
export function storeFile<T>(library: Library, file: ParsedFile, write: () => T): T {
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

/**
 * Inserts the next revision of a tab and makes it the current one, tracks
 * included. Runs inside the caller's transaction.
 */
export function insertRevision(
	db: Db,
	tabId: number,
	file: ParsedFile,
	source: RevisionSource,
	note: string,
	createdAt = now()
): Revision {
	const { next } = db
		.prepare('SELECT coalesce(max(number), 0) + 1 AS next FROM revisions WHERE tab_id = ?')
		.get(tabId) as { next: number };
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
		insertRevision(library.db, tabId, file, options.source, options.note?.trim() ?? '')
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
 * Makes an existing revision of the tab the current one and rebuilds the
 * tracks from its file. Returns null when the tab has no such revision.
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
		library.db
			.prepare('UPDATE tabs SET current_revision_id = ?, updated_at = ? WHERE id = ?')
			.run(revision.id, now(), tabId);
		replaceTracks(library.db, tabId, tracks);
	})();
	return revision;
}
