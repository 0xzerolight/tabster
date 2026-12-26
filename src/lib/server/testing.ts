// Helpers for unit tests: a library on a throwaway directory, the alphaTex
// fixtures in e2e/fixtures/ (which the browser tests upload too) and audio.

import * as alphaTab from '@coderline/alphatab';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav } from '#lib/player/wav.js';
import { closeLibrary, openLibrary, type Library, type LibraryOptions } from './library';

export const FIXTURES = [
	'ode-to-joy',
	'scarborough-fair',
	'greensleeves',
	'amazing-grace',
	'saints'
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

/**
 * A mono WAV of `seconds` seconds: a short 1 kHz click every half second (the
 * fixtures' beat at 120 bpm) over silence. Generated, so no recording is needed.
 */
export function clickTrack(seconds: number, sampleRate = 8000): Uint8Array<ArrayBuffer> {
	const samples = new Float32Array(Math.round(seconds * sampleRate));
	const click = Math.round(sampleRate * 0.02);
	for (let start = 0; start < samples.length; start += sampleRate / 2) {
		for (let index = 0; index < click && start + index < samples.length; index++) {
			samples[start + index] = 0.5 * Math.sin((2 * Math.PI * 1000 * index) / sampleRate);
		}
	}
	return encodeWav([samples], { sampleRate, channels: 1 });
}

/** The files of a .tar archive (ustar), its checksums and its end checked. */
export function untar(archive: Buffer): { name: string; bytes: Buffer; mtime: Date }[] {
	const files: { name: string; bytes: Buffer; mtime: Date }[] = [];
	let at = 0;
	while (archive[at] !== 0) {
		const block = archive.subarray(at, at + 512);
		const text = (start: number, length: number) =>
			block.toString('utf8', start, start + length).replace(/\0.*$/s, '');
		const octal = (start: number, length: number) => parseInt(text(start, length), 8);
		const sum = block.reduce((total, byte, index) => {
			return total + (index >= 148 && index < 156 ? 32 : byte);
		}, 0);
		if (text(257, 6) !== 'ustar' || octal(148, 8) !== sum) throw new Error(`Bad header at ${at}`);
		const size = octal(124, 12);
		files.push({
			name: [text(345, 155), text(0, 100)].filter(Boolean).join('/'),
			bytes: archive.subarray(at + 512, at + 512 + size),
			mtime: new Date(octal(136, 12) * 1000)
		});
		at += 512 + Math.ceil(size / 512) * 512;
	}
	if (archive.length !== at + 1024 || archive.subarray(at).some((byte) => byte !== 0)) {
		throw new Error('The archive does not end as it should');
	}
	return files;
}

/** Text as Windows Notepad's "Unicode" saves it: UTF-16 behind a byte order mark. */
export function utf16(text: string, order: 'LE' | 'BE'): Uint8Array {
	const bytes = Buffer.from(`\ufeff${text}`, 'utf16le');
	return new Uint8Array(order === 'LE' ? bytes : bytes.swap16());
}
