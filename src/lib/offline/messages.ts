// What the pages and the service worker say to each other.

/**
 * Page → worker: store these URLs (pages and data fetched before it took
 * control), or say whether the server answers (a page the worker opened from
 * its stored copy could not hear it when the worker found out).
 */
export type ServiceWorkerRequest = { type: 'keep'; urls: string[] } | { type: 'reachable' };

/**
 * Worker → pages: whether the server answers, when that changes or a page
 * asked; that `page` (its address as `cacheKey` writes it) was opened from its
 * stored copy; or that the server has since answered with another one.
 */
export type ServiceWorkerNotice =
	{ type: 'reachable'; value: boolean } | { type: 'copy' | 'outdated'; page: string };
