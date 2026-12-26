// Tracks: what a fretted track is made of (name, General MIDI instrument,
// tuning, capo) or a drum track (name), building one with empty bars for a score, a blank score for a
// new tab, and the editor's track steps: add, edit and delete a track, and
// change the instrument from a bar on. Shared by the server (new blank tab)
// and the editor.

import * as alphaTab from '@coderline/alphatab';
import {
	instrumentName,
	TEMPO_LIMITS,
	validTimeSignature,
	type TimeSignature
} from '#lib/music.js';
import {
	CHOSEN_TUNING,
	isBassProgram,
	isGuitarOrBass,
	isStandIn,
	MAX_CAPO,
	MAX_STRINGS,
	MIN_STRINGS,
	NAME_MAX_LENGTH,
	STAND_IN_TUNINGS,
	TITLE_MAX_LENGTH,
	TUNING_RANGE
} from '#lib/tunings.js';
import { DRUM_CHANNEL } from '#lib/player/banks.js';
import { exportGp7 } from '#lib/player/gp7.js';
import { fileTablature, hasTablature, setFileTablature } from '#lib/player/notation.js';
import { isInstrumentChange, openingProgram } from '#lib/player/program.js';
import type { Caret } from './caret';
import { kitArticulations } from './drums';
import { beside, ensureBeats, type Beat, type Score, type Track } from './model';
import { blankBar, type ScoreStep } from './structure';
import { keepTrillFrets } from './techniques';

export interface TrackSpec {
	/** Blank: the instrument's name. */
	name: string;
	/** General MIDI program, 0-127. */
	instrument: number;
	/** MIDI notes from the lowest string to the highest. */
	tuning: number[];
	capo: number;
	/** A drum track: it has a kit instead of an instrument, strings and a capo. */
	drums?: true;
}

const isInteger = (value: unknown, min: number, max: number): value is number =>
	typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Checks a track description from a form or a request; the trimmed spec or the problem. */
export function checkTrackSpec(value: unknown): { spec: TrackSpec } | { error: string } {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) {
		return { error: 'The track must be an object.' };
	}
	const {
		name = '',
		instrument,
		tuning,
		capo = 0,
		drums = false
	} = value as Record<string, unknown>;
	if (typeof name !== 'string') return { error: 'The track name must be a string.' };
	const trimmed = name.replace(/\s+/g, ' ').trim();
	if (trimmed.length > NAME_MAX_LENGTH) {
		return { error: `The track name is longer than ${NAME_MAX_LENGTH} characters.` };
	}
	if (typeof drums !== 'boolean') return { error: 'drums must be true or false.' };
	if (drums) return { spec: { name: trimmed, instrument: 0, tuning: [], capo: 0, drums } };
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

/**
 * The two MIDI channels (main, effects) a new track gets: the lowest two no
 * track uses. Past 16 they go on counting, as alphaTab's importers do.
 */
export function freeChannels(score: Score): [number, number] {
	const used = new Set<number>([DRUM_CHANNEL]);
	for (const track of score.tracks) {
		used.add(track.playbackInfo.primaryChannel);
		used.add(track.playbackInfo.secondaryChannel);
	}
	const free: number[] = [];
	for (let channel = 0; free.length < 2; channel++) if (!used.has(channel)) free.push(channel);
	return [free[0], free[1]];
}

/**
 * The tuning of a spec, named as alphaTab knows it ("Guitar Standard Tuning"...),
 * or so that it is not taken for the one of a staff without strings.
 */
function namedTuning(spec: TrackSpec): alphaTab.model.Tuning {
	// alphaTab lists strings from the highest; the spec has them lowest first.
	const notes = [...spec.tuning].reverse();
	const name = isStandIn(spec.instrument, notes, 0) ? CHOSEN_TUNING : '';
	const tuning = new alphaTab.model.Tuning(name, notes, false);
	tuning.finish();
	return tuning;
}

