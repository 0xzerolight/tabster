import { describe, expect, it } from 'vitest';
import { contentDisposition, etagMatches, parseId } from './http';

describe('http helpers', () => {
	it('accepts only positive whole-number ids', () => {
		expect(parseId('1')).toBe(1);
		expect(parseId('9007199254740991')).toBe(9007199254740991);
		for (const id of [undefined, '', '0', '01', '-1', '1.0', '1e3', 'x', '9007199254740993']) {
			expect(parseId(id), String(id)).toBeNull();
		}
	});

	it('matches entity tags, weak and listed ones included', () => {
		expect(etagMatches('"a"', '"a"')).toBe(true);
		expect(etagMatches('W/"a"', '"a"')).toBe(true);
		expect(etagMatches('"b", "a"', '"a"')).toBe(true);
		expect(etagMatches('*', '"a"')).toBe(true);
		expect(etagMatches('"b"', '"a"')).toBe(false);
		expect(etagMatches(null, '"a"')).toBe(false);
	});

	it('gives non-ASCII filenames an ASCII fallback', () => {
		expect(contentDisposition('Für "Elise".gp')).toBe(
			`attachment; filename="F_r _Elise_.gp"; filename*=UTF-8''F%C3%BCr%20%22Elise%22.gp`
		);
	});
});
