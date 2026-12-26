import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabPlayer } from '#lib/player/player.svelte.js';
import type { Draft, DraftConflict, DraftWriter, Revision } from '#lib/types.js';
import { Editor } from './editor';
import { EditorSession } from './session.svelte';
import { FakeDraftWorker, guitarTex, loadTex } from './testing';

// The draft's life in the editor session: saved as a revision, discarded, and
// what the page is told when the server does not answer. The player is a
// stand-in that only holds a score.

const revision = (number: number, source: Revision['source']) =>
	({
		id: number,
		tabId: 1,
		number,
		hash: `${number}`,
		source,
		format: source === 'edit' ? 'gp' : 'gp5'
	}) as Revision;

/** A revision's file, its hash as the entity tag. */
const fileOf = (number: number) =>
	new Response(new Uint8Array(1), { headers: { etag: `"${number}"` } });

/** A server with one tab: its draft, and the revisions made from it. */
function fakeServer() {
	let draft: { writer: string; base: number; at: number } | null = null;
	let current = revision(1, 'upload');
	let last = 1;
	let clock = 0;
	/** The revision whose file is answered: a stored copy may be an older one's. */
	let copy: number | null = null;
	/** Loses requests of a method: before the server acts on them, or its answer. */
	const lost: { method: string | null; when: 'request' | 'answer' } = {
		method: null,
		when: 'request'
	};
	const detailsOf = (each: NonNullable<typeof draft>): Draft => ({
		tabId: 1,
		size: 1,
		baseRevisionId: each.base,
		baseRevisionNumber: each.base,
		updatedAt: String(each.at)
	});
	const conflictWith = (writer: DraftWriter, revisionToo = true) => {
		const unseen =
			draft && draft.writer !== writer.id && String(draft.at) !== writer.draft ? draft : null;
		if (!unseen && (!revisionToo || writer.current === current.id)) return null;
		const conflict: DraftConflict = {
			message: 'This tab changed elsewhere.',
			revision: current,
			lastRevisionNumber: last,
			draft: unseen && detailsOf(unseen)
		};
		return Response.json(conflict, { status: 409 });
	};
	const answer = (url: string, method: string, init?: RequestInit): Response => {
		const none = (status: number) => Response.json({ message: 'No draft.' }, { status });
		if (url.endsWith('/draft')) {
			if (method === 'GET') {
				if (!draft) return none(404);
				const headers = { 'x-draft': JSON.stringify(detailsOf(draft)) };
				return new Response(new Uint8Array(1), { headers });
			}
			const header = new Headers(init?.headers).get('x-draft-writer')!;
			const writer = JSON.parse(header) as DraftWriter;
			const conflict = conflictWith(writer, method === 'PUT');
			if (conflict) return conflict;
			if (method === 'PUT') {
				draft = { writer: writer.id, base: writer.base!, at: ++clock };
				return Response.json(detailsOf(draft));
			}
			if (!draft) return none(404);
			draft = null;
			return new Response(null, { status: 204 });
		}
		if (url.endsWith('/revisions') && method === 'POST') {
			if (!draft) return none(409);
			const { writer } = JSON.parse(init?.body as string) as { writer: DraftWriter };
			const conflict = conflictWith(writer);
			if (conflict) return conflict;
			draft = null;
			current = revision(++last, 'edit');
			return Response.json(current, { status: 201 });
		}
		if (url.endsWith('/file')) return fileOf(copy ?? current.number);
		return Response.json({ id: 1, revision: current, lastRevisionNumber: last });
	};
	vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		const fail = () => Promise.reject(new TypeError('Failed to fetch'));
		if (lost.method === method && lost.when === 'request') return fail();
		const response = answer(url, method, init);
		return lost.method === method ? fail() : Promise.resolve(response);
	});
	return {
		lose(method: string | null, when: 'request' | 'answer' = 'request') {
			Object.assign(lost, { method, when });
		},
		details: () => draft && detailsOf(draft),
		/** The file comes from an older copy from now on. */
		answerFrom: (number: number) => (copy = number),
		get draft() {
			return draft !== null;
		},
		/** The draft as it is stored. */
		get stored() {
			return draft;
		},
		get last() {
			return last;
		},
		/** Another browser saves its own draft over the one there is. */
		draftElsewhere: () => (draft = { writer: 'phone', base: current.id, at: ++clock }),
		/** Another browser drops the draft. */
		discardElsewhere: () => (draft = null),
		/** Another browser makes another revision current, and the draft its own way. */
		reviseElsewhere(source: Revision['source']) {
			if (source === 'edit') draft = null;
			current = revision(++last, source);
		}
	};
}

