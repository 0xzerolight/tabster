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

/** Whether a name in the blob directory is a stored file's, not a leftover of a write. */
export const isHash = (name: string) => HASH.test(name);

/** Whether a name is one replaceFile gives a file it has not finished. */
export const isTemporary = (name: string) => /^\.[0-9a-f-]{36}\.tmp$/.test(name);

export function hashBytes(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

export function blobPath(blobDir: string, hash: string): string {
	if (!isHash(hash)) throw new Error(`Not a SHA-256 hash: ${hash}`);
	return path.join(blobDir, hash);
}

/**
 * Has `write` make the file beside its final name, flushes it and renames it
 * into place, so a crash never leaves a truncated file under that name.
 */
export function replaceFile(target: string, write: (temporary: string) => void): void {
	const temporary = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
	try {
		write(temporary);
		const fd = openSync(temporary, 'r+');
		try {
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

/** Writes the bytes to the file, whole or not at all. */
export function writeFileAtomic(target: string, bytes: Uint8Array): void {
	replaceFile(target, (temporary) => writeFileSync(temporary, bytes, { flag: 'wx' }));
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
