import { useCallback, useRef } from 'react';

export const MIN_PRESS_TIME = 1000; //ms

// LongPress Handling on Messages to fire actionsheet.
// onLongPress gets the msgNr of the message that was pressed for at least MIN_PRESS_TIME.
export function useLongPress(onLongPress: (msgNr: number) => void) {
  // must be a ref (not a plain variable) so it survives re-renders between touchstart and touchend
  const btnpresstime = useRef<number>(0);
  const latest = useRef(onLongPress);
  latest.current = onLongPress;

  const handleButtonPress = useCallback(() => {
    btnpresstime.current = Date.now();
    console.log("Long Press time start: " + btnpresstime.current);
  }, []);

  // check how long clicked on a message to show options
  const handleButtonRelease = useCallback((msgNr: number) => {

    const btnstop = Date.now();
    const difftime = btnstop - btnpresstime.current;
    console.log("Long Press time stop: " + btnstop);
    console.log("Diff: " + difftime);

    if (difftime >= MIN_PRESS_TIME) { // is click
      console.log('selected msgnr: ' + msgNr);
      latest.current(msgNr);
    }
  }, []);

  return { handleButtonPress, handleButtonRelease };
}
