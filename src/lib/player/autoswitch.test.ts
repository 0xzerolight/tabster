import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { planSwitches, trackActivity, type TrackActivity } from './autoswitch';

/** A track from a bar pattern: "x" plays, "." rests. */
const track = (family: string, pattern: string): TrackActivity => ({
	family,
	plays: [...pattern].map((bar) => bar === 'x')
});

describe('trackActivity', () => {
	it('reads each track’s family and the bars it plays in', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));
		expect(trackActivity(score)).toEqual([
			track('Guitar', 'xx..xxxx'),
			track('Guitar', 'xxxxxxxx'),
			track('Bass', 'xxxxxxxx')
		]);
	});

	it('counts drums as their own family', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		expect(trackActivity(score).map((each) => each.family)).toEqual(['Guitar', 'Bass', 'Drums']);
	});
});

describe('planSwitches', () => {
	it('lets one singer stand in for another, whatever instruments the file gives them', () => {
		const tracks = trackActivity(
			alphaTab.importer.ScoreLoader.loadAlphaTex(`
\\track "Lead Vocals" { instrument altosax } \\staff { score } :1 C4 | r | r | C4
\\track "Saxophone" { instrument altosax } \\staff { score } :1 C4 | C4 | C4 | C4
\\track "Backing Vocals" { instrument trombone } \\staff { score } :1 r | C4 | C4 | r`)
		);
		expect(tracks.map(({ family }) => family)).toEqual(['Vocals', 'Reed', 'Vocals']);
		expect(planSwitches(tracks, 0)).toEqual([0, 2, 2, 0]);
	});

	it('goes by the instrument a track starts with, not the one it names', () => {
		const tracks = trackActivity(
			alphaTab.importer.ScoreLoader.loadAlphaTex(`
\\track "A" { instrument acousticgrandpiano } \\staff { score } :1 C4 {instrument flute} | C4
\\track "B" { instrument piccolo } \\staff { score } :1 C4 | C4`)
		);
		expect(tracks.map(({ family }) => family)).toEqual(['Pipe', 'Pipe']);
	});

	it('shows a track of the same family through a rest, and the chosen one again after', () => {
		const tracks = [
			track('Guitar', 'xx..xxxx'),
			track('Guitar', 'xxxxxxxx'),
			track('Bass', 'xxxxxxxx')
		];
		expect(planSwitches(tracks, 0)).toEqual([0, 0, 1, 1, 0, 0, 0, 0]);
		// The others play throughout: nothing to switch.
		expect(planSwitches(tracks, 1)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
		expect(planSwitches(tracks, 2)).toEqual([2, 2, 2, 2, 2, 2, 2, 2]);
	});

	it('stays through a short rest', () => {
		const tracks = [track('Guitar', 'xx.xx..x'), track('Guitar', 'xxxxxxxx')];
		expect(planSwitches(tracks, 0)).toEqual([0, 0, 0, 0, 0, 1, 1, 0]);
		expect(planSwitches(tracks, 0, 3)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
	});

	it('never stands in with another family', () => {
		const tracks = [track('Guitar', 'x....x'), track('Bass', 'xxxxxx'), track('Drums', 'xxxxxx')];
		expect(planSwitches(tracks, 0)).toEqual([0, 0, 0, 0, 0, 0]);
	});

	it('picks the track that plays most of the rest, and keeps it while it plays', () => {
		const tracks = [
			track('Guitar', 'x.....x'),
			track('Guitar', 'xxx...x'),
			track('Guitar', 'x.xxxxx'),
			track('Guitar', 'x.x....')
		];
		// Only track 1 plays in the second bar. It stays while it plays (in the third bar
		// too, though track 2 plays more of what is left from there), then track 2 takes over.
		expect(planSwitches(tracks, 0)).toEqual([0, 1, 1, 2, 2, 2, 0]);
	});

	it('keeps the stand-in through a bar where nobody plays, and switches for an intro', () => {
		const tracks = [track('Keys', '...xx'), track('Keys', 'x.xxx')];
		expect(planSwitches(tracks, 0)).toEqual([1, 1, 1, 0, 0]);
		// Nobody plays the first bar: nothing to show instead yet.
		expect(planSwitches([track('Keys', '...x'), track('Keys', '.xxx')], 0)).toEqual([0, 1, 1, 0]);
	});

	it('has an empty plan for a track that is not there', () => {
		expect(planSwitches([], 0)).toEqual([]);
	});
});
