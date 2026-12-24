import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { Editor } from '#lib/editor/editor.js';
import { guitarTex } from '#lib/editor/testing.js';
import { fixtureText } from '#lib/server/testing.js';
import { CHOSEN_TUNING, isFretted } from '#lib/tunings.js';
import { exportGp7, gp7Request, writeGp7 } from './gp7';
import { applyDynamics, applyNotation } from './notation';

/**
 * A file with audio sync points (as Guitar Pro 8 writes them): bars 1-2
 * repeat once, with a point on each bar's second play.
 */
function syncedScore() {
	const settings = new alphaTab.Settings();
	const tex = guitarTex(
		String.raw`\ro :1 0.1 | \rc 2 :1 0.1 | :1 0.1 | :1 0.1
\sync (0 0 0) \sync (0 1 4000) \sync (1 1 6000) \sync (2 0 8000)`
	);
	const written = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
	const file = new alphaTab.exporter.Gp7Exporter().export(written, settings);
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(file, settings);
	return { score, settings, editor: new Editor(score, settings, 0) };
}

const points = (score: alphaTab.model.Score) =>
	score.exportFlatSyncPoints().map((point) => [point.barIndex, point.barOccurence]);

const exported = (score: alphaTab.model.Score, settings: alphaTab.Settings) =>
	points(alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGp7(score, settings), settings));

const ALL = [
	[0, 0],
	[0, 1],
	[1, 1],
	[2, 0]
];

describe('exportGp7', () => {
	it('keeps every sync point of a file that plays them all', () => {
		const { score, settings } = syncedScore();
		expect(points(score)).toEqual(ALL);
		expect(exported(score, settings)).toEqual(ALL);
	});

	it('writes a file once a repeat edit leaves points on bars that no longer play', () => {
		const { score, settings, editor } = syncedScore();
		editor.caret = { ...editor.caret, bar: 1 };
		expect(editor.setRepeatEnd(0)).not.toBeNull();
		expect(exported(score, settings)).toEqual([
			[0, 0],
			[2, 0]
		]);
		// The score keeps them, so undo brings them back into the file.
		expect(points(score)).toEqual(ALL);
		editor.undo();
		expect(exported(score, settings)).toEqual(ALL);
	});

	it('writes a file after a repeat start or a repeated bar is removed', () => {
		// The repeat now starts at bar 2: bar 1 plays once.
		const start = syncedScore();
		start.editor.caret = { ...start.editor.caret, bar: 1 };
		start.editor.toggleRepeatStart();
		expect(exported(start.score, start.settings)).toEqual([
			[0, 0],
			[1, 1],
			[2, 0]
		]);

		const deleted = syncedScore();
		deleted.editor.caret = { ...deleted.editor.caret, bar: 1 };
		expect(deleted.editor.deleteBar()).not.toBeNull();
		expect(exported(deleted.score, deleted.settings)).toEqual([
			[0, 0],
			[1, 0]
		]);
	});
});

describe('writeGp7', () => {
	/** The request as a worker gets it: a copy, in which nothing of the score is left. */
	const written = (score: alphaTab.model.Score, settings: alphaTab.Settings) =>
		writeGp7(structuredClone(gp7Request(score, settings)));

	it.each(['ode-to-joy', 'saints', 'greensleeves', 'scarborough-fair', 'amazing-grace'] as const)(
		'makes the same file from a copy of the score as from the score: %s',
		(name) => {
			const settings = new alphaTab.Settings();
			const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText(name), settings);
			for (const view of ['tab', 'score', 'both'] as const) {
				applyNotation(score, view);
				applyDynamics(score, score.tracks[0]);
				const before = JSON.stringify(alphaTab.model.JsonConverter.scoreToJson(score));
				const file = exportGp7(score, settings);
				expect(Buffer.compare(written(score, settings), file)).toBe(0);
				expect(JSON.stringify(alphaTab.model.JsonConverter.scoreToJson(score))).toBe(before);
			}
		}
	);

	it('keeps the sync points that play, and the recording in the file', () => {
		const { score, settings, editor } = syncedScore();
		score.backingTrack = new alphaTab.model.BackingTrack();
		score.backingTrack.rawAudioFile = Uint8Array.from({ length: 1000 }, (_, at) => at % 251);
		editor.caret = { ...editor.caret, bar: 1 };
		editor.setRepeatEnd(0);
		const file = written(score, settings);
		expect(Buffer.compare(file, exportGp7(score, settings))).toBe(0);
		const read = alphaTab.importer.ScoreLoader.loadScoreFromBytes(file, settings);
		expect(points(read)).toEqual([
			[0, 0],
			[2, 0]
		]);
		expect(read.backingTrack?.rawAudioFile).toHaveLength(1000);
		expect(points(score)).toEqual(ALL);
	});

	it('names a chosen tuning that would read as none', () => {
		const settings = new alphaTab.Settings();
		const tex = guitarTex(':1 0.1').replace('acousticguitarsteel', 'violin');
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(tex, settings);
		const [staff] = score.tracks[0].staves;
		staff.stringTuning.name = CHOSEN_TUNING;
		const file = written(score, settings);
		expect(Buffer.compare(file, exportGp7(score, settings))).toBe(0);
		const read = alphaTab.importer.ScoreLoader.loadScoreFromBytes(file, settings);
		expect(isFretted(read.tracks[0].staves[0])).toBe(true);
	});
});
