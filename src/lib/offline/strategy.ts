// The service worker's rules (src/service-worker/index.ts), kept here as
// plain functions so they can be tested: what it caches, under which key,
// and how it answers.
//
// - Hashed build files (`/_app/immutable/…`) never change: cache first,
//   stored when the worker installs.
// - alphaTab's font, the icons and the manifest: cache first, stored at
//   install, renewed with each version of the app.
// - Tabster's sounds: cache first and kept across versions until a file's
//   name (its content) changes; stored the first time a song needs one, so
//   that offline use does not wait for the SoundFont's tens of megabytes.
// - Pages and data (the HTML, SvelteKit's `__data.json`, GETs under `/api/`,
//   a tab's file): the network first; the copy from the last visit only when
//   the network fails or does not answer within `PATIENCE`, or a proxy answers
//   for a stopped server. A new version of the app asks for the stored
//   pages again, since each belongs to the build that rendered it; one it could
//   not get stays, with the old build, until it can. A page's data sent anew has its stored copies renewed too. A page opened
//   from its copy loads itself again when the late answer is another page, and
//   its data once the server is back where no answer came.
// - Attached audio files: the network first; a full copy is stored the first
//   time one plays (and again when another file took its address), and offline
//   the browser's Range requests are answered from that copy.
// - Everything else (writes, other sites, the folder import's progress, the
//   backup, the editor's drafts, the app's version check) passes through
//   untouched; a delete of a tab, an attached audio or a share drops the stored
//   copies it made stale, and so does Tabster's word that one of them is no
//   longer there. The stored copies a change shows in are asked for again once
//   the server has taken it (the player's settings are in every tab's, the
//   theme in every page, a tab's title in every list, a new tab in the
//   library), also when the page that made the change has closed since.

import { unreachable } from './unreachable';

export type Strategy = 'immutable' | 'static' | 'sounds' | 'network' | 'media' | 'pass';

/**
 * alphaTab's font, without which no tab is drawn. Named here: the build copies
 * it into `static/` too late for SvelteKit's list of the files there, which has
 * it only where an earlier build left it.
 */
const FONT_FILES = ['/font/Bravura.woff2', '/font/Bravura.woff'];

/** The other static files (under `static/`) the app needs offline. */
const STATIC_FILES = [/^\/icons\/[\w.-]+\.(png|svg)$/, /^\/manifest\.webmanifest$/];

/** Attached audio files: the owner's and a shared page's. */
const MEDIA = [/^\/api\/tabs\/\d+\/audio\/\d+\/file$/, /^\/s\/[^/]+\/audio\/\d+$/];

/**
 * Requests that must always reach the server: the backup would be stored
 * whole, and an old copy of a draft, edited, would be saved over the newer one.
 */
const LIVE = [
	/^\/api\/tabs\/\d+\/draft$/,
	/^\/api\/import-folder$/,
	/^\/api\/backup$/,
	/^\/_app\/version\.json$/,
	/^\/healthz$/
];

/** How the worker answers a request; `origin` is the app's own. */
export function strategyFor(url: URL, method: string, origin: string): Strategy {
	if (method !== 'GET' || url.origin !== origin) return 'pass';
	const path = url.pathname;
	if (path.startsWith('/_app/immutable/')) return 'immutable';
	if (FONT_FILES.includes(path) || STATIC_FILES.some((pattern) => pattern.test(path))) {
		return 'static';
	}
	// Another version's too: a page kept from that version still asks for them.
	if (/^\/sounds\/[\w-]+\.sf3$/.test(path)) return 'sounds';
	// Not worth storing: the credits.
	if (path.startsWith('/sounds/')) return 'pass';
	if (MEDIA.some((pattern) => pattern.test(path))) return 'media';
	if (LIVE.some((pattern) => pattern.test(path))) return 'pass';
	if (path.startsWith('/_app/')) return 'pass';
	return 'network';
}

