import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDraftSaver, type DraftState } from './draft';

function fakeServer() {
	const bodies: number[] = [];
	let fail: 'network' | 'refuse' | null = null;
	let release: (() => void) | null = null;
	let hold = false;
	const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
		bodies.push((init?.body as Uint8Array)[0]);
		if (hold) await new Promise<void>((resolve) => (release = resolve));
		if (fail === 'network') throw new TypeError('Failed to fetch');
		if (fail === 'refuse')
			return Response.json({ message: 'The file is too large.' }, { status: 413 });
		return new Response(null, { status: 200 });
	});
	return {
		bodies,
		fetch: fetch as unknown as typeof globalThis.fetch,
		failing: (value: 'network' | 'refuse' | null) => (fail = value),
		holding: (value: boolean) => (hold = value),
		release: () => release?.()
	};
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function saver(
	server: ReturnType<typeof fakeServer>,
	initial: 'none' | 'saved' = 'none',
	broken: { message: string | null } = { message: null }
) {
	let version = 0;
	const states: DraftState[] = [];
	const instance = createDraftSaver({
		url: '/api/tabs/1/draft',
		build: () => {
			if (broken.message) return Promise.reject(new Error(broken.message));
			return Promise.resolve(new Uint8Array([version]));
		},
		delay: 500,
		retry: 2000,
		initial,
		fetch: server.fetch,
		onstate: (state) => states.push(state)
	});
	return { instance, states, edit: () => (version++, instance.changed()) };
}

