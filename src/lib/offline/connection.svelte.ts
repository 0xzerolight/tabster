// Whether the app is online, for the offline notice, and the browser's offer
// to install it. Offline means the browser has no network or the service
// worker could not reach the server. Service workers (and so offline use and
// installing) exist only in a secure context: HTTPS or localhost.

import { invalidateAll } from '$app/navigation';
import { page } from '$app/state';
import type { ServiceWorkerNotice, ServiceWorkerRequest } from './messages';
import { cacheKey } from './strategy';
import { unreachable } from './unreachable';
import type { Tab } from '#lib/types.js';

/** Chromium's install prompt (not in TypeScript's DOM types). */
interface InstallPrompt extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** How often an unreachable server is tried again while the page is open. */
const RETRY = 15_000;

/** Where this browser remembers that the owner dismissed the plain-http note. */
const INSECURE_NOTE_KEY = 'tabster:insecure-note-dismissed';

class Connection {
	/** The browser has a network. */
	network = $state(true);
	/** The server answered the last request the service worker sent it. */
	server = $state(true);
	/** A service worker serves this page: what has been opened works offline. */
	offline = $state(false);
	/** The browser's offer to install the app, while it stands. */
	install = $state.raw<InstallPrompt | null>(null);
	/** Not a secure context: say (until dismissed) that offline use and installing need one. */
	insecureNote = $state(false);
	/** The tab editor is open: the page stays as it is. */
	editing = false;
	/** The page last heard of as opened from an old copy. */
	#outdated = '';
	/** The pages opened from their stored copies while the server was away. */
	#copies = new Set<string>();

	get online(): boolean {
		return this.network && this.server;
	}

	/** Starts following the connection; returns the cleanup. */
	start(): () => void {
		const cleanups: (() => void)[] = [];
		const on = (name: string, handler: (event: Event) => void) => {
			window.addEventListener(name, handler);
			cleanups.push(() => window.removeEventListener(name, handler));
		};

		this.network = navigator.onLine;
		on('online', () => {
			this.network = true;
			// Any network brings this, and Tabster need not be reachable on it.
			if (this.server) this.renew();
			else this.#ask();
		});
		on('offline', () => (this.network = false));

		// Tried again now and then, so the notice goes once the server is back.
		const retry = setInterval(() => {
			if (this.network && !this.server) this.#ask();
		}, RETRY);
		cleanups.push(() => clearInterval(retry));

		if (!window.isSecureContext)
			this.insecureNote = !storage(() => localStorage.getItem(INSECURE_NOTE_KEY));
		if (window.isSecureContext && 'serviceWorker' in navigator) {
			const workers = navigator.serviceWorker;
			const onmessage = (event: MessageEvent<ServiceWorkerNotice>) => {
				const notice = event.data;
				if (notice?.type === 'reachable') {
					this.server = notice.value;
					// Another window may have heard the server first. The page itself is asked
					// for: on a slow network the late answer to it is still on its way.
					if (this.server && this.#copies.has(shownPage())) this.#ask();
				}
				if (notice?.type === 'copy') this.#copies.add(notice.page);
				if (notice?.type === 'answered') this.#copies.delete(notice.page);
				if (notice?.type === 'outdated') {
					this.#outdated = notice.page;
					this.renew();
				}
			};
			workers.addEventListener('message', onmessage);
			cleanups.push(() => workers.removeEventListener('message', onmessage));
			this.offline = workers.controller !== null;
			// This page may be the worker's stored copy, and ask for nothing that would show it.
			tell({ type: 'reachable' });
			if (!this.offline) {
				// The first visit: this page, and what it fetched before the worker took
				// control (some of it still arriving), went past the worker.
				const oncontrol = () => {
					const since = performance.now();
					this.offline = true;
					keep([location.href, ...ownFiles(performance.getEntriesByType('resource'))]);
					const late = new PerformanceObserver((list) => {
						const missed = list.getEntries().filter((entry) => entry.startTime < since);
						if (missed.length) keep(ownFiles(missed));
					});
					late.observe({ type: 'resource' });
					cleanups.push(() => late.disconnect());
				};
				workers.addEventListener('controllerchange', oncontrol, { once: true });
				cleanups.push(() => workers.removeEventListener('controllerchange', oncontrol));
			}
			on('beforeinstallprompt', (event) => {
				event.preventDefault();
				this.install = event as InstallPrompt;
			});
			// Installed for offline use: the browser is asked not to drop the copies
			// when space is short.
			const protect = () => void navigator.storage.persist();
			on('appinstalled', () => {
				this.install = null;
				protect();
			});
			if (matchMedia('(display-mode: standalone)').matches) protect();
		}
		return () => cleanups.forEach((cleanup) => cleanup());
	}

	/** Asks Tabster itself whether it can be reached again. */
	#ask(): void {
		fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(
			(response) => {
				this.server = !unreachable(response.status);
				this.renew();
			},
			() => {}
		);
	}

	/**
	 * Brings a page that shows an old copy up to date: loads it again where the
	 * server has answered with another, and where it was not heard, its data once
	 * it is back. Called on every move within the app too: the answer can come
	 * before the page shows.
	 */
	renew(): void {
		if (this.editing) return;
		const shown = shownPage();
		if (this.#outdated === shown) location.reload();
		else if (this.online && this.#copies.delete(shown)) void this.#reload();
	}

	/**
	 * Loads the page's data again, under a tab that may be playing: what was set
	 * in the player stays. Another revision of the tab needs a new player.
	 */
	async #reload(): Promise<void> {
		const before = shownRevision();
		await invalidateAll();
		if (shownRevision() !== before) location.reload();
	}

	/** Hides the plain-http note for good in this browser. */
	dismissInsecureNote(): void {
		this.insecureNote = false;
		storage(() => localStorage.setItem(INSECURE_NOTE_KEY, '1'));
	}

	/** Shows the browser's install dialog. */
	async promptInstall(): Promise<void> {
		const prompt = this.install;
		if (!prompt) return;
		this.install = null;
		await prompt.prompt();
	}
}

export const connection = new Connection();

/** The page's address as the worker's notices have it. */
const shownPage = () => cacheKey(new URL(location.href));

/** The revision of the tab the page is about, if it is about one. */
const shownRevision = () => (page.data as { tab?: Tab }).tab?.revision.id;

/**
 * Runs a step on the browser's storage, which throws where the owner blocked
 * site data: the note then shows on every visit.
 */
function storage<T>(step: () => T): T | null {
	try {
		return step();
	} catch {
		return null;
	}
}

/** The app's own files among fetched resources. */
function ownFiles(entries: PerformanceEntryList): string[] {
	return entries
		.map((entry) => entry.name)
		.filter((name) => name.startsWith(`${location.origin}/`));
}

/** Asks the service worker to store pages and data for offline use. */
export function keep(urls: string[]): void {
	tell({ type: 'keep', urls });
}

/** Tells the service worker that a folder import brought new tabs. */
export function imported(): void {
	tell({ type: 'imported' });
}

function tell(message: ServiceWorkerRequest): void {
	navigator.serviceWorker?.controller?.postMessage(message);
}
