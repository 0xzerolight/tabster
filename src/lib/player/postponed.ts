// Work that waits for a pause: put off again by every new call for it, and done
// early when something needs its result. The player makes an edited song's MIDI
// this way (`renewMidi`): not for every key typed, always before it plays.

export class Postponed {
	#work: () => void;
	#pause: number;
	#timer: ReturnType<typeof setTimeout> | null = null;

	/** `work` runs once nothing has asked for it for `pause` milliseconds. */
	constructor(work: () => void, pause: number) {
		this.#work = work;
		this.#pause = pause;
	}

	/** Asks for the work, or puts it off again: by at least `wait` milliseconds. */
	ask(wait = 0): void {
		this.cancel();
		this.#timer = setTimeout(() => this.now(), Math.max(wait, this.#pause));
	}

	/** Does the work at once if it is waiting; says whether it was. */
	now(): boolean {
		if (!this.cancel()) return false;
		this.#work();
		return true;
	}

	/** Drops the work; says whether it was waiting. */
	cancel(): boolean {
		if (this.#timer === null) return false;
		clearTimeout(this.#timer);
		this.#timer = null;
		return true;
	}
}
