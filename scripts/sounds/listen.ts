// Renders tabs through alphaTab's own synthesizer with several SoundFonts, for
// choosing and tuning Tabster's by ear:
//
//   node scripts/sounds/run.js listen <out-dir> [--tabs <dir>] <name>=<file>[+<file>...][:realism] ...
//
// Each name is one candidate: its files are loaded in order, later ones
// replacing the earlier ones' presets. `:realism` plays it as the app does,
// with takes, technique sounds and ringing strings (src/lib/player/realism.ts):
// only for a SoundFont built by build.ts, whose banks it switches to (the
// table of a candidate's banks is the .json the build wrote beside it, the
// app's when there is none). Every demo here and every e2e fixture is rendered with every
// candidate into <out-dir> as MP3 (needs `lame`), beside an index.html to
// compare them. For each it prints what a browser would pay: the samples
// alphaTab decodes for the song (Float32) and the time that takes.
//
// `<name>=@<dir>/<stored>` is a column rendered earlier: candidate <stored> of
// the page in <dir>, copied as it is. That is how a page shows the sounds of
// before a change beside today's: the code that made them is gone.
//
// `--tabs <dir>` plays the tab files of a folder (any format alphaTab reads) in
// place of the demos: songs of your own, which an ear knows better than a demo.
// Keep that folder out of the repo, which holds no tabs but its own
// (.sounds-cache/ is ignored).

import * as alphaTab from '@coderline/alphatab';
import { execFile } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { leaveDrumChannel } from '../../src/lib/player/banks.ts';
import { usualSounds, type SoundTable } from '../../src/lib/player/realism.ts';
import { SOUNDS, TRIMS } from '../../src/lib/player/sound-set.ts';
import { songExporter, type RenderOptions } from '../../src/lib/player/synth-export.ts';
import { encodeWav } from '../../src/lib/player/wav.ts';

const run = promisify(execFile);
const ROOT = path.resolve(import.meta.dirname, '../..');
export const SAMPLE_RATE = 44100;

/** What a rendering cost and how loud it came out. */
export interface Rendering {
	file: string;
	/** Float32 sample memory alphaTab decoded for the song, in MB. */
	decoded: number;
	/** Milliseconds to read the SoundFonts and decode the song's samples. */
	load: number;
	/** Seconds of audio rendered per second of work. */
	speed: number;
	peak: number;
	/** Loudness in LUFS (see `loudness`). */
	loudness: number;
}

export interface Piece {
	name: string;
	file: string;
}

export function pieces(tabs?: string): Piece[] {
	if (tabs !== undefined) {
		return readdirSync(tabs)
			.sort()
			.map((file) => ({ name: path.parse(file).name, file: path.join(tabs, file) }));
	}
	const dirs = [path.join(import.meta.dirname, 'demos'), path.join(ROOT, 'e2e/fixtures')];
	return dirs.flatMap((dir) =>
		readdirSync(dir)
			.filter((file) => file.endsWith('.alphatex'))
			.sort()
			.map((file) => ({ name: file.replace(/\.alphatex$/, ''), file: path.join(dir, file) }))
	);
}

/** The Float32 sample data alphaTab's synthesizer holds (its presets are internal). */
function decodedBytes(synthesizer: unknown): number {
	const synth = synthesizer as { presets?: { regions: { samples: Float32Array }[] }[] };
	const seen = new Set<Float32Array>();
	for (const preset of synth.presets ?? []) {
		for (const region of preset.regions) seen.add(region.samples);
	}
	let bytes = 0;
	for (const samples of seen) bytes += samples.byteLength;
	return bytes;
}

export interface Audio {
	chunks: Float32Array[];
	/** Float32 sample memory alphaTab decoded for the song, in bytes. */
	decoded: number;
	/** Milliseconds to read the SoundFonts and decode the song's samples. */
	load: number;
	/** Seconds of audio rendered per second of work. */
	speed: number;
	peak: number;
	/** Loudness in LUFS (see `loudness`). */
	loudness: number;
}

/**
 * Renders a tab (alphaTex, or the bytes of a file in any format alphaTab
 * reads) with the given SoundFonts, as the browser's synthesizer would play
 * it: with the app's playing realism for a SoundFont with these `sounds`, or
 * as alphaTab makes its MIDI.
 */
