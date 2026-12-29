import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Postponed } from './postponed';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Postponed', () => {
	it('does the work once, when nothing has asked for it for a while', () => {
		const work = vi.fn();
		const postponed = new Postponed(work, 300);
		for (let key = 0; key < 10; key++) {
			postponed.ask();
			vi.advanceTimersByTime(200);
		}
		expect(work).not.toHaveBeenCalled();
		vi.advanceTimersByTime(100);
		expect(work).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(10_000);
		expect(work).toHaveBeenCalledOnce();
	});

	it('does waiting work at once when it is needed, and not again', () => {
		const work = vi.fn();
		const postponed = new Postponed(work, 300);
		expect(postponed.now()).toBe(false);
		postponed.ask();
		expect(postponed.now()).toBe(true);
		expect(work).toHaveBeenCalledOnce();
		expect(postponed.now()).toBe(false);
		vi.advanceTimersByTime(10_000);
		expect(work).toHaveBeenCalledOnce();
	});

	it('waits longer when asked to', () => {
		const work = vi.fn();
		const postponed = new Postponed(work, 300);
		postponed.ask(1000);
		vi.advanceTimersByTime(999);
		expect(work).not.toHaveBeenCalled();
		vi.advanceTimersByTime(1);
		expect(work).toHaveBeenCalledOnce();
		postponed.ask(100);
		vi.advanceTimersByTime(299);
		expect(work).toHaveBeenCalledOnce();
		vi.advanceTimersByTime(1);
		expect(work).toHaveBeenCalledTimes(2);
	});

	it('waits no more while the work runs', () => {
		const postponed: Postponed = new Postponed(() => expect(postponed.now()).toBe(false), 300);
		postponed.ask();
		expect(postponed.now()).toBe(true);
	});

	it('drops the work', () => {
		const work = vi.fn();
		const postponed = new Postponed(work, 300);
		postponed.ask();
		expect(postponed.cancel()).toBe(true);
		expect(postponed.cancel()).toBe(false);
		vi.advanceTimersByTime(10_000);
		expect(work).not.toHaveBeenCalled();
	});
});
