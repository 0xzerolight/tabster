// A bar the track rests through is drawn as narrow as a single short note, as
// on Songsterr, instead of as wide as a whole bar's rest. alphaTab spaces a
// beat by its display duration, which it lets a score override; the override
// is set on the rests of such bars for drawing only. It is taken off again
// while the score is edited (`widenBars`): alphaTab also reads it when it
// works out playback times, so it must not be there when a staff is finished.

import type * as alphaTab from '@coderline/alphatab';

type Score = alphaTab.model.Score;
type Beat = alphaTab.model.Beat;

/** The display length of a bar without notes: a 32nd note's. */
export const EMPTY_BAR_TICKS = 120;

/** The beats narrowed here, so only this module's overrides are ever taken off. */
const narrowed = new WeakSet<Beat>();

function eachBeat(score: Score, visit: (beat: Beat, restOnly: boolean, beats: number) => void) {
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			for (const bar of staff.bars) {
				const restOnly = bar.isRestOnly;
				for (const voice of bar.voices) {
					for (const beat of voice.beats) visit(beat, restOnly, voice.beats.length);
				}
			}
		}
	}
}

/** Narrows every bar without notes and gives back its width to a bar that got some. */
export function narrowEmptyBars(score: Score): void {
	eachBeat(score, (beat, restOnly, beats) => {
		const ours = narrowed.has(beat);
		if (restOnly && (ours || beat.overrideDisplayDuration === undefined)) {
			beat.overrideDisplayDuration = EMPTY_BAR_TICKS / beats;
			narrowed.add(beat);
		} else if (ours) {
			beat.overrideDisplayDuration = undefined;
			narrowed.delete(beat);
		}
	});
}

/** Gives every narrowed bar its width back. */
export function widenBars(score: Score): void {
	eachBeat(score, (beat) => {
		if (!narrowed.has(beat)) return;
		beat.overrideDisplayDuration = undefined;
		narrowed.delete(beat);
	});
}
