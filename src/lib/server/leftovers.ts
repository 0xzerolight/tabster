// What a crash or a power cut leaves behind: files half written. Removed when
// the library opens. A stored file the database does not name stays: it only
// takes space, and with an older database put in place it may be a tab's in the
// newer one.

import { readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { isTemporary } from './blobs';
import type { Library } from './library';

/** Removes half-written files; one that cannot be removed is reported in the server's log. */
export function clearLeftovers({ dataDir, blobDir }: Library): void {
	for (const dir of [dataDir, blobDir]) {
		for (const name of readdirSync(dir).filter(isTemporary)) {
			try {
				rmSync(path.join(dir, name));
			} catch (error) {
				const reason = error instanceof Error ? error.message : String(error);
				console.error(`Tabster could not remove the unfinished file ${name}: ${reason}`);
			}
		}
	}
}
