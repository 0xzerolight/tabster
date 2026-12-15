// The open library: the database and the blob directory beside it. The server
// opens one at start (hooks.server.ts) and every route reads it through
// getLibrary(); tests open their own on a temp directory.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MAX_FILE_BYTES } from '#lib/limits.js';
import { openDatabase, type Db } from './db';

export interface Library {
	db: Db;
	dataDir: string;
	blobDir: string;
	maxFileBytes: number;
}

export interface LibraryOptions {
	maxFileBytes?: number;
}

/** Opens `<dataDir>/tabster.db` (migrating it) and `<dataDir>/blobs/`, creating both if needed. */
export function openLibrary(dataDir: string, options: LibraryOptions = {}): Library {
	const blobDir = path.join(dataDir, 'blobs');
	mkdirSync(blobDir, { recursive: true });
	const db = openDatabase(path.join(dataDir, 'tabster.db'));
	return { db, dataDir, blobDir, maxFileBytes: options.maxFileBytes ?? MAX_FILE_BYTES };
}

export function closeLibrary(library: Library): void {
	library.db.close();
}

let current: Library | null = null;

/** Opens the process-wide library; called once by the server's init hook. */
export function initLibrary(dataDir: string): Library {
	if (current) closeLibrary(current);
	current = openLibrary(dataDir);
	return current;
}

/** Replaces the process-wide library (tests); null leaves none open. */
export function useLibrary(library: Library | null): void {
	current = library;
}

export function getLibrary(): Library {
	if (!current)
		throw new Error('The library is not open: initLibrary() runs in the server init hook');
	return current;
}
