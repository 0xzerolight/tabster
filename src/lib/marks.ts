// The owner's marks on a tab, shared by the server (checks) and the browser
// (labels): difficulty, favourite and learned.

import type { Difficulty } from '#lib/types.js';

/** Easiest first, as the pickers list them. */
export const DIFFICULTIES: readonly Difficulty[] = ['beginner', 'intermediate', 'advanced'];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
	beginner: 'Beginner',
	intermediate: 'Intermediate',
	advanced: 'Advanced'
};

export function isDifficulty(value: unknown): value is Difficulty {
	return (DIFFICULTIES as readonly unknown[]).includes(value);
}

/** The on/off marks, by the name their endpoint uses (`/api/tabs/[id]/favourite`). */
export type Mark = 'favourite' | 'learned';
