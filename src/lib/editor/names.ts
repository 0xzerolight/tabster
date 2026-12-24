// Names and words on the score: the section that starts at a bar, the chord
// over a beat and the lyrics of a track. Each is a `ScoreStep` (structure.ts):
// a section belongs to the master bar and a chord's definition to its staff,
// which copies of beats do not hold.

import * as alphaTab from '@coderline/alphatab';
import { relabel } from '#lib/player/labels.js';
import type { Caret } from './caret';
import { Duration, type Beat, type Score, type Staff } from './model';
import type { ScoreStep } from './structure';

/** The longest names the dialogs take. */
export const MAX_SECTION_NAME = 60;
export const MAX_CHORD_NAME = 30;

/** How many lines of lyrics a track can have in Guitar Pro. */
export const MAX_LYRIC_LINES = 5;

const tidied = (name: string) => name.trim().replace(/\s+/g, ' ');

// Sections

/** The name of the section that starts at a bar; '' when none does. */
export function sectionName(masterBar: alphaTab.model.MasterBar): string {
	const { section } = masterBar;
	return section?.text.trim() || section?.marker.trim() || '';
}

/** Names the section that starts at bar `at`; an empty name takes it off. */
export function sectionStep(score: Score, at: number, name: string): ScoreStep | false {
	const masterBar = score.masterBars[at];
	const text = tidied(name);
	if (!masterBar || text === sectionName(masterBar)) return false;
	const before = masterBar.section;
	let after: alphaTab.model.Section | null = null;
	if (text) {
		after = new alphaTab.model.Section();
		after.text = text;
		// Guitar Pro's letter beside the name stays, unless it was the name.
		if (before?.text.trim()) after.marker = before.marker;
	}
	return {
		apply() {
			masterBar.section = after;
		},
		revert() {
			masterBar.section = before;
		},
		firstBar: Math.max(0, at - 1)
	};
}

// Chords

type Chord = alphaTab.model.Chord;
type Chords = Map<string, Chord>;

/** The name of the chord over a beat, with "#" and "b"; '' without one. */
export const chordName = (beat: Beat): string => relabel(beat.chord?.name.trim() ?? '');

/** A chord that is only a name: without a diagram, for so many strings. */
function namedChord(name: string, strings: number): Chord {
	const chord = new alphaTab.model.Chord();
	chord.name = name;
	chord.strings = Array.from({ length: strings }, () => -1);
	chord.showDiagram = false;
	chord.showFingering = false;
	return chord;
}

/**
 * Puts a chord of another staff among `chords`, those of `staff`, unless it is
 * there; returns its id there. On another number of strings only its name fits.
 */
export function adoptChord(staff: Staff, chords: Chords, chord: Chord): string {
	const strings = staff.tuning.length;
	const fitting = Object.assign(
		new alphaTab.model.Chord(),
		chord.strings.length === strings ? chord : namedChord(chord.name, strings),
		{ staff }
	);
	const id = fitting.uniqueId;
	for (const [known, each] of chords) if (each.uniqueId === id) return known;
	chords.set(id, fitting);
	return id;
}

/**
 * Names the chord over the caret's beat; an empty name takes it off. A chord
 * of that name the track has already is used, with its diagram. An empty bar
 * becomes a bar of rest: alphaTab does not save anything on an empty beat.
 */
export function chordStep(staff: Staff, caret: Caret, name: string): ScoreStep | false {
	const text = tidied(name);
	const at = () => staff.bars[caret.bar].voices[0].beats[caret.beat];
	if (text === chordName(at())) return false;
	const before = staff.chords;
	return {
		apply() {
			const beat = at();
			if (!text) {
				beat.chordId = null;
				return;
			}
			const chords: Chords = new Map(before);
			const known = [...chords].find(([, chord]) => relabel(chord.name.trim()) === relabel(text));
			beat.chordId = known?.[0] ?? adoptChord(staff, chords, namedChord(text, staff.tuning.length));
			staff.chords = chords;
			if (!beat.isEmpty) return;
			beat.isEmpty = false;
			beat.duration = Duration.Whole;
			beat.dots = 0;
			beat.tupletNumerator = -1;
			beat.tupletDenominator = -1;
		},
		revert() {
			staff.chords = before;
		},
		touches: { staves: [staff], first: caret.bar, last: caret.bar },
		firstBar: caret.bar
	};
}

// Lyrics

/**
 * A line of a track's lyrics as Guitar Pro has it: a space or a hyphen ends a
 * syllable, one for each note; "+" joins two words on a note, "_" skips one.
 */
