#!/bin/bash
# Rebuilds vendor/codec2/codec2.wasm from the pinned source archive inside the
# pinned emsdk container (no network). Usage: scripts/build-codec2.sh [--ref]
#   (no flag)  build codec2.wasm, print its sha256
#   --ref      also rebuild the native reference data (ref.bit, ref_dec.raw)
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
v=$here/vendor/codec2
IMAGE=emscripten/emsdk@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1
ARCHIVE=codec2-1.3.0-78bad41-nodemo.tar.gz
ARCHIVE_SHA=51d6d0d6ad3106d6171ed5d2b562323f7c5517af16bead6808c30efb28cf3f46

actual=$(shasum -a 256 "$v/$ARCHIVE" | cut -d' ' -f1)
[ "$actual" = "$ARCHIVE_SHA" ] || { echo "source archive sha256 mismatch: $actual" >&2; exit 1; }

tmp=$(mktemp -d "${TMPDIR:-/tmp}/codec2-build.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/in" "$tmp/out"
cp "$v/$ARCHIVE" "$v/shim.c" "$v/build-inner.sh" "$tmp/in/"

run() {
  docker run --rm --network none -v "$tmp/in:/in:ro" -v "$tmp/out:/out" \
    "$IMAGE" bash /in/build-inner.sh "$1"
}
run wasm
cp "$tmp/out/codec2.wasm" "$v/codec2.wasm"
cp "$tmp/out/COPYING" "$v/COPYING"
# the app serves these files from public/ (LGPL: separate, replaceable file)
pub=$here/public/assets/codec2
mkdir -p "$pub"
cp "$v/codec2.wasm" "$v/COPYING" "$v/COPYING.kissfft" "$v/NOTICE" "$pub/"
if [ "${1:-}" = "--ref" ]; then
  node --input-type=module -e "
    import { makeRefSignal } from '$v/refsignal.mjs'
    import { writeFileSync } from 'node:fs'
    writeFileSync('$tmp/in/refin.raw', Buffer.from(makeRefSignal(1).buffer))"
  run ref
  cp "$tmp/out/ref.bit" "$tmp/out/ref_dec.raw" "$v/"
fi
shasum -a 256 "$v/codec2.wasm"
