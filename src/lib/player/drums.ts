// The drum legend (Alt+L): which line or space of the staff, and which note
// head, is which drum, for the pieces a drum track actually plays. A note's
// piece is an articulation: from its track's list (Guitar Pro 6 and later,
// alphaTex) or, for older files, alphaTab's Guitar Pro 7 defaults by number,
// which alphaTab does not export: DEFAULTS mirrors them (alphaTab 1.9).
//
// Staff positions are alphaTab's "steps": 0 is the top line of the five, each
// step half a space further down (8 is the bottom line), negative above.

import type * as alphaTab from '@coderline/alphatab';

export interface DrumPiece {
	name: string;
	/** The position on the staff, in steps from the top line (see above). */
	staffLine: number;
	/** The note head, as a SMuFL code point in alphaTab's music font. */
	noteHead: number;
}

/**
 * id, name (Guitar Pro 7's, but for the bongos: it calls both of them "Hand"),
 * staff position, note head.
 */
const DEFAULTS: readonly (readonly [number, string, number, number])[] = [
	[29, 'Ride (choke)', 2, 0xe0a9],
	[30, 'Cymbal (hit)', -3, 0xe0a9],
	[31, 'Snare (side stick)', 3, 0xe0d0],
	[33, 'Snare (side stick)', 3, 0xe0a9],
	[34, 'Snare (hit)', 3, 0xe0a4],
	[35, 'Kick (hit)', 8, 0xe0a4],
	[36, 'Kick (hit)', 7, 0xe0a4],
	[37, 'Snare (side stick)', 3, 0xe0a9],
	[38, 'Snare (hit)', 3, 0xe0a4],
	[39, 'Hand Clap (hit)', 3, 0xe0a4],
	[40, 'Snare (hit)', 3, 0xe0a4],
	[41, 'Low Floor Tom (hit)', 5, 0xe0a4],
	[42, 'Hi-Hat (closed)', -1, 0xe0a9],
	[43, 'Very Low Tom (hit)', 6, 0xe0a4],
	[44, 'Pedal Hi-Hat (hit)', 9, 0xe0a9],
	[45, 'Low Tom (hit)', 5, 0xe0a4],
	[46, 'Hi-Hat (open)', -1, 0xe0b3],
	[47, 'Mid Tom (hit)', 4, 0xe0a4],
	[48, 'High Tom (hit)', 2, 0xe0a4],
	[49, 'Crash high (hit)', -2, 0xe0f8],
	[50, 'High Floor Tom (hit)', 1, 0xe0a4],
	[51, 'Ride (middle)', 0, 0xe0a9],
	[52, 'China (hit)', -3, 0xe0f9],
	[53, 'Ride (bell)', 0, 0xe0dd],
	[54, 'Tambourine (hit)', 3, 0xe0be],
	[55, 'Splash (hit)', -2, 0xe0a9],
	[56, 'Cowbell medium (hit)', 0, 0xe0be],
	[57, 'Crash medium (hit)', -1, 0xe0f8],
	[58, 'Vibraslap (hit)', 28, 0xe0a4],
	[59, 'Ride (edge)', 2, 0xe0a9],
	[60, 'Bongo high (hit)', -4, 0xe0a4],
	[61, 'Bongo low (hit)', -7, 0xe0a4],
	[62, 'Conga high (mute)', 19, 0xe0a4],
	[63, 'Conga high (hit)', 14, 0xe0a4],
	[64, 'Conga low (hit)', 17, 0xe0a4],
	[65, 'Timbale high (hit)', 9, 0xe0a4],
	[66, 'Timbale low (hit)', 10, 0xe0a4],
	[67, 'Agogo high (hit)', 11, 0xe0a4],
	[68, 'Agogo low (hit)', 12, 0xe0a4],
	[69, 'Cabasa (hit)', 23, 0xe0a4],
	[70, 'Left Maraca (hit)', -12, 0xe0a4],
	[71, 'Whistle high (hit)', -17, 0xe0a4],
	[72, 'Whistle low (hit)', -11, 0xe0a4],
	[73, 'Guiro (hit)', 38, 0xe0a4],
	[74, 'Guiro (scrap-return)', 37, 0xe0a4],
	[75, 'Claves (hit)', 20, 0xe0a4],
	[76, 'Woodblock high (hit)', -10, 0xe0be],
	[77, 'Woodblock low (hit)', -9, 0xe0be],
	[78, 'Cuica (mute)', 29, 0xe0a9],
	[79, 'Cuica (open)', 30, 0xe0a4],
	[80, 'Triangle (mute)', 26, 0xe0a9],
	[81, 'Triangle (hit)', 27, 0xe0a4],
	[82, 'Shaker (hit)', -23, 0xe0a4],
	[83, 'Tinkle Bell (hit)', -20, 0xe0a4],
	[84, 'Bell Tree (hit)', -18, 0xe0a4],
	[85, 'Castanets (hit)', 21, 0xe0a4],
	[86, 'Surdo (hit)', 36, 0xe0a4],
	[87, 'Surdo (mute)', 35, 0xe0a9],
	[91, 'Snare (rim shot)', 3, 0xe0dd],
	[92, 'Hi-Hat (half)', -1, 0xe0f7],
	[93, 'Ride (edge)', 0, 0xe0a9],
	[94, 'Ride (choke)', 0, 0xe0a9],
	[95, 'Splash (choke)', -2, 0xe0a9],
	[96, 'China (choke)', -3, 0xe0f9],
	[97, 'Crash high (choke)', -2, 0xe0f8],
	[98, 'Crash medium (choke)', -1, 0xe0f8],
	[99, 'Cowbell low (hit)', 1, 0xe0be],
	[100, 'Cowbell low (tip)', 1, 0xe0a9],
	[101, 'Cowbell medium (tip)', 0, 0xe0a9],
	[102, 'Cowbell high (hit)', -1, 0xe0be],
	[103, 'Cowbell high (tip)', -1, 0xe0a9],
	[104, 'Bongo high (mute)', -5, 0xe0a4],
	[105, 'Bongo high (slap)', -6, 0xe0a9],
	[106, 'Bongo low (mute)', -8, 0xe0a4],
	[107, 'Bongo low (slap)', -16, 0xe0a9],
	[108, 'Conga low (slap)', 16, 0xe0a9],
	[109, 'Conga low (mute)', 15, 0xe0a4],
	[110, 'Conga high (slap)', 13, 0xe0a9],
	[111, 'Tambourine (return)', 2, 0xe0be],
	[112, 'Tambourine (roll)', 1, 0xe0be],
	[113, 'Tambourine (hand)', -7, 0xe0a9],
	[114, 'Grancassa (hit)', 25, 0xe0a4],
	[115, 'Piatti (hat)', 18, 0xe0a4],
	[116, 'Piatti (hand)', 24, 0xe0a9],
	[117, 'Cabasa (return)', 22, 0xe0a4],
	[118, 'Left Maraca (return)', -13, 0xe0a4],
	[119, 'Right Maraca (hit)', -14, 0xe0a4],
	[120, 'Right Maraca (return)', -15, 0xe0a4],
	[122, 'Shaker (return)', -24, 0xe0a4],
	[123, 'Bell Tree (return)', -19, 0xe0a4],
	[124, 'Golpe (thumb)', -21, 0xe0a5],
	[125, 'Golpe (finger)', -22, 0xe0a5],
	[126, 'Ride (middle)', 2, 0xe0a9],
	[127, 'Ride (bell)', 2, 0xe0dd]
];

