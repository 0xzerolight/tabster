import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DraftWriter, Tab } from '#lib/types.js';
import { deleteDraft, getDraft, readDraft, saveDraft, saveDraftAsRevision } from './drafts';
import type { Library } from './library';
import { deleteRevision, listRevisions, readRevision, restoreRevision } from './revisions';
import { ScoreRejectedError } from './score';
import { deleteTab, getTab, importFile } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureGp7, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tab: Tab;

beforeEach(async () => {
	test = createTestLibrary({ maxFileBytes: 64 * 1024 });
	library = test.library;
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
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
	it('saves, reads, replaces and deletes a tab’s draft', async () => {
		expect(getDraft(library, tab.id)).toBeNull();
		const first = edited(5);
		expect(await saveDraft(library, tab.id, first)).toEqual({
			status: 'saved',
			draft: {
				tabId: tab.id,
				size: first.length,
				baseRevisionId: tab.revision.id,
				baseRevisionNumber: 1,
				updatedAt: expect.any(String) as unknown
			}
		});
		expect(new Uint8Array(readDraft(library, tab.id)!)).toEqual(first);

		const second = edited(7);
		expect(await saveDraft(library, tab.id, second)).toMatchObject({
			draft: { size: second.length }
		});
		expect(new Uint8Array(readDraft(library, tab.id)!)).toEqual(second);
		// A draft is not a revision.
		expect(listRevisions(library, tab.id)).toHaveLength(1);

		expect(deleteDraft(library, tab.id)).toEqual({ status: 'deleted' });
		expect(deleteDraft(library, tab.id)).toEqual({ status: 'no-draft' });
		expect(readDraft(library, tab.id)).toBeNull();
	});

	it('refuses files that are not Guitar Pro 7, and missing tabs', async () => {
		expect(await saveDraft(library, 9999, edited(5))).toEqual({ status: 'no-tab' });
		await expect(saveDraft(library, tab.id, fixtureBytes('ode-to-joy'))).rejects.toThrow(
			'A draft must be a Guitar Pro 7 file'
		);
		await expect(saveDraft(library, tab.id, new TextEncoder().encode('PK junk'))).rejects.toThrow(
			ScoreRejectedError
		);
		await expect(saveDraft(library, tab.id, new Uint8Array(0))).rejects.toThrow(
			'The file is empty.'
		);
		await expect(saveDraft(library, tab.id, new Uint8Array(65 * 1024))).rejects.toThrow(
			ScoreRejectedError
		);
		expect(getDraft(library, tab.id)).toBeNull();
	});

	it('keeps the revision it was made from, after a restore and once that revision is deleted', async () => {
		await saveDraft(library, tab.id, edited(5));
		await saveDraftAsRevision(library, tab.id);
		const second = getTab(library, tab.id)!.revision;
		expect(second.number).toBe(2);
		await saveDraft(library, tab.id, edited(7));
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: second.id,
			baseRevisionNumber: 2
		});

		// Revision 1 is restored as revision 3: the draft still says it came from 2.
		expect((await restoreRevision(library, tab.id, 1))?.number).toBe(3);
		await saveDraft(library, tab.id, edited(9));
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: second.id,
			baseRevisionNumber: 2
		});

		expect((await deleteRevision(library, tab.id, 2)).status).toBe('deleted');
		expect(getDraft(library, tab.id)).toMatchObject({
			baseRevisionId: null,
			baseRevisionNumber: null
		});
	});

	it('goes with its tab', async () => {
		await saveDraft(library, tab.id, edited(5));
		deleteTab(library, tab.id);
		expect(library.db.prepare('SELECT count(*) FROM drafts').pluck().get()).toBe(0);
	});
});

