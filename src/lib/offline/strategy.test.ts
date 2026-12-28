import { describe, expect, it } from 'vitest';
import { CLICKS, PACKS, SOUNDFONT } from '#lib/player/sound-set.js';
import {
	cacheKey,
	changedBy,
	gone,
	goneWith,
	holdsCopies,
	networkFirst,
	offlinePage,
	olderCaches,
	onlySearched,
	outdated,
	pageDataUrl,
	pageOf,
	parseRange,
	precacheList,
	rangeResponse,
	removalFor,
	renew,
	replaced,
	sentAfter,
	staleAfter,
	strategyFor,
	type Removal
} from './strategy';

const ORIGIN = 'https://tabs.example';
const at = (path: string) => new URL(path, ORIGIN);
const strategy = (path: string, method = 'GET') => strategyFor(at(path), method, ORIGIN);

describe('strategyFor', () => {
	it('keeps build files and the static files alphaTab needs, cache first', () => {
		expect(strategy('/_app/immutable/chunks/CTTsFDCD.js')).toBe('immutable');
		expect(strategy('/_app/immutable/workers/mp3.worker-TSHbSjbE.js')).toBe('immutable');
		expect(strategy('/font/Bravura.woff2')).toBe('static');
		expect(strategy('/icons/icon-192.png')).toBe('static');
		expect(strategy('/manifest.webmanifest')).toBe('static');
	});

	it('keeps the SoundFont and its packs in a store of their own, an older version’s too', () => {
		expect(SOUNDFONT).toMatch(/^\/sounds\/tabster-[0-9a-f]{8}\.sf3$/);
		expect(strategy(SOUNDFONT)).toBe('sounds');
		expect(PACKS.length).toBeGreaterThan(0);
		for (const file of [CLICKS, ...PACKS.map((pack) => pack.file)]) {
			expect(file).toMatch(/^\/sounds\/[a-z]+-[0-9a-f]{8}\.sf3$/);
			expect(strategy(file)).toBe('sounds');
		}
		expect(strategy(SOUNDFONT.replace(/[0-9a-f]{8}/, '00000000'))).toBe('sounds');
		expect(strategy('/sounds/CREDITS.txt')).toBe('pass');
	});

	it('takes pages and data from the network first', () => {
		for (const path of [
			'/',
			'/?q=ode&sort=title',
			'/tab/12',
			'/tab/12/__data.json?x-sveltekit-invalidated=01',
			'/api/tabs/12/file',
			'/api/preferences/player',
			'/s/abc123',
			'/s/abc123/file',
			'/tuner',
			'/font/Bravura.otf'
		]) {
			expect(strategy(path), path).toBe('network');
		}
	});

	it('treats attached audio files as media', () => {
		expect(strategy('/api/tabs/12/audio/3/file')).toBe('media');
		expect(strategy('/s/abc123/audio/3')).toBe('media');
		expect(strategy('/api/tabs/12/audio/3')).toBe('network');
	});

	it('lets writes, other sites and live state through', () => {
		expect(strategy('/api/tabs/12/state', 'PATCH')).toBe('pass');
		expect(strategy('/api/history', 'POST')).toBe('pass');
		expect(strategyFor(new URL('https://www.youtube.com/iframe_api'), 'GET', ORIGIN)).toBe('pass');
		expect(strategy('/api/import-folder')).toBe('pass');
		expect(strategy('/api/backup')).toBe('pass');
		expect(strategy('/api/tabs/12/draft')).toBe('pass');
		expect(strategy('/_app/version.json')).toBe('pass');
		expect(strategy('/_app/env.js')).toBe('pass');
		expect(strategy('/healthz')).toBe('pass');
	});
});

