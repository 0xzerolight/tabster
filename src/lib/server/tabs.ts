// Tabs: import, read, edit, delete, and the library listing with search,
// sorting and paging.

import * as alphaTab from '@coderline/alphatab';
import { blankScore, type NewTabSpec } from '#lib/editor/tracks.js';
import { downloadName } from '#lib/filename.js';
import {
	familyBySlug,
	familyIndex,
	INSTRUMENT_FAMILIES,
	instrumentFamily,
	noteLetter
} from '#lib/music.js';
import { DEFAULT_QUERY, type ListFilters, type ListQuery } from '#lib/query.js';
import { isDifficulty } from '#lib/marks.js';
import type {
	FilterOptions,
	LibraryItem,
	LibraryPage,
	LibrarySort,
	Revision,
	Tab,
	TabMarks,
	TabPatch
} from '#lib/types.js';
import { archiveUnreferenced, revisionName, tabFolder, type ArchiveFile } from './archive';
import { audioArchiveFiles } from './audio';
import { hashBytes, readBlob } from './blobs';
import { nextId, plainText } from './db';
import type { Library } from './library';
import {
	getRevisionByNumber,
	insertRevision,
	now,
	parseFile,
	removeUnreferencedBlobs,
	REVISION_COLUMNS,
	storeTabFile,
	toRevision,
	toTrack,
	type ParsedFile,
	type RevisionRow,
	type TrackRow
} from './revisions';
import { FORMATS, resolveNames, ScoreRejectedError, type RejectionCode } from './score';

interface TabRow {
	id: number;
	title: string;
	artist: string;
	album: string;
	current_revision_id: number;
	created_at: string;
	updated_at: string;
	difficulty: TabMarks['difficulty'];
	favourited_at: string | null;
	learned_at: string | null;
}

/** The marks columns, as `toMarks` reads them. */
const MARK_COLUMNS = 'difficulty, favourited_at, learned_at';

function toMarks(row: Pick<TabRow, 'difficulty' | 'favourited_at' | 'learned_at'>): TabMarks {
	return {
		difficulty: row.difficulty,
		favourite: row.favourited_at !== null,
		learned: row.learned_at !== null
	};
}

export function getTab(library: Library, id: number): Tab | null {
	const { db } = library;
	const tab = db
		.prepare(
			`SELECT id, title, artist, album, current_revision_id, last_revision_number, created_at, updated_at,
			        ${MARK_COLUMNS},
			        (SELECT count(*) FROM revisions WHERE tab_id = tabs.id) AS revision_count
			 FROM tabs WHERE id = ?`
		)
		.get(id) as (TabRow & { last_revision_number: number; revision_count: number }) | undefined;
	if (!tab) return null;
	const revision = db
		.prepare(`SELECT ${REVISION_COLUMNS} FROM revisions WHERE id = ?`)
		.get(tab.current_revision_id) as RevisionRow;
	const tracks = db
		.prepare('SELECT * FROM tracks WHERE tab_id = ? ORDER BY position')
		.all(id) as TrackRow[];
	return {
		id: tab.id,
		title: tab.title,
		artist: tab.artist,
		album: tab.album,
		createdAt: tab.created_at,
		updatedAt: tab.updated_at,
		revision: toRevision(revision),
		revisionCount: tab.revision_count,
		lastRevisionNumber: tab.last_revision_number,
		tracks: tracks.map(toTrack),
		...toMarks(tab)
	};
}

/** The id of the tab that has a revision with this file hash, if any. */
export function findTabByHash(library: Library, hash: string): number | null {
	const row = library.db
		.prepare('SELECT tab_id FROM revisions WHERE hash = ? ORDER BY id LIMIT 1')
		.get(hash) as { tab_id: number } | undefined;
	return row?.tab_id ?? null;
}

export type ImportResult =
	| { status: 'imported'; tab: Tab }
	| { status: 'duplicate'; tab: Tab }
	| { status: 'rejected'; code: RejectionCode; reason: string };

