import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { narrowEmptyBars } from './empty-bars';
import { LYRICS } from './lyrics';
import { applyNotation } from './notation';
import { readOverlay, roomUnder, showsRhythmRow } from './overlay';
import { RHYTHM, type RhythmRow } from './rhythm';
import { drawn, wordWidth } from './testing';

type Lookup = alphaTab.rendering.BoundsLookup;
type Staff = alphaTab.model.Staff;

const load = () => alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));

/**
 * alphaTab's lookup for the first `count` bars of a staff on one line, as it
 * would lay them out: bars 200 wide, the staff from 20 to 80, the line's
 * bounds reaching the row's `room` further, the beats spread evenly.
 */
function lineOf(staff: Staff, count: number, room: number): Lookup {
	const bars = staff.bars.slice(0, count).map((bar, index) => {
		const x = index * 200;
		const beats = bar.voices[0].beats;
		return {
			index,
			visualBounds: { x, y: 20, w: 200, h: 60 + room },
			bars: [
				{
					bar,
					visualBounds: { x, y: 20, w: 200, h: 60 },
					beats: beats.map((beat, at) => ({ beat, onNotesX: x + 40 + at * 40 }))
				}
			]
		};
	});
	return { staffSystems: [{ bars }] } as unknown as Lookup;
}

describe('showsRhythmRow and roomUnder', () => {
	it('gives the row to a staff drawn as tablature alone', () => {
		const score = load();
		const staff = score.tracks[0].staves[0];
		applyNotation(score, 'tab');
		expect(showsRhythmRow(staff)).toBe(true);
		applyNotation(score, 'both');
		expect(showsRhythmRow(staff)).toBe(false);
		applyNotation(score, 'score');
		expect(showsRhythmRow(staff)).toBe(false);
	});

	it('leaves room for the row, the words, both or neither', () => {
		expect(roomUnder(false, 0)).toBe(0);
		expect(roomUnder(true, 0)).toBe(RHYTHM.height);
		expect(roomUnder(false, 1)).toBe(LYRICS.height);
		expect(roomUnder(true, 1)).toBe(RHYTHM.height + LYRICS.height);
		// Each further verse makes it a line taller.
		expect(roomUnder(false, 3)).toBe(LYRICS.height + 2 * LYRICS.line);
	});
});

