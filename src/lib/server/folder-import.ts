// "Import folder": copies every tab file in the server's import folder
// (TABSTER_IMPORT_DIR) and its subfolders into the library through the normal
// import, so duplicates and unreadable files are reported, never stored twice.
// The originals are only read. One import runs at a time, in the background:
// the page polls its progress. It yields to the event loop after every file,
// so thousands of files do not stall the server.

import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { isTabFileName } from '#lib/extensions.js';
import { tooLargeReason } from '#lib/limits.js';
import type { FolderImport, FolderImportEntry } from '#lib/types.js';
import type { Library } from './library';
import { now } from './revisions';
import { importFile } from './tabs';

export interface FolderScan {
	/** Tab files, relative to the folder with "/" between parts, in name order. */
	files: string[];
	/** Other files, left alone. */
	skipped: number;
	/** Subfolders that could not be read. */
	unreadable: FolderImportEntry[];
}

const code = (error: unknown) => (error as NodeJS.ErrnoException).code ?? String(error);

/**
 * Lists the tab files under a folder, by extension. Hidden files and folders
 * (a leading dot, such as macOS's "._name.gp5" companions) are left out, and
 * links to folders are not followed (they could loop). Throws when the folder
 * itself cannot be read.
 */
export async function scanFolder(root: string): Promise<FolderScan> {
	const scan: FolderScan = { files: [], skipped: 0, unreadable: [] };
	async function walk(relative: string) {
		const entries = await readdir(path.join(root, relative), { withFileTypes: true });
		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
		for (const entry of entries) {
			if (entry.name.startsWith('.')) continue;
			const child = relative ? `${relative}/${entry.name}` : entry.name;
			if (entry.isDirectory()) {
				try {
					await walk(child);
				} catch (error) {
					scan.unreadable.push({
						path: `${child}/`,
						status: 'rejected',
						reason: `The folder could not be read (${code(error)}).`
					});
				}
			} else if (entry.isFile() || (entry.isSymbolicLink() && (await isLinkToFile(root, child)))) {
				if (isTabFileName(entry.name)) scan.files.push(child);
				else scan.skipped++;
			}
		}
	}
	await walk('');
	return scan;
}

async function isLinkToFile(root: string, relative: string): Promise<boolean> {
	return (await stat(path.join(root, relative)).catch(() => null))?.isFile() ?? false;
}

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Imports the files of a scan into the library, updating `job` as it goes. */
async function importFiles(library: Library, root: string, scan: FolderScan, job: FolderImport) {
	// On the job from the start: an import that stops still says what it refused.
	const entries: FolderImportEntry[] = (job.entries = [...scan.unreadable]);
	job.rejected = entries.length;
	for (const relative of scan.files) {
		job.current = relative;
		const entry = await importOne(library, path.join(root, relative), relative);
		if (entry === null) job.imported++;
		else {
			entries.push(entry);
			if (entry.status === 'duplicate') job.duplicates++;
			else job.rejected++;
		}
		job.done++;
		await nextTurn();
	}
}

/** Imports one file; null when it became a new tab, otherwise what happened. */
async function importOne(
	library: Library,
	file: string,
	relative: string
): Promise<FolderImportEntry | null> {
	let bytes: Buffer;
	try {
		if ((await stat(file)).size > library.maxFileBytes) {
			return { path: relative, status: 'rejected', reason: tooLargeReason(library.maxFileBytes) };
		}
		bytes = await readFile(file);
	} catch (error) {
		return {
			path: relative,
			status: 'rejected',
			reason: `The file could not be read (${code(error)}).`
		};
	}
	const result = await importFile(library, bytes, path.basename(relative));
	switch (result.status) {
		case 'imported':
			return null;
		case 'duplicate': {
			const { id, title, artist } = result.tab;
			const by = artist ? ` by ${artist}` : '';
			return {
				path: relative,
				status: 'duplicate',
				reason: `Already in the library as “${title}”${by}.`,
				id
			};
		}
		case 'rejected':
			return { path: relative, status: 'rejected', reason: result.reason };
	}
}

/** Runs a whole import of `root` into a job, which ends done or failed. */
export async function runFolderImport(
	library: Library,
	root: string,
	job: FolderImport
): Promise<void> {
	try {
		const scan = await scanFolder(root);
		job.total = scan.files.length;
		job.skipped = scan.skipped;
		job.state = 'importing';
		await importFiles(library, root, scan, job);
		job.state = 'done';
	} catch (error) {
		job.state = 'failed';
		const at = job.current === null ? '' : ` at “${job.current}”`;
		job.error = `The import stopped${at}: ${(error as Error).message}`;
		job.entries ??= [];
	} finally {
		job.current = null;
		job.finishedAt = now();
	}
}

function newJob(): FolderImport {
	return {
		state: 'scanning',
		startedAt: now(),
		finishedAt: null,
		total: 0,
		done: 0,
		imported: 0,
		duplicates: 0,
		rejected: 0,
		skipped: 0,
		current: null,
		error: null
	};
}

// The process's import: the last one started, running or finished.
let job: FolderImport | null = null;
let running: Promise<void> | null = null;

const busy = () => job !== null && (job.state === 'scanning' || job.state === 'importing');

/** The current or last import; the file lists only once it has finished. */
export function folderImportStatus(): FolderImport | null {
	if (!job) return null;
	const { entries, ...progress } = job;
	return busy() ? progress : { ...progress, entries: entries ?? [] };
}

/** The message for an import folder that is not set. */
export const NOT_CONFIGURED =
	'No import folder is set. Set TABSTER_IMPORT_DIR to a folder on the server (in Docker, a mounted one) and restart Tabster.';

/**
 * Starts importing the library's import folder in the background. The error
 * says why it cannot start: no folder set, the folder missing, or an import
 * already running.
 */
export async function startFolderImport(
	library: Library
): Promise<{ job: FolderImport } | { error: string }> {
	const root = library.importDir;
	if (!root) return { error: NOT_CONFIGURED };
	if (busy()) return { error: 'An import is already running.' };
	const info = await stat(root).catch(() => null);
	if (!info?.isDirectory()) {
		return { error: `The import folder ${root} does not exist or is not a folder.` };
	}
	if (busy()) return { error: 'An import is already running.' };
	const started = newJob();
	job = started;
	running = runFolderImport(library, root, started);
	return { job: folderImportStatus()! };
}

/** Resolves when the current import, if any, has finished (tests). */
export function folderImportFinished(): Promise<void> {
	return running ?? Promise.resolve();
}

/** Forgets the last import (tests); refuses while one runs. */
export function resetFolderImport(): void {
	if (busy()) throw new Error('An import is running');
	job = null;
	running = null;
}
