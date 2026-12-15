import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { refinish, type Score } from './model';
import { captureBars, cloneBeat, restoreBars } from './snapshot';
import { guitarTex, loadTex } from './testing';

/** The score as alphaTab serialises it, without ids (copies get new ones). */
function serialised(score: Score): unknown {
	const strip = (value: unknown): unknown => {
		if (Array.isArray(value)) return value.map(strip);
		if (value === null || typeof value !== 'object') return value;
		return Object.fromEntries(
			Object.entries(value)
				.filter(([key]) => key !== 'id' && !key.endsWith('noteid'))
				.map(([key, item]) => [key, strip(item)])
		);
	};
	return strip(JSON.parse(alphaTab.model.JsonConverter.scoreToJson(score)));
}

// Every kind of thing a beat or a note can carry that stage 4 may edit.
const RICH = guitarTex(
	[
		':8 5.1{h} 7.1 7.2{p} 5.2 5.3{sl} 7.3 (7.4{ss} 5.5{v}) 9.4',
		':4 7.2{b (0 4)} 5.3{pm} 12.1{nh} 3.2{x} {dy f} 3.3{t} 0.2{lr} -.2',
		':8 2.2{tu 3} 3.2{tu 3} 5.2{tu 3} :4 3.3{g} {txt "Fill"} 0.6 r'
	].join(' | ')
);

describe('bar snapshots', () => {
	it('copies beats and notes with every effect', () => {
		const score = loadTex(RICH);
		const staff = score.tracks[0].staves[0];
		const before = serialised(score);
		for (const bar of staff.bars) {
			const voice = bar.voices[0];
			const copies = voice.beats.map(cloneBeat);
			voice.beats = [];
			for (const copy of copies) voice.addBeat(copy);
		}
		refinish(staff, new alphaTab.Settings());
		expect(serialised(score)).toEqual(before);
	});

	it('restores bars as they were, again and again', () => {
		const score = loadTex(RICH);
		const staff = score.tracks[0].staves[0];
		const settings = new alphaTab.Settings();
		const before = serialised(score);
		const snapshot = captureBars(staff, 0, 2);
		for (let round = 0; round < 2; round++) {
			for (const bar of staff.bars) bar.voices[0].beats.splice(1, 2);
			refinish(staff, settings);
			expect(serialised(score)).not.toEqual(before);
			restoreBars(staff, snapshot, settings);
			expect(serialised(score)).toEqual(before);
		}
	});

	it('keeps slurs, which alphaTab does not derive', () => {
		const score = loadTex(guitarTex(':4 5.1{slur s1} 7.1 8.1{slur s1} r | :4 r r r r'));
		const staff = score.tracks[0].staves[0];
		const notes = () => staff.bars[0].voices[0].beats.map((beat) => beat.notes[0]);
		expect(notes()[0].slurDestination).toBe(notes()[2]);
		const snapshot = captureBars(staff, 0, 0);
		restoreBars(staff, snapshot, new alphaTab.Settings());
		expect(notes()[0].slurDestination).toBe(notes()[2]);
		expect(notes()[2].slurOrigin).toBe(notes()[0]);
		expect(notes()[2].isSlurDestination).toBe(true);
	});
});
