// Chord names: detected from the notes that sound together ("Detect chords"),
// read from the file, and re-named for a capo (the chords view).
//
// Detection works per bar, or per half bar when the harmony changes halfway
// (bars of an even number of beats): every note of every pitched track that
// sounds in the stretch counts, weighted by how long it sounds there. The
// pitch classes are matched against chord shapes; the lowest note is the
// bass: a chord on another of its notes is "D/F#", over a note outside it
// "C/D". Notes that fit no shape are dropped, the briefest first, so a
// passing melody note does not hide the chord, and a brief low note between
// longer ones is no bass (`bassPitch`). A stretch with fewer than two
// pitch classes (a melody alone, a rest) has no chord; two make a chord only
// as a power chord.
//
// Detected and moved names are spelt by the key (`chordKeys`, `spell`): G#m in
// E major, Abm in G flat major.

import type * as alphaTab from '@coderline/alphatab';
import { relabel } from './labels';
import { playedBar } from './simile';

type Score = alphaTab.model.Score;

/** A chord name at a place in the score. */
export interface ChordMark {
	/** The master bar, from 0. */
	bar: number;
	/** Where in the bar, in MIDI ticks from its start. */
	start: number;
	name: string;
}

/** A note sounding in a stretch: its MIDI pitch and for how long (any unit). */
export interface Sounding {
	pitch: number;
	weight: number;
}

/**
 * Chord shapes as intervals above the root, with how unusual each is: a name
 * costs that much, so the simplest name that fits wins.
 */
const SHAPES: readonly { suffix: string; intervals: readonly number[]; cost: number }[] = [
	{ suffix: '', intervals: [0, 4, 7], cost: 0 },
	{ suffix: 'm', intervals: [0, 3, 7], cost: 0 },
	{ suffix: '5', intervals: [0, 7], cost: 0 },
	{ suffix: '7', intervals: [0, 4, 7, 10], cost: 1 },
	{ suffix: 'm7', intervals: [0, 3, 7, 10], cost: 1 },
	{ suffix: 'maj7', intervals: [0, 4, 7, 11], cost: 1 },
	{ suffix: 'sus4', intervals: [0, 5, 7], cost: 1 },
	{ suffix: 'sus2', intervals: [0, 2, 7], cost: 1 },
	{ suffix: '7', intervals: [0, 4, 10], cost: 1 },
	{ suffix: 'm7', intervals: [0, 3, 10], cost: 1 },
	{ suffix: 'maj7', intervals: [0, 4, 11], cost: 1 },
	{ suffix: '7sus4', intervals: [0, 5, 7, 10], cost: 1.5 },
	{ suffix: '6', intervals: [0, 4, 7, 9], cost: 1.5 },
	{ suffix: 'm6', intervals: [0, 3, 7, 9], cost: 1.5 },
	{ suffix: 'add9', intervals: [0, 2, 4, 7], cost: 1.5 },
	{ suffix: 'madd9', intervals: [0, 2, 3, 7], cost: 1.5 },
	{ suffix: '9', intervals: [0, 2, 4, 7, 10], cost: 2 },
	{ suffix: 'm9', intervals: [0, 2, 3, 7, 10], cost: 2 },
	{ suffix: 'maj9', intervals: [0, 2, 4, 7, 11], cost: 2 },
	{ suffix: 'dim', intervals: [0, 3, 6], cost: 1.5 },
	{ suffix: 'm7b5', intervals: [0, 3, 6, 10], cost: 2 },
	{ suffix: 'dim7', intervals: [0, 3, 6, 9], cost: 2 },
	{ suffix: 'aug', intervals: [0, 4, 8], cost: 2 },
	{ suffix: 'mMaj7', intervals: [0, 3, 7, 11], cost: 2 }
];

/** What a name costs on top of its shape: on another of its notes, over a note outside it. */
const INVERSION_COST = 0.5;
const OVER_BASS_COST = 1.25;
/** What leaving notes out costs, per share of the sounding time they had. */
const DROPPED_COST = 10;
/** How many notes may be left out as passing notes. */
const MAX_DROPPED = 2;
/** A low note sounding for no more than this share of a stretch may be a passing note (`passingTime`). */
const PASSING_SHARE = 0.25;
/** alphaTab's MIDI ticks per quarter note. */
const QUARTER = 960;

