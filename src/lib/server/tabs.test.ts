import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '#lib/editor/editor.js';
import { describeScore } from '#lib/editor/testing.js';
import { downloadName } from '#lib/filename.js';
import type { Tab } from '#lib/types.js';
import { ArchiveError } from './archive';
import { attachAudioFile } from './audio';
import { hashBytes } from './blobs';
import { recordOpened } from './history';
import { contentDisposition } from './http';
import type { Library } from './library';
import { addRevision, restoreRevision } from './revisions';
import {
	countTabs,
	createBlankTab,
	deleteTab,
	getCurrentFile,
	getTab,
	importFile,
	listTabs,
	updateTab,
	validatePatch
} from './tabs';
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

afterEach(() => test.cleanup());

async function imported(bytes: Uint8Array, filename = 'upload.alphatex'): Promise<Tab> {
	const result = await importFile(library, bytes, filename);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab;
}

const blobs = () => readdirSync(library.blobDir).sort();
/** The archive's folders, and the files in each. */
const archive = () =>
	existsSync(library.archiveDir)
		? Object.fromEntries(
				readdirSync(library.archiveDir).map((folder) => [
					folder,
					readdirSync(path.join(library.archiveDir, folder)).sort()
				])
			)
		: {};

describe('importFile', () => {
	it('creates the tab, revision 1, its tracks and its blob', async () => {
		const bytes = fixtureBytes('ode-to-joy');
		const tab = await imported(bytes, 'ode-to-joy.alphatex');
		expect(tab).toMatchObject({
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven',
			album: 'Symphony No. 9',
			revisionCount: 1,
			revision: {
				number: 1,
				hash: hashBytes(bytes),
				size: bytes.length,
				format: 'alphatex',
				source: 'upload',
				note: '',
				tempo: 120,
				barCount: 8
			}
		});
		expect(tab.tracks.map((track) => track.name)).toEqual(['Lead Guitar', 'Bass', 'Drums']);
		expect(tab.createdAt).toMatch(/^\d{4}-\d\d-\d\dT/);
		expect(blobs()).toEqual([hashBytes(bytes)]);
		expect(getTab(library, tab.id)).toEqual(tab);
	});

	it('imports a Guitar Pro 7 file', async () => {
		const tab = await imported(fixtureGp7('scarborough-fair'), 'scarborough.gp');
		expect(tab.title).toBe('Scarborough Fair');
		expect(tab.revision.format).toBe('gp');
		expect(tab.tracks[0].tuningName).toBe('DADGAD');
	});

	it('falls back to the filename for a file without title and artist', async () => {
		const tab = await imported(fixtureBytes('greensleeves'), 'Traditional - Greensleeves.alphatex');
		expect(tab).toMatchObject({ title: 'Greensleeves', artist: 'Traditional' });
		const bare = await imported(variant('greensleeves', 'bare'), 'greensleeves.alphatex');
		expect(bare).toMatchObject({ title: 'greensleeves', artist: '' });
	});

	it('reports a file already stored as a duplicate of its tab and creates nothing', async () => {
		const bytes = fixtureBytes('ode-to-joy');
		const first = await imported(bytes);
		const again = await importFile(library, bytes, 'other name.alphatex');
		expect(again).toEqual({ status: 'duplicate', tab: first });
		expect(countTabs(library)).toBe(1);
		expect(blobs()).toHaveLength(1);
	});

	it('makes one tab of a file uploaded twice at once', async () => {
		const bytes = fixtureBytes('ode-to-joy');
		const [first, second] = await Promise.all([
			importFile(library, bytes, 'ode.alphatex'),
			importFile(library, bytes, 'ode copy.alphatex')
		]);
		expect(first.status).toBe('imported');
		expect(second).toEqual({ ...first, status: 'duplicate' });
		expect(countTabs(library)).toBe(1);
		expect(blobs()).toHaveLength(1);
	});

	it('reports a duplicate of a later revision too', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		const edit = variant('ode-to-joy', 'edited');
		await addRevision(library, tab.id, edit, { source: 'edit' });
		const result = await importFile(library, edit, 'x.alphatex');
		expect(result.status).toBe('duplicate');
		expect(result.status === 'duplicate' && result.tab.id).toBe(tab.id);
	});

	it('rejects junk and stores nothing', async () => {
		const junk: [Uint8Array, string][] = [
			[new Uint8Array(0), 'empty'],
			[new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), 'unreadable'],
			[new Uint8Array(2048).map((_, i) => (i * 7919) % 251), 'unreadable']
		];
		for (const [bytes, code] of junk) {
			const result = await importFile(library, bytes, 'junk.gp5');
			expect(result).toMatchObject({
				status: 'rejected',
				code,
				reason: expect.any(String) as unknown
			});
		}
		expect(countTabs(library)).toBe(0);
		expect(blobs()).toEqual([]);
	});

	it('rejects a file over the size limit before parsing it', async () => {
		test.cleanup();
		test = createTestLibrary({ maxFileBytes: 1024 * 1024 });
		library = test.library;
		const result = await importFile(library, new Uint8Array(1024 * 1024 + 1), 'big.gp5');
		expect(result).toEqual({
			status: 'rejected',
			code: 'too-large',
			reason: 'The file is larger than 1 MB.'
		});
		expect(blobs()).toEqual([]);
	});
});

