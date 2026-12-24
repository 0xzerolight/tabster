import { describe, expect, it } from 'vitest';
import {
	DEFAULT_TUNER,
	describeTuning,
	initialTuning,
	tabTuningFrom,
	tunerQuery,
	tuningOptions
} from './settings';

const DROP_D = [38, 45, 50, 55, 59, 64];

describe('the tab tuning in the URL', () => {
	it('round-trips a track’s tuning and name', () => {
		const query = tunerQuery({ name: 'Lead Guitar', notes: DROP_D });
		expect(query).toBe('?tuning=38%2C45%2C50%2C55%2C59%2C64&name=Lead+Guitar');
		expect(tabTuningFrom(new URLSearchParams(query))).toEqual({
			name: 'Lead Guitar',
			notes: DROP_D
		});
	});

	it('ignores what is not a tuning', () => {
		for (const tuning of ['', 'E,A,D', '40,500', '40,,45', Array(11).fill(40).join(',')]) {
			expect(tabTuningFrom(new URLSearchParams({ tuning })), tuning).toBeNull();
		}
		expect(tabTuningFrom(new URLSearchParams())).toBeNull();
		expect(tabTuningFrom(new URLSearchParams({ tuning: '40,45' }))).toEqual({
			name: 'This tab',
			notes: [40, 45]
		});
	});
});

describe('tuning options', () => {
	it('lists every preset by string count, starting from the remembered one', () => {
		const options = tuningOptions(null, DEFAULT_TUNER.tuning);
		expect(options[0]).toMatchObject({ key: '4:0', group: '4 strings' });
		expect(options.find((option) => option.key === '6:1')).toMatchObject({
			label: 'Drop D (D A D G B E)',
			group: '6 strings',
			notes: DROP_D
		});
		expect(options.map((option) => option.label)).toEqual(
			expect.arrayContaining(['Drop C# (C# G# C# F# A# D#)', 'F# standard (F# B E A D G B E)'])
		);
		expect(new Set(options.map((option) => option.key)).size).toBe(options.length);
		expect(initialTuning(options, DEFAULT_TUNER.tuning).label).toBe('E standard (E A D G B E)');
		expect(initialTuning(options, DROP_D).key).toBe('6:1');
	});

	it('puts the tab’s tuning first and picks it', () => {
		const options = tuningOptions({ name: 'Bass', notes: [28, 33, 38, 43] }, DROP_D);
		expect(options[0]).toEqual({
			key: 'tab',
			label: 'Bass: E Standard',
			group: 'This tab',
			notes: [28, 33, 38, 43]
		});
		expect(initialTuning(options, DROP_D).key).toBe('tab');
	});

	it('keeps a remembered tuning that is no preset', () => {
		const odd = [40, 45, 50, 55, 59, 62];
		const options = tuningOptions(null, odd);
		expect(options[0]).toMatchObject({ key: 'custom', label: 'Last used: E A D G B D' });
		expect(initialTuning(options, odd).key).toBe('custom');
		// Not twice when the tab has it.
		expect(tuningOptions({ name: 'Guitar', notes: odd }, odd).map((o) => o.key)).not.toContain(
			'custom'
		);
	});

	it('names tunings, or spells them out', () => {
		expect(describeTuning(DROP_D)).toBe('Drop D');
		expect(describeTuning([40, 45, 50, 55, 59, 62])).toBe('E A D G B D');
	});
});
