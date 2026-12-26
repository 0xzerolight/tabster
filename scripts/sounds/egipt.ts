// Tries the EG-IPT dataset as the electric guitars' samples: a Gibson SG
// recorded direct on every fret of every string, with the playing techniques
// played for real (palm mutes, hammer-ons, harmonics). CC BY 4.0, by Marco
// Fiorini, Nicolas Brochec, Joakim Borg and Riccardo Pasini
// (https://doi.org/10.5281/zenodo.15205644).
//
//   node scripts/sounds/run.js egipt
//
// The set is one 23.7 GB zip. This reads the zip's directory and then only
// the bytes of the files it wants (the bridge pickup's direct signal, plain
// and palm-muted notes), by ranged requests; halves their 96 kHz; measures
// each (pitch, level, noise, length) and writes, under .sounds-cache/egipt/,
// the samples, SFZ maps of them and a recipe: Tabster's, with the electric
// guitars from this set. Build and hear it with
//
//   node scripts/sounds/run.js build .sounds-cache/egipt/recipe.json .sounds-cache/egipt/candidate.sf3
//   node scripts/sounds/run.js listen <out> egipt=.sounds-cache/egipt/candidate.sf3:realism
//
// A trial, not part of the app's sounds: of this set tabster.json plays only
// the palm mutes, which mutes.ts makes.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';
import { attackStart, CACHE, SOURCES, type MelodicPart, type Recipe } from './build.ts';
import { parseWav } from './sfz.ts';

const SOURCE = 'eg-ipt';
const OUT = path.join(CACHE, 'egipt');
/** The pickup and signal taken: the bridge humbucker, straight from the guitar. */
const FOLDER = 'EG-IPT/HB-bridge/DI';
/** The techniques taken, as the set names their folders. */
const TECHNIQUES = ['ordinario', 'muted'] as const;
/** The peak, in decibels, each plain note is brought to. */
const PEAK = -1;
type Technique = (typeof TECHNIQUES)[number];

/** A file in the zip: where its bytes are. */
export interface Entry {
	name: string;
	method: number;
	crc: number;
	packed: number;
	size: number;
	offset: number;
}

/** A zip on a server: where it is, where its directory is kept once read, and, for one stored inside another, which of that one's bytes it is. */
export interface Zip {
	url: string;
	kept: string;
	from?: number;
	size?: number;
}

const EGIPT: Zip = { url: SOURCES[SOURCE].url, kept: path.join(OUT, 'directory.json') };

/** Some of a zip's bytes: from one to another, or its last ones. */
async function range(zip: Zip, from: number, to?: number): Promise<Buffer> {
	const start = zip.from ?? 0;
	const bytes =
		to !== undefined
			? `${start + from}-${start + to}`
			: zip.size !== undefined
				? `${start + zip.size - from}-${start + zip.size - 1}`
				: `-${from}`;
	// The host refuses Node's own client name.
	const response = await fetch(zip.url, {
		headers: { Range: `bytes=${bytes}`, 'User-Agent': 'sounds-fetch/1.0' }
	});
	if (response.status !== 206) throw new Error(`${zip.url}: HTTP ${response.status}`);
	return Buffer.from(await response.arrayBuffer());
}

/** Where a file stored in a zip starts in it: after its own header, whose name and extra field have a length of their own there. */
export async function startOf(zip: Zip, { offset }: Entry): Promise<number> {
	const header = await range(zip, offset, offset + 29);
	return offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
}

