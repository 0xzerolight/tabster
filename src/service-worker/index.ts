// The service worker: the app keeps working without a connection to the
// server, for the pages and tabs opened on this device. The rules are in
// #lib/offline/strategy.ts; this file applies them to the Cache API.
//
// Caches: `build-<version>` holds this version's build files, font and icons
// (stored at install); `pages-<version>` the HTML and page data, which belong
// to the build that rendered them (a new version asks for the stored pages
// again, and older caches go once it has them all); `sounds` the files of
// Tabster's sounds, each stored when a song first needs it (an update brings the
// changed ones at install) and kept while its name stays; `data` the API's
// answers and tab files, and `media` full copies of attached audio files that
// played, both kept across versions. Writes are never queued: offline, they fail.
// Deleting a tab, an attached audio or a share drops the copies it made stale,
// and so does the server's answer that one of them is no longer there; a change
// the server took has the copies it shows in asked for again.

import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import {
	anyQuery,
	cacheKey,
	changedBy,
	gone,
	goneWith,
	holdsCopies,
	networkFirst,
	offlinePage,
	olderCaches,
	outdated,
	pageDataUrl,
	pageOf,
	PATIENCE,
	precacheList,
	rangeResponse,
	removalFor,
	renew,
	replaced,
	sentAfter,
	sharePath,
	staleAfter,
	strategyFor,
	type Answer,
	type NetworkFirst,
	type Removal,
	type Renewal
} from '#lib/offline/strategy.js';
import { unreachable } from '#lib/offline/unreachable.js';
import type {
	PageNotice,
	ServiceWorkerNotice,
	ServiceWorkerRequest
} from '#lib/offline/messages.js';
import { EVERY_SONG, SOUND_FILES } from '#lib/player/sound-files.js';

const BUILD = `build-${version}`;
const PAGES = `pages-${version}`;
const SOUNDS = 'sounds';
const DATA = 'data';
const MEDIA = 'media';

