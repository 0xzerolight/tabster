// The backup: one .tar file with a consistent copy of the database and every
// file under blobs/, named as in the data directory, so that unpacking it in
// an empty one restores the library. The archive folder and the import folder
// are not in it.

import { randomUUID } from 'node:crypto';
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { blobPath, isHash } from './blobs';
import { copyDatabase } from './db';
import type { Library } from './library';
import { tar, tarSize, type TarEntry } from './tar';

export interface Backup {
	/** In bytes. */
	size: number;
	/** The .tar file; it fails when a file goes while it is being sent. */
	body: ReadableStream<Uint8Array>;
}

/**
 * Makes a backup of the library as it is now. The database's copy lies in the
 * data directory until the body has been read or cancelled.
 */
export function createBackup(library: Library): Backup {
	const copy = path.join(library.dataDir, `.${randomUUID()}.tmp`);
	const entry = (name: string, file: string): TarEntry => {
		const { size, mtime } = statSync(file);
		return { name, path: file, size, modified: mtime };
	};
	try {
		copyDatabase(library.db, copy);
		// Listed at once, so the files are those the copy speaks of.
		const blobs = readdirSync(library.blobDir).filter(isHash).sort();
		const entries = [
			entry('tabster.db', copy),
			...blobs.map((hash) => entry(`blobs/${hash}`, blobPath(library.blobDir, hash)))
		];
		const size = tarSize(entries);
		const archive = Readable.from(tar(entries), { objectMode: false });
		archive.once('close', () => rmSync(copy, { force: true }));
		return { size, body: Readable.toWeb(archive) as ReadableStream<Uint8Array> };
	} catch (error) {
		rmSync(copy, { force: true });
		throw error;
	}
}