/**
 * Imports an uploaded file as a new tab with revision 1. A file whose bytes are
 * already stored as any revision is a duplicate of that revision's tab and
 * creates nothing; a file alphaTab cannot read is rejected and never stored.
 */
export async function importFile(
	library: Library,
	bytes: Uint8Array,
	filename: string
): Promise<ImportResult> {
	const hash = hashBytes(bytes);
	const duplicate = () => {
		const existing = findTabByHash(library, hash);
		return existing === null
			? null
			: ({ status: 'duplicate', tab: getTab(library, existing)! } as const);
	};
	const stored = duplicate();
	if (stored) return stored;
	let file: ParsedFile;
	try {
		file = await parseFile(library, bytes, hash);
	} catch (error) {
		if (error instanceof ScoreRejectedError) {
			return { status: 'rejected', code: error.code, reason: error.message };
		}
		throw error;
	}
	const { title, artist } = resolveNames(file.metadata, filename);
	return storeTabFile(library, file, (facts) => {
		// The same file may have been imported while this one was read.
		const stored = duplicate();
		if (stored) return stored;
		const createdAt = now();
		const { id } = library.db
			.prepare(
				`INSERT INTO tabs (id, title, artist, album, created_at, updated_at)
				 VALUES (${nextId('tabs')}, ?, ?, ?, ?, ?) RETURNING id`
			)
			.get(title, artist, file.metadata.album, createdAt, createdAt) as { id: number };
		insertRevision(library, facts, id, file, 'upload', '', createdAt);
		return { status: 'imported', tab: getTab(library, id)! };
	});
}

/** The note on a blank tab's first revision. */
export const NEW_TAB_NOTE = 'New tab';

/**
 * Creates a tab from scratch: one track, fretted or drums, with a few empty bars, stored
 * as a Guitar Pro 7 file in its first revision (source "edit": the editor
 * made it). Returns the tab.
 */
export async function createBlankTab(library: Library, spec: NewTabSpec): Promise<Tab> {
	const score = blankScore(spec);
	const bytes = new Uint8Array(new alphaTab.exporter.Gp7Exporter().export(score, null));
	const file = await parseFile(library, bytes);
	return storeTabFile(library, file, (facts) => {
		const createdAt = now();
		const { id } = library.db
			.prepare(
				`INSERT INTO tabs (id, title, artist, album, created_at, updated_at)
				 VALUES (${nextId('tabs')}, ?, ?, '', ?, ?) RETURNING id`
			)
			.get(spec.title.normalize('NFC'), spec.artist.normalize('NFC'), createdAt, createdAt) as {
			id: number;
		};
		insertRevision(library, facts, id, file, 'edit', NEW_TAB_NOTE, createdAt);
		return getTab(library, id)!;
	});
}

export const FIELD_MAX_LENGTH = 500;

/**
 * Checks a PATCH body: an object with at least one of title, artist, album
 * (strings, title not blank) and difficulty (one of the levels, or null to
 * clear it). Returns the trimmed patch or the problem.
 */
export function validatePatch(body: unknown): { patch: TabPatch } | { error: string } {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		return { error: 'The body must be a JSON object.' };
	}
	const patch: TabPatch = {};
	for (const [key, value] of Object.entries(body) as [string, unknown][]) {
		if (key === 'difficulty') {
			if (value !== null && !isDifficulty(value)) {
				return { error: 'difficulty must be beginner, intermediate, advanced or null.' };
			}
			patch.difficulty = value;
			continue;
		}
		if (key !== 'title' && key !== 'artist' && key !== 'album') {
			return {
				error: `Unknown field "${key}"; only title, artist, album and difficulty can be changed.`
			};
		}
		if (typeof value !== 'string') return { error: `${key} must be a string.` };
		const trimmed = value.normalize('NFC').replace(/\s+/g, ' ').trim();
		if (trimmed.length > FIELD_MAX_LENGTH) {
			return { error: `${key} is longer than ${FIELD_MAX_LENGTH} characters.` };
		}
		patch[key] = trimmed;
	}
	if (Object.keys(patch).length === 0)
		return { error: 'Nothing to change: send title, artist, album or difficulty.' };
	if (patch.title === '') return { error: 'The title cannot be empty.' };
	return { patch };
}

