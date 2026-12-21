import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'

import { VoiceRecorder, type VoiceProblem, type VoiceResult, type VoiceState } from './voiceRecorder'

export type { VoiceProblem, VoiceResult, VoiceState }

export interface VoiceRecorderApi {
  state: VoiceState
  /** 0..1 */
  level: number
  elapsed: number
  limit: number
  problem: VoiceProblem | null
  result: VoiceResult | null
  /** Call directly in the tap handler. */
  start(): void
  stop(): void
  reset(): void
}

/** limitBytes is the node's voice limit; the recording stops there, at most after 60 s. */
export function useVoiceRecorder(limitBytes: number): VoiceRecorderApi {
  const ref = useRef<VoiceRecorder | null>(null)
  ref.current ??= new VoiceRecorder(limitBytes)
  const recorder = ref.current

  useEffect(() => {
    recorder.setLimit(limitBytes)
  }, [recorder, limitBytes])
  // Releases the microphone on unmount (also on the StrictMode probe: the recorder stays usable).
  useEffect(() => () => {
    recorder.dispose()
  }, [recorder])

  const snap = useSyncExternalStore(recorder.subscribe, recorder.getSnapshot)
  const start = useCallback(() => {
    void recorder.start()
  }, [recorder])
  const stop = useCallback(() => {
    recorder.stop()
  }, [recorder])
  const reset = useCallback(() => {
    recorder.reset()
  }, [recorder])

  return {
    state: snap.state,
    level: snap.level,
    elapsed: snap.elapsedMs,
    limit: snap.limitMs,
    problem: snap.problem,
    result: snap.result,
    start,
    stop,
    reset,
  }
}
