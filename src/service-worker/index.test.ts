import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLICKS, PACKS, SOUNDFONT } from '#lib/player/sound-set.js';

// The worker itself, run in Node against a stand-in for the browser's Cache
// API and a network the tests switch. Its rules have their own tests in
// src/lib/offline/strategy.test.ts.

const ORIGIN = 'https://tabs.example';

type Key = Request | URL | string;
const href = (key: Key) =>
	new URL(typeof key === 'string' || key instanceof URL ? key : key.url, ORIGIN).href;

/** Whether the browser's storage is full: every write is refused. */
let full = false;

class StandInCache {
	readonly #stored = new Map<string, Response>();

	#at(key: Key, { ignoreSearch = false }: CacheQueryOptions = {}): string[] {
		const address = (url: string) => (ignoreSearch ? url.split('?')[0] : url);
		return [...this.#stored.keys()].filter((url) => address(url) === address(href(key)));
	}
	match(key: Key) {
		return Promise.resolve(this.#stored.get(href(key))?.clone());
	}
	matchAll(key: Key, options?: CacheQueryOptions) {
		return Promise.resolve(this.#at(key, options).map((url) => this.#stored.get(url)!.clone()));
	}
	async put(key: Key, response: Response) {
		const body = await response.arrayBuffer();
		if (full) throw new DOMException('The storage is full', 'QuotaExceededError');
		// A copy written again is the newest, as in the browser.
		this.#stored.delete(href(key));
		this.#stored.set(
			href(key),
			new Response(body, { status: response.status, headers: response.headers })
		);
	}
	async add(key: Key) {
		await this.put(key, await fetch(key));
	}
	async addAll(keys: Key[]) {
		for (const key of keys) await this.add(key);
	}
	keys(key?: Key, options?: CacheQueryOptions) {
		const urls = key === undefined ? [...this.#stored.keys()] : this.#at(key, options);
		return Promise.resolve(urls.map((url) => ({ url })));
	}
	delete(key: Key) {
		return Promise.resolve(this.#stored.delete(href(key)));
	}
}

/** The caches in the order they were made, as the browser lists them. */
const stores = new Map<string, StandInCache>();
const caches = {
	open(name: string) {
		const store = stores.get(name) ?? new StandInCache();
		stores.set(name, store);
		return Promise.resolve(store);
	},
	keys: () => Promise.resolve([...stores.keys()]),
	delete: (name: string) => Promise.resolve(stores.delete(name)),
	async match(key: Key) {
		for (const store of stores.values()) {
			const found = await store.match(key);
			if (found) return found;
		}
		return undefined;
	}
};

/** What the network answers; a test sets it. */
let network: (url: URL) => Response | Promise<Response>;
const offline = () => Promise.reject(new TypeError('Failed to fetch'));

/** What the worker told the open pages. */
let notices: unknown[] = [];

/** What stands in for the app's modules: its version, its build files, the worker's handlers. */
interface App {
	version: string;
	immutable: { path: string }[];
	handlers: Record<string, (event: unknown) => void>;
}
const app = vi.hoisted((): App => ({ version: '', immutable: [], handlers: {} }));
vi.mock('$app/env', () => ({
	get version() {
		return app.version;
	}
}));
vi.mock('$app/manifest', () => ({
	get immutable() {
		return app.immutable;
	},
	assets: []
}));
vi.mock('$app/service-worker', () => ({
	self: {
		addEventListener: (name: string, handler: (event: unknown) => void) => {
			app.handlers[name] = handler;
		},
		location: { origin: 'https://tabs.example' },
		clients: {
			claim: () => Promise.resolve(),
			matchAll: () => Promise.resolve([PAGE]),
			get: (id: string) => Promise.resolve(id === PAGE.id ? PAGE : undefined)
		}
	}
}));

/** An open page, as the worker sees it. */
class Client {
	constructor(
		readonly id: string,
		readonly postMessage: (notice: unknown) => void
	) {}
}
vi.stubGlobal('Client', Client);

/** The page whose requests the tests send. */
const PAGE = new Client('page', (notice) => void notices.push(notice));

/** The worker of one version of the app, started. */
async function start(version: string) {
	app.version = version;
	app.immutable = [{ path: `_app/immutable/app-${version}.js` }];
	app.handlers = {};
	vi.resetModules();
	await import('./index');
	const handlers = app.handlers;

	/** Hands the worker an event; resolves once everything it waits for is done. */
	async function send(name: string, event: Record<string, unknown> = {}): Promise<void> {
		const work: Promise<unknown>[] = [];
		handlers[name]({ ...event, waitUntil: (promise: Promise<unknown>) => work.push(promise) });
		for (let index = 0; index < work.length; index++) await work[index];
	}

	return {
		install: () => send('install'),
		activate: () => send('activate'),
		keep: (urls: string[]) => send('message', { data: { type: 'keep', urls } }),
		imported: () => send('message', { data: { type: 'imported' } }),
		/** What a page hears that asks whether the server answers. */
		async reachable() {
			const heard: unknown[] = [];
			await send('message', {
				data: { type: 'reachable' },
				source: new Client(PAGE.id, (notice) => void heard.push(notice))
			});
			return heard;
		},
		/** A request of a page: the worker's answer, and what it goes on doing after it. */
		request(path: string, init: RequestInit = {}) {
			let answer: Promise<Response> | undefined;
			const work: Promise<unknown>[] = [];
			handlers.fetch({
				request: new Request(ORIGIN + path, init),
				clientId: PAGE.id,
				resultingClientId: '',
				respondWith: (promise: Promise<Response>) => (answer = promise),
				waitUntil: (promise: Promise<unknown>) => work.push(promise)
			});
			const done = async () => {
				await answer;
				for (let index = 0; index < work.length; index++) await work[index];
			};
			return { answer: answer!, done };
		},
		/** The text a page gets for a request, once the worker is done with it. */
		async text(path: string, init: RequestInit = {}) {
			const { answer, done } = this.request(path, init);
			const text = await (await answer).text();
			await done();
			return text;
		}
	};
}

/** A worker of `version` that serves the pages. */
async function running(version: string) {
	const worker = await start(version);
	await worker.install();
	await worker.activate();
	return worker;
}

beforeEach(() => {
	stores.clear();
	full = false;
	notices = [];
	network = (url) => new Response(`server: ${url.pathname}`);
	vi.stubGlobal('caches', caches);
	vi.stubGlobal('fetch', async (key: Key) => network(new URL(href(key))));
});

describe('sounds and build files', () => {
	const pack = PACKS[0].file;

	it('reach the page although the storage is full', async () => {
		const worker = await running('1');
		full = true;
		expect(await worker.text(pack)).toBe(`server: ${pack}`);
	});

	it('reach the page while they download, and are stored after that', async () => {
		const worker = await running('1');
		let finish = () => {};
		network = () =>
			new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new TextEncoder().encode('first half, '));
						finish = () => {
							controller.enqueue(new TextEncoder().encode('second half'));
							controller.close();
						};
					}
				})
			);
		const { answer, done } = worker.request(pack);
		// Answered before the rest of the file is there.
		const response = await answer;
		finish();
		expect(await response.text()).toBe('first half, second half');
		await done();
		network = offline;
		expect(await worker.text(pack)).toBe('first half, second half');
	});

	it('set up offline use without waiting for the SoundFont, stored when a tab needs it', async () => {
		network = (url) =>
			url.pathname === SOUNDFONT ? offline() : new Response(`server: ${url.pathname}`);
		const worker = await running('1');
		network = (url) => new Response(`server: ${url.pathname}`);
		await worker.keep([ORIGIN + '/tab/1', ORIGIN + SOUNDFONT]);
		network = offline;
		expect(await worker.text('/tab/1')).toBe('server: /tab/1');
		expect(await worker.text(SOUNDFONT)).toBe(`server: ${SOUNDFONT}`);
	});

	it('are stored by the time a hand-over from a page is done', async () => {
		const worker = await running('1');
		await worker.keep([ORIGIN + pack]);
		network = offline;
		expect(await worker.text(pack)).toBe(`server: ${pack}`);
	});
});

