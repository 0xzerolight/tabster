// How a guitarist's fretting hand moves a string's pitch, as measured on
// recordings (scripts/sounds/reference.ts): slides, bends and vibrato. What
// bends.ts cannot say as MIDI bends, it tells the synthesizer (effects/strings.ts)
// in controllers of Tabster's own:
//
// - a slide crosses frets: its pitch climbs in steps of a semitone, each fret
//   standing for a moment. It takes a little of the string's sound, and a
//   wound string scrapes over each fret, which wakes its top end again: the
//   synthesizer takes the note up anew from the recording of the fret it goes
//   to (`GRIP_CONTROLLER`), as loud as it was;
// - a vibrato shakes in seconds, not in ticks: at half the playback speed a
//   hand shakes as fast as ever (`SHAKE_CONTROLLER`).
//
// Pure (no DOM, no alphaTab).

import { chance } from './performance';

/** General MIDI leaves controllers 104 to 106 undefined. */
export const GRIP_CONTROLLER = 104;
export const FADE_CONTROLLER = 105;
export const SHAKE_CONTROLLER = 106;

/** The key that stands for every note of a channel in what is said of one. */
export const ALL_KEYS = 128;
const KEYS = 256;

/** A sounding note (by the key it was struck as) goes on as the recording of another key, as if struck so many seconds ago: null for as long as it has rung. */
export interface Grip {
	key: number;
	from: number;
	age: number | null;
}
const NATURAL = 511;
export const packGrip = ({ key, from, age }: Grip): number =>
	key + KEYS * (from + KEYS * (age === null ? NATURAL : Math.round(age * 100)));
export const readGrip = (value: number): Grip => {
	const age = Math.floor(value / KEYS / KEYS);
	return {
		key: value % KEYS,
		from: Math.floor(value / KEYS) % KEYS,
		age: age === NATURAL ? null : age / 100
	};
};

/** A sounding note is so many decibels softer than it was struck, from here on. */
export const packFade = (key: number, decibels: number): number =>
	key + KEYS * Math.round(Math.max(0, decibels) * 10);
export const readFade = (value: number) => ({
	key: value % KEYS,
	decibels: Math.floor(value / KEYS) / 10
});

/** Which way of the note a vibrato goes: a pushed string only sharp, a bent one lets go a little, a bow both ways. */
export const WAYS = ['up', 'down', 'around'] as const;
export type Way = (typeof WAYS)[number];

/** A vibrato of a sounding note: its rate, its depth from its lowest pitch to its highest, and the seconds it waits. */
export interface Shake {
	key: number;
	hertz: number;
	cents: number;
	way: Way;
	delay: number;
	/** Which hand's: the same number shakes the same way every time. */
	seed: number;
}
const FIELDS = [
	[KEYS, 1],
	[256, 0.05],
	[512, 1],
	[4, 1],
	[256, 0.01],
	[4096, 1]
] as const;
const pack = (values: readonly number[]) =>
	values.reduceRight((sum, value, i) => {
		const [size, unit] = FIELDS[i];
		return sum * size + Math.max(0, Math.min(size - 1, Math.round(value / unit)));
	}, 0);
export const packShake = ({ key, hertz, cents, way, delay, seed }: Shake): number =>
	pack([key, hertz, cents, WAYS.indexOf(way), delay, seed % 4096]);
/** Ends a note's vibrato: it goes back to its pitch. */
export const packStill = (key: number): number => pack([key, 0, 0, 0, 0, 0]);
export const readShake = (packed: number): Shake => {
	let rest = packed;
	const [key, hertz, cents, way, delay, seed] = FIELDS.map(([size, unit]) => {
		const value = (rest % size) * unit;
		rest = Math.floor(rest / size);
		return value;
	});
	return { key, hertz, cents, way: WAYS[way], delay, seed };
};

/** By what share one shake of a vibrato is longer or deeper than another, at most: a guitarist's differ by a tenth. */
export const UNEVEN = { time: 0.15, depth: 0.16 } as const;
/** The first shake of a vibrato is this deep beside the ones after it. */
const FIRST = 0.75;

/**
 * Follows a vibrato through time: `at` a number of seconds after the last,
 * how many cents off its note it is.
 */
export class Shaking {
	readonly #shake: Shake;
	#cycle = 0;
	/** Seconds into the cycle; under 0 while it waits. */
	#into: number;
	#length = 0;
	#depth = 0;

	constructor(shake: Shake) {
		this.#shake = shake;
		this.#into = -shake.delay;
		this.#next();
	}

	#next(): void {
		const { hertz, cents, seed } = this.#shake;
		const off = (salt: number, most: number) =>
			1 + (2 * chance(seed, this.#cycle, salt) - 1) * most;
		this.#length = off(1, UNEVEN.time) / hertz;
		this.#depth = cents * off(2, UNEVEN.depth) * (this.#cycle === 0 ? FIRST : 1);
		this.#cycle++;
	}

	move(seconds: number): number {
		this.#into += seconds;
		if (this.#into <= 0) return 0;
		while (this.#into >= this.#length) {
			this.#into -= this.#length;
			this.#next();
		}
		const turn = (2 * Math.PI * this.#into) / this.#length;
		switch (this.#shake.way) {
			case 'up':
				return (this.#depth * (1 - Math.cos(turn))) / 2;
			case 'down':
				return (-this.#depth * (1 - Math.cos(turn))) / 2;
			default:
				return (this.#depth * Math.sin(turn)) / 2;
		}
	}
}

/** Seconds a string takes from one fret's pitch to the next one's. */
export const FRET = 0.007;
/** Seconds from a slide's first fret to its last, for one of two frets, and how they grow: a hand crosses eight in three times as long. */
const CROSS = 0.034;
const CROSS_GROWS = 0.62;

/** Seconds a slide across so many frets takes, at most. */
export const slideSeconds = (frets: number): number =>
	FRET + CROSS * Math.max(0, frets - 1) ** CROSS_GROWS;

/**
 * When each fret of a slide is reached, as shares of its time: a hand speeds
 * up on the way, and stands longer on its first fret than on its last.
 */
export function fretTimes(frets: number, seconds: number): number[] {
	const last = 1 - Math.min(1, FRET / seconds);
	return Array.from({ length: frets }, (_, i) =>
		frets === 1 ? last : last * (i / (frets - 1)) ** 0.8
	);
}

/** Decibels a string loses by a slide across so many frets: more towards the nut, where each fret takes some of its swing. */
export const slideLoss = (frets: number, down: boolean): number =>
	down ? 1 + 0.9 * frets : 0.3 * frets;
/** The decibels a note slid on and on has lost at most. */
export const MOST_LOST = 9;
/** Decibels a slide that leads nowhere fades by, for each fret: the finger lets go on the way. */
export const LEAVES = 1.6;

/** The age a wound string sounds at once it has been slid: scraping over a fret wakes it nearly as a pick does. */
export const SCRAPED = 0.08;
/** The highest open string that is wound, on an electric or nylon-string guitar (D) and on a steel-string one (G). */
export const isWound = (open: number, program: number): boolean =>
	open <= (program === 25 ? 55 : 52);
/** Frets from its recording past which a plain string is heard to be another's: its next slide takes up the right one. */
export const FAR = 2;

/** Seconds a hand takes to bend a string by a semitone; by more, the root of their number as long. */
export const BEND = 0.14;
/** How far a bend has come (0 to 1) after a share of its time: it starts and arrives gently. */
export const bendTime = (share: number): number => Math.acos(1 - 2 * share) / Math.PI;
