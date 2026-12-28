import { describe, expect, it } from 'vitest';
import { DIAL_STOP, glide, needleTarget, steadyCents } from './needle';

describe('needleTarget', () => {
	it('is the reading itself on the scale', () => {
		expect(needleTarget(-12.5)).toBe(-12.5);
		expect(needleTarget(50)).toBe(50);
	});

	it('is the stop on its side for a note further off', () => {
		expect(needleTarget(51)).toBe(DIAL_STOP);
		expect(needleTarget(-374)).toBe(-DIAL_STOP);
	});
});

describe('glide', () => {
	it('moves towards the reading without passing it', () => {
		let shown = 0;
		const places: number[] = [];
		for (let frame = 0; frame < 20; frame++) places.push((shown = glide(shown, 30, 16)));
		for (let index = 1; index < places.length; index++) {
			expect(places[index]).toBeGreaterThan(places[index - 1]);
			expect(places[index]).toBeLessThanOrEqual(30);
		}
		expect(places[0]).toBeLessThan(6);
	});

	it('covers the same way in one long frame as in several short ones', () => {
		let shown = -40;
		for (let frame = 0; frame < 6; frame++) shown = glide(shown, 10, 16);
		expect(glide(-40, 10, 96)).toBeCloseTo(shown, 6);
	});

	it('arrives', () => {
		let shown = 50;
		for (let frame = 0; frame < 60; frame++) shown = glide(shown, -3, 16);
		expect(shown).toBe(-3);
	});
});

describe('steadyCents', () => {
	it('rounds a first reading', () => {
		expect(steadyCents(null, 26.4)).toBe(26);
		expect(steadyCents(null, -26.6)).toBe(-27);
	});

	it('keeps what was said while the reading wavers around it', () => {
		let said = steadyCents(null, 26.4);
		for (const cents of [26.6, 26.9, 26.2, 25.1, 26.99]) {
			said = steadyCents(said, cents);
			expect(said).toBe(26);
		}
	});

	it('follows a reading that moves on', () => {
		expect(steadyCents(26, 27)).toBe(27);
		expect(steadyCents(26, 12.3)).toBe(12);
	});
});
