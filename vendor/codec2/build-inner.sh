#!/bin/bash
# SPDX-License-Identifier: LGPL-2.1-only
# Part of the Codec2 build, so under the same licence as upstream (see COPYING).
# Runs INSIDE the emsdk container (no network). Args: wasm | ref
# Mounts: /in (read-only: archive, shim.c, refin.raw), /out (writable).
set -euo pipefail
mode=$1
mkdir -p /b && cd /b
tar xzf /in/codec2-1.3.0-78bad41-nodemo.tar.gz
src=$(echo /b/codec2-*/src)
root=$(dirname "$src")
mkdir -p gen/codec2
cat > gen/codec2/version.h <<'H'
#define CODEC2_VERSION_MAJOR 1
#define CODEC2_VERSION_MINOR 3
#define CODEC2_VERSION_PATCH 0
#define CODEC2_VERSION "1.3.0"
H
# Codebook C files from the text tables, with a native generator.
gcc -O1 -o gen/generate_codebook "$src/generate_codebook.c" -lm
cb=$src/codebook
gen() { name=$1; out=$2; shift 2; ./gen/generate_codebook "$name" "$@" > "gen/$out"; }
gen lsp_cb codebook.c $cb/lsp1.txt $cb/lsp2.txt $cb/lsp3.txt $cb/lsp4.txt $cb/lsp5.txt $cb/lsp6.txt $cb/lsp7.txt $cb/lsp8.txt $cb/lsp9.txt $cb/lsp10.txt
gen lsp_cbd codebookd.c $cb/dlsp1.txt $cb/dlsp2.txt $cb/dlsp3.txt $cb/dlsp4.txt $cb/dlsp5.txt $cb/dlsp6.txt $cb/dlsp7.txt $cb/dlsp8.txt $cb/dlsp9.txt $cb/dlsp10.txt
gen lsp_cbjmv codebookjmv.c $cb/lspjmv1.txt $cb/lspjmv2.txt $cb/lspjmv3.txt
gen ge_cb codebookge.c $cb/gecb.txt
gen newamp1vq_cb codebooknewamp1.c $cb/train_120_1.txt $cb/train_120_2.txt
gen newamp1_energy_cb codebooknewamp1_energy.c $cb/newamp1_energy_q.txt
LIB="dump lpc nlp postfilter sine codec2 codec2_fft kiss_fft kiss_fftr interp lsp mbest newamp1 phase quantise pack"
files=()
for f in $LIB; do files+=("$src/$f.c"); done
for f in codebook codebookd codebookjmv codebookge codebooknewamp1 codebooknewamp1_energy; do files+=("gen/$f.c"); done
# Fixed paths and timestamps keep the output byte-identical between runs.
CF=(-O3 -DNDEBUG -I"$src" -Igen -ffile-prefix-map=/b=. -fno-ident)
if [ "$mode" = wasm ]; then
  emcc "${CF[@]}" "${files[@]}" /in/shim.c -o /out/codec2.wasm --no-entry \
    -sSTANDALONE_WASM=1 -sFILESYSTEM=0 -sALLOW_MEMORY_GROWTH=0 \
    -sINITIAL_MEMORY=8388608 -sSTACK_SIZE=1048576 -sASSERTIONS=0 \
    -sEXPORTED_FUNCTIONS=_c2_pcm_ptr,_c2_bytes_ptr,_c2_frame_samples,_c2_frame_bytes,_c2_max_frames,_c2_encode,_c2_decode
  cp "$root/COPYING" /out/COPYING
else
  gcc "${CF[@]}" "${files[@]}" "$src/c2enc.c" -o c2enc -lm
  gcc "${CF[@]}" "${files[@]}" "$src/c2dec.c" -o c2dec -lm
  ./c2enc 1200 /in/refin.raw /out/ref.bit
  ./c2dec 1200 /out/ref.bit /out/ref_dec.raw
fi