export function renderAudio(
	tab: string | Uint8Array,
	soundFonts: Uint8Array[],
	sounds: SoundTable | null = null,
	options: RenderOptions = {}
): Audio {
	const settings = new alphaTab.Settings();
	const score =
		typeof tab === 'string'
			? alphaTab.importer.ScoreLoader.loadAlphaTex(tab, settings)
			: alphaTab.importer.ScoreLoader.loadScoreFromBytes(tab, settings);
	leaveDrumChannel(score);
	const mix = {
		sampleRate: SAMPLE_RATE,
		masterVolume: 1,
		trackVolume: new Map(),
		trackPitch: new Map()
	};
	const loadStart = performance.now();
	// Each track as the player plays it before its owner chooses a sound.
	const trackSounds = sounds ? usualSounds(score, sounds) : undefined;
	const exporter = songExporter(score, settings, soundFonts, mix, sounds, {
		trackSounds,
		...options
	});
	const load = performance.now() - loadStart;

	const renderStart = performance.now();
	const chunks: Float32Array[] = [];
	let peak = 0;
	let count = 0;
	for (;;) {
		const chunk = exporter.render(500);
		if (!chunk) break;
		chunks.push(chunk.samples);
		for (const value of chunk.samples) peak = Math.max(peak, Math.abs(value));
		count += chunk.samples.length;
	}
	const speed = count / 2 / SAMPLE_RATE / ((performance.now() - renderStart) / 1000);
	return {
		chunks,
		decoded: decodedBytes(exporter.synthesizer),
		load,
		speed,
		peak,
		loudness: loudness(chunks, SAMPLE_RATE)
	};
}

/** A biquad filter, coefficients normalised to a0 = 1. */
function biquad(b0: number, b1: number, b2: number, a1: number, a2: number) {
	let x1 = 0;
	let x2 = 0;
	let y1 = 0;
	let y2 = 0;
	return (x: number) => {
		const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
		x2 = x1;
		x1 = x;
		y2 = y1;
		y1 = y;
		return y;
	};
}

/** ITU-R BS.1770's K-weighting (a high shelf, then a high pass), as libebur128 derives it for any sample rate. */
function kWeighting(sampleRate: number): (x: number) => number {
	let K = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
	let Q = 0.7071752369554196;
	const Vh = 10 ** (3.999843853973347 / 20);
	const Vb = Vh ** 0.4996667741545416;
	let a0 = 1 + K / Q + K * K;
	const shelf = biquad(
		(Vh + (Vb * K) / Q + K * K) / a0,
		(2 * (K * K - Vh)) / a0,
		(Vh - (Vb * K) / Q + K * K) / a0,
		(2 * (K * K - 1)) / a0,
		(1 - K / Q + K * K) / a0
	);
	K = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
	Q = 0.5003270373238773;
	a0 = 1 + K / Q + K * K;
	const highPass = biquad(1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0);
	return (x) => highPass(shelf(x));
}

/**
 * The integrated loudness of interleaved stereo, in LUFS, as ITU-R BS.1770-4
 * measures it: K-weighted, over 400 ms blocks every 100 ms, gated at -70 LUFS
 * and then at 10 LU below the mean. -Infinity when nothing is loud enough.
 */
export function loudness(chunks: Float32Array[], sampleRate: number): number {
	const left = kWeighting(sampleRate);
	const right = kWeighting(sampleRate);
	const step = Math.round(0.1 * sampleRate);
	const steps: number[] = [];
	let power = 0;
	let frames = 0;
	for (const chunk of chunks) {
		for (let i = 0; i + 1 < chunk.length; i += 2) {
			const l = left(chunk[i]);
			const r = right(chunk[i + 1]);
			power += l * l + r * r;
			if (++frames === step) {
				steps.push(power / step);
				power = 0;
				frames = 0;
			}
		}
	}
	const blocks: number[] = [];
	for (let i = 0; i + 4 <= steps.length; i++)
		blocks.push((steps[i] + steps[i + 1] + steps[i + 2] + steps[i + 3]) / 4);
	const lufs = (block: number) => -0.691 + 10 * Math.log10(block);
	const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
	const audible = blocks.filter((block) => lufs(block) > -70);
	if (audible.length === 0) return -Infinity;
	const gate = lufs(mean(audible)) - 10;
	return lufs(mean(audible.filter((block) => lufs(block) > gate)));
}

export async function render(
	piece: Piece,
	soundFonts: Uint8Array[],
	out: string,
	sounds: SoundTable | null = null,
	trims: Readonly<Record<number, number>> = TRIMS,
	amps?: RenderOptions['amps']
): Promise<Rendering> {
	const tab = piece.file.endsWith('.alphatex')
		? readFileSync(piece.file, 'utf8')
		: new Uint8Array(readFileSync(piece.file));
	const audio = renderAudio(tab, soundFonts, sounds, { trims, amps });
	const wav = out.replace(/\.mp3$/, '.wav');
	writeFileSync(wav, encodeWav(audio.chunks, { sampleRate: SAMPLE_RATE, channels: 2 }));
	await run('lame', ['--quiet', '-V', '2', wav, out]);
	rmSync(wav);
	return {
		file: path.basename(out),
		decoded: audio.decoded / 1e6,
		load: audio.load,
		speed: audio.speed,
		peak: audio.peak,
		loudness: audio.loudness
	};
}

