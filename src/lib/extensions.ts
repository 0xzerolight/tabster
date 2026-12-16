// The file extensions of the formats tabster imports, shared by the upload
// picker, the browser's folder upload and the server's folder import.

export const TAB_EXTENSIONS = [
	'.gp',
	'.gp3',
	'.gp4',
	'.gp5',
	'.gpx',
	'.musicxml',
	'.mxl',
	'.xml',
	'.capx',
	'.alphatex',
	'.atex',
	'.tex',
	'.txt'
] as const;

/** Whether a file name has one of the extensions, in any case. */
export function isTabFileName(name: string): boolean {
	const dot = name.lastIndexOf('.');
	return dot > 0 && (TAB_EXTENSIONS as readonly string[]).includes(name.slice(dot).toLowerCase());
}