export interface LyricsText {
	text: string;
	/** The bar its first syllable is sung in, from 0. */
	startBar: number;
}

/** A beat of a staff's first voice: where it is, and what is sung on it, by line. */
interface Place {
	bar: number;
	beat: number;
	sounds: boolean;
	words: readonly string[];
}

function placesOf(staff: Staff): Place[] {
	return staff.bars.flatMap((bar) =>
		bar.voices[0].beats.map((beat, index) => ({
			bar: bar.index,
			beat: index,
			sounds: !beat.isRest,
			words: beat.lyrics ?? []
		}))
	);
}

/** Syllables as a line's text. A hyphen parts two without a space, unless the next would run into it. */
function textOf(syllables: readonly string[]): string {
	return syllables.reduce((text, syllable) => {
		const token = syllable.trim().replace(/\s+/g, '+') || '_';
		const close = text === '' || (/[^\s-]-+$/.test(text) && !/^[-_]/.test(token));
		return close ? text + token : `${text} ${token}`;
	}, '');
}

/** The syllables of a line's text, as alphaTab reads it ('' for a note skipped). */
function syllablesOf(text: string): string[] {
	const lyrics = new alphaTab.model.Lyrics();
	// A space around a line break would count as a skipped note, and alphaTab
	// drops a last syllable that ends with a hyphen.
	lyrics.text = `${text.trim().replace(/[^\S\n]*\n\s*/g, '\n')} `;
	if (!lyrics.text.trim()) return [];
	lyrics.finish();
	return lyrics.chunks;
}

/** The lines of a staff's lyrics, as text; one empty line when it has none. */
export function lyricsOf(staff: Staff): LyricsText[] {
	const places = placesOf(staff);
	const lines = Math.max(1, ...places.map(({ words }) => words.length));
	const texts = Array.from({ length: lines }, (_, line): LyricsText => {
		const sung = ({ words }: Place) => Boolean(words[line]?.trim());
		const last = places.findLastIndex(sung);
		if (last < 0) return { text: '', startBar: 0 };
		const startBar = places.find(sung)!.bar;
		const within = places
			.slice(0, last + 1)
			.filter((place) => place.bar >= startBar && (place.sounds || sung(place)));
		return { text: textOf(within.map(({ words }) => words[line] ?? '')), startBar };
	});
	const used = texts.findLastIndex(({ text }) => text);
	return texts.slice(0, Math.max(1, used + 1));
}

/** The syllables of a line by the index of their place, and how many come after the last note. */
function placed(places: readonly Place[], { text, startBar }: LyricsText) {
	const notes = places.flatMap(({ bar, sounds }, index) =>
		bar >= startBar && sounds ? [index] : []
	);
	const syllables = syllablesOf(text);
	return {
		words: new Map(notes.map((index, note) => [index, syllables[note] ?? ''])),
		left: syllables.slice(notes.length).filter((syllable) => syllable.trim()).length
	};
}

/** How many syllables of the line find no note from its start bar to the end. */
export function wordsLeft(staff: Staff, line: LyricsText): number {
	return placed(placesOf(staff), line).left;
}

/**
 * Sets the lines of a staff's lyrics, each over the notes from its start bar
 * on. A line given as it is (`lyricsOf`) keeps its words where they are.
 */
export function lyricsStep(staff: Staff, lines: readonly LyricsText[]): ScoreStep | false {
	const before = lyricsOf(staff);
	const places = placesOf(staff);
	const count = Math.max(lines.length, ...places.map(({ words }) => words.length));
	const after = places.map(({ words }) =>
		Array.from({ length: count }, (_, line) => words[line] ?? '')
	);
	lines.forEach((line, number) => {
		const old = before[number] ?? { text: '', startBar: 0 };
		const text = line.text.trim();
		if (text === old.text && (!text || line.startBar === old.startBar)) return;
		const { words } = placed(places, line);
		after.forEach((beat, index) => (beat[number] = words.get(index) ?? ''));
	});
	const changed = places.flatMap(({ bar, beat, words }, index) =>
		after[index].some((word, line) => word !== (words[line] ?? ''))
			? [{ bar, beat, words: after[index] }]
			: []
	);
	if (!changed.length) return false;
	return {
		apply() {
			for (const { bar, beat, words } of changed) {
				const sung = words.some((word) => word.trim());
				staff.bars[bar].voices[0].beats[beat].lyrics = sung ? [...words] : null;
			}
		},
		revert() {},
		touches: { staves: [staff], first: changed[0].bar, last: changed[changed.length - 1].bar },
		// The room for the words is the same under every line of the notation.
		firstBar: 0
	};
}