describe('a page handed over by the app', () => {
	it('is asked for alone where moving to it fetched its data through the worker', async () => {
		const worker = await running('1');
		const asked: string[] = [];
		network = (url) => {
			asked.push(url.pathname + url.search);
			return new Response(`server: ${url.pathname}`);
		};
		await worker.text('/tab/1/__data.json?playlist=3&x-sveltekit-invalidated=01');
		await worker.keep([ORIGIN + '/tab/1?playlist=3']);
		await worker.keep([ORIGIN + '/tab/2']);
		expect(asked.slice(1)).toEqual(['/tab/1?playlist=3', '/tab/2', '/tab/2/__data.json']);
		network = offline;
		expect(await worker.text('/tab/1/__data.json?playlist=3')).toBe('server: /tab/1/__data.json');
	});
});

describe('a page whose data the server sends anew', () => {
	/** A server whose every answer says how often the tab was changed by then. */
	let changes = 0;
	const asked: string[] = [];
	beforeEach(() => {
		changes = 0;
		asked.length = 0;
		network = (url) => {
			asked.push(url.pathname + url.search);
			return new Response(`${url.pathname}${url.search} ${changes}`);
		};
	});

	it('is stored again as it is now, from each place it was opened from', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		await worker.text('/tab/1?playlist=3');
		await worker.text('/tab/2');
		changes++;
		await worker.text('/tab/1/__data.json?x-sveltekit-invalidated=01');
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 1');
		expect(await worker.text('/tab/1?playlist=3')).toBe('/tab/1?playlist=3 1');
		expect(await worker.text('/tab/2')).toBe('/tab/2 0');
	});

	it('is not stored where only its data was: a search of the library', async () => {
		const worker = await running('1');
		await worker.text('/');
		asked.length = 0;
		await worker.text('/__data.json?q=ode&x-sveltekit-invalidated=01');
		expect(asked).toEqual(['/__data.json?q=ode&x-sveltekit-invalidated=01']);
	});

	it('is stored again when the page hands over its data', async () => {
		const worker = await running('1');
		await worker.text('/tab/1?playlist=3');
		changes++;
		await worker.keep([ORIGIN + '/tab/1/__data.json?playlist=3']);
		network = offline;
		expect(await worker.text('/tab/1?playlist=3')).toBe('/tab/1?playlist=3 1');
		expect(await worker.text('/tab/1/__data.json?playlist=3')).toBe(
			'/tab/1/__data.json?playlist=3 1'
		);
	});
});