const pitchClass = (midi: number) => ((midi % 12) + 12) % 12;

// Spelling works on the line of fifths, where every spelt note has a place of
// its own: ... Eb -3, Bb -2, F -1, C 0, G 1 ... B 5, F# 6, C# 7 ... A key is
// its key signature (sharps above 0, flats below), and its notes are the seven
// places from one below it. Any twelve places in a row spell each pitch once.

const FIFTHS = 'FCGDAEB';
/** The twelve places from each of these on spell as named; the usual names are C#, Eb, F#, Ab, Bb. */
const FLATS = -6;
const USUAL = -4;
const SHARPS = -1;

/** The place of a pitch class among the twelve from `from` on. */
const placeFrom = (pc: number, from: number) => from + pitchClass(pc * 7 - from);

function placeName(place: number): string {
	const signs = Math.floor((place + 1) / 7);
	const letter = FIFTHS[place + 1 - signs * 7];
	return letter + (signs < 0 ? 'b'.repeat(-signs) : '#'.repeat(signs));
}

/** A chord's root and bass, and what its name says between the two. */
export interface ChordName {
	root: number;
	suffix: string;
	bass: number | null;
}

/** A name that says a minor or diminished chord. */
const MINOR = /^(m(?!a(j|\d|$))|-|dim|°|o|ø)/;
/** One that says a diminished chord. */
const DIMINISHED = /^(dim|°|o|ø|m7\(?b5)/;

/**
 * A chord's name in a key: a root of the key as the key spells it; another one
 * in the key's direction (sharps or flats), but in a sharp key a chord that is
 * not minor by its usual name, for the Bb, Eb and Ab that songs in G or D
 * borrow, and a diminished chord always with a sharp: it leads up to the next
 * root, as F#dim does to Gm in F. A bass outside the key is spelt as the interval it makes with the
 * root: A7/C#, C7/Bb.
 */
function spell({ root, suffix, bass }: ChordName, key: number): string {
	const place = (pc: number, outside: () => number) => {
		const within = placeFrom(pc, key - 1);
		return within <= key + 5 ? within : outside();
	};
	const direction = key < 0 ? FLATS : key > 0 && MINOR.test(suffix) ? SHARPS : USUAL;
	const rootPlace = place(root, () =>
		placeFrom(root, DIMINISHED.test(suffix) ? SHARPS : direction)
	);
	const name = placeName(rootPlace) + suffix;
	if (bass === null) return name;
	const bassPlace = place(bass, () => {
		const interval = placeFrom(bass, rootPlace - 6);
		// No double sharps or flats.
		return interval > 12 || interval < -8 ? placeFrom(bass, direction) : interval;
	});
	return `${name}/${placeName(bassPlace)}`;
}

interface Candidate {
	root: number;
	shape: number;
	/** The bass note, when it is not the root. */
	bass: number | null;
	cost: number;
}

/** The shapes the pitch classes make exactly, for each root among them. */
function* shapesOf(classes: ReadonlySet<number>): Generator<{ root: number; shape: number }> {
	for (const root of classes) {
		const intervals = new Set([...classes].map((pc) => pitchClass(pc - root)));
		for (let shape = 0; shape < SHAPES.length; shape++) {
			const { intervals: wanted } = SHAPES[shape];
			if (wanted.length === intervals.size && wanted.every((interval) => intervals.has(interval))) {
				yield { root, shape };
			}
		}
	}
}

/**
 * The chord the notes make, or null: see the top of this file. `lowest` is
 * the pitch that is the bass; without it, the lowest of all.
 */
export function nameChord(
	notes: readonly Sounding[],
	lowest = Math.min(...notes.filter((note) => note.weight > 0).map((note) => note.pitch))
): string | null {
	const sounding = notes.filter((note) => note.weight > 0);
	if (!sounding.length) return null;
	const bass = pitchClass(lowest);
	const weights = new Map<number, number>();
	for (const note of sounding) {
		const pc = pitchClass(note.pitch);
		weights.set(pc, (weights.get(pc) ?? 0) + note.weight);
	}
	const total = sounding.reduce((sum, note) => sum + note.weight, 0);
	// Whether the bass note's pitch class sounds only in the bass (so a chord can sit over it).
	const bassAlone = sounding.every(
		(note) => pitchClass(note.pitch) !== bass || note.pitch <= lowest
	);
	// Passing notes are left out first: the briefest that are not the bass.
	const droppable = [...weights.keys()]
		.filter((pc) => pc !== bass)
		.sort((a, b) => weights.get(a)! - weights.get(b)!);

	const candidates: Candidate[] = [];
	const classes = new Set(weights.keys());
	let dropCost = 0;
	for (let dropped = 0; dropped <= Math.min(MAX_DROPPED, droppable.length); dropped++) {
		if (dropped > 0) {
			const pc = droppable[dropped - 1];
			classes.delete(pc);
			dropCost += (weights.get(pc)! / total) * DROPPED_COST;
		}
		if (classes.size < 2) break;
		for (const { root, shape } of shapesOf(classes)) {
			// Two notes are a chord only as a power chord on its root.
			if (classes.size === 2 && root !== bass) continue;
			const inversion = root === bass ? 0 : INVERSION_COST;
			candidates.push({
				root,
				shape,
				bass: root === bass ? null : bass,
				cost: dropCost + SHAPES[shape].cost + inversion
			});
		}
		if (bassAlone && classes.size > 3) {
			const upper = new Set([...classes].filter((pc) => pc !== bass));
			for (const { root, shape } of shapesOf(upper)) {
				if (SHAPES[shape].intervals.length < 3) continue;
				candidates.push({
					root,
					shape,
					bass,
					cost: dropCost + SHAPES[shape].cost + OVER_BASS_COST
				});
			}
		}
	}
	const chosen = candidates.sort(
		(a, b) =>
			a.cost - b.cost || Number(a.bass !== null) - Number(b.bass !== null) || a.shape - b.shape
	)[0];
	if (!chosen) return null;
	const { root, shape, bass: over } = chosen;
	return spell({ root, suffix: SHAPES[shape].suffix, bass: over }, 0);
}

/** A note's sounding stretch within its bar, in ticks. */
interface Placed {
	pitch: number;
	start: number;
	end: number;
}

/** Every pitched note of every track in each master bar, those of the bars before where it repeats them. */
function placedNotes(score: Score): Placed[][] {
	const bars: Placed[][] = score.masterBars.map(() => []);
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			if (staff.isPercussion) continue;
			for (const bar of staff.bars) {
				const placed = bars[bar.index];
				if (!placed) continue;
				for (const voice of playedBar(bar).voices) {
					for (const beat of voice.beats) {
						const start = beat.playbackStart;
						const end = start + beat.playbackDuration;
						for (const note of beat.notes) {
							if (note.isDead || !note.isVisible) continue;
							placed.push({ pitch: note.realValue, start, end });
						}
					}
				}
			}
		}
	}
	return bars;
}

