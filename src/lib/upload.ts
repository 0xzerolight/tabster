// Browser side of uploading: one POST /api/tabs per file.

import { isTabFileName, TAB_EXTENSIONS } from '#lib/extensions.js';
import { tooLargeReason } from '#lib/limits.js';
import type { UploadResult } from '#lib/types.js';

export type UploadState = 'waiting' | 'uploading' | 'imported' | 'duplicate' | 'rejected';

/** One file in the page's upload list. */
export interface UploadEntry {
	key: number;
	name: string;
	state: UploadState;
	/** The new tab, or the one the file duplicates. */
	id?: number;
	reason?: string;
}

/** What the library accepts, for the file picker; any file can still be chosen. */
export const ACCEPTED_FILES = TAB_EXTENSIONS.join(',');

/**
 * Uploads one file and returns what the server made of it. A file over
 * `maxBytes`, the server's limit, is answered here without sending it; network and server failures come
 * back as rejections with the reason.
 */
export async function uploadTab(url: string, file: File, maxBytes: number): Promise<UploadResult> {
	if (file.size > maxBytes) return { status: 'rejected', reason: tooLargeReason(maxBytes) };
	const body = new FormData();
	body.append('file', file);
	let response: Response;
	try {
		response = await fetch(url, { method: 'POST', body });
	} catch {
		return { status: 'rejected', reason: 'The upload failed: the server could not be reached.' };
	}
	const answer = (await response.json().catch(() => null)) as
		UploadResult | { message?: string } | null;
	if (answer && 'status' in answer) return answer;
	return {
		status: 'rejected',
		reason: answer?.message ?? `The server answered ${response.status} ${response.statusText}.`
	};
}

/** A file to upload and the name the upload list shows: its path inside a chosen folder. */
export interface PickedFile {
	file: File;
	name: string;
}

/** Hidden files and folders (".DS_Store", "._song.gp5", ".git/") are not tabs. */
const hidden = (path: string) => path.split('/').some((part) => part.startsWith('.'));

/** Files the user picked one by one: all of them, the server rejects what is not a tab. */
export function pickedFiles(files: Iterable<File>): PickedFile[] {
	return [...files].map((file) => ({ file, name: file.name }));
}

/**
 * The tab files of a folder chosen with a directory picker (`webkitdirectory`),
 * by extension, named by their path in it; other files are left out.
 */
export function pickedFolder(files: Iterable<File>): PickedFile[] {
	return [...files]
		.map((file) => ({ file, name: file.webkitRelativePath || file.name }))
		.filter(({ file, name }) => isTabFileName(file.name) && !hidden(name));
}

/** The parts of the File and Directory Entries API a drop needs (FileSystemEntry). */
export interface DroppedEntry {
	isFile: boolean;
	isDirectory: boolean;
	name: string;
	fullPath: string;
	file?: (success: (file: File) => void, failure?: (error: unknown) => void) => void;
	createReader?: () => {
		readEntries: (
			success: (entries: DroppedEntry[]) => void,
			failure?: (error: unknown) => void
		) => void;
	};
}

/**
 * The files of dropped items. Files dropped as such all go (as a picked file
 * would); dropped folders are walked and give their tab files, named by their
 * path. Unreadable entries are left out.
 */
export async function droppedFiles(entries: DroppedEntry[]): Promise<PickedFile[]> {
	const picked: PickedFile[] = [];
	const read = (entry: DroppedEntry) =>
		new Promise<File | null>((resolve) => {
			if (!entry.file) return resolve(null);
			entry.file(resolve, () => resolve(null));
		});
	async function walk(directory: DroppedEntry) {
		const reader = directory.createReader?.();
		if (!reader) return;
		// readEntries answers in batches (100 in Chromium) until an empty one.
		const children: DroppedEntry[] = [];
		for (;;) {
			const batch = await new Promise<DroppedEntry[]>((resolve) =>
				reader.readEntries(resolve, () => resolve([]))
			);
			if (!batch.length) break;
			children.push(...batch);
		}
		children.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of children) {
			if (entry.name.startsWith('.')) continue;
			if (entry.isDirectory) await walk(entry);
			else if (entry.isFile && isTabFileName(entry.name)) {
				const file = await read(entry);
				if (file) picked.push({ file, name: entry.fullPath.replace(/^\//, '') });
			}
		}
	}
	for (const entry of entries) {
		if (entry.isDirectory) await walk(entry);
		else if (entry.isFile) {
			const file = await read(entry);
			if (file) picked.push({ file, name: file.name });
		}
	}
	return picked;
}
