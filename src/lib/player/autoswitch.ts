// Auto-switch (an option in the track picker): during playback, while the
// chosen track rests for a while, the view moves to another track of the
// same instrument family that plays there, and back when the chosen track
// plays again, as Songsterr does. The plan is worked out from the score
// ahead of time, so the view moves as the rest starts, not after it.

import type * as alphaTab from '@coderline/alphatab';
import { instrumentFamily } from '#lib/music.js';
import { openingProgram } from './program';

/** What the planner needs to know of a track. */
export interface TrackActivity {
	/** The instrument family ("Guitar", "Drums", "Vocals"): only tracks of one family stand in for each other. */
	family: string;
	/** Per master bar, whether the track plays (a note sounds in the bar). */
	plays: readonly boolean[];
}

/** A rest this many bars long or longer moves the view. */
export const QUIET_BARS = 2;

/** Each track's family and the bars it plays in. */
export function trackActivity(score: alphaTab.model.Score): TrackActivity[] {
	return score.tracks.map((track) => {
		const percussion = track.staves.some((staff) => staff.isPercussion);
		const plays = score.masterBars.map(() => false);
		for (const staff of track.staves) {
			for (const bar of staff.bars) {
				if (bar.index >= plays.length || plays[bar.index]) continue;
				plays[bar.index] = bar.voices.some((voice) =>
					voice.beats.some((beat) => !beat.isRest && beat.notes.length > 0)
				);
			}
		}
		return { family: instrumentFamily(openingProgram(track), percussion, track.name), plays };
	});
}

/**
 * The track to show in each master bar, `chosen` being the one picked: the
 * chosen track wherever it plays or rests briefly. Through a rest of
 * `quiet` bars or more, a track of its family that plays: the one standing
 * in already while it still plays, else the one that plays most of the rest
 * of the rest (the first of them on a tie). A bar where none of them plays
 * keeps the one standing in.
 */
export function planSwitches(
	tracks: readonly TrackActivity[],
	chosen: number,
	quiet = QUIET_BARS
): number[] {
	const own = tracks[chosen];
	if (!own) return [];
	const plan = own.plays.map(() => chosen);
	const others = tracks
		.map((track, index) => ({ track, index }))
		.filter(({ track, index }) => index !== chosen && track.family === own.family);
	if (!others.length) return plan;

	let bar = 0;
	while (bar < plan.length) {
		if (own.plays[bar]) {
			bar++;
			continue;
		}
		let end = bar;
		while (end < plan.length && !own.plays[end]) end++;
		if (end - bar >= quiet) {
			let standIn: number | null = null;
			for (let at = bar; at < end; at++) {
				if (standIn === null || !tracks[standIn].plays[at]) {
					const playing = others.filter(({ track }) => track.plays[at]);
					const count = (plays: readonly boolean[]) => plays.slice(at, end).filter(Boolean).length;
					const best = playing.reduce<{ index: number; bars: number } | null>(
						(found, { track, index }) => {
							const bars = count(track.plays);
							return found && found.bars >= bars ? found : { index, bars };
						},
						null
					);
					if (best) standIn = best.index;
				}
				if (standIn !== null) plan[at] = standIn;
			}
		}
		bar = end;
	}
	return plan;
}
