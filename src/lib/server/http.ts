// Small helpers shared by the JSON endpoints.

import { json } from '@sveltejs/kit';

/** A route's `[id]` as a tab or revision id; null unless it is a positive integer. */
export function parseId(value: string | undefined): number | null {
	if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
	const id = Number(value);
	return Number.isSafeInteger(id) ? id : null;
}

/** An error answer: `{ message }` with the status. */
export function apiError(status: number, message: string): Response {
	return json({ message }, { status });
}

/** Whether the request's Content-Type is the given media type, ignoring parameters. */
export function hasContentType(request: Request, type: string): boolean {
	const header = request.headers.get('content-type') ?? '';
	return header.split(';')[0].trim().toLowerCase() === type;
}

/** Whether an If-None-Match header names this entity tag (or is `*`). */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
	if (!ifNoneMatch) return false;
	return ifNoneMatch
		.split(',')
		.map((tag) => tag.trim().replace(/^W\//, ''))
		.some((tag) => tag === '*' || tag === etag);
}

/** `attachment` with an ASCII fallback name and the UTF-8 name (RFC 6266). */
export function contentDisposition(filename: string): string {
	const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
	const encoded = encodeURIComponent(filename).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * The request's JSON body, or the error answer to send: 415 when it is not
 * application/json, 400 when it does not parse.
 */
export async function readJson(request: Request): Promise<{ body: unknown } | Response> {
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the body as application/json.');
	}
	try {
		return { body: await request.json() };
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
}

/** A JSON object's field that must be a positive whole number (an id); null otherwise. */
export function idField(body: unknown, field: string): number | null {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
	const value = (body as Record<string, unknown>)[field];
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}
