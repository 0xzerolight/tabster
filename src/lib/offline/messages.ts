// What the pages and the service worker say to each other.

/**
 * Page → worker: store these URLs (pages and data fetched before it took
 * control); say whether the server answers (a page the worker opened from
 * its stored copy could not hear it when the worker found out); or that the
 * folder import is done, which goes on after the request that started it.
 */
export type ServiceWorkerRequest =
	{ type: 'keep'; urls: string[] } | { type: 'reachable' } | { type: 'imported' };

/**
 * Worker → pages: whether the server answers, when that changes or a page
 * asked; that `page` (its address as `cacheKey` writes it) was opened from its
 * stored copy; or that the server has since answered: with another one
 * ('outdated'), or with what the page shows ('answered').
 */
export type ServiceWorkerNotice = { type: 'reachable'; value: boolean } | PageNotice;
export interface PageNotice {
	type: 'copy' | 'outdated' | 'answered';
	page: string;
}
