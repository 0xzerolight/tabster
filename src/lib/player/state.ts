// What the player remembers, saved on the server (single-user, so every
// browser sees the same): per tab, the shown track, speed, pitch, notation,
// audio source, each track's mixer channel and the loop; globally, the player
// preferences. Shared by the server (validation, storage) and the browser
// (defaults, limits). To remember something new, add a field to the interface,
// its default and its rule below: storage is a JSON document, so no migration
// is needed.

import type { BarRange } from './loop';

export type Notation = 'tab' | 'score' | 'both';
export type Layout = 'page' | 'horizontal';

/**
 * What plays: the synthesizer, the audio a Guitar Pro 8 file carries, or an
 * attached audio source by its id.
 */
export type SourceKey = 'synth' | 'builtin' | `audio:${number}`;

export const NOTATIONS: readonly Notation[] = ['tab', 'score', 'both'];
export const LAYOUTS: readonly Layout[] = ['page', 'horizontal'];

export const SPEED_LIMITS = { min: 15, max: 200 } as const;
/**
 * Where the speed slider stops. Songsterr's old slider: twelfths of full speed,
 * with two more between 15% and 25%; above full speed, quarters.
 */
export const SPEED_STEPS: readonly number[] = [
	15, 18, 22, 25, 33, 42, 50, 58, 67, 75, 83, 92, 100, 125, 150, 175, 200
];
export const PITCH_LIMITS = { min: -12, max: 12 } as const;
export const ZOOM_LIMITS = { min: 50, max: 200 } as const;
export const VOLUME_LIMITS = { min: 0, max: 100 } as const;
/** No real tab has this many tracks; it only bounds what the server stores. */
export const MAX_TRACK_INDEX = 999;
/** The longest a track's key (`trackKey`) is. */
export const MAX_TRACK_KEY = 120;
/** Nor this many bars. */
export const MAX_BAR_INDEX = 99_999;
/** The frets the chords view's capo can sit on; 0 is no capo. */
export const CHORDS_CAPO_LIMITS = { min: 0, max: 11 } as const;

/** "Speed up while looping" (trainer.ts): from one speed to another, a step after so many repeats. */
export interface TrainerSettings {
	/** Speeds and step in percent. */
	start: number;
	target: number;
	step: number;
	/** The repeats of the loop at each speed. */
	every: number;
}

export const TRAINER_LIMITS = {
	start: SPEED_LIMITS,
	target: SPEED_LIMITS,
	step: { min: 1, max: 50 },
	every: { min: 1, max: 50 }
} as const;

/** One track's mixer channel; volume in percent. */
export interface TrackMix {
	volume: number;
	mute: boolean;
	solo: boolean;
}

/** Per-tab player state: `GET/PATCH /api/tabs/[id]/state`. */
export interface TabState {
	/** Index of the shown track in the score; the player falls back to 0 if it is gone. */
	track: number;
	/** Playback speed in percent; the pitch does not change with it. */
	speed: number;
	/** Pitch shift in semitones for every track but percussion; the notation is unchanged. */
	pitch: number;
	/** Tablature, standard notation ("sheet"), or both. */
	notation: Notation;
	/**
	 * The audio source the owner chose; the synthesizer plays while it is
	 * missing or failing. Absent until one is chosen: the audio a Guitar Pro
	 * file carries then plays, the synthesizer for any other file.
	 */
	source?: SourceKey;
	/**
	 * The tracks `mixer` is for, each as `trackKey` names it. A
	 * tab's draft and its revision need not have the same tracks: a score finds
	 * its tracks' entries by these (`trackPlaces`). Absent in a state saved
	 * before they were kept, whose list goes by the track's index.
	 */
	tracks?: string[];
	/** Each of those tracks' mixer channel: absent until one is changed. */
	mixer?: TrackMix[];
	/** The bars playback is limited to; null or absent for the whole song. */
	loop?: BarRange | null;
	/** Whether playback repeats (those bars, or the song); absent means it does not. */
	looping?: boolean;
	/** The capo of the chords view, which names the chords as shapes above it; absent means none. */
	chordsCapo?: number;
}