describe('a setting for every tab', () => {
	const change = { method: 'PATCH', body: '{"metronome":true}' };
	/** How many changes the server has taken, which its pages say. */
	let version = 0;
	/** What the worker asked the server for. */
	let asked: string[] = [];
	beforeEach(() => {
		version = 0;
		asked = [];
		network = (url) => {
			asked.push(url.pathname + url.search);
			if (url.pathname === '/api/preferences/player') version++;
			return new Response(`${url.pathname}${url.search} ${version}`);
		};
	});

	it('is in the stored copies of all of them once it is saved, and of nothing else', async () => {
		const worker = await running('1');
		for (const path of ['/', '/tab/1', '/tab/2/__data.json?playlist=3', '/tab/2/revisions']) {
			await worker.text(path);
		}
		expect(await worker.text('/api/preferences/player', change)).toBe('/api/preferences/player 1');
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 1');
		expect(await worker.text('/tab/2/__data.json?playlist=3')).toBe(
			'/tab/2/__data.json?playlist=3 1'
		);
		expect(await worker.text('/')).toBe('/ 0');
		expect(await worker.text('/tab/2/revisions')).toBe('/tab/2/revisions 0');
	});

	it('changed again while the copies are asked for, has them asked for once more', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		asked = [];
		const server = network;
		const held: (() => void)[] = [];
		network = (url) =>
			url.pathname === '/tab/1'
				? new Promise((resolve) => {
						const answer = server(url);
						held.push(() => resolve(answer));
					})
				: server(url);
		const first = worker.request('/api/preferences/player', change);
		const done = first.done();
		await vi.waitUntil(() => held.length === 1);
		const others = [1, 2].map(() => worker.request('/api/preferences/player', change));
		await Promise.all(others.map(({ answer }) => answer));
		network = server;
		held[0]();
		await Promise.all([done, ...others.map((other) => other.done())]);
		expect(asked.filter((path) => path === '/tab/1')).toHaveLength(2);
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 3');
	});

	it('refused by the server or never sent leaves them as they are', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		network = () => new Response('', { status: 400 });
		await worker.text('/api/preferences/player', change);
		network = offline;
		await expect(worker.request('/api/preferences/player', change).answer).rejects.toThrow();
		expect(await worker.text('/tab/1')).toBe('/tab/1 0');
	});
});

