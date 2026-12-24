import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import type { Library } from './library';
import {
	addToPlaylist,
	createPlaylist,
	deletePlaylist,
	getPlaylist,
	listPlaylists,
	moveInPlaylist,
	playlistItems,
	playlistPosition,
	removeFromPlaylist,
	renamePlaylist,
	validatePlaylistName
} from './playlists';
import { deleteTab, getTab, importFile } from './tabs';
import { createTestLibrary, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

async function imported(tag: string): Promise<Tab> {
	const result = await importFile(library, variant('greensleeves', tag), `Folk - ${tag}.alphatex`);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab;
}

const titles = (id: number) => playlistItems(library, id).map((item) => item.title);

describe('playlists', () => {
	it('are created, listed by name, renamed and deleted without their tabs', async () => {
		const warmUps = createPlaylist(library, 'warm-ups');
		const ballads = createPlaylist(library, 'Ballads');
		expect(warmUps).toMatchObject({ name: 'warm-ups', tabCount: 0 });
		expect(listPlaylists(library).map((playlist) => playlist.name)).toEqual([
			'Ballads',
			'warm-ups'
		]);
		expect(renamePlaylist(library, warmUps.id, 'Warm-ups')!.name).toBe('Warm-ups');
		expect(renamePlaylist(library, 9999, 'x')).toBeNull();

		const tab = await imported('A');
		addToPlaylist(library, ballads.id, tab.id);
		expect(deletePlaylist(library, ballads.id)).toBe(true);
		expect(deletePlaylist(library, ballads.id)).toBe(false);
		expect(getPlaylist(library, ballads.id)).toBeNull();
		expect(getTab(library, tab.id)).not.toBeNull();
	});

	it('are listed with an accented name where its plain letters would be', () => {
		for (const name of ['Zebra', 'Übungen', 'abends', 'Tänze', 'Tango']) {
			createPlaylist(library, name);
		}
		expect(listPlaylists(library).map((playlist) => playlist.name)).toEqual([
			'abends',
			'Tango',
			'Tänze',
			'Übungen',
			'Zebra'
		]);
	});

	it('validates names', () => {
		expect(validatePlaylistName({ name: '  Sunday   set ' })).toEqual({ name: 'Sunday set' });
		for (const body of [{ name: '   ' }, { name: 3 }, {}, null, ['x'], { name: 'x'.repeat(201) }]) {
			expect(validatePlaylistName(body)).toEqual({ error: expect.any(String) as unknown });
		}
	});
});

describe('playlist membership', () => {
	it('appends tabs once each, and removes them', async () => {
		const list = createPlaylist(library, 'Set');
		const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(imported));
		expect(addToPlaylist(library, list.id, b.id)).toBe('added');
		expect(addToPlaylist(library, list.id, a.id)).toBe('added');
		expect(addToPlaylist(library, list.id, b.id)).toBe('present');
		expect(addToPlaylist(library, list.id, c.id)).toBe('added');
		expect(titles(list.id)).toEqual(['B', 'A', 'C']);
		expect(getPlaylist(library, list.id)!.tabCount).toBe(3);

		expect(removeFromPlaylist(library, list.id, a.id)).toBe(true);
		expect(removeFromPlaylist(library, list.id, a.id)).toBe(false);
		expect(titles(list.id)).toEqual(['B', 'C']);
		expect(addToPlaylist(library, list.id, a.id)).toBe('added');
		expect(titles(list.id)).toEqual(['B', 'C', 'A']);
	});

	it('refuses unknown playlists and tabs', async () => {
		const list = createPlaylist(library, 'Set');
		expect(addToPlaylist(library, 9999, (await imported('A')).id)).toBe('no-playlist');
		expect(addToPlaylist(library, list.id, 9999)).toBe('no-tab');
	});

	it('drops a deleted tab', async () => {
		const list = createPlaylist(library, 'Set');
		const [a, b] = await Promise.all(['A', 'B'].map(imported));
		addToPlaylist(library, list.id, a.id);
		addToPlaylist(library, list.id, b.id);
		deleteTab(library, a.id);
		expect(titles(list.id)).toEqual(['B']);
	});

	it('says which playlists hold a tab', async () => {
		const [one, two] = [createPlaylist(library, 'One'), createPlaylist(library, 'Two')];
		const tab = await imported('A');
		addToPlaylist(library, two.id, tab.id);
		expect(listPlaylists(library, tab.id).map((playlist) => playlist.hasTab)).toEqual([
			false,
			true
		]);
		expect(listPlaylists(library)[0]).not.toHaveProperty('hasTab');
		expect(one.tabCount).toBe(0);
	});
});

describe('moveInPlaylist', () => {
	it('moves a tab to a position, clamped, and keeps the order', async () => {
		const list = createPlaylist(library, 'Set');
		const tabs = await Promise.all(['A', 'B', 'C', 'D'].map(imported));
		for (const tab of tabs) addToPlaylist(library, list.id, tab.id);
		const [a, b, c, d] = tabs.map((tab) => tab.id);

		expect(moveInPlaylist(library, list.id, c, 1)).toEqual([c, a, b, d]);
		expect(titles(list.id)).toEqual(['C', 'A', 'B', 'D']);
		expect(moveInPlaylist(library, list.id, c, 3)).toEqual([a, b, c, d]);
		expect(moveInPlaylist(library, list.id, a, 99)).toEqual([b, c, d, a]);
		expect(moveInPlaylist(library, list.id, a, -5)).toEqual([a, b, c, d]);
		expect(moveInPlaylist(library, list.id, 9999, 1)).toBeNull();
	});
});

describe('playlistPosition', () => {
	it('gives the position and the neighbours', async () => {
		const list = createPlaylist(library, 'Set');
		const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(imported));
		for (const tab of [a, b, c]) addToPlaylist(library, list.id, tab.id);
		expect(playlistPosition(library, list.id, a.id)).toEqual({
			playlist: { id: list.id, name: 'Set' },
			position: 1,
			count: 3,
			previous: null,
			next: { id: b.id, title: 'B' }
		});
		expect(playlistPosition(library, list.id, b.id)).toMatchObject({
			position: 2,
			previous: { id: a.id },
			next: { id: c.id }
		});
		expect(playlistPosition(library, list.id, c.id)).toMatchObject({ position: 3, next: null });
		expect(playlistPosition(library, list.id, (await imported('D')).id)).toBeNull();
		expect(playlistPosition(library, 9999, a.id)).toBeNull();
	});
});
