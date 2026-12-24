// Writes the editor's drafts as Guitar Pro files off the page's thread (see
// draft-file.ts): one request at a time, each answered once.

import { writeGp7, type Gp7Request } from '#lib/player/gp7.js';
import type { DraftFileAnswer } from './draft-file';

/** The worker's global scope (the project's types are the page's, not a worker's). */
const scope = self as unknown as {
	postMessage(message: DraftFileAnswer, transfer: Transferable[]): void;
	onmessage: ((event: MessageEvent<Gp7Request>) => void) | null;
};

scope.onmessage = (event) => {
	try {
		const bytes = writeGp7(event.data);
		scope.postMessage({ bytes }, [bytes.buffer]);
	} catch (error) {
		scope.postMessage({ problem: (error as Error).message }, []);
	}
};