describe('a change of the library', () => {
	/** How many changes the server has taken, which its pages and files say. */
	let version = 0;
	/** What the worker asked the server for. */
	let asked: string[] = [];
	beforeEach(() => {
		version = 0;
		asked = [];
		vi.stubGlobal('fetch', async (key: Key, init?: RequestInit) => {
			const { pathname, search } = new URL(href(key));
			const method = key instanceof Request ? key.method : (init?.method ?? 'GET');
			if (method !== 'GET') version++;
			asked.push(pathname + search);
			return network(new URL(href(key)));
		});
		network = (url) => new Response(`${url.pathname}${url.search} ${version}`);
	});

	it('is in the stored lists once a tab is deleted, and in the places in its playlists', async () => {
		const worker = await running('1');
		for (const path of ['/?q=ode', '/my', '/tab/2?playlist=3', '/tab/2', '/tab/1']) {
			await worker.text(path);
		}
		await worker.text('/api/tabs/1', { method: 'DELETE' });
		network = offline;
		for (const path of ['/?q=ode', '/my', '/tab/2?playlist=3']) {
			expect(await worker.text(path)).toBe(`${path} 1`);
		}
		expect(await worker.text('/tab/2')).toBe('/tab/2 0');
		expect((await worker.request('/tab/1').answer).type).toBe('error');
	});

	it('brings a new revision’s file with the page that plays it', async () => {
		const worker = await running('1');
		const paths = ['/tab/1', '/api/tabs/1/file', '/'];
		for (const path of paths) await worker.text(path);
		await worker.text('/api/tabs/1/revisions', { method: 'POST', body: '{}' });
		network = offline;
		for (const path of paths) expect(await worker.text(path)).toBe(`${path} 1`);
	});

	it('is in the stored lists once a folder import is done', async () => {
		const worker = await running('1');
		for (const path of ['/', '/?q=ode', '/tab/1']) await worker.text(path);
		version++;
		await worker.imported();
		network = offline;
		expect(await worker.text('/')).toBe('/ 1');
		expect(await worker.text('/?q=ode')).toBe('/?q=ode 1');
		expect(await worker.text('/tab/1')).toBe('/tab/1 0');
	});

	it('many times at once asks for a stored list twice, and brings no deleted tab back', async () => {
		const worker = await running('1');
		for (const path of ['/', '/tab/1?playlist=3', '/tab/2?playlist=3']) await worker.text(path);
		const server = network;
		const held: (() => void)[] = [];
		network = (url) =>
			url.pathname === '/tab/2'
				? new Promise((resolve) => {
						const answer = server(url);
						held.push(() => resolve(answer));
					})
				: server(url);
		asked = [];
		const remove = (id: number) => worker.request(`/api/tabs/${id}`, { method: 'DELETE' });
		const first = remove(1);
		const done = first.done();
		await vi.waitUntil(() => held.length === 1);
		// The second is deleted while its page is asked for.
		const others = [2, 3, 4, 5].map(remove);
		await Promise.all(others.map(({ answer }) => answer));
		held[0]();
		await Promise.all([done, ...others.map((other) => other.done())]);
		expect(asked.filter((path) => path === '/')).toHaveLength(2);
		network = offline;
		expect(await worker.text('/')).toBe('/ 5');
		expect((await worker.request('/tab/2?playlist=3').answer).type).toBe('error');
	});
});

