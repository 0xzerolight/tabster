// Content-addressed file store: every revision's file lives at
// <blob dir>/<sha256 hex>, written once and shared by every revision with the
// same bytes.

import { createHash, randomUUID } from 'node:crypto';
import {
	closeSync,
	existsSync,
	fsyncSync,
	openSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';

const HASH = /^[0-9a-f]{64}$/;

export function hashBytes(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

export function blobPath(blobDir: string, hash: string): string {
	if (!HASH.test(hash)) throw new Error(`Not a SHA-256 hash: ${hash}`);
	return path.join(blobDir, hash);
}

/**
 * Writes the file beside its final name, flushes it and renames it into
 * place, so a crash never leaves a truncated file under that name.
 */
export function writeFileAtomic(target: string, bytes: Uint8Array): void {
	const temporary = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
	try {
		const fd = openSync(temporary, 'wx');
		try {
			writeFileSync(fd, bytes);
			fsyncSync(fd);
		} finally {
			closeSync(fd);
		}
		renameSync(temporary, target);
	} catch (error) {
		rmSync(temporary, { force: true });
		throw error;
	}
}

/** Stores the bytes under their hash unless that file exists already. */
export function writeBlob(blobDir: string, hash: string, bytes: Uint8Array): void {
	const target = blobPath(blobDir, hash);
	if (existsSync(target)) return;
	writeFileAtomic(target, bytes);
}

export function readBlob(blobDir: string, hash: string): NonSharedBuffer {
	return readFileSync(blobPath(blobDir, hash));
}

export function deleteBlob(blobDir: string, hash: string): void {
	rmSync(blobPath(blobDir, hash), { force: true });
}
