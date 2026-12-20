import { useEffect, useRef } from 'react';
import type { MutableRefObject, RefObject } from 'react';

// Height of the message input: calculated here from the native textarea instead of Ionic's autoGrow.
// Ionic sizes the box from a hidden copy of the text (data-replicated-value) inside a grid with
// "grid-auto-rows: 100%" (a WebKit workaround). On iOS the box then sometimes stays one line high and the
// other lines are cut off. The scrollHeight of the textarea itself is reliable. Up to MSG_INPUT_MAX_LINES
// lines the box grows, then the text scrolls inside.
const MSG_INPUT_MAX_LINES = 4;

// returns scheduleMsgInputResize, to be called after the text was set by code (that fires no input event)
export function useMsgInputResize(
  textAreaInputRef: RefObject<HTMLIonTextareaElement>,
  activeChatFilter: string | null,
  updateMsgBytesRef: MutableRefObject<() => void>
) {
  const resizeMsgInputRef = useRef<() => void>(() => {});
  // called after the text was set by code, which fires no input event
  const scheduleMsgInputResize = () => {
    window.setTimeout(() => { resizeMsgInputRef.current(); updateMsgBytesRef.current(); }, 30);
  };

  useEffect(() => {
    if (activeChatFilter === null) return;
    const ionTa = textAreaInputRef.current;
    if (!ionTa) return;

    let nativeTa: HTMLTextAreaElement | null = null;
    let observer: ResizeObserver | null = null;
    let lastWidth = 0;
    let rafId = 0;

    const resize = () => {
      if (!nativeTa) return;
      const cs = window.getComputedStyle(nativeTa);
      const lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3 || 22;
      const maxH = lineH * MSG_INPUT_MAX_LINES;
      nativeTa.style.height = "auto";
      const h = Math.max(lineH, Math.min(nativeTa.scrollHeight, maxH));
      nativeTa.style.height = h + "px";
      nativeTa.style.overflowY = nativeTa.scrollHeight > maxH ? "auto" : "hidden";
    };
    resizeMsgInputRef.current = resize;
    const events = ["input", "keyup", "compositionend", "change", "focus"];

    ionTa.getInputElement().then(el => {
      nativeTa = el;
      events.forEach(e => el.addEventListener(e, resize));
      // the width changes with the orientation or the keyboard: the number of lines with it.
      // resize() sets the height of the observed element, so it runs in the next frame: inside the
      // callback it would trigger "ResizeObserver loop completed with undelivered notifications"
      // (on iOS Capacitor logs that as STARTUP JS ERROR)
      observer = new ResizeObserver(entries => {
        const w = entries[0].contentRect.width;
        if (w !== lastWidth) {
          lastWidth = w;
          cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(resize);
        }
      });
      observer.observe(el);
      resize();
    });

    return () => {
      if (nativeTa) events.forEach(e => nativeTa!.removeEventListener(e, resize));
      observer?.disconnect();
      cancelAnimationFrame(rafId);
      resizeMsgInputRef.current = () => {};
    };
  }, [activeChatFilter]);

  return scheduleMsgInputResize;
}
