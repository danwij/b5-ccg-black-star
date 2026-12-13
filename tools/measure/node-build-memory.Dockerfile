# Memory of the server image's Node build steps (the `build` stage of ./Dockerfile), one step at a
# time. Not the served image. The sampler's own sh/awk processes are counted (a few MB).
#   docker build --no-cache -f tools/measure/node-build-memory.Dockerfile --target report --output type=local,dest=<out> .
FROM node:24-bookworm-slim AS measure
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps ./apps
COPY packages ./packages
COPY tools ./tools
COPY tsconfig.json tsconfig.base.json vitest.config.ts ./
RUN sh tools/measure/node-build-step.sh npm-ci npm ci
RUN sh tools/measure/node-build-step.sh client-build npm run build -w @b5/client
RUN sh tools/measure/node-build-step.sh server-build sh tools/docker/build-server.sh

FROM scratch AS report
COPY --from=measure /report /
