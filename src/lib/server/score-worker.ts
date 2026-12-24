// The thread that reads tab files (started by score-thread.ts): alphaTab
// parses a file here and not in the server's own thread, because a crafted
// file of a few bytes can take all the memory there is or run for hours, and
// a long song's sync mapping takes seconds in which nothing else is answered.

import { parentPort } from 'node:worker_threads';
import { barMapOf } from './bar-map';
import { parseScore, readMetadata, ScoreRejectedError } from './score';
import type { RejectionCode, ScoreFile } from './score';

/** What the thread can be asked to do, by name. */
const tasks = {
	/** Reads a tab file. */
	read(bytes: Uint8Array): ScoreFile {
		const { score, format } = parseScore(bytes);
		return { format, metadata: readMetadata(score) };
	},
	/** Where each bar of the older file is in the newer one (bar-map.ts). */
	mapBars(older: Uint8Array, newer: Uint8Array): number[] {
		return barMapOf(
			() => parseScore(older).score,
			() => parseScore(newer).score
		);
	}
};

export type Tasks = typeof tasks;
export type TaskName = keyof Tasks;

export interface TaskRequest<Name extends TaskName = TaskName> {
	name: Name;
	args: Parameters<Tasks[Name]>;
}

/** The answer to the one task running: its result, a refused file, or a defect. */
export type TaskAnswer =
	{ result: unknown } | { rejected: { code: RejectionCode; message: string } } | { error: unknown };

function answer({ name, args }: TaskRequest): TaskAnswer {
	try {
		return { result: (tasks[name] as (...args: Uint8Array[]) => unknown)(...args) };
	} catch (error) {
		if (!(error instanceof ScoreRejectedError)) return { error };
		return { rejected: { code: error.code, message: error.message } };
	}
}

parentPort!.on('message', (request: TaskRequest) => parentPort!.postMessage(answer(request)));
