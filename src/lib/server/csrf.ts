// Cross-site request forgery guard, used by the `handle` hook in place of
// SvelteKit's own check.
//
// SvelteKit compares the Origin header with the origin the Node adapter builds
// for the request, and without ORIGIN or a proxy header that adapter assumes
// https://<host>. Tabster is served over plain http by design (localhost, a LAN
// address), where that check refuses every upload and delete from the page. So
// the built-in check is off (`csrf.trustedOrigins: ['*']` in vite.config.ts)
// and this one applies the same rule comparing hosts, not schemes. The hook
// first refuses Host names a rebinding attacker could own (`isAllowedHost`).

import { isIP } from 'node:net';

/** Name endings that never resolve through public DNS. */
const LOCAL_SUFFIXES = ['.localhost', '.local', '.lan', '.home.arpa', '.internal', '.test'];

/**
 * Whether the server answers a request sent with this Host header: an IP
 * address, localhost, a name public DNS cannot hand out (one label, or a local
 * ending), or the host name of ORIGIN when that is set.
 *
 * This stops DNS rebinding: a page on a public name that the attacker points
 * at this server is same-origin with it, so the browser lets it read answers
 * and send anything; only its Host header gives it away. Check the header the
 * browser sent, not `event.url`, which adapter-node builds from ORIGIN.
 */
export function isAllowedHost(host: string | null, origin: string | undefined): boolean {
	const match = host?.match(/^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d+)?$/i);
	if (!match) return false;
	const name = match[1].toLowerCase().replace(/\.$/, '');
	if (name.startsWith('[') || isIP(name)) return true;
	if (name === 'localhost' || !name.includes('.')) return true;
	if (LOCAL_SUFFIXES.some((suffix) => name.endsWith(suffix))) return true;
	return origin !== undefined && new URL(origin).hostname.toLowerCase() === name;
}

/** Request types a page on another site can send without a CORS preflight. */
const SIMPLE_TYPES = new Set([
	'application/x-www-form-urlencoded',
	'multipart/form-data',
	'text/plain',
	'text/ping'
]);

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Whether a request is a cross-site submission to refuse: a mutating method,
 * a type that needs no preflight (or none), and an Origin from another host.
 * Requests without an Origin come from scripts, not from a browser on another
 * site (browsers send it with every cross-site submission), so they pass.
 *
 * The page's own host is the Host header, which the hook has vetted with
 * `isAllowedHost`, or the URL's: with ORIGIN set, adapter-node builds the URL
 * from it for every request, also for a page opened by the LAN address, and a
 * proxy may rewrite Host.
 */
export function isCrossSiteRequest(request: Request, url: URL): boolean {
	if (!MUTATING.has(request.method)) return false;
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	// Any other type needs a CORS preflight from another site, and Tabster grants none.
	if (type && !SIMPLE_TYPES.has(type)) return false;
	const origin = request.headers.get('origin');
	if (origin === null) return false;
	try {
		const host = new URL(origin).host;
		return host !== url.host && host !== request.headers.get('host')?.toLowerCase();
	} catch {
		// "null" (sandboxed frames, file: pages) or garbage.
		return true;
	}
}