/** Global player preferences: `GET/PATCH /api/preferences/player`. */
export interface PlayerPreferences {
	metronome: boolean;
	countIn: boolean;
	layout: Layout;
	/** Notation scale in percent. */
	zoom: number;
	/** Master volume in percent. */
	masterVolume: number;
	/** The volume of real audio (attached or in the file) in percent. */
	audioVolume: number;
	/** The volume of the metronome's and the count-in's clicks in percent. */
	clickVolume: number;
	/** Detected chord names shown above the tab (suggestions; never saved into the file). */
	detectChords: boolean;
	/** During playback, show another track of the same family while the shown one rests. */
	autoSwitch: boolean;
	/** The speed trainer's numbers; whether it is on is not remembered. */
	trainer: TrainerSettings;
}

export const DEFAULT_TAB_STATE: TabState = {
	track: 0,
	speed: 100,
	pitch: 0,
	notation: 'tab'
};

export const DEFAULT_PREFERENCES: PlayerPreferences = {
	metronome: false,
	countIn: false,
	layout: 'page',
	zoom: 100,
	masterVolume: 100,
	audioVolume: 100,
	clickVolume: 100,
	detectChords: false,
	autoSwitch: false,
	trainer: { start: 60, target: 100, step: 5, every: 2 }
};

/** Checks one field's value; `describe` completes "<field> must be ...". */
export interface Rule {
	check: (value: unknown) => boolean;
	describe: string;
}

export const whole = (min: number, max: number): Rule => ({
	check: (value) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max,
	describe: `a whole number from ${min} to ${max}`
});

export const oneOf = (values: readonly string[]): Rule => ({
	check: (value) => typeof value === 'string' && values.includes(value),
	describe: `one of ${values.map((value) => `"${value}"`).join(', ')}`
});

/** A list of at most `most` values, each as `rule` says. */
export const listOf = (rule: Rule, most: number): Rule => ({
	check: (value) => Array.isArray(value) && value.length <= most && value.every(rule.check),
	describe: `a list of at most ${most}, each ${rule.describe}`
});

export const flag: Rule = {
	check: (value) => typeof value === 'boolean',
	describe: 'true or false'
};

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const volume = whole(VOLUME_LIMITS.min, VOLUME_LIMITS.max);

const trackMix: Rule = {
	check: (value) =>
		isObject(value) &&
		Object.keys(value).length === 3 &&
		volume.check(value.volume) &&
		flag.check(value.mute) &&
		flag.check(value.solo),
	describe: `{ volume, mute, solo }, the volume ${volume.describe}`
};

const trainer: Rule = {
	check: (value) =>
		isObject(value) &&
		Object.keys(value).length === 4 &&
		Object.entries(TRAINER_LIMITS).every(([name, { min, max }]) =>
			whole(min, max).check(value[name])
		),
	describe: `{ start, target, step, every }, whole numbers: ${Object.entries(TRAINER_LIMITS)
		.map(([name, { min, max }]) => `${name} from ${min} to ${max}`)
		.join(', ')}`
};

const key: Rule = {
	check: (value) => typeof value === 'string' && value.length <= MAX_TRACK_KEY,
	describe: `a text of at most ${MAX_TRACK_KEY} characters`
};

/** What a track's remembered settings find it by: its name and its instrument (a program, or a drum kit). */
export const trackKey = (name: string, program: number | 'kit'): string =>
	`${program}:${name.trim()}`.slice(0, MAX_TRACK_KEY);

/**
 * Where each of a score's tracks is in the list remembered for the tracks
 * `saved`: the first of its name and instrument that no track before it took,
 * -1 when there is none.
 */
export function trackPlaces(saved: readonly string[], tracks: readonly string[]): number[] {
	const taken = new Set<number>();
	return tracks.map((track) => {
		const place = saved.findIndex((other, index) => other === track && !taken.has(index));
		if (place >= 0) taken.add(place);
		return place;
	});
}

const bar = whole(0, MAX_BAR_INDEX);

const bars: Rule = {
	check: (value) =>
		value === null ||
		(isObject(value) &&
			Object.keys(value).length === 2 &&
			bar.check(value.start) &&
			bar.check(value.end) &&
			(value.start as number) <= (value.end as number)),
	describe: `null or { start, end }, each ${bar.describe}, the start first`
};

const SOURCE_KEY = /^(synth|builtin|audio:[1-9]\d{0,15})$/;

const sourceKey: Rule = {
	check: (value) => typeof value === 'string' && SOURCE_KEY.test(value),
	describe: '"synth", "builtin" or "audio:<id>"'
};

/**
 * The source to play: the one the owner chose; until one is chosen, the
 * audio a Guitar Pro file carries when it has some, else the synthesizer.
 */
