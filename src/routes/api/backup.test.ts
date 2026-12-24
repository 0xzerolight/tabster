// The backup endpoint, called directly on a temp library.

import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attachAudioFile, listAudio } from '#lib/server/audio.js';
import { closeLibrary, openLibrary, useLibrary, type Library } from '#lib/server/library.js';
import { addToPlaylist, createPlaylist, playlistItems } from '#lib/server/playlists.js';
import { parseScore } from '#lib/server/score.js';
import { deleteTab, getCurrentFile, getTab, importFile } from '#lib/server/tabs.js';
import {
	clickTrack,
	createTestLibrary,
	fixtureBytes,
	untar,
	variant,
	type TestLibrary
} from '#lib/server/testing.js';
import { GET } from './backup/+server';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
	useLibrary(library);
});

afterEach(() => {
	useLibrary(null);
	test.cleanup();
});

async function add(bytes: Uint8Array): Promise<number> {
	const result = await importFile(library, bytes, 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	return result.tab.id;
}

const backup = () => Promise.resolve(GET({} as never));
/** What lies in the data directory beside the database's own files. */
const beside = () => readdirSync(library.dataDir).filter((name) => !name.startsWith('tabster.db'));

describe('GET /api/backup', () => {
	it('sends the library, which opens again from an empty folder', async () => {
		const kept = await add(fixtureBytes('ode-to-joy'));
		const tab = getTab(library, kept);
		const audio = clickTrack(1);
		attachAudioFile(library, kept, audio, { label: 'Clicks' });
		const list = createPlaylist(library, 'Mine');
		addToPlaylist(library, list.id, kept);
		// Goes to the archive, which the backup leaves out.
		deleteTab(library, await add(variant('ode-to-joy', 'gone')));
		writeFileSync(path.join(library.blobDir, '.half.tmp'), 'half');

		const response = await backup();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('application/x-tar');
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('content-disposition')).toMatch(
			/^attachment; filename="tabster-backup-\d{4}-\d\d-\d\d\.tar"/
		);
		const archive = Buffer.from(await response.arrayBuffer());
		expect(archive.length).toBe(Number(response.headers.get('content-length')));
		expect(beside()).toEqual(['archive', 'blobs']);

		const files = untar(archive);
		expect(files.map((file) => file.name)).toEqual([
			'tabster.db',
			...readdirSync(library.blobDir)
				.filter((name) => !name.startsWith('.'))
				.sort()
				.map((hash) => `blobs/${hash}`)
		]);
		expect(files).toHaveLength(3);
		const dir = mkdtempSync(path.join(tmpdir(), 'tabster-restored-'));
		mkdirSync(path.join(dir, 'blobs'));
		for (const file of files) writeFileSync(path.join(dir, file.name), file.bytes);
		const restored = openLibrary(dir);
		try {
			expect(getTab(restored, kept)).toEqual(tab);
			expect(playlistItems(restored, list.id).map((item) => item.id)).toEqual([kept]);
			const { bytes } = getCurrentFile(restored, kept)!;
			expect(new Uint8Array(bytes)).toEqual(fixtureBytes('ode-to-joy'));
			expect(parseScore(bytes).score.title).toBe('Ode to Joy');
			expect(listAudio(restored, kept)).toMatchObject([{ label: 'Clicks', size: audio.length }]);
		} finally {
			closeLibrary(restored);
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('removes the database’s copy when the download is broken off', async () => {
		await add(fixtureBytes('ode-to-joy'));
		const started = (await backup()).body!.getReader();
		await started.read();
		expect(beside()).toHaveLength(2);
		await started.cancel();
		await expect.poll(beside).toEqual(['blobs']);
		// Not read at all, as for a HEAD request.
		await (await backup()).body!.cancel();
		await expect.poll(beside).toEqual(['blobs']);
	});

	it('fails rather than leave out a file that went meanwhile', async () => {
		const id = await add(variant('ode-to-joy', 'x'.repeat(200_000)));
		const response = await backup();
		deleteTab(library, id);
		await expect(response.arrayBuffer()).rejects.toThrow();
		await expect.poll(beside).toEqual(['archive', 'blobs']);
		expect(existsSync(path.join(library.dataDir, 'tabster.db'))).toBe(true);
	});
});