/** Applies a validated patch; null when the tab does not exist. */
export function updateTab(library: Library, id: number, patch: TabPatch): Tab | null {
	const fields = (['title', 'artist', 'album', 'difficulty'] as const).filter(
		(key) => patch[key] !== undefined
	);
	const assignments = [...fields.map((key) => `${key} = @${key}`), 'updated_at = @updatedAt'];
	const { changes } = library.db
		.prepare(`UPDATE tabs SET ${assignments.join(', ')} WHERE id = @id`)
		.run({ ...patch, id, updatedAt: now() });
	return changes ? getTab(library, id) : null;
}

/**
 * Deletes a tab, its revisions and its attached audio. Each of their files
 * that nothing else references is copied to the tab's archive folder, then
 * its blob is removed; throws ArchiveError, deleting nothing, when a copy
 * fails. False when the tab does not exist.
 */
export function deleteTab(library: Library, id: number): boolean {
	const { db } = library;
	const folder = tabFolder(library, id);
	if (folder === null) return false;
	const revisions = db
		.prepare('SELECT number, format, hash FROM revisions WHERE tab_id = ? ORDER BY number')
		.all(id) as Pick<RevisionRow, 'number' | 'format' | 'hash'>[];
	const files: ArchiveFile[] = [
		...revisions.map((row) => ({ name: revisionName(row.number, row.format), hash: row.hash })),
		...audioArchiveFiles(library, id)
	];
	db.transaction(() => {
		db.prepare('DELETE FROM tabs WHERE id = ?').run(id);
		archiveUnreferenced(library, folder, files);
	})();
	removeUnreferencedBlobs(
		library,
		files.map((file) => file.hash)
	);
	return true;
}

export interface TabFile {
	revision: Revision;
	bytes: NonSharedBuffer;
	/** "Artist - Title.ext", for Content-Disposition. */
	filename: string;
	contentType: string;
}

/** The current revision's file of a tab; null when the tab does not exist. */
export function getCurrentFile(library: Library, id: number): TabFile | null {
	const tab = getTab(library, id);
	if (!tab) return null;
	const format = FORMATS[tab.revision.format];
	return {
		revision: tab.revision,
		bytes: readBlob(library.blobDir, tab.revision.hash),
		filename: downloadName(tab.title, tab.artist, format.extension),
		contentType: format.contentType
	};
}

/** One revision's file of a tab, by number; null when the tab has no such revision. */
export function getRevisionFile(library: Library, id: number, number: number): TabFile | null {
	const tab = getTab(library, id);
	const revision = tab && getRevisionByNumber(library, id, number);
	if (!tab || !revision) return null;
	const format = FORMATS[revision.format];
	return {
		revision,
		bytes: readBlob(library.blobDir, revision.hash),
		filename: downloadName(`${tab.title} (revision ${number})`, tab.artist, format.extension),
		contentType: format.contentType
	};
}

export function countTabs(library: Library): number {
	return library.db.prepare('SELECT count(*) FROM tabs').pluck().get() as number;
}

export const MAX_PAGE_SIZE = 200;

/** The words of a search as plain text, all of which must be found. */
function searchWords(text: string): string[] {
	return plainText(text)
		.split(/[^\p{L}\p{N}\p{M}]+/u)
		.filter((word) => word !== '');
}

const ORDER_BY: Record<LibrarySort, string> = {
	title: 'plain_text(t.title) {dir}, t.id {dir}',
	// Tabs without an artist come last in both directions.
	artist: "t.artist = '', plain_text(t.artist) {dir}, plain_text(t.title) {dir}, t.id {dir}",
	added: 't.created_at {dir}, t.id {dir}',
	// Tabs the history does not hold (never opened, or long ago) come last in both directions.
	opened:
		'(SELECT seq FROM history WHERE tab_id = t.id) IS NULL, (SELECT seq FROM history WHERE tab_id = t.id) {dir}, t.id {dir}',
	// Tabs without a difficulty come last in both directions.
	difficulty: `t.difficulty IS NULL,
		CASE t.difficulty WHEN 'beginner' THEN 0 WHEN 'intermediate' THEN 1 ELSE 2 END {dir},
		plain_text(t.title), t.id`
};

