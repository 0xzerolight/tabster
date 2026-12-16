// Touch on the notation does what the mouse does. alphaTab reads mouse events
// only: a tap reaches it as the browser's mouse events and seeks, but a drag
// scrolls the notation. So a long press selects the bar under the finger and
// dragging on extends the selection, as a mouse drag does; a double tap plays
// from the beat the first tap moved to, as a double click does.

/** How long a finger holds still before the press selects. */
export const LONG_PRESS_MS = 450;
/** The most time between the two taps of a double tap. */
export const DOUBLE_TAP_MS = 350;
/** How far a finger may move, in CSS pixels, and still be holding still. */
export const SLOP = 10;

export interface Point {
	x: number;
	y: number;
}

export interface TouchHandlers {
	/** A long press began here. */
	pressStart(point: Point): void;
	pressMove(point: Point): void;
	/** The press ended there; null when it was cancelled (another finger, the browser). */
	pressEnd(point: Point | null): void;
	/** A second tap close to the first. */
	doubleTap(point: Point): void;
}

export interface Timer {
	set(ms: number, run: () => void): unknown;
	clear(handle: unknown): void;
}

const browserTimer: Timer = {
	set: (ms, run) => setTimeout(run, ms),
	clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** One finger's taps and long presses, fed the touch events of an element. */
export class TouchGestures {
	#handlers: TouchHandlers;
	#timer: Timer;
	/** Where the finger went down; null while no single finger is down. */
	#origin: Point | null = null;
	#last: Point | null = null;
	#pending: unknown = null;
	#pressing = false;
	#moved = false;
	/** The last tap, for a double tap. */
	#tap: { point: Point; time: number } | null = null;

	constructor(handlers: TouchHandlers, timer: Timer = browserTimer) {
		this.#handlers = handlers;
		this.#timer = timer;
	}

	/** Whether a finger is down (the browser's long-press menu must not open). */
	get touching(): boolean {
		return this.#origin !== null;
	}

	/** A finger went down; `fingers` are now on the screen. Two or more are the browser's (pinch). */
	start(point: Point, fingers: number): void {
		this.cancel();
		if (fingers !== 1) return;
		this.#origin = this.#last = point;
		this.#moved = false;
		this.#pending = this.#timer.set(LONG_PRESS_MS, () => {
			this.#pending = null;
			this.#pressing = true;
			this.#tap = null;
			this.#handlers.pressStart(point);
		});
	}

	/** The finger moved; true when the move is the press's, so the page must not scroll. */
	move(point: Point): boolean {
		if (!this.#origin) return false;
		this.#last = point;
		if (this.#pressing) {
			this.#handlers.pressMove(point);
			return true;
		}
		if (!this.#moved && distance(point, this.#origin) > SLOP) {
			// A scroll, not a press.
			this.#moved = true;
			this.#stopTimer();
		}
		return false;
	}

	/**
	 * The finger lifted at `time` (ms). True when the browser must not turn the
	 * touch into mouse events: after a press, and for a double tap's second tap.
	 */
	end(time: number): boolean {
		const origin = this.#origin;
		this.#stopTimer();
		this.#origin = null;
		if (this.#pressing) {
			this.#pressing = false;
			this.#handlers.pressEnd(this.#last);
			return true;
		}
		if (!origin || this.#moved) {
			this.#tap = null;
			return false;
		}
		const tap = this.#tap;
		if (tap && time - tap.time <= DOUBLE_TAP_MS && distance(tap.point, origin) <= SLOP * 3) {
			this.#tap = null;
			this.#handlers.doubleTap(origin);
			return true;
		}
		this.#tap = { point: origin, time };
		return false;
	}

	/** The touch was cancelled: a press in progress is dropped. */
	cancel(): void {
		this.#stopTimer();
		this.#origin = null;
		if (this.#pressing) {
			this.#pressing = false;
			this.#handlers.pressEnd(null);
		}
	}

	#stopTimer(): void {
		if (this.#pending !== null) this.#timer.clear(this.#pending);
		this.#pending = null;
	}
}
