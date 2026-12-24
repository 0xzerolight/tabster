import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeLibrary, openLibrary, type Library } from './library';
import { getCurrentFile, importFile } from './tabs';
import { createTestLibrary, variant, type TestLibrary } from './testing';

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

async function add(tag: string): Promise<number> {
	const result = await importFile(library, variant('ode-to-joy', tag), `${tag}.alphatex`);
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

describe('opening a library', () => {
	it('leaves the files its database does not name: a newer one may come back', async () => {
		const file = path.join(test.dir, 'tabster.db');
		const [older, newer] = ['older', 'newer'].map((name) => path.join(test.dir, `${name}.copy`));
		const first = await add('one');
		closeLibrary(library);
		copyFileSync(file, older);
		library = openLibrary(test.dir);
		const second = await add('two');
		closeLibrary(library);
		copyFileSync(file, newer);

		copyFileSync(older, file);
		library = openLibrary(test.dir);
		expect(getCurrentFile(library, second)).toBeNull();
		closeLibrary(library);
		copyFileSync(newer, file);
		library = openLibrary(test.dir);
		for (const id of [first, second]) {
			expect(getCurrentFile(library, id)!.bytes.length).toBeGreaterThan(0);
		}
	});

	it('removes files a crash left half written, and nothing else', async () => {
		await add('one');
		const half = '.7c9e6679-7425-40de-944b-e07fc1f90ae7.tmp';
		writeFileSync(path.join(library.blobDir, half), 'half');
		writeFileSync(path.join(library.dataDir, half), 'half');
		writeFileSync(path.join(library.blobDir, 'notes.txt'), 'the owner’s');
		const before = readdirSync(library.blobDir).filter((name) => name !== half);
		reopen();
		expect(readdirSync(library.blobDir)).toEqual(before);
		expect(readdirSync(library.dataDir)).not.toContain(half);
	});

	it('goes on when a file cannot be removed, and says so', () => {
		// A folder in a file's place is not removed as one.
		const folder = '.7c9e6679-7425-40de-944b-e07fc1f90ae8.tmp';
		mkdirSync(path.join(library.blobDir, folder));
		const report = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			reopen();
			expect(report).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(folder));
		} finally {
			report.mockRestore();
		}
	});
});
