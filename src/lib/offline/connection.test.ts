import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connection } from './connection.svelte';

// The connection as an open page follows it, with stand-ins for the window,
// the service worker and the network, which the tests switch.

const ORIGIN = 'https://tabs.example';

/** What the server answers the page's own requests. */
let network: () => Promise<Response>;
const away = () => Promise.reject(new TypeError('Failed to fetch'));

let page: EventTarget & { isSecureContext: boolean };
let workers: EventTarget & { controller: { postMessage(message: unknown): void } };
/** What the page told the worker. */
let told: unknown[];
let stop: () => void;

/** The worker says something to the page. */
function hear(notice: unknown): void {
	workers.dispatchEvent(Object.assign(new Event('message'), { data: notice }));
}

/** Lets what was asked be answered. */
const answered = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
	vi.useFakeTimers();
	told = [];
	network = away;
	page = Object.assign(new EventTarget(), { isSecureContext: true });
	workers = Object.assign(new EventTarget(), {
		controller: { postMessage: (message: unknown) => void told.push(message) }
	});
	vi.stubGlobal('window', page);
	vi.stubGlobal('navigator', { onLine: true, serviceWorker: workers });
	vi.stubGlobal('matchMedia', () => ({ matches: false }));
	vi.stubGlobal('location', { href: `${ORIGIN}/tab/1`, origin: ORIGIN, reload: vi.fn() });
	vi.stubGlobal('fetch', () => network());
	connection.server = true;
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
