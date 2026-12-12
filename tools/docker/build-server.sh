#!/bin/sh
# B5_SERVER_RUN=compiled: one ES module of the server, bundled by the esbuild that tsx installs.
# Three folders deep, as tools/import/src is, so paths found from the module's own location
# (game-recording's source root) resolve to /app; read-owner-db.mjs is read next to it.
set -eu
out=dist/server/compiled
node_modules/.bin/esbuild apps/server/src/index.ts --bundle --platform=node --format=esm --target=node24 \
  --external:ws --external:@noble/hashes --log-level=warning --outfile="$out/index.mjs" \
  --banner:js='import { createRequire as b5Require } from "node:module"; const require = b5Require(import.meta.url);'
cp packages/card-catalog/src/read-owner-db.mjs "$out/"
