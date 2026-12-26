// Audio attached to a tab: uploaded files, stored by content hash in the blob
// store like tab files, and YouTube videos. Each source has a label and its
// sync points (#lib/player/sync.ts). An uploaded file is stored only when its
// first bytes show an audio format browsers play; its media type comes from
// those bytes, never from the upload. A removed file goes to the archive
// (archive.ts).

import { AUDIO_FORMATS } from '#lib/extensions.js';
import { tooLargeReason } from '#lib/limits.js';
import { checkSync, readSync, sameSync } from '#lib/player/sync.js';
import type { AudioKind, AudioSource, SyncPoint } from '#lib/types.js';
import { youtubeVideoId } from '#lib/youtube.js';
import { archiveName, archiveUnreferenced, tabFolder, type ArchiveFile } from './archive';
import { blobPath, hashBytes } from './blobs';
import { nextId } from './db';
import type { Library } from './library';
import { now, removeUnreferencedBlobs, storeFile } from './revisions';

export const LABEL_MAX_LENGTH = 100;
/** The label a YouTube video gets when none is given. */
export const YOUTUBE_LABEL = 'YouTube video';
/** The label a file gets when none is given and its name has none either. */
export const FILE_LABEL = 'Audio file';

const ascii = (bytes: Uint8Array, start: number, length: number) =>
	String.fromCharCode(...bytes.subarray(start, start + length));

/** The media type an audio file's first bytes show, or null when they show none of AUDIO_FORMATS. */
export function sniffAudio(bytes: Uint8Array): string | null {
	if (bytes.length < 12) return null;
	if (ascii(bytes, 0, 3) === 'ID3') return 'audio/mpeg';
	if (ascii(bytes, 0, 4) === 'OggS') return 'audio/ogg';
	if (ascii(bytes, 0, 4) === 'fLaC') return 'audio/flac';
	if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WAVE') return 'audio/wav';
	if (ascii(bytes, 4, 4) === 'ftyp') return 'audio/mp4';
	if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
		return 'audio/webm';
	}
	// MPEG frame sync: 11 bits set. Layer bits 00 mean an AAC ADTS frame, else MP3.
	if (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) {
		if ((bytes[1] & 0xf6) === 0xf0) return 'audio/aac';
		if ((bytes[1] & 0x06) !== 0) return 'audio/mpeg';
	}
	return null;
}

/** The extension of each media type sniffAudio gives, for the archive. */
const EXTENSIONS: Record<string, string> = {
	'audio/mpeg': 'mp3',
	'audio/ogg': 'ogg',
	'audio/flac': 'flac',
	'audio/wav': 'wav',
	'audio/mp4': 'm4a',
	'audio/aac': 'aac',
	'audio/webm': 'webm'
};

/** A label as stored: whitespace collapsed, at most LABEL_MAX_LENGTH characters; '' when blank. */
export function cleanLabel(text: string): string {
	return text.replace(/\s+/g, ' ').trim().slice(0, LABEL_MAX_LENGTH).trim();
}

/** A file's label from its name: the name without its extension. */
export function labelFromFilename(filename: string): string {
	const base = filename.split(/[/\\]/).pop() ?? '';
	return cleanLabel(base.replace(/\.[^.]*$/, '')) || FILE_LABEL;
}

interface AudioRow {
	id: number;
	tab_id: number;
	kind: AudioKind;
	label: string;
	hash: string | null;
	size: number | null;
	media_type: string | null;
	video_id: string | null;
	sync: string;
	created_at: string;
}

const COLUMNS = 'id, tab_id, kind, label, hash, size, media_type, video_id, sync, created_at';

function parseJson(json: string): unknown {
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
}

function toAudio(row: AudioRow): AudioSource {
	return {
		id: row.id,
		tabId: row.tab_id,
		kind: row.kind,
		label: row.label,
		mediaType: row.media_type,
		size: row.size,
		videoId: row.video_id,
		sync: readSync(parseJson(row.sync)),
		createdAt: row.created_at
	};
}

/** The columns of a source of kind "file" the archive needs. */
type FileRow = Pick<AudioRow, 'label'> & { hash: string; media_type: string };

