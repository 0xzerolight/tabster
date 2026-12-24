import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import type { Library } from './library';
import { setMark } from './marks';
import { getTab, importFile, itemsByIds, listTabs, updateTab, validatePatch } from './tabs';
import { createTestLibrary, fixtureBytes, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

async function imported(bytes: Uint8Array, filename = 'upload.alphatex'): Promise<Tab> {
	const result = await importFile(library, bytes, filename);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab;
}

const markedAt = (id: number, column: 'favourited_at' | 'learned_at') =>
	library.db.prepare(`SELECT ${column} FROM tabs WHERE id = ?`).pluck().get(id) as string | null;

describe('setMark', () => {
	it('starts unmarked, then sets and clears favourite and learned independently', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		expect(tab).toMatchObject({ favourite: false, learned: false, difficulty: null });

		expect(setMark(library, tab.id, 'favourite', true)).toBe(true);
		expect(getTab(library, tab.id)).toMatchObject({ favourite: true, learned: false });
		expect(setMark(library, tab.id, 'learned', true)).toBe(true);
		expect(getTab(library, tab.id)).toMatchObject({ favourite: true, learned: true });
		expect(setMark(library, tab.id, 'favourite', false)).toBe(true);
		expect(getTab(library, tab.id)).toMatchObject({ favourite: false, learned: true });
	});

	it('keeps the first time when set again and leaves updated_at alone', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		setMark(library, tab.id, 'favourite', true);
		const first = markedAt(tab.id, 'favourited_at');
		expect(first).toEqual(expect.any(String));
		setMark(library, tab.id, 'favourite', true);
		expect(markedAt(tab.id, 'favourited_at')).toBe(first);
		expect(getTab(library, tab.id)!.updatedAt).toBe(tab.updatedAt);
		setMark(library, tab.id, 'favourite', false);
		setMark(library, tab.id, 'favourite', false);
		expect(markedAt(tab.id, 'favourited_at')).toBeNull();
	});

	it('answers false for a tab that does not exist', () => {
		expect(setMark(library, 9999, 'favourite', true)).toBe(false);
		expect(setMark(library, 9999, 'learned', false)).toBe(false);
	});

	it('shows the marks on library rows', async () => {
		const ode = await imported(fixtureBytes('ode-to-joy'));
		const other = await imported(variant('greensleeves', 'x'), 'Folk - Greensleeves.alphatex');
		setMark(library, ode.id, 'learned', true);
		updateTab(library, other.id, { difficulty: 'advanced' });
		const items = listTabs(library, { sort: 'added', dir: 'asc' }).items;
		expect(
			items.map(({ favourite, learned, difficulty }) => ({ favourite, learned, difficulty }))
		).toEqual([
			{ favourite: false, learned: true, difficulty: null },
			{ favourite: false, learned: false, difficulty: 'advanced' }
		]);
		expect(itemsByIds(library, [other.id, 9999, ode.id]).map((item) => item.id)).toEqual([
			other.id,
			ode.id
		]);
	});
});

describe('difficulty', () => {
	it('is set and cleared through a patch', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		expect(updateTab(library, tab.id, { difficulty: 'beginner' })!.difficulty).toBe('beginner');
		expect(updateTab(library, tab.id, { difficulty: null })!.difficulty).toBeNull();
	});

	it('accepts the levels and null, and nothing else', () => {
		expect(validatePatch({ difficulty: 'intermediate' })).toEqual({
			patch: { difficulty: 'intermediate' }
		});
		expect(validatePatch({ difficulty: null, title: 'x' })).toEqual({
			patch: { difficulty: null, title: 'x' }
		});
		for (const difficulty of ['hard', '', 3, true]) {
			expect(validatePatch({ difficulty })).toEqual({ error: expect.any(String) as unknown });
		}
	});

	it('is refused by the database outside the levels', async () => {
		const tab = await imported(fixtureBytes('ode-to-joy'));
		expect(() =>
			library.db.prepare(`UPDATE tabs SET difficulty = 'expert' WHERE id = ?`).run(tab.id)
		).toThrow(/CHECK/);
	});
});
