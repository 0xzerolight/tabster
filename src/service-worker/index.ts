// The service worker: the app keeps working without a connection to the
// server, for the pages and tabs opened on this device. The rules are in
// #lib/offline/strategy.ts; this file applies them to the Cache API.
//
// Caches: `build-<version>` holds this version's build files, font and icons
// (stored at install); `pages-<version>` the HTML and page data, which belong
// to the build that rendered them (a new version asks for the stored pages
// again, and older caches go once it has them all); `sounds` the files of
// Tabster's sounds, each stored when a song first needs it (an update brings a
// changed SoundFont at install) and kept while its name stays; `data` the
// API's answers and tab files, and `media` full copies of attached audio files
// that played, both kept across versions. Writes are never queued: offline, they fail.
// Deleting a tab, an attached audio or a share drops the copies it made stale.

import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import {
	cacheKey,
	networkFirst,
	offlinePage,
	olderCaches,
	pageDataUrl,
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
	type Removal
} from '#lib/offline/strategy.js';
import type { ServiceWorkerRequest, ServiceWorkerNotice } from '#lib/offline/messages.js';
import { SOUND_FILES } from '#lib/player/sound-files.js';
import { SOUNDFONT } from '#lib/player/sound-set.js';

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
			await renewSoundFont();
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
			// The page that installed the worker is served by it from now on.
			await self.clients.claim();
		})()
	);
});

self.addEventListener('fetch', (event) => {
	const request = event.request;
	const url = new URL(request.url);
	const removal = removalFor(url, request.method, self.location.origin);
	if (removal) {
		event.respondWith(remove(request, removal));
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
	// A page opened from its stored copy was not there yet when the pages were told.
	if (message?.type === 'reachable') event.source?.postMessage(serverNotice());
});

/** Stores this version's copies of the pages older versions stored and it has none of. */
async function renewPages(): Promise<void> {
	const pages = await caches.open(PAGES);
	for (const name of olderCaches(await caches.keys(), PAGES)) {
		const older = await caches.open(name);
		const missing: string[] = [];
		for (const { url } of await older.keys()) {
			if (!(await pages.match(url))) missing.push(url);
		}
		await renew(missing, {
			fetch: (url) => fetch(url),
			write: (url, response) => pages.put(url, response),
			drop: (url) => older.delete(url)
		});
	}
}

/**
 * Brings this version's SoundFont where tabs played with an older one, which
 * goes with its version. A first visit does not wait for its tens of
 * megabytes: the first tab opened stores it.
 */
async function renewSoundFont(): Promise<void> {
	const sounds = await caches.open(SOUNDS);
	const stored = (await sounds.keys()).map(({ url }) => new URL(url).pathname);
	const anyVersion = SOUNDFONT.slice(0, SOUNDFONT.lastIndexOf('-') + 1);
	if (stored.includes(SOUNDFONT) || !stored.some((path) => path.startsWith(anyVersion))) return;
	await sounds.add(SOUNDFONT).catch(() => {});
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
			const [old, copy] = [await older.match(url), await pages.match(url)];
			if (!old) continue;
			if (!copy) {
				left++;
				continue;
			}
			// Opened again while this version waited to take over: the server was of
			// this version by then, and so is the page.
			if (sentAfter(old, copy)) await pages.put(url, old).catch(() => {});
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

/**
 * The copy of a page an older version stored. Its data is not used: this
 * version's code may not read it, and moving within the app then loads the page.
 */
async function olderCopy(url: URL): Promise<Response | undefined> {
	if (!pageDataUrl(url)) return undefined;
	for (const name of olderCaches(await caches.keys(), PAGES)) {
		const stored = await (await caches.open(name)).match(cacheKey(url));
		if (stored) return stored;
	}
	return undefined;
}

/** The time the network has to answer where a stored copy could. */
const limit = () => new Promise<void>((resolve) => setTimeout(resolve, PATIENCE));

/** Tells the pages whether Tabster answered, now or after a stored copy did. */
function heard(event: FetchEvent, { reachable, late }: Answer): void {
	notify(reachable);
	if (late) event.waitUntil(late.then((response) => response && notify(true)));
}

async function fromNetwork(event: FetchEvent, url: URL): Promise<Response> {
	const request = event.request;
	const key = cacheKey(url);
	const cache = await caches.open(storeFor(url));
	try {
		const answer = await networkFirst({
			fetch: () => fetch(request),
			read: async () => (await cache.match(key)) ?? (await olderCopy(url)),
			write: (response) => cache.put(key, response),
			limit
		});
		heard(event, answer);
		if (answer.reachable && answer.response.ok) {
			event.waitUntil((renewing ??= renewPages().then(dropOlder)));
		}
		return answer.response;
	} catch {
		notify(false);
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
		const answer = await networkFirst({ fetch: () => fetch(event.request), read, limit });
		heard(event, answer);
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
		notify(false);
		return Response.error();
	}
}

/**
 * Sends a delete the stored copies depend on (a tab, an attached audio, a
 * share); once the server has done it, drops every copy it made stale before
 * the page hears back, so nothing deleted opens offline and a reused id never
 * gets the old copy.
 */
async function remove(request: Request, removal: Removal): Promise<Response> {
	const response = await fetch(request);
	if (response.ok) await forget(removal);
	return response;
}

async function forget(removal: Removal): Promise<void> {
	const token = await storedShareToken(removal.tab);
	const pages = (await caches.keys()).filter((name) => name.startsWith('pages-'));
	for (const name of [DATA, MEDIA, ...pages]) {
		const cache = await caches.open(name);
		for (const key of await cache.keys()) {
			if (staleAfter(removal, new URL(key.url).pathname, token)) await cache.delete(key);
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
 * for moving to it within the app.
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
		const data = pageDataUrl(url);
		for (const each of data ? [url, data] : [url]) {
			try {
				const response = await fetch(each, { credentials: 'same-origin' });
				if (response.status === 200) {
					await (await caches.open(storeFor(each))).put(cacheKey(each), response);
				}
			} catch {
				// Offline already: nothing to keep.
			}
		}
	}
}

/** Whether the server answered last. */
let reachable = true;

/**
 * Tells the pages whether the server answered: that it does once, when it does
 * again; that it does not every time, for a page opened since the last time.
 */
function notify(answered: boolean): void {
	if (answered && reachable) return;
	reachable = answered;
	const notice = serverNotice();
	void self.clients
		.matchAll({ type: 'window' })
		.then((clients) => clients.forEach((client) => client.postMessage(notice)));
}

const serverNotice = (): ServiceWorkerNotice => ({ type: 'reachable', value: reachable });
