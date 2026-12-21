#!/bin/sh
# Build the deployable tree from the last commit and stamp every local script and stylesheet with the commit,
# so browsers fetch new code on each deploy while the files themselves can be cached for a year.
set -e
SHA=$(git rev-parse --short HEAD)
OUT=${1:-.release}
rm -rf "$OUT"
mkdir -p "$OUT"
git archive HEAD | tar -x -C "$OUT"
sed -i.bak -E "s#(src|href)=\"(js|css)/([a-z0-9-]+)\.(js|css)\"#\1=\"\2/\3.\4?v=$SHA\"#g" "$OUT/index.html"
rm -f "$OUT/index.html.bak"
echo "$OUT ($SHA)"
