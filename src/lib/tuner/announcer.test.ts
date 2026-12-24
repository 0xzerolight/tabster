import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAnnouncer } from './announcer';

describe('createAnnouncer', () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it('says the first text at once, then at most one a second, the latest', () => {
		const said: string[] = [];
		const announcer = createAnnouncer((text) => said.push(text));
		announcer.update('12 cents flat');
		expect(said).toEqual(['12 cents flat']);
		vi.advanceTimersByTime(300);
		announcer.update('11 cents flat');
		vi.advanceTimersByTime(300);
		announcer.update('10 cents flat');
		expect(said).toEqual(['12 cents flat']);
		vi.advanceTimersByTime(400);
		expect(said).toEqual(['12 cents flat', '10 cents flat']);
		vi.advanceTimersByTime(5000);
		expect(said).toHaveLength(2);
		// After a quiet second a new text is said at once.
		announcer.update('In tune');
		expect(said).toEqual(['12 cents flat', '10 cents flat', 'In tune']);
	});

	it('says nothing when the text is back to what was said last', () => {
		const said: string[] = [];
		const announcer = createAnnouncer((text) => said.push(text));
		announcer.update('12 cents flat');
		announcer.update('11 cents flat');
		announcer.update('12 cents flat');
		vi.advanceTimersByTime(5000);
		expect(said).toEqual(['12 cents flat']);
	});

	it('says nothing more once stopped', () => {
		const said: string[] = [];
		const announcer = createAnnouncer((text) => said.push(text));
		announcer.update('12 cents flat');
		announcer.update('In tune');
		announcer.stop();
		vi.advanceTimersByTime(5000);
		expect(said).toEqual(['12 cents flat']);
	});
});
