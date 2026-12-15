// Tracks: what a fretted track is made of (name, General MIDI instrument,
// tuning, capo), building one with empty bars for a score, and a blank score
// for a new tab. Shared by the server (new blank tab) and the editor.

import * as alphaTab from '@coderline/alphatab';
import {
	instrumentName,
	TEMPO_LIMITS,
	validTimeSignature,
	type TimeSignature
} from '#lib/music.js';
import {
	MAX_CAPO,
	MAX_STRINGS,
	MIN_STRINGS,
	NAME_MAX_LENGTH,
	TITLE_MAX_LENGTH,
	TUNING_RANGE
} from '#lib/tunings.js';
import type { Score, Track } from './model';
import { blankBar } from './structure';

export interface TrackSpec {
	/** Blank: the instrument's name. */
	name: string;
	/** General MIDI program, 0-127. */
	instrument: number;
	/** MIDI notes from the lowest string to the highest. */
	tuning: number[];
	capo: number;
}

const isInteger = (value: unknown, min: number, max: number): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Checks a track description from a form or a request; the trimmed spec or the problem. */
export function checkTrackSpec(value: unknown): { spec: TrackSpec } | { error: string } {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return { error: 'The track must be an object.' };
	}
	const { name = '', instrument, tuning, capo = 0 } = value as Record<string, unknown>;
	if (typeof name !== 'string') return { error: 'The track name must be a string.' };
	const trimmed = name.replace(/\s+/g, ' ').trim();
	if (trimmed.length > NAME_MAX_LENGTH) {
		return { error: `The track name is longer than ${NAME_MAX_LENGTH} characters.` };
	}
	if (!isInteger(instrument, 0, 127)) {
		return { error: 'The instrument must be a General MIDI program from 0 to 127.' };
	}
	if (
		!Array.isArray(tuning) ||
		tuning.length < MIN_STRINGS ||
		tuning.length > MAX_STRINGS ||
		!tuning.every((note) => isInteger(note, TUNING_RANGE.min, TUNING_RANGE.max))
	) {
		return {
			error: `The tuning must be ${MIN_STRINGS} to ${MAX_STRINGS} MIDI notes from ${TUNING_RANGE.min} to ${TUNING_RANGE.max}.`
		};
	}
	if (!isInteger(capo, 0, MAX_CAPO))
		return { error: `The capo must be a fret from 0 to ${MAX_CAPO}.` };
	return { spec: { name: trimmed, instrument, tuning: [...tuning], capo } };
}

/** alphaTab writes guitars and basses an octave above how they sound, as Guitar Pro does. */
function isGuitarProgram(program: number): boolean {
	return (program >= 24 && program <= 39) || program === 43 || program === 105;
}

/** The two MIDI channels (main, effects) a new track gets: the lowest pair no track uses. */
export function freeChannels(score: Score): [number, number] {
	const used = new Set<number>([9]);
	for (const track of score.tracks) {
		used.add(track.playbackInfo.primaryChannel);
		used.add(track.playbackInfo.secondaryChannel);
	}
	const free = Array.from({ length: 16 }, (_, channel) => channel).filter((c) => !used.has(c));
	// Past seven melodic tracks the channels run out; share the last pair.
	if (free.length >= 2) return [free[0], free[1]];
	if (free.length === 1) return [free[0], free[0]];
	return [14, 15];
}

/** Applies name, instrument, tuning and capo to a track and its first staff. */
export function applyTrackSpec(track: Track, spec: TrackSpec): void {
	track.name = spec.name || instrumentName(spec.instrument, false);
	track.shortName = '';
	track.playbackInfo.program = spec.instrument;
	const staff = track.staves[0];
	// alphaTab lists strings from the highest; the spec has them lowest first.
	staff.stringTuning = new alphaTab.model.Tuning('', [...spec.tuning].reverse(), false);
	staff.capo = spec.capo;
	staff.displayTranspositionPitch = isGuitarProgram(spec.instrument) ? -12 : 0;
}

