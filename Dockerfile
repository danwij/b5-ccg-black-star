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

FROM node:24-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV MATCH_DB_PATH=/data/matches.sqlite
ENV REPLAY_DB_PATH=/data/replays.sqlite
ENV DECK_DB_PATH=/data/decks.sqlite
ENV AUTH_DB_PATH=/data/accounts.sqlite
ENV CLIENT_DIST=/app/apps/client/dist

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

# Owner card collection (read-only at runtime). Optional bind-mount overrides.
COPY data.sqlite ./data.sqlite
COPY card_images ./card_images
COPY graphics ./graphics

RUN mkdir -p /data \
  && chown -R node:node /app /data

USER node
EXPOSE 8787
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npx", "tsx", "apps/server/src/index.ts"]
