import { json } from '@sveltejs/kit';
import { validatePatch } from '#lib/player/state.js';
import { SAVED_FILTER_RULES } from '#lib/query.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getSavedFilters, saveFilters } from '#lib/server/player-state.js';
import type { RequestHandler } from './$types';

/** The filters the library opens with. */
export const GET: RequestHandler = () => json(getSavedFilters(getLibrary()));

/** Changes any of the filters: a JSON object; answers all of them. */
export const PATCH: RequestHandler = async ({ request }) => {
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the changes as application/json.');
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
	const checked = validatePatch(SAVED_FILTER_RULES, body);
	if ('error' in checked) return apiError(400, checked.error);
	return json(saveFilters(getLibrary(), checked.patch));
};
