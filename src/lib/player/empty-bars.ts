// A bar the track rests through is drawn as narrow as a single short note, as
// on Songsterr, instead of as wide as a whole bar's rest; one that words are
// sung in is as wide as they need (another track's, shown under it). alphaTab spaces a
// beat by its display duration, which it lets a score override; the override
// is set on the rests of such bars for drawing only. It is taken off again
// while the score is edited (`widenBars`): alphaTab also reads it when it
// works out playback times, so it must not be there when a staff is finished.

import type * as alphaTab from '@coderline/alphatab';
import { lyricLines, lyricStaff, roomForWords } from './lyrics';

type Score = alphaTab.model.Score;
type Beat = alphaTab.model.Beat;

/** The display length of a bar without notes: a 32nd note's. */
export const EMPTY_BAR_TICKS = 120;

/**
 * The display length alphaTab draws a beat of so many pixels for, at its own
 * spacing: 6.5 px for 30 ticks, and √2 times as wide for twice the length
 * (`BarLayoutingInfo`).
 */
const ticksFor = (width: number) => 30 * (width / 6.5) ** 2;

/** The beats narrowed here, so only this module's overrides are ever taken off. */
const narrowed = new WeakSet<Beat>();

/**
 * The display lengths that give a resting bar's first voice `room` pixels,
 * each rest its part of them by its time: a moment of the bar is then drawn
 * where the words expect it.
 */
function lengthsFor(beats: readonly Beat[], room: number): number[] {
	const total = beats.reduce((sum, beat) => sum + beat.playbackDuration, 0);
	return beats.map((beat) => ticksFor((room * beat.playbackDuration) / total));
}

/**
 * Narrows every bar without notes and gives back its width to a bar that got
 * some. `wordWidth` measures a word at 100% zoom where the page draws the
 * song's words under the staff: bars with words keep the room for them.
 */
export function narrowEmptyBars(score: Score, wordWidth?: (text: string) => number): void {
	score.tracks.forEach((track, index) => {
		const sung = wordWidth ? lyricStaff(score, index) : null;
		const lines = sung ? lyricLines(sung) : [];
		for (const staff of track.staves) {
			for (const bar of staff.bars) {
				// Where the track's other staff plays, its notes set the bar's width.
				const rests = track.staves.every((other) => other.bars[bar.index].isRestOnly);
				const room =
					rests && sung && wordWidth ? roomForWords(sung.bars[bar.index], lines, wordWidth) : 0;
				bar.voices.forEach((voice, at) => {
					const shared = EMPTY_BAR_TICKS / voice.beats.length;
					const lengths = at === 0 && room > 0 ? lengthsFor(voice.beats, room) : null;
					voice.beats.forEach((beat, each) => {
						const ours = narrowed.has(beat);
						if (bar.isRestOnly && (ours || beat.overrideDisplayDuration === undefined)) {
							beat.overrideDisplayDuration = Math.max(shared, lengths?.[each] ?? 0);
							narrowed.add(beat);
						} else if (ours) {
							beat.overrideDisplayDuration = undefined;
							narrowed.delete(beat);
						}
					});
				});
			}
		}
	});
}

/** Gives every narrowed bar its width back. */
export function widenBars(score: Score): void {
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			for (const bar of staff.bars) {
				for (const voice of bar.voices) {
					for (const beat of voice.beats) {
						if (!narrowed.has(beat)) continue;
						beat.overrideDisplayDuration = undefined;
						narrowed.delete(beat);
					}
				}
			}
		}
	}
}