function summarise(tracks: TrackRow[]): Pick<LibraryItem, 'trackCount' | 'instruments' | 'tuning'> {
	const instruments = [
		...new Set(
			tracks.map((track) =>
				instrumentFamily(track.instrument, track.is_percussion === 1, track.name)
			)
		)
	];
	const stringed = tracks.find((track) => track.is_percussion === 0 && track.string_count > 0);
	const tuning = stringed
		? (stringed.tuning_name ?? stringed.tuning.split(' ').map(noteLetter).join(' '))
		: null;
	return { trackCount: tracks.length, instruments, tuning };
}

/** The columns `toItems` reads, for a query over `tabs t`. */
const ITEM_COLUMNS = `t.id, t.title, t.artist, t.album, t.created_at, t.difficulty, t.favourited_at,
	t.learned_at, (SELECT opened_at FROM history WHERE tab_id = t.id) AS opened_at`;

type ItemRow = Pick<
	TabRow,
	'id' | 'title' | 'artist' | 'album' | 'created_at' | 'difficulty' | 'favourited_at' | 'learned_at'
> & { opened_at: string | null };

/** Library rows for tabs read with ITEM_COLUMNS, in the same order, with their tracks summarised. */
function toItems(library: Library, rows: ItemRow[]): LibraryItem[] {
	const tracks = library.db
		.prepare(
			`SELECT * FROM tracks WHERE tab_id IN (SELECT value FROM json_each(?))
			 ORDER BY tab_id, position`
		)
		.all(JSON.stringify(rows.map((row) => row.id))) as TrackRow[];
	const tracksByTab = Map.groupBy(tracks, (track) => track.tab_id);
	return rows.map((row) => ({
		id: row.id,
		title: row.title,
		artist: row.artist,
		album: row.album,
		createdAt: row.created_at,
		openedAt: row.opened_at,
		...summarise(tracksByTab.get(row.id) ?? []),
		...toMarks(row)
	}));
}

/** Library rows for these tabs, in the order given; ids of missing tabs are skipped. */
export function itemsByIds(library: Library, ids: number[]): LibraryItem[] {
	const rows = library.db
		.prepare(
			`SELECT ${ITEM_COLUMNS} FROM json_each(?) AS j JOIN tabs t ON t.id = j.value ORDER BY j.key`
		)
		.all(JSON.stringify(ids)) as ItemRow[];
	return toItems(library, rows);
}

/** A track `k` that is a singer's: music.ts `isVocals` in SQL. */
const IS_VOCALS = `(k.is_percussion = 0 AND k.instrument NOT BETWEEN 24 AND 39
	AND (k.name LIKE '%vocal%' OR k.name LIKE '%voice%'))`;

/**
 * The WHERE clause and its parameters for a search and filters over `tabs t`.
 * A tab matches an instrument or tuning filter when one of its tracks does,
 * and both when one track has the instrument in the tuning.
 */
