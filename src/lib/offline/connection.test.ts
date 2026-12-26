import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connection } from './connection.svelte';

/** A page's data, as far as it matters here. */
interface Data {
	tab: { revision: { id: number } };
}
/** The app around it: the page's data, what it is once loaded again, and what does that. */
const app = vi.hoisted(() => {
	const data: Data = { tab: { revision: { id: 1 } } };
	return { data, fresh: data, invalidateAll: vi.fn(), reload: vi.fn() };
});
vi.mock('$app/navigation', () => ({ invalidateAll: app.invalidateAll }));
vi.mock('$app/state', () => ({
	page: {
		get data() {
			return app.data;
		}
	}
}));

// The connection as an open page follows it, with stand-ins for the window,
// the service worker and the network, which the tests switch.

const ORIGIN = 'https://tabs.example';

/** What the server answers the page's own requests. */
let network: () => Promise<Response>;
const away = () => Promise.reject(new TypeError('Failed to fetch'));

let page: EventTarget & { isSecureContext: boolean };
let workers: EventTarget & { controller: { postMessage(): void } };
let stop: () => void;

/** The worker says something to the page. */
function hear(notice: unknown): void {
	workers.dispatchEvent(Object.assign(new Event('message'), { data: notice }));
}

/** Lets what was asked be answered. */
const answered = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	network = away;
	app.data = app.fresh = { tab: { revision: { id: 1 } } };
	app.invalidateAll.mockReset().mockImplementation(async () => {
		await Promise.resolve();
		app.data = app.fresh;
	});
	app.reload.mockReset();
	page = Object.assign(new EventTarget(), { isSecureContext: true });
	workers = Object.assign(new EventTarget(), {
		controller: { postMessage: () => {} }
	});
	vi.stubGlobal('window', page);
	vi.stubGlobal('navigator', { onLine: true, serviceWorker: workers });
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	vi.stubGlobal('location', { href: `${ORIGIN}/tab/1`, origin: ORIGIN, reload: app.reload });
	vi.stubGlobal('fetch', () => network());
	connection.server = true;
	connection.editing = false;
	stop = connection.start();
});
afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('the offline notice', () => {
	it('stays when a network is back but Tabster is still away, and goes once it answers', async () => {
		hear({ type: 'reachable', value: false });
		expect(connection.online).toBe(false);
		page.dispatchEvent(new Event('offline'));
		page.dispatchEvent(new Event('online'));
		await answered();
		expect(connection.online).toBe(false);

		// A proxy's answer is not Tabster's.
		network = () => Promise.resolve(new Response('', { status: 502 }));
		await vi.advanceTimersByTimeAsync(15_000);
		expect(connection.online).toBe(false);
		network = () => Promise.resolve(new Response(''));
		await vi.advanceTimersByTimeAsync(15_000);
		expect(connection.online).toBe(true);
	});

	it('goes as soon as the network is back where Tabster answers', async () => {
		hear({ type: 'reachable', value: false });
		page.dispatchEvent(new Event('offline'));
		network = () => Promise.resolve(new Response(''));
		page.dispatchEvent(new Event('online'));
		await answered();
		expect(connection.online).toBe(true);
	});
});

describe('a page opened from its stored copy', () => {
	const copy = { type: 'copy', page: `${ORIGIN}/tab/1` };
	const back = async () => {
		network = () => Promise.resolve(new Response(''));
		await vi.advanceTimersByTimeAsync(15_000);
	};
	beforeEach(() => hear({ type: 'reachable', value: false }));

	it('loads its data again once Tabster is back, without a new page under the player', async () => {
		hear(copy);
		await vi.advanceTimersByTimeAsync(15_000);
		expect(app.invalidateAll).not.toHaveBeenCalled();
		await back();
		expect(app.invalidateAll).toHaveBeenCalledOnce();
		expect(app.reload).not.toHaveBeenCalled();
		// Once is enough: it is no copy any more.
		page.dispatchEvent(new Event('offline'));
		hear({ type: 'reachable', value: false });
		page.dispatchEvent(new Event('online'));
		await answered();
		expect(connection.online).toBe(true);
		expect(app.invalidateAll).toHaveBeenCalledOnce();
	});

	it('loads its data again when another window hears that Tabster is back', async () => {
		hear(copy);
		network = () => Promise.resolve(new Response(''));
		hear({ type: 'reachable', value: true });
		await answered();
		expect(app.invalidateAll).toHaveBeenCalledOnce();
	});

	it('is no copy any more once the answer to it has come, however late', async () => {
		hear(copy);
		network = () => Promise.resolve(new Response(''));
		hear({ type: 'answered', page: copy.page });
		hear({ type: 'reachable', value: true });
		await answered();
		expect(app.invalidateAll).not.toHaveBeenCalled();
	});

	it('is loaded whole where the tab has another revision by now', async () => {
		hear(copy);
		app.fresh = { tab: { revision: { id: 2 } } };
		await back();
		expect(app.reload).toHaveBeenCalledOnce();
	});

	it('waits for the editor to close', async () => {
		hear(copy);
		connection.editing = true;
		await back();
		expect(app.invalidateAll).not.toHaveBeenCalled();
		connection.editing = false;
		connection.renew();
		expect(app.invalidateAll).toHaveBeenCalledOnce();
	});

	it('is left alone when it came from the server, or another page did not', async () => {
		hear({ type: 'copy', page: `${ORIGIN}/tab/2` });
		await back();
		expect(connection.online).toBe(true);
		expect(app.invalidateAll).not.toHaveBeenCalled();
	});
});