/** An uploaded file whose volume changes no save of the editor keeps. */
const FADING = guitarTex('3.1{volume 4} | 5.1');

/** `score` is what the player reads from an uploaded revision; its score stays as it is without one. */
async function openSession(
	onchange = () => {},
	file = fileOf(1),
	draft: Draft | null = null,
	score?: string
) {
	const event = { on: () => () => {} };
	const player = {
		score: loadTex(guitarTex('3.1 | 5.1')),
		state: { track: 0, notation: 'tab' },
		status: { playback: 'paused' },
		selection: null,
		api: {
			settings: new alphaTab.Settings(),
			postRenderFinished: event,
			playerStateChanged: event,
			beatMouseDown: event,
			noteMouseDown: event,
			updateSettings() {},
			render() {}
		} as unknown as alphaTab.AlphaTabApi,
		load: vi.fn((_bytes: unknown, format: string) => {
			if (score) player.score = loadTex(format === 'gp' ? guitarTex('3.1 | 5.1') : score);
		}),
		refresh() {},
		seekToBeat() {},
		useSynthOnly() {},
		holdTrack() {}
	};
	const session = new EditorSession({
		player: player as unknown as TabPlayer,
		tabId: 1,
		revision: revision(1, 'upload'),
		lastRevisionNumber: 1,
		draft,
		onchange
	});
	session.received(file);
	await session.enter();
	return Object.assign(session, { loaded: player.load });
}

let server: ReturnType<typeof fakeServer>;
beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('Worker', FakeDraftWorker);
	server = fakeServer();
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('discarding the draft', () => {
	it('keeps unsent edits waiting when the server cannot be reached', async () => {
		const session = await openSession();
		server.lose('PUT');
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.draftState).toBe('error');

		server.lose('DELETE');
		expect(await session.discardDraft()).toBe(false);
		expect(session.error).toMatch(/could not be discarded/);
		expect(session.unsaved).toBe(true);
		expect(session.draftState).toBe('pending');
		await vi.advanceTimersByTimeAsync(1000);
		expect(server.draft).toBe(true);
		expect(session.draftState).toBe('saved');
	});

	it('has nothing to send again when the draft was saved already', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		server.lose('DELETE');
		expect(await session.discardDraft()).toBe(false);
		expect(session.unsaved).toBe(false);
		expect(session.draftState).toBe('saved');
	});
});

describe('a revision that cannot be loaded after its draft was discarded', () => {
	it('closes the editor, and opening it again loads the revision first', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		server.lose('GET');
		expect(await session.discardDraft()).toBe(true);
		const closed = { open: false, hasDraft: false, caret: null };
		expect(session).toMatchObject(closed);
		expect(session.error).toMatch(/revision could not be loaded/);
		// The player still shows what was discarded: that is not to be edited.
		await session.enter();
		expect(session).toMatchObject(closed);
		expect(session.error).toMatch(/revision could not be loaded/);
		expect(server.draft).toBe(false);

		server.lose(null);
		await session.enter();
		expect(session.loaded).toHaveBeenCalledOnce();
		expect(session).toMatchObject({ open: true, source: 'revision', error: null });
	});
});

describe('the error message', () => {
	it('goes once closing works', async () => {
		const session = await openSession();
		server.lose('PUT');
		session.perform('insertBarAfter');
		await session.close();
		expect(session.open).toBe(true);
		expect(session.error).toMatch(/the editor stays open/);
		server.lose(null);
		await session.close();
		expect(session.open).toBe(false);
		expect(session.error).toBeNull();
	});

	it('goes with the next change that works, not with a caret move', async () => {
		const session = await openSession();
		vi.spyOn(Editor.prototype, 'insertBar').mockImplementationOnce(() => {
			throw new Error('no');
		});
		session.perform('insertBarAfter');
		expect(session.error).toMatch(/could not be made/);
		session.perform('down');
		expect(session.error).toMatch(/could not be made/);
		session.perform('insertBarAfter');
		expect(session.error).toBeNull();
	});
});

