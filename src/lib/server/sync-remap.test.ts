import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { blankColumn, insertColumns, refinishScore, removeColumns } from '#lib/editor/structure.js';
import type { SyncPoint } from '#lib/types.js';
import { attachYouTube, getAudio, updateAudio } from './audio';
import { saveDraft, saveDraftAsRevision } from './drafts';
import { addRevision, deleteRevision, restoreRevision, setCurrentRevision } from './revisions';
import { mapBars, remapSync } from './sync-remap';
import { importFile } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureText, type TestLibrary } from './testing';

describe('mapBars', () => {
	const bars = (text: string) => text.split(' ');

	it('maps equal lists straight across', () => {
		expect(mapBars(bars('a b c'), bars('a b c'))).toEqual([0, 1, 2]);
	});

	it('moves the bars after an inserted one', () => {
		expect(mapBars(bars('a b c d'), bars('a b x c d'))).toEqual([0, 1, 3, 4]);
		expect(mapBars(bars('a b'), bars('x a b'))).toEqual([1, 2]);
		expect(mapBars(bars('a b'), bars('a b x'))).toEqual([0, 1]);
	});

	it('drops a deleted bar and moves the ones after it', () => {
		expect(mapBars(bars('a b c d'), bars('a c d'))).toEqual([0, -1, 1, 2]);
		expect(mapBars(bars('a b c'), bars('b c'))).toEqual([-1, 0, 1]);
		expect(mapBars(bars('a b c'), bars('a b'))).toEqual([0, 1, -1]);
	});

	it('pairs changed bars between kept ones by position', () => {
		expect(mapBars(bars('a b c'), bars('a B c'))).toEqual([0, 1, 2]);
		// Two bars became three: the first two pair, the third is new.
		expect(mapBars(bars('a b c d'), bars('a B C X d'))).toEqual([0, 1, 2, 4]);
		// Three became one: the others are gone.
		expect(mapBars(bars('a b c d e'), bars('a B e'))).toEqual([0, 1, -1, -1, 2]);
	});

	it('maps by position when nothing is the same', () => {
		expect(mapBars(bars('a b c'), bars('x y'))).toEqual([0, 1, -1]);
		expect(mapBars([], bars('x y'))).toEqual([]);
		expect(mapBars(bars('a'), [])).toEqual([-1]);
	});

	it('tells repeated bars apart by where they are', () => {
		expect(mapBars(bars('a b a b a b'), bars('a b x a b a b'))).toEqual([0, 1, 3, 4, 5, 6]);
	});
});

describe('remapSync', () => {
	it('moves each point to its bar’s new place and keeps its pass and time', () => {
		const points: SyncPoint[] = [
			{ bar: 0, occurrence: 0, time: 100 },
			{ bar: 1, occurrence: 0, time: 2100 },
			{ bar: 1, occurrence: 1, time: 6100 },
			{ bar: 2, occurrence: 0, time: 8100 }
		];
		expect(remapSync(points, [0, 2, -1])).toEqual([
			{ bar: 0, occurrence: 0, time: 100 },
			{ bar: 2, occurrence: 0, time: 2100 },
			{ bar: 2, occurrence: 1, time: 6100 }
		]);
	});

	it('leaves out a point on a bar the older file never had', () => {
		expect(remapSync([{ bar: 9, occurrence: 0, time: 5 }], [0, 1])).toEqual([]);
	});
});

