// The rhythm row under a tab staff, as on Songsterr: a short stem under every
// note, beams along the bottom joining the notes of one beat, a dot, a number
// under each tuplet, and a small rest where the track rests. alphaTab can only draw tab
// rhythm as stems that start at the fret numbers and run through the staff,
// so its own is switched off and this row is drawn over the notation, from
// where alphaTab put the beats. Geometry only: the page draws the result.

/** One beat of the shown staff, in the order played. */
export interface RhythmBeat {
	/** Where its stem goes, in the notation's pixels. */
	x: number;
	/** Its start in the bar as written, in ticks; in a pickup bar, counted from where the full bar would start. */
	start: number;
	/** The note value as a divisor: 1 whole, 2 half, 4 quarter, 8 eighth… */
	duration: number;
	dots: number;
	rest: boolean;
	/** The tuplet's number (3 for a triplet); 0 without one. */
	tuplet: number;
	/** Which of the bar's tuplets it is part of, as alphaTab groups them, from 0; -1 outside one. */
	tupletGroup: number;
}

/** One bar of one line of the notation. */
export interface RhythmBar {
	/** The bottom of the staff the row hangs under. */
	bottom: number;
	/** The groups beamed together, in ticks, from the bar's start and over again: `beamGroups`. */
	groups: readonly number[];
	beats: RhythmBeat[];
}

/** A glyph or number of the row, centred on `x` with its baseline at `y`. */
export interface RhythmText {
	x: number;
	y: number;
	text: string;
}

/** What to draw: path data for the lines, and the few texts. */
export interface RhythmRow {
	/** Stems, stroked thin. */
	stems: string;
	/** Beams and flags, stroked `beam × scale` thick. */
	beams: string;
	/** Augmentation dots, filled. */
	dots: string;
	/** Rests, in alphaTab's music font. */
	rests: RhythmText[];
	tuplets: RhythmText[];
}

/** The row's measures in pixels at 100% zoom. */
export const RHYTHM = {
	/** From the staff's bottom line to the stems. */
	gap: 8,
	stem: 14,
	beam: 2.2,
	/** Between the beams of a sixteenth and shorter. */
	beamGap: 4.5,
	/** A lone note's flag. */
	flag: 6,
	/** The room the row takes under the staff. */
	height: 28
} as const;

/** The size of the row's rests and tuplet numbers at 100% zoom. */
export const RHYTHM_TEXT = { rest: 17, tuplet: 9 } as const;

/** SMuFL's rests by note value, whole to 64th. */
const RESTS: Record<number, string> = {
	1: '\uE4E3',
	2: '\uE4E4',
	4: '\uE4E5',
	8: '\uE4E6',
	16: '\uE4E7',
	32: '\uE4E8',
	64: '\uE4E9'
};

/** How many beams a note value has: none for a quarter and longer. */
export function beamCount(duration: number): number {
	if (duration >= 64) return 4;
	if (duration >= 32) return 3;
	if (duration >= 16) return 2;
	return duration >= 8 ? 1 : 0;
}

const round = (value: number) => Math.round(value * 100) / 100;

interface Flagged {
	x: number;
	beams: number;
}

/**
 * The row for the bars drawn, at a zoom (1 = 100%). A bar the track rests
 * through shows nothing, as the staff above it, unless `restBars` asks for
 * its rests (the editor, where a rest is a place to type a note).
 */
