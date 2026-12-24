import { afterEach, describe, expect, it, vi } from 'vitest';
import { droppedFiles, pickedFiles, pickedFolder, uploadTab, type DroppedEntry } from './upload';

/** A file as a directory picker gives it: with its path inside the chosen folder. */
function inFolder(path: string): File {
	const file = new File(['x'], path.split('/').at(-1)!);
	Object.defineProperty(file, 'webkitRelativePath', { value: path });
	return file;
}

function fileEntry(fullPath: string, readable = true): DroppedEntry {
	const name = fullPath.split('/').at(-1)!;
	return {
		isFile: true,
		isDirectory: false,
		name,
		fullPath,
		file: (success, failure) =>
			readable ? success(new File(['x'], name)) : failure?.(new Error('gone'))
	};
}

/** A folder whose reader answers in batches of two, then an empty batch. */
function folderEntry(fullPath: string, children: DroppedEntry[]): DroppedEntry {
	return {
		isFile: false,
		isDirectory: true,
		name: fullPath.split('/').at(-1)!,
		fullPath,
		createReader: () => {
			let offset = 0;
			return {
				readEntries: (success) => {
					success(children.slice(offset, offset + 2));
					offset += 2;
				}
			};
		}
	};
}

const names = (picked: { name: string }[]) => picked.map((entry) => entry.name);

describe('pickedFiles', () => {
	it('keeps every file, named by its name', () => {
		expect(names(pickedFiles([new File(['x'], 'a.gp5'), new File(['x'], 'notes.pdf')]))).toEqual([
			'a.gp5',
			'notes.pdf'
		]);
	});
});

describe('pickedFolder', () => {
	it('keeps the tab files of a chosen folder, named by their path, skipping hidden ones', () => {
		const files = [
			'Set/ode.alphatex',
			'Set/More/fair.GP5',
			'Set/cover.png',
			'Set/.hidden.gp',
			'Set/.git/x.gp',
			'Set/More/._fair.gp5'
		].map(inFolder);
		expect(names(pickedFolder(files))).toEqual(['Set/ode.alphatex', 'Set/More/fair.GP5']);
	});
});

describe('droppedFiles', () => {
	it('walks dropped folders in batches for their tab files and keeps dropped files', async () => {
		const tree = folderEntry('/Set', [
			fileEntry('/Set/b.gp'),
			fileEntry('/Set/a.alphatex'),
			fileEntry('/Set/cover.jpg'),
			folderEntry('/Set/More', [fileEntry('/Set/More/c.gpx'), fileEntry('/Set/More/.d.gp')]),
			folderEntry('/Set/.git', [fileEntry('/Set/.git/e.gp')]),
			fileEntry('/Set/gone.gp', false)
		]);
		const picked = await droppedFiles([fileEntry('/loose.pdf'), tree]);
		expect(names(picked)).toEqual(['loose.pdf', 'Set/a.alphatex', 'Set/b.gp', 'Set/More/c.gpx']);
		expect(picked[1].file.name).toBe('a.alphatex');
	});
});

describe('uploadTab', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('sends a file up to the server’s limit and refuses a larger one here', async () => {
		const answer = { status: 'imported', id: 1, title: 'Ode', artist: '' };
		const fetch = vi.fn(() => Promise.resolve(Response.json(answer)));
		vi.stubGlobal('fetch', fetch);
		const file = new File([new Uint8Array(2 * 1024 * 1024)], 'ode.gp');
		expect(await uploadTab('/api/tabs', file, 1024 * 1024)).toEqual({
			status: 'rejected',
			reason: 'The file is larger than 1 MB.'
		});
		expect(fetch).not.toHaveBeenCalled();
		expect(await uploadTab('/api/tabs', file, 2 * 1024 * 1024)).toEqual(answer);
	});
});
