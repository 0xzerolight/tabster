// The file extensions of the formats tabster imports, shared by the upload
// picker, the browser's folder upload and the server's folder import; and the
// audio formats a tab can have attached.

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

/** The audio formats an attached file may have: what the browser's audio element plays. */
export const AUDIO_FORMATS = 'MP3, Ogg (Vorbis or Opus), WAV, FLAC, M4A, AAC or WebM';

/** The extensions the audio upload field offers. */
export const AUDIO_EXTENSIONS = [
	'.mp3',
	'.ogg',
	'.oga',
	'.opus',
	'.wav',
	'.flac',
	'.m4a',
	'.mp4',
	'.aac',
	'.webm'
] as const;
