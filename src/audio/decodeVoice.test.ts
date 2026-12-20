import { describe, expect, it, vi } from 'vitest'

const decode = vi.fn((d: Uint8Array) => Promise.resolve(new Int16Array((d.length / 6) * 320)))
vi.mock('./codec2', async () => ({
  ...(await vi.importActual<typeof import('./codec2')>('./codec2')),
  loadCodec2: () => Promise.resolve({ encode: vi.fn(), decode }),
}))

import { decodeVoice } from './player'

describe('decodeVoice', () => {
  it('decodes a valid size', async () => {
    expect((await decodeVoice(new Uint8Array(12))).length).toBe(640)
    expect((await decodeVoice(new Uint8Array(9000))).length).toBe(480000)
  })
  it.each([5, 7, 9006, 10000])('rejects %i bytes before the codec sees them', async (n) => {
    decode.mockClear()
    await expect(decodeVoice(new Uint8Array(n))).rejects.toThrow(RangeError)
    expect(decode).not.toHaveBeenCalled()
  })
})