self.addEventListener('install', (event) => {
	event.waitUntil(
		(async () => {
			await (await caches.open(BUILD)).addAll(precacheList(immutable, assets));
			// While the server answers: the app may next be opened away from it.
			await renewPages();
			await renewSounds();
		})()
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			if (await dropOlder()) {
				const sounds = await caches.open(SOUNDS);
				for (const request of await sounds.keys()) {
					if (!SOUND_FILES.includes(new URL(request.url).pathname)) await sounds.delete(request);
				}
			}
			// An earlier version may have stored what is no longer answered from a copy (drafts).
			await drop((stored) => strategyFor(stored, 'GET', self.location.origin) === 'pass');
			// The page that installed the worker is served by it from now on.
			await self.clients.claim();
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	const url = new URL(request.url);
	const removal = removalFor(url, request.method, self.location.origin);
	const changed = changedBy(url, request.method, self.location.origin);
	if (removal || changed) {
		event.respondWith(save(event, removal, changed));
		return;
	}
	if (request.method === 'HEAD' && url.origin === self.location.origin) {
		event.respondWith(ask(request));
		return;
	}
	switch (strategyFor(url, request.method, self.location.origin)) {
		case 'immutable':
		case 'static':
			event.respondWith(cacheFirst(BUILD, request, (stored) => event.waitUntil(stored)));
			break;
		case 'sounds':
			event.respondWith(cacheFirst(SOUNDS, request, (stored) => event.waitUntil(stored)));
			break;
		case 'network':
			event.respondWith(fromNetwork(event, url));
			break;
		case 'media':
			event.respondWith(media(event, url));
			break;
	}
});

self.addEventListener('message', (event) => {
	const message = event.data as ServiceWorkerRequest;
	// A page loaded before the worker took control (or moved within the app)
	// hands over what it fetched, so it opens offline too.
	if (message?.type === 'keep') event.waitUntil(keep(message.urls));
	// The new tabs came after the answer to the request for them.
	if (message?.type === 'imported') {
		const { origin } = self.location;
		event.waitUntil(renewChanged(changedBy(new URL('/api/tabs', origin), 'POST', origin)!));
	}
	// A page opened from its stored copy was not there yet when the pages were told.
	if (message?.type === 'reachable') {
		const { source } = event;
		if (source instanceof Client) said.get(source.id)?.forEach((it) => source.postMessage(it));
		// After that: a page opened from its copy loads it again if the server is back.
		source?.postMessage(serverNotice());
	}
});

/** Stores this version's copies of the pages older versions stored and it has none of. */
async function renewPages(): Promise<void> {
	const pages = await caches.open(PAGES);
	for (const name of olderCaches(await caches.keys(), PAGES)) {
		const older = await caches.open(name);
		// An older version may have written its keys in another way.
		const missing = new Set<string>();
		for (const { url } of await older.keys()) {
			const key = cacheKey(new URL(url));
			if (!(await pages.match(key))) missing.add(key);
		}
		await renew([...missing], renewal);
	}
}

/** How stored copies are asked for again. */
const renewal: Renewal = {
	fetch: (url) => fetch(url),
	write: async (url, response) => (await caches.open(storeFor(new URL(url)))).put(url, response),
	drop: (url) => forgetAt(new URL(url))
};

/**
 * Brings this version's files of sounds where tabs played with older ones,
 * which go with their version, and one every song has come to need since. A
 * first visit does not wait for their tens of megabytes: the first tab that
 * needs one stores it.
 */
async function renewSounds(): Promise<void> {
	const sounds = await caches.open(SOUNDS);
	const stored = (await sounds.keys()).map(({ url }) => new URL(url).pathname);
	for (const file of SOUND_FILES) {
		const anyVersion = EVERY_SONG.includes(file) ? '' : file.slice(0, file.lastIndexOf('-') + 1);
		if (stored.includes(file) || !stored.some((path) => path.startsWith(anyVersion))) continue;
		await sounds.add(file).catch(() => {});
	}
}

/**
 * Drops the pages of older versions this one has a copy of, and the older
 * builds once no page needs them: true when nothing older is left.
 */
async function dropOlder(): Promise<boolean> {
	const pages = await caches.open(PAGES);
	for (const name of olderCaches(await caches.keys(), PAGES)) {
		const older = await caches.open(name);
		let left = 0;
		for (const { url } of await older.keys()) {
			const key = cacheKey(new URL(url));
			const [old, copy] = [await older.match(url), await pages.match(key)];
			if (!old) continue;
			if (!copy) {
				left++;
				continue;
			}
			// Opened again while this version waited to take over: the server was of
			// this version by then, and so is the page.
			if (sentAfter(old, copy)) await pages.put(key, old).catch(() => {});
			await older.delete(url);
		}
		if (left === 0) await caches.delete(name);
	}
	const names = await caches.keys();
	if (olderCaches(names, PAGES).length > 0) return false;
	for (const name of olderCaches(names, BUILD)) await caches.delete(name);
	return true;
}

/** Renews what older versions left, once per start, when a request shows the server is there. */
let renewing: Promise<unknown> | undefined;

/**
 * The stored copy (a build file may be an older version's, for a page kept
 * from it), else the network's answer. That one goes to the page at once:
 * `background` gets the write of its copy, which ends with the download and may
 * fail (the browser's storage is full) without harm to the answer.
 */
async function cacheFirst(
	name: string,
	request: Request,
	background: (write: Promise<void>) => void
): Promise<Response> {
	const cache = await caches.open(name);
	const stored = (await cache.match(request)) ?? (await caches.match(request));
	if (stored) return stored;
	const response = await fetch(request);
	if (response.status === 200) background(cache.put(request, response.clone()).catch(() => {}));
	return response;
}

/** Pages and their data go with this version's build; the API's answers do not. */
const storeFor = (url: URL) =>
	url.pathname.startsWith('/api/') || /^\/s\/[^/]+\/file$/.test(url.pathname) ? DATA : PAGES;

/** The copy of what is at an address; for a tab's page the newest one opened from elsewhere will do. */
async function copyIn(cache: Cache, url: URL): Promise<Response | undefined> {
	const key = cacheKey(url);
	const own = await cache.match(key);
	if (own || !anyQuery(url)) return own;
	return (await cache.matchAll(key, { ignoreSearch: true })).at(-1);
}

/**
 * The copy of a page an older version stored. Its data is not used: this
 * version's code may not read it, and moving within the app then loads the page.
 */
async function olderCopy(url: URL): Promise<Response | undefined> {
	if (!pageDataUrl(url)) return undefined;
	for (const name of olderCaches(await caches.keys(), PAGES)) {
		const stored = await copyIn(await caches.open(name), url);
		if (stored) return stored;
	}
	return undefined;
}

/**
 * When a request last had no answer within `PATIENCE`. For `SILENCE` after it
 * the next ones do not wait that long again, one after another, where a copy is
 * stored; they are sent all the same.
 */
let ranOut = -Infinity;
const SILENCE = 15_000;

/** A request over the network, and the time it has to answer where a stored copy could. */
function timed(request: Request): Pick<NetworkFirst, 'fetch' | 'limit'> {
	let over = false;
	return {
		fetch: () => fetch(request).finally(() => (over = true)),
		limit: () =>
			new Promise((resolve) => {
				if (Date.now() - ranOut < SILENCE) return resolve();
				setTimeout(() => {
					if (!over) ranOut = Date.now();
					resolve();
				}, PATIENCE);
			})
	};
}

/**
 * Acts on an answer, and on the late one behind a stored copy: tells the pages
 * whether Tabster answered, and drops the copies of what it says is gone.
 */
async function heard(event: FetchEvent, url: URL, answer: Answer): Promise<void> {
	const { response, reachable, late } = answer;
	await notify(reachable);
	if (reachable && gone(response)) await forgetAt(url);
	if (!late) return;
	const judged = pageFromCopy(event, url, response.clone(), late);
	event.waitUntil(
		judged.then(async (response) => {
			if (!response) return;
			await notify(true);
			if (gone(response)) await forgetAt(url);
		})
	);
}

/**
 * Tells a page that it was opened from its stored `copy`, and once the `late`
 * answer came, which it gives, whether that is another page. It hears this before
 * it hears that Tabster is back, and would load what is still a copy again.
 */
async function pageFromCopy(
	event: FetchEvent,
	url: URL,
	copy: Response,
	late: Promise<Response | null>
): Promise<Response | null> {
	const page = pageOf(url);
	if (!page) return late;
	const tell = (type: PageNotice['type']) =>
		say(event.resultingClientId || event.clientId, { type, page: cacheKey(page) });
	await tell('copy');
	const response = await late;
	if (!response) return null;
	const stored = await (await caches.open(PAGES)).match(cacheKey(url));
	await tell((await outdated(copy, response, stored)) ? 'outdated' : 'answered');
	return response;
}

async function fromNetwork(event: FetchEvent, url: URL): Promise<Response> {
	const request = event.request;
	const key = cacheKey(url);
	const cache = await caches.open(storeFor(url));
	try {
		const answer = await networkFirst({
			...timed(request),
			read: async () => (await copyIn(cache, url)) ?? (await olderCopy(url)),
			write: (response) => cache.put(key, response)
		});
		await heard(event, url, answer);
		if (answer.reachable && answer.response.ok) {
			event.waitUntil((renewing ??= renewPages().then(dropOlder)));
			event.waitUntil(renewCopies(url));
		}
		return answer.response;
	} catch {
		await notify(false);
		if (request.mode === 'navigate') {
			return new Response(offlinePage(url.pathname + url.search), {
				headers: { 'content-type': 'text/html; charset=utf-8' }
			});
		}
		return Response.error();
	}
}

/** Full copies of audio files being stored, so one download runs at a time per file. */
const storing = new Set<string>();

/**
 * Attached audio: the network (with the browser's Range requests) while the
 * server answers, and the first time a file plays a full copy is stored in the
 * background, in place of the copy of another file under the same address;
 * offline, Range requests are answered from that copy.
 */
async function media(event: FetchEvent, url: URL): Promise<Response> {
	const key = cacheKey(url);
	const cache = await caches.open(MEDIA);
	const read = async () => {
		const stored = await cache.match(key);
		if (!stored) return undefined;
		return rangeResponse(
			await stored.blob(),
			event.request.headers.get('range'),
			stored.headers.get('content-type') ?? 'application/octet-stream'
		);
	};
	try {
		const answer = await networkFirst({ ...timed(event.request), read });
		await heard(event, url, answer);
		const { response, reachable } = answer;
		const stored = reachable ? await cache.match(key) : undefined;
		if (reachable && response.ok && !storing.has(key) && (!stored || replaced(stored, response))) {
			storing.add(key);
			// Never to be played again, even where the new file cannot be stored.
			if (stored) await cache.delete(key);
			event.waitUntil(
				fetch(key)
					.then((whole) => (whole.status === 200 ? cache.put(key, whole) : undefined))
					.catch(() => {})
					.finally(() => storing.delete(key))
			);
		}
		return response;
	} catch {
		await notify(false);
		return Response.error();
	}
}

/**
 * Sends a change the stored copies depend on. Once the server has taken it, every
 * copy that what it removed (a tab, an attached audio, a share) made stale is
 * dropped before the page hears back, so nothing deleted opens offline and a
 * reused id never gets the old copy; the copies the change shows in are renewed.
 * Any answer of Tabster's tells the pages that it is there.
 */
async function save(
	event: FetchEvent,
	removal: Removal | null,
	changed: ((stored: URL) => boolean) | null
): Promise<Response> {
	const response = await fetch(event.request);
	if (response.ok) {
		if (removal) await forget(removal);
		if (changed) event.waitUntil(renewChanged(changed));
	}
	if (!unreachable(response.status)) await notify(true);
	return response;
}

/** The stored copies that were changed since they were last asked for. */
const outOfDate = new Set<string>();
/** Asks for them; one that is changed meanwhile is asked for once more. */
let refreshing: Promise<void> | undefined;

async function renewChanged(changed: (stored: URL) => boolean): Promise<void> {
	for (const name of [PAGES, DATA]) {
		for (const { url } of await (await caches.open(name)).keys()) {
			if (changed(new URL(url))) outOfDate.add(url);
		}
	}
	if (outOfDate.size) await (refreshing ??= refresh());
}

async function refresh(): Promise<void> {
	try {
		while (outOfDate.size) {
			const urls = [...outOfDate];
			outOfDate.clear();
			await renew(urls, {
				...renewal,
				// One dropped while it was asked for (its tab was deleted) stays dropped.
				write: async (url, response) => {
					const cache = await caches.open(storeFor(new URL(url)));
					if (await cache.match(url)) await cache.put(url, response);
				}
			});
		}
	} finally {
		refreshing = undefined;
	}
}

/** Drops the stored copies at an address where Tabster has nothing, and of all that is gone with it. */
async function forgetAt(url: URL): Promise<void> {
	const removal = goneWith(url.pathname);
	if (removal) return forget(removal);
	const data = pageDataUrl(url);
	const keys = (data ? [url, data] : [url]).map(cacheKey);
	await drop((stored) => keys.includes(stored.href));
}

async function forget(removal: Removal): Promise<void> {
	const token = 'tab' in removal ? await storedShareToken(removal.tab) : null;
	await drop((stored) => staleAfter(removal, stored.pathname, token));
}

/** Drops the stored copies of pages, data and audio whose address is `stale`. */
async function drop(stale: (stored: URL) => boolean): Promise<void> {
	for (const name of (await caches.keys()).filter(holdsCopies)) {
		const cache = await caches.open(name);
		for (const key of await cache.keys()) {
			if (stale(new URL(key.url))) await cache.delete(key);
		}
	}
}

/** The tab's share token, from its stored share link (`{ token }`): it names the share's pages. */
async function storedShareToken(tab: number): Promise<string | null> {
	const url = new URL(sharePath(tab), self.location.origin);
	const stored = await (await caches.open(DATA)).match(cacheKey(url));
	return stored ? ((await stored.json()) as { token: string }).token : null;
}

/**
 * Stores pages, data and sounds fetched past the worker; a page's data too,
 * for moving to it within the app, unless moving to it stored that already.
 */
async function keep(urls: string[]): Promise<void> {
	for (const href of urls) {
		const url = new URL(href, self.location.origin);
		const strategy = strategyFor(url, 'GET', self.location.origin);
		if (strategy === 'sounds') {
			let stored: Promise<void> | undefined;
			await cacheFirst(SOUNDS, new Request(url), (write) => {
				stored = write;
			}).catch(() => {});
			await stored;
		}
		if (strategy !== 'network') continue;
		// The data of a page that is gone comes as a good answer that holds the error.
		if (!(await store(url))) continue;
		const data = pageDataUrl(url);
		if (data && !(await (await caches.open(PAGES)).match(cacheKey(data)))) await store(data);
		await renewCopies(url);
	}
}

/** Fetches what is at an address and stores it; false when Tabster no longer has it. */
async function store(url: URL): Promise<boolean> {
	try {
		const response = await fetch(url, { credentials: 'same-origin' });
		if (response.status === 200) {
			await (await caches.open(storeFor(url))).put(cacheKey(url), response);
		} else if (gone(response)) {
			await forgetAt(url);
			return false;
		}
	} catch {
		// Offline already: nothing to keep.
	}
	return true;
}

/**
 * Once the server has sent a page's `data` anew, stores the page itself again
 * where a copy of it is stored, which would show it as it was before; a tab's
 * from every place it was opened from.
 */
async function renewCopies(data: URL): Promise<void> {
	const page = pageOf(data);
	if (!page || page.pathname === data.pathname) return;
	const pages = await caches.open(PAGES);
	for (const { url } of await pages.keys(cacheKey(page), { ignoreSearch: anyQuery(page) })) {
		await store(new URL(url));
	}
}

/** Whether the server answered last. */
let reachable = true;

/** A page asks whether the server is back (connection.svelte.ts): what it asks for next comes from there. */
async function ask(request: Request): Promise<Response> {
	const response = await fetch(request);
	if (!unreachable(response.status)) {
		reachable = true;
		ranOut = -Infinity;
	}
	return response;
}

/**
 * Tells the pages whether the server answered: that it does once, when it does
 * again; that it does not every time, for a page opened since the last time.
 */
async function notify(answered: boolean): Promise<void> {
	if (answered) ranOut = -Infinity;
	if (answered && reachable) return;
	reachable = answered;
	const notice = serverNotice();
	const clients = await self.clients.matchAll({ type: 'window' });
	clients.forEach((client) => client.postMessage(notice));
}

const serverNotice = (): ServiceWorkerNotice => ({ type: 'reachable', value: reachable });

/** What was last said of each page of each client: one still opening asks for it when it listens. */
const said = new Map<string, PageNotice[]>();

async function say(client: string, notice: PageNotice): Promise<void> {
	const others = (said.get(client) ?? []).filter(({ page }) => page !== notice.page);
	said.set(client, [...others, notice]);
	(await self.clients.get(client))?.postMessage(notice);
}