describe('createDraftSaver', () => {
	it('saves the latest score once the changes stop', async () => {
		const server = fakeServer();
		const { instance, states, edit } = saver(server);
		edit();
		await vi.advanceTimersByTimeAsync(300);
		edit();
		edit();
		expect(instance.unsaved).toBe(true);
		await vi.advanceTimersByTimeAsync(500);
		expect(server.bodies).toEqual([3]);
		expect(instance.state).toBe('saved');
		expect(instance.unsaved).toBe(false);
		expect(states.at(-1)).toBe('saved');
	});

	it('sends a change made during a save after it', async () => {
		const server = fakeServer();
		const { instance, edit } = saver(server);
		server.holding(true);
		edit();
		await vi.advanceTimersByTimeAsync(500);
		edit();
		server.holding(false);
		server.release();
		await vi.advanceTimersByTimeAsync(0);
		expect(instance.state).toBe('pending');
		await vi.advanceTimersByTimeAsync(500);
		expect(server.bodies).toEqual([1, 2]);
		expect(instance.state).toBe('saved');
	});

	it('flushes at once and reports whether the server has everything', async () => {
		const server = fakeServer();
		const { instance, edit } = saver(server);
		edit();
		expect(await instance.flush()).toBe(true);
		expect(server.bodies).toEqual([1]);
		expect(await instance.flush()).toBe(true);
		expect(server.bodies).toEqual([1]);
	});

	it('retries a save the network lost', async () => {
		const server = fakeServer();
		const { instance, edit } = saver(server);
		server.failing('network');
		edit();
		await vi.advanceTimersByTimeAsync(500);
		expect(instance.state).toBe('error');
		expect(instance.problem).toBeNull();
		expect(instance.unsaved).toBe(true);
		server.failing(null);
		await vi.advanceTimersByTimeAsync(2000);
		expect(server.bodies).toEqual([1, 1]);
		expect(instance.state).toBe('saved');
	});

	it('says why when the score cannot be written, and tries again on the next change', async () => {
		const server = fakeServer();
		const broken = {
			message: "Cannot read properties of undefined (reading 'syncBpm')" as string | null
		};
		const { instance, edit } = saver(server, 'none', broken);
		edit();
		await vi.advanceTimersByTimeAsync(500);
		expect(instance.state).toBe('error');
		expect(instance.problem).toMatch(/could not be written: Cannot read .*syncBpm.*Undo/);
		// No silent retrying of a score that cannot be written.
		await vi.advanceTimersByTimeAsync(20_000);
		expect(server.bodies).toEqual([]);
		expect(await instance.flush()).toBe(false);
		broken.message = null;
		edit();
		await vi.advanceTimersByTimeAsync(500);
		expect(server.bodies).toEqual([2]);
		expect(instance.state).toBe('saved');
		expect(instance.problem).toBeNull();
	});

	it("says why when the server refuses the draft, and doesn't retry it on its own", async () => {
		const server = fakeServer();
		const { instance, states, edit } = saver(server);
		server.failing('refuse');
		edit();
		await vi.advanceTimersByTimeAsync(500);
		expect(instance.state).toBe('error');
		expect(instance.problem).toBe('The server refused the draft: The file is too large.');
		expect(states.at(-1)).toBe('error');
		await vi.advanceTimersByTimeAsync(20_000);
		expect(server.bodies).toEqual([1]);
		server.failing(null);
		expect(await instance.flush()).toBe(true);
		expect(server.bodies).toEqual([1, 1]);
		expect(instance.problem).toBeNull();
	});

	it('settles: drops a waiting change and reports the new state', async () => {
		const server = fakeServer();
		const { instance, edit } = saver(server, 'saved');
		expect(instance.state).toBe('saved');
		edit();
		await instance.settle('none');
		await vi.advanceTimersByTimeAsync(5000);
		expect(server.bodies).toEqual([]);
		expect(instance.state).toBe('none');
		expect(instance.unsaved).toBe(false);
	});

	it('sends the score as it was when the save began, with what was known then', async () => {
		const server = fakeServer();
		let release = () => {};
		let writer = 'old';
		const sent: string[] = [];
		const instance = createDraftSaver({
			url: '/api/tabs/1/draft',
			headers: () => ({ 'x-writer': writer }),
			build: async () => {
				await new Promise<void>((resolve) => (release = resolve));
				return new Uint8Array([1]);
			},
			delay: 500,
			fetch: (url, init) => {
				sent.push(new Headers(init?.headers).get('x-writer')!);
				return server.fetch(url, init);
			}
		});
		instance.changed();
		await vi.advanceTimersByTimeAsync(500);
		expect(instance.unsaved).toBe(true);
		writer = 'new';
		// A change while the file is written goes out after it; a flush waits for both.
		instance.changed();
		const flushed = instance.flush();
		release();
		await vi.advanceTimersByTimeAsync(0);
		expect(sent).toEqual(['old']);
		expect(instance.unsaved).toBe(true);
		release();
		expect(await flushed).toBe(true);
		expect(sent).toEqual(['old', 'new']);
		expect(instance.unsaved).toBe(false);
	});

	describe('leaving while a save waits for its answer', () => {
		/** A saver whose requests are answered by hand; `sent` has the version each one holds. */
		function byHand() {
			const sent: number[] = [];
			const answers: { resolve: (response: Response) => void; reject: (why: Error) => void }[] = [];
			let version = 0;
			const instance = createDraftSaver({
				url: '/api/tabs/1/draft',
				build: () => Promise.resolve(new Uint8Array([version])),
				delay: 500,
				fetch: (_url, init) => {
					sent.push((init?.body as Uint8Array)[0]);
					return new Promise((resolve, reject) => answers.push({ resolve, reject }));
				}
			});
			const answer = async (index: number) => {
				answers[index].resolve(new Response());
				await vi.advanceTimersByTimeAsync(0);
			};
			return { instance, sent, answers, answer, edit: () => (version++, instance.changed()) };
		}

		it('sends the last change at once, and has it saved only with its own answer', async () => {
			const { instance, sent, answer, edit } = byHand();
			edit();
			await vi.advanceTimersByTimeAsync(500);
			edit();
			const flushed = instance.flush(true);
			await vi.advanceTimersByTimeAsync(0);
			expect(sent).toEqual([1, 2]);
			await answer(0);
			expect(instance).toMatchObject({ state: 'pending', unsaved: true });
			await answer(1);
			expect(await flushed).toBe(true);
			expect(instance).toMatchObject({ state: 'saved', unsaved: false });
			await vi.advanceTimersByTimeAsync(5000);
			expect(sent).toEqual([1, 2]);
		});

		it('does not mind the first save failing, and settles once both are done', async () => {
			const { instance, sent, answers, answer, edit } = byHand();
			edit();
			await vi.advanceTimersByTimeAsync(500);
			edit();
			void instance.flush(true);
			await vi.advanceTimersByTimeAsync(0);
			await answer(1);
			expect(instance.state).toBe('saved');
			const settled = vi.fn();
			void instance.settle('none').then(settled);
			await vi.advanceTimersByTimeAsync(0);
			expect(settled).not.toHaveBeenCalled();
			answers[0].reject(new TypeError('Failed to fetch'));
			await vi.advanceTimersByTimeAsync(5000);
			expect(settled).toHaveBeenCalled();
			expect(instance).toMatchObject({ state: 'none', unsaved: false });
			expect(sent).toEqual([1, 2]);
		});
	});

	it('hands a conflict on, and sends again at once only when told to', async () => {
		const answers = [409, 409, 200];
		const known: string[] = [];
		let writer = 'old';
		const ask = vi.fn(() => {
			writer = 'new';
			return ask.mock.calls.length === 2;
		});
		const instance = createDraftSaver({
			url: '/api/tabs/1/draft',
			headers: () => ({ 'x-writer': writer }),
			build: () => Promise.resolve(new Uint8Array(1)),
			delay: 500,
			fetch: (_url, init) => {
				known.push(new Headers(init?.headers).get('x-writer')!);
				const conflict = { message: 'Changed elsewhere.' };
				return Promise.resolve(Response.json(conflict, { status: answers.shift() }));
			},
			onconflict: ask
		});
		instance.changed();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(known).toEqual(['old']);
		expect(instance).toMatchObject({
			state: 'error',
			problem: 'Changed elsewhere.',
			unsaved: true
		});
		expect(await instance.flush()).toBe(true);
		expect(known).toEqual(['old', 'new', 'new']);
	});
});