describe('offline, a tab opened before', () => {
	it('opens from a playlist and from the library, whichever it was opened from', async () => {
		network = (url) => new Response(`server: ${url.pathname}${url.search}`);
		const worker = await running('1');
		await worker.text('/tab/1');
		await worker.text('/tab/2?playlist=3');
		await worker.text('/tab/2?playlist=4');
		await worker.text('/?q=ode');
		network = offline;
		expect(await worker.text('/tab/1?playlist=3')).toBe('server: /tab/1');
		expect(await worker.text('/tab/1?playlist=3&bar=8')).toBe('server: /tab/1');
		expect(await worker.text('/tab/2')).toBe('server: /tab/2?playlist=4');
		// Its own copy where there is one.
		expect(await worker.text('/tab/2?playlist=3')).toBe('server: /tab/2?playlist=3');
		// Another search is not the one asked for.
		expect((await worker.request('/?q=saints').answer).type).toBe('error');
		expect((await worker.request('/').answer).type).toBe('error');
	});
});

describe('behind a proxy whose Tabster is stopped', () => {
	const down = () => new Response('Bad Gateway', { status: 502 });

	it('pages and data come from their stored copies, and every page is told', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		network = down;
		expect(await worker.text('/tab/1')).toBe('server: /tab/1');
		const copy = { type: 'copy', page: `${ORIGIN}/tab/1` };
		expect(notices).toEqual([{ type: 'reachable', value: false }, copy]);
		// A page opened since then has not heard yet; the proxy's own answer is no sign of life.
		expect(await worker.text('/tab/2')).toBe('Bad Gateway');
		expect(notices.slice(2)).toEqual([{ type: 'reachable', value: false }]);
		network = (url) => new Response(`server: ${url.pathname}`);
		await worker.text('/tab/1');
		await worker.text('/tab/1');
		expect(notices.slice(3)).toEqual([{ type: 'reachable', value: true }]);
	});

	it('a save that reaches Tabster tells the pages it is back', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		const save = () =>
			worker.text('/api/preferences/player', { method: 'PATCH', body: '{"metronome":true}' });
		network = down;
		await worker.text('/tab/1');
		await save();
		expect(notices).not.toContainEqual({ type: 'reachable', value: true });
		network = (url) => new Response(`server: ${url.pathname}`);
		await save();
		expect(notices.at(-1)).toEqual({ type: 'reachable', value: true });
	});

	it('a page that opened from its stored copy hears it on asking', async () => {
		const worker = await running('1');
		await worker.text('/');
		expect(await worker.reachable()).toEqual([{ type: 'reachable', value: true }]);
		network = down;
		await worker.text('/');
		expect(await worker.reachable()).toEqual([
			{ type: 'copy', page: `${ORIGIN}/` },
			{ type: 'reachable', value: false }
		]);
	});

	it('an attached recording plays from its stored copy', async () => {
		const worker = await running('1');
		const audio = '/api/tabs/1/audio/5/file';
		await worker.text(audio);
		network = down;
		expect(await worker.text(audio, { headers: { range: 'bytes=0-5' } })).toBe('server');
		expect(notices).toEqual([{ type: 'reachable', value: false }]);
		expect(await worker.text('/api/tabs/1/audio/6/file')).toBe('Bad Gateway');
	});
});

