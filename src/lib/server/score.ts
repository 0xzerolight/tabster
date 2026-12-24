// Reads tab files with alphaTab and extracts the metadata the library keeps.
// The server parses only in its worker thread: use score-thread.ts there.

import * as alphaTab from '@coderline/alphatab';
import { tooLargeReason } from '#lib/limits.js';
import { instrumentName, tuningName, tuningNoteName } from '#lib/music.js';
import { isFretted } from '#lib/tunings.js';
import type { ScoreFormat, Track } from '#lib/types.js';

// ScoreLoader logs every importer that fails on a file; a rejected upload is
// reported to the uploader instead.
alphaTab.Logger.logLevel = alphaTab.LogLevel.None;

export type Score = alphaTab.model.Score;

export type RejectionCode = 'empty' | 'too-large' | 'unreadable';

/** A file that cannot become a revision; `message` is the reason shown to the user. */
export class ScoreRejectedError extends Error {
	readonly code: RejectionCode;

	constructor(code: RejectionCode, message: string) {
		super(message);
		this.name = 'ScoreRejectedError';
		this.code = code;
	}
}

export interface FormatInfo {
	label: string;
	extension: string;
	contentType: string;
}

export const FORMATS: Record<ScoreFormat, FormatInfo> = {
	gp3: { label: 'Guitar Pro 3', extension: 'gp3', contentType: 'application/x-guitar-pro' },
	gp4: { label: 'Guitar Pro 4', extension: 'gp4', contentType: 'application/x-guitar-pro' },
	gp5: { label: 'Guitar Pro 5', extension: 'gp5', contentType: 'application/x-guitar-pro' },
	gpx: { label: 'Guitar Pro 6', extension: 'gpx', contentType: 'application/x-guitar-pro' },
	gp: { label: 'Guitar Pro 7', extension: 'gp', contentType: 'application/x-guitar-pro' },
	musicxml: {
		label: 'MusicXML',
		extension: 'musicxml',
		contentType: 'application/vnd.recordare.musicxml+xml'
	},
	mxl: {
		label: 'MusicXML (compressed)',
		extension: 'mxl',
		contentType: 'application/vnd.recordare.musicxml'
	},
	capx: { label: 'Capella', extension: 'capx', contentType: 'application/octet-stream' },
	alphatex: {
		label: 'alphaTex',
		extension: 'alphatex',
		contentType: 'text/plain; charset=utf-8'
	}
};

const UNREADABLE = 'Not a file alphaTab can read (Guitar Pro 3-8, MusicXML, Capella or alphaTex).';

/** Throws when the bytes are empty or above the limit; parsing is not attempted. */
export function checkSize(bytes: Uint8Array, maxBytes: number): void {
	if (bytes.length === 0) throw new ScoreRejectedError('empty', 'The file is empty.');
	if (bytes.length > maxBytes) throw new ScoreRejectedError('too-large', tooLargeReason(maxBytes));
}

