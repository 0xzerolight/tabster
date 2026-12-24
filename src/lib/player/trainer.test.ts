import { describe, expect, it } from 'vitest';
import { afterRepeat, type Training } from './trainer';

/** Every step from `speed` on, as "speed:repeats done at it". */
function run(speed: number, repeats: number, settings: Parameters<typeof afterRepeat>[1]) {
	let training: Training = { speed, repeats: 0 };
	return Array.from({ length: repeats }, () => {
		training = afterRepeat(training, settings);
		return `${training.speed}:${training.repeats}`;
	});
}

describe('afterRepeat', () => {
	it('raises the speed by the step after so many repeats', () => {
		expect(run(60, 5, { start: 60, target: 100, step: 5, every: 2 })).toEqual([
			'60:1',
			'65:0',
			'65:1',
			'70:0',
			'70:1'
		]);
		expect(run(60, 3, { start: 60, target: 100, step: 10, every: 1 })).toEqual([
			'70:0',
			'80:0',
			'90:0'
		]);
	});

	it('stops at the target, a last short step included, and stays there', () => {
		expect(run(90, 5, { start: 90, target: 100, step: 7, every: 1 })).toEqual([
			'97:0',
			'100:0',
			'100:0',
			'100:0',
			'100:0'
		]);
	});

	it('goes by the numbers as they are now, never back down', () => {
		const settings = { start: 60, target: 100, step: 5, every: 4 };
		expect(afterRepeat({ speed: 80, repeats: 2 }, { ...settings, every: 2 })).toEqual({
			speed: 85,
			repeats: 0
		});
		expect(afterRepeat({ speed: 80, repeats: 2 }, { ...settings, target: 70 })).toEqual({
			speed: 80,
			repeats: 0
		});
	});
});