export function page(
	title: string,
	names: string[],
	rows: [Piece, (Rendering | null)[]][]
): string {
	const cell = (r: Rendering | null) =>
		r
			? `<td><audio controls preload="none" src="${r.file}"></audio><small>${r.decoded.toFixed(0)} MB decoded · ${r.load.toFixed(0)} ms · ${r.loudness.toFixed(1)} LUFS, peak ${r.peak.toFixed(2)}</small></td>`
			: '<td></td>';
	return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>
body { font: 14px system-ui, sans-serif; margin: 1.5rem; }
table { border-collapse: collapse; }
th, td { border: 1px solid #ccc; padding: .4rem; vertical-align: top; text-align: left; }
audio { display: block; width: 15rem; }
small { color: #666; }
</style></head><body>
<h1>${title}</h1>
<p>Each column is one candidate, rendered by the synthesizer the browser plays.</p>
<table><tr><th>Tab</th>${names.map((name) => `<th>${name}</th>`).join('')}</tr>
${rows.map(([piece, renderings]) => `<tr><th>${piece.name}</th>${renderings.map(cell).join('')}</tr>`).join('\n')}
</table></body></html>
`;
}

/** What a page's candidates rendered, by candidate and piece: kept beside the page, for later pages. */
type Stored = Record<string, Record<string, Rendering>>;
const STORED = 'renderings.json';

/** A column of the page: renders a piece into `out`, or has nothing for it. */
interface Candidate {
	name: string;
	render(piece: Piece, out: string): Promise<Rendering | null>;
}

function candidate(spec: string): Candidate {
	const [name, rest] = spec.split('=');
	if (rest.startsWith('@')) {
		const dir = path.dirname(rest.slice(1));
		const stored = (JSON.parse(readFileSync(path.join(dir, STORED), 'utf8')) as Stored)[
			path.basename(rest)
		];
		if (!stored) throw new Error(`${dir} has no candidate "${path.basename(rest)}"`);
		return {
			name,
			render: (piece, out) => {
				const rendering = stored[piece.name];
				if (!rendering) return Promise.resolve(null);
				copyFileSync(path.join(dir, rendering.file), out);
				return Promise.resolve({ ...rendering, file: path.basename(out) });
			}
		};
	}
	const [list, flag] = rest.split(':');
	const files = list.split('+');
	const soundFonts = files.map((file) => new Uint8Array(readFileSync(file)));
	const table = files[files.length - 1].replace(/\.sf3$/, '.json');
	const { sounds, trims, amps } = existsSync(table)
		? (JSON.parse(readFileSync(table, 'utf8')) as {
				sounds: SoundTable;
				trims: Record<number, number>;
				amps?: RenderOptions['amps'];
			})
		: { sounds: SOUNDS, trims: TRIMS };
	return {
		name,
		render: (piece, out) =>
			render(piece, soundFonts, out, flag === 'realism' ? sounds : null, trims, amps)
	};
}

/** node scripts/sounds/run.js listen <out-dir> [--tabs <dir>] <name>=<file>[+<file>...][:realism] | <name>=@<dir>/<stored> ... */
export async function main(args: string[]): Promise<void> {
	const [out, ...rest] = args;
	const tabs = rest[0] === '--tabs' ? rest[1] : undefined;
	const specs = rest[0] === '--tabs' ? rest.slice(2) : rest;
	if (!out || specs.length === 0) {
		throw new Error(
			'usage: node scripts/sounds/run.js listen <out-dir> [--tabs <dir>] <name>=<file>[+<file>...][:realism] | <name>=@<dir>/<stored> ...'
		);
	}
	mkdirSync(out, { recursive: true });
	const candidates = specs.map(candidate);
	const stored: Stored = Object.fromEntries(candidates.map((c) => [c.name, {}]));
	const rows: [Piece, (Rendering | null)[]][] = [];
	for (const piece of pieces(tabs)) {
		const renderings: (Rendering | null)[] = [];
		for (const candidate of candidates) {
			const rendering = await candidate.render(
				piece,
				path.join(out, `${piece.name}--${candidate.name}.mp3`)
			);
			renderings.push(rendering);
			if (!rendering) continue;
			stored[candidate.name][piece.name] = rendering;
			console.log(
				`${piece.name.padEnd(20)} ${candidate.name.padEnd(12)} ${rendering.decoded.toFixed(1).padStart(6)} MB ${rendering.load.toFixed(0).padStart(6)} ms ${rendering.speed.toFixed(0).padStart(4)}x ${rendering.loudness.toFixed(1).padStart(6)} LUFS peak ${rendering.peak.toFixed(2)}`
			);
		}
		rows.push([piece, renderings]);
	}
	writeFileSync(path.join(out, STORED), JSON.stringify(stored, null, '\t'));
	writeFileSync(
		path.join(out, 'index.html'),
		page(
			'Tabster sound bench',
			candidates.map((c) => c.name),
			rows
		)
	);
	console.log(`Open ${path.join(out, 'index.html')}`);
}
