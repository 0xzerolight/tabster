// Written by scripts/sounds/calibrate.ts: do not edit.

import type { AmpSettings } from './amp';

/**
 * The amp sounds: each fitted to FreePats' recordings of its electric guitar
 * through an amp, but the overdriven one, which is the distortion's with the
 * gain turned down.
 */
export const AMPS = {
	jazz: {
		drive: 0,
		tight: 30,
		push: 0,
		stages: 0,
		gain: 0,
		bias: 0,
		smooth: 8000,
		power: -12.1,
		sag: 0.1,
		lowCut: 40,
		highCut: 10000,
		steep: false,
		bands: [3.1, 3.5, 2.1, -5.5, -5.2, -6.7, -7, 0.4, 4, 9.6, 2.5]
	},
	clean: {
		drive: 0,
		tight: 30,
		push: 0,
		stages: 0,
		gain: 0,
		bias: 0,
		smooth: 8000,
		power: -12.1,
		sag: 0,
		lowCut: 40,
		highCut: 13000,
		steep: false,
		bands: [-1.4, 10.8, 1.8, -1, -2.7, -3.9, -7.9, 1, 0.3, 4, -0.5]
	},
	overdrive: {
		drive: 20,
		tight: 80,
		push: 5.3,
		stages: 2,
		gain: 14,
		bias: 0.39,
		smooth: 17846,
		power: -7.7,
		sag: 0.58,
		lowCut: 60,
		highCut: 4500,
		steep: false,
		bands: [3.9, 9.7, -0.4, -2.8, -7, -4.8, -6.3, -0.7, 1.3, 4.6, 1.5]
	},
	distortion: {
		drive: 30,
		tight: 109,
		push: 5.3,
		stages: 3,
		gain: 20,
		bias: 0.39,
		smooth: 17846,
		power: -7.7,
		sag: 0.58,
		lowCut: 60,
		highCut: 4500,
		steep: false,
		bands: [3.9, 9.7, -0.4, -2.8, -7, -4.8, -6.3, -0.7, 1.3, 4.6, 1.5]
	}
} satisfies Record<string, AmpSettings>;
