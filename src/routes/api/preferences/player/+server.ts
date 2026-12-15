import { json } from '@sveltejs/kit';
import { PREFERENCE_RULES, validatePatch } from '#lib/player/state.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getPlayerPreferences, savePlayerPreferences } from '#lib/server/player-state.js';
import type { RequestHandler } from './$types';

/** The global player preferences: metronome, count-in, layout, zoom, master volume. */
export const GET: RequestHandler = () => json(getPlayerPreferences(getLibrary()));

/** Changes any of the preferences: a JSON object; answers all of them. */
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
	const checked = validatePatch(PREFERENCE_RULES, body);
	if ('error' in checked) return apiError(400, checked.error);
	return json(savePlayerPreferences(getLibrary(), checked.patch));
};