describe('updateTab', () => {
	it('changes title, artist and album and keeps the search index in step', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		const updated = updateTab(library, tab.id, { title: 'Hymn', album: '' });
		expect(updated).toMatchObject({ title: 'Hymn', artist: 'Ludwig van Beethoven', album: '' });
		expect(updated!.updatedAt >= tab.updatedAt).toBe(true);
		expect(listTabs(library, { q: 'hymn' }).total).toBe(1);
		expect(listTabs(library, { q: 'ode' }).total).toBe(0);
		expect(updateTab(library, 9999, { title: 'x' })).toBeNull();
	});

	it('validates a patch', () => {
		expect(validatePatch({ title: '  New   name ', artist: 'A' })).toEqual({
			patch: { title: 'New name', artist: 'A' }
		});
		expect(validatePatch({ album: '' })).toEqual({ patch: { album: '' } });
		for (const body of [null, 'x', [], {}, { title: '' }, { title: 3 }, { tempo: 1 }]) {
			expect(validatePatch(body)).toEqual({ error: expect.any(String) as unknown });
		}
		expect(validatePatch({ title: 'x'.repeat(501) })).toEqual({
			error: expect.any(String) as unknown
		});
	});
});

describe('deleteTab', () => {
	it('removes the tab, its revisions, tracks and blobs', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		await addRevision(library, tab.id, variant('ode-to-joy', 'v2'), { source: 'edit' });
		expect(blobs()).toHaveLength(2);
		expect(deleteTab(library, tab.id)).toBe(true);
		expect(getTab(library, tab.id)).toBeNull();
		expect(library.db.prepare('SELECT count(*) FROM revisions').pluck().get()).toBe(0);
		expect(library.db.prepare('SELECT count(*) FROM tracks').pluck().get()).toBe(0);
		expect(blobs()).toEqual([]);
		expect(deleteTab(library, tab.id)).toBe(false);
	});

	it('moves its revisions and audio files to its archive folder, each file once', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		const second = variant('ode-to-joy', 'v2');
		await addRevision(library, tab.id, second, { source: 'edit' });
		await restoreRevision(library, tab.id, 1);
		const audio = clickTrack(1);
		attachAudioFile(library, tab.id, audio, { label: 'Live: take 1' });
		expect(deleteTab(library, tab.id)).toBe(true);

		const folder = `Ludwig van Beethoven - Ode to Joy (tab ${tab.id})`;
		expect(archive()).toEqual({
			[folder]: ['audio - Live take 1.wav', 'revision 1.alphatex', 'revision 2.alphatex']
		});
		const read = (name: string) =>
			new Uint8Array(readFileSync(path.join(library.archiveDir, folder, name)));
		expect(read('revision 1.alphatex')).toEqual(fixtureBytes('ode-to-joy'));
		expect(read('revision 2.alphatex')).toEqual(second);
		expect(read('audio - Live take 1.wav')).toEqual(audio);
		expect(blobs()).toEqual([]);
	});

	it('deletes nothing when its files cannot be archived', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		writeFileSync(library.archiveDir, 'not a folder');
		expect(() => deleteTab(library, tab.id)).toThrow(ArchiveError);
		expect(getTab(library, tab.id)).toEqual(tab);
		expect(blobs()).toEqual([tab.revision.hash]);
	});

	it('keeps a blob another tab’s revision still references', async () => {
		const shared = fixtureBytes('scarborough-fair');
		const first = await imported(shared);
		const second = await imported(fixtureBytes('ode-to-joy'));
		await addRevision(library, second.id, shared, { source: 'edit' });
		expect(blobs()).toHaveLength(2);
		deleteTab(library, first.id);
		expect(existsSync(path.join(library.blobDir, hashBytes(shared)))).toBe(true);
		expect(archive()).toEqual({});
		deleteTab(library, second.id);
		expect(blobs()).toEqual([]);
		expect(archive()).toEqual({
			[`Ludwig van Beethoven - Ode to Joy (tab ${second.id})`]: [
				'revision 1.alphatex',
				'revision 2.alphatex'
			]
		});
	});
});