describe('a tab open in two editors', () => {
	/** An editor that opened the tab as it is now. */
	const opened = (id: string): DraftWriter => {
		const draft = getDraft(library, tab.id);
		const { revision } = getTab(library, tab.id)!;
		return {
			id,
			current: revision.id,
			base: draft ? draft.baseRevisionId : revision.id,
			draft: draft?.updatedAt ?? null
		};
	};
	const stored = () => new Uint8Array(readDraft(library, tab.id)!);
	/** Time goes on between two saves, as it does between two requests. */
	const later = () => new Promise((resolve) => setTimeout(resolve, 2));

	it('refuses a draft over one the editor has not seen', async () => {
		const [desk, phone] = [opened('desk'), opened('phone')];
		expect((await saveDraft(library, tab.id, edited(5), phone)).status).toBe('saved');
		const refused = await saveDraft(library, tab.id, edited(7), desk);
		expect(refused).toEqual({
			status: 'conflict',
			conflict: {
				message: expect.stringContaining('another window or browser') as unknown,
				revision: tab.revision,
				lastRevisionNumber: 1,
				draft: getDraft(library, tab.id)
			}
		});
		expect(stored()).toEqual(edited(5));
		expect(deleteDraft(library, tab.id, desk).status).toBe('conflict');
		expect((await saveDraftAsRevision(library, tab.id, '', desk)).status).toBe('conflict');
		expect(listRevisions(library, tab.id)).toHaveLength(1);

		// Now it has seen that draft and takes its place; the phone has not seen this one.
		await later();
		const seen = { ...desk, draft: getDraft(library, tab.id)!.updatedAt };
		expect((await saveDraft(library, tab.id, edited(7), seen)).status).toBe('saved');
		expect(stored()).toEqual(edited(7));
		expect((await saveDraft(library, tab.id, edited(9), phone)).status).toBe('conflict');
	});

	it('takes the same editor’s save again after its answer was lost', async () => {
		const desk = opened('desk');
		await saveDraft(library, tab.id, edited(5), desk);
		await later();
		expect((await saveDraft(library, tab.id, edited(5), desk)).status).toBe('saved');
		expect(deleteDraft(library, tab.id, desk)).toEqual({ status: 'deleted' });
	});

	it('keeps the newest of one editor’s saves, in whatever order they arrive', async () => {
		const desk = opened('desk');
		const newest = await saveDraft(library, tab.id, edited(7), { ...desk, save: 2 });
		await later();
		expect(await saveDraft(library, tab.id, edited(5), { ...desk, save: 1 })).toEqual(newest);
		expect(stored()).toEqual(edited(7));
		await saveDraft(library, tab.id, edited(9), { ...desk, save: 3 });
		expect(stored()).toEqual(edited(9));
		// Another editor counts its own.
		const phone = opened('phone');
		await saveDraft(library, tab.id, edited(5), { ...phone, save: 1 });
		expect(stored()).toEqual(edited(5));
	});

	it('refuses a draft made before another revision became current, until that is seen', async () => {
		const desk = opened('desk');
		const second = await restoreRevision(library, tab.id, 1);
		const refused = await saveDraft(library, tab.id, edited(5), desk);
		expect(refused).toMatchObject({
			status: 'conflict',
			conflict: { revision: { number: 2 }, lastRevisionNumber: 2, draft: null }
		});
		expect(getDraft(library, tab.id)).toBeNull();
		// Kept all the same: the draft says which revision it came from.
		const seen = { ...desk, current: second!.id };
		expect(await saveDraft(library, tab.id, edited(5), seen)).toMatchObject({
			status: 'saved',
			draft: { baseRevisionNumber: 1 }
		});
		// Its own draft is no draft to be told of.
		await restoreRevision(library, tab.id, 1);
		expect(await saveDraft(library, tab.id, edited(7), seen)).toMatchObject({
			conflict: { revision: { number: 3 }, draft: null }
		});
		expect(deleteDraft(library, tab.id, seen)).toEqual({ status: 'deleted' });
	});

	it('checks once the file is read, not before', async () => {
		const [desk, phone] = [opened('desk'), opened('phone')];
		const results = await Promise.all([
			saveDraft(library, tab.id, edited(5), phone),
			saveDraft(library, tab.id, edited(7), desk)
		]);
		expect(results.map((result) => result.status)).toEqual(['saved', 'conflict']);
		const [saved, late] = await Promise.all([
			saveDraftAsRevision(library, tab.id, '', phone),
			saveDraft(library, tab.id, edited(9), phone)
		]);
		expect([saved.status, late.status]).toEqual(['saved', 'conflict']);
		expect(getDraft(library, tab.id)).toBeNull();
	});

	it('keeps a draft whose base is deleted, without a base', async () => {
		await restoreRevision(library, tab.id, 1);
		const desk = opened('desk');
		await deleteRevision(library, tab.id, 2);
		const seen = { ...desk, current: tab.revision.id };
		expect(await saveDraft(library, tab.id, edited(5), seen)).toMatchObject({
			status: 'saved',
			draft: { baseRevisionId: null }
		});
	});
});

describe('saveDraftAsRevision', () => {
	it('stores the draft as the next revision, makes it current and drops the draft', async () => {
		const bytes = edited(9);
		await saveDraft(library, tab.id, bytes);
		const result = await saveDraftAsRevision(library, tab.id, '  faster intro ');
		expect(result).toMatchObject({
			status: 'saved',
			revision: { number: 2, source: 'edit', format: 'gp', note: 'faster intro' }
		});
		if (result.status !== 'saved') throw new Error(result.status);
		expect(getTab(library, tab.id)!.revision).toEqual(result.revision);
		expect(new Uint8Array(readRevision(library, result.revision.id)!)).toEqual(bytes);
		expect(getDraft(library, tab.id)).toBeNull();
	});

	it('saves the draft there is once the file is read, not the one before it', async () => {
		await saveDraft(library, tab.id, edited(5));
		const newer = edited(7);
		// The save waits for the newer draft, which is read first.
		const [, result] = await Promise.all([
			saveDraft(library, tab.id, newer),
			saveDraftAsRevision(library, tab.id)
		]);
		if (result.status !== 'saved') throw new Error(result.status);
		expect(new Uint8Array(readRevision(library, result.revision.id)!)).toEqual(newer);
		expect(getDraft(library, tab.id)).toBeNull();
		expect(listRevisions(library, tab.id)).toHaveLength(2);

		await saveDraft(library, tab.id, edited(9));
		const discarded = saveDraftAsRevision(library, tab.id);
		deleteDraft(library, tab.id);
		expect(await discarded).toEqual({ status: 'no-draft' });
	});

	it('answers when there is no tab or no draft', async () => {
		expect(await saveDraftAsRevision(library, 9999)).toEqual({ status: 'no-tab' });
		expect(await saveDraftAsRevision(library, tab.id)).toEqual({ status: 'no-draft' });
		expect(listRevisions(library, tab.id)).toHaveLength(1);
	});
});
