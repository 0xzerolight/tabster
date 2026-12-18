// Reads the sample maps of an SFZ instrument as a SoundFont bank, for
// build.ts: some sources (Karoryfer's) publish no SoundFont. Only what a map
// says of each region is read: its sample, its keys, its turn in a round
// robin, and how much louder and sharper it is to play. The source (sources.json) says which velocities each map answers:
// what an SFZ program does with them (key switches, filters on controllers)
// has no SoundFont counterpart.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
	BasicInstrument,
	BasicPreset,
	BasicSample,
	BasicSoundBank,
	SampleTypes,
	type GeneratorType
} from 'spessasynth_core';

/** One of an SFZ source's maps: a file of regions. */
export interface SfzMap {
	/** The file, inside the source. */
	file: string;
	/** The velocities its samples answer. */
	velocities: [number, number];
	/** Only its regions on these keys (as the file numbers them), from the first to the last. */
	keys?: [number, number];
}

/** How an SFZ source is read. */
export interface Sfz {
	maps: SfzMap[];
	/** The folder inside the source its sample paths start from; the map's own when absent. */
	samples?: string;
	/** Semitones its keys are from its pitch: some sets are mapped an octave up. */
	transpose?: number;
	/** Keeps one key of every so many, from the lowest, played on the keys left out too. */
	every?: number;
	/**
	 * Its samples have no pitch of their own (muted hits): the keys each of
	 * its keys (as the file numbers them) plays, as recorded on every one. A
	 * key not named is left out.
	 */
	unpitched?: Record<string, [number, number]>;
}

/** The SoundFont generator for how far a key moves the pitch, in cents. */
const SCALE_TUNING = 56 as GeneratorType;

/** A region of a map: the opcodes of its headers and its own. */
type Region = Record<string, string>;

/** The regions of an SFZ file, each with what its `<global>`, `<master>` and `<group>` say. */
export function regionsOf(text: string): Region[] {
	const levels = ['global', 'master', 'group', 'region'];
	const open: Region[] = [{}, {}, {}, {}];
	const regions: Region[] = [];
	let level = -1;
	const close = () => {
		if (level === 3) regions.push(Object.assign({}, ...open) as Region);
	};
	const lines = text.split(/\r?\n/).map((line) => line.replace(/\/\/.*$/, ''));
	for (const token of lines.join('\n').split(/(<\w+>)/)) {
		const header = /^<(\w+)>$/.exec(token)?.[1];
		if (header !== undefined) {
			close();
			level = levels.indexOf(header);
			// A header starts over what the ones under it said.
			for (let i = Math.max(level, 0); i < open.length; i++) open[i] = {};
			continue;
		}
		if (level < 0) continue;
		// A value runs to the next opcode or the end of its line (a sample's path may hold spaces).
		for (const [, name, value] of token.matchAll(/(\w+)=(.*?)(?=\s+\w+=|\s*$)/gm)) {
			open[level][name] = value.trim();
		}
	}
	close();
	return regions;
}

/** A WAV file's first channel and its sample rate: PCM of 16, 24 or 32 bits, or 32-bit float. */
export function readWav(file: string): { audio: Float32Array; sampleRate: number } {
	return parseWav(readFileSync(file), file);
}

/** The same of a WAV file's bytes; `file` names it in errors. */
export function parseWav(bytes: Buffer, file: string): { audio: Float32Array; sampleRate: number } {
	if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE')
		throw new Error(`${file} is not a WAV file`);
	let format: { tag: number; channels: number; sampleRate: number; bits: number } | null = null;
	for (let at = 12; at + 8 <= bytes.length;) {
		const id = bytes.toString('latin1', at, at + 4);
		const size = bytes.readUInt32LE(at + 4);
		const body = at + 8;
		if (id === 'fmt ') {
			const tag = bytes.readUInt16LE(body);
			format = {
				// An extensible format says what it holds in its sub-format's first two bytes.
				tag: tag === 0xfffe ? bytes.readUInt16LE(body + 24) : tag,
				channels: bytes.readUInt16LE(body + 2),
				sampleRate: bytes.readUInt32LE(body + 4),
				bits: bytes.readUInt16LE(body + 14)
			};
		} else if (id === 'data') {
			if (!format) throw new Error(`${file} has its samples before its format`);
			const { tag, channels, sampleRate, bits } = format;
			const width = bits / 8;
			const frames = Math.floor(Math.min(size, bytes.length - body) / (width * channels));
			const audio = new Float32Array(frames);
			for (let i = 0; i < frames; i++) {
				const offset = body + i * width * channels;
				if (tag === 3 && bits === 32) audio[i] = bytes.readFloatLE(offset);
				else if (tag === 1 && bits === 16) audio[i] = bytes.readInt16LE(offset) / 0x8000;
				else if (tag === 1 && bits === 24) audio[i] = bytes.readIntLE(offset, 3) / 0x800000;
				else if (tag === 1 && bits === 32) audio[i] = bytes.readInt32LE(offset) / 0x80000000;
				else throw new Error(`${file}: format ${tag} of ${bits} bits is not read`);
			}
			return { audio, sampleRate };
		}
		at = body + size + (size % 2);
	}
	throw new Error(`${file} has no samples`);
}

