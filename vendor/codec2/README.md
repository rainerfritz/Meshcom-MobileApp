# Codec2 mode 1200 (WebAssembly)

Speech codec for MC5 voice objects: 8 kHz mono, 320 samples (40 ms) in, 48 bits (6 bytes) out per frame.
Mode 1200 only. Loaded at run time by `src/audio/codec2.ts` from `public/assets/codec2/codec2.wasm`
(a separate, replaceable file; `COPYING`, `COPYING.kissfft` and `NOTICE` are served next to it; a test checks the copies are identical).

- Upstream: https://github.com/drowe67/codec2, tag 1.3.0, commit `78bad410515690eac071865dd564f1cf1c44f8db`
- Licence: GNU LGPL 2.1 (`COPYING`). The complete corresponding source is in
  `codec2-1.3.0-78bad41-nodemo.tar.gz`. `shim.c` and `build-inner.sh` are our own code and are also
  LGPL-2.1-only (`SPDX-License-Identifier: LGPL-2.1-only`, as upstream: "version 2.1, as published by
  the Free Software Foundation"; upstream carries no SPDX tags).
- Third-party part: the wasm contains KISS FFT (BSD-3-Clause, Copyright Mark Borgerding: `src/kiss_fft.c`,
  `src/kiss_fftr.c` of the archive). Its full notice is in `COPYING.kissfft` and must travel with the wasm.
- `NOTICE`: copyright holders (as in the source headers), KISS FFT pointer, Emscripten/musl notice (MIT), and how to replace the wasm.
- Compiler: Docker image `emscripten/emsdk@sha256:b65cf3fb6a6737d45401458342164e1e5a1f20b5917bc4dc6c445bae6a0f10c1`,
  run with `--network none`.

## Checksums

| File                                    | sha256                                                             |
| --------------------------------------- | ------------------------------------------------------------------ |
| upstream archive (GitHub, as downloaded) | `8a8618019eaf56680bd3c847237252cb415f1c895ba10a2173630145f872fac1` |
| `codec2-1.3.0-78bad41-nodemo.tar.gz`    | `51d6d0d6ad3106d6171ed5d2b562323f7c5517af16bead6808c30efb28cf3f46` |
| `codec2.wasm`                           | `d1550c76fb4a9bd8d0ab0140290ff47067ec88bc499fcf5f8c8c786edfa7ab76` |

The upstream archive is 8.2 MB. The kept archive is the same tree repacked (sorted, root owner, fixed mtime)
without three folders of test audio and demo programs: `raw/`, `wav/` and `demo/`. Nothing under `src/`,
`cmake/` or the licence was touched, and the library build does not use the dropped folders.

## What is built

The library files needed for mode 1200 (`lpc nlp postfilter sine codec2 codec2_fft kiss_fft kiss_fftr interp
lsp mbest newamp1 phase quantise pack dump`) plus the six codebook files made by upstream's own
`generate_codebook` from the text tables. No CMake. `shim.c` exports `c2_encode` / `c2_decode` working on two
static buffers (lengths checked in C and in TypeScript). Output is a standalone `.wasm` (no JavaScript glue,
no file system, fixed 8 MB memory).

The library keeps one global random seed (`sine.c`), so the wrapper creates a fresh instance for every call.

## Rebuild

```
scripts/build-codec2.sh         # rebuilds codec2.wasm and COPYING, prints the sha256 (also copies the wasm, `COPYING`, `COPYING.kissfft` and `NOTICE` to public/assets/codec2/)
scripts/build-codec2.sh --ref   # also rebuilds ref.bit and ref_dec.raw
```

It checks the archive hash, builds in a temp directory, and gives the same sha256 on every run.

## Replace the file

Put a new archive here, change `ARCHIVE` and `ARCHIVE_SHA` in `scripts/build-codec2.sh` (and the file name in
`build-inner.sh`), run the script with `--ref`, update the hashes above, run `npx vitest run src/audio`.

## Test data

`ref.bit` (150 bytes) and `ref_dec.raw` (16000 bytes) are the output of the native `c2enc 1200` / `c2dec 1200`
from the same commit for the 1 s signal in `refsignal.mjs`. The WebAssembly encoder gives identical bits;
its decoder differs from native by at most 1 LSB on 352 of 8000 samples (float rounding).
