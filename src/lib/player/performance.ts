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
// Strums: written as one moment, a chord's strings are struck one after the
// other as the pick crosses them, the first the hardest. A chord by itself is
// struck fast; in a run of chords the hand swings down and up in time and
// crosses the strings more slowly. A string only ever starts later than
// written: a note moved earlier would be lost when playback starts or loops
// at its beat.
//
// Strength: no two strokes are equally hard. The first beat of a bar is
// leaned on, an upstroke is lighter, and each note differs a little from the
// last.
//
// Hands: the fingers of a chord on a keyboard (or a harp) do not land in the
// same instant. Each key sounds a few milliseconds after the chord's moment,
// never before it.
//
// Pure (no DOM, no alphaTab).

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
 * The playback speed a short take has to last a note at. Slower (down to 15%)
 * the longest notes on one fade a little early; held to that speed, notes of
 * a third of a second would repeat one recording at every speed.
 */
const SLOW = 0.25;

/**
 * The share of a short take's length a note may fill at that speed: the take
 * plays faster than recorded on the keys above its own and under a bend, and
 * fades out at its end.
 */
const SHORT_TAKE_USE = 0.75;

/** A chord as a hand strums it. */
export interface Chord {
	/** The tick it is written at. */
	tick: number;
	/** The strings struck, as alphaTab numbers them: 1 is the lowest. */
	strings: readonly number[];
	/** Seconds to the nearest chord beside it in a run of chords; 0 for a chord struck by itself. */
	spacing: number;
	/** An upstroke: from the highest string to the lowest. */
	up: boolean;
}

/** Seconds from one string to the next in a chord struck by itself: 8 to 15 ms across six. */
const STRUCK = { min: 0.0016, max: 0.003 };
/**
 * In a run of chords the pick crosses six strings in this share of the hand's
 * way down and up again (twice the time from chord to chord), in `SLOWEST`
 * seconds at most.
 */
const SWING_SHARE = 0.11;
const SLOWEST = 0.04;
const STRINGS = 6;
/** Decibels each string is softer than the one struck before it. */
const NEXT_STRING = -0.4;
/** Decibels the first beat of a bar and an upstroke are louder than written, and how far any note may differ. */
const DOWNBEAT = 1;
const UPSTROKE = -1.5;
const SPREAD = 0.7;
/** Seconds from the first key of a chord struck by hand to its last, at most. */
const HANDS = 0.008;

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
	 * one only for a note it outlasts at a slow speed), and not the one
	 * its string played last.
	 */
	take(
		string: number,
		tick: number,
		seconds: number,
		tails: readonly number[],
		slurred = false
	): number {
		const lasting = tails
			.map((_, take) => take)
			.filter((take) => tails[take] >= tails[0] || seconds <= tails[take] * SLOW * SHORT_TAKE_USE);
		const last = this.#last.get(string);
		// The string goes on sounding: the same recording session's note beside the last.
		if (slurred && last !== undefined && lasting.includes(last)) return last;
		const free = lasting.length > 1 ? lasting.filter((take) => take !== last) : lasting;
		const take = free[Math.floor(chance(this.#track, string, tick) * free.length)];
		this.#last.set(string, take);
		return take;
	}

	/**
	 * When a string of a chord is struck, in seconds after the chord's first,
	 * and how hard, in decibels beside it.
	 */
	strum(chord: Chord, string: number): { delay: number; gain: number } {
		const order = [...chord.strings].sort((a, b) => (chord.up ? b - a : a - b));
		const place = order.indexOf(string);
		if (place <= 0) return { delay: 0, gain: 0 };
		const gap =
			chord.spacing > 0
				? Math.min(SLOWEST, SWING_SHARE * 2 * chord.spacing) / (STRINGS - 1)
				: STRUCK.min + chance(this.#track, chord.tick, 1) * (STRUCK.max - STRUCK.min);
		return { delay: place * gap, gain: place * NEXT_STRING };
	}

	/**
	 * When a key of a chord struck by hand sounds, in seconds after the chord's
	 * moment.
	 */
	spread(key: number, tick: number): number {
		return chance(this.#track, key, tick, 5) * HANDS;
	}

	/** Decibels a note is struck harder than written. */
	strength(string: number, tick: number, downbeat: boolean, upstroke: boolean): number {
		const own = (chance(this.#track, string, tick, 2) * 2 - 1) * SPREAD;
		return (downbeat ? DOWNBEAT : 0) + (upstroke ? UPSTROKE : 0) + own;
	}
}