/** The zip's directory (kept once read): a zip lists its files at its end. */
export async function directory(zip: Zip = EGIPT): Promise<Entry[]> {
	const { kept } = zip;
	if (existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8')) as Entry[];
	const tail = await range(zip, 65536);
	// A zip over 4 GB says where its directory is in its 64-bit end record.
	const large = tail.lastIndexOf(Buffer.from('PK\x06\x06', 'latin1'));
	const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
	if (end < 0) throw new Error(`${zip.url} has no end record`);
	const size = large < 0 ? tail.readUInt32LE(end + 12) : Number(tail.readBigUInt64LE(large + 40));
	const start = large < 0 ? tail.readUInt32LE(end + 16) : Number(tail.readBigUInt64LE(large + 48));
	const bytes = await range(zip, start, start + size - 1);
	const entries: Entry[] = [];
	for (let at = 0; at < bytes.length && bytes.readUInt32LE(at) === 0x02014b50;) {
		const nameLength = bytes.readUInt16LE(at + 28);
		const extraLength = bytes.readUInt16LE(at + 30);
		const entry: Entry = {
			name: bytes.toString('utf8', at + 46, at + 46 + nameLength),
			method: bytes.readUInt16LE(at + 10),
			crc: bytes.readUInt32LE(at + 16),
			packed: bytes.readUInt32LE(at + 20),
			size: bytes.readUInt32LE(at + 24),
			offset: bytes.readUInt32LE(at + 42)
		};
		// Sizes and offsets past 4 GB are in the 64-bit extra field, in this order.
		const extraEnd = at + 46 + nameLength + extraLength;
		for (let extra = at + 46 + nameLength; extra + 4 <= extraEnd;) {
			const id = bytes.readUInt16LE(extra);
			const extraSize = bytes.readUInt16LE(extra + 2);
			if (id === 1) {
				let value = extra + 4;
				for (const field of ['size', 'packed', 'offset'] as const) {
					if (entry[field] !== 0xffffffff) continue;
					entry[field] = Number(bytes.readBigUInt64LE(value));
					value += 8;
				}
			}
			extra += 4 + extraSize;
		}
		entries.push(entry);
		at = extraEnd + bytes.readUInt16LE(at + 32);
	}
	mkdirSync(path.dirname(kept), { recursive: true });
	writeFileSync(kept, JSON.stringify(entries));
	return entries;
}

/**
 * The recordings under a folder of the set (those `only` picks, by name
 * without `.wav`), read from the zip in as few requests as their place in it
 * allows.
 */
export async function files(
	entries: Entry[],
	folder: string,
	only: (name: string) => boolean = () => true,
	zip: Zip = EGIPT
): Promise<{ name: string; bytes: Buffer }[]> {
	const wanted = entries
		.filter(
			(entry) =>
				entry.name.startsWith(`${folder}/`) &&
				/\.(wav|csv)$/.test(entry.name) &&
				only(path.basename(entry.name, '.wav'))
		)
		.sort((a, b) => a.offset - b.offset);
	const out: { name: string; bytes: Buffer }[] = [];
	/** Bytes a file's own header may take before its data: 30, its name and its extra fields. */
	const header = (entry: Entry) => 30 + Buffer.byteLength(entry.name) + 256;
	const most = 64 * 1024 * 1024;
	for (let first = 0; first < wanted.length;) {
		let last = first;
		const from = wanted[first].offset;
		const endOf = (entry: Entry) => entry.offset + header(entry) + entry.packed;
		while (last + 1 < wanted.length && endOf(wanted[last + 1]) - from <= most) last++;
		const chunk = await range(zip, from, endOf(wanted[last]) - 1);
		for (const entry of wanted.slice(first, last + 1)) {
			const at = entry.offset - from;
			if (chunk.readUInt32LE(at) !== 0x04034b50) throw new Error(`${entry.name}: no file header`);
			const data = at + 30 + chunk.readUInt16LE(at + 26) + chunk.readUInt16LE(at + 28);
			const packed = chunk.subarray(data, data + entry.packed);
			const bytes = entry.method === 8 ? inflateRawSync(packed) : Buffer.from(packed);
			if (crc32(bytes) !== entry.crc) throw new Error(`${entry.name}: damaged on the way`);
			out.push({ name: path.basename(entry.name, '.wav'), bytes });
		}
		console.log(`  ${folder}: ${last + 1} of ${wanted.length} files`);
		first = last + 1;
	}
	return out;
}

/** Half the sample rate: a low-pass under the new rate's top (a windowed sinc), then every second frame. */
export function halved(audio: Float32Array): Float32Array {
	const taps = 127;
	const middle = (taps - 1) / 2;
	// Passes up to 0.23 of the rate (22 kHz of 96) and is down 80 dB by 0.27 (26 kHz).
	const cutoff = 0.25;
	const kernel = new Float64Array(taps);
	const bessel = (x: number) => {
		let sum = 1;
		let term = 1;
		for (let k = 1; k < 30; k++) {
			term *= (x / (2 * k)) ** 2;
			sum += term;
		}
		return sum;
	};
	const beta = 8;
	for (let i = 0; i < taps; i++) {
		const t = i - middle;
		const sinc = t === 0 ? 2 * cutoff : Math.sin(2 * Math.PI * cutoff * t) / (Math.PI * t);
		kernel[i] = (sinc * bessel(beta * Math.sqrt(1 - (t / middle) ** 2))) / bessel(beta);
	}
	const out = new Float32Array(Math.floor(audio.length / 2));
	for (let i = 0; i < out.length; i++) {
		let sum = 0;
		for (let k = 0; k < taps; k++) {
			const at = 2 * i + k - middle;
			if (at >= 0 && at < audio.length) sum += audio[at] * kernel[k];
		}
		out[i] = sum;
	}
	return out;
}

/** A 32-bit float mono WAV file. */
export function wav(audio: Float32Array, sampleRate: number): Buffer {
	const bytes = Buffer.alloc(44 + audio.length * 4);
	bytes.write('RIFF', 0, 'latin1');
	bytes.writeUInt32LE(36 + audio.length * 4, 4);
	bytes.write('WAVEfmt ', 8, 'latin1');
	bytes.writeUInt32LE(16, 16);
	bytes.writeUInt16LE(3, 20);
	bytes.writeUInt16LE(1, 22);
	bytes.writeUInt32LE(sampleRate, 24);
	bytes.writeUInt32LE(sampleRate * 4, 28);
	bytes.writeUInt16LE(4, 32);
	bytes.writeUInt16LE(32, 34);
	bytes.write('data', 36, 'latin1');
	bytes.writeUInt32LE(audio.length * 4, 40);
	for (let i = 0; i < audio.length; i++) bytes.writeFloatLE(audio[i], 44 + i * 4);
	return bytes;
}

const decibels = (ratio: number) => 20 * Math.log10(Math.max(ratio, 1e-9));

/** What a recorded note is: measured, not read from its name. */
interface Measured {
	name: string;
	technique: Technique;
	/** The string, as its name says (1 is the highest). */
	string: number;
	/** The MIDI key nearest its pitch, and how many cents it is off it. */
	key: number;
	cents: number;
	/** How sure the pitch is, from 0 to 1. */
	clear: number;
	peak: number;
	/** Decibels its noise (before the attack) is under its peak. */
	noise: number;
	/** Seconds from its attack to its end, and to where it has fallen 40 dB. */
	seconds: number;
	rings: number;
	/** Milliseconds before its attack. */
	lead: number;
}

/** The pitch of a note in hertz, by how well it matches itself moved by one period, and how well that is. */
export function pitch(audio: Float32Array, sampleRate: number): { hertz: number; clear: number } {
	const low = Math.floor(sampleRate / 1400);
	const high = Math.ceil(sampleRate / 70);
	const match = new Float64Array(high + 2);
	let best = 0;
	for (let lag = low; lag <= high + 1; lag++) {
		let both = 0;
		let one = 0;
		let other = 0;
		for (let i = 0; i + lag < audio.length; i++) {
			both += audio[i] * audio[i + lag];
			one += audio[i] ** 2;
			other += audio[i + lag] ** 2;
		}
		match[lag] = both / Math.sqrt(one * other + 1e-20);
		best = Math.max(best, match[lag]);
	}
	// The shortest period that matches nearly as well as the best: longer ones are its multiples.
	for (let lag = low + 1; lag <= high; lag++) {
		if (match[lag] < 0.92 * best || match[lag] < match[lag - 1] || match[lag] < match[lag + 1])
			continue;
		const [a, b, c] = [match[lag - 1], match[lag], match[lag + 1]];
		const exact = lag + (a - c) / (2 * (a - 2 * b + c) || 1);
		return { hertz: sampleRate / exact, clear: b };
	}
	return { hertz: 0, clear: 0 };
}

function measure(name: string, technique: Technique, audio: Float32Array, rate: number): Measured {
	const start = attackStart(audio, rate);
	let peak = 0;
	for (const value of audio) peak = Math.max(peak, Math.abs(value));
	const power = (from: number, to: number) => {
		let sum = 0;
		for (let i = Math.max(0, from); i < Math.min(audio.length, to); i++) sum += audio[i] ** 2;
		return Math.sqrt(sum / Math.max(1, to - from));
	};
	// A muted note is over in a moment: its pitch is read sooner and from less.
	const [from, length] = technique === 'muted' ? [0.02, 0.1] : [0.15, 0.3];
	const { hertz, clear } = pitch(
		audio.subarray(start + Math.round(from * rate), start + Math.round((from + length) * rate)),
		rate
	);
	const exact = hertz > 0 ? 69 + 12 * Math.log2(hertz / 440) : 0;
	const window = Math.round(0.05 * rate);
	let rings = (audio.length - start) / rate;
	for (let at = start; at + window <= audio.length; at += window) {
		if (power(at, at + window) < peak * 0.01 * Math.SQRT1_2) {
			rings = (at - start) / rate;
			break;
		}
	}
	return {
		name,
		technique,
		string: Number(/_(\d)s_/.exec(name)?.[1] ?? 0),
		key: Math.round(exact),
		cents: Math.round((exact - Math.round(exact)) * 100),
		clear: Math.round(clear * 100) / 100,
		peak: Math.round(decibels(peak) * 10) / 10,
		noise: Math.round(decibels(power(0, Math.max(1, start - Math.round(0.005 * rate))) / peak)),
		seconds: Math.round(((audio.length - start) / rate) * 100) / 100,
		rings: Math.round(rings * 100) / 100,
		lead: Math.round((start / rate) * 1000)
	};
}

/** A summary line of some measurements: least, middle, most. */
function spread(values: number[], unit: string): string {
	const sorted = [...values].sort((a, b) => a - b);
	return `${sorted[0]} / ${sorted[sorted.length >> 1]} / ${sorted[sorted.length - 1]} ${unit}`;
}

export async function main(): Promise<void> {
	mkdirSync(OUT, { recursive: true });
	const entries = await directory();
	const measured: Measured[] = [];
	for (const technique of TECHNIQUES) {
		const folder = path.join(OUT, 'wav', technique);
		const index = path.join(OUT, `${technique}.json`);
		if (existsSync(index)) {
			measured.push(...(JSON.parse(readFileSync(index, 'utf8')) as Measured[]));
			continue;
		}
		mkdirSync(folder, { recursive: true });
		const notes: Measured[] = [];
		for (const { name, bytes } of await files(entries, `${FOLDER}/${technique}`)) {
			const { audio, sampleRate } = parseWav(bytes, name);
			const half = halved(audio);
			notes.push(measure(name, technique, half, sampleRate / 2));
			writeFileSync(path.join(folder, `${name}.wav`), wav(half, sampleRate / 2));
		}
		writeFileSync(index, JSON.stringify(notes, null, '\t'));
		measured.push(...notes);
	}

	for (const technique of TECHNIQUES) {
		const notes = measured.filter((note) => note.technique === technique);
		console.log(`\n${technique}: ${notes.length} notes (least / middle / most)`);
		console.log(
			`  keys      ${spread(
				notes.map((note) => note.key),
				''
			)}`
		);
		console.log(
			`  off pitch ${spread(
				notes.map((note) => note.cents),
				'cents'
			)}`
		);
		console.log(
			`  pitch is  ${spread(
				notes.map((note) => note.clear),
				'clear (0 to 1)'
			)}`
		);
		console.log(
			`  peak      ${spread(
				notes.map((note) => note.peak),
				'dB'
			)}`
		);
		console.log(
			`  noise     ${spread(
				notes.map((note) => note.noise),
				'dB under the peak'
			)}`
		);
		console.log(
			`  lasts     ${spread(
				notes.map((note) => note.seconds),
				's'
			)}`
		);
		console.log(
			`  to -40 dB ${spread(
				notes.map((note) => note.rings),
				's'
			)}`
		);
		console.log(
			`  lead-in   ${spread(
				notes.map((note) => note.lead),
				'ms'
			)}`
		);
		for (let string = 1; string <= 6; string++) {
			const keys = notes.filter((note) => note.string === string).map((note) => note.key);
			console.log(
				`  string ${string}: ${keys.length} notes, keys ${Math.min(...keys)} to ${Math.max(...keys)}`
			);
		}
	}

	// One sample a key: where a guitarist would play it, the lowest fret (the
	// highest string that reaches it). A muted note from the same place. Each
	// plain note is brought to the same peak, as an amp fitted to such samples
	// expects (calibrate.ts), a muted one by as much as the plain note of its
	// string and fret, and each to its key's pitch.
	const plain = new Map(
		measured
			.filter((note) => note.technique === 'ordinario')
			.map((note) => [`${note.string}:${note.key}`, note])
	);
	const volume = (note: Measured) =>
		Math.round((PEAK - (plain.get(`${note.string}:${note.key}`) ?? note).peak) * 10) / 10;
	const open = new Map<number, number>();
	for (const note of measured.filter((other) => other.technique === 'ordinario')) {
		open.set(note.string, Math.min(open.get(note.string) ?? 127, note.key));
	}
	for (const technique of TECHNIQUES) {
		const byKey = new Map<number, Measured>();
		for (const note of measured.filter((other) => other.technique === technique)) {
			if (note.clear < 0.5) continue;
			const fret = (other: Measured) => other.key - (open.get(other.string) ?? 0);
			const kept = byKey.get(note.key);
			if (!kept || fret(note) < fret(kept)) byKey.set(note.key, note);
		}
		const regions = [...byKey.values()]
			.sort((a, b) => a.key - b.key)
			.map(
				(note) =>
					`<region>\nsample=wav/${technique}/${note.name}.wav\nlokey=${note.key}\nhikey=${note.key}\npitch_keycenter=${note.key}\nvolume=${volume(note)}\ntune=${-note.cents}\n`
			);
		writeFileSync(path.join(OUT, `${technique}.sfz`), regions.join('\n'));
		console.log(`\n${technique}.sfz: ${regions.length} keys`);
	}

	const recipe = JSON.parse(
		readFileSync(path.join(import.meta.dirname, 'tabster.json'), 'utf8')
	) as Recipe;
	const guitars = recipe.melodic.filter((part) => part.source === 'fsbs-direct');
	const programs = guitars.flatMap((part) => part.programs);
	const sfz = (technique: Technique) => ({
		maps: [{ file: `${technique}.sfz`, velocities: [0, 127] as [number, number] }]
	});
	// One take of each note: the other two are borrowed from the frets beside
	// it, and the guitars' other sounds can have no more takes than that.
	const takes = [6, 6];
	recipe.melodic = recipe.melodic.map((part): MelodicPart => {
		if (part.source === 'fsbs-direct')
			return { ...part, source: SOURCE, sfz: sfz('ordinario'), layers: 1, takes, borrowed: true };
		if (part.sound && part.programs.some((program) => programs.includes(program)))
			return { ...part, takes: part.takes?.slice(0, takes.length) };
		return part;
	});
	recipe.melodic.push({
		source: SOURCE,
		programs,
		name: 'Palm Mute',
		sound: 'palmMute',
		sfz: sfz('muted'),
		keys: guitars[0].keys,
		tail: 1.5,
		takes: takes.map(() => 1.5),
		borrowed: true,
		layers: 1,
		release: 0.05
	});
	writeFileSync(path.join(OUT, 'recipe.json'), JSON.stringify(recipe, null, '\t'));
	console.log(`\n${path.relative(process.cwd(), path.join(OUT, 'recipe.json'))} written`);
}