/** The bytes as text when they are UTF-8 without NUL characters; null for binary data. */
function asText(bytes: Uint8Array): string | null {
	let text: string;
	try {
		text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
	return text.includes('\0') ? null : text;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
	return String.fromCharCode(...bytes.subarray(start, start + length));
}

function containsAscii(bytes: Uint8Array, needle: string): boolean {
	return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(
		needle,
		0,
		'latin1'
	);
}

/**
 * The format of a binary or XML file, from its signature; null when it has
 * none alphaTab knows. alphaTab's last-resort alphaTex importer decodes any
 * bytes leniently and can turn binary junk into an empty score, so a file
 * without a signature is not a tab.
 */
function detectBinaryFormat(bytes: Uint8Array): ScoreFormat | null {
	if (ascii(bytes, 0, 4) === 'PK\x03\x04') {
		if (containsAscii(bytes, 'score.gpif')) return 'gp';
		if (containsAscii(bytes, 'META-INF/container.xml')) return 'mxl';
		if (containsAscii(bytes, 'score.xml')) return 'capx';
		return null;
	}
	const head = ascii(bytes, 0, 4);
	if (head === 'BCFZ' || head === 'BCFS') return 'gpx';
	const version = /^FICHIER GUITAR PRO [vL]([345])/.exec(ascii(bytes, 1, 30));
	if (version) return `gp${version[1]}` as ScoreFormat;
	const utf16 =
		(bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
	if (utf16 || /^\s*</.test(new TextDecoder().decode(bytes.subarray(0, 512)))) return 'musicxml';
	return null;
}

/** Whether a file's text is taken for alphaTex: any text that is not XML. */
const isAlphaTex = (text: string | null): text is string => text !== null && !/^\s*</.test(text);

/** The format a file seems to have, without reading it; null for none alphaTab knows. */
export function sniffFormat(bytes: Uint8Array): ScoreFormat | null {
	return isAlphaTex(asText(bytes)) ? 'alphatex' : detectBinaryFormat(bytes);
}

function alphaTexReason(error: unknown): string {
	const diagnostics =
		error instanceof Error && error.cause instanceof alphaTab.importer.AlphaTexErrorWithDiagnostics
			? error.cause
			: null;
	if (!diagnostics) return UNREADABLE;
	for (const diagnostic of diagnostics.iterateDiagnostics()) {
		const where = diagnostic.start
			? `line ${diagnostic.start.line}, column ${diagnostic.start.col}: `
			: '';
		return `Not a valid alphaTex file: ${where}${diagnostic.message}`;
	}
	return UNREADABLE;
}

export interface ParsedScore {
	score: Score;
	format: ScoreFormat;
}

/**
 * Parses a tab file. alphaTex is recognised by being text that is not XML and
 * goes straight to the alphaTex parser: `ScoreLoader.loadScoreFromBytes` tries
 * the Guitar Pro 3-5 reader first, and that one aborts the whole detection with
 * an "end of data" error on any short text, so short alphaTex never reaches the
 * alphaTex importer. Everything else must carry the signature of a format
 * alphaTab reads and then goes through `loadScoreFromBytes`.
 * Throws {@link ScoreRejectedError} when alphaTab cannot read the file.
 */
export function parseScore(bytes: Uint8Array): ParsedScore {
	const text = asText(bytes);
	if (isAlphaTex(text)) {
		if (text.trim() === '') throw new ScoreRejectedError('empty', 'The file is empty.');
		try {
			return { score: alphaTab.importer.ScoreLoader.loadAlphaTex(text), format: 'alphatex' };
		} catch (error) {
			throw new ScoreRejectedError('unreadable', alphaTexReason(error));
		}
	}
	const format = detectBinaryFormat(bytes);
	if (format === null) throw new ScoreRejectedError('unreadable', UNREADABLE);
	try {
		return { score: alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes), format };
	} catch {
		throw new ScoreRejectedError('unreadable', UNREADABLE);
	}
}

export interface ScoreMetadata {
	title: string;
	artist: string;
	album: string;
	tempo: number;
	barCount: number;
	tracks: Track[];
}

/** What the library keeps of a file it has read. */
export interface ScoreFile {
	format: ScoreFormat;
	metadata: ScoreMetadata;
}

const clean = (value: string | null | undefined) =>
	(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();

export function readTracks(score: Score): Track[] {
	return score.tracks.map((track, position) => {
		const staff = track.staves[0];
		const isPercussion = track.staves.some((candidate) => candidate.isPercussion);
		// alphaTab lists strings from the highest; the library stores them lowest first.
		const strings = isPercussion || !staff || !isFretted(staff) ? [] : [...staff.tuning].reverse();
		const instrument = track.playbackInfo.program;
		return {
			position,
			name: clean(track.name) || instrumentName(instrument, isPercussion),
			instrument,
			isPercussion,
			stringCount: strings.length,
			tuning: strings.map(tuningNoteName(strings)),
			tuningName: tuningName(strings),
			capo: staff?.capo ?? 0
		};
	});
}

export function readMetadata(score: Score): ScoreMetadata {
	return {
		title: clean(score.title),
		artist: clean(score.artist),
		album: clean(score.album),
		tempo: score.tempo,
		barCount: score.masterBars.length,
		tracks: readTracks(score)
	};
}

/**
 * Title and artist from an uploaded filename: "Artist - Title.gp5" gives both,
 * anything else gives the bare name as the title. Underscores count as spaces.
 */
export function namesFromFilename(filename: string): { title: string; artist: string } {
	const base = filename.split(/[\\/]/).pop() ?? '';
	const stem = clean(base.replace(/(.)\.[^.]*$/, '$1').replaceAll('_', ' '));
	const match = /^(.+?)\s+[-–—]\s+(.+)$/.exec(stem);
	return match ? { artist: match[1], title: match[2] } : { artist: '', title: stem };
}

/**
 * The title and artist a new tab gets: the file's own, then "Artist - Title"
 * from the filename, then the bare filename, then "Untitled".
 */
export function resolveNames(
	metadata: Pick<ScoreMetadata, 'title' | 'artist'>,
	filename: string
): { title: string; artist: string } {
	const fromFile = namesFromFilename(filename);
	return {
		title: metadata.title || fromFile.title || 'Untitled',
		artist: metadata.artist || fromFile.artist
	};
}
