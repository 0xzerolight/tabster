import { describe, expect, it } from 'vitest';
import { megabytes, parseSize } from './limits';

describe('parseSize', () => {
	it('reads BODY_SIZE_LIMIT as the Node adapter does', () => {
		expect(parseSize('50M')).toBe(50 * 1024 * 1024);
		expect(parseSize('1.5g')).toBe(1.5 * 1024 ** 3);
		expect(parseSize('512K')).toBe(524288);
		expect(parseSize('1000')).toBe(1000);
		expect(parseSize('Infinity')).toBe(Infinity);
		expect(megabytes(parseSize('200M'))).toBe('200 MB');
	});
});
