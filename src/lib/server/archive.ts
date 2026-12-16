// The archive: a file that would leave the library for good (a deleted tab's
// revisions and audio, a deleted revision, a removed audio file) is first
// copied to <data dir>/archive/<Artist - Title (tab N)>/ under a readable
// name. Tabster only adds to the archive; the owner empties it by hand.

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { safeName } from '#lib/filename.js';
import type { ScoreFormat } from '#lib/types.js';
import { blobPath, readBlob, writeFileAtomic } from './blobs';
import type { Library } from './library';
import { FORMATS } from './score';

/** A file to archive: its name in the tab's folder and its blob. */
export interface ArchiveFile {
	name: string;
	hash: string;
}

/** A file could not be archived; the removal it belonged to was rolled back. */
export class ArchiveError extends Error {}

/** The hashes among these that no revision of any tab and no attached audio references, each once. */
export function unreferencedHashes(library: Library, hashes: Iterable<string>): string[] {
	const referenced = library.db.prepare(
		`SELECT 1 FROM revisions WHERE hash = @hash
		 UNION ALL SELECT 1 FROM audio_sources WHERE hash = @hash LIMIT 1`
	);
	return [...new Set(hashes)].filter((hash) => !referenced.get({ hash }));
}

/** File systems refuse names over 255 bytes; this leaves room for " (tab 123)" and " (2)". */
const MAX_NAME_BYTES = 200;

/** The text cut, between characters, to at most MAX_NAME_BYTES bytes of UTF-8. */
function fitBytes(text: string): string {
	let bytes = 0;
	let end = 0;
	for (const char of text) {
		bytes += Buffer.byteLength(char);
		if (bytes > MAX_NAME_BYTES) break;
		end += char.length;
	}
	return text.slice(0, end).trimEnd();
}

/** A file name for the archive: the base made safe and short enough, then the extension. */
export function archiveName(base: string, extension: string): string {
	return `${fitBytes(safeName(base)) || 'file'}.${extension}`;
}

/** A revision's file name in the archive: "revision 3.gp5". */
export function revisionName(number: number, format: ScoreFormat): string {
	return archiveName(`revision ${number}`, FORMATS[format].extension);
}

/** The tab's folder in the archive, "Artist - Title (tab 12)"; null when there is no such tab. */
export function tabFolder(library: Library, tabId: number): string | null {
	const tab = library.db.prepare('SELECT title, artist FROM tabs WHERE id = ?').get(tabId) as
		{ title: string; artist: string } | undefined;
	if (!tab) return null;
	const name = fitBytes(safeName(tab.artist ? `${tab.artist} - ${tab.title}` : tab.title));
	return `${name || 'tab'} (tab ${tabId})`;
}

/** A free name in the folder: the name itself, else "name (2).ext", "name (3).ext"... */
function freePath(folder: string, name: string): string {
	const { name: stem, ext } = path.parse(name);
	let candidate = name;
	for (let n = 2; existsSync(path.join(folder, candidate)); n++) candidate = `${stem} (${n})${ext}`;
	return path.join(folder, candidate);
}

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? String(error);

/**
 * Copies to the tab's archive folder each of these files whose blob nothing
 * references any more, under the first name given for that blob. Called in
 * the transaction that deletes their rows, after the DELETE: a file that
 * cannot be written throws ArchiveError, which rolls the deletion back. A blob
 * already missing from the store has nothing left to keep and is passed over.
 */
export function archiveUnreferenced(library: Library, folder: string, files: ArchiveFile[]): void {
	const unreferenced = new Set(
		unreferencedHashes(
			library,
			files.map((file) => file.hash)
		)
	);
	const target = path.join(library.archiveDir, folder);
	for (const file of files) {
		if (!unreferenced.delete(file.hash)) continue;
		if (!existsSync(blobPath(library.blobDir, file.hash))) continue;
		try {
			mkdirSync(target, { recursive: true });
			writeFileAtomic(freePath(target, file.name), readBlob(library.blobDir, file.hash));
		} catch (error) {
			throw new ArchiveError(
				`“${file.name}” could not be copied to the archive folder (${code(error)}), so nothing was deleted.`,
				{ cause: error }
			);
		}
	}
}