describe('where the server’s network drops what is sent to it', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());
	const LONG = 60_000;

	/** The network answers only when told to. */
	function hold() {
		let answer!: (response: Response) => void;
		network = () => new Promise<Response>((resolve) => (answer = resolve));
		return (text: string) => answer(new Response(text));
	}

	it('a stored page opens after about four seconds; a late answer renews it', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		const answerLate = hold();
		const { answer, done } = worker.request('/tab/1');
		const opened = vi.fn();
		void answer.then(opened);
		await vi.advanceTimersByTimeAsync(3000);
		expect(opened).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(2000);
		expect(await (await answer).text()).toBe('server: /tab/1');
		const copy = { type: 'copy', page: `${ORIGIN}/tab/1` };
		expect(notices).toEqual([{ type: 'reachable', value: false }, copy]);

		answerLate('newer');
		await done();
		const outdated = { type: 'outdated', page: `${ORIGIN}/tab/1` };
		expect(notices.slice(2)).toEqual([outdated, { type: 'reachable', value: true }]);
		// A page that listens only later hears it on asking.
		expect(await worker.reachable()).toEqual([outdated, { type: 'reachable', value: true }]);
		network = offline;
		expect(await worker.text('/tab/1')).toBe('newer');
	});

	it('a late answer that is the page shown says so before the server is back', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		const answerLate = hold();
		const { done } = worker.request('/tab/1');
		await vi.advanceTimersByTimeAsync(5000);
		answerLate('server: /tab/1');
		await done();
		expect(notices.slice(2)).toEqual([
			{ type: 'answered', page: `${ORIGIN}/tab/1` },
			{ type: 'reachable', value: true }
		]);
	});

	it('what a page asks for after it comes from its copy at once, for a while', async () => {
		const worker = await running('1');
		for (const path of ['/tab/1', '/api/tabs/1/file', '/']) await worker.text(path);
		const answerLate = hold();
		void worker.request('/tab/1');
		await vi.advanceTimersByTimeAsync(4000);
		const opened = vi.fn();
		const file = worker.request('/api/tabs/1/file');
		void file.answer.then(opened);
		await vi.advanceTimersByTimeAsync(0);
		expect(opened).toHaveBeenCalled();
		expect(await (await file.answer).text()).toBe('server: /api/tabs/1/file');

		// It was asked for all the same: its late answer says the server is there again.
		answerLate('newer');
		await file.done();
		expect(notices.at(-1)).toEqual({ type: 'reachable', value: true });
		hold();
		const library = worker.request('/');
		void library.answer.then(opened);
		await vi.advanceTimersByTimeAsync(3000);
		expect(opened).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(1000);
		expect(opened).toHaveBeenCalledTimes(2);
		// The server is given its time again after a while.
		await vi.advanceTimersByTimeAsync(LONG);
		void worker.request('/tab/1').answer.then(opened);
		await vi.advanceTimersByTimeAsync(3000);
		expect(opened).toHaveBeenCalledTimes(2);
	});

	it('the page finding the server again ends that', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		hold();
		void worker.request('/tab/1');
		await vi.advanceTimersByTimeAsync(4000);
		network = () => new Response(null);
		await worker.text('/tab/1', { method: 'HEAD' });
		network = () => new Response('newer');
		expect(await worker.text('/tab/1')).toBe('newer');
	});

	it('an answer in time says nothing against the server', async () => {
		const worker = await running('1');
		await worker.text('/tab/1');
		await worker.text('/');
		await vi.advanceTimersByTimeAsync(5000);
		hold();
		const opened = vi.fn();
		void worker.request('/tab/1').answer.then(opened);
		await vi.advanceTimersByTimeAsync(3000);
		expect(opened).not.toHaveBeenCalled();
	});

	it('an attached recording plays from its stored copy', async () => {
		const worker = await running('1');
		const audio = '/api/tabs/1/audio/5/file';
		await worker.text(audio);
		hold();
		const { answer } = worker.request(audio, { headers: { range: 'bytes=0-5' } });
		await vi.advanceTimersByTimeAsync(5000);
		expect(await (await answer).text()).toBe('server');
		expect(notices).toEqual([{ type: 'reachable', value: false }]);
	});

	it('a page never opened here waits for the network', async () => {
		const worker = await running('1');
		const answerLate = hold();
		const { answer } = worker.request('/tab/1');
		await vi.advanceTimersByTimeAsync(LONG);
		answerLate('at last');
		expect(await (await answer).text()).toBe('at last');
	});
});

describe('attached audio', () => {
	it('a recording replaced under the same address replaces its stored copy', async () => {
		const audio = '/api/tabs/1/audio/5/file';
		const recording = (name: string) => () =>
			new Response(name, { headers: { etag: `"${name}"`, 'content-type': 'audio/mpeg' } });
		const worker = await running('1');
		network = recording('wrong song');
		await worker.text(audio);
		network = recording('right song');
		expect(await worker.text(audio)).toBe('right song');
		network = offline;
		expect(await worker.text(audio)).toBe('right song');
	});
});

