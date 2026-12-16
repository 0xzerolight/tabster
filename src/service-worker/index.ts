// The service worker: the app keeps working without a connection to the
// server, for the pages and tabs opened on this device. The rules are in
// #lib/offline/strategy.ts; this file applies them to the Cache API.
//
// Caches: `build-<version>` holds this version's build files, font, SoundFont
// and icons (stored at install); `pages-<version>` the HTML and page data,
// which belong to the build that rendered them; `data` the API's answers and
// tab files, and `media` full copies of attached audio files that played,
// both kept across versions. Writes are never queued: offline, they fail.

import { self } from '$app/service-worker';
import { version } from '$app/env';
import { assets, immutable } from '$app/manifest';
import {
	cacheKey,
	networkFirst,
	offlinePage,
	pageDataUrl,
	precacheList,
	rangeResponse,
	strategyFor
} from '#lib/offline/strategy.js';
import type { ServiceWorkerRequest, ServiceWorkerNotice } from '#lib/offline/messages.js';

const BUILD = `build-${version}`;
const PAGES = `pages-${version}`;
const DATA = 'data';
const MEDIA = 'media';

self.addEventListener('install', (event) => {
	event.waitUntil(
		caches.open(BUILD).then((cache) => cache.addAll(precacheList(immutable, assets)))
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		(async () => {
			for (const name of await caches.keys()) {
				if (/^(build|pages)-/.test(name) && name !== BUILD && name !== PAGES) {
					await caches.delete(name);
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
	switch (strategyFor(url, request.method, self.location.origin)) {
		case 'immutable':
		case 'static':
			event.respondWith(cacheFirst(request));
			break;
		case 'network':
			event.respondWith(fromNetwork(request, url));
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
});

async function cacheFirst(request: Request): Promise<Response> {
	const cache = await caches.open(BUILD);
	const stored = await cache.match(request);
	if (stored) return stored;
	const response = await fetch(request);
	if (response.status === 200) await cache.put(request, response.clone());
	return response;
}

/** Pages and their data go with this version's build; the API's answers do not. */
const storeFor = (url: URL) =>
	url.pathname.startsWith('/api/') || /^\/s\/[^/]+\/file$/.test(url.pathname) ? DATA : PAGES;

async function fromNetwork(request: Request, url: URL): Promise<Response> {
	const key = cacheKey(url);
	const cache = await caches.open(storeFor(url));
	try {
		const { response, from } = await networkFirst({
			fetch: () => fetch(request),
			read: () => cache.match(key),
			write: (response) => cache.put(key, response)
		});
		notify(from === 'network');
		return response;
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
 * Attached audio: the network (with the browser's Range requests) while it
 * answers, and the first time a file plays a full copy is stored in the
 * background; offline, Range requests are answered from that copy.
 */
async function media(event: FetchEvent, url: URL): Promise<Response> {
	const key = cacheKey(url);
	const cache = await caches.open(MEDIA);
	try {
		const response = await fetch(event.request);
		notify(true);
		if (response.ok && !storing.has(key) && !(await cache.match(key))) {
			storing.add(key);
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
		const stored = await cache.match(key);
		if (!stored) return Response.error();
		return rangeResponse(
			await stored.blob(),
			event.request.headers.get('range'),
			stored.headers.get('content-type') ?? 'application/octet-stream'
		);
	}
}

/** Stores pages and data fetched past the worker; a page's data too, for moving to it within the app. */
async function keep(urls: string[]): Promise<void> {
	for (const href of urls) {
		const url = new URL(href, self.location.origin);
		if (strategyFor(url, 'GET', self.location.origin) !== 'network') continue;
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

/** Whether the server answered, told to the pages when it changes. */
let reachable = true;

function notify(answered: boolean): void {
	if (answered === reachable) return;
	reachable = answered;
	const notice: ServiceWorkerNotice = { type: 'reachable', value: answered };
	void self.clients
		.matchAll({ type: 'window' })
		.then((clients) => clients.forEach((client) => client.postMessage(notice)));
}
