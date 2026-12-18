.PHONY: dev check test build e2e ci screenshots

dev:
	npm run dev

# Formatting, lint and types. `svelte-kit sync` comes first: it generates the
# tsconfig the linter reads (node_modules/$$app), and `npm install` prunes it.
check:
	npx svelte-kit sync
	npm run lint
	npm run check

test:
	npm test

build:
	npm run build

# Browser tests against the production build.
e2e: build
	npx playwright install chromium
	npm run test:e2e

# The gate.
ci: check test e2e

# The README's pictures (.github/screenshots/), from the production build.
screenshots: build
	npx playwright install chromium
	npx playwright test -c scripts/screenshots
