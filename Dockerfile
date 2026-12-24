# The build stage runs on the builder's own platform, also for an arm64 image:
# its output is platform-free, because better-sqlite3 ships every platform's
# prebuilt binary (musl included) and picks one at run time. So no compiler is
# needed, and an emulated build runs only the runtime stage's commands.
FROM --platform=$BUILDPLATFORM node:26-alpine AS build

WORKDIR /app

# Dependencies first, so this layer is rebuilt only when the lockfile changes.
# --ignore-scripts skips the `prepare` hook, which needs the sources.
COPY package.json package-lock.json .npmrc ./
RUN npm ci --ignore-scripts

COPY . .

# The build bundles devDependencies into build/; `dependencies` stay external
# and are loaded from node_modules at runtime, so only those are kept. Vite is
# an optional peer of alphaTab, so --omit=dev alone would keep it.
RUN npm run build && npm prune --omit=dev --omit=optional --ignore-scripts

FROM node:26-alpine

# su-exec: the entrypoint starts as root to fix bind-mount ownership, then drops
# to PUID:PGID. wget ships with busybox and serves the healthcheck.
RUN apk add --no-cache su-exec

WORKDIR /app

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/build ./build
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# No `USER node`: the entrypoint needs root to chown the bind mount, and drops
# to PUID:PGID with su-exec before exec'ing node. BODY_SIZE_LIMIT is raised
# from SvelteKit's 512K default so tab and audio uploads fit.
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    BODY_SIZE_LIMIT=50M \
    TABSTER_DATA_DIR=/data \
    PUID=1000 \
    PGID=1000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O- http://127.0.0.1:3000/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "build"]
