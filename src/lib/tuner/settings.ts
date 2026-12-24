// What the tuner remembers, saved on the server like the player's
// preferences (`GET/PATCH /api/preferences/tuner`): the reference pitch, the
// mode and the tuning last chosen. Shared by the server (validation) and the
// page (defaults, limits).

import { noteLetter, tuningName, tuningNoteName } from '#lib/music.js';
import { oneOf, whole, type Rule, type Rules } from '#lib/player/state.js';
import {
	findPreset,
	MAX_STRINGS,
	standardTuning,
	TUNING_PRESETS,
	TUNING_RANGE
} from '#lib/tunings.js';
import { REFERENCE } from './notes';

/** Strings: the nearest string of a tuning; chromatic: the nearest of all twelve notes. */
export type TunerMode = 'strings' | 'chromatic';

export const TUNER_MODES: readonly TunerMode[] = ['strings', 'chromatic'];

export interface TunerSettings {
	/** A4 in hertz. */
	reference: number;
	mode: TunerMode;
	/** The strings to tune to, as MIDI notes from the lowest string. */
	tuning: number[];
}

export const DEFAULT_TUNER: TunerSettings = {
	reference: REFERENCE.default,
	mode: 'strings',
	tuning: standardTuning(6)
};

const notes: Rule = {
	check: (value) =>
		Array.isArray(value) &&
		value.length >= 1 &&
		value.length <= MAX_STRINGS &&
		value.every(
			(note) => Number.isInteger(note) && note >= TUNING_RANGE.min && note <= TUNING_RANGE.max
		),
	describe: `a list of 1 to ${MAX_STRINGS} MIDI notes from ${TUNING_RANGE.min} to ${TUNING_RANGE.max}`
};

export const TUNER_RULES: Rules<TunerSettings> = {
	reference: whole(REFERENCE.min, REFERENCE.max),
	mode: oneOf(TUNER_MODES),
	tuning: notes
};

/** A tuning the tuner offers. */
export interface TuningOption {
	/** The select's value: "tab", "custom", or a preset's "<strings>:<index>". */
	key: string;
	label: string;
	/** The optgroup it is listed under. */
	group: string;
	notes: number[];
}

/** A tab's tuning handed over from the player: `/tuner?tuning=38,45,50,55,59,64&name=Lead+Guitar`. */
export interface TabTuning {
	name: string;
	notes: number[];
}

/** The query that opens the tuner on a track's tuning (MIDI notes from the lowest string). */
export function tunerQuery(tuning: TabTuning): `?${string}` {
	const params = new URLSearchParams({ tuning: tuning.notes.join(','), name: tuning.name });
	return `?${params}`;
}

/** The tab's tuning in the tuner's URL, if it holds a valid one. */
export function tabTuningFrom(params: Pick<URLSearchParams, 'get'>): TabTuning | null {
	const text = params.get('tuning');
	if (!text) return null;
	const notes = text.split(',').map(Number);
	if (!TUNER_RULES.tuning.check(notes)) return null;
	const name = (params.get('name') ?? '').trim().slice(0, 100) || 'This tab';
	return { name, notes };
}

const sameNotes = (a: readonly number[], b: readonly number[]) =>
	a.length === b.length && a.every((note, index) => note === b[index]);

/** "E A D G B E": a tuning's notes by letter, lowest string first. */
const letters = (notes: number[]) => notes.map(tuningNoteName(notes)).map(noteLetter).join(' ');

/** A tuning's name ("Drop D"), or its letters when it has none. */
export const describeTuning = (notes: number[]) => tuningName(notes) ?? letters(notes);

/**
 * What the tuning list offers: the tab's tuning first when the tuner was
 * opened from a tab, the tuning last used when it is no preset, then every
 * preset by string count.
 */
export function tuningOptions(tab: TabTuning | null, remembered: number[]): TuningOption[] {
	const options: TuningOption[] = [];
	if (tab) {
		options.push({
			key: 'tab',
			label: `${tab.name}: ${describeTuning(tab.notes)}`,
			group: 'This tab',
			notes: tab.notes
		});
	}
	if (!findPreset(remembered) && !(tab && sameNotes(tab.notes, remembered))) {
		options.push({
			key: 'custom',
			label: `Last used: ${letters(remembered)}`,
			group: 'Last used',
			notes: remembered
		});
	}
	for (const [strings, presets] of Object.entries(TUNING_PRESETS)) {
		presets.forEach((preset, index) =>
			options.push({
				key: `${strings}:${index}`,
				label: `${preset.name} (${letters(preset.notes)})`,
				group: `${strings} strings`,
				notes: preset.notes
			})
		);
	}
	return options;
}

/** The option to show first: the tab's tuning, else the one with the remembered notes. */
export function initialTuning(options: TuningOption[], remembered: number[]): TuningOption {
	return (
		options.find((option) => option.key === 'tab') ??
		options.find((option) => sameNotes(option.notes, remembered)) ??
		options[0]
	);
}
