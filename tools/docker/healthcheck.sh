#!/bin/sh
# HEALTHCHECK probe. B5_HEALTHCHECK=node (default) starts Node to fetch /health; curl is the
# lighter memory toggle.
url="http://127.0.0.1:${PORT:-8787}/health"
case "${B5_HEALTHCHECK:-node}" in
  curl) exec curl -fsS -o /dev/null --max-time 4 "$url" ;;
  node) exec node -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$url" ;;
  *) echo "B5_HEALTHCHECK must be node or curl." >&2; exit 2 ;;
esac