describe('cacheKey', () => {
	it('drops SvelteKit’s invalidation flags and the fragment, nothing else', () => {
		expect(cacheKey(at('/tab/12/__data.json?x-sveltekit-invalidated=01'))).toBe(
			`${ORIGIN}/tab/12/__data.json`
		);
		expect(cacheKey(at('/__data.json?q=ode&x-sveltekit-invalidated=1&page=2'))).toBe(
			`${ORIGIN}/__data.json?q=ode&page=2`
		);
		expect(cacheKey(at('/tab/12?playlist=3#bar'))).toBe(`${ORIGIN}/tab/12?playlist=3`);
	});

	it('drops what only the browser reads from a tab’s address, not its playlist', () => {
		expect(cacheKey(at('/tab/12?bar=8'))).toBe(`${ORIGIN}/tab/12`);
		expect(cacheKey(at('/tab/12?edit'))).toBe(`${ORIGIN}/tab/12`);
		expect(cacheKey(at('/tab/12/__data.json?playlist=3&bar=8&x-sveltekit-invalidated=01'))).toBe(
			`${ORIGIN}/tab/12/__data.json?playlist=3`
		);
		expect(cacheKey(at('/?bar=8'))).toBe(`${ORIGIN}/?bar=8`);
	});

	it('is one for the tuner, whatever tuning a tab opens it with', () => {
		expect(cacheKey(at('/tuner?tuning=40%2C45&name=Lead+Guitar'))).toBe(`${ORIGIN}/tuner`);
		expect(cacheKey(at('/tuner/__data.json?tuning=40&x-sveltekit-invalidated=01'))).toBe(
			`${ORIGIN}/tuner/__data.json`
		);
	});

	it('writes a query one way, as the page has it and as its data request does', () => {
		expect(cacheKey(at('/__data.json?q=Ode%20to&x-sveltekit-invalidated=01'))).toBe(
			cacheKey(at('/__data.json?q=Ode+to'))
		);
		expect(cacheKey(at('/?q=a%2Bb'))).toBe(`${ORIGIN}/?q=a%2Bb`);
	});
});

describe('pageDataUrl', () => {
	it('is SvelteKit’s data URL for a page, its query kept', () => {
		expect(pageDataUrl(at('/'))?.href).toBe(`${ORIGIN}/__data.json`);
		expect(pageDataUrl(at('/tab/12?playlist=3#x'))?.href).toBe(
			`${ORIGIN}/tab/12/__data.json?playlist=3`
		);
		expect(pageDataUrl(at('/?q=ode'))?.href).toBe(`${ORIGIN}/__data.json?q=ode`);
		expect(pageDataUrl(at('/s/abc123'))?.href).toBe(`${ORIGIN}/s/abc123/__data.json`);
	});

	it('is null for data, files and build files', () => {
		for (const path of [
			'/api/tabs/12/file',
			'/tab/12/__data.json',
			'/s/abc123/file',
			'/s/abc123/audio/3',
			'/_app/immutable/entry/start.js',
			SOUNDFONT
		]) {
			expect(pageDataUrl(at(path)), path).toBeNull();
		}
	});
});

describe('pageOf', () => {
	it('is the page a data request is for, and a page itself', () => {
		for (const path of ['/', '/?q=ode', '/tab/12', '/tab/12?playlist=3']) {
			expect(pageOf(pageDataUrl(at(path))!)?.href, path).toBe(at(path).href);
			expect(pageOf(at(path))?.href, path).toBe(at(path).href);
		}
		expect(pageOf(at('/api/tabs/12/file'))).toBeNull();
	});
});

describe('onlySearched', () => {
	it('is a search or filter on the library, not a way to it or back to all of it', () => {
		expect(onlySearched(at('/'), at('/?q=ode'))).toBe(true);
		expect(onlySearched(at('/?q=ode'), at('/?q=ode&page=2'))).toBe(true);
		expect(onlySearched(at('/?q=ode'), at('/'))).toBe(false);
		expect(onlySearched(at('/tab/12'), at('/?q=ode'))).toBe(false);
		expect(onlySearched(at('/tab/12'), at('/tab/12?playlist=3'))).toBe(false);
		expect(onlySearched(undefined, at('/?q=ode'))).toBe(false);
	});
});

