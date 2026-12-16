import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import { deleteDraft, getDraft, readDraft, saveDraft, saveDraftAsRevision } from './drafts';
import type { Library } from './library';
import { deleteRevision, listRevisions, readRevision, restoreRevision } from './revisions';
import { ScoreRejectedError } from './score';
import { deleteTab, getTab, importFile } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureGp7, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tab: Tab;

beforeEach(() => {
	test = createTestLibrary({ maxFileBytes: 64 * 1024 });
	library = test.library;
	const result = importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tab = result.tab;
});

afterEach(() => test.cleanup());

/** Ode to Joy as Guitar Pro 7 with its first note changed to fret `fret`. */
function edited(fret: number): Uint8Array {
	const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(fixtureGp7('ode-to-joy'));
	score.tracks[0].staves[0].bars[0].voices[0].beats[0].notes[0].fret = fret;
	return new alphaTab.exporter.Gp7Exporter().export(score, null);
}

describe('drafts', () => {
	it('saves, reads, replaces and deletes a tab’s draft', () => {
		expect(getDraft(library, tab.id)).toBeNull();
		const first = edited(5);
		const draft = saveDraft(library, tab.id, first)!;
		expect(draft).toEqual({
			tabId: tab.id,
			size: first.length,
			baseRevisionId: tab.revision.id,
			baseRevisionNumber: 1,
			updatedAt: expect.any(String) as unknown
		});
		expect(new Uint8Array(readDraft(library, tab.id)!)).toEqual(first);

		const second = edited(7);
		expect(saveDraft(library, tab.id, second)).toMatchObject({ size: second.length });
		expect(new Uint8Array(readDraft(library, tab.id)!)).toEqual(second);
		// A draft is not a revision.
		expect(listRevisions(library, tab.id)).toHaveLength(1);

		expect(deleteDraft(library, tab.id)).toBe(true);
		expect(deleteDraft(library, tab.id)).toBe(false);
		expect(readDraft(library, tab.id)).toBeNull();
	});

	it('refuses files that are not Guitar Pro 7, and missing tabs', () => {
		expect(saveDraft(library, 9999, edited(5))).toBeNull();
		expect(() => saveDraft(library, tab.id, fixtureBytes('ode-to-joy'))).toThrow(
			'A draft must be a Guitar Pro 7 file'
		);
		expect(() => saveDraft(library, tab.id, new TextEncoder().encode('PK junk'))).toThrow(
			ScoreRejectedError
		);
		expect(() => saveDraft(library, tab.id, new Uint8Array(0))).toThrow('The file is empty.');
		expect(() => saveDraft(library, tab.id, new Uint8Array(65 * 1024))).toThrow(ScoreRejectedError);
		expect(getDraft(library, tab.id)).toBeNull();
	});

	it('keeps the revision it was made from, after a restore and once that revision is deleted', () => {
		saveDraft(library, tab.id, edited(5));
		saveDraftAsRevision(library, tab.id);
		const second = getTab(library, tab.id)!.revision;
		expect(second.number).toBe(2);
		saveDraft(library, tab.id, edited(7));
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: second.id,
			baseRevisionNumber: 2
		});

		// Revision 1 is restored as revision 3: the draft still says it came from 2.
		expect(restoreRevision(library, tab.id, 1)?.number).toBe(3);
		saveDraft(library, tab.id, edited(9));
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: second.id,
			baseRevisionNumber: 2
		});

		expect(deleteRevision(library, tab.id, 2).status).toBe('deleted');
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: null,
			baseRevisionNumber: null
		});
	});

	it('goes with its tab', () => {
		saveDraft(library, tab.id, edited(5));
		deleteTab(library, tab.id);
		expect(library.db.prepare('SELECT count(*) FROM drafts').pluck().get()).toBe(0);
	});
});

describe('saveDraftAsRevision', () => {
	it('stores the draft as the next revision, makes it current and drops the draft', () => {
		const bytes = edited(9);
		saveDraft(library, tab.id, bytes);
		const result = saveDraftAsRevision(library, tab.id, '  faster intro ');
		expect(result).toMatchObject({
			status: 'saved',
			revision: { number: 2, source: 'edit', format: 'gp', note: 'faster intro' }
		});
		if (result.status !== 'saved') throw new Error(result.status);
		expect(getTab(library, tab.id)!.revision).toEqual(result.revision);
		expect(new Uint8Array(readRevision(library, result.revision.id)!)).toEqual(bytes);
		expect(getDraft(library, tab.id)).toBeNull();
	});

	it('answers when there is no tab or no draft', () => {
		expect(saveDraftAsRevision(library, 9999)).toEqual({ status: 'no-tab' });
		expect(saveDraftAsRevision(library, tab.id)).toEqual({ status: 'no-draft' });
		expect(listRevisions(library, tab.id)).toHaveLength(1);
	});
});
