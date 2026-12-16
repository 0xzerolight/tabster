import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { ORIGIN, TABSTER_DATA_DIR, TABSTER_IMPORT_DIR } from '$app/env/private';
import { isAllowedHost, isCrossSiteRequest } from '#lib/server/csrf.js';
import { initLibrary } from '#lib/server/library.js';

// Opens the database (migrating it) and the blob directory before the first request.
export const init: ServerInit = () => {
	initLibrary(TABSTER_DATA_DIR, { importDir: TABSTER_IMPORT_DIR ?? null });
};

// Refuses host names a DNS-rebinding page could use (see csrf.ts), then
// replaces SvelteKit's CSRF check, which refuses form submissions over plain http.
export const handle: Handle = ({ event, resolve }) => {
	const host = event.request.headers.get('host');
	if (!isAllowedHost(host, ORIGIN)) {
		return new Response(
			`tabster does not answer to the host name ${host ?? '(none)'}. Open it by its IP address, ` +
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
	return resolve(event);
};
