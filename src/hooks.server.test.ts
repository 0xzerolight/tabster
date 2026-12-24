// The server's hooks, run as SvelteKit runs them, on a temp data directory.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeLibrary, getLibrary, useLibrary } from '#lib/server/library.js';
import { init } from './hooks.server';
import { load } from './routes/+layout.server';

const env = vi.hoisted((): Record<string, string | undefined> => ({
	BODY_SIZE_LIMIT: undefined,
	ORIGIN: undefined,
	TABSTER_DATA_DIR: undefined,
	TABSTER_IMPORT_DIR: undefined
}));
vi.mock('$app/env/private', () => env);

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(path.join(tmpdir(), 'tabster-hooks-'));
	env.TABSTER_DATA_DIR = dir;
});

afterEach(() => {
	closeLibrary(getLibrary());
	useLibrary(null);
	rmSync(dir, { recursive: true, force: true });
});

describe('init', () => {
	it.each([
		['200M', 200 * 1024 * 1024],
		['10M', 10 * 1024 * 1024],
		[undefined, 50 * 1024 * 1024]
	])('takes files up to BODY_SIZE_LIMIT (%s) and tells the pages', async (limit, bytes) => {
		env.BODY_SIZE_LIMIT = limit;
		await init();
		expect(getLibrary().maxFileBytes).toBe(bytes);
		expect(load({} as never)).toMatchObject({ maxFileBytes: bytes });
	});
});
