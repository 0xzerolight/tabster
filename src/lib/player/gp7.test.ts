import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { Editor } from '#lib/editor/editor.js';
import { guitarTex } from '#lib/editor/testing.js';
import { exportGp7 } from './gp7';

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
