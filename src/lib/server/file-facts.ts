// What a change to the database needs to know about stored files. Reading a
// file takes the worker thread (score-thread.ts) and time, and a transaction
// cannot wait. So the change asks for a fact where it needs it, inside its
// transaction; a fact not known yet undoes the attempt, is worked out, and the
// change runs again from the start. Whatever it checks (which revision is the
// current one, whether the tab is still there) it so checks in the very
// transaction that writes, never before a wait.

import type { Track } from '#lib/types.js';
import { readBlob } from './blobs';
import type { Library } from './library';
import { mapFileBars, readScoreFile } from './score-thread';

/** Thrown out of an attempt that needs a fact not known yet. */
class MissingFact extends Error {
	constructor(readonly find: () => Promise<void>) {
		super('A fact about a stored file is needed first: run this through withFileFacts');
	}
}

export class FileFacts {
	#blobDir: string;
	#maps = new Map<string, number[]>();
	#tracks = new Map<string, Track[]>();

	constructor(library: Library) {
		this.#blobDir = library.blobDir;
	}

	/** Where each bar of the older file is in the newer one (bar-map.ts). */
	barMap(olderHash: string, newerHash: string): number[] {
		const key = `${olderHash} ${newerHash}`;
		const known = this.#maps.get(key);
		if (known) return known;
		// Read now: by the next attempt the files may be gone.
		const older = readBlob(this.#blobDir, olderHash);
		const newer = readBlob(this.#blobDir, newerHash);
		throw new MissingFact(async () => {
			this.#maps.set(key, await mapFileBars(older, newer));
		});
	}

	/** The tracks of a stored tab file. */
	tracks(hash: string): Track[] {
		const known = this.#tracks.get(hash);
		if (known) return known;
		const bytes = readBlob(this.#blobDir, hash);
		throw new MissingFact(async () => {
			this.#tracks.set(hash, (await readScoreFile(bytes)).metadata.tracks);
		});
	}
}

/**
 * Runs `attempt`, which must leave nothing behind when it throws (a
 * transaction), until it has every fact it asks for.
 */
export async function withFileFacts<T>(
	library: Library,
	attempt: (facts: FileFacts) => T
): Promise<T> {
	const facts = new FileFacts(library);
	for (;;) {
		try {
			return attempt(facts);
		} catch (error) {
			if (!(error instanceof MissingFact)) throw error;
			await error.find();
		}
	}
}