/** A whole number an opcode gives; SFZ also allows note names, which these sources do not use. */
function whole(region: Region, name: string, fallback?: number): number {
	const value = region[name];
	if (value === undefined && fallback !== undefined) return fallback;
	if (value === undefined || !/^-?\d+$/.test(value))
		throw new Error(`SFZ region of ${region.sample}: ${name}=${value} is not a number`);
	return Number(value);
}

/** A number an opcode gives, or 0. */
function decimal(region: Region, name: string): number {
	const value = Number(region[name] ?? 0);
	if (!Number.isFinite(value))
		throw new Error(`SFZ region of ${region.sample}: ${name}=${region[name]} is not a number`);
	return value;
}

/**
 * An SFZ source as a bank of one preset and one instrument, as build.ts reads
 * a SoundFont source: a zone per region, the takes of a key and strength named
 * in the order they take turns. `root` is the folder the source unpacked to.
 */
export function loadSfz(root: string, sfz: Sfz): BasicSoundBank {
	const shift = sfz.transpose ?? 0;
	const found = sfz.maps.flatMap((map) => {
		const file = path.join(root, map.file);
		const base = sfz.samples === undefined ? path.dirname(file) : path.join(root, sfz.samples);
		return regionsOf(readFileSync(file, 'utf8'))
			.map((region, order) => {
				const key = whole(region, 'key', -1);
				const low = whole(region, 'lokey', key);
				return {
					file: path.resolve(base, ...region.sample.split(/[\\/]/)),
					low,
					high: whole(region, 'hikey', key),
					centre: whole(region, 'pitch_keycenter', key < 0 ? low : key),
					turn: whole(region, 'seq_position', 1),
					// Decibels louder and cents sharper than recorded.
					volume: decimal(region, 'volume'),
					tune: Math.round(decimal(region, 'tune')),
					order,
					velocities: map.velocities
				};
			})
			.filter((region) => !map.keys || (region.low >= map.keys[0] && region.high <= map.keys[1]));
	});
	if (found.length === 0) throw new Error(`no SFZ regions in ${sfz.maps[0]?.file}`);
	const kept = found.filter((region) => !sfz.unpitched || sfz.unpitched[region.low]);
	const lows = [...new Set(kept.map((region) => region.low))].sort((a, b) => a - b);
	const top = Math.max(...kept.map((region) => region.high));
	const every = sfz.every ?? 1;

	const bank = new BasicSoundBank();
	const instrument = new BasicInstrument();
	instrument.name = 'SFZ';
	// The takes of a key and strength in their turn: build.ts tells them by their names' order.
	kept.sort(
		(a, b) =>
			a.low - b.low || a.velocities[0] - b.velocities[0] || a.turn - b.turn || a.order - b.order
	);
	const turns = new Map<string, number>();
	const read = new Set<string>();
	for (const region of kept) {
		const place = lows.indexOf(region.low);
		if (place % every !== 0) continue;
		const group = `${region.low}:${region.velocities[0]}`;
		// A map may give a sample several turns, to fill a longer round.
		if (read.has(`${group}:${region.file}`)) continue;
		read.add(`${group}:${region.file}`);
		const { audio, sampleRate } = readWav(region.file);
		if (region.volume !== 0) {
			const gain = 10 ** (region.volume / 20);
			for (let i = 0; i < audio.length; i++) audio[i] *= gain;
		}
		const turn = (turns.get(group) ?? 0) + 1;
		turns.set(group, turn);
		// The keys left out are those up to the next one kept, or to the top.
		const next = lows[place + every];
		const high = every === 1 ? region.high : next === undefined ? top : next - 1;
		const band = sfz.unpitched?.[region.low];
		const keys = band
			? { min: band[0], max: band[1] }
			: { min: region.low + shift, max: high + shift };
		const sample = new BasicSample(
			`${path.basename(region.file, '.wav').slice(0, 36)} #${String(turn).padStart(2, '0')}`,
			sampleRate,
			band ? band[0] : region.centre + shift,
			region.tune,
			SampleTypes.monoSample,
			0,
			audio.length - 1
		);
		sample.setAudioData(audio, sampleRate);
		bank.addSamples(sample);
		const zone = instrument.createZone(sample);
		zone.keyRange = keys;
		zone.velRange = { min: region.velocities[0], max: region.velocities[1] };
		// Every key plays it at the pitch it was recorded at.
		if (band) zone.setGenerator(SCALE_TUNING, 0);
	}
	bank.addInstruments(instrument);
	const preset = new BasicPreset(bank);
	preset.name = 'SFZ';
	preset.program = 0;
	preset.bankMSB = 0;
	preset.bankLSB = 0;
	preset.createZone(instrument);
	bank.addPresets(preset);
	return bank;
}
