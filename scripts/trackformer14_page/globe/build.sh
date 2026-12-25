#!/bin/bash
# tf-globe.src.js (to read and edit) -> assets/js/tf-globe.js (small, for the page). Needs esbuild: on the PATH, or its place in ESBUILD.
cd "$(dirname "$0")" || exit 1; O=../../../assets/js/tf-globe.js; E=${ESBUILD:-esbuild}
command -v "$E" > /dev/null || { echo "esbuild not found: install it (npm install --global esbuild) or name its place, ESBUILD=/place/of/esbuild" >&2; exit 1; }
"$E" tf-globe.src.js --minify --target=es2021 --legal-comments=none --log-level=warning > "$O.new" && mv "$O.new" "$O" && printf '%s bytes, %s gzipped\n' "$(wc -c < "$O" | tr -d ' ')" "$(gzip -9 -c "$O" | wc -c | tr -d ' ')"
