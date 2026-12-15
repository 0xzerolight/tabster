import { json } from '@sveltejs/kit';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

// Liveness probe for the Docker HEALTHCHECK: the server answers and so does the database.
export const GET: RequestHandler = () => {
	try {
		getLibrary().db.prepare('SELECT 1').pluck().get();
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		return json({ status: 'error', reason }, { status: 503 });
	}
	return json({ status: 'ok' });
};