/** For how long any of the notes sounds from `from` to `to`; two at once count once. */
function covered(notes: readonly Placed[], from: number, to: number): number {
	let time = 0;
	let reached = from;
	for (const note of [...notes].sort((a, b) => a.start - b.start)) {
		const end = Math.min(to, note.end);
		if (end <= reached) continue;
		time += end - Math.max(reached, note.start);
		reached = end;
	}
	return time;
}

/**
 * How long a passing note may sound in a stretch: a share of it, and in
 * compound time (6/8, 9/8, 12/8) an eighth note, the third of a beat, even
 * where the stretch is that one beat.
 */
function passingTime(masterBar: alphaTab.model.MasterBar, length: number): number {
	const { timeSignatureNumerator: beats, timeSignatureDenominator: unit } = masterBar;
	const compound = unit >= 8 && beats > 3 && beats % 3 === 0;
	return Math.max(length * PASSING_SHARE, compound ? (QUARTER * 4) / unit : 0);
}

/**
 * The bass of a stretch: its lowest pitch, but for passing notes. Those are
 * brief (no more than `passing` ticks), come after the stretch has begun and
 * lie within an octave of a higher note that is not brief or was there first.
 * Where every note is brief (an arpeggio), or the rest is far above, a late low
 * note is the bass.
 */
