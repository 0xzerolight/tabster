import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import { ArchiveError } from './archive';
import { hashBytes } from './blobs';
import type { Library } from './library';
import {
	addRevision,
	deleteRevision,
	getRevision,
	getRevisionByNumber,
	listRevisions,
	readRevision,
	restoreRevision,
	setCurrentRevision
} from './revisions';
import { getDraft, saveDraft } from './drafts';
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

/** The files in the tab's archive folder; none when it does not exist. */
const archived = () => {
	const folder = path.join(library.archiveDir, `Ludwig van Beethoven - Ode to Joy (tab ${tab.id})`);
	return existsSync(folder) ? readdirSync(folder).sort() : [];
};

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

describe('restoreRevision', () => {
	it('copies an earlier revision as the newest, current one', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		const restored = restoreRevision(library, tab.id, 1)!;
		expect(restored).toMatchObject({
			number: 3,
			source: 'restore',
			note: 'Restored from revision 1',
			hash: tab.revision.hash
		});
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(restored);
		expect(current.tracks).toEqual(tab.tracks);
		expect(readdirSync(library.blobDir)).toHaveLength(2);
		expect(restoreRevision(library, tab.id, 2, ' back again ')).toMatchObject({
			number: 4,
			note: 'back again'
		});
	});

	it('returns null for a revision or tab that does not exist', () => {
		expect(restoreRevision(library, tab.id, 7)).toBeNull();
		expect(restoreRevision(library, 9999, 1)).toBeNull();
		expect(listRevisions(library, tab.id)).toHaveLength(1);
	});
});

describe('deleteRevision', () => {
	it('never deletes the only revision', () => {
		expect(deleteRevision(library, tab.id, 1)).toEqual({ status: 'only-revision' });
		expect(deleteRevision(library, tab.id, 2)).toEqual({ status: 'not-found' });
		expect(deleteRevision(library, 9999, 1)).toEqual({ status: 'not-found' });
		expect(getTab(library, tab.id)!.revision).toEqual(tab.revision);
	});

	it('deletes an older revision and its blob, keeping the current one', () => {
		const second = addRevision(library, tab.id, fixtureBytes('scarborough-fair'), {
			source: 'edit'
		})!;
		expect(deleteRevision(library, tab.id, 1)).toEqual({ status: 'deleted', current: second });
		expect(listRevisions(library, tab.id).map((revision) => revision.number)).toEqual([2]);
		expect(readdirSync(library.blobDir)).toEqual([`${second.hash}`]);
		expect(getTab(library, tab.id)!.revision).toEqual(second);
		expect(archived()).toEqual(['revision 1.alphatex']);
		const copy = path.join(
			library.archiveDir,
			`Ludwig van Beethoven - Ode to Joy (tab ${tab.id})`,
			'revision 1.alphatex'
		);
		expect(new Uint8Array(readFileSync(copy))).toEqual(fixtureBytes('ode-to-joy'));
	});

	it('deletes nothing when the file cannot be archived', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		writeFileSync(library.archiveDir, 'not a folder');
		expect(() => deleteRevision(library, tab.id, 2)).toThrow(ArchiveError);
		expect(listRevisions(library, tab.id).map((revision) => revision.number)).toEqual([2, 1]);
		expect(getTab(library, tab.id)!.revision.number).toBe(2);
		expect(readdirSync(library.blobDir)).toHaveLength(2);
	});

	it('makes the previous revision current when the current one goes', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		const result = deleteRevision(library, tab.id, 2);
		expect(result).toEqual({ status: 'deleted', current: tab.revision });
		const current = getTab(library, tab.id)!;
		expect(current.revision).toEqual(tab.revision);
		expect(current.tracks).toEqual(tab.tracks);
		expect(current.revisionCount).toBe(1);
		expect(readdirSync(library.blobDir)).toEqual([tab.revision.hash]);
	});

	it('falls back to the next newer revision when the oldest current one goes', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		addRevision(library, tab.id, fixtureBytes('greensleeves'), { source: 'edit' });
		setCurrentRevision(library, tab.id, tab.revision.id);
		const result = deleteRevision(library, tab.id, 1);
		expect(result).toMatchObject({ status: 'deleted', current: { number: 2 } });
		expect(getTab(library, tab.id)!.tracks.map((track) => track.name)).toEqual(['Guitar', 'Flute']);
	});

	it('keeps a blob that a restored copy still uses, and never reuses a number', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		restoreRevision(library, tab.id, 1);
		deleteRevision(library, tab.id, 1);
		expect(readdirSync(library.blobDir)).toContain(tab.revision.hash);
		expect(archived()).toEqual([]);
		deleteRevision(library, tab.id, 3);
		expect(archived()).toEqual(['revision 3.alphatex']);
		expect(getTab(library, tab.id)).toMatchObject({
			lastRevisionNumber: 3,
			revision: { number: 2 }
		});
		const next = addRevision(library, tab.id, fixtureBytes('greensleeves'), { source: 'edit' })!;
		expect(next.number).toBe(4);
		expect(getTab(library, tab.id)).toMatchObject({ lastRevisionNumber: 4 });
		expect(getRevisionByNumber(library, tab.id, 3)).toBeNull();
		expect(getRevisionByNumber(library, tab.id, 4)).toEqual(next);
	});

	it('leaves a draft whose base revision is deleted without a base', () => {
		addRevision(library, tab.id, fixtureBytes('scarborough-fair'), { source: 'edit' });
		saveDraft(library, tab.id, fixtureGp7('ode-to-joy'));
		deleteRevision(library, tab.id, 2);
		expect(getDraft(library, tab.id)).toMatchObject({ baseRevisionId: null });
	});
});
