import { json } from '@sveltejs/kit';
import { clearHistory, listHistory, recordOpened } from '#lib/server/history.js';
import { apiError, idField, readJson } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

/** The recently opened tabs, newest first. */
export const GET: RequestHandler = () => json(listHistory(getLibrary()));

/** Records that a tab was opened: `{ tabId }`. 204; 400, 404 for an unknown tab, 415. */
export const POST: RequestHandler = async ({ request }) => {
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const tabId = idField(read.body, 'tabId');
	if (tabId === null) return apiError(400, 'Send { "tabId": <a tab id> }.');
	return recordOpened(getLibrary(), tabId)
		? new Response(null, { status: 204 })
		: apiError(404, 'No tab with this id.');
};

/** Clears the history: 204. */
export const DELETE: RequestHandler = () => {
	clearHistory(getLibrary());
	return new Response(null, { status: 204 });
};