function bassPitch(notes: readonly Placed[], from: number, to: number, passing: number): number {
	const pitches = [...new Set(notes.map((note) => note.pitch))].sort((a, b) => a - b);
	const lasting = new Set<number>();
	const leading = new Set<number>();
	for (const pitch of pitches) {
		const same = notes.filter((note) => note.pitch === pitch);
		if (covered(same, from, to) > passing) lasting.add(pitch);
		if (same.some((note) => note.start <= from)) leading.add(pitch);
	}
	const [lowest] = pitches;
	if (!lasting.size) return lowest;
	const bass = pitches.find((pitch) => lasting.has(pitch) || leading.has(pitch))!;
	return bass - lowest <= 12 ? bass : lowest;
}

function nameStretch(
	notes: readonly Placed[],
	from: number,
	to: number,
	passing: number
): string | null {
	const sounding = notes.filter((note) => note.start < to && note.end > from);
	if (!sounding.length) return null;
	return nameChord(
		sounding.map((note) => ({
			pitch: note.pitch,
			weight: Math.min(to, note.end) - Math.max(from, note.start)
		})),
		bassPitch(sounding, from, to, passing)
	);
}

/**
 * The chord of every bar that has one, as two marks when its halves differ.
 * Chords repeat from bar to bar; `chordChanges` keeps only the changes.
 */
export function detectChords(score: Score): ChordMark[] {
	const marks = heardChords(score);
	const keys = chordKeys(score, marks, storedChords(score, marks));
	return marks.map((mark) => ({ ...mark, name: movedChord(mark.name, 0, keys[mark.bar]) }));
}

/** The marks of `detectChords`, not spelt by the song's key yet. */
function heardChords(score: Score): ChordMark[] {
	const marks: ChordMark[] = [];
	placedNotes(score).forEach((notes, bar) => {
		const masterBar = score.masterBars[bar];
		const length = masterBar.calculateDuration();
		if (!notes.length || length <= 0) return;
		const name = (from: number, to: number) =>
			nameStretch(notes, from, to, passingTime(masterBar, to - from));
		const whole = name(0, length);
		if (masterBar.timeSignatureNumerator % 2 === 0) {
			const half = length / 2;
			const first = name(0, half);
			const second = name(half, length);
			if (first && second && first !== second) {
				marks.push({ bar, start: 0, name: first }, { bar, start: half, name: second });
				return;
			}
			if (!whole && (first || second)) {
				marks.push(first ? { bar, start: 0, name: first } : { bar, start: half, name: second! });
				return;
			}
		}
		if (whole) marks.push({ bar, start: 0, name: whole });
	});
	return marks;
}

/**
 * The key of each bar, for spelling: its key signature, on whichever track has
 * one. Many files have none, which reads as C major: such a bar gets the key
 * that suits the chords of all such bars best, of those that spell the names
 * the file writes in them (`stored`) as it does.
 */
export function chordKeys(
	score: Score,
	marks: readonly ChordMark[],
	stored: readonly StoredMark[] = []
): number[] {
	const staves = score.tracks.flatMap((track) => track.staves.filter((s) => !s.isPercussion));
	const signatures = score.masterBars.map((_, index) => {
		for (const staff of staves) {
			const key = staff.bars[index]?.keySignature ?? 0;
			// A transposing instrument's part is written in a key of its own.
			if (key) return movedKey(key, staff.displayTranspositionPitch);
		}
		return 0;
	});
	const unsigned = <Mark extends ChordMark>(all: readonly Mark[]) =>
		all.filter((mark) => !signatures[mark.bar]);
	const fitting = fittingKey(
		unsigned(marks).map((mark) => mark.name),
		// A name moved up from a capo's shape is not spelt by the file.
		unsigned(stored).flatMap((mark) => (mark.capo ? [] : mark.name))
	);
	return signatures.map((key) => key || fitting);
}