/** An attached file as the archive holds it: "audio - <label>.mp3". */
const toArchiveFile = (row: FileRow): ArchiveFile => ({
	name: archiveName(`audio - ${row.label}`, EXTENSIONS[row.media_type]),
	hash: row.hash
});

/** A tab's attached files (not videos) as the archive names them, oldest first. */
export function audioArchiveFiles(library: Library, tabId: number): ArchiveFile[] {
	const rows = library.db
		.prepare(
			`SELECT label, hash, media_type FROM audio_sources WHERE tab_id = ? AND kind = 'file' ORDER BY id`
		)
		.all(tabId) as FileRow[];
	return rows.map(toArchiveFile);
}

function getRow(library: Library, tabId: number, audioId: number): AudioRow | undefined {
	return library.db
		.prepare(`SELECT ${COLUMNS} FROM audio_sources WHERE id = ? AND tab_id = ?`)
		.get(audioId, tabId) as AudioRow | undefined;
}

const tabExists = (library: Library, tabId: number) =>
	library.db.prepare('SELECT 1 FROM tabs WHERE id = ?').get(tabId) !== undefined;

/** A tab's audio sources, in the order they were attached; empty for an unknown tab. */
export function listAudio(library: Library, tabId: number): AudioSource[] {
	const rows = library.db
		.prepare(`SELECT ${COLUMNS} FROM audio_sources WHERE tab_id = ? ORDER BY id`)
		.all(tabId) as AudioRow[];
	return rows.map(toAudio);
}

/** One of the tab's audio sources; null when the tab has none with this id. */
export function getAudio(library: Library, tabId: number, audioId: number): AudioSource | null {
	const row = getRow(library, tabId, audioId);
	return row ? toAudio(row) : null;
}

export type AttachResult =
	| { status: 'attached'; audio: AudioSource }
	| { status: 'not-found' }
	| { status: 'rejected'; code: 'too-large' | 'unsupported' | 'invalid-link'; reason: string };

function insert(
	library: Library,
	tabId: number,
	values: Omit<AudioRow, 'id' | 'tab_id' | 'sync' | 'created_at'>
): AudioSource {
	const row = library.db
		.prepare(
			`INSERT INTO audio_sources (id, tab_id, kind, label, hash, size, media_type, video_id, created_at)
			 VALUES (${nextId('audio_sources')}, @tabId, @kind, @label, @hash, @size, @media_type, @video_id,
			         @createdAt)
			 RETURNING ${COLUMNS}`
		)
		.get({ ...values, tabId, createdAt: now() }) as AudioRow;
	return toAudio(row);
}

/**
 * Attaches an uploaded audio file to a tab. The label defaults to the file's
 * name without its extension. Rejected when the file is empty, larger than the
 * library's limit, or not in one of AUDIO_FORMATS.
 */
export function attachAudioFile(
	library: Library,
	tabId: number,
	bytes: Uint8Array,
	options: { label?: string; filename?: string } = {}
): AttachResult {
	if (!tabExists(library, tabId)) return { status: 'not-found' };
	if (bytes.length > library.maxFileBytes) {
		return { status: 'rejected', code: 'too-large', reason: tooLargeReason(library.maxFileBytes) };
	}
	const mediaType = sniffAudio(bytes);
	if (!mediaType) {
		return {
			status: 'rejected',
			code: 'unsupported',
			reason: `This is not an audio file Tabster can play: use ${AUDIO_FORMATS}.`
		};
	}
	const label = cleanLabel(options.label ?? '') || labelFromFilename(options.filename ?? '');
	const hash = hashBytes(bytes);
	const audio = storeFile(library, { bytes, hash }, () =>
		insert(library, tabId, {
			kind: 'file',
			label,
			hash,
			size: bytes.length,
			media_type: mediaType,
			video_id: null
		})
	);
	return { status: 'attached', audio };
}