describe('precacheList', () => {
	it('takes every build file and only the static files the app uses, not the SoundFont', () => {
		const list = precacheList(
			[{ path: '_app/immutable/entry/start.js' }, { path: '_app/immutable/workers/mp3.worker.js' }],
			[
				{ path: 'font/Bravura.woff2' },
				{ path: 'font/Bravura.otf' },
				{ path: 'font/Bravura.svg' },
				{ path: 'soundfont/sonivox.sf2' },
				{ path: SOUNDFONT.slice(1) },
				{ path: 'sounds/CREDITS.txt' },
				{ path: 'robots.txt' },
				{ path: 'icons/icon-512.png' },
				{ path: 'manifest.webmanifest' }
			]
		);
		expect(list).toEqual([
			'/_app/immutable/entry/start.js',
			'/_app/immutable/workers/mp3.worker.js',
			'/icons/icon-512.png',
			'/manifest.webmanifest',
			'/font/Bravura.woff2',
			'/font/Bravura.woff'
		]);
	});

	it('has the font where a clean checkout’s first build lists none among the static files', () => {
		expect(precacheList([], [])).toEqual(['/font/Bravura.woff2', '/font/Bravura.woff']);
	});
});

describe('networkFirst', () => {
	/** A store, on a clock that stands still. */
	function store(initial?: Response) {
		let stored = initial;
		const writes: number[] = [];
		return {
			limit: () => new Promise<void>(() => {}),
			read: () => Promise.resolve(stored?.clone()),
			write: async (response: Response) => {
				writes.push(response.status);
				stored = response;
				await Promise.resolve();
			},
			writes,
			stored: () => stored
		};
	}

	it('answers from the network and keeps a copy of a good answer', async () => {
		const cache = store(new Response('old'));
		const result = await networkFirst({
			...cache,
			fetch: () => Promise.resolve(new Response('new'))
		});
		expect(result.from).toBe('network');
		expect(await result.response.text()).toBe('new');
		expect(await cache.stored()!.text()).toBe('new');
	});

	it('passes a reachable server’s error on, without the stored copy and without storing it', async () => {
		const cache = store(new Response('old'));
		const result = await networkFirst({
			...cache,
			fetch: () => Promise.resolve(new Response('gone', { status: 404 }))
		});
		expect(result).toMatchObject({ from: 'network', reachable: true });
		expect(result.response.status).toBe(404);
		expect(cache.writes).toEqual([]);
	});

	it('falls back to the stored copy only when the network fails', async () => {
		const cache = store(new Response('old'));
		const result = await networkFirst({
			...cache,
			fetch: () => Promise.reject(new TypeError('Failed to fetch'))
		});
		expect(result.from).toBe('cache');
		expect(await result.response.text()).toBe('old');
	});

	it.each([502, 503, 504])(
		'takes a proxy’s %i, sent while Tabster is stopped, for a failed network',
		async (status) => {
			const fetch = () => Promise.resolve(new Response('Bad Gateway', { status }));
			const cache = store(new Response('old'));
			const stored = await networkFirst({ ...cache, fetch });
			expect(stored).toMatchObject({ from: 'cache', reachable: false });
			expect(await stored.response.text()).toBe('old');
			expect(cache.writes).toEqual([]);

			// With nothing stored, the proxy's answer is all there is.
			const passed = await networkFirst({ ...store(), fetch });
			expect(passed).toMatchObject({ from: 'network', reachable: false });
			expect(passed.response.status).toBe(status);
		}
	);

	describe('once the network has had its time', () => {
		const limit = () => Promise.resolve();
		/** A network that answers when told to. */
		function slow() {
			let answer!: (response: Response) => void;
			let fail!: (error: Error) => void;
			const answered = new Promise<Response>((resolve, reject) => {
				answer = resolve;
				fail = reject;
			});
			return { fetch: () => answered, answer, fail };
		}

		it('answers with the stored copy; a late answer still renews it', async () => {
			const cache = store(new Response('old'));
			const network = slow();
			const result = await networkFirst({ ...cache, limit, fetch: network.fetch });
			expect(result).toMatchObject({ from: 'cache', reachable: false });
			expect(await result.response.text()).toBe('old');
			network.answer(new Response('new'));
			expect((await result.late)?.status).toBe(200);
			expect(await cache.stored()!.text()).toBe('new');
		});

		it('takes no late answer from a proxy or a network that failed', async () => {
			const cache = store(new Response('old'));
			const [proxy, broken] = [slow(), slow()];
			const first = await networkFirst({ ...cache, limit, fetch: proxy.fetch });
			proxy.answer(new Response('Gateway Timeout', { status: 504 }));
			expect(await first.late).toBeNull();
			const second = await networkFirst({ ...cache, limit, fetch: broken.fetch });
			broken.fail(new TypeError('Failed to fetch'));
			expect(await second.late).toBeNull();
			expect(cache.writes).toEqual([]);
		});

		it('goes on waiting when nothing is stored', async () => {
			const network = slow();
			const result = networkFirst({ ...store(), limit, fetch: network.fetch });
			await new Promise((resolve) => setTimeout(resolve));
			network.answer(new Response('new'));
			expect(await (await result).response.text()).toBe('new');
		});
	});

	it('fails as the network did when nothing is stored', async () => {
		await expect(
			networkFirst({ ...store(), fetch: () => Promise.reject(new TypeError('Failed to fetch')) })
		).rejects.toThrow('Failed to fetch');
	});
});