/** A tab's page and its data. */
const TAB_PAGE = /^\/tab\/(\d+)(?:\/__data\.json)?$/;

/** The tuner's page and its data. */
const TUNER_PAGE = /^\/tuner(\/__data\.json)?$/;

/**
 * The key a response is stored under: the URL without SvelteKit's
 * `x-sveltekit-*` parameters (which say which data a client already has),
 * without its fragment and what only the browser reads from a tab's address
 * (`?bar=`, `?edit`) or the tuner's (its tuning), its query written one way
 * (`a%20b` and `a+b` alike), so every visit to a page or its data shares one
 * copy.
 */
export function cacheKey(url: URL): string {
	const key = new URL(url);
	key.hash = '';
	const params = new URLSearchParams(key.search);
	for (const name of [...params.keys()]) {
		if (name.startsWith('x-sveltekit-')) params.delete(name);
	}
	if (TAB_PAGE.test(key.pathname)) {
		params.delete('bar');
		params.delete('edit');
	}
	key.search = TUNER_PAGE.test(key.pathname) ? '' : params.toString();
	return key.href;
}

/**
 * Whether a stored copy of the page under another query stands in for it: a
 * tab opened from a playlist (`?playlist=`) is the one the library opens.
 */
export const anyQuery = (page: URL): boolean =>
	TAB_PAGE.test(page.pathname) && pageDataUrl(page) !== null;

/**
 * The URL of SvelteKit's data for a page (what moving to it within the app
 * fetches), stored beside the page; null for anything that is not a page.
 */
export function pageDataUrl(url: URL): URL | null {
	const path = url.pathname;
	if (
		path.startsWith('/api/') ||
		path.endsWith('/__data.json') ||
		/^\/s\/[^/]+\/file$/.test(path) ||
		strategyFor(url, 'GET', url.origin) !== 'network'
	) {
		return null;
	}
	const data = new URL(url);
	data.hash = '';
	data.pathname = `${path.endsWith('/') ? path : `${path}/`}__data.json`;
	return data;
}

/** The page a request is for: the page itself or its data; null for anything else. */
export function pageOf(url: URL): URL | null {
	const page = new URL(url);
	page.pathname = url.pathname.replace(/\/__data\.json$/, '') || '/';
	return pageDataUrl(page) && page;
}

/**
 * Whether moving from one page to another only searched, filtered or sorted the
 * library: not worth another copy of the page, whose data the move stored.
 * Back to all of it is: that is the page the app starts with.
 */
export function onlySearched(
	from: Readonly<Pick<URL, 'pathname'>> | undefined,
	to: Readonly<Pick<URL, 'pathname' | 'search'>>
): boolean {
	return from?.pathname === '/' && to.pathname === '/' && to.search !== '';
}

/** What the worker stores when it installs: every build file and the static files above. */
export function precacheList(
	immutable: readonly { path: string }[],
	assets: readonly { path: string }[]
): string[] {
	const files = [...immutable, ...assets].map(({ path }) => `/${path.replace(/^\//, '')}`);
	const needed = files.filter(
		(path) =>
			path.startsWith('/_app/immutable/') || STATIC_FILES.some((pattern) => pattern.test(path))
	);
	return [...needed, ...FONT_FILES];
}

/**
 * How long the network has to answer where a stored copy could (milliseconds):
 * away from home, a private address may drop what is sent to it, and the
 * browser would wait for minutes. The worker does not wait again for a while
 * after that (`SILENCE` there).
 */
export const PATIENCE = 4000;

export interface NetworkFirst {
	/** The request over the network; rejects when the network fails. */
	fetch(): Promise<Response>;
	/** The stored copy, if any. */
	read(): Promise<Response | undefined>;
	/** Stores a copy of a good answer; without it none is stored. */
	write?(response: Response): Promise<void>;
	/** Resolves when the network has had its time (`PATIENCE`). */
	limit(): Promise<void>;
}

