#!/usr/bin/env bash
# Build the server image from a clean checkout of one commit and push it to GitHub's container registry.
# The manual fallback for .github/workflows/server-image.yml: the same Rust server image (target rust-runtime).
# Usage: tools/deploy/push-server-image.sh [commit]   (default: origin/master)
# Also moves :latest to this image, which Coolify deploys; the commit tags stay for going back.
# Needs a prior `docker login ghcr.io` by the owner (token with write:packages). Prints the digest to deploy in Coolify.
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"
git fetch -q origin
commit="$(git rev-parse --verify "${1:-origin/master}^{commit}")"
short="${commit:0:8}"
image="ghcr.io/danwij/b5-server"
src="$repo_root/.b5-experiments/image-build-$short"

# A fresh detached worktree, so uncommitted or ignored local files never reach the image.
[ -e "$src" ] && { echo "$src already exists; remove it first" >&2; exit 1; }
git worktree add --detach "$src" "$commit"
trap 'git worktree remove --force "$src"' EXIT

created="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
docker build --target rust-runtime --label "org.opencontainers.image.revision=$commit" --label "org.opencontainers.image.created=$created" \
  --build-arg "VITE_BUILD_CREATED=$created" --build-arg "VITE_BUILD_COMMIT=$commit" -t "$image:$short" "$src"
docker push "$image:$short"
docker tag "$image:$short" "$image:latest"
docker push "$image:latest"
digest="$(docker inspect --format '{{index .RepoDigests 0}}' "$image:$short")"
echo "commit $commit"
echo "deploy $image:latest (pinned: $digest)"