describe('what another browser removed', () => {
	const audio = '/api/tabs/1/audio/5/file';
	const everything = ['/', '/tab/1', '/tab/1/__data.json', '/api/tabs/1/file', audio];

	/** Which of `paths` still open without the server. */
	async function kept(worker: Awaited<ReturnType<typeof running>>, paths: string[]) {
		network = offline;
		const found: string[] = [];
		for (const path of paths) {
			if ((await worker.request(path).answer).type !== 'error') found.push(path);
		}
		return found;
	}
	async function opened(paths = everything) {
		const worker = await running('1');
		for (const path of paths) await worker.text(path);
		return worker;
	}
	const missing = (headers: Record<string, string>) => (url: URL) =>
		url.pathname === '/' ? new Response('library') : new Response('', { status: 404, headers });
	const page = missing({ 'x-sveltekit-page': 'true' });

	it('a deleted tab goes with its data, file and audio once its page is not found', async () => {
		const worker = await opened();
		network = page;
		expect((await worker.request('/tab/1').answer).status).toBe(404);
		expect(await kept(worker, everything)).toEqual(['/']);
	});

	it('and so on moving to it within the app, whose data says so in a good answer', async () => {
		const worker = await opened();
		network = (url) =>
			url.pathname.endsWith('/__data.json') ? new Response('{"type":"error"}') : page(url);
		await worker.text('/tab/1/__data.json');
		await worker.keep([ORIGIN + '/tab/1']);
		expect(await kept(worker, everything)).toEqual(['/']);
	});

	it('a removed audio and a revoked share go', async () => {
		const shared = ['/s/tok', '/s/tok/file', '/s/tok/audio/5'];
		const worker = await opened([...everything, ...shared]);
		network = missing({ 'content-type': 'application/json' });
		await worker.text(audio);
		network = page;
		await worker.text('/s/tok');
		expect(await kept(worker, [...everything, ...shared])).toEqual(
			everything.filter((path) => path !== audio)
		);
	});

	it('nothing goes on the word of a proxy whose Tabster is stopped', async () => {
		const worker = await opened();
		network = () => new Response('404 page not found', { status: 404 });
		for (const path of everything) await worker.text(path);
		expect(await kept(worker, everything)).toEqual(everything);
	});
});

