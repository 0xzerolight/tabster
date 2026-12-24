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

import type * as alphaTab from '@coderline/alphatab';
import { pitchClassName } from '#lib/music.js';
import { relabel } from './labels';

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
	const name = pitchClassName(chosen.root) + SHAPES[chosen.shape].suffix;
	return chosen.bass === null ? name : `${name}/${pitchClassName(chosen.bass)}`;
}

/** A note's sounding stretch within its bar, in ticks. */
interface Placed {
	pitch: number;
	start: number;
	end: number;
}

/** Every pitched note of every track in each master bar. */
function placedNotes(score: Score): Placed[][] {
	const bars: Placed[][] = score.masterBars.map(() => []);
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			if (staff.isPercussion) continue;
			for (const bar of staff.bars) {
				const placed = bars[bar.index];
				if (!placed) continue;
				for (const voice of bar.voices) {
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
 * The marks where the chord changes: the first, a different name, and the
 * same name again after bars without a chord.
 */
export function chordChanges(marks: readonly ChordMark[]): ChordMark[] {
	return marks.filter((mark, index) => {
		const previous = marks[index - 1];
		return !previous || previous.name !== mark.name || previous.bar < mark.bar - 1;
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
	const ownBars = new Set(own.map((mark) => mark.bar));
	const merged = [
		...own.map((mark) => ({ mark, suggested: false })),
		...detected.filter((mark) => !ownBars.has(mark.bar)).map((mark) => ({ mark, suggested: true }))
	].sort((a, b) => a.mark.bar - b.mark.bar || a.mark.start - b.mark.start);
	const changes = new Set(chordChanges(merged.map((entry) => entry.mark)));
	return merged
		.filter((entry) => entry.suggested && changes.has(entry.mark))
		.map((entry) => entry.mark);
}

/**
 * The chord names written on a track, in order (from its first staff that has
 * any), with "#" and "b" for the music signs Guitar Pro writes.
 */
export function trackChords(track: alphaTab.model.Track): ChordMark[] {
	for (const staff of track.staves) {
		const marks: ChordMark[] = [];
		for (const bar of staff.bars) {
			for (const beat of bar.voices[0]?.beats ?? []) {
				const name = relabel(beat.chord?.name.trim() ?? '');
				if (name) marks.push({ bar: bar.index, start: beat.playbackStart, name });
			}
		}
		if (marks.length) return marks;
	}
	return [];
}

/**
 * The chord names written in the file, on the first track that has any (a
 * file's chords usually sit on one guitar track), in order.
 */
export function storedChords(score: Score): ChordMark[] {
	for (const track of score.tracks) {
		const marks = trackChords(track);
		if (marks.length) return marks;
	}
	return [];
}

const CHORD_NAME = /^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/;
const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function parseRoot(letter: string, accidental: string): number {
	return pitchClass(LETTERS[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0));
}

/**
 * A chord name moved by some semitones: with a capo on fret n, the shape
 * played is the sounding chord moved down n ("D" with a capo on 2 is played
 * as "C"). Names that do not read as chords stay as they are.
 */
export function transposeChord(name: string, semitones: number): string {
	const match = CHORD_NAME.exec(name.trim());
	if (!match || semitones % 12 === 0) return name;
	const [, letter, accidental, suffix, bassLetter, bassAccidental] = match;
	const root = pitchClassName(parseRoot(letter, accidental) + semitones);
	const bass = bassLetter
		? `/${pitchClassName(parseRoot(bassLetter, bassAccidental) + semitones)}`
		: '';
	return `${root}${suffix}${bass}`;
}