/** A mark of a song whose own chord names the detected ones fill up. */
export interface MergedMark extends ChordMark {
	/** Detected, not written in the file. */
	detected: boolean;
}

/** The names written in the file, and the detected ones of the bars where it writes none, in order. */
export function mergeChords(
	detected: readonly ChordMark[],
	own: readonly ChordMark[]
): MergedMark[] {
	const ownBars = new Set(own.map((mark) => mark.bar));
	return [
		...own.map((mark) => ({ ...mark, detected: false })),
		...detected
			.filter((mark) => !ownBars.has(mark.bar))
			.map((mark) => ({ ...mark, detected: true }))
	].sort((a, b) => a.bar - b.bar || a.start - b.start);
}

/** Whether two names have the same root, and are both minor or both not. */
function sameHarmony(one: string, other: string): boolean {
	const [a, b] = [parseChord(one), parseChord(other)];
	return !!a && !!b && a.root === b.root && MINOR.test(a.suffix) === MINOR.test(b.suffix);
}

/**
 * The marks where the chord changes: the first, a different name, and the
 * same name again after bars without a chord. A detected chord changes one
 * the file names only where it means another: detection spells differently
 * (G#m for Abm) and may miss a note (G#m for G#m7).
 */
export function chordChanges<Mark extends ChordMark & Partial<MergedMark>>(
	marks: readonly Mark[]
): Mark[] {
	/** The change that still stands. */
	let standing: Mark | undefined;
	return marks.filter((mark, index) => {
		const same =
			standing !== undefined &&
			marks[index - 1].bar >= mark.bar - 1 &&
			(standing.name === mark.name ||
				(mark.detected && standing.detected === false && sameHarmony(standing.name, mark.name)));
		if (!same) standing = mark;
		return !same;
	});
}

/**
 * The detected chords to suggest on a track: where they change, leaving out
 * the bars where the track has chord names of its own (those show as they
 * are, and count as the chord when the next suggestion is weighed).
 */
export function suggestedChords(
	detected: readonly ChordMark[],
	own: readonly ChordMark[]
): ChordMark[] {
	return chordChanges(mergeChords(detected, own))
		.filter((mark) => mark.detected)
		.map(({ bar, start, name }) => ({ bar, start, name }));
}

/**
 * The chord names written on a staff, in order, with "#" and "b" for the music
 * signs Guitar Pro writes. `read` is the bar whose names count for one.
 */
function staffChords(
	staff: alphaTab.model.Staff,
	read = (bar: alphaTab.model.Bar) => bar
): ChordMark[] {
	return staff.bars.flatMap((bar) =>
		(read(bar).voices[0]?.beats ?? []).flatMap((beat) => {
			const name = relabel(beat.chord?.name.trim() ?? '');
			return name ? [{ bar: bar.index, start: beat.playbackStart, name }] : [];
		})
	);
}

/** The chord names as they stand on a track (on its first staff that has any). */
export function trackChords(track: alphaTab.model.Track): ChordMark[] {
	return track.staves.map((staff) => staffChords(staff)).find((marks) => marks.length) ?? [];
}

/** A name written in the file, as it sounds. */
export interface StoredMark extends ChordMark {
	/** The capo it was moved up by: the file has the shape played above it. 0 for one as written. */
	capo: number;
}

/**
 * The chord names written in the file, in order, as they sound: those of the
 * first track that has any (a file's chords usually sit on one guitar track),
 * and in bars where it has none those of the next track that does. A bar that
 * repeats others has theirs. `heard` are the chords detected, where they are
 * known already.
 */
export function storedChords(score: Score, heard?: readonly ChordMark[]): StoredMark[] {
	const stored: StoredMark[] = [];
	for (const staff of score.tracks.flatMap((track) => track.staves)) {
		const marks = staffChords(staff, playedBar);
		if (!marks.length) continue;
		const named = new Set(stored.map((mark) => mark.bar));
		const capo = staff.capo && writtenAbove(staff.capo, marks, (heard ??= heardChords(score)));
		const keys = capo ? chordKeys(score, heard ?? []) : [];
		const sounding = marks.map((mark) => {
			const name = capo ? movedChord(mark.name, capo, movedKey(keys[mark.bar], -capo)) : mark.name;
			return { ...mark, name, capo };
		});
		stored.push(...sounding.filter((mark) => !named.has(mark.bar)));
	}
	return stored.sort((a, b) => a.bar - b.bar || a.start - b.start);
}

