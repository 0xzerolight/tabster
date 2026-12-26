import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { exportGp7 } from '#lib/player/gp7.js';
import { fixtureText } from '#lib/server/testing.js';
import { barList, changedBars, compareScores, scoreJson } from './compare';
import type { Editor } from './editor';
import { editorFor, LINKED, reopened } from './testing';

const ode = () => editorFor(fixtureText('ode-to-joy'));

function at(editor: Editor, bar: number, beat = 0): Editor {
	editor.caret = { ...editor.caret, bar, beat, string: 6 };
	return editor;
}

/** The score as a saved revision: written as Guitar Pro 7 and read back. */
function saved(editor: Editor) {
	const bytes = new alphaTab.exporter.Gp7Exporter().export(editor.score, null);
	return scoreJson(alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes));
}

/** The fixture as uploaded: read from its alphaTex. */
const uploaded = () =>
	scoreJson(alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy')));

describe('changedBars', () => {
	it('aligns the bars around insertions, deletions and changes', () => {
		expect(changedBars(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual({ older: [], newer: [] });
		expect(changedBars(['a', 'b', 'c'], ['a', 'x', 'b', 'c'])).toEqual({ older: [], newer: [1] });
		expect(changedBars(['a', 'b', 'c', 'd'], ['a', 'c', 'd'])).toEqual({ older: [1], newer: [] });
		expect(changedBars(['a', 'b', 'c', 'd'], ['a', 'B', 'c', 'D'])).toEqual({
			older: [1, 3],
			newer: [1, 3]
		});
		expect(changedBars(['a', 'b'], ['b', 'a'])).toEqual({ older: [0], newer: [1] });
		expect(changedBars([], ['a'])).toEqual({ older: [], newer: [0] });
	});

	it('names bar ranges from 1', () => {
		expect(barList([1, 4, 5, 6, 8])).toBe('2, 5–7, 9');
		expect(barList([])).toBe('');
	});
});

describe('compareScores', () => {
	it('finds nothing between an upload and its unchanged save', () => {
		const changes = compareScores(uploaded(), saved(ode()));
		expect(changes.map((track) => [track.older, track.newer, track.settings])).toEqual([
			[[], [], false],
			[[], [], false],
			[[], [], false]
		]);
	});

	it('finds nothing where the save only groups the notes by their metre', () => {
		const settings = new alphaTab.Settings();
		const file = alphaTab.importer.ScoreLoader.loadAlphaTex(
			'\\track "Piano" \\staff { score } \\ts (12 8) \\beaming (8 2 2 2 2) :1 C4 | :1 C4 | \\ts (4 4) :1 C4 |'
		);
		const older = new alphaTab.exporter.Gp7Exporter().export(file, settings);
		const read = (bytes: Uint8Array) => alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes);
		const changes = compareScores(
			scoreJson(read(older)),
			scoreJson(read(exportGp7(read(older), settings)))
		);
		expect(changes).toMatchObject([{ older: [], newer: [], settings: false }]);
	});

	it('marks the edited bar of the edited track only', () => {
		const base = uploaded();
		const editor = at(ode(), 2);
		editor.typeDigit(7, 0);
		const changes = compareScores(base, saved(editor));
		expect(changes[0]).toMatchObject({ name: 'Lead Guitar', older: [2], newer: [2] });
		expect(changes[1]).toMatchObject({ older: [], newer: [] });
	});

	it('marks one bar only among notes linked to each other and bends', () => {
		const base = saved(editorFor(LINKED));
		const again = compareScores(base, saved(editorFor(LINKED)));
		expect(again[0]).toMatchObject({ older: [], newer: [], settings: false });
		const editor = at(editorFor(LINKED), 0, 1);
		editor.typeDigit(3, 0);
		const [once] = compareScores(base, saved(editor));
		expect(once).toMatchObject({ older: [0], newer: [0], settings: false });
	});

	it('takes a bend for the same after another save', () => {
		const first = editorFor(LINKED);
		// Fractions of a bend come out of a file a hair off what went in.
		first.score.tracks[0].staves[0].bars[1].voices[0].beats[0].notes[0].bendPoints![1].offset = 22.4;
		const second = reopened(reopened(first.score));
		expect(compareScores(scoreJson(first.score), scoreJson(second))[0]).toMatchObject({
			older: [],
			newer: []
		});
	});

	it('marks an inserted bar in the newer revision and a deleted one in the older', () => {
		const base = saved(ode());
		const inserted = at(ode(), 3);
		inserted.insertBar('after');
		expect(compareScores(base, saved(inserted)).map((track) => track.newer)).toEqual([
			[4],
			[4],
			[4]
		]);
		const deleted = at(ode(), 5);
		deleted.deleteBar();
		const changes = compareScores(base, saved(deleted));
		expect(changes.slice(0, 2).map((track) => [track.older, track.newer])).toEqual([
			[[5], []],
			[[5], []]
		]);
		// The drums play bars 6 and 7 alike: either one is the deleted bar.
		expect(changes[2].older).toHaveLength(1);
		expect(changes[2].newer).toEqual([]);
	});

	it('marks a time signature or tempo change in every track and notes changed settings', () => {
		const base = saved(ode());
		const editor = at(ode(), 4);
		editor.setTempo(80);
		const next = saved(editor);
		next.tracks[1].settings = 'other';
		const changes = compareScores(base, next);
		expect(changes.map((track) => track.newer)).toEqual([[4], [4], [4]]);
		expect(changes.map((track) => track.settings)).toEqual([false, true, false]);
	});

	describe('after tracks came or went', () => {
		const track = (name: string, bars: string[], settings = name) => ({ name, settings, bars });
		const score = (...tracks: ReturnType<typeof track>[]) => ({ masterBars: ['', ''], tracks });
		const a = track('A', ['1', '2']);
		const b = track('B', ['3', '4']);
		const c = track('C', ['5', '6']);
		const pairs = (changes: ReturnType<typeof compareScores>) =>
			changes.map((each) => [each.name, each.olderTrack, each.newerTrack]);

		it('compares the tracks after a deleted one with themselves', () => {
			const base = saved(ode());
			const editor = ode();
			editor.deleteTrack();
			const changes = compareScores(base, saved(editor));
			expect(changes).toMatchObject([
				{ olderTrack: 1, newerTrack: 0, older: [], newer: [], settings: false },
				{ olderTrack: 2, newerTrack: 1, older: [], newer: [], settings: false },
				{ name: 'Lead Guitar', olderTrack: 0, newerTrack: null, newer: [], settings: true }
			]);
			expect(changes[2].older).toHaveLength(base.masterBars.length);
		});

		it('shows an added track as only in the newer revision', () => {
			expect(compareScores(score(a, c), score(a, b, c))).toMatchObject([
				{ name: 'A', older: [], newer: [], settings: false },
				{ name: 'B', olderTrack: null, newerTrack: 1, older: [], newer: [0, 1], settings: true },
				{ name: 'C', olderTrack: 1, newerTrack: 2, older: [], newer: [], settings: false }
			]);
		});

		it('tells tracks of the same name and settings apart by their bars', () => {
			const first = track('Guitar', ['1', '2']);
			const second = track('Guitar', ['3', '4']);
			expect(pairs(compareScores(score(first, second), score(second)))).toEqual([
				['Guitar', 1, 0],
				['Guitar', 0, null]
			]);
		});

		it('pairs a changed track by its name, a renamed one by its place', () => {
			const retuned = track('B', ['3', '4'], 'B, drop D');
			expect(pairs(compareScores(score(a, b, c), score(retuned, c)))).toEqual([
				['B', 1, 0],
				['C', 2, 1],
				['A', 0, null]
			]);
			const renamed = track('Lead', ['1', '2']);
			expect(compareScores(score(a, b), score(renamed, b))).toMatchObject([
				{ name: 'Lead', olderTrack: 0, newerTrack: 0, older: [], newer: [], settings: true },
				{ name: 'B', olderTrack: 1, newerTrack: 1, settings: false }
			]);
		});
	});
});
