/** Largest file an upload or a new revision may be where nothing else sets a limit: under `vite dev`. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** The Node adapter's own BODY_SIZE_LIMIT, where a built server is started without one. */
export const ADAPTER_BODY_SIZE = '512K';

const UNITS: Record<string, number> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3 };

/** BODY_SIZE_LIMIT in bytes, as the Node adapter reads it: "50M", "512K", "1G", "1000", "Infinity". */
export function parseSize(text: string): number {
	const unit = UNITS[text.slice(-1).toUpperCase()];
	return unit ? Number(text.slice(0, -1)) * unit : Number(text);
}

/** 52428800 is "50 MB". */
export function megabytes(bytes: number): string {
	return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}

/** The reason given for a file over the limit, on the server and in the browser alike. */
export function tooLargeReason(maxBytes: number): string {
	return `The file is larger than ${megabytes(maxBytes)}.`;
}
