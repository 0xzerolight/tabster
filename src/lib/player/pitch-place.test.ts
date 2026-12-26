import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { applyNotation } from './notation';
import { pitchPlace, pitchRoom } from './pitch-place';
import type { Notation } from './state';
import { drawn } from './testing';

const TABS = '\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)';

/** A track drawn by alphaTab in a view, with where its first line and its staves are. */
function shown(tex: string, notation: Notation = 'tab') {
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`\\track "One" ${tex}`);
	applyNotation(score, notation);
	const { lookup } = drawn(score);
	const line = lookup.staffSystems[0];
	return { score, lookup, line, first: line.bars[0] };
}

describe('pitchPlace', () => {
	it('is over the tuning letters, left of the first beat and clear of the bar number', () => {
		const { lookup, line, first } = shown(
			`${TABS} \\tempo 120 \\section "Verse" :4 3.3 3.3 3.3 3.3 |`
		);
		const place = pitchPlace(lookup, 1)!;
		expect(place.x).toBe(line.realBounds.x);
		expect(place.x).toBeLessThan(first.visualBounds.x);
		expect(place.y + place.height).toBe(first.bars[0].visualBounds.y - 14);
		// Room for "−12", about 32 pixels, before what stands over the first beat.
		expect(first.bars[0].beats[0].realBounds.x - place.x).toBeGreaterThan(36);
	});

	it('has the same place without letters: drums, a piano, the sheet', () => {
		for (const [tex, notation] of [
			['{ instrument percussion } \\staff { score } \\articulation defaults KickHit |', 'tab'],
			['{ instrument acousticgrandpiano } \\staff { score } \\tuning none :1 C4 |', 'tab'],
			[`${TABS} :1 3.3 |`, 'score']
		] as const) {
			const { lookup, line, first } = shown(tex, notation);
			const place = pitchPlace(lookup, 1)!;
			expect(place.x).toBe(line.realBounds.x);
			expect(place.y + place.height).toBe(first.bars[0].visualBounds.y - 14);
		}
	});

	it('stands higher over two staves, whose bar number does', () => {
		const { lookup, first } = shown(`${TABS} :1 3.3 |`, 'both');
		expect(first.bars).toHaveLength(2);
		const place = pitchPlace(lookup, 1)!;
		expect(place.y + place.height).toBe(first.bars[0].visualBounds.y - 26);
	});

	it('has no place while nothing is drawn', () => {
		expect(pitchPlace(new alphaTab.rendering.BoundsLookup(), 1)).toBeNull();
	});
});

describe('pitchRoom', () => {
	/** Where the button's top comes at a zoom, in pixels, in a notation with that room added. */
	function top(tex: string, scale: number, notation: Notation = 'tab') {
		const { score, first } = shown(tex, notation);
		const track = score.tracks[0];
		// The notation is drawn at 100% here, with alphaTab's padding of 20, which no zoom changes.
		const staff = (first.bars[0].visualBounds.y - 20 + pitchRoom(track, scale, 20)) * scale + 20;
		const { y } = pitchPlace(
			{
				staffSystems: [
					{
						realBounds: { x: 0 },
						bars: [{ bars: first.bars.map(() => ({ visualBounds: { y: staff } })) }]
					}
				]
			} as unknown as alphaTab.rendering.BoundsLookup,
			scale
		)!;
		return y;
	}

	it('keeps the button on the page at every zoom, with a tempo mark or without', () => {
		for (const scale of [0.5, 0.75, 1, 1.5, 2]) {
			for (const notation of ['tab', 'score', 'both'] as const) {
				expect(top(`${TABS} \\tempo 120 :1 3.3 |`, scale, notation)).toBeGreaterThanOrEqual(0);
				expect(top(`${TABS} :1 3.3 |`, scale, notation)).toBeGreaterThanOrEqual(0);
			}
		}
	});

	it('adds none where alphaTab leaves enough', () => {
		const [marked, plain] = [`${TABS} \\tempo 120 :1 3.3 |`, `${TABS} :1 3.3 |`].map(
			(tex) => shown(tex).score.tracks[0]
		);
		for (const scale of [0.5, 1, 2]) {
			expect(pitchRoom(marked, scale, 16)).toBe(0);
			expect(pitchRoom(plain, scale, 16)).toBeGreaterThan(0);
		}
	});
});
