import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaver, type SaveState } from './persist';

interface Sent {
	url: string;
	body: unknown;
	keepalive: boolean | undefined;
}

function fakeFetch(ok = true) {
	const sent: Sent[] = [];
	const fetch = vi.fn((url: string, init?: RequestInit) => {
		sent.push({
			url,
			body: JSON.parse(init?.body as string),
			keepalive: init?.keepalive
		});
		return Promise.resolve(new Response(null, { status: ok ? 200 : 500 }));
	});
	return { sent, fetch: fetch as unknown as typeof globalThis.fetch };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('createSaver', () => {
	it('merges changes within the delay into one PATCH', async () => {
		const { sent, fetch } = fakeFetch();
		const saver = createSaver<{ speed: number; track: number }>('/api/x', { delay: 400, fetch });
		saver.save({ speed: 50 });
		saver.save({ track: 2 });
		saver.save({ speed: 75 });
		expect(sent).toEqual([]);
		await vi.advanceTimersByTimeAsync(400);
		expect(sent).toEqual([{ url: '/api/x', body: { speed: 75, track: 2 }, keepalive: false }]);
	});

	it('waits for the last change before sending', async () => {
		const { sent, fetch } = fakeFetch();
		const saver = createSaver<{ speed: number }>('/api/x', { delay: 400, fetch });
		saver.save({ speed: 50 });
		await vi.advanceTimersByTimeAsync(300);
		saver.save({ speed: 60 });
		await vi.advanceTimersByTimeAsync(300);
		expect(sent).toEqual([]);
		await vi.advanceTimersByTimeAsync(100);
		expect(sent.map((request) => request.body)).toEqual([{ speed: 60 }]);
	});

	it('sends at once on flush, with keepalive when the page is leaving', async () => {
		const { sent, fetch } = fakeFetch();
		const saver = createSaver<{ speed: number }>('/api/x', { fetch });
		saver.save({ speed: 50 });
		await saver.flush(true);
		expect(sent).toEqual([{ url: '/api/x', body: { speed: 50 }, keepalive: true }]);
		await saver.flush(true);
		await vi.advanceTimersByTimeAsync(1000);
		expect(sent).toHaveLength(1);
	});

	it('reports pending until the server has answered, and failures', async () => {
		const states: SaveState[] = [];
		const { fetch } = fakeFetch(false);
		const saver = createSaver<{ speed: number }>('/api/x', {
			fetch,
			onstate: (state) => states.push(state)
		});
		saver.save({ speed: 50 });
		expect(states.at(-1)).toBe('pending');
		await saver.flush();
		expect(states.at(-1)).toBe('error');

		const ok = fakeFetch();
		const states2: SaveState[] = [];
		const saver2 = createSaver<{ speed: number }>('/api/x', {
			fetch: ok.fetch,
			onstate: (state) => states2.push(state)
		});
		saver2.save({ speed: 50 });
		await saver2.flush();
		expect(states2.at(-1)).toBe('idle');
	});
});
