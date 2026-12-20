/* Codec2 mode 1200 shim for the browser. No malloc of its own: the
 * JS side writes into the two static buffers and calls encode/decode.
 * Every call creates and frees a fresh codec state.
 *
 * SPDX-License-Identifier: LGPL-2.1-only
 * Linked into codec2.wasm with Codec2, so this file is under the same licence
 * as upstream (LGPL 2.1 "as published by the FSF", no "or later"): see COPYING. */
#include <stddef.h>
#include "codec2.h"

#define FRAME_SAMPLES 320
#define FRAME_BYTES 6
#define MAX_BYTES 25000
#define MAX_FRAMES (MAX_BYTES / FRAME_BYTES)

static short pcm_buf[MAX_FRAMES * FRAME_SAMPLES];
static unsigned char bytes_buf[MAX_BYTES];

short *c2_pcm_ptr(void) { return pcm_buf; }
unsigned char *c2_bytes_ptr(void) { return bytes_buf; }
int c2_frame_samples(void) { return FRAME_SAMPLES; }
int c2_frame_bytes(void) { return FRAME_BYTES; }
int c2_max_frames(void) { return MAX_FRAMES; }

/* Encode nframes full frames from pcm_buf into bytes_buf.
 * Returns the number of bytes, or a negative error. */
int c2_encode(int nframes) {
  if (nframes < 0 || nframes > MAX_FRAMES) return -1;
  struct CODEC2 *c = codec2_create(CODEC2_MODE_1200);
  if (c == NULL) return -2;
  if (codec2_samples_per_frame(c) != FRAME_SAMPLES ||
      codec2_bytes_per_frame(c) != FRAME_BYTES ||
      codec2_bits_per_frame(c) != FRAME_BYTES * 8) {
    codec2_destroy(c);
    return -3;
  }
  for (int i = 0; i < nframes; i++)
    codec2_encode(c, &bytes_buf[i * FRAME_BYTES], &pcm_buf[i * FRAME_SAMPLES]);
  codec2_destroy(c);
  return nframes * FRAME_BYTES;
}

/* Decode nbytes (a multiple of 6) from bytes_buf into pcm_buf.
 * Returns the number of samples, or a negative error. */
int c2_decode(int nbytes) {
  if (nbytes < 0 || nbytes > MAX_BYTES || nbytes % FRAME_BYTES != 0) return -1;
  struct CODEC2 *c = codec2_create(CODEC2_MODE_1200);
  if (c == NULL) return -2;
  if (codec2_samples_per_frame(c) != FRAME_SAMPLES ||
      codec2_bytes_per_frame(c) != FRAME_BYTES ||
      codec2_bits_per_frame(c) != FRAME_BYTES * 8) {
    codec2_destroy(c);
    return -3;
  }
  int n = nbytes / FRAME_BYTES;
  for (int i = 0; i < n; i++)
    codec2_decode(c, &pcm_buf[i * FRAME_SAMPLES], &bytes_buf[i * FRAME_BYTES]);
  codec2_destroy(c);
  return n * FRAME_SAMPLES;
}