/** The ids of the pieces above. */
export const DRUM_IDS: readonly number[] = DEFAULTS.map(([id]) => id);

const BY_ID = new Map(
	DEFAULTS.map(([id, name, staffLine, noteHead]) => [id, { name, staffLine, noteHead }])
);

/** What the legend needs of an articulation (alphaTab's InstrumentArticulation). */
export type ArticulationInfo = Pick<
	alphaTab.model.InstrumentArticulation,
	'id' | 'elementType' | 'staffLine' | 'noteHeadDefault'
>;

/**
 * The piece a note plays: `index` is the note's `percussionArticulation`,
 * into the track's articulations or, past their end, a default id.
 */
export function drumPiece(
	articulations: readonly ArticulationInfo[],
	index: number
): DrumPiece | null {
	if (index < 0) return null;
	const own = articulations[index];
	if (own) {
		return {
			name: BY_ID.get(own.id)?.name ?? (own.elementType.trim() || 'Drum'),
			staffLine: own.staffLine,
			noteHead: own.noteHeadDefault
		};
	}
	return BY_ID.get(index) ?? null;
}

const pieceKey = (piece: DrumPiece) => `${piece.name}|${piece.staffLine}|${piece.noteHead}`;

/** The pieces a drum track plays, each once, from the top of the staff down. */
export function drumLegend(track: alphaTab.model.Track): DrumPiece[] {
	const pieces = new Map<string, DrumPiece>();
	for (const staff of track.staves) {
		if (!staff.isPercussion) continue;
		for (const bar of staff.bars) {
			for (const voice of bar.voices) {
				for (const beat of voice.beats) {
					for (const note of beat.notes) {
						const piece = drumPiece(track.percussionArticulations, note.percussionArticulation);
						if (piece && !pieces.has(pieceKey(piece))) pieces.set(pieceKey(piece), piece);
					}
				}
			}
		}
	}
	return [...pieces.values()].sort(
		(a, b) => a.staffLine - b.staffLine || a.name.localeCompare(b.name)
	);
}

const ORDINALS = ['1st', '2nd', '3rd'];
const ordinal = (n: number) => ORDINALS[n - 1] ?? `${n}th`;

const ON_STAFF = [
	'Top line',
	'Top space',
	'2nd line from the top',
	'2nd space from the top',
	'Middle line',
	'2nd space from the bottom',
	'2nd line from the bottom',
	'Bottom space',
	'Bottom line'
];

/** A staff position in words: "Middle line", "Above the staff", "2nd ledger line below". */
export function staffPosition(step: number): string {
	if (step >= 0 && step <= 8) return ON_STAFF[step];
	const above = step < 0;
	const beyond = above ? -step : step - 8;
	const side = above ? 'above' : 'below';
	if (beyond % 2 === 0) return `${ordinal(beyond / 2)} ledger line ${side}`;
	if (beyond === 1) return above ? 'Above the staff' : 'Below the staff';
	return `${above ? 'Above' : 'Below'} the ${ordinal((beyond - 1) / 2)} ledger line`;
}
