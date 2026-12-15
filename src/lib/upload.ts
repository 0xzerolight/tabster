// Browser side of uploading: one POST /api/tabs per file.

import { MAX_FILE_BYTES, tooLargeReason } from '#lib/limits.js';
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
export const ACCEPTED_FILES = [
	'.gp',
	'.gp3',
	'.gp4',
	'.gp5',
	'.gpx',
	'.musicxml',
	'.mxl',
	'.xml',
	'.capx',
	'.alphatex',
	'.atex',
	'.tex',
	'.txt'
].join(',');

/**
 * Uploads one file and returns what the server made of it. A file over the
 * limit is answered here without sending it; network and server failures come
 * back as rejections with the reason.
 */
export async function uploadTab(url: string, file: File): Promise<UploadResult> {
	if (file.size > MAX_FILE_BYTES) return { status: 'rejected', reason: tooLargeReason() };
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
