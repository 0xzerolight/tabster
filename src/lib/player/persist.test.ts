import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaver, type SaveState } from './persist';

interface Sent {
	url: string;
	body: unknown;
	keepalive: boolean | undefined;
}

function fakeFetch(ok = true) {
	const sent: Sent[] = [];
	const server = { status: ok ? 200 : 500, down: false };
	const fetch = vi.fn((url: string, init?: RequestInit) => {
		sent.push({
			url,
			body: JSON.parse(init?.body as string),
			keepalive: init?.keepalive
		});
		if (server.down) return Promise.reject(new TypeError('Failed to fetch'));
		return Promise.resolve(new Response(null, { status: server.status }));
	});
	return { sent, server, fetch: fetch as unknown as typeof globalThis.fetch };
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

	it('sends a change the server did not take again, on a flush', async () => {
		const states: SaveState[] = [];
		const { sent, server, fetch } = fakeFetch(false);
		const saver = createSaver<{ speed: number; track: number }>('/api/x', {
			fetch,
			onstate: (state) => states.push(state)
		});
		saver.save({ speed: 50 });
		await saver.flush();
		expect(states.at(-1)).toBe('error');
		// What Tabster refused is not sent again by itself.
		await vi.advanceTimersByTimeAsync(5000);
		expect(sent).toHaveLength(1);

		server.status = 200;
		await saver.flush();
		expect(sent.map((request) => request.body)).toEqual([{ speed: 50 }, { speed: 50 }]);
		expect(states.at(-1)).toBe('idle');
		await saver.flush();
		expect(sent).toHaveLength(2);
	});

	describe('while nothing answers for the server', () => {
		function failing(status?: number) {
			const states: SaveState[] = [];
			const { sent, server, fetch } = fakeFetch();
			const saver = createSaver<{ speed: number; track: number }>('/api/x', {
				delay: 400,
				retry: 3000,
				fetch,
				onstate: (state) => {
					if (state !== states.at(-1)) states.push(state);
				}
			});
			if (status) server.status = status;
			else server.down = true;
			const back = () => Object.assign(server, { status: 200, down: false });
			return { states, sent, saver, back, bodies: () => sent.map((request) => request.body) };
		}

		it.each([undefined, 502, 503, 504])(
			'sends the change again until the server is back (%s)',
			async (status) => {
				const { states, saver, back, bodies } = failing(status);
				saver.save({ speed: 50 });
				await vi.advanceTimersByTimeAsync(400);
				expect(bodies()).toHaveLength(1);
				await vi.advanceTimersByTimeAsync(6000);
				expect(bodies()).toHaveLength(3);
				back();
				await vi.advanceTimersByTimeAsync(3000);
				expect(bodies()).toEqual(Array(4).fill({ speed: 50 }));
				// Failed all along: the page's message must not come and go with each try.
				expect(states).toEqual(['pending', 'error', 'idle']);
				await vi.advanceTimersByTimeAsync(10_000);
				expect(bodies()).toHaveLength(4);
			}
		);

		it('a later change takes the failed one along, and still reads as failed', async () => {
			const { states, saver, back, bodies } = failing();
			saver.save({ speed: 50, track: 1 });
			await vi.advanceTimersByTimeAsync(2000);
			saver.save({ speed: 75 });
			back();
			await vi.advanceTimersByTimeAsync(10_000);
			expect(bodies()).toEqual([
				{ speed: 50, track: 1 },
				{ speed: 75, track: 1 }
			]);
			expect(states).toEqual(['pending', 'error', 'idle']);
		});

		it('does not go on once the page is left: a later visit may have changed the same', async () => {
			const { saver, back, bodies } = failing();
			saver.save({ speed: 50 });
			await vi.advanceTimersByTimeAsync(400);
			await saver.flush(true);
			expect(bodies()).toHaveLength(2);
			back();
			await vi.advanceTimersByTimeAsync(10_000);
			expect(bodies()).toHaveLength(2);
		});

		it('does not go on when the page is left with the last try on its way', async () => {
			const answers: (() => void)[] = [];
			const fetch = vi.fn(
				() => new Promise<Response>((_, reject) => answers.push(() => reject(new TypeError())))
			);
			const saver = createSaver<{ speed: number }>('/api/x', { retry: 3000, fetch });
			saver.save({ speed: 50 });
			void saver.flush();
			await vi.advanceTimersByTimeAsync(0);
			const left = saver.flush(true);
			answers[0]();
			await left;
			await vi.advanceTimersByTimeAsync(10_000);
			expect(fetch).toHaveBeenCalledTimes(1);
		});
	});

	it('hands over what the server has instead when it refuses a change as out of date', async () => {
		const states: SaveState[] = [];
		const answers: ((response: Response) => void)[] = [];
		const fetch = vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve)));
		const onconflict = vi.fn();
		const saver = createSaver<{ speed: number }>('/api/x', {
			delay: 400,
			fetch,
			onconflict,
			onstate: (state) => states.push(state)
		});
		saver.save({ speed: 50 });
		await vi.advanceTimersByTimeAsync(400);
		// Changed while the refused one is on its way: from what was here, so it goes too.
		saver.save({ speed: 60 });
		answers[0](Response.json({ speed: 90 }, { status: 409 }));
		await vi.advanceTimersByTimeAsync(10_000);
		expect(onconflict).toHaveBeenCalledExactlyOnceWith({ speed: 90 });
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(states.at(-1)).toBe('conflict');

		saver.save({ speed: 95 });
		await vi.advanceTimersByTimeAsync(400);
		answers[1](new Response(null, { status: 200 }));
		await vi.advanceTimersByTimeAsync(0);
		expect(states.at(-1)).toBe('idle');
	});

	it('sends it with the next change, which wins where both set a field', async () => {
		const { sent, server, fetch } = fakeFetch(false);
		const saver = createSaver<{ speed: number; track: number }>('/api/x', { delay: 400, fetch });
		saver.save({ speed: 50, track: 1 });
		await saver.flush();
		server.status = 200;
		saver.save({ speed: 75 });
		await vi.advanceTimersByTimeAsync(400);
		expect(sent.map((request) => request.body)).toEqual([
			{ speed: 50, track: 1 },
			{ speed: 75, track: 1 }
		]);
	});

	it('keeps what changed while a failing PATCH was on its way', async () => {
		const bodies: unknown[] = [];
		const answers: ((response: Response) => void)[] = [];
		const fetch = ((_url: string, init?: RequestInit) => {
			bodies.push(JSON.parse(init?.body as string));
			return new Promise<Response>((resolve) => answers.push(resolve));
		}) as unknown as typeof globalThis.fetch;
		const saver = createSaver<{ speed: number; track: number }>('/api/x', { fetch });
		saver.save({ speed: 50, track: 1 });
		const first = saver.flush();
		await vi.advanceTimersByTimeAsync(0);
		expect(bodies).toEqual([{ speed: 50, track: 1 }]);
		saver.save({ speed: 60 });
		answers[0](new Response(null, { status: 500 }));
		await first;
		const second = saver.flush();
		await vi.advanceTimersByTimeAsync(0);
		answers[1](new Response(null, { status: 200 }));
		await second;
		expect(bodies.at(-1)).toEqual({ speed: 60, track: 1 });
	});
});
