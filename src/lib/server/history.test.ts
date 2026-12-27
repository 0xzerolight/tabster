import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Tab } from '#lib/types.js';
import { HISTORY_LIMIT, recordOpened } from './history';
import type { Library } from './library';
import { listMarked, setMark } from './marks';
import { addRevision } from './revisions';
import { createBlankTab, importFile, listEdited } from './tabs';
import { createTestLibrary, fixtureBytes, fixtureGp7, variant, type TestLibrary } from './testing';

let test: TestLibrary;
let library: Library;

beforeEach(() => {
	test = createTestLibrary();
	library = test.library;
});

afterEach(() => test.cleanup());

async function imported(tag: string): Promise<Tab> {
	const result = await importFile(library, variant('greensleeves', tag), `Folk - ${tag}.alphatex`);
	if (result.status !== 'imported') throw new Error(`expected an import, got ${result.status}`);
	return result.tab;
}

const titles = (items: { title: string }[]) => items.map((item) => item.title);

describe('history', () => {
	/** The ids of the opened tabs, most recently opened first. */
	const opened = () =>
		library.db.prepare('SELECT tab_id FROM history ORDER BY seq DESC').pluck().all();

	it('ignores a tab that does not exist', () => {
		expect(recordOpened(library, 9999)).toBe(false);
		expect(opened()).toEqual([]);
	});

	it('keeps only the most recent entries', async () => {
		const tabs = await Promise.all(
			Array.from({ length: HISTORY_LIMIT + 2 }, (_, index) => imported(`T${index}`))
		);
		for (const tab of tabs) recordOpened(library, tab.id);
		const history = opened();
		expect(history).toHaveLength(HISTORY_LIMIT);
		expect(history[0]).toBe(tabs.at(-1)!.id);
		expect(history.at(-1)).toBe(tabs[2].id);
	});
});

describe('listMarked', () => {
	it('lists the marked tabs, most recently marked first', async () => {
		const [a, b, c] = await Promise.all(['A', 'B', 'C'].map(imported));
		setMark(library, b.id, 'favourite', true);
		setMark(library, a.id, 'favourite', true);
		setMark(library, c.id, 'learned', true);
		// Same-millisecond marks fall back to the newer tab first, so give them distinct times.
		library.db
			.prepare(`UPDATE tabs SET favourited_at = ? WHERE id = ?`)
			.run('2026-01-01T00:00:00.000Z', b.id);
		expect(titles(listMarked(library, 'favourite'))).toEqual(['A', 'B']);
		expect(titles(listMarked(library, 'learned'))).toEqual(['C']);
	});
});

describe('listEdited', () => {
	it('lists tabs made or changed in the editor, most recently edited first', async () => {
		const uploaded = await imported('Uploaded');
		const edited = await imported('Edited');
		const blank = await createBlankTab(library, {
			title: 'Sketch',
			artist: '',
			track: { name: 'Lead', instrument: 29, tuning: [40, 45, 50, 55, 59, 64], capo: 0 },
			tempo: 120,
			timeSignature: { numerator: 4, denominator: 4 }
		});
		expect(titles(listEdited(library))).toEqual(['Sketch']);
		await addRevision(library, edited.id, fixtureGp7('greensleeves'), { source: 'edit' });
		await addRevision(library, uploaded.id, fixtureBytes('ode-to-joy'), { source: 'restore' });
		expect(listEdited(library).map((item) => item.id)).toEqual([edited.id, blank.id]);
	});
});
