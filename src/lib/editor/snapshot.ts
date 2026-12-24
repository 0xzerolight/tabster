// Copies of a range of bars' beats and notes, taken before and after an edit
// so that undo and redo put the bars back exactly, including what alphaTab's
// `finish` changed around the edit (it drops a hammer-on whose destination is
// gone, a tie without an origin...). alphaTab has no public way to clone a
// beat, so the copy walks the objects' own fields: values are copied deeply,
// and the links between beats and notes are left out (`refinish` derives them
// again), except slurs, which are explicit and restored by position.

import * as alphaTab from '@coderline/alphatab';
import { refinish, type Beat, type Note, type Settings, type Staff } from './model';

/** Fields that point at other parts of the score or are derived by `finish`. */
const BEAT_LINKS = new Set([
	'id',
	'voice',
	'previousBeat',
	'nextBeat',
	'notes',
	'noteStringLookup',
	'noteValueLookup',
	'minNote',
	'maxNote',
	'minStringNote',
	'maxStringNote',
	'maxWhammyPoint',
	'minWhammyPoint',
	'tupletGroup',
	'graceGroup',
	'fermata',
	'effectSlurOrigin',
	'effectSlurDestination'
]);

const NOTE_LINKS = new Set([
	'id',
	'beat',
	'bendOrigin',
	'maxBendPoint',
	'hammerPullOrigin',
	'hammerPullDestination',
	'slurOrigin',
	'slurDestination',
	// Set again where a slur is linked; alone it breaks standard notation.
	'isSlurDestination',
	'slideTarget',
	'slideOrigin',
	'tieOrigin',
	'tieDestination',
	'letRingDestination',
	'palmMuteDestination',
	'effectSlurOrigin',
	'effectSlurDestination',
	'effectSlur',
	'effectSlurSegment',
	'_noteIdBag'
]);

/** A deep copy of a plain value or a model value object (automations, bend points, styles). */
function copyValue(value: unknown): unknown {
	if (value === null || typeof value !== 'object') return value;
	if (Array.isArray(value)) return value.map(copyValue);
	if (value instanceof Map) {
		return new Map([...value].map(([key, item]) => [copyValue(key), copyValue(item)]));
	}
	if (value instanceof Set) return new Set([...value].map(copyValue));
	const copy = Object.create(Object.getPrototypeOf(value) as object) as Record<string, unknown>;
	for (const [key, item] of Object.entries(value)) copy[key] = copyValue(item);
	return copy;
}

function copyFields(from: object, to: object, skip: Set<string>): void {
	const target = to as Record<string, unknown>;
	for (const [key, value] of Object.entries(from)) {
		if (!skip.has(key)) target[key] = copyValue(value);
	}
}

export function cloneNote(note: Note): Note {
	const copy = new alphaTab.model.Note();
	copyFields(note, copy, NOTE_LINKS);
	for (const point of copy.bendPoints ?? []) {
		if (!copy.maxBendPoint || point.value > copy.maxBendPoint.value) copy.maxBendPoint = point;
	}
	return copy;
}

export function cloneBeat(beat: Beat): Beat {
	const copy = new alphaTab.model.Beat();
	copyFields(beat, copy, BEAT_LINKS);
	for (const point of copy.whammyBarPoints ?? []) {
		if (!copy.maxWhammyPoint || point.value > copy.maxWhammyPoint.value)
			copy.maxWhammyPoint = point;
		if (!copy.minWhammyPoint || point.value < copy.minWhammyPoint.value)
			copy.minWhammyPoint = point;
	}
	for (const note of beat.notes) copy.addNote(cloneNote(note));
	return copy;
}

/** Where a note sits in its staff: bar, voice, beat and note index. */
type NotePath = [number, number, number, number];

function pathOf(note: Note): NotePath {
	const beat = note.beat;
	return [beat.voice.bar.index, beat.voice.index, beat.index, beat.notes.indexOf(note)];
}

function noteAt(staff: Staff, [bar, voice, beat, note]: NotePath): Note | null {
	return staff.bars[bar]?.voices[voice]?.beats[beat]?.notes[note] ?? null;
}

/** The beats of a range of bars of one staff, all voices, and the slurs that touch them. */
export interface BarsSnapshot {
	first: number;
	/** Per bar, per voice, the beats (detached copies, never put into the score themselves). */
	bars: Beat[][][];
	slurs: [NotePath, NotePath][];
	/** The pieces the hits of the track refer to (none unless it is a drum track). */
	articulations: alphaTab.model.InstrumentArticulation[];
}

function inRange(path: NotePath, first: number, last: number): boolean {
	return path[0] >= first && path[0] <= last;
}

/** Copies bars `first` to `last` (inclusive) of the staff. */
export function captureBars(staff: Staff, first: number, last: number): BarsSnapshot {
	const bars = staff.bars
		.slice(first, last + 1)
		.map((bar) => bar.voices.map((voice) => voice.beats.map(cloneBeat)));
	const slurs: [NotePath, NotePath][] = [];
	for (let index = first; index <= last; index++) {
		for (const voice of staff.bars[index].voices) {
			for (const beat of voice.beats) {
				for (const note of beat.notes) {
					// Each slur once: from its origin, or from its destination when the origin is outside.
					const destination = note.slurDestination;
					if (destination) slurs.push([pathOf(note), pathOf(destination)]);
					const origin = note.slurOrigin;
					if (origin && !inRange(pathOf(origin), first, last)) {
						slurs.push([pathOf(origin), pathOf(note)]);
					}
				}
			}
		}
	}
	return { first, bars, slurs, articulations: [...staff.track.percussionArticulations] };
}

/**
 * The first bar to redraw from when the copied bars change: the first of them,
 * or an earlier one where a slur into them starts.
 */
export function redrawFrom({ first, slurs }: BarsSnapshot): number {
	return Math.min(first, ...slurs.map(([origin]) => origin[0]));
}

/**
 * Puts the snapshot's beats back into the staff's bars, as fresh copies, so the
 * snapshot can be put back again. The staff still has to be finished.
 */
export function putBars(staff: Staff, snapshot: BarsSnapshot): void {
	staff.track.percussionArticulations = [...snapshot.articulations];
	snapshot.bars.forEach((voices, offset) => {
		const bar = staff.bars[snapshot.first + offset];
		voices.forEach((beats, voiceIndex) => {
			const voice = bar.voices[voiceIndex];
			voice.beats = [];
			for (const beat of beats) voice.addBeat(cloneBeat(beat));
		});
	});
	for (const [from, to] of snapshot.slurs) {
		const origin = noteAt(staff, from);
		const destination = noteAt(staff, to);
		if (!origin || !destination) continue;
		origin.slurDestination = destination;
		destination.slurOrigin = origin;
		destination.isSlurDestination = true;
	}
}

/** Puts the snapshot's bars back into the staff and finishes it. */
export function restoreBars(staff: Staff, snapshot: BarsSnapshot, settings: Settings | null): void {
	putBars(staff, snapshot);
	refinish(staff, settings);
}