/** Attaches a YouTube video, by any of the link shapes youtubeVideoId reads. */
export function attachYouTube(
	library: Library,
	tabId: number,
	link: string,
	label = ''
): AttachResult {
	if (!tabExists(library, tabId)) return { status: 'not-found' };
	const videoId = youtubeVideoId(link);
	if (!videoId) {
		return {
			status: 'rejected',
			code: 'invalid-link',
			reason: 'This is not a link to a YouTube video.'
		};
	}
	const audio = insert(library, tabId, {
		kind: 'youtube',
		label: cleanLabel(label) || YOUTUBE_LABEL,
		hash: null,
		size: null,
		media_type: null,
		video_id: videoId
	});
	return { status: 'attached', audio };
}

export interface AudioPatch {
	label?: string;
	sync?: SyncPoint[];
	/** The list `sync` was made from: refused when another window has changed it since. */
	from?: SyncPoint[];
}

/**
 * Checks a PATCH body: an object with `label` (a non-blank string) and/or `sync`
 * (sync points), and with `sync` maybe `from` (the points it was made from).
 */
export function checkAudioPatch(body: unknown): { patch: AudioPatch } | { error: string } {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) {
		return { error: 'The body must be a JSON object.' };
	}
	const patch: AudioPatch = {};
	for (const [key, value] of Object.entries(body) as [string, unknown][]) {
		if (key === 'label') {
			if (typeof value !== 'string') return { error: 'label must be a string.' };
			const label = cleanLabel(value);
			if (!label) return { error: 'The label cannot be empty.' };
			patch.label = label;
		} else if (key === 'sync') {
			const checked = checkSync(value);
			if ('error' in checked) return checked;
			patch.sync = checked.sync;
		} else if (key === 'from') {
			const checked = checkSync(value);
			if ('error' in checked) return { error: `from: ${checked.error}` };
			patch.from = checked.sync;
		} else {
			return { error: `Unknown field "${key}"; only label and sync can be changed.` };
		}
	}
	if (patch.label === undefined && patch.sync === undefined)
		return { error: 'Nothing to change: send label or sync.' };
	return { patch };
}

export type UpdateResult =
	| { status: 'updated'; audio: AudioSource }
	| { status: 'not-found' }
	/** Nothing changed: `audio` has other sync points than the patch was made from. */
	| { status: 'conflict'; audio: AudioSource };

/** Renames a source and/or replaces its sync points. */
export function updateAudio(
	library: Library,
	tabId: number,
	audioId: number,
	{ label, sync, from }: AudioPatch
): UpdateResult {
	return library.db.transaction((): UpdateResult => {
		const stored = getAudio(library, tabId, audioId);
		if (!stored) return { status: 'not-found' };
		// The points already stored are no conflict: a save sent again because its answer was lost.
		if (sync && from && !sameSync(stored.sync, from) && !sameSync(stored.sync, sync)) {
			return { status: 'conflict', audio: stored };
		}
		const row = library.db
			.prepare(
				`UPDATE audio_sources SET label = coalesce(@label, label), sync = coalesce(@sync, sync)
				 WHERE id = @audioId RETURNING ${COLUMNS}`
			)
			.get({
				audioId,
				label: label ?? null,
				sync: sync ? JSON.stringify(sync) : null
			}) as AudioRow;
		return { status: 'updated', audio: toAudio(row) };
	})();
}

/**
 * Removes a source. Once nothing else uses its file, the file is copied to
 * the tab's archive folder and its blob goes; throws ArchiveError, removing
 * nothing, when that copy fails. False when the tab has no such source.
 */
export function removeAudio(library: Library, tabId: number, audioId: number): boolean {
	const row = getRow(library, tabId, audioId);
	if (!row) return false;
	const folder = tabFolder(library, tabId)!;
	library.db.transaction(() => {
		library.db.prepare('DELETE FROM audio_sources WHERE id = ?').run(audioId);
		if (row.kind === 'file') archiveUnreferenced(library, folder, [toArchiveFile(row as FileRow)]);
	})();
	if (row.hash) removeUnreferencedBlobs(library, [row.hash]);
	return true;
}

/** An attached file's blob, for streaming; null for a YouTube source or no such source. */
export function audioFile(library: Library, tabId: number, audioId: number) {
	const row = getRow(library, tabId, audioId);
	if (!row?.hash || row.size === null || !row.media_type) return null;
	return {
		hash: row.hash,
		path: blobPath(library.blobDir, row.hash),
		size: row.size,
		contentType: row.media_type
	};
}