describe('readOverlay over what alphaTab draws', () => {
	const QUARTER_REST = '\uE4E5';

	/** The tab view of a guitar track, drawn by alphaTab. */
	function tabView(tex: string) {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\track "Guitar" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)\n${tex}`
		);
		applyNotation(score, 'tab');
		narrowEmptyBars(score);
		const { lookup, overlay } = drawn(score);
		/** Where the notes and rests that start at a tick of a bar are drawn. */
		const at = (bar: number, tick: number) =>
			lookup
				.findMasterBarByIndex(bar)!
				.bars[0].beats.find(({ beat }) => beat.playbackStart === tick)!.onNotesX;
		return { row: overlay.rhythm!, at };
	}
	const stems = (row: RhythmRow) =>
		[...row.stems.matchAll(/M([\d.]+) [\d.]+v([\d.]+)/g)].map((part) => Number(part[1]));
	/** The lowest beam's lines: the first and the last note each joins (a lone flag ends in the air). */
	function beams(row: RhythmRow): [number, number][] {
		const lines = [...row.beams.matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)/g)].map((part) =>
			part.slice(1).map(Number)
		);
		const lowest = Math.max(...lines.map(([, y]) => y));
		return lines.filter(([, y]) => y === lowest).map(([from, , to]) => [from, to]);
	}
	const near = (xs: number[]) => xs.map((x): unknown => expect.closeTo(x, 1));
	const every = (step: number, count: number) => Array.from({ length: count }, (_, i) => i * step);
	const notes = (count: number, more = '') => Array(count).fill(`3.3${more}`).join(' ');

	it('merges two voices into one row, each start with its shortest note', () => {
		// Quarters over a bass in eighths; a held chord over a bass in quarters.
		const { row, at } = tabView(`
			\\voice :4 0.1 1.1 3.1 0.1 | :1 0.1 |
			\\voice :8 ${Array(8).fill('0.6').join(' ')} | :4 0.6 2.5 0.6 2.5 |
		`);
		const eighths = every(480, 8).map((tick) => at(0, tick));
		expect(stems(row)).toEqual(near([...eighths, ...every(960, 4).map((tick) => at(1, tick))]));
		expect(beams(row).flat()).toEqual(near(eighths));
		expect(row.rests).toEqual([]);
	});

	it('follows the second voice through a bar the first one rests in', () => {
		const { row, at } = tabView(`
			\\voice :1 r | :1 3.3 |
			\\voice :8 0.6 2.5 0.4 2.5 0.6 2.5 0.4 2.5 | :1 r |
		`);
		const eighths = every(480, 8).map((tick) => at(0, tick));
		// The bar is as wide as its notes need, not a resting bar's.
		expect(eighths[7] - eighths[0]).toBeGreaterThan(150);
		expect(stems(row)).toEqual(near(eighths));
		expect(beams(row).flat()).toEqual(near(eighths));
		expect(row.rests).toEqual([]);
	});

	it('shows a rest only where no voice sounds', () => {
		// The melody rests on beats 2 and 4; the bass holds a half note, then rests with it.
		const { row, at } = tabView(`
			\\voice :4 0.1 r 0.1 r |
			\\voice :2 0.6 :4 0.6 r |
		`);
		expect(stems(row)).toEqual(near([at(0, 0), at(0, 1920)]));
		expect(row.rests.map(({ x, text }) => [x, text])).toEqual([
			[expect.closeTo(at(0, 2880), 1), QUARTER_REST]
		]);
	});

	it('numbers a tuplet once, however the voices share it', () => {
		// Triplets in both voices on beat 1; over a plain eighth pair on beat 2.
		const { row, at } = tabView(`
			\\voice :4 0.1{tu 3} :8 0.1{tu 3} :8 0.1 0.1 :2 0.1 |
			\\voice :8 0.6{tu 3} 0.6{tu 3} 0.6{tu 3} 0.6{tu 3} 0.6{tu 3} 0.6{tu 3} :2 0.6 |
		`);
		expect(row.tuplets.map(({ x, text }) => [x, text])).toEqual([
			[expect.closeTo((at(0, 0) + at(0, 640)) / 2, 1), '3'],
			[expect.closeTo((at(0, 960) + at(0, 1600)) / 2, 1), '3']
		]);
	});

	it('meets the other voice again after a septuplet, which alphaTab ends a tick early', () => {
		const { row, at } = tabView(`
			\\voice :16 ${notes(7, '{tu 7}')} :4 3.3 :2 3.3 |
			\\voice :4 0.6 0.6 :2 0.6 |
		`);
		expect(stems(row)).toHaveLength(9);
		expect(beams(row)).toEqual([near([at(0, 0), at(0, 822)])]);
		expect(row.tuplets.map(({ text }) => text)).toEqual(['7']);
	});

	it('beams a pickup bar and an odd metre by their beats', () => {
		const pickup = tabView(`\\ac :8 ${notes(3)} | :1 3.3 |`);
		// The first of three eighths leads in alone.
		const [flag, pair] = beams(pickup.row);
		expect(flag[0]).toBeCloseTo(pickup.at(0, 0), 0);
		expect(pair).toEqual(near([pickup.at(0, 480), pickup.at(0, 960)]));

		const { row, at } = tabView(`\\ts (7 8) :8 ${notes(7)} |`);
		expect(beams(row)).toEqual([near([at(0, 0), at(0, 1440)]), near([at(0, 1920), at(0, 2880)])]);
	});

	it('draws nothing under bars of rest, each of which keeps a place of its own', () => {
		const { row, at } = tabView(`:4 ${notes(4)} | :1 r | :1 r | :4 r ${notes(3)} |`);
		expect(at(2, 0)).toBeGreaterThan(at(1, 0));
		expect(stems(row)).toEqual(
			near([...every(960, 4).map((tick) => at(0, tick)), at(3, 960), at(3, 1920), at(3, 2880)])
		);
		expect(row.rests.map(({ x, text }) => [x, text])).toEqual([
			[expect.closeTo(at(3, 0), 1), QUARTER_REST]
		]);
	});
});

describe('the words under what alphaTab draws', () => {
	const STAFF = '\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)';
	const SONG = 'I walk a lone ly road the on ly one that I have ev er known'.split(' ');
	/** Sixteen sung bars of eight syllables, two verses. */
	const sung = (lyric: (at: number) => string) =>
		Array.from({ length: 16 }, (_, bar) => {
			const notes = Array.from({ length: 8 }, (_, at) => `3.3 {lyrics 1 "${lyric(bar * 8 + at)}"}`);
			return `:8 ${notes.join(' ')} |`;
		}).join('\n');

	/** The words under a guitar beside that voice, and the bar each one stands under. */
	function under(guitar: string, width?: number) {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\track "Guitar" ${STAFF}\n${guitar}\n\\track "Voice" ${STAFF}\n${sung((at) => SONG[at % SONG.length])}`
		);
		applyNotation(score, 'tab');
		narrowEmptyBars(score, wordWidth);
		const { lookup, overlay } = drawn(score, { width });
		const lines = lookup.staffSystems.map(({ bars }) => {
			const { x, w } = bars[bars.length - 1].visualBounds;
			return { bottom: bars[0].visualBounds.y + bars[0].visualBounds.h, right: x + w, bars };
		});
		return overlay.lyrics.map((word) => {
			const line = lines.findLast(({ bottom }) => word.y > bottom)!;
			const end = word.x + wordWidth(word.text);
			const holds = line.bars.find(({ visualBounds: { x, w } }) => word.x >= x && end <= x + w);
			return { text: word.text, over: Math.max(0, end - line.right), bar: holds?.index };
		});
	}

	it('gives the bars a track rests through room for the words sung in them', () => {
		const words = under(Array(16).fill(':1 r |').join('\n'));
		expect(words.map(({ text }) => text)).toEqual(Array(8).fill(SONG).flat());
		// Every word stands under the bar it is sung in.
		expect(words.map(({ bar }) => bar)).toEqual(words.map((_, at) => Math.floor(at / 8)));
	});

	it('gives them the room on a phone, and when the rest is written in parts', () => {
		const words = under(Array(16).fill(':2 r :4 r r |').join('\n'), 390);
		expect(words.map(({ bar }) => bar)).toEqual(words.map((_, at) => Math.floor(at / 8)));
	});

	it('keeps the words of the bars after them on the line', () => {
		const bars = Array(4)
			.fill(':1 r |')
			.concat(Array(12).fill(':8 3.3 3.3 3.3 3.3 3.3 3.3 3.3 3.3 |'));
		const words = under(bars.join('\n'));
		expect(words.filter(({ over }) => over > 0)).toEqual([]);
	});
});

