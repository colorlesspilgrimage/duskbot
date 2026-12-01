#!/usr/bin/env bash
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
python="${DUSK_SITE_PYTHON:-python3}"
repo="${1:-${DUSK_REPO:-$(cd "$here/../.." && pwd)}}"

node "$here/seo/art/scenes.mjs"
"$python" "$here/seo/art/render.py"
"$python" "$here/art-src/og6/render.py"
node "$here/build-pages.mjs" "$repo"