describe('outdated', () => {
	const page = (body: string, status = 200) =>
		new Response(body, { status, headers: { 'x-sveltekit-page': 'true' } });

	it('is a page whose late answer reads differently than the copy it was opened from', async () => {
		expect(await outdated(page('old'), page('new'), page('new'))).toBe(true);
		expect(await outdated(page('same'), page('same'), page('same'))).toBe(false);
	});

	it('is a page that is no longer there', async () => {
		expect(await outdated(page('old'), page('no such tab', 404), undefined)).toBe(true);
	});

	it('is not one whose answer was not stored: loading it again could bring the same copy', async () => {
		expect(await outdated(page('old'), page('new'), page('old'))).toBe(false);
		expect(await outdated(page('old'), page('new'), undefined)).toBe(false);
		expect(await outdated(page('old'), page('failed', 500), page('old'))).toBe(false);
	});

	it('compares the parts of a page’s data that both answers hold', async () => {
		const data = (...nodes: unknown[]) => Response.json({ type: 'data', nodes });
		const node = (value: unknown) => ({ type: 'data', data: [value], uses: {} });
		const skip = { type: 'skip' };
		const compare = (copy: Response, now: Response) => outdated(copy, now.clone(), now);
		expect(await compare(data(node(1), node(2)), data(skip, node(3)))).toBe(true);
		expect(await compare(data(node(1), node(2)), data(skip, node(2)))).toBe(false);
		expect(await compare(data(skip, null, node(2)), data(node(1), null, node(2)))).toBe(false);
		// A tab that is no longer there: its data comes as a good answer that holds the error.
		expect(await compare(data(node(1), node(2)), data(skip, { type: 'error' }))).toBe(true);
	});
});

describe('holdsCopies', () => {
	it('picks the caches of what was opened, not the app and its sounds', () => {
		const names = ['build-1', 'pages-1', 'sounds', 'pages-2-rc', 'data', 'media', 'other-data'];
		expect(names.filter(holdsCopies)).toEqual(['pages-1', 'pages-2-rc', 'data', 'media']);
	});
});

describe('olderCaches', () => {
	const names = [
		'build-1',
		'pages-1',
		'sounds',
		'build-2',
		'pages-2',
		'data',
		'build-3',
		'pages-3'
	];

	it('lists those of the same kind made before, the newest first', () => {
		expect(olderCaches(names, 'pages-3')).toEqual(['pages-2', 'pages-1']);
		expect(olderCaches(names, 'build-3')).toEqual(['build-2', 'build-1']);
		expect(olderCaches(names, 'pages-1')).toEqual([]);
	});

	it('leaves out a version that waits to take over', () => {
		expect(olderCaches(names, 'pages-2')).toEqual(['pages-1']);
	});
});

