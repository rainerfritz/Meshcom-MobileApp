import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const cancel = vi.fn()
const startCapture = vi.fn()
vi.mock('./capture', async () => ({
  ...(await vi.importActual<typeof import('./capture')>('./capture')),
  captureSupport: () => null,
  startCapture: (o: unknown) => startCapture(o) as unknown,
}))

import { useVoiceRecorder } from './useVoiceRecorder'

describe('useVoiceRecorder', () => {
  it('starts idle with the limit in ms and follows the limit prop', () => {
    const { result, rerender } = renderHook(({ n }) => useVoiceRecorder(n), {
      initialProps: { n: 600 },
    })
    expect(result.current.state).toBe('idle')
    expect(result.current.limit).toBe(4000)
    expect(result.current.level).toBe(0)
    rerender({ n: 100000 })
    expect(result.current.limit).toBe(60000)
  })

  it('start shows starting, unmount aborts the pending capture', () => {
    startCapture.mockReset()
    let signal: AbortSignal | undefined
    startCapture.mockImplementation((o: { signal: AbortSignal }) => {
      signal = o.signal
      return new Promise(() => undefined)
    })
    const { result, unmount } = renderHook(() => useVoiceRecorder(600))
    act(() => {
      result.current.start()
    })
    expect(result.current.state).toBe('starting')
    unmount()
    expect(signal?.aborted).toBe(true)
  })

  it('a recording is cancelled on unmount and survives the StrictMode effect probe', async () => {
    startCapture.mockReset()
    cancel.mockReset()
    startCapture.mockResolvedValue({ stop: vi.fn(), cancel })
    const { result, unmount } = renderHook(() => useVoiceRecorder(600))
    await act(async () => {
      result.current.start()
      await Promise.resolve()
    })
    expect(result.current.state).toBe('recording')
    unmount()
    expect(cancel).toHaveBeenCalled()
  })
})