describe('readOverlay', () => {
	it('draws the row under a tab staff and the words under the row', () => {
		const score = load();
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: staff,
			wordWidth
		});
		// Bar 1: a rest and three quarter notes; bar 2: a whole note (no stem).
		const top = 80 + RHYTHM.gap;
		expect(overlay.rhythm?.stems).toBe(
			[80, 120, 160].map((x) => `M${x} ${top}v${RHYTHM.stem}`).join('')
		);
		expect(overlay.rhythm?.rests).toHaveLength(1);
		expect(overlay.lyrics.map((word) => word.text)).toEqual(['Oh', 'when', 'the', 'saints']);
		const baseline = 80 + RHYTHM.height + LYRICS.baseline;
		expect(overlay.lyrics.every((word) => word.y === baseline)).toBe(true);
		// Each word is centred under its note.
		expect(overlay.lyrics[0].x).toBe(80 - wordWidth('Oh') / 2);
	});

	it('draws no row with the sheet shown, and the words under everything alphaTab drew', () => {
		const score = load();
		applyNotation(score, 'score');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(false, 0);
		const overlay = readOverlay(lineOf(staff, 1, room), {
			scale: 1,
			room,
			lyrics: staff,
			wordWidth
		});
		expect(overlay.rhythm).toBeNull();
		expect(overlay.lyrics[0].y).toBe(80 + LYRICS.baseline);
	});

	it('puts the lead’s words under another track, at the moments they are sung', () => {
		const score = load();
		applyNotation(score, 'tab');
		const lead = score.tracks[0].staves[0];
		const rhythm = score.tracks[1].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(rhythm, 1, room), {
			scale: 1,
			room,
			lyrics: lead,
			wordWidth
		});
		// The rhythm guitar plays one chord in the bar; the words spread across it.
		const xs = overlay.lyrics.map((word) => word.x);
		expect(overlay.lyrics.map((word) => word.text)).toEqual(['Oh', 'when', 'the']);
		expect(xs).toEqual([...xs].sort((a, b) => a - b));
		expect(xs[2]).toBeGreaterThan(100);
	});

	it('numbers each tuplet as alphaTab groups it, and dots a dotted rest', () => {
		// A triplet of quarters and a half note; a dotted quarter rest, an eighth, two eighth triplets.
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Guitar" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			:4 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} :2 3.3 |
			:4 r{d} :8 3.3 :8 3.3{tu 3} r{tu 3} 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} 3.3{tu 3} |
		`);
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const row = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: null,
			wordWidth
		}).rhythm!;
		// Bar 1's beats are at 40, 80, 120, 160; bar 2's eight at 240, 280, … 520.
		expect(row.tuplets.map(({ x, text }) => [x, text])).toEqual([
			[80, '3'],
			[360, '3'],
			[480, '3']
		]);
		expect(row.rests.map((rest) => rest.x)).toEqual([240, 360]);
		expect(row.dots.match(/M/g)).toHaveLength(1);
		expect(row.dots.startsWith('M245.3 ')).toBe(true);
	});

	/** How many notes each beam (or flag) of a bar joins, in the tab view. */
	function beamed(tex: string, at = 0): number[] {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\track "Guitar" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)\n${tex}`
		);
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const line = lineOf(staff, at + 1, room);
		line.staffSystems[0].bars.splice(0, at);
		const { beams } = readOverlay(line, { scale: 1, room, lyrics: null, wordWidth }).rhythm!;
		// The notes are 40 apart; every note has the lowest beam, and a lone one a short flag.
		const drawn = [...beams.matchAll(/M([\d.]+) ([\d.]+)H([\d.]+)/g)].map((part) =>
			part.slice(1).map(Number)
		);
		const lowest = Math.max(...drawn.map(([, y]) => y));
		return drawn
			.filter(([, y]) => y === lowest)
			.map(([from, , to]) => Math.floor((to - from) / 40) + 1);
	}
	const notes = (count: number, more = '') => Array(count).fill(`3.3${more}`).join(' ');

	it('beams the common metres by their beats', () => {
		for (const beats of [2, 3, 4]) {
			expect(beamed(`\\ts (${beats} 4) :8 ${notes(beats * 2)} |`)).toEqual(Array(beats).fill(2));
			expect(beamed(`\\ts (${beats} 4) :16 ${notes(beats * 4)} |`)).toEqual(Array(beats).fill(4));
		}
		for (const beats of [2, 3, 4]) {
			const metre = `\\ts (${beats * 3} 8)`;
			expect(beamed(`${metre} :8 ${notes(beats * 3)} |`)).toEqual(Array(beats).fill(3));
			expect(beamed(`${metre} :16 ${notes(beats * 6)} |`)).toEqual(Array(beats).fill(6));
		}
		expect(beamed(`:8 ${notes(12, '{tu 3}')} |`)).toEqual([3, 3, 3, 3]);
	});

	it('keeps the note after an uneven tuplet out of its beam', () => {
		expect(beamed(`:16 ${notes(7, '{tu 7}')} ${notes(4)} :2 3.3 |`)).toEqual([7, 4]);
		// alphaTab cuts every note to whole ticks, so each tuplet of the bar starts earlier still.
		expect(beamed(`:16 ${notes(28, '{tu 7}')} |`)).toEqual([7, 7, 7, 7]);
		expect(beamed(`:32 ${notes(52, '{tu 13 8}')} |`)).toEqual([13, 13, 13, 13]);
		// One that starts between two beats and ends on one.
		expect(beamed(`:8 3.3 :32 ${notes(7, '{tu 7}')} :16 ${notes(4)} :2 3.3 |`)).toEqual([8, 4]);
	});

	it('beams a pickup bar towards the beat it leads into', () => {
		// Three eighths before bar 1 start halfway through a beat; two start on one.
		expect(beamed(`\\ac :8 ${notes(3)} | :1 3.3 |`)).toEqual([1, 2]);
		expect(beamed(`\\ac :8 ${notes(2)} | :1 3.3 |`)).toEqual([2]);
		// In 6/8, the last eighth of a dotted quarter and a whole one.
		expect(beamed(`\\ts (6 8) \\ac :8 ${notes(4)} | :1 3.3 |`)).toEqual([1, 3]);
		// A septuplet, a tick short, leads in as a whole beat.
		expect(beamed(`\\ac :16 3.3 ${notes(7, '{tu 7}')} | :1 3.3 |`)).toEqual([1, 7]);
	});

	it('beams the odd metres and the sixteenth ones as alphaTab does', () => {
		const bar = (count: number, unit: number, more = 1) =>
			beamed(`\\ts (${count} ${unit}) :${unit * more} ${notes(count * more)} |`);
		expect(bar(3, 8)).toEqual([3]);
		expect(bar(5, 8)).toEqual([3, 2]);
		expect(bar(7, 8)).toEqual([4, 3]);
		expect(bar(7, 8, 2)).toEqual([8, 6]);
		expect(bar(8, 8)).toEqual([3, 3, 2]);
		expect(bar(3, 16)).toEqual([3]);
		expect(bar(5, 16)).toEqual([3, 2]);
		expect(bar(6, 16)).toEqual([3, 3]);
		expect(bar(7, 16)).toEqual([4, 3]);
		expect(bar(12, 16)).toEqual([3, 3, 3, 3]);
	});

	it('beams by the groups the file sets, in the metre they are set for', () => {
		const riff = `\\ts (7 8) \\beaming (8 2 2 3) :8 ${notes(7)}`;
		expect(beamed(`${riff} |`)).toEqual([2, 2, 3]);
		expect(beamed(`${riff} | :16 ${notes(14)} |`, 1)).toEqual([4, 4, 6]);
		// Another metre has its own beats; the groups come back with theirs.
		expect(beamed(`${riff} | \\ts (4 4) ${notes(8)} |`, 1)).toEqual([2, 2, 2, 2]);
		expect(beamed(`${riff} | \\ts (4 4) ${notes(8)} | \\ts (7 8) ${notes(7)} |`, 2)).toEqual([
			2, 2, 3
		]);
		const waltz = `\\ts (6 8) \\beaming (8 2 4) :8 ${notes(6)} | \\ts (3 4) ${notes(6)} |`;
		expect(beamed(waltz)).toEqual([2, 4]);
		expect(beamed(waltz, 1)).toEqual([2, 2, 2]);
		// Groups that do not fill the bar say nothing of it.
		expect(beamed(`\\ts (7 8) \\beaming (8 2 2) :8 ${notes(7)} |`)).toEqual([4, 3]);
		// With groups for two note values, the bar's shortest note picks.
		const two = '\\ts (4 4) \\beaming (8 4 4) \\beaming (16 4 4 4 4)';
		expect(beamed(`${two} :8 ${notes(8)} |`)).toEqual([4, 4]);
		expect(beamed(`${two} :16 ${notes(16)} |`)).toEqual([4, 4, 4, 4]);
	});

	it('stacks the verses, each line of lyrics at its own height', () => {
		// Two verses under a repeated bar, the first line of the file empty; a third from bar 2.
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			\\lyrics ""
			\\lyrics "one two"
			\\lyrics "uno dos"
			\\lyrics 1 "three four"
			\\ro \\rc 2 :2 3.3 3.3 | :2 3.3 3.3 |
		`);
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const { lyrics } = readOverlay(lineOf(staff, 2, room), {
			scale: 2,
			room,
			lyrics: staff,
			wordWidth
		});
		const at = (line: number) => 80 + room + 2 * (LYRICS.baseline + line * LYRICS.line);
		expect(lyrics.map(({ y, text }) => [y, text])).toEqual([
			[at(0), 'one'],
			[at(0), 'two'],
			[at(1), 'uno'],
			[at(1), 'dos'],
			[at(2), 'three'],
			[at(2), 'four']
		]);
		// The verses sing the same notes: their words stand under each other.
		expect(lyrics[2].x).toBe(lyrics[0].x);
	});

	it('has no words without a staff to take them from', () => {
		const score = load();
		applyNotation(score, 'tab');
		const staff = score.tracks[0].staves[0];
		const room = roomUnder(true, 0);
		const overlay = readOverlay(lineOf(staff, 2, room), {
			scale: 1,
			room,
			lyrics: null,
			wordWidth
		});
		expect(overlay.lyrics).toEqual([]);
		expect(overlay.rhythm).not.toBeNull();
	});
});
