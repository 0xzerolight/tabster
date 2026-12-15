/** Largest tab file an upload or a new revision may be (BODY_SIZE_LIMIT=50M matches it). */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** 52428800 is "50 MB". */
export function megabytes(bytes: number): string {
	return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}

/** The reason given for a file over the limit, on the server and in the browser alike. */
export function tooLargeReason(maxBytes: number = MAX_FILE_BYTES): string {
	return `The file is larger than ${megabytes(maxBytes)}.`;
}