/** A new fretted track for the score: one staff, an empty bar per master bar, free channels. */
export function buildTrack(score: Score, spec: TrackSpec): Track {
	const track = new alphaTab.model.Track();
	track.ensureStaveCount(1);
	const staff = track.staves[0];
	staff.showTablature = true;
	staff.showStandardNotation = true;
	applyTrackSpec(track, spec);
	const [primary, secondary] = freeChannels(score);
	track.playbackInfo.primaryChannel = primary;
	track.playbackInfo.secondaryChannel = secondary;
	for (let index = 0; index < score.masterBars.length; index++) staff.addBar(blankBar(undefined));
	return track;
}

/** The spec of an existing fretted track, lowest string first. */
export function trackSpecOf(track: Track): TrackSpec {
	const staff = track.staves[0];
	return {
		name: track.name,
		instrument: track.playbackInfo.program,
		tuning: [...staff.tuning].reverse(),
		capo: staff.capo
	};
}

export interface NewTabSpec {
	title: string;
	artist: string;
	track: TrackSpec;
	tempo: number;
	timeSignature: TimeSignature;
}

export const NEW_TAB_BARS = 4;

/** Checks the body of a new-tab request; the trimmed spec or the problem. */
export function checkNewTab(value: unknown): { spec: NewTabSpec } | { error: string } {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return { error: 'The body must be a JSON object.' };
	}
	const {
		title,
		artist = '',
		track,
		tempo = 120,
		timeSignature,
		...rest
	} = value as Record<string, unknown>;
	const unknown = Object.keys(rest)[0];
	if (unknown !== undefined) return { error: `Unknown field "${unknown}".` };
	if (typeof title !== 'string' || typeof artist !== 'string') {
		return { error: 'title and artist must be strings.' };
	}
	const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
	if (clean(title) === '') return { error: 'The title cannot be empty.' };
	if (clean(title).length > TITLE_MAX_LENGTH || clean(artist).length > TITLE_MAX_LENGTH) {
		return { error: `title and artist must be at most ${TITLE_MAX_LENGTH} characters.` };
	}
	const checked = checkTrackSpec(track);
	if ('error' in checked) return checked;
	if (!isInteger(tempo, TEMPO_LIMITS.min, TEMPO_LIMITS.max)) {
		return {
			error: `The tempo must be a whole number from ${TEMPO_LIMITS.min} to ${TEMPO_LIMITS.max}.`
		};
	}
	const signature = (timeSignature ?? { numerator: 4, denominator: 4 }) as TimeSignature;
	if (
		typeof signature !== 'object' ||
		signature === null ||
		!validTimeSignature({ numerator: signature.numerator, denominator: signature.denominator })
	) {
		return { error: 'The time signature must be { numerator: 1-32, denominator: 1-32 }.' };
	}
	return {
		spec: {
			title: clean(title),
			artist: clean(artist),
			track: checked.spec,
			tempo,
			timeSignature: { numerator: signature.numerator, denominator: signature.denominator }
		}
	};
}

/** A score with one fretted track and a few empty bars, finished and ready to export. */
export function blankScore(spec: NewTabSpec, settings = new alphaTab.Settings()): Score {
	const score = new alphaTab.model.Score();
	score.title = spec.title;
	score.artist = spec.artist;
	for (let index = 0; index < NEW_TAB_BARS; index++) {
		const masterBar = new alphaTab.model.MasterBar();
		masterBar.timeSignatureNumerator = spec.timeSignature.numerator;
		masterBar.timeSignatureDenominator = spec.timeSignature.denominator;
		score.addMasterBar(masterBar);
	}
	score.masterBars[0].tempoAutomations.push(
		alphaTab.model.Automation.buildTempoAutomation(false, 0, spec.tempo, 2)
	);
	score.addTrack(buildTrack(score, spec.track));
	score.finish(settings);
	return score;
}
