// What a player adds to the notes as written, decided note by note before
// realism.ts writes its MIDI. Nothing here is left to chance at play time:
// every choice is seeded by where the note stands in the tab, so a tab sounds
// the same on every play and in every export.
//
// Takes: Tabster's SoundFont holds some instruments' notes recorded several
// times (scripts/sounds/build.ts). The same recording twice running is what
// makes repeated notes sound like a machine, so a string never plays the same
// take twice in a row.
//
// Pure (no DOM, no alphaTab).

import { SPEED_LIMITS } from './state';

/**
 * A number from 0 (included) to 1, the same for the same whole numbers every
 * time: what stands in for chance.
 */
export function chance(...seeds: number[]): number {
	let hash = 0x9e3779b9;
	for (const seed of seeds) {
		hash = Math.imul(hash ^ seed, 0x85ebca6b);
		hash ^= hash >>> 13;
		hash = Math.imul(hash, 0xc2b2ae35);
		hash ^= hash >>> 16;
	}
	return (hash >>> 0) / 2 ** 32;
}

/**
 * The share of a short take's length a note may fill at the slowest playback
 * speed: the take plays faster than recorded on the keys above its own and
 * under a bend, and fades out at its end.
 */
const SHORT_TAKE_USE = 0.75;

/** The choices made for one track's notes, in the order they play. */
export class Performer {
	/** The take each string played last. */
	readonly #last = new Map<number, number>();
	readonly #track: number;

	constructor(track: number) {
		this.#track = track;
	}

	/**
	 * The take a note plays, from 0: one that lasts the note (`tails` holds the
	 * seconds each take lasts; those as long as the first always do, a shorter
	 * one only for a note it outlasts at the slowest speed), and not the one
	 * its string played last.
	 */
	take(string: number, tick: number, seconds: number, tails: readonly number[]): number {
		const slowest = SPEED_LIMITS.min / 100;
		const lasting = tails
			.map((_, take) => take)
			.filter(
				(take) => tails[take] >= tails[0] || seconds <= tails[take] * slowest * SHORT_TAKE_USE
			);
		const last = this.#last.get(string);
		const free = lasting.length > 1 ? lasting.filter((take) => take !== last) : lasting;
		const take = free[Math.floor(chance(this.#track, string, tick) * free.length)];
		this.#last.set(string, take);
		return take;
	}
}
