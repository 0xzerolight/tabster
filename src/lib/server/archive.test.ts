import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	ArchiveError,
	archiveName,
	archiveUnreferenced,
	revisionName,
	tabFolder,
	unreferencedHashes
} from './archive';
import { hashBytes, writeBlob } from './blobs';
import type { Library } from './library';
import { importFile, updateTab } from './tabs';
import { createTestLibrary, fixtureBytes, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

/** A blob in the store that no row references. */
function looseBlob(tag: string): { bytes: Uint8Array; hash: string } {
	const bytes = variant('ode-to-joy', tag);
	const hash = hashBytes(bytes);
	writeBlob(library.blobDir, hash, bytes);
	return { bytes, hash };
}

const archived = (folder: string) => readdirSync(path.join(library.archiveDir, folder)).sort();
const bytesOf = (folder: string, name: string) =>
	new Uint8Array(readFileSync(path.join(library.archiveDir, folder, name)));

describe('names', () => {
	it('makes readable, safe file names', () => {
		expect(revisionName(3, 'gp5')).toBe('revision 3.gp5');
		expect(archiveName('audio - Live: take 1/2', 'mp3')).toBe('audio - Live take 1 2.mp3');
		expect(archiveName(' / ', 'wav')).toBe('file.wav');
	});

	it('keeps names within the bytes file systems allow', () => {
		const name = archiveName(`audio - ${'й'.repeat(150)}`, 'mp3');
		expect(Buffer.byteLength(name)).toBeLessThanOrEqual(204);
		expect(name).toMatch(/^audio - й+\.mp3$/);
	});

	it('names a tab’s folder by artist, title and id', async () => {
		const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
		if (result.status !== 'imported') throw new Error(result.status);
		const { id } = result.tab;
		expect(tabFolder(library, id)).toBe(`Ludwig van Beethoven - Ode to Joy (tab ${id})`);
		updateTab(library, id, { artist: '', title: 'AC/DC?' });
		expect(tabFolder(library, id)).toBe(`AC DC (tab ${id})`);
		expect(tabFolder(library, 9999)).toBeNull();
	});
});

describe('archiveUnreferenced', () => {
	it('copies each unreferenced blob once, under its first name', () => {
		const one = looseBlob('one');
		const two = looseBlob('two');
		archiveUnreferenced(library, 'Tab (tab 1)', [
			{ name: 'revision 1.alphatex', hash: one.hash },
			{ name: 'revision 2.alphatex', hash: two.hash },
			{ name: 'revision 3.alphatex', hash: one.hash }
		]);
		expect(archived('Tab (tab 1)')).toEqual(['revision 1.alphatex', 'revision 2.alphatex']);
		expect(bytesOf('Tab (tab 1)', 'revision 1.alphatex')).toEqual(one.bytes);
		expect(bytesOf('Tab (tab 1)', 'revision 2.alphatex')).toEqual(two.bytes);
	});

	it('numbers a name that is taken instead of replacing the file', () => {
		const one = looseBlob('one');
		const two = looseBlob('two');
		archiveUnreferenced(library, 'Tab (tab 1)', [{ name: 'revision 1.gp', hash: one.hash }]);
		archiveUnreferenced(library, 'Tab (tab 1)', [{ name: 'revision 1.gp', hash: two.hash }]);
		archiveUnreferenced(library, 'Tab (tab 1)', [{ name: 'revision 1.gp', hash: one.hash }]);
		expect(archived('Tab (tab 1)')).toEqual([
			'revision 1 (2).gp',
			'revision 1 (3).gp',
			'revision 1.gp'
		]);
		expect(bytesOf('Tab (tab 1)', 'revision 1 (2).gp')).toEqual(two.bytes);
	});

	it('leaves out blobs still referenced and blobs already gone', async () => {
		const result = await importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
		if (result.status !== 'imported') throw new Error(result.status);
		const used = result.tab.revision.hash;
		const gone = hashBytes(variant('ode-to-joy', 'never stored'));
		const loose = looseBlob('loose');
		expect(unreferencedHashes(library, [used, gone, loose.hash, loose.hash])).toEqual([
			gone,
			loose.hash
		]);
		archiveUnreferenced(library, 'Tab (tab 1)', [
			{ name: 'used.alphatex', hash: used },
			{ name: 'gone.alphatex', hash: gone },
			{ name: 'loose.alphatex', hash: loose.hash }
		]);
		expect(archived('Tab (tab 1)')).toEqual(['loose.alphatex']);
	});

	it('throws ArchiveError, with the reason, when the file cannot be written', () => {
		const one = looseBlob('one');
		writeFileSync(library.archiveDir, 'not a folder');
		expect(() =>
			archiveUnreferenced(library, 'Tab (tab 1)', [{ name: 'revision 1.gp', hash: one.hash }])
		).toThrow(ArchiveError);
		expect(() =>
			archiveUnreferenced(library, 'Tab (tab 1)', [{ name: 'revision 1.gp', hash: one.hash }])
		).toThrow(/“revision 1\.gp” could not be copied to the archive folder \(ENOTDIR\)/);
	});
});
