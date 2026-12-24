import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tar, tarSize, type TarEntry } from './tar';
import { untar } from './testing';

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tabster-tar-'));
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const modified = new Date('2026-12-24T10:00:00Z');

function entry(name: string, bytes: Uint8Array): TarEntry {
	const file = path.join(dir, `${name.length}-${bytes.length}`);
	writeFileSync(file, bytes);
	return { name, path: file, size: bytes.length, modified };
}

const written = async (entries: TarEntry[]) => Buffer.concat(await Array.fromAsync(tar(entries)));

describe('tar', () => {
	it('holds each file under its name, whatever its size', async () => {
		const files: [string, Uint8Array][] = [
			['empty', new Uint8Array(0)],
			['tabster.db', new Uint8Array(1000).fill(7)],
			['blobs/one block', new Uint8Array(512).fill(1)],
			['blobs/Größe', new Uint8Array(200_000).map((_, index) => index)],
			[`${'folder/'.repeat(20)}${'n'.repeat(100)}`, new Uint8Array([1, 2, 3])]
		];
		const entries = files.map(([name, bytes]) => entry(name, bytes));
		const archive = await written(entries);
		expect(archive.length).toBe(tarSize(entries));
		const read = untar(archive);
		expect(read.map(({ name }) => name)).toEqual(files.map(([name]) => name));
		read.forEach(({ bytes, mtime }, index) => {
			expect(Buffer.compare(bytes, files[index][1])).toBe(0);
			expect(mtime).toEqual(modified);
		});
	});

	it('refuses a name or a size the format cannot hold', () => {
		const large = { name: 'large', path: 'x', size: 8 * 1024 ** 3, modified };
		expect(() => tarSize([large])).toThrow('large is over 8 GB');
		expect(tarSize([{ ...large, size: large.size - 1 }])).toBe(large.size + 1536);
		expect(() => tarSize([{ ...large, name: 'n'.repeat(101), size: 1 }])).toThrow(/too long/);
	});

	it('fails when a file is gone', async () => {
		const gone = { name: 'gone', path: path.join(dir, 'gone'), size: 3, modified };
		await expect(written([gone])).rejects.toThrow(/ENOENT/);
	});
});
