// Random actions of every kind (notes, techniques, bars, tracks, the clipboard)
// in one undo history. The seeds are fixed, so every run does the same; a
// failure names the actions up to it.

import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { isFretted, STAND_IN_TUNINGS, standardTuning } from '#lib/tunings.js';
import { EDITOR_ACTIONS, performAction, type ActionInput, type EditorAction } from './actions';
import { kitOf } from './drums';
import { Editor } from './editor';
import type { Score, Staff } from './model';
import { chordName, lyricsOf } from './names';
import { barInfo, TRIPLET_FEELS } from './structure';
import { HARMONICS, SLIDES, techniquesOf, TREMOLOS, TRILLS } from './techniques';
import { describeStaff, drumTex, guitarTex, loadTex, reopened, saved, serialised } from './testing';
import { instrumentChangeAt } from './tracks';

/** How many changes a run makes. */
const CHANGES = 40;
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

/** Numbers from 0 to 1 that follow from the seed (mulberry32). */
function numbers(seed: number): () => number {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
}

/** Every action, the commonest listed more than once. */
const NAMES = [
	...(Object.keys(EDITOR_ACTIONS) as EditorAction[]),
	...(['fret', 'fret', 'fret', 'fret', 'right', 'right', 'right', 'duration', 'tie'] as const),
	...(['copy', 'paste', 'paste', 'deleteBar', 'hammer', 'slide', 'hit', 'hit', 'hit'] as const)
];

/** Those that work on everything selected. */
const ON_SELECTION = [
	...(['deleteNote', 'duration', 'shorter', 'longer', 'dot', 'rest', 'tie', 'triplet'] as const),
	...(['tuplet', 'deleteBeat', 'hammer', 'slide', 'legatoSlide', 'bend', 'vibrato'] as const),
	...(['palmMute', 'letRing', 'harmonic', 'tap', 'deadNote', 'ghostNote', 'accent'] as const),
	...(['staccato', 'graceNote', 'tremolo', 'pickStroke', 'strum', 'trill'] as const),
	...(['copy', 'copy', 'cut', 'paste', 'paste'] as const),
	...(['fretUp', 'fretDown', 'stringUp', 'stringDown'] as const)
] satisfies EditorAction[];

const STRINGED = [25, 30, 33, 40, 105];

class Player {
	readonly done: string[] = [];
	#next: () => number;

	constructor(
		readonly editor: Editor,
		seed: number
	) {
		this.#next = numbers(seed);
	}

	#below(count: number): number {
		return Math.floor(this.#next() * count);
	}

	#pick<T>(from: readonly T[]): T {
		return from[this.#below(from.length)];
	}