export interface Answer {
	response: Response;
	from: 'network' | 'cache';
	/** Whether Tabster itself answered. */
	reachable: boolean;
	/** Tabster's answer that came after the stored copy was used, stored by then; null if none came. */
	late?: Promise<Response | null>;
}

/**
 * The network's answer, stored when it is a good one; the stored copy only
 * when the network fails, has had its time, or a proxy answers for a stopped
 * server (an error from Tabster itself is passed on as it is). With no copy
 * the network has all the time it takes, the proxy's answer is passed on, and
 * the network's error thrown.
 */
export async function networkFirst(io: NetworkFirst): Promise<Answer> {
	const store = async (response: Response) => {
		if (io.write && response.status === 200 && response.type !== 'opaque') {
			await io.write(response.clone()).catch(() => {});
		}
		return response;
	};
	const network = io.fetch();
	// A failure is dealt with below, whenever it comes.
	network.catch(() => {});
	const timely = await Promise.race([network.catch(() => null), io.limit()]);
	if (!timely || unreachable(timely.status)) {
		const stored = await io.read();
		if (stored) {
			const late = network.then(
				(response) => (unreachable(response.status) ? null : store(response)),
				() => null
			);
			return { response: stored, from: 'cache', reachable: false, late };
		}
	}
	const response = await network;
	if (unreachable(response.status)) return { response, from: 'network', reachable: false };
	return { response: await store(response), from: 'network', reachable: true };
}

/**
 * Whether a page opened from a stored `copy` (of itself or of its data) is out
 * of date, now that the server's `late` answer came: the page is gone, or what
 * is `stored` for it since reads differently. An answer that was not stored (an
 * error, a full disk) does not count: loading the page again could bring the
 * same copy.
 */
export async function outdated(
	copy: Response,
	late: Response,
	stored: Response | undefined
): Promise<boolean> {
	if (gone(late)) return true;
	if (!stored) return false;
	const [was, now] = [await copy.text(), await stored.text()];
	const json = stored.headers.get('content-type')?.startsWith('application/json');
	return json ? otherData(was, now) : was !== now;
}

/** A page's data as SvelteKit sends it: a part for each layout and the page, `skip` for one not asked for. */
interface PageData {
	nodes?: ({ type: string; data?: unknown } | null)[];
}

/** Whether a part that both answers hold differs. */
function otherData(was: string, now: string): boolean {
	const [old, fresh] = [was, now].map((text) => (JSON.parse(text) as PageData).nodes ?? []);
	return old.some((node, index) => {
		const other = fresh[index];
		if (!node || !other || node.type === 'skip' || other.type === 'skip') return false;
		return node.type !== other.type || JSON.stringify(node.data) !== JSON.stringify(other.data);
	});
}

/**
 * Whether a cache holds copies of what was opened (`pages-<version>`, `data`,
 * `media`), not the app itself or its sounds.
 */
export const holdsCopies = (name: string): boolean => /^(pages-.*|data|media)$/.test(name);

/**
 * The caches of `own`'s kind (`pages-…`, `build-…`) that versions of the app
 * before it left, the newest first. `names` is in the order the caches were
 * made, as the browser lists them: a version that waits to take over comes
 * after `own`, and is not to be touched.
 */
export function olderCaches(names: readonly string[], own: string): string[] {
	const kind = own.slice(0, own.indexOf('-') + 1);
	return names
		.slice(0, names.indexOf(own))
		.filter((name) => name.startsWith(kind))
		.reverse();
}

export interface Renewal {
	/** The request over the network; rejects when the network fails. */
	fetch(url: string): Promise<Response>;
	/** Stores the new copy. */
	write(url: string, response: Response): Promise<void>;
	/** Drops the copies of a page Tabster no longer has. */
	drop(url: string): Promise<unknown>;
}

/** How many stored pages are asked for at a time. */
const RENEWALS = 6;

/**
 * Asks the server for stored pages again, for a new version of the app. What
 * it does not answer with a page or a "no such page" of its own (`gone`) is
 * left as it is, and so is the rest once the server cannot be reached.
 */
