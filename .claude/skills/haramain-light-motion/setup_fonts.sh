#!/usr/bin/env bash
# Put the Alexandria font files next to engine.html (from the npm registry).
set -e
DIR="${1:-.}"; mkdir -p "$DIR/fonts"; T=$(mktemp -d); cd "$T"
npm pack @fontsource/alexandria >/dev/null 2>&1
tar xzf fontsource-alexandria-*.tgz
for w in 500 700 800; do cp package/files/alexandria-arabic-$w-normal.woff2 "$DIR/fonts/"; done
for w in 500 700 800; do cp package/files/alexandria-latin-$w-normal.woff2 "$DIR/fonts/"; done
echo "fonts ready in $DIR/fonts"
