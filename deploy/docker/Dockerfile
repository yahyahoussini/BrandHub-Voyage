# syntax=docker/dockerfile:1
# BrandHub Voyage as a container image, for hosts that prefer containers.
#
# Build from the repository root (the build context is the whole repository; .dockerignore keeps it small):
#   docker build -f deploy/docker/Dockerfile --build-arg VOYAGE_COMMIT=$(git rev-parse --short=12 HEAD) -t brandhub-voyage .
#
# Three stages: build the release, install its run-time packages, then a final image that holds
# only the release folder and those packages, running as the unprivileged user "node".

# ── 1. Build the release folder exactly as "npm run release" does.
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY . .
RUN npm ci --no-audit --no-fund
# .git is not in the build context, so the commit is handed in from outside.
ARG VOYAGE_COMMIT=unknown
RUN VOYAGE_COMMIT="${VOYAGE_COMMIT}" node scripts/make-release.mjs --no-archive

# ── 2. The run-time packages of the release, and nothing from the build tools.
FROM node:22-bookworm-slim AS packages
WORKDIR /app
COPY --from=build /src/release/brandhub-voyage/package.json /src/release/brandhub-voyage/package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund

# ── 3. The image that runs.
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /src/release/brandhub-voyage/ ./
# The program files belong to root and are read-only for the program; only /data (uploaded files) is writable.
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "--enable-source-maps", "server.js"]