describe('renew', () => {
	async function renewed(answers: Record<string, Response | null>) {
		const done = { asked: [] as string[], written: [] as string[], dropped: [] as string[] };
		await renew(Object.keys(answers), {
			fetch: (url) => {
				done.asked.push(url);
				const answer = answers[url];
				return answer ? Promise.resolve(answer) : Promise.reject(new TypeError('Failed to fetch'));
			},
			write: async (url) => {
				if (url === '/full') throw new DOMException('full', 'QuotaExceededError');
				done.written.push(url);
				await Promise.resolve();
			},
			drop: (url) => Promise.resolve(done.dropped.push(url))
		});
		return done;
	}
	const page = (status = 200) => new Response('', { status, headers: { 'x-sveltekit-page': '1' } });

	it('stores good answers, drops what Tabster no longer has and leaves the rest', async () => {
		const done = await renewed({
			'/full': page(),
			'/': page(),
			'/tab/1': page(404),
			'/tab/2': new Response('no route', { status: 404 }),
			'/tab/3': page(500),
			'/tab/4': page()
		});
		expect(done.written).toEqual(['/', '/tab/4']);
		expect(done.dropped).toEqual(['/tab/1']);
	});

	it.each([null, new Response('', { status: 502 })])(
		'asks for no more once the server cannot be reached',
		async (answer) => {
			const urls = Array.from({ length: 100 }, (_, index) => [`/tab/${index}`, answer]);
			const done = await renewed(Object.fromEntries(urls) as Record<string, Response | null>);
			expect(done.asked.length).toBeLessThan(10);
			expect(done.written).toEqual([]);
		}
	);
});

describe('sentAfter', () => {
	it('compares when the server sent two copies; unknown is no', () => {
		const at = (date?: string) => new Response('', { headers: date ? { date } : {} });
		const [older, newer] = ['Thu, 01 Jan 2026 00:00:00 GMT', 'Thu, 01 Jan 2026 00:00:01 GMT'];
		expect(sentAfter(at(newer), at(older))).toBe(true);
		expect(sentAfter(at(older), at(newer))).toBe(false);
		expect(sentAfter(at(older), at(older))).toBe(false);
		expect(sentAfter(at(), at(older))).toBe(false);
	});
});

describe('replaced', () => {
	const tagged = (etag: string | null) => new Response('', { headers: etag ? { etag } : {} });

	it('tells another file by its entity tag, which a proxy may have made weak', () => {
		expect(replaced(tagged('"old"'), tagged('"new"'))).toBe(true);
		expect(replaced(tagged('"same"'), tagged('"same"'))).toBe(false);
		expect(replaced(tagged('"same"'), tagged('W/"same"'))).toBe(false);
	});

	it('takes the copy for the same file where one has no tag', () => {
		expect(replaced(tagged(null), tagged('"new"'))).toBe(false);
		expect(replaced(tagged('"old"'), tagged(null))).toBe(false);
	});
});

describe('Range requests from a stored file', () => {
	it('reads the ranges media elements send', () => {
		expect(parseRange(null, 1000)).toBeNull();
		expect(parseRange('bytes=0-', 1000)).toEqual({ start: 0, end: 999 });
		expect(parseRange('bytes=100-199', 1000)).toEqual({ start: 100, end: 199 });
		expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
		expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
		expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
		expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable');
		expect(parseRange('bytes=500-100', 1000)).toBe('unsatisfiable');
		expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable');
		// Several ranges, or nonsense: the whole file.
		expect(parseRange('bytes=0-1,5-6', 1000)).toBeNull();
		expect(parseRange('items=0-1', 1000)).toBeNull();
	});

	const file = new Blob([Uint8Array.from({ length: 10 }, (_, index) => index)]);

	it('answers 206 with the slice asked for', async () => {
		const response = rangeResponse(file, 'bytes=2-5', 'audio/wav');
		expect(response.status).toBe(206);
		expect(response.headers.get('content-range')).toBe('bytes 2-5/10');
		expect(response.headers.get('content-length')).toBe('4');
		expect(response.headers.get('content-type')).toBe('audio/wav');
		expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([2, 3, 4, 5]);
	});

	it('answers the whole file without a range, and 416 outside it', async () => {
		const whole = rangeResponse(file, null, 'audio/mpeg');
		expect(whole.status).toBe(200);
		expect(whole.headers.get('accept-ranges')).toBe('bytes');
		expect((await whole.arrayBuffer()).byteLength).toBe(10);
		const outside = rangeResponse(file, 'bytes=10-', 'audio/mpeg');
		expect(outside.status).toBe(416);
		expect(outside.headers.get('content-range')).toBe('bytes */10');
	});
});