describe('saving a revision', () => {
	it('takes the revision whose answer was lost as the result of trying again', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		server.lose('POST', 'answer');
		expect(await session.saveRevision()).toBe(false);
		expect(session.error).toMatch(/could not be saved/);
		expect(server.last).toBe(2);

		server.lose(null);
		expect(await session.saveRevision()).toBe(true);
		expect(server.last).toBe(2);
		expect(session.revision).toMatchObject({ number: 2, source: 'edit' });
		expect(session.lastRevisionNumber).toBe(2);
		expect(session.error).toBeNull();
		expect(session.hasDraft).toBe(false);
		expect(session.draftState).toBe('none');
		expect(session.source).toBe('revision');
	});

	it('loads the new revision when the editor is closed', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		await session.close();
		session.loaded.mockClear();
		expect(await session.saveRevision()).toBe(true);
		expect(session.loaded).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'gp');
		expect(session).toMatchObject({ hasDraft: false, source: 'revision', open: false });
	});

	it('closes on the revision whose answer was lost, in its own format', async () => {
		const onchange = vi.fn();
		const session = await openSession(onchange);
		session.perform('insertBarAfter');
		server.lose('POST', 'answer');
		expect(await session.saveRevision()).toBe(false);
		server.lose(null);
		await session.close();
		expect(session.loaded).toHaveBeenLastCalledWith(expect.anything(), 'gp');
		expect(session.revision.number).toBe(2);
		expect(session.hasDraft).toBe(false);
		expect(session.draftState).toBe('none');
		expect(onchange).toHaveBeenCalledOnce();
	});

	it('closes on the revision there was when the lost request never arrived', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		server.lose('POST');
		expect(await session.saveRevision()).toBe(false);
		server.lose(null);
		await session.close();
		expect(session.loaded).toHaveBeenLastCalledWith(expect.anything(), 'gp5');
		expect(session.hasDraft).toBe(true);
	});

	it('does not take a revision another browser saved for its own', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		server.reviseElsewhere('edit');
		expect(await session.saveRevision()).toBe(false);
		expect(session.error).toMatch(/could not be saved/);
		expect(session.revision.number).toBe(1);
	});
});

describe('an older copy of the tab’s file', () => {
	it('is not opened in the editor: a save would undo the revisions after it', async () => {
		const session = await openSession(() => {}, fileOf(7));
		expect(session.open).toBe(false);
		expect(session.error).toMatch(/Reload the page/);
		// A proxy may change the tag, or take it away.
		for (const etag of ['W/"1-gzip"', null]) {
			session.received(new Response('', { headers: etag ? { etag } : {} }));
			await session.enter();
			expect(session.open).toBe(true);
			expect(session.error).toBeNull();
			await session.close();
		}
	});

	it('does not matter with a draft: that is what is edited and saved', async () => {
		server.draftElsewhere();
		const session = await openSession(() => {}, fileOf(7), server.details());
		expect(session).toMatchObject({ open: true, source: 'draft' });
		expect(await session.saveRevision()).toBe(true);
		await session.close();
		await session.enter();
		expect(session.open).toBe(true);
	});

	it('closes the editor when it comes for the revision after a discarded draft', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		expect(await session.saveRevision()).toBe(true);
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		server.answerFrom(1);
		expect(await session.discardDraft()).toBe(true);
		expect(session).toMatchObject({ open: false, hasDraft: false, source: 'revision' });
		expect(session.error).toMatch(/Reload the page/);
		await session.enter();
		expect(session.open).toBe(false);
	});
});

describe('changes that no save keeps, loaded into the open editor', () => {
	const asks = (session: EditorSession) => {
		expect(session.open).toBe(false);
		expect(session.caret).toBeNull();
		expect(session.losing).toEqual(['1 volume change inside a track is lost.']);
		expect(session).toMatchObject({ hasDraft: false, source: 'revision', busy: false });
	};

	it('asks when discarding the draft brings them back', async () => {
		server.draftElsewhere();
		const session = await openSession(undefined, undefined, server.details(), FADING);
		expect(session).toMatchObject({ open: true, losing: null, source: 'draft' });
		expect(await session.discardDraft()).toBe(true);
		asks(session);
		session.perform('insertBarAfter');
		expect(session.unsaved).toBe(false);

		await session.enter(true);
		expect(session).toMatchObject({ open: true, losing: null });
		session.perform('insertBarAfter');
		expect(session.hasDraft).toBe(true);
	});

	it('asks when the revision of another browser has them', async () => {
		const session = await openSession(undefined, undefined, server.details(), FADING);
		server.reviseElsewhere('upload');
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.conflict).toMatchObject({ revision: { number: 2 } });
		await session.takeTheirs();
		asks(session);
		expect(session.revision.number).toBe(2);
	});

	it('stays open on a revision that loses nothing', async () => {
		const session = await openSession(undefined, undefined, null, guitarTex('7.1 | 8.1'));
		session.perform('insertBarAfter');
		expect(await session.discardDraft()).toBe(true);
		expect(session).toMatchObject({ open: true, losing: null, source: 'revision' });
	});
});

