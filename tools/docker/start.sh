#!/bin/sh
# Container entry point. Memory toggles are read once here, at start; the defaults are the
# image's earlier behavior (tsx, system allocator). See docs/memory-toggles.md.
set -eu
case "${B5_ENGINE_ALLOCATOR:-system}" in
  system) ;;
  mimalloc) export B5_RUST_ENGINE_SERVICE=/app/bin/engine-service-mimalloc ;;
  *) echo "B5_ENGINE_ALLOCATOR must be system or mimalloc." >&2; exit 64 ;;
esac
case "${B5_SERVER_RUN:-tsx}" in
  tsx) exec npx tsx apps/server/src/index.ts ;;
  compiled) exec node dist/server/compiled/index.mjs ;;
  *) echo "B5_SERVER_RUN must be tsx or compiled." >&2; exit 64 ;;
esac
