// How a guitarist plays what Tabster's playing realism imitates, measured on
// the EG-IPT dataset's recordings of each technique (see egipt.ts): vibratos,
// bends, slides, hammer-ons and pull-offs, played on every string of a Gibson
// SG and recorded straight from the guitar.
//
//   node scripts/sounds/run.js reference
//
// Reads the recordings from the dataset's zip by ranged requests (about
// 450 MB, once) and keeps what it measures of each under
// .sounds-cache/egipt/reference/, not the recordings. Prints, for each
// technique, the middle and the spread of what src/lib/player/bends.ts and
// realism.ts imitate, beside the numbers those use. check.ts measures
// Tabster's own playing with the same functions.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LEGATO_AGE, PULL_OFF } from '../../src/lib/player/banks.ts';
import { GLIDE, VIBRATO, VIBRATO_DELAY, VIBRATO_GROWS } from '../../src/lib/player/bends.ts';
import { attackStart, CACHE } from './build.ts';
import { directory, files, halved, pitch } from './egipt.ts';
import { parseWav } from './sfz.ts';

const OUT = path.join(CACHE, 'egipt', 'reference');
/** The pickup and signal measured: the bridge humbucker, straight from the guitar. */
const FOLDER = 'EG-IPT/HB-bridge/DI';

/** Seconds between two moments of a track. */
export const HOP = 0.005;
/** How well a pitch must match itself a period on to count, from 0 to 1. */
const CLEAR = 0.6;

/** A recording's pitch and level, moment by moment from its attack. */
export interface Track {
	/** Seconds from the recording's start to its attack. */
	start: number;
	/** The pitch every HOP seconds from the attack on, as a MIDI key with its fraction; NaN where none is clear. */
	keys: Float64Array;
	/** The level around each of those moments, in decibels. */
	levels: Float64Array;
}

/** The lag from `low` to `high` frames at which a stretch of audio best matches itself, to a fraction of a frame. */
function bestLag(audio: Float32Array, centre: number, low: number, high: number, length: number) {
	const at = Math.max(0, Math.round(centre - (length + high) / 2));
	if (at + length + high + 1 > audio.length) return null;
	let best = -1;
	let bestAt = -1;
	const matches = new Float64Array(high - low + 3);
	for (let lag = low - 1; lag <= high + 1; lag++) {
		let both = 0;
		let one = 0;
		let other = 0;
		for (let i = at; i < at + length; i++) {
			const a = audio[i];
			const b = audio[i + lag];
			both += a * b;
			one += a * a;
			other += b * b;
		}
		const match = both / Math.sqrt(one * other + 1e-20);
		matches[lag - low + 1] = match;
		if (lag >= low && lag <= high && match > best) {
			best = match;
			bestAt = lag;
		}
	}
	// At the edge of what was searched, the pitch is somewhere outside it.
	if (bestAt <= low || bestAt >= high) return null;
	const [a, b, c] = [matches[bestAt - low], best, matches[bestAt - low + 2]];
	return { lag: bestAt + (a - c) / (2 * (a - 2 * b + c) || 1), clear: best };
}

/**
 * The pitch and level of one note or of a few played on one string, moment
 * by moment: each moment's pitch is looked for near the last one's (three
 * semitones either way), and anywhere when it is not there.
 */
