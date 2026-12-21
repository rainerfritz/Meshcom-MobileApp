import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import ChatViewStore from '../../store/ChatViewStore';

// how a chat is left: iOS edge swipe and the Android hardware back button lead back to the chat list.
// chatTabActive: Chat tab shown (derived from the route, Ionic view events do not fire in this tab setup)
export function useChatBackNavigation(chatTabActive: boolean, activeChatFilter: string | null, goBackToList: () => void) {

  // tell the app that a chat is open: it switches the router swipe back off (iOS), see ChatViewStore
  useEffect(() => {
    const inChat = chatTabActive && activeChatFilter !== null;
    ChatViewStore.update(s => { s.inChatView = inChat; });
    return () => { ChatViewStore.update(s => { s.inChatView = false; }); };
  }, [chatTabActive, activeChatFilter]);

  // iOS: swipe from the left edge to the right inside a chat leads back to the chat list
  // (the router swipe would jump to the tab that was open before)
  useEffect(() => {
    if (Capacitor.getPlatform() !== "ios" || !chatTabActive || activeChatFilter === null) return;

    const EDGE = 30, MIN_DX = 70, MAX_DY = 60;
    let startX = -1, startY = 0;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      startX = t.clientX < EDGE ? t.clientX : -1;
      startY = t.clientY;
    };
    const onEnd = (e: TouchEvent) => {
      if (startX < 0) return;
      const t = e.changedTouches[0];
      if (t.clientX - startX > MIN_DX && Math.abs(t.clientY - startY) < MAX_DY) goBackToList();
      startX = -1;
    };
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
    };
  }, [chatTabActive, activeChatFilter]);

  // Android: the hardware back button inside a chat leads back to the chat list. Without this the router takes it
  // and jumps to the tab that was open before. Priority 5: open overlays (100, e.g. a modal) still close first,
  // the router's own handler (0) is not reached while a chat is open.
  useEffect(() => {
    if (!chatTabActive || activeChatFilter === null) return;

    const onIonBackButton = (ev: Event) => {
      (ev as CustomEvent).detail.register(5, () => {
        goBackToList();
      });
    };
    document.addEventListener("ionBackButton", onIonBackButton);
    return () => document.removeEventListener("ionBackButton", onIonBackButton);
  }, [chatTabActive, activeChatFilter]);
}
