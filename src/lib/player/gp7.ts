// The loaded score as a Guitar Pro 7 file, for the editor's draft and the
// Guitar Pro download: written as the file had it, not as the view shows it.

import * as alphaTab from '@coderline/alphatab';
import { withFileNotation } from './notation';

type Score = alphaTab.model.Score;

/** The score as a Guitar Pro 7 file, with the file's notation flags. */
export function exportGp7(score: Score, settings: alphaTab.Settings): Uint8Array<ArrayBuffer> {
	const bytes = withFileNotation(score, () =>
		withPlayedSyncPoints(score, () => new alphaTab.exporter.Gp7Exporter().export(score, settings))
	);
	return new Uint8Array(bytes);
}

/**
 * Runs `work` with only the sync points playback reaches on the score, then
 * puts every point back. An edit to the repeats or the bars can leave a point
 * on a bar occurrence that no longer plays; alphaTab's Guitar Pro writer
 * fails on such a point. The points stay on the score, so undo brings them
 * back into play.
 */
export function withPlayedSyncPoints<T>(score: Score, work: () => T): T {
	const all = score.exportFlatSyncPoints();
	if (all.length === 0) return work();
	const key = (bar: number, occurrence: number) => `${bar}:${occurrence}`;
	const reached = new Set(
		alphaTab.midi.MidiFileGenerator.generateSyncPoints(score).map((point) =>
			key(point.masterBarIndex, point.masterBarOccurence)
		)
	);
	const played = all.filter((point) => reached.has(key(point.barIndex, point.barOccurence)));
	if (played.length === all.length) return work();
	score.applyFlatSyncPoints(played);
	try {
		return work();
	} finally {
		score.applyFlatSyncPoints(all);
	}
}
