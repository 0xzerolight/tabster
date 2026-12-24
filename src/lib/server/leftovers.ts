// What a crash or a power cut leaves behind: files half written, and stored
// files whose row was never saved or whose removal was cut short. Cleared away
// when the library opens.

import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { archiveUnreferenced, unreferencedHashes } from './archive';
import { audioExtension } from './audio';
import { deleteBlob, isHash, isTemporary, readBlob } from './blobs';
import type { Library } from './library';
import { FORMATS, sniffFormat } from './score';

/** The archive's folder for files that belong to no tab. */
export const UNUSED_FOLDER = 'Files no tab uses';

/** "<hash>.gp5": the hash finds the file again should a database that uses it come back. */
function unusedName(library: Library, hash: string): string {
	const bytes = readBlob(library.blobDir, hash);
	const format = sniffFormat(bytes);
	return `${hash}.${format ? FORMATS[format].extension : (audioExtension(bytes) ?? 'bin')}`;
}

/** Runs the step for each name; one that fails is reported in the server's log and left as it is. */
function each(names: string[], what: string, step: (name: string) => void): void {
	for (const name of names) {
		try {
			step(name);
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			console.error(`Tabster could not ${what} ${name}, which stays: ${reason}`);
		}
	}
}

/**
 * Removes half-written files, and moves stored files that no revision and no
 * attached audio refers to (a draft's file is in the database) to the
 * archive. A database without any revision is not the one these files belong
 * to (a new one, made where the owner's was missing), so then they stay.
 */
export function clearLeftovers(library: Library): void {
	const { db, blobDir, dataDir } = library;
	for (const dir of [dataDir, blobDir]) {
		each(readdirSync(dir).filter(isTemporary), 'remove the unfinished file', (name) =>
			rmSync(path.join(dir, name))
		);
	}
	if (!db.prepare('SELECT 1 FROM revisions LIMIT 1').get()) return;
	const unused = unreferencedHashes(library, readdirSync(blobDir).filter(isHash));
	each(unused, 'move to the archive the unused file', (hash) => {
		archiveUnreferenced(library, UNUSED_FOLDER, [{ name: unusedName(library, hash), hash }]);
		deleteBlob(blobDir, hash);
	});
}
