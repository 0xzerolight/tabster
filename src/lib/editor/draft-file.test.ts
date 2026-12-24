import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportGp7 } from '#lib/player/gp7.js';
import { DraftFile } from './draft-file';
import { FakeDraftWorker, guitarTex, loadTex } from './testing';

const settings = new alphaTab.Settings();
const score = () => loadTex(guitarTex(':4 3.1 5.1{h} 7.1 r | 5.1 r r r'));

beforeEach(() => {
	FakeDraftWorker.reset();
	vi.stubGlobal('Worker', FakeDraftWorker);
});
afterEach(() => vi.unstubAllGlobals());

describe('DraftFile', () => {
	it('writes the score as it was when asked, one worker for every draft', async () => {
		const file = new DraftFile();
		const edited = score();
		const before = exportGp7(edited, settings);
		const written = file.write(edited, settings);
		edited.title = 'Changed since';
		expect(Buffer.compare(await written, before)).toBe(0);
		expect(Buffer.compare(await file.write(edited, settings), exportGp7(edited, settings))).toBe(0);
		expect(FakeDraftWorker.made).toHaveLength(1);
		file.close();
		expect(FakeDraftWorker.made[0].terminated).toBe(true);
	});

	it('says why a score cannot be written', async () => {
		FakeDraftWorker.problem = 'no such string';
		await expect(new DraftFile().write(score(), settings)).rejects.toThrow('no such string');
	});

	it('writes the file itself when the worker cannot be loaded, and tries it again next time', async () => {
		FakeDraftWorker.missing = true;
		const file = new DraftFile();
		const edited = score();
		const expected = exportGp7(edited, settings);
		expect(Buffer.compare(await file.write(edited, settings), expected)).toBe(0);
		FakeDraftWorker.missing = false;
		expect(Buffer.compare(await file.write(edited, settings), expected)).toBe(0);
		expect(FakeDraftWorker.made.map((worker) => worker.answered)).toEqual([0, 1]);
	});
});
