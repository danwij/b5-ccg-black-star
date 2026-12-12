# Node.js 24 = current Active LTS (Krypton).
FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
COPY tsconfig.json tsconfig.base.json vitest.config.ts ./

RUN npm ci
RUN npm run build -w @b5/client
RUN sh tools/docker/build-server.sh

# The Rust match engine (B5_KERNEL_BACKEND=rust-process). Debian bookworm, as the runtime image, so
# the binary links against the same glibc. The crate reads a few JSON files from packages/ at build time.
FROM rust:1.97-slim-bookworm AS engine

WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY packages ./packages
RUN cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml --bin engine-service
# The mimalloc twin (memory toggle B5_ENGINE_ALLOCATOR=mimalloc) shares the library build above.
RUN cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml --bin engine-service-mimalloc

# Integration check, not part of the served image: games through the rust-process backend
# (this engine-service, built here for Linux) must match the TypeScript engine.
# Run from the repository root; the build fails if the check fails:
#   docker build --target engine-parity --progress=plain .
FROM build AS engine-parity
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service /app/bin/engine-service
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service-mimalloc /app/bin/engine-service-mimalloc
# With the memory toggles on (docs/memory-toggles.md):
#   --build-arg PARITY_SERVICE=engine-service-mimalloc --build-arg "PARITY_TOGGLES=B5_PLANNER_KNOWN=digest B5_CATALOG_SINGLE_COPY=1"
ARG PARITY_SERVICE=engine-service
ARG PARITY_TOGGLES=""
# The test skips without the path, so it is set here, and the run must report its three games.
# NO_COLOR keeps the summary greppable; vitest's own exit code is kept, not lost in a pipe.
RUN env $PARITY_TOGGLES B5_RUST_ENGINE_SERVICE=/app/bin/$PARITY_SERVICE NO_COLOR=1 \
  npx vitest run apps/server/src/rust-process-parity.test.ts > /tmp/parity.log 2>&1; status=$?; \
  cat /tmp/parity.log; [ "$status" -eq 0 ] && grep -q "Tests  3 passed (3)" /tmp/parity.log

FROM node:24-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV MATCH_DB_PATH=/data/matches.sqlite
ENV REPLAY_DB_PATH=/data/replays.sqlite
ENV DECK_DB_PATH=/data/decks.sqlite
ENV AUTH_DB_PATH=/data/accounts.sqlite
ENV CLIENT_DIST=/app/apps/client/dist
# Matches run in this Rust engine-service child (the default backend, rust-process).
ENV B5_RUST_ENGINE_SERVICE=/app/bin/engine-service

# Coolify (and similar) HTTP probes expect curl/wget; slim Node images omit both.
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
COPY tsconfig.json tsconfig.base.json ./
COPY --from=build /app/apps/client/dist ./apps/client/dist
COPY --from=build /app/node_modules ./node_modules
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service ./bin/engine-service
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service-mimalloc ./bin/engine-service-mimalloc
COPY --from=build /app/dist/server ./dist/server

# Owner card collection (read-only at runtime). Optional bind-mount overrides.
COPY data.sqlite ./data.sqlite
COPY card_images ./card_images
COPY graphics ./graphics

RUN mkdir -p /data \
  && chown -R node:node /app /data

USER node
EXPOSE 8787
VOLUME ["/data"]

# Memory toggles (all off by default; docs/memory-toggles.md), read at start by these scripts:
# B5_SERVER_RUN=tsx|compiled, B5_ENGINE_ALLOCATOR=system|mimalloc, B5_HEALTHCHECK=node|curl,
# B5_CATALOG_SINGLE_COPY=1, B5_PLANNER_KNOWN=digest. MALLOC_ARENA_MAX and MIMALLOC_PURGE_DELAY
# reach the engine child unchanged.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["sh", "tools/docker/healthcheck.sh"]

CMD ["sh", "tools/docker/start.sh"]
