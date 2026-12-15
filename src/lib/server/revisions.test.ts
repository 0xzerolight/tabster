import { readdirSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import { hashBytes } from './blobs';
import type { Library } from './library';
import {
	addRevision,
	getRevision,
	listRevisions,
	readRevision,
	setCurrentRevision
} from './revisions';
import { ScoreRejectedError } from './score';
import { getTab, importFile } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureGp7, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tab: Tab;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
	const result = importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tab = result.tab;
});

afterEach(() => test.cleanup());

describe('addRevision', () => {
	it('stores the next revision and makes it current, tracks included', () => {
		const bytes = fixtureBytes('scarborough-fair');
		const revision = addRevision(library, tab.id, bytes, { source: 'edit', note: ' new key ' })!;
		expect(revision).toMatchObject({
			tabId: tab.id,
			number: 2,
			hash: hashBytes(bytes),
			size: bytes.length,
			format: 'alphatex',
			source: 'edit',
			note: 'new key',
			tempo: 100,
			barCount: 8
		});
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(revision);
		expect(current.revisionCount).toBe(2);
		expect(current.tracks.map((track) => track.name)).toEqual(['Guitar', 'Flute']);
		// The tab's own title, artist and album stay as they were.
		expect(current).toMatchObject({ title: 'Ode to Joy', artist: 'Ludwig van Beethoven' });
	});

	it('accepts a Guitar Pro file and bytes identical to an earlier revision', () => {
		expect(
			addRevision(library, tab.id, fixtureGp7('ode-to-joy'), { source: 'upload' })
		).toMatchObject({
			number: 2,
			format: 'gp'
		});
		const restored = addRevision(library, tab.id, fixtureBytes('ode-to-joy'), {
			source: 'restore'
		})!;
		expect(restored).toMatchObject({ number: 3, source: 'restore', hash: tab.revision.hash });
		expect(readdirSync(library.blobDir)).toHaveLength(2);
	});

	it('returns null for a missing tab and throws for a file it cannot store', () => {
		expect(addRevision(library, 9999, fixtureBytes('ode-to-joy'), { source: 'edit' })).toBeNull();
		expect(() =>
			addRevision(library, tab.id, new TextEncoder().encode('Milk\nEggs'), { source: 'edit' })
		).toThrow(ScoreRejectedError);
		expect(() => addRevision(library, tab.id, new Uint8Array(0), { source: 'edit' })).toThrow(
			'The file is empty.'
		);
		expect(listRevisions(library, tab.id)).toHaveLength(1);
		expect(readdirSync(library.blobDir)).toHaveLength(1);
	});
});

describe('listRevisions, getRevision and readRevision', () => {
	it('lists newest first and reads each revision’s bytes', () => {
		const second = variant('ode-to-joy', 'second');
		addRevision(library, tab.id, second, { source: 'edit', note: 'two' });
		const revisions = listRevisions(library, tab.id);
		expect(revisions.map((revision) => [revision.number, revision.note])).toEqual([
			[2, 'two'],
			[1, '']
		]);
		expect(new Uint8Array(readRevision(library, revisions[0].id)!)).toEqual(second);
		expect(new Uint8Array(readRevision(library, revisions[1].id)!)).toEqual(
			fixtureBytes('ode-to-joy')
		);
		expect(getRevision(library, revisions[1].id)).toEqual(tab.revision);
		expect(getRevision(library, 9999)).toBeNull();
		expect(readRevision(library, 9999)).toBeNull();
		expect(listRevisions(library, 9999)).toEqual([]);
	});
});

describe('setCurrentRevision', () => {
	it('switches the current revision and rebuilds the tracks from its file', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		expect(getTab(library, tab.id)!.tracks).toHaveLength(2);
		const first = setCurrentRevision(library, tab.id, tab.revision.id)!;
		expect(first.number).toBe(1);
		const current = getTab(library, tab.id)!;
		expect(current.revision.id).toBe(tab.revision.id);
		expect(current.tracks).toEqual(tab.tracks);
		expect(current.revisionCount).toBe(2);
	});

	it('refuses a revision of another tab or one that does not exist', () => {
		const other = importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
		if (other.status !== 'imported') throw new Error(other.status);
		expect(setCurrentRevision(library, tab.id, other.tab.revision.id)).toBeNull();
		expect(setCurrentRevision(library, tab.id, 9999)).toBeNull();
		expect(getTab(library, tab.id)!.revision.id).toBe(tab.revision.id);
	});
});
