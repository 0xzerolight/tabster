import { json } from '@sveltejs/kit';
import { validatePatch } from '#lib/player/state.js';
import { apiError, hasContentType } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { getTunerSettings, saveTunerSettings } from '#lib/server/player-state.js';
import { TUNER_RULES } from '#lib/tuner/settings.js';
import type { RequestHandler } from './$types';

/** The tuner's settings: reference pitch, mode, tuning. */
export const GET: RequestHandler = () => json(getTunerSettings(getLibrary()));

/** Changes any of the settings: a JSON object; answers all of them. */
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
	const checked = validatePatch(TUNER_RULES, body);
	if ('error' in checked) return apiError(400, checked.error);
	return json(saveTunerSettings(getLibrary(), checked.patch));
};
