// The download being made from the loaded score, one at a time. A long song's
// WAV or MP3 takes a while, so it lives beside the player, not in the Download
// menu: the page shows it, and what went wrong, whatever menu is open.

import { EXPORTS, saveFile, type ExportFormat } from './export';
import type { TabPlayer } from './player.svelte';

export class FileExport {
	/** What is being made, and how far it is, 0 to 1; null when nothing is. */
	running = $state<{ format: ExportFormat; progress: number } | null>(null);
	/** Why the last one could not be made, for the page to show; null when it could. */
	failure = $state<string | null>(null);
	#abort: AbortController | null = null;

	/** Makes the file and hands it to the browser as `filename`. */
	async start(player: TabPlayer, format: ExportFormat, filename: string): Promise<void> {
		if (this.running) return;
		const info = EXPORTS[format];
		const abort = new AbortController();
		const { signal } = abort;
		this.#abort = abort;
		this.running = { format, progress: 0 };
		this.failure = null;
		player.renewMidi();
		try {
			const parts = await info.build(
				player,
				(progress) => {
					if (!signal.aborted && this.running) this.running.progress = progress;
				},
				signal
			);
			if (!signal.aborted) saveFile(parts, filename, info.type);
		} catch (error) {
			if (signal.aborted) return;
			this.failure = `The ${info.label} file could not be made: ${(error as Error).message}`;
		} finally {
			// A cancelled one is no longer this; another may be running by now.
			if (!signal.aborted) this.running = null;
		}
	}

	/** Stops the one being made; nothing is saved. */
	cancel(): void {
		this.#abort?.abort();
		this.running = null;
	}
}
