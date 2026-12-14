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
RUN sh tools/docker/build-server.sh

# The Rust match engine (B5_KERNEL_BACKEND=rust-process). Debian bookworm, as the runtime image, so
# the binary links against the same glibc. The crate reads a few JSON files from packages/ at build time.
FROM rust:1.97-slim-bookworm AS engine

WORKDIR /app
COPY crates/b5-kernel ./crates/b5-kernel
COPY packages ./packages
RUN cargo build --locked --release --manifest-path crates/b5-kernel/Cargo.toml --bin engine-service

# Integration check, not part of the served image: games through the rust-process backend
# (this engine-service, built here for Linux) must match the TypeScript engine.
# Run from the repository root; the build fails if the check fails:
#   docker build --target engine-parity --progress=plain .
FROM build AS engine-parity
COPY --from=engine /app/crates/b5-kernel/target/release/engine-service /app/bin/engine-service
# The test skips without the path, so it is set here, and the run must report its three games.
# NO_COLOR keeps the summary greppable; vitest's own exit code is kept, not lost in a pipe.
RUN B5_RUST_ENGINE_SERVICE=/app/bin/engine-service NO_COLOR=1 \
  npx vitest run apps/server/src/rust-process-parity.test.ts > /tmp/parity.log 2>&1; status=$?; \
  cat /tmp/parity.log; [ "$status" -eq 0 ] && grep -q "Tests  3 passed (3)" /tmp/parity.log

# The Rust server (crates/b5-server), built with `--target rust-runtime`; the default target below stays
# the Node server. Its card data is the response bodies the TypeScript catalog writes at build time.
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
# NODE_ENV=production marks login cookies Secure, as in the Node image.
ENV NODE_ENV=production
ENV PORT=8787
ENV MATCH_DB_PATH=/data/matches.sqlite
ENV REPLAY_DB_PATH=/data/replays.sqlite
ENV DECK_DB_PATH=/data/decks.sqlite
ENV AUTH_DB_PATH=/data/accounts.sqlite
ENV CLIENT_DIST=/app/apps/client/dist
ENV B5_SERVER_DATA=/app/dist/server-data
# Behind Coolify's proxy, as the Node image; set to 0 if the port is published directly.
ENV B5_TRUST_PROXY=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 1000 b5 && useradd --uid 1000 --gid 1000 --no-create-home b5

# Uid 1000, as the Node image's `node` user, so either image can open the same /data volume.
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

CMD ["/app/bin/b5-server"]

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
# The image runs behind a reverse proxy (Coolify): login limits count the address the proxy
# reports in X-Forwarded-For. Set to 0 if the port is published directly, where that header can be forged.
ENV B5_TRUST_PROXY=1

# Coolify (and similar) HTTP probes expect curl/wget; slim Node images omit both.
RUN apt-get update \
  && apt-get install -y --no-install-recommends curl \
  && rm -rf /var/lib/apt/lists/*

COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps ./apps
COPY --chown=node:node packages ./packages
COPY --chown=node:node tools ./tools
COPY --chown=node:node tsconfig.json tsconfig.base.json ./
COPY --chown=node:node --from=build /app/apps/client/dist ./apps/client/dist
COPY --chown=node:node --from=build /app/node_modules ./node_modules
COPY --chown=node:node --from=engine /app/crates/b5-kernel/target/release/engine-service ./bin/engine-service
COPY --chown=node:node --from=build /app/dist/server ./dist/server

# Owner card collection (read-only at runtime). Optional bind-mount overrides.
COPY --chown=node:node data.sqlite ./data.sqlite
COPY --chown=node:node card_images ./card_images
COPY --chown=node:node graphics ./graphics
# The errata PDF behind card rulings (/sources/published-card-errata.pdf).
COPY --chown=node:node rule_books ./rule_books

# Files are owned by node as they are copied: a recursive chown would store every file twice.
RUN mkdir -p /data && chown node:node /app /data

USER node
EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# The server runs as one prebuilt ES module (tools/docker/build-server.sh): less memory than tsx.
CMD ["node", "dist/server/compiled/index.mjs"]