describe('offlinePage', () => {
	it('names the page, escaped, and links to the library', () => {
		const html = offlinePage('/my?<x>');
		expect(html).toContain('/my?&#60;x&#62; has not been opened on this device before');
		expect(html).toContain('<a href="/">');
	});
});

describe('gone and goneWith', () => {
	it('believes a 404 or 410 of Tabster itself, not one of a proxy before a stopped server', () => {
		const answer = (status: number, headers: Record<string, string>) =>
			gone(new Response('', { status, headers }));
		const page = { 'x-sveltekit-page': 'true', 'content-type': 'text/html' };
		expect(answer(404, page)).toBe(true);
		expect(answer(410, page)).toBe(true);
		expect(answer(404, { 'content-type': 'application/json' })).toBe(true);
		expect(answer(404, { 'content-type': 'text/plain; charset=utf-8' })).toBe(false);
		expect(answer(404, { 'content-type': 'text/html' })).toBe(false);
		expect(answer(200, page)).toBe(false);
		expect(answer(500, page)).toBe(false);
	});

	it('knows what else is gone with an address', () => {
		const tab = { kind: 'tab', tab: 12 };
		for (const path of [
			'/tab/12',
			'/tab/12/revisions',
			'/api/tabs/12',
			'/api/tabs/12/file',
			'/api/tabs/12/state'
		]) {
			expect(goneWith(path), path).toEqual(tab);
		}
		const audio = { kind: 'audio', tab: 12, audio: 3 };
		expect(goneWith('/api/tabs/12/audio/3')).toEqual(audio);
		expect(goneWith('/api/tabs/12/audio/3/file')).toEqual(audio);
		expect(goneWith('/api/tabs/12/share')).toEqual({ kind: 'share', tab: 12 });
		expect(goneWith('/s/tok12')).toEqual({ kind: 'link', token: 'tok12' });
		expect(goneWith('/s/tok12/file')).toEqual({ kind: 'link', token: 'tok12' });
		// Only the address itself: the tab or the share may well be there.
		for (const path of [
			'/api/tabs/12/draft',
			'/api/tabs/12/revisions/2/file',
			'/tab/12/typo',
			'/s/tok12/audio/3',
			'/'
		]) {
			expect(goneWith(path), path).toBeNull();
		}
	});
});

describe('removalFor and staleAfter', () => {
	const removal = (path: string, method = 'DELETE') => removalFor(at(path), method, ORIGIN);
	const stale = (done: Removal, paths: string[], token: string | null = null) =>
		paths.filter((path) => staleAfter(done, path, token));

	it('knows the deletes stored copies depend on, and nothing else', () => {
		expect(removal('/api/tabs/12')).toEqual({ kind: 'tab', tab: 12 });
		expect(removal('/api/tabs/12/audio/3')).toEqual({ kind: 'audio', tab: 12, audio: 3 });
		expect(removal('/api/tabs/12/share')).toEqual({ kind: 'share', tab: 12 });
		expect(removal('/api/tabs/12', 'GET')).toBeNull();
		expect(removal('/api/tabs/12/draft')).toBeNull();
		expect(removal('/api/tabs/12/revisions/2')).toBeNull();
		expect(removal('/api/playlists/12')).toBeNull();
		expect(removalFor(new URL('https://elsewhere.example/api/tabs/12'), 'DELETE', ORIGIN)).toBe(
			null
		);
	});

	const stored = [
		'/tab/12',
		'/tab/12/__data.json',
		'/tab/12/revisions',
		'/tab/120',
		'/api/tabs/12',
		'/api/tabs/12/file',
		'/api/tabs/12/audio',
		'/api/tabs/12/audio/3',
		'/api/tabs/12/audio/3/file',
		'/api/tabs/12/audio/30/file',
		'/api/tabs/12/share',
		'/api/tabs/120/file',
		'/s/tok12',
		'/s/tok12/__data.json',
		'/s/tok12/file',
		'/s/tok12/audio/3',
		'/s/other/audio/3',
		'/s/other/audio/30',
		'/s/other/file',
		'/'
	];

	it("drops a deleted tab's pages, data, files and share pages, not another tab's", () => {
		expect(stale({ kind: 'tab', tab: 12 }, stored, 'tok12')).toEqual([
			'/tab/12',
			'/tab/12/__data.json',
			'/tab/12/revisions',
			'/api/tabs/12',
			'/api/tabs/12/file',
			'/api/tabs/12/audio',
			'/api/tabs/12/audio/3',
			'/api/tabs/12/audio/3/file',
			'/api/tabs/12/audio/30/file',
			'/api/tabs/12/share',
			'/s/tok12',
			'/s/tok12/__data.json',
			'/s/tok12/file',
			'/s/tok12/audio/3'
		]);
		expect(stale({ kind: 'tab', tab: 12 }, stored)).not.toContain('/s/tok12');
	});

	it("drops a removed audio's details and files, shared ones too", () => {
		expect(stale({ kind: 'audio', tab: 12, audio: 3 }, stored)).toEqual([
			'/api/tabs/12/audio/3',
			'/api/tabs/12/audio/3/file',
			'/s/tok12/audio/3',
			'/s/other/audio/3'
		]);
	});

	it('drops the pages of a share link that no longer works', () => {
		expect(stale({ kind: 'link', token: 'tok12' }, stored)).toEqual([
			'/s/tok12',
			'/s/tok12/__data.json',
			'/s/tok12/file',
			'/s/tok12/audio/3'
		]);
	});

	it("drops a revoked share's link and pages", () => {
		expect(stale({ kind: 'share', tab: 12 }, stored, 'tok12')).toEqual([
			'/api/tabs/12/share',
			'/s/tok12',
			'/s/tok12/__data.json',
			'/s/tok12/file',
			'/s/tok12/audio/3'
		]);
	});
});