export function track(audio: Float32Array, rate: number): Track {
	const start = attackStart(audio, rate);
	const hop = Math.round(HOP * rate);
	const frames = Math.max(0, Math.floor((audio.length - start) / hop));
	const keys = new Float64Array(frames).fill(NaN);
	const levels = new Float64Array(frames);
	const half = Math.round(0.005 * rate);
	const reach = 2 ** (3 / 12);
	let period = 0;
	for (let frame = 0; frame < frames; frame++) {
		const centre = start + frame * hop;
		let sum = 0;
		const from = Math.max(0, centre - half);
		const to = Math.min(audio.length, centre + half);
		for (let i = from; i < to; i++) sum += audio[i] * audio[i];
		levels[frame] = 10 * Math.log10(sum / Math.max(1, to - from) + 1e-20);

		let found =
			period > 0
				? bestLag(
						audio,
						centre,
						Math.floor(period / reach),
						Math.ceil(period * reach),
						Math.max(
							Math.round(0.012 * rate),
							Math.min(Math.round(0.04 * rate), Math.round(2.5 * period))
						)
					)
				: null;
		if (!found || found.clear < CLEAR) {
			const window = Math.round(0.06 * rate);
			const at = Math.max(0, centre - window / 2);
			if (at + window > audio.length) continue;
			const { hertz, clear } = pitch(audio.subarray(at, at + window), rate);
			found = hertz > 0 ? { lag: rate / hertz, clear } : null;
		}
		if (!found || found.clear < CLEAR) continue;
		period = found.lag;
		keys[frame] = 69 + 12 * Math.log2(rate / found.lag / 440);
	}
	return { start: start / rate, keys, levels };
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
const quantile = (values: number[], share: number) => {
	const list = sorted(values.filter((value) => Number.isFinite(value)));
	return list.length === 0 ? NaN : list[Math.min(list.length - 1, Math.floor(list.length * share))];
};
const median = (values: number[]) => quantile(values, 0.5);

/** The frames of a track that tell something: from 20 ms after the attack until the note has sunk 35 dB. */
function heard({ levels }: Track): [number, number] {
	let peak = -Infinity;
	for (const level of levels) peak = Math.max(peak, level);
	let to = levels.length;
	for (let frame = Math.round(0.1 / HOP); frame < levels.length; frame++) {
		if (levels[frame] < peak - 35) {
			to = frame;
			break;
		}
	}
	return [Math.round(0.02 / HOP), to];
}

/** A track's pitches, each the middle one of three, to drop a stray one. */
function steady(keys: Float64Array): number[] {
	return Array.from(keys, (_, i) => median([keys[i - 1], keys[i], keys[i + 1]]));
}

export interface Vibrato {
	/** Cycles a second. */
	rate: number;
	/** Cents from its troughs to its crests. */
	depth: number;
	/** Seconds from the attack until it first rises half that far. */
	onset: number;
	/** The crest from which it is as deep as it gets (the first is 1). */
	grows: number;
	/** Cents the note stood above the troughs before it started: 0 for one that only bends up. */
	before: number;
}

/** A vibrato's measures, or null when the track holds none. */
export function vibratoOf(track: Track): Vibrato | null {
	const [from, to] = heard(track);
	const keys = steady(track.keys);
	const values = keys.slice(from, to);
	const trough = quantile(values, 0.1);
	const swing = quantile(values, 0.9) - trough;
	if (!(swing > 0.1)) return null;
	const crests: number[] = [];
	const around = Math.round(0.06 / HOP);
	for (let frame = from + 1; frame < to - 1; frame++) {
		if (!(keys[frame] > trough + 0.4 * swing)) continue;
		const near = keys.slice(Math.max(from, frame - around), Math.min(to, frame + around + 1));
		if (keys[frame] < Math.max(...near.filter(Number.isFinite))) continue;
		if (crests.length > 0 && frame - crests[crests.length - 1] <= around) continue;
		crests.push(frame);
	}
	if (crests.length < 3) return null;
	const heights = crests.map((frame) => keys[frame] - trough);
	const depth = median(heights);
	const onset = keys.findIndex((key, frame) => frame >= from && key > trough + depth / 2);
	return {
		rate: (crests.length - 1) / ((crests[crests.length - 1] - crests[0]) * HOP),
		depth: depth * 100,
		onset: onset * HOP,
		grows: heights.findIndex((height) => height >= 0.8 * depth) + 1,
		before:
			(median(keys.slice(from, Math.max(from + 4, Math.min(from + 12, onset - 4)))) - trough) * 100
	};
}

export interface Glide {
	/** Cents from the pitch it starts on to the one it ends on. */
	interval: number;
	/** Seconds from the attack until a tenth, half and nine tenths of the way. */
	start: number;
	half: number;
	done: number;
}

/** How a track's pitch moves from its first to its last (a bend, a slide), or null when it does not. */
export function glideOf(track: Track): Glide | null {
	const [from, to] = heard(track);
	if (to - from < 24) return null;
	const keys = steady(track.keys);
	const first = median(keys.slice(from, from + 6));
	const last = median(keys.slice(to - Math.max(6, Math.round((to - from) / 4)), to));
	const interval = last - first;
	if (!(Math.abs(interval) >= 0.3)) return null;
	const reached = (share: number) => {
		const at = keys.findIndex((key, frame) => frame >= from && (key - first) / interval >= share);
		if (at <= from) return at * HOP;
		const [a, b] = [(keys[at - 1] - first) / interval, (keys[at] - first) / interval];
		return (at - 1 + (Number.isFinite(a) && b > a ? (share - a) / (b - a) : 1)) * HOP;
	};
	return { interval: interval * 100, start: reached(0.1), half: reached(0.5), done: reached(0.9) };
}

export interface Legato {
	/** Semitones from the picked note to the one the fretting hand sounds. */
	interval: number;
	/** Seconds from the pick to that note. */
	age: number;
	/** Decibels the string has sunk by then, from the picked note's loudest 20 ms. */
	sunk: number;
	/** Decibels the new note's loudest 20 ms stand above the string just before it. */
	level: number;
	/** Decibels more top end the new note starts with than the picked one did, the pitch between them taken out. */
	tone: number;
}

/** The mean power of a stretch of audio, in decibels, and how much of it is top end (its changes from frame to frame). */
function stretch(audio: Float32Array, rate: number, from: number, to: number) {
	const start = Math.max(1, Math.round(from * rate));
	const end = Math.min(audio.length, Math.round(to * rate));
	let power = 0;
	let bright = 0;
	for (let i = start; i < end; i++) {
		power += audio[i] ** 2;
		bright += (audio[i] - audio[i - 1]) ** 2;
	}
	return {
		level: 10 * Math.log10(power / Math.max(1, end - start) + 1e-20),
		top: 10 * Math.log10((bright + 1e-20) / (power + 1e-20))
	};
}

/** The loudest 20 ms starting within a stretch, in decibels. */
function loudest(audio: Float32Array, rate: number, from: number, to: number): number {
	let most = -Infinity;
	for (let at = from; at <= to; at += 0.005) {
		most = Math.max(most, stretch(audio, rate, at, at + 0.02).level);
	}
	return most;
}

/** A hammer-on's or a pull-off's measures: a picked note, then one the fretting hand sounds. Null when the track is not that. */
export function legatoOf(track: Track, audio: Float32Array, rate: number): Legato | null {
	const glide = glideOf(track);
	if (!glide || Math.abs(glide.interval) < 70) return null;
	const age = glide.half;
	if (age < 0.06) return null;
	const at = track.start + age;
	const before = stretch(audio, rate, at - 0.04, at - 0.005).level;
	const picked = stretch(audio, rate, track.start + 0.01, track.start + 0.05);
	const sounded = stretch(audio, rate, at + 0.01, at + 0.05);
	// A string an interval higher has that much more top end in the same sound.
	const pitched = (20 * glide.interval) / 100 / (12 / Math.log2(10));
	return {
		interval: Math.round(glide.interval / 100),
		age,
		sunk: before - loudest(audio, rate, track.start, track.start + 0.06),
		level: loudest(audio, rate, at, at + 0.06) - before,
		tone: sounded.top - picked.top - pitched
	};
}

/** What is measured of each folder of the dataset. */
const TECHNIQUES = {
	vibrato: (track: Track) => vibratoOf(track),
	bend: (track: Track) => glideOf(track),
	slide: (track: Track) => glideOf(track),
	glissando: (track: Track) => glideOf(track),
	'hammer-on': legatoOf,
	'pull-off': legatoOf
} as const;
type Technique = keyof typeof TECHNIQUES;

/** A recording's measures, with the kind of playing its name gives (`vibrato-fast`) and its string (1 is the highest). */
export type Measured = { name: string; kind: string; string: number } & Partial<
	Vibrato & Glide & Legato
>;

/** The measures of a technique's recordings: kept ones, or read from the dataset now. Null where nothing is kept and `fetching` is off. */
export async function measured(technique: Technique, fetching = true): Promise<Measured[] | null> {
	const kept = path.join(OUT, `${technique}.json`);
	if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8')) as Measured[];
	if (!fetching) return null;
	mkdirSync(OUT, { recursive: true });
	const out: Measured[] = [];
	for (const { name, bytes } of await files(await directory(), `${FOLDER}/${technique}`)) {
		const { audio, sampleRate } = parseWav(bytes, name);
		const half = halved(audio);
		const rate = sampleRate / 2;
		const found = TECHNIQUES[technique](track(half, rate), half, rate);
		out.push({
			name,
			kind: /^[^_]+_([^_]+)_/.exec(name)?.[1] ?? technique,
			string: Number(/_(\d)s_/.exec(name)?.[1] ?? 0),
			...found
		});
	}
	writeFileSync(kept, JSON.stringify(out, null, '\t'));
	return out;
}

/** A measure's lower quarter, middle and upper quarter. */
export function spread(values: (number | undefined)[], digits = 0): string {
	const list = values.filter((value): value is number => Number.isFinite(value));
	if (list.length === 0) return '-';
	return [0.25, 0.5, 0.75].map((share) => quantile(list, share).toFixed(digits)).join(' / ');
}

const kinds = (notes: Measured[]) => [...new Set(notes.map((note) => note.kind))].sort();
const line = (what: string, value: string, mine = '') =>
	console.log(`  ${what.padEnd(34)} ${value.padEnd(28)} ${mine}`);

export async function main(): Promise<void> {
	console.log(
		'Each line: lower quarter / middle / upper quarter of the recordings, then what Tabster plays.\n'
	);

	const vibratos = (await measured('vibrato'))!;
	for (const kind of kinds(vibratos)) {
		const notes = vibratos.filter((note) => note.kind === kind);
		const found = notes.filter((note) => note.rate !== undefined);
		console.log(`${kind}: ${found.length} of ${notes.length} recordings`);
		line(
			'cycles a second',
			spread(
				found.map((note) => note.rate),
				1
			),
			`${VIBRATO.slight.hertz} (slight), ${VIBRATO.wide.hertz} (wide)`
		);
		line(
			'cents, trough to crest',
			spread(found.map((note) => note.depth)),
			`${VIBRATO.slight.semitones * 100} (slight), ${VIBRATO.wide.semitones * 100} (wide)`
		);
		line(
			'seconds until half as deep',
			spread(
				found.map((note) => note.onset),
				2
			),
			`${VIBRATO_DELAY} at most`
		);
		line('crest it is full at', spread(found.map((note) => note.grows)), `${VIBRATO_GROWS}`);
		line('cents above the troughs before', spread(found.map((note) => note.before)), '0');
	}

	for (const technique of ['bend', 'slide', 'glissando'] as const) {
		const glides = (await measured(technique))!;
		for (const kind of kinds(glides)) {
			const notes = glides.filter((note) => note.kind === kind);
			const found = notes.filter((note) => note.interval !== undefined);
			console.log(`\n${kind}: ${found.length} of ${notes.length} recordings`);
			line('cents moved', spread(found.map((note) => note.interval)));
			line(
				'seconds until a tenth of it',
				spread(
					found.map((note) => note.start),
					3
				)
			);
			line(
				'seconds until nine tenths',
				spread(
					found.map((note) => note.done),
					3
				)
			);
			line(
				'seconds between the two',
				spread(
					found.map((note) => note.done! - note.start!),
					3
				),
				technique === 'bend' ? '' : `${GLIDE} for a semitone, at most`
			);
		}
	}

	for (const technique of ['hammer-on', 'pull-off'] as const) {
		const notes = (await measured(technique))!;
		const found = notes.filter((note) => note.level !== undefined);
		console.log(`\n${technique}: ${found.length} of ${notes.length} recordings`);
		line('semitones', spread(found.map((note) => note.interval)));
		line(
			'seconds after the pick',
			spread(
				found.map((note) => note.age),
				2
			),
			`counts up to ${LEGATO_AGE}`
		);
		line(
			'dB the string has sunk by then',
			spread(
				found.map((note) => note.sunk),
				1
			)
		);
		line(
			'dB above the string before it',
			spread(
				found.map((note) => note.level),
				1
			),
			technique === 'pull-off' ? `${PULL_OFF} beside a hammer-on` : ''
		);
		line(
			'dB more top end than the pick',
			spread(
				found.map((note) => note.tone),
				1
			)
		);
	}
}
