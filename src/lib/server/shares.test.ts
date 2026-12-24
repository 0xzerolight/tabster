import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Library } from './library';
import { setMark } from './marks';
import { addRevision } from './revisions';
import { createShare, getShare, revokeShare, sharedTab, TOKEN_PATTERN } from './shares';
import { deleteTab, getTab, importFile, updateTab } from './tabs';
import { createTestLibrary, fixtureBytes, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;
let tabId: number;

beforeEach(async () => {
	test = createTestLibrary();
	library = test.library;
	const result = await importFile(library, fixtureBytes('ode-to-joy'), 'ode.alphatex');
	if (result.status !== 'imported') throw new Error(result.status);
	tabId = result.tab.id;
});

afterEach(() => test.cleanup());

describe('share links', () => {
	it('create an unguessable token once per tab and resolve it to the tab', () => {
		expect(getShare(library, tabId)).toBeNull();
		const made = createShare(library, tabId)!;
		expect(made.created).toBe(true);
		expect(made.share.token).toMatch(TOKEN_PATTERN);
		expect(createShare(library, tabId)).toEqual({ share: made.share, created: false });
		expect(getShare(library, tabId)).toEqual(made.share);
		expect(sharedTab(library, made.share.token)).toMatchObject({ id: tabId, title: 'Ode to Joy' });
	});

	it('show the tab without the owner’s note, marks and dates', async () => {
		updateTab(library, tabId, { difficulty: 'advanced' });
		setMark(library, tabId, 'favourite', true);
		setMark(library, tabId, 'learned', true);
		await addRevision(library, tabId, variant('ode-to-joy', 'two'), {
			source: 'edit',
			note: 'Private note'
		});
		const { token } = createShare(library, tabId)!.share;
		const own = getTab(library, tabId)!;
		expect(sharedTab(library, token)).toEqual({
			id: tabId,
			title: 'Ode to Joy',
			artist: 'Ludwig van Beethoven',
			album: own.album,
			tracks: own.tracks,
			revision: { ...own.revision, source: 'upload', note: '', createdAt: '' },
			revisionCount: 1,
			lastRevisionNumber: own.revision.number,
			createdAt: '',
			updatedAt: '',
			difficulty: null,
			favourite: false,
			learned: false
		});
	});

	it('stop working once revoked; sharing again makes a new token', () => {
		const first = createShare(library, tabId)!.share;
		expect(revokeShare(library, tabId)).toBe(true);
		expect(revokeShare(library, tabId)).toBe(false);
		expect(sharedTab(library, first.token)).toBeNull();
		expect(getShare(library, tabId)).toBeNull();
		const second = createShare(library, tabId)!.share;
		expect(second.token).not.toBe(first.token);
		expect(sharedTab(library, second.token)?.id).toBe(tabId);
	});

	it('resolve nothing for unknown or malformed tokens, or a deleted tab', () => {
		const { token } = createShare(library, tabId)!.share;
		expect(sharedTab(library, 'A'.repeat(32))).toBeNull();
		expect(sharedTab(library, `${token}x`)).toBeNull();
		expect(sharedTab(library, "' OR 1=1 --")).toBeNull();
		expect(createShare(library, 9999)).toBeNull();
		deleteTab(library, tabId);
		expect(sharedTab(library, token)).toBeNull();
	});

	it('use different tokens for different tabs', async () => {
		const other = await importFile(library, fixtureBytes('greensleeves'), 'g.alphatex');
		if (other.status !== 'imported') throw new Error(other.status);
		const a = createShare(library, tabId)!.share.token;
		const b = createShare(library, other.tab.id)!.share.token;
		expect(a).not.toBe(b);
		expect(sharedTab(library, b)?.id).toBe(other.tab.id);
	});
});
