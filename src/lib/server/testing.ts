// Helpers for unit tests: a library on a throwaway directory and the alphaTex
// fixtures in e2e/fixtures/, which the browser tests upload too.

import * as alphaTab from '@coderline/alphatab';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { closeLibrary, openLibrary, type Library, type LibraryOptions } from './library';

export const FIXTURES = [
	'ode-to-joy',
	'scarborough-fair',
	'greensleeves',
	'amazing-grace'
] as const;
export type Fixture = (typeof FIXTURES)[number];

const fixtureDir = fileURLToPath(new URL('../../../e2e/fixtures/', import.meta.url));

export function fixturePath(name: Fixture): string {
	return path.join(fixtureDir, `${name}.alphatex`);
}

export function fixtureText(name: Fixture): string {
	return readFileSync(fixturePath(name), 'utf8');
}

export function fixtureBytes(name: Fixture): Uint8Array<ArrayBuffer> {
	return new Uint8Array(readFileSync(fixturePath(name)));
}

/** The fixture as a Guitar Pro 7 file, written by alphaTab's exporter. */
export function fixtureGp7(name: Fixture): Uint8Array<ArrayBuffer> {
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText(name));
	return new Uint8Array(new alphaTab.exporter.Gp7Exporter().export(score, null));
}

/** A copy of a fixture's bytes with a trailing comment, so it hashes differently. */
export function variant(name: Fixture, tag: string): Uint8Array<ArrayBuffer> {
	return new TextEncoder().encode(`${fixtureText(name)}\n// ${tag}\n`);
}

export interface TestLibrary {
	library: Library;
	dir: string;
	/** Closes the database and removes the directory. */
	cleanup: () => void;
}

/** Opens a fresh library on a new temp directory. */
export function createTestLibrary(options?: LibraryOptions): TestLibrary {
	const dir = mkdtempSync(path.join(tmpdir(), 'tabster-test-'));
	const library = openLibrary(dir, options);
	return {
		library,
		dir,
		cleanup: () => {
			if (library.db.open) closeLibrary(library);
			rmSync(dir, { recursive: true, force: true });
		}
	};
}