describe('getCurrentFile', () => {
	it('returns the current revision’s bytes with a download name', async () => {
		const bytes = fixtureBytes('ode-to-joy');
		const tab = await imported(bytes);
		const file = getCurrentFile(library, tab.id)!;
		expect(new Uint8Array(file.bytes)).toEqual(bytes);
		expect(file.filename).toBe('Ludwig van Beethoven - Ode to Joy.alphatex');
		expect(file.contentType).toBe('text/plain; charset=utf-8');
		expect(getCurrentFile(library, 9999)).toBeNull();
		expect(downloadName('A/B: "C"', '', 'gp')).toBe('A B C.gp');
	});

	it('names a file whose name is cut at an emoji without cutting the emoji in half', async () => {
		const tab = await imported(variant('greensleeves', 'long'));
		updateTab(library, tab.id, { title: `${'a'.repeat(199)}🎸 and more`, artist: '' });
		const file = getCurrentFile(library, tab.id)!;
		expect(file.filename).toBe(`${'a'.repeat(199)}🎸.alphatex`);
		expect(contentDisposition(file.filename)).toContain(`${'a'.repeat(199)}%F0%9F%8E%B8.alphatex`);
	});
});

describe('listTabs', () => {
	// Titles and artists chosen so the three sorts give three different orders.
	const songs = [
		['Banana Boat', 'Calypso Crew'],
		['Apple Tree', 'Bluegrass Band'],
		['Cherry Waltz', 'Accordion Club'],
		['Ode to Joy', 'Ludwig van Beethoven'],
		['Für Elise', 'Ludwig van Beethoven']
	];

	beforeEach(async () => {
		// The fixture has no title or artist of its own, so both come from the filename.
		for (const [title, artist] of songs) {
			await imported(variant('greensleeves', title), `${artist} - ${title}.alphatex`);
		}
	});

	const titles = (query: Parameters<typeof listTabs>[1]) =>
		listTabs(library, query).items.map((item) => item.title);

	it('finds a word anywhere in the title, artist or album', async () => {
		await imported(variant('greensleeves', 'a'), 'RADWIMPS - 前前前世.alphatex');
		await imported(variant('greensleeves', 'b'), 'Lynyrd - Freebird.alphatex');
		expect(titles({ q: '前世' })).toEqual(['前前前世']);
		expect(titles({ q: 'wimps 前' })).toEqual(['前前前世']);
		expect(titles({ q: 'BIRD' })).toEqual(['Freebird']);
		// Not across the end of one name and the start of the next.
		expect(titles({ q: 'birdlynyrd' })).toEqual([]);
	});

	it('finds full-width names, and names whose accents are apart as in files from a Mac', async () => {
		const mac = 'カ\u3099ラス';
		await imported(variant('greensleeves', 'a'), 'Band - ＡＢＣの歌.alphatex');
		const { id, title } = await imported(variant('greensleeves', 'b'), `Bjo\u0308rk - ${mac}.gp`);
		expect(title).toBe('ガラス');
		await imported(variant('greensleeves', 'c'), 'Band - カラス.alphatex');
		for (const q of ['ABC', 'ＡＢＣ', 'abc の歌']) expect(titles({ q }), q).toEqual(['ＡＢＣの歌']);
		for (const q of ['ガラス', mac, 'ｶﾞﾗｽ', 'björk', 'bjork']) {
			expect(titles({ q }), q).toEqual(['ガラス']);
		}
		expect(titles({ artist: 'Bjo\u0308rk' })).toEqual(['ガラス']);
		// An edit stores and finds them the same way.
		const patch = validatePatch({ title: `${mac} 2`, album: 'ΑΣΜΑ' });
		if ('error' in patch) throw new Error(patch.error);
		expect(updateTab(library, id, patch.patch)?.title).toBe('ガラス 2');
		expect(titles({ q: 'ガラス 2' })).toEqual(['ガラス 2']);
		expect(titles({ q: 'ΑΣ' })).toEqual(['ガラス 2']);
	});

	it('takes punctuation in a search as the end of a word', async () => {
		await imported(variant('greensleeves', 'a'), 'AC DC - Back in Black.alphatex');
		expect(titles({ q: 'AC/DC "back"' })).toEqual(['Back in Black']);
		expect(titles({ q: "%_'" })).toHaveLength(6);
	});

	it('finds tabs by word prefix across title, artist and album', () => {
		expect(titles({ q: 'beet' })).toEqual(['Für Elise', 'Ode to Joy']);
		expect(titles({ q: 'ban' })).toEqual(['Apple Tree', 'Banana Boat']);
		expect(titles({ q: 'fur' })).toEqual(['Für Elise']);
		expect(titles({ q: 'ELISE' })).toEqual(['Für Elise']);
	});

	it('needs every word to match', () => {
		expect(titles({ q: 'ludwig ode' })).toEqual(['Ode to Joy']);
		expect(titles({ q: 'joy beethoven' })).toEqual(['Ode to Joy']);
		expect(titles({ q: 'ode calypso' })).toEqual([]);
	});

	it('returns nothing for a search without matches and everything for one without words', () => {
		const none = listTabs(library, { q: 'zzzz' });
		expect(none).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
		expect(listTabs(library, { q: ' "*()- ' }).total).toBe(5);
	});

	it('sorts by title, artist and date added in both directions', () => {
		expect(titles({ sort: 'title', dir: 'asc' })).toEqual([
			'Apple Tree',
			'Banana Boat',
			'Cherry Waltz',
			'Für Elise',
			'Ode to Joy'
		]);
		expect(titles({ sort: 'title', dir: 'desc' })[0]).toBe('Ode to Joy');
		expect(titles({ sort: 'artist', dir: 'asc' })).toEqual([
			'Cherry Waltz',
			'Apple Tree',
			'Banana Boat',
			'Für Elise',
			'Ode to Joy'
		]);
		expect(titles({ sort: 'added', dir: 'asc' })).toEqual(songs.map(([title]) => title));
		expect(titles({ sort: 'added', dir: 'desc' })).toEqual(songs.map(([title]) => title).reverse());
		expect(titles({})).toEqual(songs.map(([title]) => title).reverse());
	});

	it('sorts names with accents where their plain letters would be', async () => {
		for (const [title, artist] of [
			['Ärzte', 'Édith Piaf'],
			['Zebra', 'Zappa'],
			['café', 'Øystein'],
			['Cafe', 'edwin'],
			['Łódź', 'Pugliese']
		]) {
			await imported(variant('greensleeves', title), `${artist} - ${title}.alphatex`);
		}
		const byTitle = [
			'Apple Tree',
			'Ärzte',
			'Banana Boat',
			// The same letters: in the order they were added.
			'café',
			'Cafe',
			'Cherry Waltz',
			'Für Elise',
			'Łódź',
			'Ode to Joy',
			'Zebra'
		];
		expect(titles({ sort: 'title', dir: 'asc' })).toEqual(byTitle);
		expect(titles({ sort: 'title', dir: 'desc' })).toEqual(byTitle.toReversed());
		expect(
			listTabs(library, { sort: 'artist', dir: 'asc' }).items.map((item) => item.artist)
		).toEqual([
			'Accordion Club',
			'Bluegrass Band',
			'Calypso Crew',
			'Édith Piaf',
			'edwin',
			'Ludwig van Beethoven',
			'Ludwig van Beethoven',
			'Øystein',
			'Pugliese',
			'Zappa'
		]);
		// None is rated, so the title decides.
		expect(titles({ sort: 'difficulty', dir: 'asc' })).toEqual(byTitle);
	});

	it('sorts by last opened, tabs never opened last in both directions', () => {
		const id = (title: string) => listTabs(library, { q: title }).items[0].id;
		recordOpened(library, id('Cherry Waltz'));
		recordOpened(library, id('Apple Tree'));
		recordOpened(library, id('Cherry Waltz'));
		expect(titles({ sort: 'opened', dir: 'desc' }).slice(0, 2)).toEqual([
			'Cherry Waltz',
			'Apple Tree'
		]);
		expect(titles({ sort: 'opened', dir: 'asc' }).slice(0, 2)).toEqual([
			'Apple Tree',
			'Cherry Waltz'
		]);
		const [cherry, , banana] = listTabs(library, { sort: 'opened', dir: 'desc' }).items;
		expect(cherry.openedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
		expect(banana.openedAt).toBeNull();
	});

	it('sorts by difficulty, tabs without one last in both directions', () => {
		const rate = (title: string, difficulty: 'beginner' | 'intermediate' | 'advanced') =>
			updateTab(library, listTabs(library, { q: title }).items[0].id, { difficulty });
		rate('Ode to Joy', 'advanced');
		rate('Apple Tree', 'beginner');
		rate('Banana Boat', 'intermediate');
		rate('Cherry Waltz', 'beginner');
		expect(titles({ sort: 'difficulty', dir: 'asc' })).toEqual([
			'Apple Tree',
			'Cherry Waltz',
			'Banana Boat',
			'Ode to Joy',
			'Für Elise'
		]);
		expect(titles({ sort: 'difficulty', dir: 'desc' })).toEqual([
			'Ode to Joy',
			'Banana Boat',
			'Apple Tree',
			'Cherry Waltz',
			'Für Elise'
		]);
	});

	it('narrows to one artist by the whole name, whatever its case', () => {
		expect(titles({ artist: 'ludwig van beethoven', sort: 'title', dir: 'asc' })).toEqual([
			'Für Elise',
			'Ode to Joy'
		]);
		expect(titles({ artist: 'Ludwig' })).toEqual([]);
		expect(titles({ artist: 'Ludwig van Beethoven', q: 'ode' })).toEqual(['Ode to Joy']);
	});

	it('pages, clamping the page to the last one', () => {
		const first = listTabs(library, { sort: 'title', dir: 'asc', pageSize: 2, page: 1 });
		expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2, pageCount: 3 });
		expect(first.items.map((item) => item.title)).toEqual(['Apple Tree', 'Banana Boat']);
		const last = listTabs(library, { sort: 'title', dir: 'asc', pageSize: 2, page: 3 });
		expect(last.items.map((item) => item.title)).toEqual(['Ode to Joy']);
		expect(listTabs(library, { pageSize: 2, page: 99 }).page).toBe(3);
		expect(listTabs(library, { pageSize: 2, page: -1 }).page).toBe(1);
	});

	it('summarises each row’s tracks', async () => {
		const [item] = listTabs(library, { q: 'apple' }).items;
		expect(item).toMatchObject({
			title: 'Apple Tree',
			artist: 'Bluegrass Band',
			trackCount: 2,
			instruments: ['Guitar', 'Bass'],
			tuning: 'Drop D'
		});
		const ode = await imported(fixtureBytes('ode-to-joy'));
		const [row] = listTabs(library, { q: 'symphony' }).items;
		expect(row).toMatchObject({
			id: ode.id,
			trackCount: 3,
			instruments: ['Guitar', 'Bass', 'Drums'],
			tuning: 'E Standard'
		});
	});
});