/** Applies name, instrument, tuning and capo to a track and its first staff. */
export function applyTrackSpec(track: Track, spec: TrackSpec): void {
	track.name = spec.name || instrumentName(spec.instrument, false);
	track.shortName = '';
	track.playbackInfo.program = spec.instrument;
	const staff = track.staves[0];
	staff.stringTuning = namedTuning(spec);
	staff.capo = spec.capo;
	staff.displayTranspositionPitch = isGuitarProgram(spec.instrument) ? -12 : 0;
}

/** A new track for the score, fretted or drums: one staff, an empty bar per master bar, its channels. */
export function buildTrack(score: Score, spec: TrackSpec): Track {
	const { Clef } = alphaTab.model;
	const track = new alphaTab.model.Track();
	track.ensureStaveCount(1);
	const staff = track.staves[0];
	staff.showTablature = !spec.drums;
	staff.showStandardNotation = true;
	if (spec.drums) {
		track.name = spec.name || instrumentName(0, true);
		staff.isPercussion = true;
		track.percussionArticulations = kitArticulations();
	} else {
		applyTrackSpec(track, spec);
	}
	const [primary, secondary] = spec.drums ? [DRUM_CHANNEL, DRUM_CHANNEL] : freeChannels(score);
	track.playbackInfo.primaryChannel = primary;
	track.playbackInfo.secondaryChannel = secondary;
	for (let index = 0; index < score.masterBars.length; index++) {
		const bar = blankBar(undefined);
		if (spec.drums) bar.clef = Clef.Neutral;
		else bar.clef = isBassProgram(spec.instrument) ? Clef.F4 : Clef.G2;
		staff.addBar(bar);
	}
	return track;
}

/** The spec of an existing fretted track, lowest string first. */
export function trackSpecOf(track: Track): TrackSpec {
	const staff = track.staves[0];
	return {
		name: track.name,
		instrument: openingProgram(track),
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

/** A score with one track and a few empty bars, finished and ready to export. */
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

// Editor steps

/** Adds a track with empty bars after the others; the caret moves onto it. */
export function addTrackStep(score: Score, spec: TrackSpec): ScoreStep {
	const track = buildTrack(score, spec);
	const index = score.tracks.length;
	return {
		apply: () => void score.tracks.splice(index, 0, track),
		revert: () => void score.tracks.splice(index, 1),
		firstBar: 0,
		caret: { track: index, bar: 0, beat: 0, string: spec.tuning.length },
		tracks: true
	};
}

/** Deletes a track, never the only one; the caret moves to the track before it. */
export function deleteTrackStep(score: Score, caret: Caret): ScoreStep | false {
	const index = caret.track;
	const track = score.tracks[index];
	if (!track || score.tracks.length === 1) return false;
	return {
		apply: () => void score.tracks.splice(index, 1),
		revert: () => void score.tracks.splice(index, 0, track),
		firstBar: 0,
		caret: { track: Math.max(0, index - 1), bar: caret.bar, beat: 0, string: MAX_STRINGS },
		tracks: true
	};
}

interface TrackSettings {
	name: string;
	program: number;
	tuning: alphaTab.model.Tuning;
	capo: number;
	displayTranspositionPitch: number;
	/** Whether the file shows the track as tablature. */
	tablature: boolean;
}

function settingsOf(track: Track): TrackSettings {
	const staff = track.staves[0];
	return {
		name: track.name,
		program: track.playbackInfo.program,
		tuning: staff.stringTuning,
		capo: staff.capo,
		displayTranspositionPitch: staff.displayTranspositionPitch,
		tablature: fileTablature(staff)
	};
}

function restoreSettings(track: Track, settings: TrackSettings): void {
	const staff = track.staves[0];
	track.name = settings.name;
	track.playbackInfo.program = settings.program;
	staff.stringTuning = settings.tuning;
	staff.capo = settings.capo;
	staff.displayTranspositionPitch = settings.displayTranspositionPitch;
	setFileTablature(staff, settings.tablature);
}

const sameSettings = (a: TrackSettings, b: TrackSettings) =>
	a.name === b.name &&
	a.program === b.program &&
	a.capo === b.capo &&
	a.displayTranspositionPitch === b.displayTranspositionPitch &&
	a.tuning.tunings.length === b.tuning.tunings.length &&
	a.tuning.tunings.every((note, index) => note === b.tuning.tunings[index]);

/**
 * Moves a beat's notes `shift` strings up, for a staff with that many more
 * strings than theirs (fewer: negative): alphaTab numbers strings from the
 * lowest, so each keeps its string counted from the top. Notes left without a
 * string are deleted.
 */
export function shiftStrings(beat: Beat, shift: number): void {
	for (const note of [...beat.notes]) {
		if (note.string + shift < 1) beat.removeNote(note);
		else note.string += shift;
	}
}

/**
 * The instrument automations that only repeat the one the track starts with:
 * those before the first real change. alphaTab puts one on the song's first beat, and
 * that beat may since have moved to a later bar.
 */
function ownInstrumentAutomations(track: Track): alphaTab.model.Automation[] {
	const inOrder = track.staves
		.flatMap((staff) => staff.bars)
		.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats))
		.flatMap((beat) =>
			beat.automations.filter(isInstrumentChange).map((automation) => ({
				automation,
				bar: beat.voice.bar.index,
				start: beat.playbackStart
			}))
		)
		.sort((a, b) => a.bar - b.bar || a.start - b.start)
		.map(({ automation }) => automation);
	const opening = openingProgram(track);
	const change = inOrder.findIndex(({ value }) => value !== opening);
	return change < 0 ? inOrder : inOrder.slice(0, change);
}