describe('a new version of the app', () => {
	/** A server of one version of the app, whose clock moves on with every answer. */
	let clock = Date.UTC(2026, 0, 1);
	const server =
		(version: string, answer?: (url: URL) => Response | undefined) =>
		(url: URL): Response => {
			const response = answer?.(url) ?? new Response(`${url.pathname} of ${version}`);
			response.headers.set('date', new Date((clock += 1000)).toUTCString());
			return response;
		};
	const kept = (pattern: RegExp) => [...stores.keys()].filter((name) => pattern.test(name));

	/** Version 1 with a tab and the library opened. */
	async function first() {
		network = server('1');
		const worker = await running('1');
		await worker.text('/tab/1');
		await worker.text('/');
		return worker;
	}

	it('keeps every page opened before it for offline use, as its own', async () => {
		await first();
		network = server('2');
		const worker = await running('2');
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 of 2');
		expect(await worker.text('/')).toBe('/ of 2');
		expect(kept(/-1$/)).toEqual([]);
	});

	it('keeps an old page with its build and sounds while it has no copy of its own', async () => {
		const sounds = '/sounds/tabster-00000000.sf3';
		await (await first()).text(sounds);
		network = server('2', (url) =>
			url.pathname === '/tab/1' ? new Response('', { status: 500 }) : undefined
		);
		const worker = await running('2');
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 of 1');
		expect(await worker.text('/_app/immutable/app-1.js')).toBe('/_app/immutable/app-1.js of 1');
		expect(await worker.text(sounds)).toBe(`${sounds} of 1`);
		expect(await worker.text('/')).toBe('/ of 2');

		// Once the server answers, any request brings the rest up to date.
		network = server('2');
		await worker.text('/');
		expect(kept(/-1$/)).toEqual([]);
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 of 2');
	});

	it('brings its SoundFont where an older one was stored, so the tabs kept still play', async () => {
		const older = '/sounds/tabster-00000000.sf3';
		await (await first()).text(older);
		network = server('2');
		const worker = await running('2');
		network = offline;
		expect(await worker.text(SOUNDFONT)).toBe(`${SOUNDFONT} of 2`);
		expect((await worker.request(older).answer.catch(() => Response.error())).type).toBe('error');
	});

	it('brings the packs of sounds an older version stored, and no others', async () => {
		const [stored, never] = PACKS.map((pack) => pack.file);
		const worker1 = await first();
		await worker1.text(SOUNDFONT.replace(/[0-9a-f]{8}/, '00000000'));
		await worker1.text(stored.replace(/[0-9a-f]{8}/, '00000000'));
		network = server('2');
		const worker = await running('2');
		network = offline;
		expect(await worker.text(stored)).toBe(`${stored} of 2`);
		await expect(worker.request(never).answer).rejects.toThrow('Failed to fetch');
	});

	it('brings the clicks where an older version stored sounds without them', async () => {
		await (await first()).text(SOUNDFONT);
		network = server('2');
		const worker = await running('2');
		network = offline;
		expect(await worker.text(CLICKS)).toBe(`${CLICKS} of 2`);
	});

	it('opens an old copy of a tab from elsewhere too, and renews one under an older address', async () => {
		const worker1 = await first();
		await worker1.text('/tab/2?playlist=3');
		await (await caches.open('pages-1')).put('/tab/3?bar=8', new Response('/tab/3 of 1'));
		network = server('2', (url) =>
			url.pathname === '/tab/2' ? new Response('', { status: 500 }) : undefined
		);
		const worker = await running('2');
		network = offline;
		expect(await worker.text('/tab/2')).toBe('/tab/2 of 1');
		expect(await worker.text('/tab/3')).toBe('/tab/3 of 2');
		network = server('2');
		await worker.text('/');
		expect(kept(/-1$/)).toEqual([]);
	});

	it('does not give an old page’s data to its own pages', async () => {
		await (await first()).text('/tab/1/__data.json');
		network = server('2', (url) =>
			url.pathname.startsWith('/tab/1') ? new Response('', { status: 500 }) : undefined
		);
		const worker = await running('2');
		network = offline;
		expect((await worker.request('/tab/1/__data.json').answer).type).toBe('error');
	});

	it('has what was opened while it waited to take over, as it was last', async () => {
		const old = await first();
		network = server('2');
		const worker = await start('2');
		await worker.install();
		network = server('2', (url) => new Response(`${url.pathname} opened later`));
		await old.text('/');
		await old.text('/tab/2');
		network = offline;
		await worker.activate();
		expect(await worker.text('/')).toBe('/ opened later');
		expect(await worker.text('/tab/2')).toBe('/tab/2 opened later');
		expect(await worker.text('/tab/1')).toBe('/tab/1 of 2');
	});

	it('is left alone by the version it waits to replace', async () => {
		await first();
		network = server('2');
		const worker = await start('2');
		await worker.install();
		// The browser stops and starts the running worker as it likes.
		const old = await start('1');
		await old.text('/');
		expect(kept(/-2$/)).toEqual(['build-2', 'pages-2']);
		await worker.activate();
		expect(kept(/-\d$/)).toEqual(['build-2', 'pages-2']);
	});

	it('drops a page the server says is gone, but not on a proxy’s word', async () => {
		await first();
		network = server('2', (url) =>
			url.pathname === '/tab/1' ? new Response('no route', { status: 404 }) : undefined
		);
		let worker = await running('2');
		network = offline;
		expect(await worker.text('/tab/1')).toBe('/tab/1 of 1');

		network = server('3', (url) =>
			url.pathname === '/tab/1'
				? new Response('', { status: 404, headers: { 'x-sveltekit-page': 'true' } })
				: undefined
		);
		worker = await running('3');
		network = offline;
		expect((await worker.request('/tab/1').answer).type).toBe('error');
		expect(kept(/-\d$/)).toEqual(['build-3', 'pages-3']);
	});

	it('forgets a deleted tab in the older copies too', async () => {
		await first();
		network = server('2', (url) =>
			url.pathname === '/tab/1' ? new Response('', { status: 500 }) : undefined
		);
		const worker = await running('2');
		await worker.text('/api/tabs/1', { method: 'DELETE' });
		network = offline;
		expect((await worker.request('/tab/1').answer).type).toBe('error');
	});
});
