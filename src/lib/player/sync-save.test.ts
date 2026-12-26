import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AudioSource, SyncPoint } from '#lib/types.js';
import { sameSync } from './sync';
import { createSyncSaver } from './sync-save';

const point = (bar: number): SyncPoint => ({ bar, occurrence: 0, time: bar * 2000 });

/** A server with one source, which answers as server/audio.ts does. */
function fakeServer() {
	const server = { sync: [] as SyncPoint[], losesAnswer: false };
	const sent: { sync: SyncPoint[]; from: SyncPoint[] }[] = [];
	const fetch = vi.fn((_url: string, init?: RequestInit) => {
		const patch = JSON.parse(init?.body as string) as (typeof sent)[number];
		sent.push(patch);
		const taken = sameSync(server.sync, patch.from) || sameSync(server.sync, patch.sync);
		if (taken) server.sync = patch.sync;
		if (server.losesAnswer) return Promise.reject(new TypeError('Failed to fetch'));
		const audio = { id: 7, sync: server.sync } as AudioSource;
		return Promise.resolve(Response.json(audio, { status: taken ? 200 : 409 }));
	}) as unknown as typeof globalThis.fetch;
	const saved = new Map([[7, server.sync]]);
	const onconflict = vi.fn();
	const saver = createSyncSaver('/api/x', { id: 7, saved, onconflict, fetch });
	const save = async (sync: SyncPoint[]) => {
		saver.save({ sync });
		await vi.advanceTimersByTimeAsync(400);
	};
	return { server, sent, save, onconflict };
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe('createSyncSaver', () => {
	it('sends each list with the last one the server took', async () => {
		const { server, sent, save, onconflict } = fakeServer();
		await save([point(1)]);
		await save([point(1), point(2)]);
		expect(sent.map(({ from }) => from)).toEqual([[], [point(1)]]);
		expect(server.sync).toEqual([point(1), point(2)]);
		expect(onconflict).not.toHaveBeenCalled();
	});

	it('hands over another window’s points, and goes on from them', async () => {
		const { server, save, onconflict } = fakeServer();
		server.sync = [point(3), point(4)];
		await save([point(1)]);
		expect(onconflict).toHaveBeenCalledExactlyOnceWith({ id: 7, sync: [point(3), point(4)] });
		expect(server.sync).toEqual([point(3), point(4)]);
		await save([point(3)]);
		expect(server.sync).toEqual([point(3)]);
		expect(onconflict).toHaveBeenCalledTimes(1);
	});

	it('knows its own points again after a save whose answer was lost', async () => {
		const { server, save, onconflict } = fakeServer();
		server.losesAnswer = true;
		await save([point(1)]);
		server.losesAnswer = false;
		await save([point(1), point(2)]);
		expect(server.sync).toEqual([point(1), point(2)]);
		expect(onconflict).not.toHaveBeenCalled();
	});
});