/** Whether a track without strings has them once it starts as this instrument and is saved. */
const getsStrings = (track: Track, program: number) =>
	track.staves.every((staff) => !staff.isPercussion) &&
	track.staves[0].tuning.length === 0 &&
	isGuitarOrBass(program);

/**
 * Gives the staves of a track that have none the strings and frets a saved file
 * gives them (it needs them on every note), at the pitches they have; read from
 * such a file, as alphaTab finds them while it writes one.
 */
function findStrings(score: Score, track: Track): () => void {
	const settings = new alphaTab.Settings();
	const file = beside(() =>
		alphaTab.importer.ScoreLoader.loadScoreFromBytes(exportGp7(score, settings), settings)
	);
	const found = file.tracks[track.index].staves.map(({ stringTuning, bars }) => ({
		stringTuning,
		places: bars.map((bar) =>
			bar.voices.map((voice) =>
				voice.beats.map((beat) => beat.notes.map(({ string, fret }) => ({ string, fret })))
			)
		)
	}));
	return () => {
		track.staves.forEach((staff, index) => {
			if (staff.tuning.length > 0) return;
			const { stringTuning, places } = found[index];
			staff.stringTuning = stringTuning;
			for (const bar of staff.bars) {
				for (const voice of bar.voices) {
					for (const beat of voice.beats) {
						for (const note of beat.notes) {
							const place = places[bar.index][voice.index][beat.index][note.index];
							Object.assign(note, place, { octave: NaN, tone: NaN });
						}
					}
				}
			}
		});
		// A place for the caret, as when it goes to a track that has strings.
		ensureBeats(track.staves[0]);
	};
}

/**
 * Changes a track's name, instrument, tuning and capo. Frets stay as they are
 * (the pitch follows the new tuning). With more or fewer strings the notes
 * keep their string counted from the top, as Guitar Pro does: a seventh
 * string is added below, and notes on strings that are taken away are
 * deleted. A track without strings (drums, piano) only takes the name, and
 * the instrument unless it is percussion; a guitar or a bass gives it strings.
 * False when nothing changes.
 */
