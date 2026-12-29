// Editing a drum track: which pieces the caret moves over, the hits on a beat,
// and what of the editor works there. The pieces' names and places are those
// of the drum legend (#lib/player/drums.ts).
//
// A hit is a note whose `percussionArticulation` is a place in its track's
// list of articulations. A file lists the pieces it uses, so a piece hit for
// the first time is added to the list first: alphaTab's Guitar Pro writer
// stores the place, and a place past the list reads back as another piece.

import * as alphaTab from '@coderline/alphatab';
import { DRUM_IDS, drumPiece, type DrumPiece } from '#lib/player/drums.js';
import type { EditorAction } from './actions';
import type { CommandName } from './commands';
import { beside, noteOn, stringCount, type Beat, type Note, type Track } from './model';

type Articulation = alphaTab.model.InstrumentArticulation;

/**
 * The commands (commands.ts) and actions (actions.ts) that work on a drum
 * track, by name. Every other one does nothing there and its button is
 * disabled: add a new one here if it makes sense for drums.
 */
export const ON_DRUMS: ReadonlySet<CommandName | EditorAction> = new Set<
	CommandName | EditorAction
>([
	...(['hit', 'deleteNote', 'setDuration', 'duration', 'shorter', 'longer', 'dot'] as const),
	...(['triplet', 'tuplet', 'rest', 'insertBeat', 'deleteBeat', 'appendBeat'] as const),
	...(['insertBarBefore', 'insertBarAfter', 'deleteBar', 'copy', 'cut', 'paste'] as const),
	...(['timeSignature', 'tempo', 'repeatStart', 'repeatEnd'] as const),
	...(['endings', 'tripletFeel', 'section'] as const),
	...(['addTrack', 'editTrack', 'deleteTrack', 'undo', 'redo'] as const),
	...(['left', 'right', 'up', 'down', 'previousBar', 'nextBar', 'barStart', 'barEnd'] as const),
	...(['firstBar', 'lastBar', 'selectAll'] as const)
]);

/** What some actions are called on a drum track. */
export const DRUM_LABELS: Partial<Record<EditorAction, string>> = {
	deleteNote: 'Delete the hit, or the beat if it is a rest',
	up: 'Piece above',
	down: 'Piece below'
};

/** A drum kit from the top of the staff down, by the ids of drums.ts's pieces. */
const KIT: readonly number[] = [
	...[52, 49, 55, 57, 42, 92, 46, 51, 53, 56, 50, 48],
	...[38, 37, 91, 39, 54, 47, 45, 41, 43, 36, 44]
];
const SNARE = '38';

/** A piece the caret can be on. */
export interface KitPiece extends DrumPiece {
	/** Which piece it is, in this track and after a save: its id, or what the file calls it. */
	key: string;
}

/** A piece without its "(hit)", the plain way to play it. */
export const pieceName = (piece: DrumPiece) => piece.name.replace(/ \(hit\)$/, '');

const keyOf = (articulation: Articulation) =>
	drumPiece([], articulation.id)
		? String(articulation.id)
		: `${articulation.uniqueId}@${articulation.staffLine}`;

/** The piece a note hits; null when it is none that is known. */
export function pieceOf(note: Note): string | null {
	const index = note.percussionArticulation;
	const own = note.beat.voice.bar.staff.track.percussionArticulations[index];
	if (own) return keyOf(own);
	return drumPiece([], index) ? String(index) : null;
}

/** A piece by its key, as the track's file has it; null when the track does not know it. */
function pieceByKey(track: Track, key: string): KitPiece | null {
	const own = track.percussionArticulations.find((each) => keyOf(each) === key);
	const piece = own ? drumPiece([own], 0) : drumPiece([], Number(key));
	return piece && { ...piece, key };
}

const sameLook = (a: DrumPiece, b: DrumPiece) =>
	a.name === b.name && a.staffLine === b.staffLine && a.noteHead === b.noteHead;

/** The keys of the pieces the track's first staff plays. */
function playedPieces(track: Track): Set<string> {
	const firsts = new Map<number, Note>();
	for (const bar of track.staves[0].bars) {
		for (const voice of bar.voices) {
			for (const beat of voice.beats) {
				for (const note of beat.notes) firsts.set(note.percussionArticulation, note);
			}
		}
	}
	return new Set([...firsts.values()].map(pieceOf).filter((key) => key !== null));
}

