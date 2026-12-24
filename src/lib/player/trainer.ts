// The speed trainer ("Speed up while looping"): the selected bars repeat, and
// after every so many repeats the speed goes up a step, until the target. The
// player (player.svelte.ts) says when the loop came round; this only counts,
// so the same loop always goes the same way.

import type { TrainerSettings } from './state';

/** How far it is: the speed in percent, and how often the bars were repeated at it. */
export interface Training {
	speed: number;
	repeats: number;
}

/** Where it is once the bars were repeated again. */
export function afterRepeat({ speed, repeats }: Training, settings: TrainerSettings): Training {
	if (speed >= settings.target) return { speed, repeats: 0 };
	if (repeats + 1 < settings.every) return { speed, repeats: repeats + 1 };
	return { speed: Math.min(speed + settings.step, settings.target), repeats: 0 };
}
