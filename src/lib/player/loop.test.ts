import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { barRange, containsBar, moveLoopEnd, rangeTicks, sameRange, withinRange } from './loop';
import { SOUNDFONT, SOUNDS } from './sound-set';
import { songMidi } from './synth-export';
import { drumTab, livePlayer, peak, SAMPLE_RATE, song, soundFile } from './testing';

describe('barRange', () => {
	it('orders the ends of a drag in either direction', () => {
		expect(barRange(1, 4)).toEqual({ start: 1, end: 4 });
		expect(barRange(4, 1)).toEqual({ start: 1, end: 4 });
		expect(barRange(2, 2)).toEqual({ start: 2, end: 2 });
	});
});

describe('containsBar and sameRange', () => {
	it('include both ends', () => {
		expect(containsBar({ start: 1, end: 3 }, 1)).toBe(true);
		expect(containsBar({ start: 1, end: 3 }, 3)).toBe(true);
		expect(containsBar({ start: 1, end: 3 }, 4)).toBe(false);
		expect(containsBar(null, 0)).toBe(false);
		expect(sameRange({ start: 1, end: 2 }, { start: 1, end: 2 })).toBe(true);
		expect(sameRange({ start: 1, end: 2 }, null)).toBe(false);
		expect(sameRange(null, null)).toBe(true);
	});
});

describe('moveLoopEnd', () => {
	it('selects the current bar when there is no selection and the edge moves right', () => {
		expect(moveLoopEnd(null, 3, 1, 8)).toEqual({ start: 3, end: 3 });
		expect(moveLoopEnd(null, 3, -1, 8)).toBeNull();
	});

	it('moves the right edge one bar at a time', () => {
		expect(moveLoopEnd({ start: 2, end: 3 }, 0, 1, 8)).toEqual({ start: 2, end: 4 });
		expect(moveLoopEnd({ start: 2, end: 4 }, 0, -1, 8)).toEqual({ start: 2, end: 3 });
	});

	it('keeps at least one bar and stays within the score', () => {
		expect(moveLoopEnd({ start: 2, end: 2 }, 0, -1, 8)).toEqual({ start: 2, end: 2 });
		expect(moveLoopEnd({ start: 2, end: 7 }, 0, 1, 8)).toEqual({ start: 2, end: 7 });
		expect(moveLoopEnd(null, 12, 1, 8)).toEqual({ start: 7, end: 7 });
	});

	it('has nothing to select in an empty score', () => {
		expect(moveLoopEnd(null, 0, 1, 0)).toBeNull();
	});
});

describe('rangeTicks', () => {
	const bars = [
		{ start: 0, end: 3840 },
		{ start: 3840, end: 7680 },
		{ start: 7680, end: 11520 }
	];

	it('runs from the first bar start to where the last bar ends', () => {
		expect(rangeTicks({ start: 0, end: 1 }, (bar) => bars[bar])).toEqual({
			startTick: 0,
			endTick: 7680
		});
		expect(rangeTicks({ start: 2, end: 2 }, (bar) => bars[bar])).toEqual({
			startTick: 7680,
			endTick: 11520
		});
	});

	it('never ends before it starts, even for bars that never play', () => {
		expect(rangeTicks({ start: 0, end: 0 }, () => ({ start: 0, end: 0 }))).toEqual({
			startTick: 0,
			endTick: 1
		});
	});
});

describe('a loop of selected bars', () => {
	/** So many seconds of the first of these bars, looped. */
	const looped = (bars: string, tempo: number, speed: number, seconds: number) => {
		const { score, settings } = song(drumTab(bars, tempo));
		const { synth, listened } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
		const range = new alphaTab.synth.PlaybackRange();
		Object.assign(
			range,
			rangeTicks({ start: 0, end: 0 }, (bar) => ({ start: bar * 3840, end: (bar + 1) * 3840 }))
		);
		synth.playbackRange = range;
		synth.playbackSpeed = speed;
		synth.isLooping = true;
		synth.play();
		return listened(seconds);
	};

	it('comes round in time', () => {
		const audio = looped(':4 SnareHit SnareHit SnareHit SnareHit |', 120, 0.5, 9.5);
		const step = 2 * Math.round(SAMPLE_RATE / 500);
		const hits: number[] = [];
		for (let at = 0; at < audio.length; at += step) {
			const time = at / 2 / SAMPLE_RATE;
			if (peak(audio.subarray(at, at + step)) > 0.05 && time - (hits.at(-1) ?? -1) > 0.7)
				hits.push(time);
		}
		// A beat a second, over two turns.
		expect(hits).toHaveLength(10);
		for (const [index, hit] of hits.slice(1).entries()) {
			expect(Math.abs(hit - hits[index] - 1)).toBeLessThan(0.03);
		}
	});

	it('leaves the bar after it silent', () => {
		for (const [tempo, speed] of [
			[60, 1],
			[240, 2],
			[97, 0.5]
		]) {
			const bar = (4 * 60) / tempo / speed;
			expect(
				peak(looped(':1 r | :4 SnareHit SnareHit SnareHit SnareHit |', tempo, speed, 2.2 * bar))
			).toBe(0);
		}
	});
});

describe('withinRange', () => {
	const ticks = { startTick: 3840, endTick: 7680 };

	it('leaves a position inside the range alone', () => {
		expect(withinRange(3840, ticks)).toBe(3840);
		expect(withinRange(5000, ticks)).toBe(5000);
	});

	it('brings a position before the range to its start', () => {
		expect(withinRange(2880, ticks)).toBe(3840);
	});

	it('keeps a position at or past the end before the end tick', () => {
		expect(withinRange(7680, ticks)).toBe(7679);
		expect(withinRange(9000, ticks)).toBe(7679);
	});

	it('is the start of a range one tick long', () => {
		expect(withinRange(500, { startTick: 100, endTick: 101 })).toBe(100);
	});
});
