// The open library: the database, the blob directory and the archive beside
// it. The server opens one at start (hooks.server.ts) and every route reads it
// through getLibrary(); tests open their own on a temp directory.

import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MAX_FILE_BYTES } from '#lib/limits.js';
import { openDatabase, type Db } from './db';
import { clearLeftovers } from './leftovers';

export interface Library {
	db: Db;
	dataDir: string;
	blobDir: string;
	/** Where removed files are kept (archive.ts); created when the first one arrives. */
	archiveDir: string;
	maxFileBytes: number;
	/** The folder "Import folder" reads (TABSTER_IMPORT_DIR), absolute; null when not set. */
	importDir: string | null;
}

export interface LibraryOptions {
	maxFileBytes?: number;
	importDir?: string | null;
}

/**
 * Opens `<dataDir>/tabster.db` (migrating it) and `<dataDir>/blobs/`, creating
 * both if needed, and clears away what a crash left there.
 */
export function openLibrary(dataDir: string, options: LibraryOptions = {}): Library {
	const blobDir = path.join(dataDir, 'blobs');
	mkdirSync(blobDir, { recursive: true });
	const db = openDatabase(path.join(dataDir, 'tabster.db'));
	const library: Library = {
		db,
		dataDir,
		blobDir,
		archiveDir: path.join(dataDir, 'archive'),
		maxFileBytes: options.maxFileBytes ?? MAX_FILE_BYTES,
		importDir: options.importDir ? path.resolve(options.importDir) : null
	};
	clearLeftovers(library);
	return library;
}

export function closeLibrary(library: Library): void {
	library.db.close();
}

let current: Library | null = null;

/** Opens the process-wide library; called once by the server's init hook. */
export function initLibrary(dataDir: string, options: LibraryOptions = {}): Library {
	if (current) closeLibrary(current);
	current = openLibrary(dataDir, options);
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
