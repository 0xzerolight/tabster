import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { drumLegend, drumPiece, staffPosition } from './drums';

const NOTEHEAD_BLACK = 0xe0a4;
const NOTEHEAD_X = 0xe0a9;

const drumsOf = (tex: string) =>
	alphaTab.importer.ScoreLoader.loadAlphaTex(tex).tracks.find((track) => track.isPercussion)!;

describe('drumLegend', () => {
	it('lists the pieces a track plays, once each, from the top of the staff', () => {
		const legend = drumLegend(drumsOf(fixtureText('ode-to-joy')));
		expect(
			legend.map(({ name, staffLine }) => [name, staffLine, staffPosition(staffLine)])
		).toEqual([
			['Crash medium (hit)', -1, 'Above the staff'],
			['Hi-Hat (closed)', -1, 'Above the staff'],
			['Snare (hit)', 3, '2nd space from the top'],
			['Kick (hit)', 8, 'Bottom line']
		]);
		expect(legend.find((piece) => piece.name === 'Hi-Hat (closed)')?.noteHead).toBe(NOTEHEAD_X);
		expect(legend.find((piece) => piece.name === 'Kick (hit)')?.noteHead).toBe(NOTEHEAD_BLACK);
	});

	it('only lists what is played', () => {
		const track = drumsOf(`
			\\track "Drums" { instrument percussion }
			\\staff { score }
			\\articulation defaults
			:4 RideMiddle RideMiddle (RideMiddle SnareHit) r |`);
		expect(drumLegend(track).map((piece) => piece.name)).toEqual(['Ride (middle)', 'Snare (hit)']);
	});

	it('falls back to the Guitar Pro 7 defaults for files without their own list', () => {
		// As older Guitar Pro files come in: no articulations, notes by MIDI number.
		const track = drumsOf(fixtureText('ode-to-joy'));
		const ids = new Map(track.percussionArticulations.map((each, index) => [index, each.id]));
		for (const bar of track.staves[0].bars) {
			for (const beat of bar.voices[0].beats) {
				for (const note of beat.notes)
					note.percussionArticulation = ids.get(note.percussionArticulation)!;
			}
		}
		track.percussionArticulations = [];
		expect(drumLegend(track).map((piece) => [piece.name, piece.staffLine])).toEqual([
			['Crash medium (hit)', -1],
			['Hi-Hat (closed)', -1],
			['Snare (hit)', 3],
			['Kick (hit)', 8]
		]);
	});

	it('names an unknown articulation of the file’s by its element', () => {
		const own = { id: 9000, elementType: 'Gong', staffLine: -4, noteHeadDefault: NOTEHEAD_BLACK };
		expect(drumPiece([own], 0)).toEqual({ name: 'Gong', staffLine: -4, noteHead: NOTEHEAD_BLACK });
		expect(drumPiece([own], 36)).toEqual({
			name: 'Kick (hit)',
			staffLine: 7,
			noteHead: NOTEHEAD_BLACK
		});
		expect(drumPiece([], 9000)).toBeNull();
		expect(drumPiece([], -1)).toBeNull();
	});

	it('tells the bongos apart', () => {
		expect([60, 104, 105, 61, 106, 107].map((id) => drumPiece([], id)?.name)).toEqual([
			'Bongo high (hit)',
			'Bongo high (mute)',
			'Bongo high (slap)',
			'Bongo low (hit)',
			'Bongo low (mute)',
			'Bongo low (slap)'
		]);
	});
});

describe('staffPosition', () => {
	it('names lines, spaces and ledger lines', () => {
		expect([0, 1, 2, 3, 4, 5, 6, 7, 8].map(staffPosition)).toEqual([
			'Top line',
			'Top space',
			'2nd line from the top',
			'2nd space from the top',
			'Middle line',
			'2nd space from the bottom',
			'2nd line from the bottom',
			'Bottom space',
			'Bottom line'
		]);
		expect(staffPosition(-1)).toBe('Above the staff');
		expect(staffPosition(-2)).toBe('1st ledger line above');
		expect(staffPosition(-3)).toBe('Above the 1st ledger line');
		expect(staffPosition(-4)).toBe('2nd ledger line above');
		expect(staffPosition(9)).toBe('Below the staff');
		expect(staffPosition(10)).toBe('1st ledger line below');
		expect(staffPosition(13)).toBe('Below the 2nd ledger line');
	});
});