describe('createBlankTab', () => {
	it('stores a Guitar Pro 7 file with one track of empty bars as revision 1', async () => {
		const tab = await createBlankTab(library, {
			title: 'Sketch',
			artist: '',
			track: { name: 'Lead', instrument: 29, tuning: [38, 45, 50, 55, 59, 64], capo: 0 },
			tempo: 140,
			timeSignature: { numerator: 6, denominator: 8 }
		});
		expect(tab).toMatchObject({ title: 'Sketch', revisionCount: 1 });
		expect(tab.revision).toMatchObject({ number: 1, source: 'edit', format: 'gp', tempo: 140 });
		expect(tab.tracks[0]).toMatchObject({ name: 'Lead', instrument: 29, tuningName: 'Drop D' });
		expect(listTabs(library).items.map((item) => item.title)).toEqual(['Sketch']);

		const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(
			getCurrentFile(library, tab.id)!.bytes
		);
		expect(
			score.masterBars.map((bar) => `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`)
		).toEqual(['6/8', '6/8', '6/8', '6/8']);
		expect(score.tracks[0].staves[0].tuning).toEqual([64, 59, 55, 50, 45, 38]);
		// The editor types into it straight away.
		const editor = new Editor(score, new alphaTab.Settings(), 0);
		editor.run('setFret', 5);
		expect(describeScore(score).split(' | ')[0]).toBe('4:5.1');
	});
});
