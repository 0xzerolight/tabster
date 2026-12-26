import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FolderImport } from '#lib/types.js';
import {
	folderImportFinished,
	folderImportStatus,
	NOT_CONFIGURED,
	resetFolderImport,
	runFolderImport,
	scanFolder,
	startFolderImport
} from './folder-import';
import { closeLibrary, openLibrary, type Library } from './library';
import { listTabs } from './tabs';
import { fixtureBytes, fixtureGp7, variant } from './testing';

let dir: string;
let folder: string;
let library: Library;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tabster-import-'));
	folder = path.join(dir, 'import');
	mkdirSync(folder);
	library = openLibrary(path.join(dir, 'data'), { importDir: folder, maxFileBytes: 64 * 1024 });
});

afterEach(async () => {
	await folderImportFinished();
	resetFolderImport();
	closeLibrary(library);
	rmSync(dir, { recursive: true, force: true });
});

/** Writes a file under the import folder, making its folders. */
function put(relative: string, bytes: Uint8Array | string) {
	const file = path.join(folder, relative);
	mkdirSync(path.dirname(file), { recursive: true });
	writeFileSync(file, bytes);
}

function emptyJob(): FolderImport {
	return {
		state: 'scanning',
		startedAt: '',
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

/** A small library of files: nested tabs, a copy, junk, hidden and other files. */
function fill() {
	put('Beethoven/ode.alphatex', fixtureBytes('ode-to-joy'));
	put('Beethoven/Late/ode copy.alphatex', fixtureBytes('ode-to-joy'));
	put('Folk/Traditional - Greensleeves.gp', fixtureGp7('greensleeves'));
	put('Folk/Ballads/fair.ALPHATEX', fixtureBytes('scarborough-fair'));
	put('broken.gp5', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
	put('empty.gp', new Uint8Array());
	put('huge.gpx', new Uint8Array(65 * 1024));
	put('cover.jpg', 'not a tab');
	put('notes.pdf', 'not a tab');
	put('.hidden/secret.alphatex', fixtureBytes('amazing-grace'));
	put('._ode.alphatex', 'macOS metadata');
}

describe('scanFolder', () => {
	it('finds tab files in nested folders by extension, in name order, skipping hidden ones', async () => {
		fill();
		symlinkSync(path.join(folder, 'Folk'), path.join(folder, 'loop'));
		symlinkSync(path.join(folder, 'broken.gp5'), path.join(folder, 'link.gp5'));
		const scan = await scanFolder(folder);
		expect(scan.files.map((file) => file.name)).toEqual([
			'Beethoven/Late/ode copy.alphatex',
			'Beethoven/ode.alphatex',
			'Folk/Ballads/fair.ALPHATEX',
			'Folk/Traditional - Greensleeves.gp',
			'broken.gp5',
			'empty.gp',
			'huge.gpx',
			'link.gp5'
		]);
		expect(scan.skipped).toBe(2);
		expect(scan.unreadable).toEqual([]);
	});

	it('throws for a folder that does not exist', async () => {
		await expect(scanFolder(path.join(dir, 'missing'))).rejects.toThrow();
	});
});

describe('runFolderImport', () => {
	it('imports each file through the normal import and reports the rest with reasons', async () => {
		fill();
		const before = readFileSync(path.join(folder, 'Beethoven/ode.alphatex'));
		const mtime = statSync(path.join(folder, 'Beethoven/ode.alphatex')).mtimeMs;
		const job = emptyJob();
		await runFolderImport(library, folder, job);

		expect(job).toMatchObject({
			state: 'done',
			total: 7,
			done: 7,
			imported: 3,
			duplicates: 1,
			rejected: 3,
			skipped: 2,
			current: null,
			error: null,
			finishedAt: expect.any(String) as unknown
		});
		expect(job.entries).toEqual([
			{
				path: 'Beethoven/ode.alphatex',
				status: 'duplicate',
				reason: 'Already in the library as “Ode to Joy” by Ludwig van Beethoven.',
				id: expect.any(Number) as unknown
			},
			{
				path: 'broken.gp5',
				status: 'rejected',
				reason: expect.stringMatching(/alphaTab can read/) as unknown
			},
			{ path: 'empty.gp', status: 'rejected', reason: 'The file is empty.' },
			{ path: 'huge.gpx', status: 'rejected', reason: 'The file is larger than 0.1 MB.' }
		]);
		const items = listTabs(library, { sort: 'title', dir: 'asc' }).items;
		expect(items.map((item) => [item.title, item.artist])).toEqual([
			['Greensleeves', 'Traditional'],
			['Ode to Joy', 'Ludwig van Beethoven'],
			['Scarborough Fair', 'Traditional']
		]);
		// The originals are only read.
		expect(readFileSync(path.join(folder, 'Beethoven/ode.alphatex'))).toEqual(before);
		expect(statSync(path.join(folder, 'Beethoven/ode.alphatex')).mtimeMs).toBe(mtime);
	});

	// macOS takes no such names.
	it.skipIf(process.platform === 'darwin')(
		'imports files and folders whose names are not UTF-8',
		async () => {
			const latin1 = (...parts: string[]) =>
				Buffer.concat(
					[`${folder}/`, ...parts].map((part, index) =>
						Buffer.from(part, index === 0 ? 'utf8' : 'latin1')
					)
				);
			mkdirSync(latin1('Björk'));
			writeFileSync(latin1('Björk', '/Jóga.tex'), '3.3 4.3 1.1 2.2');
			symlinkSync(latin1('Björk', '/Jóga.tex'), latin1('Björk', '/link é.tex'));
			const job = emptyJob();
			await runFolderImport(library, folder, job);
			expect(job).toMatchObject({ imported: 1, duplicates: 1, rejected: 0 });
			expect(job.entries?.map((entry) => entry.path)).toEqual(['Bj\ufffdrk/link \ufffd.tex']);
			expect(listTabs(library).items.map((item) => item.title)).toEqual(['J\ufffdga']);
		}
	);

	it('finds everything a duplicate the second time', async () => {
		fill();
		await runFolderImport(library, folder, emptyJob());
		const again = emptyJob();
		await runFolderImport(library, folder, again);
		expect(again).toMatchObject({ imported: 0, duplicates: 4, rejected: 3 });
	});

	it('lets other work run between files', async () => {
		for (let index = 0; index < 40; index++) {
			put(`many/${String(index).padStart(2, '0')}.alphatex`, variant('greensleeves', `n${index}`));
		}
		const job = emptyJob();
		const done = runFolderImport(library, folder, job);
		const seen: number[] = [];
		const timer = setInterval(() => seen.push(job.done), 0);
		await done;
		clearInterval(timer);
		expect(job).toMatchObject({ state: 'done', imported: 40 });
		expect(seen.some((count) => count > 0 && count < 40)).toBe(true);
	});

	it('stopped by an error, names the file it was at and those it had refused', async () => {
		put('a broken.gp5', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]));
		put('b/ode.alphatex', fixtureBytes('ode-to-joy'));
		put('c.alphatex', fixtureBytes('greensleeves'));
		library.db.exec(
			`CREATE TEMP TRIGGER full BEFORE INSERT ON main.tabs
			 BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`
		);
		const job = emptyJob();
		await runFolderImport(library, folder, job);
		expect(job).toMatchObject({
			state: 'failed',
			error: 'The import stopped at “b/ode.alphatex”: the disk is full',
			total: 3,
			done: 1,
			rejected: 1,
			current: null
		});
		expect(job.entries?.map((entry) => entry.path)).toEqual(['a broken.gp5']);
	});

	it('fails with the reason when the folder is gone', async () => {
		const job = emptyJob();
		await runFolderImport(library, path.join(dir, 'missing'), job);
		expect(job.state).toBe('failed');
		expect(job.error).toMatch(/^The import stopped: /);
		expect(job.entries).toEqual([]);
	});
});

describe('startFolderImport', () => {
	it('runs one import at a time in the background and keeps its result', async () => {
		fill();
		expect(folderImportStatus()).toBeNull();
		const started = await startFolderImport(library);
		expect(started).toMatchObject({ job: { state: 'scanning' } });
		expect(await startFolderImport(library)).toEqual({ error: 'An import is already running.' });
		expect(folderImportStatus()).not.toHaveProperty('entries');
		await folderImportFinished();
		expect(folderImportStatus()).toMatchObject({ state: 'done', imported: 3 });
		expect(folderImportStatus()!.entries).toHaveLength(4);
		expect(await startFolderImport(library)).toMatchObject({ job: { state: 'scanning' } });
	});

	it('says why it cannot start without a folder', async () => {
		const unset = openLibrary(path.join(dir, 'other'));
		try {
			expect(await startFolderImport(unset)).toEqual({ error: NOT_CONFIGURED });
		} finally {
			closeLibrary(unset);
		}
		rmSync(folder, { recursive: true });
		expect(await startFolderImport(library)).toEqual({
			error: `The import folder ${folder} does not exist or is not a folder.`
		});
	});
});