describe('sync points follow their bars to another revision', () => {
	let context: TestLibrary;
	let tabId: number;
	let audioId: number;

	/** A point per bar of Ode to Joy (8 bars of 2 s), 250 ms into the recording. */
	const POINTS: SyncPoint[] = Array.from({ length: 8 }, (_, bar) => ({
		bar,
		occurrence: 0,
		time: 250 + bar * 2000
	}));

	/** The fixture as the editor would save it after `edit`, as Guitar Pro 7. */
	function edited(edit: (score: alphaTab.model.Score) => void): Uint8Array<ArrayBuffer> {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		edit(score);
		refinishScore(score, null);
		return new Uint8Array(new alphaTab.exporter.Gp7Exporter().export(score, null));
	}
	const withBarAfter = (bar: number) =>
		edited((score) => insertColumns(score, bar + 1, [blankColumn(score, bar)]));
	const withoutBar = (bar: number) => edited((score) => void removeColumns(score, bar, 1));

	const bars = () => getAudio(context.library, tabId, audioId)!.sync.map((point) => point.bar);
	const times = () => getAudio(context.library, tabId, audioId)!.sync.map((point) => point.time);

	function save(bytes: Uint8Array) {
		expect(saveDraft(context.library, tabId, bytes)).not.toBeNull();
		const result = saveDraftAsRevision(context.library, tabId);
		if (result.status !== 'saved') throw new Error(result.status);
		return result.revision;
	}

	beforeEach(() => {
		context = createTestLibrary();
		const imported = importFile(context.library, fixtureBytes('ode-to-joy'), 'ode-to-joy.alphatex');
		if (imported.status !== 'imported') throw new Error(imported.status);
		tabId = imported.tab.id;
		const attached = attachYouTube(context.library, tabId, 'https://youtu.be/dQw4w9WgXcQ');
		if (attached.status !== 'attached') throw new Error(attached.status);
		audioId = attached.audio.id;
		updateAudio(context.library, tabId, audioId, { sync: POINTS });
	});

	afterEach(() => context.cleanup());

	it('a saved draft with a bar inserted moves the points after it', () => {
		// The upload is alphaTex and the draft Guitar Pro 7: the same bars all the same.
		save(withBarAfter(1));
		expect(bars()).toEqual([0, 1, 3, 4, 5, 6, 7, 8]);
		expect(times()).toEqual(POINTS.map((point) => point.time));
	});

	it('a saved draft with a bar deleted drops its point', () => {
		save(withoutBar(2));
		expect(bars()).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(times()).toEqual(POINTS.filter((point) => point.bar !== 2).map((point) => point.time));
	});

	it('a saved draft with the same bars leaves the points alone', () => {
		save(edited(() => {}));
		expect(getAudio(context.library, tabId, audioId)!.sync).toEqual(POINTS);
	});

	it('a file with a sync point playback never reaches saves all the same', () => {
		// Bar 2 plays once, so its third pass does not exist.
		const file = `${fixtureText('ode-to-joy')}\n\\sync (0 0 0) \\sync (1 2 2000)`;
		const revision = addRevision(context.library, tabId, new TextEncoder().encode(file), {
			source: 'upload'
		});
		expect(revision?.number).toBe(2);
		expect(getAudio(context.library, tabId, audioId)!.sync).toEqual(POINTS);
	});

	it('restoring, deleting and choosing a revision each move them again', () => {
		const second = save(withBarAfter(1));
		expect(bars()).toEqual([0, 1, 3, 4, 5, 6, 7, 8]);
		// Revision 1 again, as revision 3.
		const third = restoreRevision(context.library, tabId, 1)!;
		expect(bars()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
		// Without revision 3 the current one is revision 2, with its extra bar.
		expect(deleteRevision(context.library, tabId, third.number)).toMatchObject({
			status: 'deleted',
			current: { id: second.id }
		});
		expect(bars()).toEqual([0, 1, 3, 4, 5, 6, 7, 8]);
		// A revision without the first bar: its point goes, the others move up.
		const fourth = save(withoutBar(0));
		expect(fourth.number).toBe(4);
		expect(bars()).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(times()).toEqual(POINTS.slice(1).map((point) => point.time));
		// Deleting a revision that is not the current one changes nothing.
		expect(deleteRevision(context.library, tabId, second.number).status).toBe('deleted');
		expect(bars()).toEqual([0, 1, 2, 3, 4, 5, 6]);
		expect(setCurrentRevision(context.library, tabId, 1)?.number).toBe(1);
		expect(bars()).toEqual([1, 2, 3, 4, 5, 6, 7]);
	});

	it('keeps the points of every source of the tab, and of no other tab', () => {
		const other = importFile(
			context.library,
			fixtureBytes('greensleeves'),
			'greensleeves.alphatex'
		);
		if (other.status !== 'imported') throw new Error(other.status);
		const elsewhere = attachYouTube(context.library, other.tab.id, 'https://youtu.be/dQw4w9WgXcQ');
		if (elsewhere.status !== 'attached') throw new Error(elsewhere.status);
		updateAudio(context.library, other.tab.id, elsewhere.audio.id, { sync: POINTS });
		const second = attachYouTube(context.library, tabId, 'https://youtu.be/9bZkp7q19f0');
		if (second.status !== 'attached') throw new Error(second.status);
		updateAudio(context.library, tabId, second.audio.id, { sync: POINTS.slice(2, 4) });

		save(withBarAfter(1));
		expect(bars()).toEqual([0, 1, 3, 4, 5, 6, 7, 8]);
		expect(
			getAudio(context.library, tabId, second.audio.id)!.sync.map((point) => point.bar)
		).toEqual([3, 4]);
		expect(getAudio(context.library, other.tab.id, elsewhere.audio.id)!.sync).toEqual(POINTS);
	});
});
