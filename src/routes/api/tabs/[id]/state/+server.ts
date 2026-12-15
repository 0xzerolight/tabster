import { json } from '@sveltejs/kit';
import { TAB_STATE_RULES, validatePatch } from '#lib/player/state.js';
import { apiError, hasContentType, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getTabState, saveTabState } from '#lib/server/player-state.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab id must be a positive whole number.';
const NOT_FOUND = 'No tab with this id.';

/** The player state remembered for the tab: track, speed, pitch and notation. */
export const GET: RequestHandler = ({ params }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	const state = getTabState(getLibrary(), id);
	return state ? json(state) : apiError(404, NOT_FOUND);
};

/** Changes any of the fields: a JSON object; answers the whole state. */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const id = parseId(params.id);
	if (id === null) return apiError(400, INVALID_ID);
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the changes as application/json.');
	}
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
	const checked = validatePatch(TAB_STATE_RULES, body);
	if ('error' in checked) return apiError(400, checked.error);
	const state = saveTabState(getLibrary(), id, checked.patch);
	return state ? json(state) : apiError(404, NOT_FOUND);
};
