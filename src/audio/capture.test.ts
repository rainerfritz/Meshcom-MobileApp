import { describe, expect, it, vi } from 'vitest'

import { CaptureError, captureActive, captureSupport, startCapture } from './capture'
import { FakeCtx, FakeNode, FakeStream, begin, ctx, ctxWorklet, expectReleased, gum, hide, stream, tick, useCaptureFakes } from './captureFakes'

useCaptureFakes()

describe('captureSupport', () => {
  it('is null when everything exists', () => {
    expect(captureSupport()).toBeNull()
  })
  it('reports insecure contexts', () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })
    expect(captureSupport()).toBe('insecure')
  })
  it('reports missing getUserMedia', () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true })
    expect(captureSupport()).toBe('unsupported')
  })
})

describe('captureSupport without mediaDevices', () => {
  it('reports unsupported instead of throwing', () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true })
    expect(captureSupport()).toBe('unsupported')
  })
})

describe('startCapture', () => {
  it('releases the microphone and the slot when the recorder node cannot be made', async () => {
    vi.stubGlobal(
      'AudioWorkletNode',
      vi.fn(function () {
        throw new Error('no node')
      }),
    )
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toBeInstanceOf(
      CaptureError,
    )
    expectReleased()
    vi.stubGlobal('AudioWorkletNode', FakeNode)
    const { cap } = await begin()
    cap.cancel()
  })

  it('resumes again when the context is still suspended after the permission', async () => {
    const p = startCapture({ maxSeconds: 1, onEnd: vi.fn() })
    ctx().state = 'suspended'
    const cap = await p
    expect(ctx().resumed).toBe(2)
    cap.cancel()
  })

  it('creates and resumes the context before getUserMedia resolves, with the right constraints', async () => {
    const p = startCapture({ maxSeconds: 1, onEnd: vi.fn() })
    expect(ctx().resumed).toBe(1)
    expect(gum).toHaveBeenCalledWith({
      audio: {
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: true,
        autoGainControl: true,
      },
    })
    const cap = await p
    cap.cancel()
  })

  it.each([
    ['NotAllowedError', 'denied'],
    ['NotFoundError', 'no_microphone'],
    ['NotReadableError', 'busy'],
    ['Weird', 'failed'],
  ])('maps %s to %s and releases everything', async (name, problem) => {
    gum.mockRejectedValue(Object.assign(new Error('x'), { name }))
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toMatchObject({
      problem,
    })
    expect(ctx().closed).toBe(1)
    // The slot is free again.
    gum.mockResolvedValue(stream)
    FakeCtx.all = []
    const { cap } = await begin()
    cap.cancel()
  })

  it('stops tracks when the worklet fails to load', async () => {
    ctxWorklet.addModule.mockRejectedValue(new Error('nope'))
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toBeInstanceOf(
      CaptureError,
    )
    await tick()
    expectReleased()
  })

  it('captureActive is true from the start call until the capture is released', async () => {
    expect(captureActive()).toBe(false)
    let grant: (s: FakeStream) => void = () => undefined
    gum.mockReturnValue(new Promise<FakeStream>((r) => (grant = r)))
    const p = startCapture({ maxSeconds: 1, onEnd: vi.fn() })
    expect(captureActive()).toBe(true) // the permission question is open
    grant(stream)
    const cap = await p
    expect(captureActive()).toBe(true)
    cap.cancel()
    expect(captureActive()).toBe(false)
  })

  it('captureActive is false again after a refused permission', async () => {
    gum.mockRejectedValue(Object.assign(new Error('x'), { name: 'NotAllowedError' }))
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toBeInstanceOf(
      CaptureError,
    )
    expect(captureActive()).toBe(false)
  })

  it('rejects the second capture with busy', async () => {
    const { cap } = await begin()
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toMatchObject({
      problem: 'busy',
    })
    cap.cancel()
  })

  it('aborting while the permission question is open releases the stream', async () => {
    let grant: (s: FakeStream) => void = () => undefined
    gum.mockReturnValue(new Promise<FakeStream>((r) => (grant = r)))
    const ac = new AbortController()
    const p = startCapture({ maxSeconds: 1, onEnd: vi.fn(), signal: ac.signal })
    ac.abort()
    grant(stream)
    await expect(p).rejects.toBeInstanceOf(CaptureError)
    expectReleased()
  })

  it('abort while the question is open rejects at once, frees the slot, stops a late stream', async () => {
    let grant: (s: FakeStream) => void = () => undefined
    const late = new FakeStream()
    const second = new FakeStream()
    gum.mockReturnValueOnce(new Promise<FakeStream>((r) => (grant = r)))
    gum.mockResolvedValueOnce(second)
    const ac = new AbortController()
    const first = startCapture({ maxSeconds: 5, onEnd: vi.fn(), signal: ac.signal })
    ac.abort()
    const outcome = await Promise.race([
      first.then(
        () => 'resolved',
        (e: unknown) => e,
      ),
      tick().then(() => 'pending'),
    ])
    expect(outcome).toMatchObject({ problem: 'failed' })
    expect(FakeCtx.all[0]?.closed).toBe(1)

    // The slot is free although the question is still open.
    const onEnd = vi.fn()
    const cap = await startCapture({ maxSeconds: 5, onEnd })
    // The old call's stream arrives late: stopped, and the newer capture is untouched.
    grant(late)
    await tick()
    expect(late.track.stops).toBeGreaterThan(0)
    expect(second.track.stops).toBe(0)
    expect(FakeCtx.all[1]?.closed).toBe(0)
    // The newer call still owns the slot.
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toMatchObject({
      problem: 'busy',
    })
    cap.cancel()
    expect(second.track.stops).toBeGreaterThan(0)
    expect(onEnd).not.toHaveBeenCalled()
  })

  it('an already aborted signal rejects before any audio object exists', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(
      startCapture({ maxSeconds: 1, onEnd: vi.fn(), signal: ac.signal }),
    ).rejects.toMatchObject({ problem: 'failed' })
    expect(FakeCtx.all).toHaveLength(0)
    const { cap } = await begin()
    cap.cancel()
  })

  it('a page hidden while the question was open is refused after the permission', async () => {
    let grant: (s: FakeStream) => void = () => undefined
    gum.mockReturnValue(new Promise<FakeStream>((r) => (grant = r)))
    const p = startCapture({ maxSeconds: 1, onEnd: vi.fn() })
    hide('hidden')
    grant(stream)
    await expect(p).rejects.toMatchObject({ problem: 'hidden' })
    expectReleased()
  })

  it('rejects with insecure before touching any audio API', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: false, configurable: true })
    await expect(startCapture({ maxSeconds: 1, onEnd: vi.fn() })).rejects.toMatchObject({
      problem: 'insecure',
    })
    expect(FakeCtx.all).toHaveLength(0)
  })
})