/**
 * The capo when the names written on its staff are the shapes above it, 0 when
 * they are what sounds: files have both. The reading whose roots are more often
 * those of the chords heard counts; as written, when neither is.
 */
function writtenAbove(
	capo: number,
	marks: readonly ChordMark[],
	heard: readonly ChordMark[]
): number {
	const agreeing = (moved: number) =>
		marks.filter((mark) => {
			const chord = parseChord(mark.name);
			const sounds = heard.findLast((each) => each.bar === mark.bar && each.start <= mark.start);
			return chord && sounds && parseChord(sounds.name)?.root === pitchClass(chord.root + moved);
		}).length;
	return agreeing(capo) > agreeing(0) ? capo : 0;
}

const CHORD_NAME = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/;
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parseRoot(letter: string, accidental: string): number {
	return pitchClass(LETTERS[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0));
}

/** The parts of a chord name, its notes as pitch classes; null when it does not read as one. */
export function parseChord(name: string): ChordName | null {
	const match = CHORD_NAME.exec(name.trim());
	if (!match) return null;
	const [, letter, accidental, suffix, bassLetter, bassAccidental] = match;
	return {
		root: parseRoot(letter, accidental),
		suffix,
		bass: bassLetter ? parseRoot(bassLetter, bassAccidental) : null
	};
}

/**
 * The key that has the most of the chords' notes; of several the one with the
 * fewest signs, sharps before flats. C major (0) without chords. Only a key
 * that spells the most of the names `written` counts; one name alone says too
 * little of how to spell a whole song.
 */
function fittingKey(names: readonly string[], written: readonly string[] = []): number {
	const counts = Array.from({ length: 12 }, () => 0);
	for (const chord of names.map(parseChord)) {
		if (!chord) continue;
		const shape =
			SHAPES.find(({ suffix }) => suffix === chord.suffix) ??
			SHAPES[MINOR.test(chord.suffix) ? 1 : 0];
		for (const interval of shape.intervals) counts[pitchClass(chord.root + interval)]++;
	}
	const fit = (key: number) =>
		counts.reduce((sum, count, pc) => sum + (placeFrom(pc, key - 1) <= key + 5 ? count : 0), 0);
	const telling = new Set(written).size > 1 ? written : [];
	const spelt = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6].map((key) => ({
		key,
		names: telling.filter((name) => movedChord(name, 0, key) === name).length
	}));
	const most = Math.max(...spelt.map(({ names }) => names));
	const keys = spelt.filter(({ names }) => names === most).map(({ key }) => key);
	return keys.reduce((best, key) => (fit(key) > fit(best) ? key : best));
}

/** A key moved by some semitones, as the signature with the fewest signs. */
function movedKey(key: number, semitones: number): number {
	return semitones % 12 === 0 ? key : placeFrom(pitchClass(key * 7 + semitones), -5);
}

/**
 * A chord name moved by some semitones: with a capo on fret n, the shape
 * played is the sounding chord moved down n ("D" with a capo on 2 is played
 * as "C"). `key` is the key it sounds in (`chordKeys`); the moved name is
 * spelt in the key moved with it. Names that do not read as chords, and names
 * not moved, stay as they are.
 */
export function transposeChord(name: string, semitones: number, key = fittingKey([name])): string {
	return semitones % 12 === 0 ? name : movedChord(name, semitones, key);
}

function movedChord(name: string, semitones: number, key: number): string {
	const chord = parseChord(name);
	if (!chord) return name;
	return spell(
		{
			root: pitchClass(chord.root + semitones),
			suffix: chord.suffix,
			bass: chord.bass === null ? null : pitchClass(chord.bass + semitones)
		},
		movedKey(key, semitones)
	);
}