export function editTrackStep(score: Score, caret: Caret, spec: TrackSpec): ScoreStep | false {
	const track = score.tracks[caret.track];
	if (!track) return false;
	const before = settingsOf(track);
	const fretted = hasTablature(track.staves[0]);
	const percussion = track.staves.some((staff) => staff.isPercussion);
	// Not told from the track's own program: that may be one it never plays.
	const reinstrumented = !percussion && spec.instrument !== openingProgram(track);
	const program = reinstrumented ? spec.instrument : before.program;
	const after: TrackSettings = fretted
		? {
				name: spec.name || instrumentName(spec.instrument, false),
				program,
				tuning: namedTuning(spec),
				capo: spec.capo,
				displayTranspositionPitch: isGuitarProgram(spec.instrument) ? -12 : 0,
				// Only that says so on another instrument than a guitar or a bass.
				tablature: before.tablature || !isGuitarOrBass(spec.instrument)
			}
		: {
				...before,
				name: spec.name || instrumentName(percussion ? 0 : spec.instrument, percussion),
				program
			};
	if (!reinstrumented && sameSettings(before, after)) return false;

	// A save would give the track strings, and leave it a guitar with them.
	const strung =
		reinstrumented && getsStrings(track, spec.instrument) ? findStrings(score, track) : null;
	const tunings = track.staves.map((staff) => staff.stringTuning);

	// Strings counted from the top stay: alphaTab numbers them from the bottom.
	const shift = fretted ? after.tuning.tunings.length - before.tuning.tunings.length : 0;
	return {
		apply() {
			if (reinstrumented) {
				// They would play the old instrument over the new one.
				for (const automation of ownInstrumentAutomations(track)) automation.value = program;
			}
			keepTrillFrets(track.staves[0], () => {
				restoreSettings(track, after);
				if (shift === 0) return;
				for (const bar of track.staves[0].bars) {
					for (const voice of bar.voices) {
						for (const beat of voice.beats) shiftStrings(beat, shift);
					}
				}
			});
			strung?.();
		},
		revert() {
			restoreSettings(track, before);
			track.staves.forEach((staff, index) => (staff.stringTuning = tunings[index]));
		},
		touches:
			!reinstrumented && sameSettings({ ...before, name: after.name }, after)
				? undefined
				: { staves: track.staves, first: 0, last: score.masterBars.length - 1 },
		firstBar: 0,
		caret: { ...caret, string: strung ? STAND_IN_TUNINGS.first.length : caret.string + shift },
		tracks: true
	};
}

/** The program a track plays when bar `bar` starts, before any change there. */
function programBefore(track: Track, bar: number): number {
	let program = track.playbackInfo.program;
	for (const each of track.staves[0]?.bars.slice(0, bar) ?? []) {
		const automation = each.voices[0]?.beats[0]?.automations.find(isInstrumentChange);
		if (automation) program = automation.value;
	}
	return program;
}

/**
 * The instrument a track changes to at the start of a bar, if it does. An
 * automation that repeats the instrument already playing (files often open a
 * track with one) is no change.
 */
export function instrumentChangeAt(track: Track, bar: number): number | null {
	const beat = track.staves[0]?.bars[bar]?.voices[0]?.beats[0];
	const value = beat?.automations.find(isInstrumentChange)?.value;
	return value === undefined || value === programBefore(track, bar) ? null : value;
}

/**
 * From the start of the caret's bar the track plays another General MIDI
 * instrument; null removes the change. On the bar's first beat: Guitar Pro 7
 * files, as alphaTab writes and reads them, keep instrument changes per bar.
 * A track without strings that starts as a guitar becomes one, as a save makes
 * it. False when nothing changes.
 */
export function instrumentChangeStep(
	score: Score,
	caret: Caret,
	program: number | null
): ScoreStep | false {
	const track = score.tracks[caret.track];
	const staff = track?.staves[0];
	if (!staff?.bars[caret.bar]?.voices[0]?.beats[0]) return false;
	const current = instrumentChangeAt(track, caret.bar);
	if (program === current || (current === null && program === programBefore(track, caret.bar))) {
		return false;
	}
	if (caret.bar === 0 && program !== null && getsStrings(track, program)) {
		return editTrackStep(score, caret, { ...trackSpecOf(track), instrument: program });
	}
	return {
		apply() {
			const [beat] = staff.bars[caret.bar].voices[0].beats;
			const own = beat.automations.find(isInstrumentChange);
			if (program === null) {
				beat.automations = beat.automations.filter((automation) => automation !== own);
			} else if (own) {
				own.value = program;
			} else {
				beat.automations.push(
					alphaTab.model.Automation.buildInstrumentAutomation(false, 0, program)
				);
			}
		},
		revert: () => {},
		touches: { staves: [staff], first: caret.bar, last: caret.bar },
		firstBar: caret.bar
	};
}
