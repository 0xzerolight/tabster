import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { BODY_SIZE_LIMIT, ORIGIN, TABSTER_DATA_DIR, TABSTER_IMPORT_DIR } from '$app/env/private';
import { ADAPTER_BODY_SIZE, parseSize } from '#lib/limits.js';
import { isAllowedHost, isCrossSiteRequest } from '#lib/server/csrf.js';
import { getLibrary, initLibrary } from '#lib/server/library.js';
import { getAppearance } from '#lib/server/player-state.js';
import { rereadTracks } from '#lib/server/revisions.js';

// Opens the database (migrating it) and the blob directory before the first request;
// the files a migration wants read again are read after that.
export const init: ServerInit = () => {
	const limit = BODY_SIZE_LIMIT ?? (dev ? undefined : ADAPTER_BODY_SIZE);
	const library = initLibrary(TABSTER_DATA_DIR, {
		importDir: TABSTER_IMPORT_DIR ?? null,
		maxFileBytes: limit ? parseSize(limit) : undefined
	});
	void rereadTracks(library);
};

// Refuses host names a DNS-rebinding page could use (see csrf.ts), then
// replaces SvelteKit's CSRF check, which refuses form submissions over plain http.
// A page is sent with the saved theme and highlight colour on <html> (app.html),
// so it is never drawn in other colours first, and with the text font preloaded.
const answer: Handle = ({ event, resolve }) => {
	const host = event.request.headers.get('host');
	if (!isAllowedHost(host, ORIGIN)) {
		return new Response(
			`Tabster does not answer to the host name ${host ?? '(none)'}. Open it by its IP address, ` +
				'localhost or a local name, or set ORIGIN to the address you use ' +
				'(for example ORIGIN=https://tabs.example.com) and restart it.\n',
			{ status: 403 }
		);
	}
	if (isCrossSiteRequest(event.request, event.url)) {
		return new Response(`Cross-site ${event.request.method} requests are forbidden`, {
			status: 403
		});
	}
	return resolve(event, {
		transformPageChunk: ({ html }) => {
			if (!html.includes('%theme%')) return html;
			const { theme, accent } = getAppearance(getLibrary());
			return html.replace('%theme%', theme).replace('%accent%', accent);
		},
		preload: (file) =>
			file.type === 'js' ||
			file.type === 'css' ||
			(file.type === 'font' && file.path.includes('inter-latin-wght-normal'))
	});
};

// No other site may show Tabster in a frame, where a click aimed at that site
// would press Tabster's buttons. What Tabster frames itself (YouTube's player)
// is not restricted by this.
export const handle: Handle = async (input) => {
	const response = await answer(input);
	response.headers.set('content-security-policy', "frame-ancestors 'self'");
	return response;
};