/**
 * The pieces the caret moves over, from the top of the staff down: a drum kit's
 * and any others the track plays. A piece of the kit that looks and is called
 * like one the track plays (its other snare or kick) is left out. `current`,
 * the caret's piece, always has a place.
 */
export function kitOf(track: Track, current?: string): KitPiece[] {
	const keys = playedPieces(track);
	if (current !== undefined) keys.add(current);
	const kit = [...keys].map((key) => pieceByKey(track, key)).filter((piece) => piece !== null);
	for (const id of KIT) {
		const piece = pieceByKey(track, String(id))!;
		if (!kit.some((each) => each.key === piece.key || sameLook(each, piece))) kit.push(piece);
	}
	const place = ({ key }: KitPiece) => {
		const index = KIT.indexOf(Number(key));
		return index < 0 ? KIT.length : index;
	};
	return kit.sort(
		(a, b) => a.staffLine - b.staffLine || place(a) - place(b) || a.name.localeCompare(b.name)
	);
}

/** The piece, or the snare when the track does not know it. */
export function knownPiece(track: Track, key: string | undefined): string {
	if (key !== undefined && pieceByKey(track, key)) return key;
	const snare = drumPiece([], Number(SNARE))!;
	return kitOf(track).find((piece) => piece.key === SNARE || piece.name === snare.name)!.key;
}

/** The piece `by` places further down the staff, or the last one that way. */
export function pieceBeside(track: Track, key: string, by: 1 | -1): string {
	const kit = kitOf(track, key);
	const index = kit.findIndex((piece) => piece.key === key) + by;
	return kit[Math.min(Math.max(0, index), kit.length - 1)].key;
}

/** The hit of a piece on a beat, if it has one. */
export function hitOn(beat: Beat, piece: string | undefined): Note | null {
	return beat.notes.find((note) => pieceOf(note) === piece) ?? null;
}

let known: Map<string, Articulation> | null = null;

/**
 * alphaTab's articulation of a piece. It has a table of them and exports none
 * of it, but an alphaTex track gets those its notes name.
 */
function articulationOf(key: string): Articulation {
	known ??= new Map(
		beside(() =>
			alphaTab.importer.ScoreLoader.loadAlphaTex(
				`\\track { instrument percussion } \\staff { score } ${DRUM_IDS.join(' ')}`
			)
		).tracks[0].percussionArticulations.map((each) => [keyOf(each), each])
	);
	return known.get(key)!;
}

/** The place of a piece in the track's list, put there if it is not in it. */
function placeIn(track: Track, key: string, articulation = () => articulationOf(key)): number {
	const list = track.percussionArticulations;
	const index = list.findIndex((each) => keyOf(each) === key);
	return index < 0 ? list.push(articulation()) - 1 : index;
}

/**
 * A new hit of a piece for a beat; null when the beat has no room. Guitar Pro
 * keeps a string for every note, also a drum's, so a beat takes six.
 */
export function newHit(beat: Beat, piece: string): Note | null {
	const { staff } = beat.voice.bar;
	let string = stringCount(staff);
	while (string > 0 && noteOn(beat, string)) string--;
	if (string === 0) return null;
	const note = new alphaTab.model.Note();
	note.string = string;
	note.percussionArticulation = placeIn(staff.track, piece);
	return note;
}

/** Makes copied hits those of the same pieces in another track; `from` is the list they were copied with. */
export function moveHits(beat: Beat, from: readonly Articulation[], track: Track): void {
	for (const note of beat.notes) {
		const own = from[note.percussionArticulation];
		if (own) note.percussionArticulation = placeIn(track, keyOf(own), () => own);
	}
}

/** The list of a new drum track: a whole kit. */
export const kitArticulations = () => KIT.map((id) => articulationOf(String(id)));

/**
 * How far below the top of a bar's box a piece's line is. alphaTab gives a
 * percussion staff room for five lines and centres fewer in it.
 */
export function pieceOffset(staffLine: number, height: number, lines: number): number {
	const room = Math.max(5, lines);
	return ((staffLine + room - lines) * height) / (room - 1) / 2;
}
