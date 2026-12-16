import { json } from '@sveltejs/kit';
import { APPEARANCE_RULES } from '#lib/appearance.js';
import { validatePatch } from '#lib/player/state.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getAppearance, saveAppearance } from '#lib/server/player-state.js';
import type { RequestHandler } from './$types';

/** The app's appearance: theme (system, light, dark) and highlight colour. */
export const GET: RequestHandler = () => json(getAppearance(getLibrary()));

/** Changes the theme, the highlight colour or both: a JSON object; answers both. */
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
	const checked = validatePatch(APPEARANCE_RULES, body);
	if ('error' in checked) return apiError(400, checked.error);
	return json(saveAppearance(getLibrary(), checked.patch));
};