describe('a draft that is gone when the editor opens', () => {
	const gone = () => {
		server.draftElsewhere();
		const draft = server.details();
		server.discardElsewhere();
		return draft;
	};

	it('opens on the revision when it was discarded in another browser', async () => {
		const onchange = vi.fn();
		const session = await openSession(onchange, undefined, gone());
		expect(session).toMatchObject({ open: true, hasDraft: false, source: 'revision', error: null });
		expect(session).toMatchObject({ draftState: 'none', loading: false });
		expect(session.loaded).not.toHaveBeenCalled();
		expect(onchange).toHaveBeenCalled();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.draftState).toBe('saved');
		expect(server.stored?.base).toBe(1);
	});

	it('opens on the revision it was saved as there', async () => {
		const draft = gone();
		server.reviseElsewhere('edit');
		const session = await openSession(undefined, undefined, draft);
		expect(session).toMatchObject({ open: true, hasDraft: false, source: 'revision', error: null });
		expect(session.loaded).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'gp');
		expect(session).toMatchObject({ revision: { number: 2 }, lastRevisionNumber: 2 });
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.conflict).toBeNull();
		expect(server.stored?.base).toBe(2);
	});

	it('asks first about changes in the revision that no save keeps', async () => {
		const draft = gone();
		server.reviseElsewhere('upload');
		const session = await openSession(undefined, undefined, draft, FADING);
		expect(session).toMatchObject({ open: false, hasDraft: false });
		expect(session.losing).toEqual(['1 volume change inside a track is lost.']);
	});
});

describe('leaving', () => {
	it('sends waiting edits at once, and says whether the server has them', async () => {
		const session = await openSession();
		expect(await session.flush()).toBe(true);
		expect(server.draft).toBe(false);
		session.perform('insertBarAfter');
		expect(await session.flush()).toBe(true);
		expect(server.draft).toBe(true);
		server.lose('PUT');
		session.perform('insertBarAfter');
		expect(await session.flush()).toBe(false);
	});
});

describe('a hidden page', () => {
	it('sends waiting edits without the worker, which may not answer any more', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		const silent = vi.spyOn(FakeDraftWorker.prototype, 'postMessage').mockReturnValue();
		expect(await session.flush(true)).toBe(true);
		silent.mockRestore();
		expect(server.draft).toBe(true);
	});

	it('does not wait for a worker that was asked already, and sends the last edit too', async () => {
		FakeDraftWorker.reset();
		const session = await openSession();
		const silent = vi.spyOn(FakeDraftWorker.prototype, 'postMessage').mockReturnValue();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(silent).toHaveBeenCalledOnce();
		expect(server.draft).toBe(false);
		session.perform('insertBarAfter');

		const send = vi.spyOn(globalThis, 'fetch');
		const flushed = session.flush(true);
		// Within the same turn, before the server answers anything.
		for (let step = 0; step < 10 && !send.mock.calls.length; step++) await Promise.resolve();
		const body = send.mock.calls[0]?.[1]?.body as Uint8Array;
		expect(alphaTab.importer.ScoreLoader.loadScoreFromBytes(body).masterBars).toHaveLength(4);
		expect(await flushed).toBe(true);
		expect(FakeDraftWorker.made.map(({ terminated }) => terminated)).toEqual([true]);

		// The page came back: the next draft is written in a new worker.
		silent.mockRestore();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		expect(session.draftState).toBe('saved');
		expect(FakeDraftWorker.made.map(({ answered }) => answered)).toEqual([0, 1]);
	});
});

describe('the saves of one editor', () => {
	it('are counted, for the server to tell one overtaken on the way', async () => {
		const session = await openSession();
		const send = vi.spyOn(globalThis, 'fetch');
		for (let edit = 0; edit < 2; edit++) {
			session.perform('insertBarAfter');
			await vi.advanceTimersByTimeAsync(1000);
		}
		const saves = send.mock.calls.map(([, init]) => {
			const header = new Headers(init?.headers).get('x-draft-writer')!;
			return (JSON.parse(header) as DraftWriter).save;
		});
		expect(saves).toEqual([1, 2]);
	});
});

