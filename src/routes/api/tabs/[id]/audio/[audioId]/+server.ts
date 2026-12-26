import { json } from '@sveltejs/kit';
import { checkAudioPatch, getAudio, removeAudio, updateAudio } from '#lib/server/audio.js';
import { apiError, archiving, readJson, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

const INVALID_ID = 'The tab and audio ids must be positive whole numbers.';
const NOT_FOUND = 'This tab has no audio with this id.';

function ids(params: { id: string; audioId: string }) {
	const tabId = parseId(params.id);
	const audioId = parseId(params.audioId);
	return tabId === null || audioId === null ? null : { tabId, audioId };
}

/** One audio source of the tab. */
export const GET: RequestHandler = ({ params }) => {
	const found = ids(params);
	if (!found) return apiError(400, INVALID_ID);
	const audio = getAudio(getLibrary(), found.tabId, found.audioId);
	return audio ? json(audio) : apiError(404, NOT_FOUND);
};

/**
 * Renames it and/or replaces its sync points: JSON `{ label?, sync?, from? }`;
 * answers the source. 409 with the source, unchanged, when `from` (the points
 * `sync` was made from) is not what it has.
 */
export const PATCH: RequestHandler = async ({ params, request }) => {
	const found = ids(params);
	if (!found) return apiError(400, INVALID_ID);
	const read = await readJson(request);
	if (read instanceof Response) return read;
	const checked = checkAudioPatch(read.body);
	if ('error' in checked) return apiError(400, checked.error);
	const result = updateAudio(getLibrary(), found.tabId, found.audioId, checked.patch);
	if (result.status === 'not-found') return apiError(404, NOT_FOUND);
	return json(result.audio, { status: result.status === 'conflict' ? 409 : 200 });
};

/**
 * Removes it: 204. Its file moves to the archive folder once nothing else uses
 * it; 500 with the reason, removing nothing, when it cannot be archived.
 */
export const DELETE: RequestHandler = async ({ params }) => {
	const found = ids(params);
	if (!found) return apiError(400, INVALID_ID);
	const removed = await archiving(() => removeAudio(getLibrary(), found.tabId, found.audioId));
	if (removed instanceof Response) return removed;
	return removed ? new Response(null, { status: 204 }) : apiError(404, NOT_FOUND);
};