export async function renew(urls: readonly string[], io: Renewal): Promise<void> {
	const queue = [...urls];
	const work = async () => {
		for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
			const response = await io.fetch(url).catch(() => null);
			if (!response || unreachable(response.status)) {
				queue.length = 0;
			} else if (response.status === 200) {
				await io.write(url, response).catch(() => {});
			} else if (gone(response)) {
				await io.drop(url);
			}
		}
	};
	await Promise.all(Array.from({ length: RENEWALS }, work));
}

/** Whether the server sent `copy` after `other`. */
export function sentAfter(copy: Response, other: Response): boolean {
	const sent = (response: Response) => Date.parse(response.headers.get('date') ?? '');
	return sent(copy) > sent(other);
}

/**
 * Whether the server now has another file than the stored copy under the same
 * address: their entity tags (a file's content hash) differ. A proxy that
 * rewrites answers may mark a tag weak (`W/`), which says nothing here.
 */
export function replaced(stored: Response, answer: Response): boolean {
	const tag = (response: Response) => response.headers.get('etag')?.replace(/^W\//, '');
	const [old, now] = [tag(stored), tag(answer)];
	return old !== undefined && now !== undefined && old !== now;
}

/**
 * The bytes a Range header asks for (one range; the only kind media elements
 * send): null for the whole file, 'unsatisfiable' for a range outside it.
 */
export function parseRange(
	header: string | null,
	size: number
): { start: number; end: number } | 'unsatisfiable' | null {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match || (match[1] === '' && match[2] === '')) return null;
	let start: number;
	let end: number;
	if (match[1] === '') {
		// The last n bytes.
		const suffix = Number(match[2]);
		if (suffix === 0) return 'unsatisfiable';
		start = Math.max(0, size - suffix);
		end = size - 1;
	} else {
		start = Number(match[1]);
		end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
	}
	if (start >= size || start > end) return 'unsatisfiable';
	return { start, end };
}

/** Answers a Range request (or a plain one) from a stored file's bytes. */
export function rangeResponse(file: Blob, header: string | null, type: string): Response {
	const size = file.size;
	const range = parseRange(header, size);
	if (range === 'unsatisfiable') {
		return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
	}
	const headers = { 'content-type': type, 'accept-ranges': 'bytes' };
	if (!range) {
		return new Response(file, { headers: { ...headers, 'content-length': String(size) } });
	}
	return new Response(file.slice(range.start, range.end + 1), {
		status: 206,
		headers: {
			...headers,
			'content-length': String(range.end - range.start + 1),
			'content-range': `bytes ${range.start}-${range.end}/${size}`
		}
	});
}

