import { json } from '@sveltejs/kit';
import { apiError, archiving, parseId } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import { deleteRevision } from '#lib/server/revisions.js';
import { ScoreRejectedError } from '#lib/server/score.js';
import type { RequestHandler } from './$types';

/**
 * Deletes one revision; its file moves to the archive folder unless another
 * revision uses it. Answers 200 with `{ current }`, the tab's current
 * revision afterwards (the previous one when the deleted revision was
 * current); 409 for a tab's only revision; deleting nothing, 500 with the
 * reason when the file cannot be archived and 422 when the file that would
 * become current cannot be read.
 */
export const DELETE: RequestHandler = async ({ params }) => {
	const id = parseId(params.id);
	const number = parseId(params.number);
	if (id === null || number === null) {
		return apiError(400, 'The tab id and revision number must be positive whole numbers.');
	}
	let result;
	try {
		result = await archiving(() => deleteRevision(getLibrary(), id, number));
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) throw error;
		return apiError(422, error.message);
	}
	if (result instanceof Response) return result;
	switch (result.status) {
		case 'not-found':
			return apiError(404, 'This tab has no revision with that number.');
		case 'only-revision':
			return apiError(409, 'A tab keeps at least one revision; this is its only one.');
		case 'deleted':
			return json({ current: result.current });
	}
};