export function wantedSource(state: Pick<TabState, 'source'>, fileHasAudio: boolean): SourceKey {
	return state.source ?? (fileHasAudio ? 'builtin' : 'synth');
}

/** The key of an attached audio source. */
export const audioKey = (id: number): SourceKey => `audio:${id}`;

export type Rules<T> = { readonly [K in keyof T]: Rule };

export const TAB_STATE_RULES: Rules<TabState> = {
	track: whole(0, MAX_TRACK_INDEX),
	speed: whole(SPEED_LIMITS.min, SPEED_LIMITS.max),
	pitch: whole(PITCH_LIMITS.min, PITCH_LIMITS.max),
	notation: oneOf(NOTATIONS),
	source: sourceKey,
	tracks: listOf(key, MAX_TRACK_INDEX + 1),
	mixer: listOf(trackMix, MAX_TRACK_INDEX + 1),
	loop: bars,
	looping: flag,
	chordsCapo: whole(CHORDS_CAPO_LIMITS.min, CHORDS_CAPO_LIMITS.max)
};

export const PREFERENCE_RULES: Rules<PlayerPreferences> = {
	metronome: flag,
	countIn: flag,
	layout: oneOf(LAYOUTS),
	zoom: whole(ZOOM_LIMITS.min, ZOOM_LIMITS.max),
	masterVolume: volume,
	audioVolume: volume,
	clickVolume: volume,
	detectChords: flag,
	autoSwitch: flag,
	trainer
};

/**
 * Checks a PATCH body: an object with at least one known field, each valid.
 * Returns the patch or the problem, phrased for the API's `{ message }`.
 */
export function validatePatch<T extends object>(
	rules: Rules<T>,
	body: unknown
): { patch: Partial<T> } | { error: string } {
	if (!isObject(body)) return { error: 'The body must be a JSON object.' };
	const names = Object.keys(rules);
	const patch: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(body)) {
		const rule = (rules as Record<string, Rule | undefined>)[key];
		if (!rule || !Object.hasOwn(rules, key)) {
			return { error: `Unknown field "${key}"; the fields are ${names.join(', ')}.` };
		}
		if (!rule.check(value)) return { error: `${key} must be ${rule.describe}.` };
		patch[key] = value;
	}
	if (Object.keys(patch).length === 0) {
		return { error: `Nothing to change: send any of ${names.join(', ')}.` };
	}
	return { patch: patch as Partial<T> };
}

/**
 * A stored document read back: each valid field kept, anything missing,
 * invalid or unknown replaced by the defaults. Never throws, so a document
 * from an older or newer version still loads.
 */
export function readState<T extends object>(rules: Rules<T>, defaults: T, stored: unknown): T {
	const result = { ...defaults } as Record<string, unknown>;
	if (!isObject(stored)) return result as T;
	for (const key of Object.keys(rules)) {
		const rule = (rules as Record<string, Rule>)[key];
		if (Object.hasOwn(stored, key) && rule.check(stored[key])) result[key] = stored[key];
	}
	return result as T;
}

/** A number clamped to whole values within the limits. */
export function clampWhole(value: number, limits: { min: number; max: number }): number {
	return Math.min(limits.max, Math.max(limits.min, Math.round(value)));
}

/** The slider's step nearest to a speed. */
export function nearestSpeedStep(speed: number): number {
	return SPEED_STEPS.reduce((best, step) =>
		Math.abs(step - speed) < Math.abs(best - speed) ? step : best
	);
}

/** The slider's next step up (1) or down (-1) from a speed, which may lie between two. */
export function nextSpeedStep(speed: number, direction: 1 | -1): number {
	const next =
		direction > 0
			? SPEED_STEPS.find((step) => step > speed)
			: SPEED_STEPS.findLast((step) => step < speed);
	return next ?? speed;
}

/**
 * The speed that plays a song written at `tempo` nearest to `bpm`. Fast songs
 * move by more than one beat a minute with each percent: a beat more or less
 * than what plays now is then a percent more or less, or nothing would change.
 */
export function speedForTempo(bpm: number, tempo: number, speed: number): number {
	const nearest = Math.round((bpm / tempo) * 100);
	const shown = Math.round((tempo * speed) / 100);
	const wanted = nearest === speed ? speed + Math.sign(bpm - shown) : nearest;
	return clampWhole(wanted, SPEED_LIMITS);
}