export function rhythmRow(bars: readonly RhythmBar[], scale: number, restBars = false): RhythmRow {
	const stem = RHYTHM.stem * scale;
	const stems: string[] = [];
	const beams: string[] = [];
	const dots: string[] = [];
	const rests: RhythmText[] = [];
	const tuplets: RhythmText[] = [];
	const dot = (x: number, y: number) => {
		const r = 1.2 * scale;
		dots.push(
			`M${round(x - r)} ${round(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
		);
	};

	for (const bar of bars) {
		if (!restBars && bar.beats.every((beat) => beat.rest)) continue;
		const top = bar.bottom + RHYTHM.gap * scale;
		const bottom = top + stem;
		// The notes beamed together: those of one beat, until a rest or a longer note.
		const runs: Flagged[][] = [];
		let run: Flagged[] | null = null;
		let slot = -1;
		for (const beat of bar.beats) {
			if (beat.rest) {
				run = null;
				const glyph = RESTS[beat.duration];
				if (!glyph) continue;
				const y = round(top + stem * 0.62);
				rests.push({ x: beat.x, y, text: glyph });
				// A dotted rest's dots sit beside it, in the space above its line.
				for (let index = 0; index < beat.dots; index++) {
					dot(beat.x + (6.5 + index * 3.5) * scale, y - 2 * scale);
				}
				continue;
			}
			// A whole note has no stem, a half note a short one.
			if (beat.duration >= 2) {
				const length = beat.duration === 2 ? stem * 0.55 : stem;
				stems.push(`M${round(beat.x)} ${round(top)}v${round(length)}`);
			}
			for (let index = 0; index < beat.dots; index++) {
				dot(beat.x + (4 + index * 3.5) * scale, bottom - 4 * scale);
			}
			const count = beamCount(beat.duration);
			if (count === 0) {
				run = null;
				continue;
			}
			const beatSlot = groupAt(bar.groups, beat.start);
			if (!run || beatSlot !== slot) {
				run = [];
				runs.push(run);
				slot = beatSlot;
			}
			run.push({ x: beat.x, beams: count });
		}

		for (const notes of runs) {
			const levels = Math.max(...notes.map((note) => note.beams));
			for (let level = 1; level <= levels; level++) {
				const y = round(bottom - (level - 1) * RHYTHM.beamGap * scale - (RHYTHM.beam * scale) / 2);
				let first = -1;
				for (let index = 0; index <= notes.length; index++) {
					const on = index < notes.length && notes[index].beams >= level;
					if (on && first < 0) first = index;
					if (on || first < 0) continue;
					const last = index - 1;
					let from = notes[first].x;
					let to = notes[last].x;
					if (first === last) {
						// A lone flag points at the rest of its group: back when it ends it, on otherwise.
						const back = first > 0 && first === notes.length - 1;
						if (back) from -= RHYTHM.flag * scale;
						else to += RHYTHM.flag * scale;
					}
					beams.push(`M${round(from)} ${y}H${round(to)}`);
					first = -1;
				}
			}
		}

		// One number under each tuplet, between its first and last beat: beamed
		// or not (a triplet of quarters), its rests included.
		// Another voice's notes may stand between them.
		const groups = new Map<number, RhythmBeat[]>();
		for (const beat of bar.beats) {
			if (beat.tupletGroup < 0) continue;
			const group = groups.get(beat.tupletGroup);
			if (group) group.push(beat);
			else groups.set(beat.tupletGroup, [beat]);
		}
		for (const group of groups.values()) {
			tuplets.push({
				x: round((group[0].x + group[group.length - 1].x) / 2),
				y: round(bottom + 10 * scale),
				text: String(group[0].tuplet)
			});
		}
	}

	return { stems: stems.join(''), beams: beams.join(''), dots: dots.join(''), rests, tuplets };
}

const QUARTER = 960;

/** The length of a note as written, in ticks; `numerator` notes are played in the time of `denominator`. */
export function noteTicks(
	duration: number,
	dots: number,
	numerator: number,
	denominator: number
): number {
	const plain = ((QUARTER * 4) / duration) * (2 - 0.5 ** dots);
	return (plain * denominator) / numerator;
}

/**
 * The part of a tick alphaTab cuts off each note of a tuplet: its lengths are
 * whole ticks, so seven sixteenths in the time of four end a tick before the
 * beat does.
 */
export function cutOff(
	duration: number,
	dots: number,
	numerator: number,
	denominator: number
): number {
	const ticks = noteTicks(duration, dots, numerator, denominator);
	return ticks - Math.floor(ticks);
}

/** The metres beamed in uneven groups, in notes of their unit: alphaTab's defaults. */
const UNEVEN: Record<string, readonly number[]> = {
	'5/8': [3, 2],
	'7/8': [4, 3],
	'8/8': [3, 3, 2],
	'10/8': [4, 3, 3],
	'4/16': [2, 2],
	'5/16': [3, 2],
	'7/16': [4, 3]
};

/**
 * The groups a time signature is beamed in, in ticks, over and over: threes
 * where eighths or sixteenths are counted in threes (3/8, 6/8, 12/16), the
 * uneven groups of an odd metre, quarters otherwise.
 */
export function beamGroups(numerator: number, denominator: number): readonly number[] {
	const unit = (QUARTER * 4) / denominator;
	const uneven = UNEVEN[`${numerator}/${denominator}`];
	if (uneven) return uneven.map((notes) => notes * unit);
	const threes = (denominator === 8 || denominator === 16) && numerator % 3 === 0;
	return [threes ? unit * 3 : QUARTER];
}

/** Which of the groups, repeated without end, a tick of the bar falls in. */
function groupAt(groups: readonly number[], tick: number): number {
	let index = 0;
	for (let end = groups[0]; tick >= end; end += groups[index % groups.length]) index++;
	return index;
}
