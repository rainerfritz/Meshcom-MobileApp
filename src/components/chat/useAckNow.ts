import { useEffect, useState } from 'react';
import type { MsgType } from '../../utils/AppInterfaces';
import { PN_CONFIRM_TIMEOUT_MS, isOwnPn } from '../../utils/PnRetry';

// Reference time for the derived ack state of own DMs. The node does not report when it gives up retrying a DM, so the
// "unconfirmed" state is derived from the message timestamp. It moves on periodically, but only while an own DM still
// waits for its ACK.
export function useAckNow(msgArr: MsgType[], ownCall: string): [number, () => void] {
  const [ackNow, setAckNow] = useState<number>(Date.now());
  useEffect(() => {
    const hasPendingOwnDm = (now: number) =>
      msgArr.some(m => m.ack !== 2 && isOwnPn(m, ownCall) && now - m.timestamp <= PN_CONFIRM_TIMEOUT_MS);

    setAckNow(Date.now());
    if (!hasPendingOwnDm(Date.now())) return;

    const timer = setInterval(() => {
      const now = Date.now();
      setAckNow(now);
      // the last waiting DM ran into the timeout - nothing left to watch
      if (!hasPendingOwnDm(now)) clearInterval(timer);
    }, 30000);
    return () => clearInterval(timer);
  }, [msgArr, ownCall]);
  return [ackNow, () => setAckNow(Date.now())];
}
