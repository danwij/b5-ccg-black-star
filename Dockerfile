# Node.js 24 = current Active LTS (Krypton).
FROM node:24-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
# The client bundles the rulebook it shows.
COPY rule_books ./rule_books
COPY tsconfig.json tsconfig.base.json vitest.config.ts ./

RUN npm ci
# Shown on the Administration screen; declared after npm ci so a new value only rebuilds the client.
ARG VITE_BUILD_CREATED=
ARG VITE_BUILD_COMMIT=
RUN npm run build -w @b5/client

# The server (crates/b5-server), the default target. Its card data is the response bodies the TypeScript
# catalog writes at build time.
FROM build AS server-data
COPY data.sqlite ./data.sqlite
COPY card_images ./card_images
RUN npx tsx tools/server-data/export.ts dist/server-data

FROM rust:1.97-slim-bookworm AS rust-server
WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY crates/b5-player ./crates/b5-player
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
