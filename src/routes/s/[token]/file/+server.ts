import { error } from '@sveltejs/kit';
import { fileResponse } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { sharedTab } from '#lib/server/shares.js';
import { getCurrentFile } from '#lib/server/tabs.js';
import type { RequestHandler } from './$types';

/** The shared tab's current file, for its read-only player; 404 once the link is revoked. */
export const GET: RequestHandler = ({ params, request }) => {
	const library = getLibrary();
	const tab = sharedTab(library, params.token);
	const file = tab && getCurrentFile(library, tab.id);
	if (!file) error(404, 'Not found');
	return fileResponse({ ...file, hash: file.revision.hash }, request);
};
