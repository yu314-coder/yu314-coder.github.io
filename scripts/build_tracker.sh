#!/bin/bash
# Builds the script the Typhoon Tracks explorer loads. Run it after editing
# assets/typhoon-tracker/app.js; the rebuild-css workflow also runs it on every push that
# touches the tracker, and commits the result.
#
#   assets/typhoon-tracker/app.min.js   app.js through terser (compress + mangle of local
#                                       names only): 103 KB -> 44 KB gzipped (2026-12-10).
#
# and re-stamps the tracker's version tokens (app.min.js, styles.css, the iframe), so a
# browser fetches the new file exactly when it changes. Edit app.js, never app.min.js.
# The data token inside both files is kept in step by scripts/refresh_typhoon_archive.py.
set -euo pipefail
cd "$(dirname "$0")/.."

npx -y terser@5.36.0 assets/typhoon-tracker/app.js --compress --mangle \
  --output assets/typhoon-tracker/app.min.js
python3 -c "
import sys; sys.path.insert(0, 'scripts')
import refresh_typhoon_archive as r; r.bump_tracker_tokens()"
echo "app.min.js $(wc -c < assets/typhoon-tracker/app.min.js) bytes"
