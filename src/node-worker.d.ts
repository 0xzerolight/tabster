// The nodeWorker plugin of vite.config.ts.
declare module '*?node-worker' {
	/** The module as a file for `new Worker()` of node:worker_threads. */
	const file: URL;
	export default file;
}
