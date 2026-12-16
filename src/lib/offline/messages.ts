// What the pages and the service worker say to each other.

/** Page → worker: store these URLs (pages and data fetched before it took control). */
export interface ServiceWorkerRequest {
	type: 'keep';
	urls: string[];
}

/** Worker → pages: whether the server answers, when that changes. */
export interface ServiceWorkerNotice {
	type: 'reachable';
	value: boolean;
}