describe('changedBy', () => {
	const changes = (path: string, method: string) => {
		const changed = changedBy(at(path), method, ORIGIN);
		return changed && ((stored: string) => changed(at(stored)));
	};
	/** Pages, each followed by its data. */
	const withData = (pages: string[]) =>
		pages.flatMap((path) => {
			const data = pageDataUrl(at(path))!;
			return [path, data.pathname + data.search];
		});

	it('is every tab’s page and data for the player’s settings', () => {
		const changed = changes('/api/preferences/player', 'PATCH')!;
		const stored = ['/tab/1', '/tab/12/__data.json', '/tab/1/revisions', '/', '/tuner', '/s/token'];
		expect(stored.filter(changed)).toEqual(['/tab/1', '/tab/12/__data.json']);
	});

	it('is every page and its data for the theme and the highlight colour', () => {
		const changed = changes('/api/preferences/appearance', 'PATCH')!;
		const stored = ['/', '/__data.json', '/my', '/tab/1', '/tab/1/revisions', '/tuner', '/s/token'];
		const files = ['/api/tabs/1/file', '/s/token/file', '/api/playlists'];
		expect([...stored, ...files].filter(changed)).toEqual(stored);
	});

	it('is the tuner’s page and data for its settings', () => {
		const changed = changes('/api/preferences/tuner', 'PATCH')!;
		const stored = ['/tuner', '/tuner/__data.json', '/tab/1', '/', '/my'];
		expect(stored.filter(changed)).toEqual(['/tuner', '/tuner/__data.json']);
	});

	it('is the library as it opens and its data for the saved filters', () => {
		const changed = changes('/api/preferences/library', 'PATCH')!;
		const stored = ['/', '/__data.json', '/?learned=no', '/tab/1', '/my'];
		expect(stored.filter(changed)).toEqual(['/', '/__data.json']);
	});

	it('is the tab’s page and data for its player state and its audio’s sync', () => {
		const stored = ['/tab/1', '/tab/12', '/tab/12/__data.json', '/tab/12/revisions', '/', '/my'];
		for (const path of ['/api/tabs/12/state', '/api/tabs/12/audio/3']) {
			expect(stored.filter(changes(path, 'PATCH')!), path).toEqual([
				'/tab/12',
				'/tab/12/__data.json'
			]);
		}
	});

	it('is every page that shows the tab for its details and marks', () => {
		const pages = ['/', '/my', '/s/token', '/tab/12', '/tab/12/revisions'];
		const shown = withData(pages);
		const others = ['/tab/1', '/tab/1/revisions', '/tab/1/revisions/__data.json', '/tuner'];
		others.push('/api/tabs/12/file', '/api/playlists');
		for (const [method, path] of [
			['PATCH', '/api/tabs/12'],
			['PUT', '/api/tabs/12/favourite'],
			['DELETE', '/api/tabs/12/learned']
		]) {
			expect([...shown, ...others].filter(changes(path, method)!), path).toEqual(shown);
		}
	});

	const everything = [
		...withData([
			'/',
			'/?q=ode&sort=opened',
			'/my',
			'/s/token',
			'/tab/12',
			'/tab/12?playlist=3',
			'/tab/12/revisions',
			'/tab/1',
			'/tab/1?playlist=3',
			'/tab/1?playlist=4',
			'/tab/1/revisions',
			'/tuner'
		]),
		'/api/playlists',
		'/api/playlists?tab=1',
		'/api/tabs/12/file',
		'/api/tabs/1/file',
		'/s/token/file'
	];

	it('is the library and My tabs for a new tab', () => {
		expect(everything.filter(changes('/api/tabs', 'POST')!)).toEqual(
			withData(['/', '/?q=ode&sort=opened', '/my'])
		);
	});

	it('is every list and every place in a playlist for a deleted tab', () => {
		expect(everything.filter(changes('/api/tabs/12', 'DELETE')!)).toEqual([
			...withData([
				...['/', '/?q=ode&sort=opened', '/my', '/s/token'],
				...['/tab/12', '/tab/12?playlist=3', '/tab/12/revisions'],
				...['/tab/1?playlist=3', '/tab/1?playlist=4']
			]),
			'/api/playlists',
			'/api/playlists?tab=1'
		]);
	});

	it('is every place in a playlist too for a new title, which its neighbours there show, not for a mark', () => {
		const neighbours = withData(['/tab/1?playlist=3', '/tab/1?playlist=4']);
		expect(neighbours.filter(changes('/api/tabs/12', 'PATCH')!)).toEqual(neighbours);
		expect(neighbours.filter(changes('/api/tabs/12/favourite', 'PUT')!)).toEqual([]);
	});

	it('is every page that shows the tab, and its file, for its revisions', () => {
		const shown = [
			...withData([
				...['/', '/?q=ode&sort=opened', '/my', '/s/token'],
				...['/tab/12', '/tab/12?playlist=3', '/tab/12/revisions']
			]),
			'/api/tabs/12/file',
			'/s/token/file'
		];
		expect(everything.filter(changes('/api/tabs/12/revisions', 'POST')!)).toEqual(shown);
		expect(everything.filter(changes('/api/tabs/12/revisions/2', 'DELETE')!)).toEqual(shown);
	});

	it('is My tabs and the tabs opened from it for a change of a playlist', () => {
		const lists = ['/api/playlists', '/api/playlists?tab=1'];
		const shown = withData(['/my', '/tab/12?playlist=3', '/tab/1?playlist=3']);
		for (const [method, path] of [
			['PATCH', '/api/playlists/3'],
			['DELETE', '/api/playlists/3'],
			['POST', '/api/playlists/3/tabs'],
			['PATCH', '/api/playlists/3/tabs/12'],
			['DELETE', '/api/playlists/3/tabs/12']
		]) {
			expect(everything.filter(changes(path, method)!), path).toEqual([...shown, ...lists]);
		}
		expect(everything.filter(changes('/api/playlists', 'POST')!)).toEqual([
			...withData(['/my']),
			...lists
		]);
	});

	it('is the library by when a tab was opened, for a tab opened', () => {
		expect(everything.filter(changes('/api/history', 'POST')!)).toEqual(
			withData(['/?q=ode&sort=opened'])
		);
	});

	it('is nothing for another request', () => {
		expect(changes('/api/preferences/player', 'GET')).toBeNull();
		expect(changes('/api/tabs/12/state', 'GET')).toBeNull();
		expect(changes('/api/tabs/12/draft', 'PUT')).toBeNull();
		expect(changes('/api/tabs/12/draft', 'DELETE')).toBeNull();
		expect(changes('/api/import-folder', 'POST')).toBeNull();
		expect(
			changedBy(new URL('https://elsewhere.example/api/preferences/player'), 'PATCH', ORIGIN)
		).toBeNull();
	});
});
