// How the tuner's dial moves: the needle glides to each reading instead of
// jumping there, and the cents in words keep still while the reading wavers
// between two of them. No DOM.

/** The cents the dial's scale reaches to either side. */
export const DIAL_CENTS = 50;
/** Where the needle stops for a note further off than the scale reaches: just past its last tick. */
export const DIAL_STOP = 53;

/** In this many milliseconds the needle covers about two thirds of the way to a reading. */
const GLIDE = 90;
/** Closer to the reading than this, in cents, the needle is there. */
const THERE = 0.05;

/** Where on the dial a reading is, in cents: the reading itself, or the stop on its side. */
export function needleTarget(cents: number): number {
	return Math.abs(cents) > DIAL_CENTS ? Math.sign(cents) * DIAL_STOP : cents;
}

/** The needle's place `elapsed` milliseconds on, on its way from `shown` to `target`. */
export function glide(shown: number, target: number, elapsed: number): number {
	const next = target + (shown - target) * Math.exp(-elapsed / GLIDE);
	return Math.abs(next - target) < THERE ? target : next;
}

/**
 * The whole cents to say: those said before (`said`) until the reading is a
 * full cent from them, so a reading that wavers around 26.5 does not flip
 * between 26 and 27.
 */
export function steadyCents(said: number | null, cents: number): number {
	return said !== null && Math.abs(cents - said) < 1 ? said : Math.round(cents);
}