describe('a tab that changed in another browser', () => {
	const typed = async (session: EditorSession) => {
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
	};

	it('asks before a draft saved there is replaced, and keeps the edits here', async () => {
		const session = await openSession();
		server.draftElsewhere();
		await typed(session);
		expect(session.conflict?.draft).toMatchObject({ baseRevisionNumber: 1 });
		expect(session.unsaved).toBe(true);
		expect(server.stored?.writer).toBe('phone');

		await session.keepMine();
		expect(session.conflict).toBeNull();
		expect(session.draftState).toBe('saved');
		expect(server.stored?.writer).not.toBe('phone');
		// It has the other's place now, and is asked again only for something new.
		await typed(session);
		expect(session.conflict).toBeNull();
		server.draftElsewhere();
		await typed(session);
		expect(session.conflict).not.toBeNull();
	});

	it('loads the draft saved there instead', async () => {
		const session = await openSession();
		server.draftElsewhere();
		await typed(session);
		session.loaded.mockClear();
		await session.takeTheirs();
		expect(session.loaded).toHaveBeenCalledOnce();
		expect(session.conflict).toBeNull();
		expect(session.unsaved).toBe(false);
		expect(session.source).toBe('draft');
		expect(server.stored?.writer).toBe('phone');
		// Seen now, also after a revision that was not: only that one is asked about.
		server.reviseElsewhere('restore');
		await typed(session);
		expect(session.conflict).toMatchObject({ revision: { number: 2 }, draft: null });
		await session.keepMine();
		expect(session.conflict).toBeNull();
		expect(session.draftState).toBe('saved');
	});

	it('leaves both versions alone while the other draft cannot be loaded', async () => {
		const session = await openSession();
		server.draftElsewhere();
		await typed(session);
		server.lose('GET');
		await session.takeTheirs();
		expect(session.conflict).not.toBeNull();
		expect(session.error).toMatch(/could not be loaded/);
		expect(session.unsaved).toBe(true);
	});

	it('asks when another revision is current, and says so of a draft that is kept', async () => {
		const onchange = vi.fn();
		const session = await openSession(onchange);
		await typed(session);
		server.reviseElsewhere('restore');
		await typed(session);
		expect(session.conflict).toMatchObject({ revision: { number: 2 }, draft: null });
		expect(onchange).not.toHaveBeenCalled();
		await session.keepMine();
		expect(session.draftState).toBe('saved');
		expect(session.revision.number).toBe(2);
		expect(session.olderDraft).toEqual({ number: 1 });
		expect(server.stored?.base).toBe(1);
		expect(onchange).toHaveBeenCalled();
		expect(await session.saveRevision()).toBe(true);
		expect(session.revision.number).toBe(3);
	});

	it('drops the edits here for the revision that is current', async () => {
		const session = await openSession();
		await typed(session);
		server.reviseElsewhere('restore');
		await typed(session);
		await session.takeTheirs();
		expect(server.draft).toBe(false);
		expect(session).toMatchObject({
			conflict: null,
			hasDraft: false,
			unsaved: false,
			source: 'revision',
			revision: { number: 2 },
			lastRevisionNumber: 2
		});
	});

	it('saves or discards no draft that is not the one here', async () => {
		const session = await openSession();
		await typed(session);
		server.draftElsewhere();
		expect(await session.saveRevision()).toBe(false);
		expect(session.conflict?.draft).toBeTruthy();
		expect(server.last).toBe(1);
		Object.assign(session, { conflict: null });
		expect(await session.discardDraft()).toBe(false);
		expect(session.conflict?.draft).toBeTruthy();
		expect(server.stored?.writer).toBe('phone');
	});

	it('does not take its own revision, whose answer was lost, for another’s', async () => {
		const session = await openSession();
		await typed(session);
		server.lose('POST', 'answer');
		expect(await session.saveRevision()).toBe(false);
		server.lose(null);
		await typed(session);
		expect(session.conflict).toBeNull();
		expect(session.draftState).toBe('saved');
		expect(session.revision.number).toBe(2);
		expect(server.stored?.base).toBe(2);
		expect(await session.saveRevision()).toBe(true);
		expect(session.revision.number).toBe(3);
	});
});