function filterClause(
	q: string,
	filters: ListFilters
): { where: string; params: Record<string, string | number> } {
	const conditions: string[] = [];
	const params: Record<string, string | number> = {};
	searchWords(q).forEach((word, index) => {
		conditions.push(
			`instr(plain_text(t.title || ' ' || t.artist || ' ' || t.album), @word${index}) > 0`
		);
		params[`word${index}`] = word;
	});
	const track: string[] = [];
	const family = familyBySlug(filters.instrument);
	if (family?.programs) {
		track.push(
			`k.is_percussion = 0 AND NOT ${IS_VOCALS}
			 AND min(max(k.instrument, 0), 127) BETWEEN @firstProgram AND @lastProgram`
		);
		[params.firstProgram, params.lastProgram] = family.programs;
	} else if (family) {
		track.push(family.slug === 'drums' ? 'k.is_percussion = 1' : IS_VOCALS);
	}
	if (filters.tuning) {
		track.push('k.tuning_name = @tuning COLLATE NOCASE');
		params.tuning = filters.tuning;
	}
	if (track.length) {
		conditions.push(
			`EXISTS (SELECT 1 FROM tracks k WHERE k.tab_id = t.id AND ${track.join(' AND ')})`
		);
	}
	if (filters.difficulty === 'unrated') conditions.push('t.difficulty IS NULL');
	else if (filters.difficulty) {
		conditions.push('t.difficulty = @difficulty');
		params.difficulty = filters.difficulty;
	}
	if (filters.favourites) conditions.push('t.favourited_at IS NOT NULL');
	if (filters.learned === 'yes') conditions.push('t.learned_at IS NOT NULL');
	if (filters.learned === 'no') conditions.push('t.learned_at IS NULL');
	if (filters.artist) {
		conditions.push('t.artist = @artist COLLATE NOCASE');
		params.artist = filters.artist.normalize('NFC');
	}
	return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
}

/** One page of the library, searched, filtered and sorted. */
export function listTabs(library: Library, query: Partial<ListQuery> = {}): LibraryPage {
	const { db } = library;
	const { q, sort, dir, page, pageSize, ...filters } = { ...DEFAULT_QUERY, ...query };
	const { where, params } = filterClause(q, filters);
	const total = db.prepare(`SELECT count(*) FROM tabs t ${where}`).pluck().get(params) as number;
	const size = Math.min(Math.max(1, Math.trunc(pageSize)), MAX_PAGE_SIZE);
	const pageCount = Math.max(1, Math.ceil(total / size));
	const current = Math.min(Math.max(1, Math.trunc(page)), pageCount);
	const direction = dir === 'asc' ? 'ASC' : 'DESC';
	const rows = db
		.prepare(
			`SELECT ${ITEM_COLUMNS} FROM tabs t ${where}
			 ORDER BY ${ORDER_BY[sort].replaceAll('{dir}', direction)}
			 LIMIT @limit OFFSET @offset`
		)
		.all({ ...params, limit: size, offset: (current - 1) * size }) as ItemRow[];
	return {
		items: toItems(library, rows),
		total,
		page: current,
		pageSize: size,
		pageCount
	};
}

/** The families every library offers as filters, present or not. */
const ALWAYS_OFFERED = ['guitar', 'bass', 'drums'];

export function filterOptions(library: Library): FilterOptions {
	const { db } = library;
	const present = new Set(
		(
			db.prepare('SELECT DISTINCT name, instrument, is_percussion FROM tracks').all() as {
				name: string;
				instrument: number;
				is_percussion: 0 | 1;
			}[]
		).map(
			(row) =>
				INSTRUMENT_FAMILIES[familyIndex(row.instrument, row.is_percussion === 1, row.name)].slug
		)
	);
	const others = INSTRUMENT_FAMILIES.filter(
		(family) => present.has(family.slug) && !ALWAYS_OFFERED.includes(family.slug)
	).sort((a, b) => a.name.localeCompare(b.name));
	const instruments = [...ALWAYS_OFFERED.map((slug) => familyBySlug(slug)!), ...others].map(
		({ slug, name }) => ({ slug, name })
	);
	const tunings = db
		.prepare(
			`SELECT DISTINCT tuning_name FROM tracks WHERE tuning_name IS NOT NULL
			 ORDER BY tuning_name COLLATE NOCASE`
		)
		.pluck()
		.all() as string[];
	return { instruments, tunings };
}

/**
 * The tabs made or changed with the editor on this server (a revision of
 * source "edit": a new blank tab or a saved edit), most recently edited first.
 */
export function listEdited(library: Library): LibraryItem[] {
	const ids = library.db
		.prepare(
			`SELECT tab_id FROM revisions WHERE source = 'edit'
			 GROUP BY tab_id ORDER BY max(created_at) DESC, max(id) DESC`
		)
		.pluck()
		.all() as number[];
	return itemsByIds(library, ids);
}
