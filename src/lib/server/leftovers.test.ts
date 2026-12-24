import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachAudioFile } from './audio';
import { blobPath, hashBytes, writeBlob } from './blobs';
import { getDraft, readDraft, saveDraft } from './drafts';
import { UNUSED_FOLDER } from './leftovers';
import { closeLibrary, openLibrary, type Library } from './library';
import { addRevision } from './revisions';
import { getCurrentFile, importFile } from './tabs';
import {
	clickTrack,
	createTestLibrary,
	fixtureBytes,
	fixtureGp7,
	variant,
	type TestLibrary
} from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => {
	if (library.db.open) closeLibrary(library);
	test.cleanup();
});

function reopen(): void {
	closeLibrary(library);
	library = openLibrary(test.dir);
}

/** A stored file no row refers to, as a crash leaves one. */
function loose(bytes: Uint8Array): string {
	const hash = hashBytes(bytes);
	writeBlob(library.blobDir, hash, bytes);
	return hash;
}

async function add(): Promise<number> {
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

const blobs = () => readdirSync(library.blobDir).sort();
const archive = () => readdirSync(library.archiveDir, { recursive: true }).sort();

describe('opening a library', () => {
	it('moves files nothing refers to into the archive and keeps the rest', async () => {
		const id = await add();
		await addRevision(library, id, variant('ode-to-joy', 'v2'), { source: 'edit' });
		attachAudioFile(library, id, clickTrack(1));
		await saveDraft(library, id, fixtureGp7('saints'));
		const [draft, kept] = [getDraft(library, id), blobs()];
		expect(kept).toHaveLength(3);
		const unused = {
			alphatex: variant('ode-to-joy', 'lost'),
			gp: fixtureGp7('greensleeves'),
			wav: clickTrack(2)
		};
		const names = Object.entries(unused).map(([type, bytes]) => `${loose(bytes)}.${type}`);
		reopen();
		expect(blobs()).toEqual(kept);
		expect(archive()).toEqual([
			UNUSED_FOLDER,
			...names.map((name) => path.join(UNUSED_FOLDER, name)).sort()
		]);
		Object.values(unused).forEach((bytes, index) => {
			const file = readFileSync(path.join(library.archiveDir, UNUSED_FOLDER, names[index]));
			expect(new Uint8Array(file)).toEqual(bytes);
		});
		// A draft's file is in the database.
		expect(getDraft(library, id)).toEqual(draft);
		expect(readDraft(library, id)).not.toBeNull();
		expect(getCurrentFile(library, id)!.bytes.length).toBeGreaterThan(0);
	});

	it('removes files a crash left half written, and nothing else', async () => {
		await add();
		const half = '.7c9e6679-7425-40de-944b-e07fc1f90ae7.tmp';
		writeFileSync(path.join(library.blobDir, half), 'half');
		writeFileSync(path.join(library.dataDir, half), 'half');
		writeFileSync(path.join(library.blobDir, 'notes.txt'), 'the owner’s');
		const before = blobs().filter((name) => name !== half);
		reopen();
		expect(blobs()).toEqual(before);
		expect(readdirSync(library.dataDir)).not.toContain(half);
	});

	it('leaves the files where the database holds no tabs: it may be the wrong one', () => {
		const hash = loose(fixtureBytes('ode-to-joy'));
		reopen();
		expect(blobs()).toEqual([hash]);
	});

	it('goes on when a file cannot be moved, which stays, and says so', async () => {
		await add();
		const hash = loose(variant('ode-to-joy', 'lost'));
		// A folder in a file's place cannot be read as one.
		const folder = 'f'.repeat(64);
		mkdirSync(blobPath(library.blobDir, folder));
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			reopen();
			expect(report).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(folder));
		} finally {
			report.mockRestore();
		}
		expect(blobs()).toContain(folder);
		expect(blobs()).not.toContain(hash);
	});
});
