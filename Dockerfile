# Node.js 24 = current Active LTS (Krypton).
FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
COPY tsconfig.json tsconfig.base.json vitest.config.ts ./

RUN npm ci
# Shown on the Administration screen; declared after npm ci so a new value only rebuilds the client.
ARG VITE_BUILD_CREATED=
ARG VITE_BUILD_COMMIT=
RUN npm run build -w @b5/client

# The Rust engine-service, only for the engine-parity check below. The crate reads a few JSON files from
# packages/ at build time.
FROM rust:1.97-slim-bookworm AS engine

WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY packages ./packages
RUN cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml --bin engine-service

# Integration check, not part of the served image: games through this engine-service (built here for
# Linux) must match the TypeScript engine.
# Run from the repository root; the build fails if the check fails:
#   docker build --target engine-parity --progress=plain .
FROM build AS engine-parity
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service /app/bin/engine-service
# The test skips without the path, so it is set here, and the run must report its three games.
# NO_COLOR keeps the summary greppable; vitest's own exit code is kept, not lost in a pipe.
RUN B5_RUST_ENGINE_SERVICE=/app/bin/engine-service NO_COLOR=1 \
  npx vitest run tools/kernel-parity/rust-process-parity.test.ts > /tmp/parity.log 2>&1; status=$?; \
  cat /tmp/parity.log; [ "$status" -eq 0 ] && grep -q "Tests  3 passed (3)" /tmp/parity.log

# The server (crates/b5-server), the default target. Its card data is the response bodies the TypeScript
# catalog writes at build time.
FROM build AS server-data
COPY data.sqlite ./data.sqlite
COPY card_images ./card_images
RUN npx tsx tools/server-data/export.ts dist/server-data

FROM rust:1.97-slim-bookworm AS rust-server
WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY crates/b5-server ./crates/b5-server
COPY packages ./packages
RUN cargo build --locked --release --manifest-path crates/b5-server/Cargo.toml --bin b5-server

FROM debian:bookworm-slim AS rust-runtime
WORKDIR /app
# NODE_ENV=production marks login cookies Secure.
ENV NODE_ENV=production
ENV PORT=8787
ENV MATCH_DB_PATH=/data/matches.sqlite
ENV REPLAY_DB_PATH=/data/replays.sqlite
ENV DECK_DB_PATH=/data/decks.sqlite
ENV AUTH_DB_PATH=/data/accounts.sqlite
ENV CLIENT_DIST=/app/apps/client/dist
ENV B5_SERVER_DATA=/app/dist/server-data
# The image runs behind a reverse proxy (Coolify): login limits count the address the proxy
# reports in X-Forwarded-For. Set to 0 if the port is published directly, where that header can be forged.
ENV B5_TRUST_PROXY=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 1000 b5 && useradd --uid 1000 --gid 1000 --no-create-home b5

# Uid 1000, as the former Node image's `node` user, so volumes it wrote stay writable.
COPY --chown=1000:1000 --from=build /app/apps/client/dist ./apps/client/dist
COPY --chown=1000:1000 --from=server-data /app/dist/server-data ./dist/server-data
COPY --chown=1000:1000 --from=rust-server /app/crates/b5-server/target/release/b5-server ./bin/b5-server
COPY --chown=1000:1000 card_images ./card_images
COPY --chown=1000:1000 graphics ./graphics
COPY --chown=1000:1000 rule_books ./rule_books

RUN mkdir -p /data && chown 1000:1000 /app /data

USER 1000
EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/health" > /dev/null || exit 1

# As PID 1 the server ignores SIGTERM, so a stop would wait for the kill anyway. Every accepted move is
# already in SQLite, which rolls back a half-written one, so stop at once and let clients reconnect.
STOPSIGNAL SIGKILL
CMD ["/app/bin/b5-server"]
