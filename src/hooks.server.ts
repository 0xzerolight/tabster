import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { TABSTER_DATA_DIR, TABSTER_IMPORT_DIR } from '$app/env/private';
import { isCrossSiteRequest } from '#lib/server/csrf.js';
import { initLibrary } from '#lib/server/library.js';

// Opens the database (migrating it) and the blob directory before the first request.
export const init: ServerInit = () => {
	initLibrary(TABSTER_DATA_DIR, { importDir: TABSTER_IMPORT_DIR ?? null });
};

// Replaces SvelteKit's CSRF check, which refuses form submissions over plain http (see csrf.ts).
export const handle: Handle = ({ event, resolve }) => {
	if (isCrossSiteRequest(event.request, event.url)) {
		return new Response(`Cross-site ${event.request.method} requests are forbidden`, {
			status: 403
		});
	}
	return resolve(event);
};
