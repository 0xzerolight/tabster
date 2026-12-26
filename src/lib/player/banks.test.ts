import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from './banks';

describe('the controllers', () => {
	it('are each a number of its own, and none that MIDI has a use for', () => {
		const numbers: number[] = Object.values(CONTROLLERS);
		expect(new Set(numbers).size).toBe(numbers.length);
		// MIDI leaves 102 to 119 undefined.
		for (const number of numbers) {
			expect(number).toBeGreaterThanOrEqual(102);
			expect(number).toBeLessThan(120);
		}
	});
});
