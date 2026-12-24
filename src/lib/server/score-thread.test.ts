import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScoreRejectedError } from './score';
import { mapFileBars, readScoreFile } from './score-thread';
import { fixtureBytes, fixtureGp7 } from './testing';

const text = (source: string) => new TextEncoder().encode(source);

/** Under 30 bytes that alphaTex expands into a hundred million beats. */
const BOMB = text(':4 3.3*100000000');

afterEach(() => vi.useRealTimers());

describe('the thread that reads tab files', () => {
	it('reads a file, and says why it cannot', async () => {
		const { format, metadata } = await readScoreFile(fixtureBytes('ode-to-joy'));
		expect(format).toBe('alphatex');
		expect(metadata).toMatchObject({ title: 'Ode to Joy', barCount: 8 });
		await expect(readScoreFile(text('\\title "x"\n\\nosuchtag 1\n:4 0.6'))).rejects.toMatchObject({
			name: 'ScoreRejectedError',
			code: 'unreadable',
			message: expect.stringMatching(/^Not a valid alphaTex file: line 2/) as unknown
		});
	});

	it('refuses a file that needs more memory than there is, and reads the next one', async () => {
		const [bomb, next] = await Promise.allSettled([
			readScoreFile(BOMB),
			readScoreFile(fixtureGp7('greensleeves'))
		]);
		expect(bomb).toMatchObject({
			status: 'rejected',
			reason: {
				name: 'ScoreRejectedError',
				code: 'unreadable',
				message: 'The file takes too much memory or time to read, so it cannot be used.'
			}
		});
		expect(next).toMatchObject({ status: 'fulfilled', value: { format: 'gp' } });
	}, 60_000);

	it('refuses a file that takes too long, and reads the next one', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const slow = readScoreFile(fixtureBytes('ode-to-joy'));
		const refused = expect(slow).rejects.toThrow(ScoreRejectedError);
		// The task has begun, but no answer can come in before the time is up.
		for (let turn = 0; turn < 10; turn++) await Promise.resolve();
		vi.advanceTimersByTime(60_000);
		await refused;
		expect((await readScoreFile(fixtureBytes('ode-to-joy'))).metadata.title).toBe('Ode to Joy');
	});

	it('maps the bars of two files', async () => {
		const file = fixtureBytes('ode-to-joy');
		expect(await mapFileBars(file, fixtureGp7('ode-to-joy'))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
	});
});
