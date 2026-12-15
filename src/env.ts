import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	TABSTER_DATA_DIR: {
		description: 'Directory holding the database (tabster.db) and the tab files (blobs/).',
		schema: (value) => value || './data'
	}
});