	/** Instruments for the caret's track; Track settings can give a piano strings, a change cannot. */
	#programs(): readonly number[] {
		return this.editor.editable ? STRINGED : [0, 40, 73];
	}

	#input(name: EditorAction): ActionInput {
		const bars = this.editor.score.masterBars.length;
		switch (name) {
			case 'fret':
				return { value: this.#below(10) };
			case 'duration':
				return { value: this.#pick([1, 2, 4, 8, 16, 32, 64]) };
			case 'tempo':
				return { value: this.#pick([60, 100, 200]) };
			case 'repeatEnd':
				return { value: this.#pick([0, 2, 3]) };
			case 'tuplet':
				return { value: this.#pick([3, 5, 6, 7]) };
			case 'tripletFeel':
				return { value: this.#pick(TRIPLET_FEELS).feel };
			case 'endings':
				return { variant: this.#pick([[], [1], [2], [1, 3]]) };
			case 'section':
				return { variant: this.#pick(['', 'Verse', 'Chorus']) };
			case 'chordName':
				return { variant: this.#pick(['', 'Am', 'C', 'G7/B']) };
			case 'lyrics':
				return {
					variant: this.#pick(['', 'one two', 'hel-lo _ my+old friend'])
						.split(' _ ')
						.map((text) => ({
							text,
							startBar: this.#below(bars)
						}))
				};
			case 'slide':
				return { variant: this.#pick(SLIDES).kind };
			case 'harmonic':
				return { variant: this.#pick(HARMONICS).kind };
			case 'bend':
				return {
					variant: this.#pick([
						undefined,
						null,
						{ shape: 'bendRelease', amount: 2 },
						{ shape: 'prebend', amount: 4 }
					])
				};
			case 'tremolo':
				return { variant: this.#pick(TREMOLOS) };
			case 'pickStroke':
			case 'strum':
				return { variant: this.#pick(['down', 'up']) };
			case 'trill':
				return { variant: this.#pick(TRILLS) };
			case 'timeSignature':
				return { variant: { numerator: this.#pick([2, 3, 4, 7]), denominator: 4 } };
			case 'copy':
			case 'cut': {
				const start = this.#below(bars);
				return { variant: { start, end: start + this.#below(3) } };
			}
			case 'addTrack':
				if (this.#below(3) === 0) {
					return { variant: { name: '', instrument: 0, tuning: [], capo: 0, drums: true } };
				}
			// falls through
			case 'editTrack':
				return {
					variant: {
						name: `Track ${this.#below(100)}`,
						instrument: this.#pick(name === 'addTrack' ? STRINGED : [...this.#programs(), 25]),
						tuning: this.#pick([
							standardTuning(4),
							[...STAND_IN_TUNINGS.first].reverse(),
							standardTuning(7)
						]),
						capo: this.#below(3)
					}
				};
			case 'instrumentChange':
				return { variant: this.#pick([null, ...this.#programs()]) };
			default:
				return {};
		}
	}

	/** One action, now and then on another track or bar or on a selection; whether it changed the score. */
	act(): boolean {
		const { editor } = this;
		if (this.#below(6) === 0) editor.setTrack(this.#below(editor.score.tracks.length));
		const { staff } = editor;
		if (staff && this.#below(4) === 0) {
			const { beats } = this.#pick(staff.bars).voices[0];
			const line = staff.isPercussion
				? this.#pick(kitOf(staff.track)).key
				: 1 + this.#below(staff.tuning.length);
			editor.place(this.#pick(beats), line);
		}
		const selects = staff !== null && this.#below(5) === 0;
		if (selects && this.#below(4) === 0) editor.selectAll();
		else if (selects) {
			const near = Math.min(staff.bars.length - 1, editor.caret.bar + this.#below(3));
			editor.place(this.#pick(staff.bars[near].voices[0].beats), undefined, true);
		}
		const name = this.#pick(selects ? ON_SELECTION : NAMES);
		const { track, bar, beat, string, piece } = editor.caret;
		// Half the digits come soon enough after the last to make a two-digit fret.
		const time = this.done.length * this.#pick([100, 5000]);
		const input = this.#input(name);
		this.done.push(
			`${name} ${JSON.stringify(input)} at ${track}:${bar}:${beat}:${piece ?? string}, selected: ${editor.selectedBeats.length}`
		);
		const change = performAction(editor, name, { ...input, time });
		return change !== null && change.firstBar !== null;
	}
}

const Pedal = alphaTab.model.SustainPedalMarkerType;

/** The staff's notes: as tablature or hits, or as pitches when it has no strings (a save gives it stand-in ones). */
function notesOf(staff: Staff): string {
	// An empty bar's placeholder comes back with another duration.
	if (staff.isPercussion || isFretted(staff))
		return describeStaff(staff).replace(/\d+[dt\d]*:e/g, 'e');
	return staff.bars
		.flatMap((bar) => bar.voices[0].beats)
		.map((beat) => {
			const notes = beat.notes.map((note) => note.realValue).join(' ');
			return beat.isEmpty ? 'e' : `${beat.duration}:${notes}`;
		})
		.join(', ');
}

/** The song as it is shown and played: the bars, and the notes, techniques, pedal and instruments of every track. */
function song(score: Score): string[] {
	const bars = score.masterBars.map((_, bar) => barInfo(score, bar));
	return [
		JSON.stringify(bars),
		...score.tracks.map((track) => {
			let program = track.playbackInfo.program;
			return JSON.stringify([
				track.name,
				bars.map((_, bar) => (program = instrumentChangeAt(track, bar) ?? program)),
				track.staves.map((staff) => [
					staff.capo,
					notesOf(staff),
					lyricsOf(staff),
					staff.bars.map((bar) => [
						bar.voices[0].beats.map((beat) => [
							chordName(beat),
							beat.notes.map((note) => techniquesOf(beat, note))
						]),
						bar.sustainPedals
							.filter((mark) => mark.pedalType !== Pedal.Hold)
							.map((mark) => [mark.pedalType, mark.ratioPosition])
					])
				])
			]);
		})
	];
}

const LINKS = `${guitarTex(`:8 5.2{h} 7.2 8.2{sl} 5.2 :4 5.3{lr} 7.3{b (0 4)} |
:8 {tu 3} 5.2{pm} 5.2{pm} 5.2{pm} :4 5.6 (5.2{t} 5.3).2 r | \\ro \\ts 3 4 :4 7.1{v} -.1{h} 5.1 |
\\rc 2 \\tempo 90 :2 5.1{instrument 30} :4 -.6 | \\ts 4 4 :1 3.6 | -.6 | -.6{sl} | 5.6 | r`)}
\\track "Rhythm" { instrument electricbassfinger } \\staff { tabs } \\tuning (G2 D2 A1 E1)
:2 3.1 5.1{h} | 7.1 7.2 | :4 3.1 r r | :2 -.1 :4 r | :1 -.1{sl} | 5.1 | 3.3 | -.3 | r
\\track "Piano" { instrument acousticgrandpiano } \\staff { score }
\\spd 0 :1 C4 | \\spu 1 C4 | \\spd 0 :2 C4 :4 E4 | \\spu 0.5 :2 D4 :4 E4 | \\spd 0 :1 C4 | C4 | \\spu 0 \\spd 0.5 C4 | \\spu 1 C4 | C4`;

const BEATS = `${drumTex(`:8 (36 42) 42 (38 42) 42 (36 42) (36 42) (38 42) 46 | \\ro :4 36 38{d} :8 38 r |
\\rc 2 :8 {tu 3} 43 43 41 :4 (36 49) r | \\ts 3 4 :2 (35 40) :4 63{t} | :4 r 51 51{t}`)}
\\track "Percussion" { instrument percussion } \\staff { score } :4 70 70 | r | 60 61 64 | r | r`;

const SONGS: [string, () => Score][] = [
	['linked notes and pedal marks', () => loadTex(LINKS)],
	['two drum tracks', () => loadTex(BEATS)],
	['the same after a save', () => reopened(loadTex(LINKS))],
	['Ode to Joy, with drums', () => loadTex(fixtureText('ode-to-joy'))],
	['When the Saints, after a save', () => reopened(loadTex(fixtureText('saints')))]
];

describe('random edits', () => {
	it.each(SONGS.flatMap(([name, load]) => SEEDS.map((seed) => ({ name, load, seed }))))(
		'of $name (seed $seed) are saved, undone and redone',
		{ timeout: 30_000 },
		({ load, seed }) => {
			const editor = new Editor(load(), new alphaTab.Settings(), 0);
			const player = new Player(editor, seed);
			const start = serialised(editor.score);
			let changes = 0;
			while (changes < CHANGES) {
				if (!player.act()) continue;
				changes += 1;
				expect(song(saved(editor.score)), player.done.join('\n')).toEqual(song(editor.score));
			}
			while (editor.redo());
			const end = serialised(editor.score);

			while (editor.undo());
			expect(serialised(editor.score) === start, `undo of\n${player.done.join('\n')}`).toBe(true);
			while (editor.redo());
			expect(serialised(editor.score) === end, `redo of\n${player.done.join('\n')}`).toBe(true);
			while (editor.undo());
			expect(serialised(editor.score) === start, `undo again of\n${player.done.join('\n')}`).toBe(
				true
			);
		}
	);
});
