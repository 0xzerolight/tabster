import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabPlayer } from '#lib/player/player.svelte.js';
import type { Revision } from '#lib/types.js';
import { Editor } from './editor';
import { EditorSession } from './session.svelte';
import { guitarTex, loadTex } from './testing';

// The draft's life in the editor session: saved as a revision, discarded, and
// what the page is told when the server does not answer. The player is a
// stand-in that only holds a score.

const revision = (number: number, source: Revision['source']) =>
	({ id: number, tabId: 1, number, source, format: 'gp' }) as Revision;

/** A server with one tab: its draft, and the revisions made from it. */
function fakeServer() {
	let draft = false;
	let current = revision(1, 'upload');
	let last = 1;
	/** Loses requests of a method: before the server acts on them, or its answer. */
	const lost: { method: string | null; when: 'request' | 'answer' } = {
		method: null,
		when: 'request'
	};
	const answer = (url: string, method: string): Response => {
		const none = (status: number) => Response.json({ message: 'No draft.' }, { status });
		if (url.endsWith('/draft')) {
			if (method === 'PUT') {
				draft = true;
				return Response.json({});
			}
			if (!draft) return none(404);
			draft = false;
			return new Response(null, { status: 204 });
		}
		if (url.endsWith('/revisions') && method === 'POST') {
			if (!draft) return none(409);
			draft = false;
			current = revision(++last, 'edit');
			return Response.json(current, { status: 201 });
		}
		if (url.endsWith('/file')) return new Response(new Uint8Array(1));
		return Response.json({ id: 1, revision: current });
	};
	vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
		const method = init?.method ?? 'GET';
		const fail = () => Promise.reject(new TypeError('Failed to fetch'));
		if (lost.method === method && lost.when === 'request') return fail();
		const response = answer(url, method);
		return lost.method === method ? fail() : Promise.resolve(response);
	});
	return {
		lose(method: string | null, when: 'request' | 'answer' = 'request') {
			Object.assign(lost, { method, when });
		},
		get draft() {
			return draft;
		},
		get last() {
			return last;
		},
		/** Another browser saves the draft as a revision. */
		saveElsewhere: () => answer('/revisions', 'POST')
	};
}

async function openSession() {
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
		load() {},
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
		draft: null
	});
	await session.enter();
	return session;
}

let server: ReturnType<typeof fakeServer>;
beforeEach(() => {
	vi.useFakeTimers();
	server = fakeServer();
});
afterEach(() => {
	vi.useRealTimers();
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

	it('does not take a revision another browser saved for its own', async () => {
		const session = await openSession();
		session.perform('insertBarAfter');
		await vi.advanceTimersByTimeAsync(1000);
		server.saveElsewhere();
		expect(await session.saveRevision()).toBe(false);
		expect(session.error).toMatch(/could not be saved/);
		expect(session.revision.number).toBe(1);
	});
});
