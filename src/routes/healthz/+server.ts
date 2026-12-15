import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

// Liveness probe for the Docker HEALTHCHECK.
export const GET: RequestHandler = () => json({ status: 'ok' });