/** What a page never opened before says offline. */
export function offlinePage(path: string): string {
	const escaped = path.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Offline · Tabster</title>
<style>body{max-width:32rem;margin:0 auto;padding:2rem 1rem;font:15px/1.45 system-ui,sans-serif}</style>
</head>
<body>
<h1>You are offline</h1>
<p>${escaped} has not been opened on this device before, so it needs a connection to the Tabster server.</p>
<p>Tabs you have opened here still open and play: <a href="/">go to the library</a>.</p>
</body>
</html>`;
}

/** What of a tab only its own page is sent with: its player state and the audio's sync points. */
const TAB_CHANGE = /^\/api\/tabs\/(\d+)\/(?:state|audio\/\d+)$/;

/** What of a tab the pages that list it are sent with too: its details and marks. */
const DETAILS_CHANGE = /^\/api\/tabs\/(\d+)(?:\/favourite|\/learned)?$/;

/** A new revision of a tab, or one deleted: another file, with other tracks. */
const REVISION_CHANGE = /^\/api\/tabs\/(\d+)\/revisions(?:\/\d+)?$/;

/** The playlists, one of them, or its tabs. */
const PLAYLIST_CHANGE = /^\/api\/playlists(?:\/(\d+)(?:\/tabs(?:\/\d+)?)?)?$/;

/** The library, a search of it too, and its data. */
const LIBRARY = /^\/(?:__data\.json)?$/;

/** My tabs (the marks, the playlists, the history, the edited tabs) and its data. */
const MY_TABS = /^\/my(?:\/__data\.json)?$/;

/** A playlist's page and its data. */
const PLAYLIST_PAGE = /^\/playlists\/(\d+)(?:\/__data\.json)?$/;

/** A shared tab's page and its data. */
const SHARED_PAGE = /^\/s\/[^/]+(?:\/__data\.json)?$/;

/** The pages and data that may show any tab's details. */
const LISTS = [LIBRARY, MY_TABS, PLAYLIST_PAGE, SHARED_PAGE];

/** A tab's revisions page and its data. */
const REVISIONS_PAGE = /^\/tab\/(\d+)\/revisions(?:\/__data\.json)?$/;

/** The file of a tab's current revision, for its own page and for a shared tab's. */
const TAB_FILE = /^\/api\/tabs\/(\d+)\/file$/;
const SHARED_FILE = /^\/s\/[^/]+\/file$/;

/** The playlists as the dialogs that add a tab to one list them. */
const PLAYLISTS = '/api/playlists';

/** The playlist a tab's page or data was opened from, which shows the tab's place and neighbours in it; null for any other. */
const openedFrom = (stored: URL): string | null =>
	TAB_PAGE.test(stored.pathname) ? stored.searchParams.get('playlist') : null;

/**
 * Which of the stored pages, data and files no longer read as they did once
 * the server has taken a change; null for a request that changes none.
 */
export function changedBy(
	url: URL,
	method: string,
	origin: string
): ((stored: URL) => boolean) | null {
	if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) || url.origin !== origin) return null;
	switch (url.pathname) {
		// Every page is sent with the theme and the highlight colour.
		case '/api/preferences/appearance':
			return (stored) => pageOf(stored) !== null;
		// The player's settings are every tab's, and each tab's page is sent with them.
		case '/api/preferences/player':
			return ({ pathname }) => TAB_PAGE.test(pathname);
		case '/api/preferences/tuner':
			return ({ pathname }) => TUNER_PAGE.test(pathname);
		// A tab opened: the library shows that only in its order, where that was chosen.
		case '/api/history':
			return ({ pathname, searchParams }) =>
				MY_TABS.test(pathname) || (LIBRARY.test(pathname) && searchParams.get('sort') === 'opened');
		// A new tab.
		case '/api/tabs':
			return ({ pathname }) => LIBRARY.test(pathname) || MY_TABS.test(pathname);
	}
	const list = PLAYLIST_CHANGE.exec(url.pathname);
	if (list) {
		const playlist = list[1];
		return (stored) =>
			MY_TABS.test(stored.pathname) ||
			stored.pathname === PLAYLISTS ||
			(playlist !== undefined &&
				(PLAYLIST_PAGE.exec(stored.pathname)?.[1] ?? openedFrom(stored)) === playlist);
	}
	const own = TAB_CHANGE.exec(url.pathname)?.[1];
	if (own) return ({ pathname }) => TAB_PAGE.exec(pathname)?.[1] === own;
	const revised = REVISION_CHANGE.exec(url.pathname)?.[1];
	const tab = revised ?? DETAILS_CHANGE.exec(url.pathname)?.[1];
	if (!tab) return null;
	const shows = ({ pathname }: URL) =>
		LISTS.some((pattern) => pattern.test(pathname)) ||
		(TAB_PAGE.exec(pathname) ?? REVISIONS_PAGE.exec(pathname))?.[1] === tab;
	if (revised) {
		return (stored) =>
			shows(stored) ||
			TAB_FILE.exec(stored.pathname)?.[1] === tab ||
			SHARED_FILE.test(stored.pathname);
	}
	if (url.pathname === `/api/tabs/${tab}`) {
		// A tab opened from a playlist names its neighbours there, which this tab may
		// be; a deleted one leaves others, and a shorter playlist.
		return (stored) =>
			shows(stored) ||
			openedFrom(stored) !== null ||
			(method === 'DELETE' && stored.pathname === PLAYLISTS);
	}
	return shows;
}

/** What is no longer on the server, which makes stored copies stale. */
export type Removal =
	| { kind: 'tab'; tab: number }
	| { kind: 'audio'; tab: number; audio: number }
	| { kind: 'share'; tab: number }
	/** A share known by its link alone. */
	| { kind: 'link'; token: string };

/** What a request removes on the server: a tab, an attached audio or a share; null for anything else. */
export function removalFor(url: URL, method: string, origin: string): Removal | null {
	if (method !== 'DELETE' || url.origin !== origin) return null;
	const path = url.pathname;
	let match = /^\/api\/tabs\/(\d+)$/.exec(path);
	if (match) return { kind: 'tab', tab: Number(match[1]) };
	match = /^\/api\/tabs\/(\d+)\/audio\/(\d+)$/.exec(path);
	if (match) return { kind: 'audio', tab: Number(match[1]), audio: Number(match[2]) };
	match = /^\/api\/tabs\/(\d+)\/share$/.exec(path);
	if (match) return { kind: 'share', tab: Number(match[1]) };
	return null;
}

/**
 * Whether Tabster says there is no such thing (any more): its pages carry
 * SvelteKit's header, its other answers are JSON. A proxy may answer 404
 * itself while the server behind it is stopped, which says nothing.
 */
export function gone(response: Response): boolean {
	if (response.status !== 404 && response.status !== 410) return false;
	const type = response.headers.get('content-type') ?? '';
	return response.headers.has('x-sveltekit-page') || type.startsWith('application/json');
}

/** What is no longer there when Tabster has nothing at `path`; null for that address alone. */
export function goneWith(path: string): Removal | null {
	let match =
		/^\/tab\/(\d+)(?:\/revisions)?$/.exec(path) ??
		/^\/api\/tabs\/(\d+)(?:\/file|\/state)?$/.exec(path);
	if (match) return { kind: 'tab', tab: Number(match[1]) };
	match = /^\/api\/tabs\/(\d+)\/audio\/(\d+)(?:\/file)?$/.exec(path);
	if (match) return { kind: 'audio', tab: Number(match[1]), audio: Number(match[2]) };
	match = /^\/api\/tabs\/(\d+)\/share$/.exec(path);
	if (match) return { kind: 'share', tab: Number(match[1]) };
	match = /^\/s\/([^/]+)(?:\/file)?$/.exec(path);
	if (match) return { kind: 'link', token: match[1] };
	return null;
}

/** Where a tab's share link is stored (`{ token }`), which names the share's pages. */
export const sharePath = (tab: number) => `/api/tabs/${tab}/share`;

/**
 * Whether the stored copy of `path` is stale once `removal` is done: a
 * deleted tab's pages, data, files and audio; a removed audio's details and
 * files; a revoked share's link and pages, or the pages alone when only its
 * link is known. `token` is the tab's share token,
 * when one was stored. Ids are used again, so a stale copy could otherwise
 * stand in for a new tab or audio offline.
 */
export function staleAfter(removal: Removal, path: string, token: string | null): boolean {
	const under = (prefix: string) => path === prefix || path.startsWith(`${prefix}/`);
	const shared = token !== null && under(`/s/${token}`);
	switch (removal.kind) {
		case 'tab':
			return under(`/api/tabs/${removal.tab}`) || under(`/tab/${removal.tab}`) || shared;
		case 'audio':
			return (
				under(`/api/tabs/${removal.tab}/audio/${removal.audio}`) ||
				new RegExp(`^/s/[^/]+/audio/${removal.audio}$`).test(path)
			);
		case 'share':
			return path === sharePath(removal.tab) || shared;
		case 'link':
			return under(`/s/${removal.token}`);
	}
}
