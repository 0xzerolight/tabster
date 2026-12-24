import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	TABSTER_DATA_DIR: {
		description: 'Directory holding the database (tabster.db) and the tab files (blobs/).',
		schema: (value) => value || './data'
	},
	ORIGIN: {
		description:
			"adapter-node's public address (https://tabs.example.com). Its host name is the one public name the server answers to.",
		schema: (value) => value || undefined
	},
	BODY_SIZE_LIMIT: {
		description:
			"adapter-node's limit on what a request may send (50M, 1G), and with it the largest file an upload may be.",
		schema: (value) => value || undefined
	},
	TABSTER_IMPORT_DIR: {
		description:
			'A folder on the server that "Import folder" copies tab files from, subfolders included. Unset: no folder import.',
		schema: (value) => value || undefined
	}
});
