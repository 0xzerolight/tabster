// Cross-site request forgery guard, used by the `handle` hook in place of
// SvelteKit's own check.
//
// SvelteKit compares the Origin header with the origin the Node adapter builds
// for the request, and without ORIGIN or a proxy header that adapter assumes
// https://<host>. tabster is served over plain http by design (localhost, a LAN
// address), where that check refuses every upload and delete from the page. So
// the built-in check is off (`csrf.trustedOrigins: ['*']` in vite.config.ts)
// and this one applies the same rule comparing hosts, not schemes.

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
 */
export function isCrossSiteRequest(request: Request, url: URL): boolean {
	if (!MUTATING.has(request.method)) return false;
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	// Any other type needs a CORS preflight from another site, and tabster grants none.
	if (type && !SIMPLE_TYPES.has(type)) return false;
	const origin = request.headers.get('origin');
	if (origin === null) return false;
	try {
		return new URL(origin).host !== url.host;
	} catch {
		// "null" (sandboxed frames, file: pages) or garbage.
		return true;
	}
}
