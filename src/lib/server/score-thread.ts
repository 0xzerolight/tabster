// The server's side of the thread that reads tab files (score-worker.ts). One
// thread runs for the whole server and takes one task at a time, so its memory
// limit is the limit. A file that needs more memory or time than that ends the
// thread: the file counts as unreadable, and the next task gets a new thread.

import { getHeapStatistics } from 'node:v8';
import { Worker } from 'node:worker_threads';
import { ScoreRejectedError, type ScoreFile } from './score';
import type { TaskAnswer, TaskName, TaskRequest, Tasks } from './score-worker';
import workerFile from './score-worker.ts?node-worker';

/**
 * The thread's heap, in MB: what Node gives a whole process on this machine
 * (about half its memory), and no more than 2 GB. A dense song of 8 tracks and
 * 250 bars takes 0.7 GB to read as Guitar Pro 7 and 0.9 GB to map its bars.
 */
const MAX_HEAP_MB = Math.min(2048, Math.floor(getHeapStatistics().heap_size_limit / 1024 ** 2));

/** How long each task may run, in milliseconds, and what is said when it does not finish. */
const TASKS: Record<TaskName, { limit: number; tooMuch: string }> = {
	read: {
		limit: 60_000,
		tooMuch: 'The file takes too much memory or time to read, so it cannot be used.'
	},
	// Reads, writes and compares two whole songs: a minute or more on a small server.
	mapBars: {
		limit: 300_000,
		tooMuch:
			'Moving the audio’s sync points to the bars of the other revision takes too much memory or time.'
	}
};

interface Job {
	/** What is said when the task ends the thread. */
	tooMuch: string;
	resolve: (result: unknown) => void;
	reject: (error: unknown) => void;
}

let thread: Worker | null = null;
/** The task the thread works on. */
let job: Job | null = null;
/** The task before the next one. */
let last: Promise<unknown> = Promise.resolve();

/** The thread is over: its task, if it has one, fails and the next one gets a new thread. */
function lose(worker: Worker, error?: Error): void {
	if (thread !== worker) return;
	thread = null;
	job?.reject(error ?? new ScoreRejectedError('unreadable', job.tooMuch));
}

function start(): Worker {
	const worker = new Worker(workerFile, {
		resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB }
	});
	worker.on('message', (answer: TaskAnswer) => {
		if (thread !== worker) return;
		if ('result' in answer) job?.resolve(answer.result);
		else if ('error' in answer) job?.reject(answer.error);
		else job?.reject(new ScoreRejectedError(answer.rejected.code, answer.rejected.message));
	});
	// Anything but the memory limit is a defect, not the file: it is thrown as it is.
	worker.on('error', (error: NodeJS.ErrnoException) =>
		lose(worker, error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? undefined : error)
	);
	return worker;
}

function run<Name extends TaskName>(
	name: Name,
	...args: Parameters<Tasks[Name]>
): Promise<ReturnType<Tasks[Name]>> {
	const { limit, tooMuch } = TASKS[name];
	const done = last.then(async () => {
		const worker = (thread ??= start());
		const timer = setTimeout(() => {
			void worker.terminate();
			lose(worker);
		}, limit);
		worker.ref();
		try {
			return await new Promise<ReturnType<Tasks[Name]>>((resolve, reject) => {
				job = { resolve: resolve as Job['resolve'], reject, tooMuch };
				worker.postMessage({ name, args } satisfies TaskRequest<Name>);
			});
		} finally {
			job = null;
			clearTimeout(timer);
			// An idle thread does not keep the process running.
			worker.unref();
		}
	});
	last = done.catch(() => {});
	return done;
}

/** Reads a tab file. Throws ScoreRejectedError for one alphaTab cannot read. */
export const readScoreFile = (bytes: Uint8Array): Promise<ScoreFile> => run('read', bytes);

/** Where each bar of the older file is in the newer one; -1 for a bar that is gone. */
export const mapFileBars = (older: Uint8Array, newer: Uint8Array): Promise<number[]> =>
	run('mapBars', older, newer);
