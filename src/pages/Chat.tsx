import { IonButton, IonActionSheet, IonContent, IonFab, IonFabButton, IonFooter, IonHeader, IonIcon, IonInput, IonItem, IonList, IonModal, IonNote, IonPage, IonRadio, IonRadioGroup, IonText, IonTitle, IonToolbar, useIonViewDidEnter, useIonViewWillEnter, IonAlert, useIonViewWillLeave, IonButtons, IonLabel, IonTextarea } from '@ionic/react';
import React,{ useEffect, useRef, useState } from 'react';
import {ConfType, MsgType, InfoData} from '../utils/AppInterfaces';
import {useBLE} from '../hooks/BleHandler';
import './Chat.css';
import { useStoreState } from 'pullstate';
import { DevIDStore } from '../store';
import { getConfigStore, getDevID, getMsgStore, getPlatformStore } from '../store/Selectors';
import MsgStore from '../store/MsgStore';
import ConfigStore from '../store/ConfStore';
import { checkmark, cloudDoneOutline, cloudOutline, cloudOfflineOutline, caretForwardCircle, mail, arrowBack, volumeHigh, volumeMute, chevronDownCircle, funnel, close as closeIcon, add as addIcon, createOutline, star, starOutline } from 'ionicons/icons';
import { LocalNotifications } from '@capacitor/local-notifications';
import PlatformStore from '../store/PlatformStore';
import { Keyboard } from '@capacitor/keyboard';
import { Clipboard } from '@capacitor/clipboard';
import type { OverlayEventDetail } from '@ionic/core';
import AppActiveState  from '../store/AppActive';
import {MsgTxtLink} from '../components/MsgTxtLink';
import ConfigObject from '../utils/ConfigObject';
import BLEconnStore from '../store/BLEconnected';
import {getBLEconnStore} from '../store/Selectors';
import DMfrmMapStore from '../store/DMfrmMap';
import NotifyMsgState from '../store/NotifyMsg';
import LogS from '../utils/LogService';
import DatabaseService, { TextFilter } from '../DBservices/DataBaseService';
import AlertCard from '../components/AlertCard';
import NodeInfoStore from '../store/NodeInfoStore';
import ChatSettingsStore from '../store/ChatSettingsStore';
import ChatViewStore from '../store/ChatViewStore';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { APP_SETTING_CHAT_FAV_CALLS } from '../utils/AppSettingKeys';
import ChatUnseenStore from '../store/ChatUnseenStore';
import ChatPreviewStore from '../store/ChatPreviewStore';
import { buildTestMsgs } from '../utils/TestMsgsPosis';
import { buildChatText, buildTxtFrame, chatDestination, chatTextLength, checkChatText } from '../utils/BleTextFrame';
import UpdateFW from '../store/UpdtFW';
import { RECOMMENDED_FW_VERSION } from '../utils/FwVersion';
import { isSubscribedGroup } from '../utils/MsgFilter';
import { PN_CONFIRM_TIMEOUT_MS, displayAckState, isOwnPn } from '../utils/PnRetry';


// dev only: inject demo bubbles into the chat to check the bubble design without a connected
// node. They live in the Pullstate store only, are never written to the database and vanish on
// the next real store rebuild. Keep this false for normal operation and for commits.
const INJECT_TEST_MSGS = false;


const Tab3: React.FC = () => {


  const MAX_CHAR_TEXTINPUT = 150;
  const MAX_CHAR_CALLSIGN = 11;
  const MIN_CHAR_CALLSIGN = 1;


  const {sendDV} = useBLE();


  // devid from store
  const devID_s = useStoreState(DevIDStore, getDevID);
  
  // msgs from store
  const msgArr_s:MsgType[] = useStoreState(MsgStore, getMsgStore);

  // get config for node callsign. need to know if the message in store is ours
  const config_s:ConfType = useStoreState(ConfigStore, getConfigStore);

  // get current AppState
  const isAppActive = AppActiveState.useState(s => s.active);

  // BLE connected from store
  const ble_connected:boolean = useStoreState(BLEconnStore, getBLEconnStore);

  // reference to the textarea input field
  const textAreaInputRef = useRef<HTMLIonTextareaElement>(null);

  // get platform info
  const thisPlatform = useStoreState(PlatformStore, getPlatformStore);

  // store notifypermission
  const canNotify = useRef<boolean>(false);

  // flag we got a new message to fire notification - has full new message object
  const notifyMsg_s = useStoreState(NotifyMsgState, s => s.notifyMsg);

  // state to show callsign on DMs at Textinput
  const [shCallsign, setShCallsign] = useState<boolean>(false);
  // inputref for to callsign
  const callsignInputRef = useRef<HTMLIonInputElement>(null);
  // remember last dm to callsign
  const toCallsign_ = useRef<string>("");
  // last callsign when DM segment was active
  const lastDMcallsign = useRef<string>("");

  // longpress event
  const MIN_PRESS_TIME = 1000; //ms
  //actionsheet
  const [isOpenAS, setIsOpenAS] = useState(false);
  // message number from long press event
  const [msgNrAS, setMsgNrAS] = useState<number>();

  // reference to bottom of chat
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // DM callsign trigger from Map
  const dmFrmMap_ = DMfrmMapStore.useState(s => s.dmfDMfrmMap);

  // stores the last timestamp of a message in chat to insert date panel
  const lastMsgTime = useRef<number>(Date.now());

  // remember if this page is active
  const thisPageActive = useRef<boolean>(false);

  // alertcard handling
  const [shAlertCard, setShAlertCard] = useState<boolean>(false);
  const [alHeader, setAlHeader] = useState<string>("");
  const [alMsg, setAlMsg] = useState<string>("");

  // Nodeinfostore to get the groups subscribed on the node
  const nodeInfo_s:InfoData = useStoreState(NodeInfoStore, s => s.infoData);

  // null = main list; non-null = the active chat filter ("ALL", "DM", or group number)
  const [activeChatFilter, setActiveChatFilter] = useState<string | null>(null);
  // latest message from someone else per channel key, shown as a preview line on the main chat list items
  const chatPreviews = ChatPreviewStore.useState(s => s.previews);

  // unseen message flags per filter key, shared with the tab bar badge
  const unseenFlags = ChatUnseenStore.useState(s => s.unseenFlags);
  // unseen message counts per filter key, shown as a badge on the chat list item
  const unseenCounts = ChatUnseenStore.useState(s => s.unseenCounts);

  // timestamp of the first "new" message in the active channel; a "New Messages" divider is rendered above it. Null = no divider.
  const [dividerTimestamp, setDividerTimestampState] = useState<number | null>(null);
  const dividerTimestampRef = useRef<number | null>(null);
  const setDividerTimestamp = (ts: number | null) => { dividerTimestampRef.current = ts; setDividerTimestampState(ts); };

  // favourite callsigns for the To Callsign field, the modal to pick / edit them and the manual add input
  const favCallsigns = ChatSettingsStore.useState(s => s.favCallsigns);
  const [isOpenFavModal, setIsOpenFavModal] = useState<boolean>(false);
  const [addFavText, setAddFavText] = useState<string>("");

  // audio alert flags per channel (true = enabled, default when missing)
  const audioFlags = ChatSettingsStore.useState(s => s.audioFlags);
  // blocked callsigns per channel key ("GLOBAL" | "ALL" | "DM" | group number)
  const blockedCallsigns = ChatSettingsStore.useState(s => s.blockedCallsigns);
  // text filters per channel key ("GLOBAL" | "ALL" | "DM" | group number)
  const textFilters = ChatSettingsStore.useState(s => s.textFilters);

  // block-callsign flow: candidate callsign, scope-choice action sheet, confirmation alert
  const [blockCandidateCall, setBlockCandidateCall] = useState<string>("");
  const [isOpenBlockScopeAS, setIsOpenBlockScopeAS] = useState<boolean>(false);
  const [shConfirmBlockAlert, setShConfirmBlockAlert] = useState<boolean>(false);
  const [confirmBlockScope, setConfirmBlockScope] = useState<string>("");

  // filter management modal (funnel icon on list items)
  const [showFilterModal, setShowFilterModal] = useState<boolean>(false);
  const [filterModalChannel, setFilterModalChannel] = useState<string>("");
  // inline "add blocked callsign" box: which section ("GLOBAL" or a channel key) is expanded, if any
  const [addBlockOpenFor, setAddBlockOpenFor] = useState<string | null>(null);
  const [addBlockText, setAddBlockText] = useState<string>("");

  // text filter creation/edit modal
  const [isOpenTextFilterModal, setIsOpenTextFilterModal] = useState<boolean>(false);
  const [tfChannelContext, setTfChannelContext] = useState<string>("ALL");
  const [tfScope, setTfScope] = useState<string>("GLOBAL");
  const [tfMatchType, setTfMatchType] = useState<'exact' | 'contains'>('exact');
  const [tfText, setTfText] = useState<string>("");
  const [tfEditId, setTfEditId] = useState<string | null>(null);
  const [tfEditPrevScope, setTfEditPrevScope] = useState<string | null>(null);

  // reference to the IonContent to control/observe scrolling
  const contentRef = useRef<HTMLIonContentElement>(null);
  // whether the user is currently scrolled to the bottom of the active chat
  const isAtBottomRef = useRef<boolean>(true);
  // show the "scroll to bottom" floating button when the user has scrolled up
  const [showScrollDownBtn, setShowScrollDownBtn] = useState<boolean>(false);
  // remember scroll position per channel so it's restored when switching back
  const scrollPositions = useRef<Record<string, number>>({});
  // remember whether each channel was scrolled to the bottom, so we re-scroll to the (possibly new) bottom instead of an outdated position
  const atBottomPositions = useRef<Record<string, boolean>>({});
  // true while we're programmatically animating a scroll, to ignore the scroll events it fires
  const isProgrammaticScroll = useRef<boolean>(false);

  // Flag that we send a DM when in DM or group segment
  const [sendDMGrpFlag, setSendDMGrpFlag] = useState<boolean>(false);

  // reference time for the derived ack state of own DMs ("unconfirmed" after PN_CONFIRM_TIMEOUT_MS without ACK)
  const [ackNow, setAckNow] = useState<number>(Date.now());




  // Tasks we do when we entered the screen.
  useIonViewDidEnter (()=>{
    LogS.log(0,"Chat window did enter");
    thisPageActive.current = true;
    // set the bottom reference
    if(bottomRef.current === null) bottomRef.current = document.getElementById('bottomRefID') as HTMLDivElement;

    // apply any unseen markers set while this page was inactive
    const initSegs: Record<string, number> = ConfigObject.getInitChatSegmentMarkers();
    if(Object.keys(initSegs).length > 0){
      const flags: Record<string, boolean> = {};
      Object.keys(initSegs).forEach(seg => { flags[seg] = true; });
      ChatUnseenStore.update(s => {
        s.unseenFlags = { ...s.unseenFlags, ...flags };
        const counts = { ...s.unseenCounts };
        Object.entries(initSegs).forEach(([seg, cnt]) => { counts[seg] = (counts[seg] ?? 0) + cnt; });
        s.unseenCounts = counts;
      });
      ConfigObject.clearInitChatSegmentMarkers();
    }

    // load the favourite callsigns
    DatabaseService.getAppSetting(APP_SETTING_CHAT_FAV_CALLS).then(val => {
      ChatSettingsStore.update(s => { s.favCallsigns = val ? val.split(',').filter(c => c.length > 0) : []; });
    });

    // load persisted audio + block-filter + text-filter settings
    DatabaseService.getChatSettings().then(({ audioFlags, blockedCallsigns, textFilters }) => {
      ChatSettingsStore.update(s => { s.audioFlags = audioFlags; s.blockedCallsigns = blockedCallsigns; s.textFilters = textFilters; });
    });

    //const devid = devID_s;
    //updateDevID(devid);
    setAckNow(Date.now());
    if (activeChatFilter !== null) scrollToBottom();
  }, [activeChatFilter]);


  // do everything we need to do before entering the screen
  useIonViewWillEnter(()=>{
    // on android we need to create a channel to play custom sound
    if(thisPlatform){
      console.log("Platform at chat: " + thisPlatform);
      hasNotifyPermission();
    }

  }, [thisPlatform]);

  // remember that we left the page
  useIonViewWillLeave(()=>{
    thisPageActive.current = false;
  });


  // actions when app goes or comes from background
  useEffect(() => {
    LogS.log(0,"Chat - App active: " + isAppActive);
    // update BLE Hook
    LogS.log(0,"Chat - BLE Connected: " + ble_connected);
    console.log("Chat - BLE DevID: " + devID_s);
    // scroll down if Chat screen gets active again
    if (isAppActive) {
      setAckNow(Date.now());

      if (activeChatFilter !== null) scrollToBottom();
    } 
  }, [isAppActive]);


  // The node does not report when it gives up retrying a DM, so the "unconfirmed" state is derived
  // from the message timestamp. Re-render periodically, but only while an own DM is still waiting for its ACK.
  useEffect(() => {
    const hasPendingOwnDm = (now: number) =>
      msgArr_s.some(m => m.ack !== 2 && isOwnPn(m, config_s.callSign) && now - m.timestamp <= PN_CONFIRM_TIMEOUT_MS);

    setAckNow(Date.now());
    if (!hasPendingOwnDm(Date.now())) return;

    const timer = setInterval(() => {
      const now = Date.now();
      setAckNow(now);
      // the last waiting DM ran into the timeout - nothing left to watch
      if (!hasPendingOwnDm(now)) clearInterval(timer);
    }, 30000);
    return () => clearInterval(timer);
  }, [msgArr_s, config_s.callSign]);




  // always show last message in chat
  const scrollToBottom = async () => {
    if (contentRef.current) {
      isProgrammaticScroll.current = true;
      // retry a few times: the list content can still grow (late layout, images,
      // messages appended after coming back from background) right after the
      // first jump, which otherwise leaves the view short of the real bottom
      for (let attempt = 0; attempt < 6; attempt++) {
        await contentRef.current.scrollToBottom(attempt === 0 ? 300 : 0);
        const el = await contentRef.current.getScrollElement();
        if (el.scrollHeight - el.scrollTop - el.clientHeight < 2) break;
        await new Promise(resolve => setTimeout(resolve, 150));
      }
      isProgrammaticScroll.current = false;
    }
    isAtBottomRef.current = true;
    setShowScrollDownBtn(false);
    if (activeChatFilter) {
      ChatUnseenStore.update(s => { s.unseenFlags = { ...s.unseenFlags, [activeChatFilter]: false }; s.unseenCounts = { ...s.unseenCounts, [activeChatFilter]: 0 }; });
    }
  }

  // detect scroll position to know if the user is at the bottom, show/hide the scroll-down button and remember position per channel
  const handleScroll = async () => {
    if (!contentRef.current || activeChatFilter === null || isProgrammaticScroll.current) return;
    const el = await contentRef.current.getScrollElement();
    const threshold = 60;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
    isAtBottomRef.current = atBottom;
    setShowScrollDownBtn(!atBottom);
    scrollPositions.current[activeChatFilter] = el.scrollTop;
    atBottomPositions.current[activeChatFilter] = atBottom;
    if (atBottom) {
      ChatUnseenStore.update(s => { s.unseenFlags = { ...s.unseenFlags, [activeChatFilter]: false }; s.unseenCounts = { ...s.unseenCounts, [activeChatFilter]: 0 }; });
    }
  }

  

  // destination the message in the input would be sent to, "" for all
  const currentDestination = () => chatDestination(
    shCallsign ? callsignInputRef.current?.value : null,
    sendDMGrpFlag ? toCallsign_.current : null);

  // byte counter below the message input, 0 = nothing typed
  const [msgBytes, setMsgBytes] = useState<number>(0);
  const [msgMaxBytes, setMsgMaxBytes] = useState<number>(0);
  const updateMsgBytesRef = useRef<() => void>(() => {});
  updateMsgBytesRef.current = () => {
    const txt = (textAreaInputRef.current?.value ?? "").toString();
    const { len, max } = chatTextLength(buildChatText(txt, currentDestination()));
    setMsgBytes(txt ? len : 0);
    setMsgMaxBytes(max);
  };
  // after every render: destination and text are also set by code (reply, resend, channel change)
  useEffect(() => updateMsgBytesRef.current());

  // sending a textmessage
  const sendMsg = async () => {

    if(!ble_connected){
      console.log("BLE not connected");
      // ask the app-wide BleDiscoAlert (App.tsx) to (re-)show itself
      BLEconnStore.update(s => { s.discoAlertRequestCount++; });
      return;
    }
    console.log("Sending Message");
    console.log("shCallsign: " + shCallsign);
    console.log("sendDMGrpFlag: " + sendDMGrpFlag);
    const dest = currentDestination();
    console.log("Destination: " + dest);

    // remember the callsign of a DM (only possible when the DM segment is active)
    if (dest && !sendDMGrpFlag) {
      toCallsign_.current = dest;
      lastDMcallsign.current = dest;
    }

    if(textAreaInputRef !== null){
      
      const txMsg = textAreaInputRef.current!.value;

      if(txMsg){

        if(txMsg !== null ){

          const txMsg_str = txMsg.toString();

          if(txMsg_str.length > 0){

            const final_msg_str = buildChatText(txMsg_str, dest);

            LogS.log(0,"CHAT SendMsg: " + final_msg_str);

            // limits count UTF-8 bytes, the input field only counts characters
            const lengthError = checkChatText(final_msg_str);
            const frame = lengthError ? null : buildTxtFrame(final_msg_str);
            if (frame === null) {
              LogS.log(1,"CHAT - Message too long, not sent");
              setAlHeader("Message too long");
              setAlMsg(lengthError);
              setShAlertCard(true);
              return; // the text stays in the input to be shortened
            }

            try {
              await sendDV(frame, ConfigObject.getBleDevId());
            } catch (error) {
              LogS.log(1,"CHAT - Error sending message to node: " + error);
              setAlHeader("Error sending message");
              setAlMsg("Error sending message to node: " + error);
              setShAlertCard(true);
              return;
            }

            // add message to queue
            //addMsgQueue(final_msg_str);

            // clear input
            //textInputRef.current!.value = "";
            textAreaInputRef.current!.value = "";
            scheduleMsgInputResize();

            // close dm input
            //setShCallsign(false);
            // close keyboard
            Keyboard.hide();
            
            // always jump to the bottom to show the message just sent
            scrollToBottom();
            
          }
        }
      }
    }
  }



  // run once at mount - the webview is resized natively for the keyboard,
  // we only have to keep the newest message in view when it opens or closes
  useEffect(() => {
    const listeners = [
      Keyboard.addListener('keyboardDidShow', () => scrollToBottom()),
      Keyboard.addListener('keyboardDidHide', () => scrollToBottom())
    ];

    LogS.log(0,"Chat - Mounted Page");

    return () => {
      listeners.forEach(l => l.then(handle => handle.remove()));
    };
  }, []);


  // Height of the message input: calculated here from the native textarea instead of Ionic's autoGrow.
  // Ionic sizes the box from a hidden copy of the text (data-replicated-value) inside a grid with
  // "grid-auto-rows: 100%" (a WebKit workaround). On iOS the box then sometimes stays one line high and the
  // other lines are cut off. The scrollHeight of the textarea itself is reliable. Up to MSG_INPUT_MAX_LINES
  // lines the box grows, then the text scrolls inside.
  const MSG_INPUT_MAX_LINES = 4;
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


  // check if we have permission for notifications
  const hasNotifyPermission = async () => {

    if((await LocalNotifications.checkPermissions()).display === 'granted'){
      console.log("Local Notification are granted");
      canNotify.current = true;

      //create a channel for notify on adroid
      if (thisPlatform === "android") {
        // Also created in Connect.tsx right after permission grant, so channel '1' exists
        // even if the Chat tab is never opened before the first notification fires; these
        // calls are idempotent and just re-affirm the same channels.
        try {
          await LocalNotifications.createChannel({
            id: '1',
            name: 'channel1',
            importance: 4,
            visibility: 1,
            vibration: true,
            sound: 'morse_r.wav'
          });
          // silent channel used when audio alerts are disabled for a chat
          await LocalNotifications.createChannel({
            id: 'silent',
            name: 'channel_silent',
            importance: 3,
            visibility: 1,
            vibration: false,
            sound: ''
          });
        } catch (e) {
          console.log("Failed to create Android notification channels: " + e);
        }
        // sound: "android.resource://io.ionic.meshcom/raw/morse_r.wav"
        const channels = await LocalNotifications.listChannels();
        console.log("Channels:");
        for (const ch of channels.channels) {
          console.log("id: " + ch.id);
          console.log("importance " + ch.importance);
          console.log("sound " + ch.sound);
          console.log("visibility " + ch.visibility);
        }
      }
    } else {
      // TODO action when no permission for notifies is set
      console.log("No Notify Permission set!");
      
    }
  }


  // scroll to bottom if new message arrives, but only if the user hasn't scrolled up
  useEffect(() => {

    if (msgArr_s && msgArr_s.length > 0) {
      console.log("Chat - New Message Arrived");          

      if (isAtBottomRef.current) {
        scrollToBottom();
      }
    }

  }, [msgArr_s]);


  // dev only (INJECT_TEST_MSGS): append demo bubbles to the store so the chat design can be
  // checked without a node. Depends on msgArr_s because handleSegmentChange rebuilds the store
  // asynchronously via setChatFilters() right after setting the filter - injecting on the filter
  // alone would be overwritten again. The msgNr guard keeps that from looping.
  useEffect(() => {
    if (!INJECT_TEST_MSGS || activeChatFilter === null) return;

    const testMsgs = buildTestMsgs(config_s.callSign, activeChatFilter);
    const testIds = new Set(testMsgs.map(m => m.msgNr));
    if (msgArr_s.some(m => testIds.has(m.msgNr))) return;

    MsgStore.update(s => { s.msgArr = [...s.msgArr, ...testMsgs]; });
  }, [activeChatFilter, msgArr_s, config_s.callSign]);


  // Trigger that we fire a notification on new message
  useEffect(() => {
    console.log("CHAT - New Message to Notify: ");
    console.log(notifyMsg_s);

    // if a message arrives in another segment than the current one set the background color class to indicate new message
    if (notifyMsg_s.msgNr === 0) return; // skip default/initial state

    if (notifyMsg_s.isDM !== undefined && notifyMsg_s.isGrpMsg !== undefined) {

      let msgType = "ALL";

      if (notifyMsg_s.isDM === 0 && notifyMsg_s.isGrpMsg === 0) {
        msgType = "ALL";
      }
      else if (notifyMsg_s.isDM === 1 && notifyMsg_s.isGrpMsg === 0) {
        msgType = "DM";
      }
      else if (notifyMsg_s.isGrpMsg === 1 && notifyMsg_s.isDM === 1) {
        msgType = notifyMsg_s.grpNum.toString();
      }

      console.log("Message Type: " + msgType);

      // a blocked callsign or matching text filter (global or channel-specific) means this message is hidden from chat, so it must not alert or flag as unseen either
      const isFiltered = DatabaseService.isBlocked(notifyMsg_s.fromCall, msgType) || DatabaseService.isTextFiltered(notifyMsg_s.msgTXT, msgType);

      if (!isFiltered) {
        // a node with no group set passes every group to the phone: only alert for groups set on the node.
        // The message still counts as unseen, so it shows up as new if the group is added later
        const isForeignGroup = notifyMsg_s.isGrpMsg === 1 && !isSubscribedGroup(notifyMsg_s.grpNum, NodeInfoStore.getRawState().infoData);
        if (isForeignGroup) {
          LogS.log(0, "Chat - No notification, group not set on the node: " + notifyMsg_s.grpNum);
        } else {
          const audioOn = ChatSettingsStore.getRawState().audioFlags[msgType] !== false;
          const notify_title = "New Message from " + notifyMsg_s.fromCall;
          notifyMsgUser(notify_title, notifyMsg_s.msgTXT, audioOn);
        }

        // only counts as "seen" if the chat tab is visible, showing this exact channel, scrolled to the bottom
        const isSeen = thisPageActive.current && isAppActive && msgType === activeChatFilter && isAtBottomRef.current;
        ChatUnseenStore.update(s => {
          s.unseenFlags = { ...s.unseenFlags, [msgType]: !isSeen };
          s.unseenCounts = { ...s.unseenCounts, [msgType]: isSeen ? 0 : (s.unseenCounts[msgType] ?? 0) + 1 };
        });

        // channel is open but message isn't instantly seen (scrolled up / app backgrounded) - mark where the new messages start
        if (!isSeen && msgType === activeChatFilter && dividerTimestampRef.current === null) {
          setDividerTimestamp(notifyMsg_s.timestamp);
        }
      }
    }

  }, [notifyMsg_s.msgNr]);


  // local notification method — playSound controls whether sound is included
  const notifyMsgUser = async (title_:string, body_:string, playSound: boolean = true) => {
    if(canNotify.current === true){
      if(thisPlatform === "ios"){
        LocalNotifications.schedule({
          notifications: [
            {
              title:title_,
              body: body_,
              id: Math.floor(Math.random() * 600000),
              schedule: {
                at: new Date(Date.now() + 1000 * 1), // in 1 secs
                repeats: false
              },
              ...(playSound ? { sound: 'default' } : {}),
            }]
        });
      }

      if(thisPlatform === "android"){
        LocalNotifications.schedule({
          notifications: [
            {
              title: title_,
              body: body_,
              id: Math.floor(Math.random() * 600000),
              schedule: {
                at: new Date(Date.now() + 1000 * 1), // in 1 secs
                repeats: false
              },
              channelId: playSound ? '1' : 'silent',
              smallIcon: 'res://drawable/meshcom_logo_32x32_transp_gray',
              largeIcon: 'res://drawable/meshcom_logo_64x64',
              sound: playSound ? 'morse_r.wav' : ''
            }]
        });
      }
    }
  }


  // switch message type - own vs. received (all channel types look the same when received)
  const msgType = (msg_:MsgType) =>{
    return msg_.fromCall === config_s.callSign ? "own-message" : "received-message";
  }


  // handle the Direct Message Button from the map
  useEffect(() => {
    if(dmFrmMap_.shDMfrmMap){
      console.log("Chat - DM from Map to Call: " + dmFrmMap_.dmCallMap);
      toCallsign_.current = dmFrmMap_.dmCallMap;
      setShCallsign(true);
      DMfrmMapStore.update(s => {
        s.dmfDMfrmMap.shDMfrmMap = false;
      });
    }
  }, [dmFrmMap_]);



  // LongPress Handling on Messages to fire actionsheet
  // must be a ref (not a plain variable) so it survives re-renders between touchstart and touchend
  const btnpresstime = useRef<number>(0);

  const handleButtonPress = () => {
    btnpresstime.current = Date.now();
    console.log("Long Press time start: " + btnpresstime.current);
  }

  // check how long clicked on a message to show options
  const handleButtonRelease = (msgNr: number) => {

    const btnstop = Date.now();
    const difftime = btnstop - btnpresstime.current;
    console.log("Long Press time stop: " + btnstop);
    console.log("Diff: " + difftime);

    if (difftime >= MIN_PRESS_TIME) { // is click
      console.log('selected msgnr: ' + msgNr);
      setMsgNrAS(msgNr);
      setIsOpenAS(true);
    }
  }



  // handle actionsheet result copy text / send DM for specific message
  const handleActionSheet = (detailAS: OverlayEventDetail) => {

    console.log("AS Detail: ");
    console.log(detailAS);

    if (detailAS.data) {

      const asActionDetail = detailAS.data.action;
      const selMsg = msgArr_s.filter(msgs => msgs.msgNr === msgNrAS);
      console.log(asActionDetail);

      if (asActionDetail === "copy") {
        console.log("Copy pressed");
        const copyTxt = selMsg[0].msgTXT;
        console.log(copyTxt);
        writeToClipboard(copyTxt);
      }

      if (asActionDetail === "resend") {
        console.log("Resend pressed");
        const resendTxt = selMsg[0].msgTXT;
        // Fill message text into the textarea
        if (textAreaInputRef.current) {
          textAreaInputRef.current.value = resendTxt;
          scheduleMsgInputResize();
        }
        // If DM segment is active, fill toCall (the original recipient) into To Callsign input
        if (activeChatFilter === "DM") {
          const toCallResend = selMsg[0].toCall;
          toCallsign_.current = toCallResend;
          lastDMcallsign.current = toCallResend;
          setShCallsign(true);
          if (callsignInputRef.current) {
            callsignInputRef.current.value = toCallResend;
          }
        }
      }

      if (asActionDetail === "replyTo") {
        console.log("Reply To pressed");
        const replyToCall = selMsg[0].fromCall;
        if (activeChatFilter === "DM") {
          toCallsign_.current = replyToCall;
          lastDMcallsign.current = replyToCall;
          setShCallsign(true);
          if (callsignInputRef.current) {
            callsignInputRef.current.value = replyToCall;
          }
        } else {
          // in ALL/group channels prefill the message text with an @mention instead
          if (textAreaInputRef.current) {
            textAreaInputRef.current.value = "@" + replyToCall + " ";
            scheduleMsgInputResize();
          }
        }
      }

      if (asActionDetail === "blockCallsign") {
        console.log("Block Callsign pressed");
        setBlockCandidateCall(selMsg[0].fromCall);
        setIsOpenBlockScopeAS(true);
      }

      if (asActionDetail === "filterText") {
        console.log("Filter Text pressed");
        if (activeChatFilter) {
          openTextFilterForMessage(activeChatFilter, selMsg[0].msgTXT);
        }
      }

      if (asActionDetail === "addFavourite") {
        // the other party of the message, same as for the Direct Message action
        addFavCallsign(selMsg[0].fromCall === config_s.callSign ? selMsg[0].toCall : selMsg[0].fromCall);
      }

      if (asActionDetail === "sendDM") {
        console.log("DM pressed");
        let selCall = "";

        if(selMsg[0].fromCall === config_s.callSign){
          selCall = selMsg[0].toCall;
        } else {
          selCall = selMsg[0].fromCall;
        }
        
        console.log("DM to Callsign: " + selCall);
        toCallsign_.current = selCall;
        lastDMcallsign.current = selCall;
        setIsOpenAS(false);

        if(activeChatFilter !== "DM"){
          handleSegmentChange("DM", false);
        }

        setShCallsign(true);
        
      }
    }
    setIsOpenAS(false);
  }
  


  // write to clipboard - msg text copy
  const writeToClipboard = async (copytext:string) => {
    await Clipboard.write({
      string: copytext
    });
  };


  // handle the Global / This Chat Only / Cancel choice after picking "Block Callsign"
  const handleBlockScopeSheet = (detailAS: OverlayEventDetail) => {
    setIsOpenBlockScopeAS(false);
    if (detailAS.data && detailAS.data.scope && detailAS.data.scope !== "cancel") {
      setConfirmBlockScope(detailAS.data.scope);
      setShConfirmBlockAlert(true);
    }
  }

  // apply the block after user confirms, persist it and refresh the shared store
  const applyBlockCallsign = async () => {
    setShConfirmBlockAlert(false);
    await DatabaseService.blockCallsign(confirmBlockScope, blockCandidateCall);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // remove a single blocked callsign from a channel (or GLOBAL)
  const handleUnblockCallsign = async (channel: string, callsign: string) => {
    await DatabaseService.unblockCallsign(channel, callsign);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // remove all blocked callsigns for a channel (or GLOBAL)
  const handleClearAllBlocks = async (channel: string) => {
    await DatabaseService.clearBlockedCallsigns(channel);
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
  }

  // manually add a blocked callsign from the filter modal's inline input
  const handleAddBlockedCallsign = async (channel: string) => {
    if (!addBlockText.trim()) return;
    await DatabaseService.blockCallsign(channel, addBlockText.trim());
    ChatSettingsStore.update(s => { s.blockedCallsigns = DatabaseService.getBlockedCallsignsSnapshot(); });
    setAddBlockOpenFor(null);
    setAddBlockText("");
  }

  // open the create-text-filter modal, prefilled with a message's text (from the long-press menu)
  const openTextFilterForMessage = (channel: string, msgTxt: string) => {
    setTfChannelContext(channel);
    setTfScope(channel);
    setTfMatchType("exact");
    setTfText(msgTxt);
    setTfEditId(null);
    setTfEditPrevScope(null);
    setIsOpenTextFilterModal(true);
  }

  // open the edit-text-filter modal for an existing filter (from the filter management modal)
  const openEditTextFilter = (channel: string, filter: TextFilter) => {
    setTfChannelContext(channel);
    setTfScope(channel);
    setTfMatchType(filter.matchType);
    setTfText(filter.text);
    setTfEditId(filter.id);
    setTfEditPrevScope(channel);
    setIsOpenTextFilterModal(true);
  }

  // open the create-text-filter modal manually from the filter management modal (not tied to a message)
  const openManualTextFilter = (scope: string) => {
    setTfChannelContext(filterModalChannel);
    setTfScope(scope);
    setTfMatchType("contains");
    setTfText("");
    setTfEditId(null);
    setTfEditPrevScope(null);
    setIsOpenTextFilterModal(true);
  }

  // persist the create/edit text filter form, moving it between scopes if changed
  const applyTextFilter = async () => {
    if (!tfText.trim()) return;
    const filter: TextFilter = {
      id: tfEditId || (Date.now().toString(36) + Math.random().toString(36).slice(2)),
      text: tfText,
      matchType: tfMatchType,
    };
    if (tfEditId && tfEditPrevScope && tfEditPrevScope !== tfScope) {
      await DatabaseService.removeTextFilter(tfEditPrevScope, tfEditId);
    }
    await DatabaseService.addOrUpdateTextFilter(tfScope, filter);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
    setIsOpenTextFilterModal(false);
    setTfEditId(null);
    setTfEditPrevScope(null);
    setTfText("");
  }

  // remove a single text filter from a channel (or GLOBAL)
  const handleRemoveTextFilter = async (channel: string, filterId: string) => {
    await DatabaseService.removeTextFilter(channel, filterId);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
  }

  // remove all text filters for a channel (or GLOBAL)
  const handleClearAllTextFilters = async (channel: string) => {
    await DatabaseService.clearTextFilters(channel);
    ChatSettingsStore.update(s => { s.textFilters = DatabaseService.getTextFiltersSnapshot(); });
  }

  // renders the "callsign: message text" preview line under a chat list item's label, if a preview exists for that channel
  const renderChatPreview = (channel: string) => {
    const preview = chatPreviews[channel];
    if (!preview) return null;
    return <p className="chat-list-preview">{preview.fromCall}: {preview.msgTXT}</p>;
  }

  // human-readable label for a channel key, used in titles and the filter modal
  const getChannelLabel = (channel: string): string => {
    if (channel === "ALL") return "To All Channel";
    if (channel === "DM") return "Direct Messages";
    return "Group " + channel;
  }

  // open the filter management modal for a given channel
  const openFilterModal = (channel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setFilterModalChannel(channel);
    setShowFilterModal(true);
  }

  // whether a channel (or global) currently has any blocked callsigns or text filters, to color the funnel icon
  const hasActiveFilter = (channel: string): boolean => {
    const globalBlocked = blockedCallsigns["GLOBAL"] || [];
    const chBlocked = blockedCallsigns[channel] || [];
    const globalText = textFilters["GLOBAL"] || [];
    const chText = textFilters[channel] || [];
    return globalBlocked.length > 0 || chBlocked.length > 0 || globalText.length > 0 || chText.length > 0;
  }



  // store the favourite list in the store and the DB
  const saveFavCallsigns = (list:string[]) => {
    ChatSettingsStore.update(s => { s.favCallsigns = list; });
    DatabaseService.setAppSetting(APP_SETTING_CHAT_FAV_CALLS, list.join(','));
  }

  const addFavCallsign = (call:string) => {
    const c = call.trim().toUpperCase();
    if (c.length < MIN_CHAR_CALLSIGN || favCallsigns.includes(c)) return;
    saveFavCallsigns([...favCallsigns, c].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
  }

  const removeFavCallsign = (call:string) => {
    saveFavCallsigns(favCallsigns.filter(c => c !== call));
  }

  // pick a favourite for the To Callsign field
  const selectFavCallsign = (call:string) => {
    toCallsign_.current = call;
    lastDMcallsign.current = call;
    if (callsignInputRef.current) {
      callsignInputRef.current.value = call;
    }
    setIsOpenFavModal(false);
  }

  // handle dm to callsign input
  const handleInput = (ev:Event) =>{

    let inp = '';
    const target = ev.target as HTMLIonInputElement;
    if (target) inp = target.value!.toString();

    console.log("Input: " + inp);
    toCallsign_.current = inp;
    updateMsgBytesRef.current();
  }


  // check if timestamps of two text messages have midnight in between to show date
  const checkMidnight = (msg:MsgType) => {

    const day_msg = new Date(msg.timestamp);
    const day_last = new Date(lastMsgTime.current);

    if(day_msg.getDate() !== day_last.getDate()){
      lastMsgTime.current = msg.timestamp;
      return true;
    } else {
      return false;
    }
  }


  // return the date panel
  const getLocalDate = (msg:MsgType) : string => {
    const localDateString:string = new Date(msg.timestamp).toLocaleDateString();
    return localDateString;
  }



  // node firmware is older than RECOMMENDED_FW_VERSION (set by the connect page once the node config is loaded)
  const updtFW = UpdateFW.useState(s => s.updatefw);

  useEffect(() => {
    if (updtFW) {
      setAlHeader("Firmware update recommended");
      setAlMsg(`This node runs firmware ${nodeInfo_s.FWVER}. Please update it to ${RECOMMENDED_FW_VERSION} or newer. With older firmware some functions may not work as expected.`);
      setShAlertCard(true);

      UpdateFW.update(s => {
        s.updatefw = false;
      });
    }
  }, [updtFW]);


  const handleSegmentChange = async (val: string, isGrp: boolean) => {
    console.log("Chat Filter Change to: " + val);

    setActiveChatFilter(val);

    // snapshot the pre-reset unseen count first so the "New Messages" divider can be positioned once this channel's messages are loaded
    const unseenCountSnapshot = ChatUnseenStore.getRawState().unseenCounts[val] ?? 0;
    setDividerTimestamp(null);

    await DatabaseService.setChatFilters(val);

    const freshMsgs = MsgStore.getRawState().msgArr;
    if (unseenCountSnapshot > 0 && unseenCountSnapshot < freshMsgs.length) {
      setDividerTimestamp(freshMsgs[freshMsgs.length - unseenCountSnapshot].timestamp);
    }

    if (val === "ALL") {
      setShCallsign(false);
      setSendDMGrpFlag(false);
    }

    if (val === "DM") {
      toCallsign_.current = lastDMcallsign.current;
      setShCallsign(true);
    } else {
      setShCallsign(false);
    }

    if (isGrp) {
      setSendDMGrpFlag(true);
      toCallsign_.current = val;
    } else {
      setSendDMGrpFlag(false);
    }

    // clear unseen flag + counter for this filter now that we're viewing it
    ChatUnseenStore.update(s => { s.unseenFlags = { ...s.unseenFlags, [val]: false }; s.unseenCounts = { ...s.unseenCounts, [val]: 0 }; });

    // delay until chat DOM is rendered, then restore the saved scroll position or jump to bottom
    setTimeout(() => restoreScrollPosition(val), 100);
  }

  // restore a channel's saved scroll position, or scroll to bottom if it has none yet
  const restoreScrollPosition = async (channel: string) => {
    if (!contentRef.current) return;
    const saved = scrollPositions.current[channel];
    // if the channel was previously at the bottom, always jump to the (possibly new) bottom
    // instead of restoring the old scrollTop, since messages may have arrived while away
    if (saved !== undefined && !atBottomPositions.current[channel]) {
      const el = await contentRef.current.getScrollElement();
      el.scrollTop = saved;
      const atBottom = el.scrollHeight - saved - el.clientHeight < 60;
      isAtBottomRef.current = atBottom;
      setShowScrollDownBtn(!atBottom);
      if (atBottom) {
        ChatUnseenStore.update(s => { s.unseenFlags = { ...s.unseenFlags, [channel]: false }; s.unseenCounts = { ...s.unseenCounts, [channel]: 0 }; });
      }
    } else {
      await scrollToBottom();
    }
  }

  const goBackToList = () => {
    // scroll position of the outgoing channel is already tracked continuously by handleScroll
    setActiveChatFilter(null);
    setShCallsign(false);
    setSendDMGrpFlag(false);
    setDividerTimestamp(null);
  }

  // Chat tab shown (derived from the route, Ionic view events do not fire in this tab setup)
  const location = useLocation();
  const chatTabActive = location.pathname.replace(/\/+$/, "") === "/chat";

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

  const toggleAudio = (channel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const current = audioFlags[channel] !== false; // missing key = enabled by default
    const next = !current;
    ChatSettingsStore.update(s => { s.audioFlags = { ...s.audioFlags, [channel]: next }; });
    DatabaseService.setChatAudio(channel, next);
  }
  


  // ack state to show per message (own DMs turn "unconfirmed" after the timeout without ACK)
  const ackStates = msgArr_s.map(m => displayAckState(m, config_s.callSign, ackNow));

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          {activeChatFilter !== null && (
            <IonButtons slot="start">
              <IonButton onClick={goBackToList}>
                <IonIcon icon={arrowBack} slot="icon-only" />
              </IonButton>
            </IonButtons>
          )}
          <IonTitle>
            {activeChatFilter === null ? "Chat" : getChannelLabel(activeChatFilter)}
          </IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding" ref={contentRef} scrollEvents={true} onIonScroll={handleScroll}>

        <AlertCard
          isOpen={shAlertCard}
          header={alHeader}
          message={alMsg}
          onDismiss={() => setShAlertCard(false)}
        />        

        <IonAlert
          isOpen={shConfirmBlockAlert}
          header={`Block Callsign ${blockCandidateCall}`}
          message={confirmBlockScope === "GLOBAL" ? "Block this callsign in all chats?" : `Block this callsign in ${getChannelLabel(confirmBlockScope)} only?`}
          buttons={[
            {
              text: 'No',
              role: 'cancel',
              handler: () => setShConfirmBlockAlert(false),
            },
            {
              text: 'Yes',
              handler: () => applyBlockCallsign(),
            },
          ]}
        />

        <IonActionSheet
          isOpen={isOpenAS}
          buttons={[
            {
              text: 'Copy Text',
              data: {
                action: 'copy',
              },
            },
            ...(msgArr_s.some(m => m.msgNr === msgNrAS && m.fromCall === nodeInfo_s.CALL) ? [{
              text: 'Resend Message',
              data: {
                action: 'resend',
              },
            }] : []),
            ...(activeChatFilter !== "DM" ? [{
              text: 'Direct Message',
              data: {
                action: 'sendDM',
              },
            }] : []),
            {
              text: 'Reply To',
              data: {
                action: 'replyTo',
              },
            },
            {
              text: 'Filter Text',
              data: {
                action: 'filterText',
              },
            },
            ...(activeChatFilter === "DM" && msgArr_s.some(m => m.msgNr === msgNrAS && !favCallsigns.includes(m.fromCall === config_s.callSign ? m.toCall : m.fromCall)) ? [{
              text: 'Add Favourite',
              data: {
                action: 'addFavourite',
              },
            }] : []),
            ...(msgArr_s.some(m => m.msgNr === msgNrAS && m.fromCall !== config_s.callSign) ? [{
              text: 'Block Callsign',
              data: {
                action: 'blockCallsign',
              },
            }] : []),
            {
              text: 'Cancel',
              role: 'cancel',
              data: {
                action: 'cancel',
              },
            },
          ]}
          onDidDismiss={({ detail }) => handleActionSheet(detail)}
        ></IonActionSheet>

        <IonActionSheet
          isOpen={isOpenBlockScopeAS}
          header={`Block ${blockCandidateCall}`}
          buttons={[
            {
              text: 'Globally',
              data: { scope: 'GLOBAL' },
            },
            {
              text: 'This Chat Only',
              data: { scope: activeChatFilter },
            },
            {
              text: 'Cancel',
              role: 'cancel',
              data: { scope: 'cancel' },
            },
          ]}
          onDidDismiss={({ detail }) => handleBlockScopeSheet(detail)}
        ></IonActionSheet>


        {activeChatFilter === null ? (
          <IonList>
            <IonItem className="chat-list-item" button onClick={() => handleSegmentChange("ALL", false)}>
              {unseenFlags["ALL"] && <IonIcon icon={mail} color="success" slot="start" />}
              <IonLabel><h3>To All Channel</h3>{renderChatPreview("ALL")}</IonLabel>
              <IonButton slot="end" fill="clear" onClick={e => openFilterModal("ALL", e)}>
                <IonIcon icon={funnel} color={hasActiveFilter("ALL") ? "warning" : "medium"} />
              </IonButton>
              <IonButton slot="end" fill="clear" onClick={e => toggleAudio("ALL", e)}>
                <IonIcon icon={audioFlags["ALL"] !== false ? volumeHigh : volumeMute} color={audioFlags["ALL"] !== false ? "primary" : "medium"} />
              </IonButton>
              {(unseenCounts["ALL"] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts["ALL"]}</IonNote>}
            </IonItem>
            <IonItem className="chat-list-item" button onClick={() => handleSegmentChange("DM", false)}>
              {unseenFlags["DM"] && <IonIcon icon={mail} color="success" slot="start" />}
              <IonLabel><h3>Direct Messages</h3>{renderChatPreview("DM")}</IonLabel>
              <IonButton slot="end" fill="clear" onClick={e => openFilterModal("DM", e)}>
                <IonIcon icon={funnel} color={hasActiveFilter("DM") ? "warning" : "medium"} />
              </IonButton>
              <IonButton slot="end" fill="clear" onClick={e => toggleAudio("DM", e)}>
                <IonIcon icon={audioFlags["DM"] !== false ? volumeHigh : volumeMute} color={audioFlags["DM"] !== false ? "primary" : "medium"} />
              </IonButton>
              {(unseenCounts["DM"] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts["DM"]}</IonNote>}
            </IonItem>
            {nodeInfo_s.GCB0 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB0.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB0.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB0}</h3>{renderChatPreview(nodeInfo_s.GCB0.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB0.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB0.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB0.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB0.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB0.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB0.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB0.toString()]}</IonNote>}
              </IonItem>
            )}
            {nodeInfo_s.GCB1 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB1.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB1.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB1}</h3>{renderChatPreview(nodeInfo_s.GCB1.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB1.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB1.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB1.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB1.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB1.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB1.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB1.toString()]}</IonNote>}
              </IonItem>
            )}
            {nodeInfo_s.GCB2 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB2.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB2.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB2}</h3>{renderChatPreview(nodeInfo_s.GCB2.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB2.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB2.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB2.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB2.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB2.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB2.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB2.toString()]}</IonNote>}
              </IonItem>
            )}
            {nodeInfo_s.GCB3 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB3.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB3.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB3}</h3>{renderChatPreview(nodeInfo_s.GCB3.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB3.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB3.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB3.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB3.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB3.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB3.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB3.toString()]}</IonNote>}
              </IonItem>
            )}
            {nodeInfo_s.GCB4 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB4.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB4.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB4}</h3>{renderChatPreview(nodeInfo_s.GCB4.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB4.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB4.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB4.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB4.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB4.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB4.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB4.toString()]}</IonNote>}
              </IonItem>
            )}
            {nodeInfo_s.GCB5 !== 0 && (
              <IonItem className="chat-list-item" button onClick={() => handleSegmentChange(nodeInfo_s.GCB5.toString(), true)}>
                {unseenFlags[nodeInfo_s.GCB5.toString()] && <IonIcon icon={mail} color="success" slot="start" />}
                <IonLabel><h3>Group {nodeInfo_s.GCB5}</h3>{renderChatPreview(nodeInfo_s.GCB5.toString())}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => openFilterModal(nodeInfo_s.GCB5.toString(), e)}>
                  <IonIcon icon={funnel} color={hasActiveFilter(nodeInfo_s.GCB5.toString()) ? "warning" : "medium"} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={e => toggleAudio(nodeInfo_s.GCB5.toString(), e)}>
                  <IonIcon icon={audioFlags[nodeInfo_s.GCB5.toString()] !== false ? volumeHigh : volumeMute} color={audioFlags[nodeInfo_s.GCB5.toString()] !== false ? "primary" : "medium"} />
                </IonButton>
                {(unseenCounts[nodeInfo_s.GCB5.toString()] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[nodeInfo_s.GCB5.toString()]}</IonNote>}
              </IonItem>
            )}
          </IonList>
        ) : (
          <>
            <div id="spacer-top"></div>
            <div id="msg-box" >

              {msgArr_s.map((msg, i) => (
                <>
                  {checkMidnight(msg) &&
                    <div className="date-panel">
                      <IonText className="msg-time">{getLocalDate(msg)}</IonText>
                    </div>}

                  {dividerTimestamp !== null && msg.timestamp === dividerTimestamp &&
                    <div className="new-msg-divider">
                      <span>New Messages</span>
                    </div>}

                  {msg.msgNr !== 0 ? <>

                    <div key={i} onTouchStart={handleButtonPress} onTouchEnd={() => handleButtonRelease(msg.msgNr)} className={msgType(msg)}>

                      <div className="ion-text-start msg-meta-line">
                        <IonText className="msg-time">{msg.msgTime}</IonText>
                        {msg.via.length > 1 ? <>
                          <IonText className="msg-via"> · via {msg.via}</IonText>
                        </> : <></>}
                      </div>

                      <div className="ion-text-start">
                        {msg.isDM ? <>
                          {msg.fromCall === config_s.callSign ? <>
                            {(activeChatFilter === "ALL" || activeChatFilter === "DM") && (
                              <div className="ion-text-start">
                                <IonText className="msg-sender">To: {msg.toCall}</IonText>
                              </div>
                            )}
                          </>:<>
                          <IonText className="msg-sender" >{msg.fromCall}: </IonText>
                          </>}
                        </> : <>
                        <IonText className="msg-sender" >{msg.fromCall}: </IonText>
                        </>}

                      </div>

                      <div id="spacer-txtbox"></div>

                      <div className="msg_text">
                        
                        <MsgTxtLink msgTxt={msg.msgTXT} />
                        
                      </div>
                      <div className='chkIcon'>

                        {msg.fromCall === config_s.callSign ? <>
                          {msg.ackCall && (ackStates[i] === 'heard' || ackStates[i] === 'acked') ? <>
                            <IonText className="msg-ack-call">{msg.ackCall}</IonText>
                          </> : <></>}
                          {ackStates[i] === 'sent' ? <>
                            <IonIcon icon={checkmark} className="ack-icon" size='small' slot='end' title="sent" />
                          </> : <></>}
                          {ackStates[i] === 'heard' ? <>
                            <IonIcon icon={cloudOutline} className="ack-icon" size='small' slot='end' title={msg.ackCall ? `heard by ${msg.ackCall}` : 'heard'} />
                          </> : <></>}
                          {ackStates[i] === 'acked' ? <>
                            <IonIcon icon={cloudDoneOutline} className="ack-icon" size='small' slot='end' title={msg.ackCall ? `acked by ${msg.ackCall}` : 'acked'} />
                          </> : <></>}
                          {ackStates[i] === 'unconfirmed' ? <>
                            <IonIcon icon={cloudOfflineOutline} className="ack-icon ack-icon-unconfirmed" size='small' slot='end' title="not confirmed" />
                          </> : <></>}
                        </> : <></>}
                      </div>
                    </div>

                  </> : <></>}

                </>
              ))}

            </div>
            <div id="bottom" style={{ height: "3px" }}/>
            <div ref={bottomRef} id="bottomRefID"/>
          </>
        )}

        {activeChatFilter !== null && (
          <IonFab vertical="bottom" horizontal="end" slot="fixed" className={showScrollDownBtn ? "scroll-down-fab visible" : "scroll-down-fab"}>
            <IonFabButton size="small" onClick={() => scrollToBottom()}>
              <IonIcon icon={chevronDownCircle} />
            </IonFabButton>
          </IonFab>
        )}
      </IonContent>

      <IonModal isOpen={showFilterModal} onDidDismiss={() => { setShowFilterModal(false); setAddBlockOpenFor(null); }}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Filters</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setShowFilterModal(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonText color="primary"><h2>Filter Global</h2></IonText>

          <div className="filter-subgroup-header">
            <IonText><h3>Blocked Callsigns</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => { setAddBlockOpenFor(addBlockOpenFor === "GLOBAL" ? null : "GLOBAL"); setAddBlockText(""); }}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          {addBlockOpenFor === "GLOBAL" && (
            <IonItem>
              <IonInput placeholder="Callsign" value={addBlockText} onIonInput={e => setAddBlockText((e.detail.value ?? "").toString())}></IonInput>
              <IonButton slot="end" onClick={() => handleAddBlockedCallsign("GLOBAL")}>Apply</IonButton>
              <IonButton slot="end" fill="clear" onClick={() => { setAddBlockOpenFor(null); setAddBlockText(""); }}>
                <IonIcon icon={closeIcon} />
              </IonButton>
            </IonItem>
          )}
          <IonList>
            {(blockedCallsigns["GLOBAL"] || []).map(call => (
              <IonItem key={"global-block-" + call}>
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => handleUnblockCallsign("GLOBAL", call)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllBlocks("GLOBAL")}>Delete All Callsign Blocks</IonButton>

          <div id="spacer_modal"></div>

          <div className="filter-subgroup-header">
            <IonText><h3>Text Filters</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => openManualTextFilter("GLOBAL")}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          <IonList>
            {(textFilters["GLOBAL"] || []).map(filter => (
              <IonItem key={"global-text-" + filter.id}>
                <IonLabel>{filter.text} ({filter.matchType === "exact" ? "Exact" : "Consists Of"})</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => openEditTextFilter("GLOBAL", filter)}>
                  <IonIcon icon={createOutline} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={() => handleRemoveTextFilter("GLOBAL", filter.id)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllTextFilters("GLOBAL")}>Delete All Textfilters</IonButton>

          <div id="spacer_modal"></div>

          <IonText color="primary"><h2>Filter {getChannelLabel(filterModalChannel)}</h2></IonText>

          <div className="filter-subgroup-header">
            <IonText><h3>Blocked Callsigns</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => { setAddBlockOpenFor(addBlockOpenFor === filterModalChannel ? null : filterModalChannel); setAddBlockText(""); }}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          {addBlockOpenFor === filterModalChannel && (
            <IonItem>
              <IonInput placeholder="Callsign" value={addBlockText} onIonInput={e => setAddBlockText((e.detail.value ?? "").toString())}></IonInput>
              <IonButton slot="end" onClick={() => handleAddBlockedCallsign(filterModalChannel)}>Apply</IonButton>
              <IonButton slot="end" fill="clear" onClick={() => { setAddBlockOpenFor(null); setAddBlockText(""); }}>
                <IonIcon icon={closeIcon} />
              </IonButton>
            </IonItem>
          )}
          <IonList>
            {(blockedCallsigns[filterModalChannel] || []).map(call => (
              <IonItem key={"channel-block-" + call}>
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => handleUnblockCallsign(filterModalChannel, call)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllBlocks(filterModalChannel)}>Delete All Callsign Blocks</IonButton>

          <div id="spacer_modal"></div>

          <div className="filter-subgroup-header">
            <IonText><h3>Text Filters</h3></IonText>
            <IonButton size="small" fill="clear" onClick={() => openManualTextFilter(filterModalChannel)}>
              <IonIcon icon={addIcon} />
            </IonButton>
          </div>
          <IonList>
            {(textFilters[filterModalChannel] || []).map(filter => (
              <IonItem key={"channel-text-" + filter.id}>
                <IonLabel>{filter.text} ({filter.matchType === "exact" ? "Exact" : "Consists Of"})</IonLabel>
                <IonButton slot="end" fill="clear" onClick={() => openEditTextFilter(filterModalChannel, filter)}>
                  <IonIcon icon={createOutline} />
                </IonButton>
                <IonButton slot="end" fill="clear" onClick={() => handleRemoveTextFilter(filterModalChannel, filter.id)}>
                  <IonIcon icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
          </IonList>
          <IonButton expand="block" fill="outline" color="danger" onClick={() => handleClearAllTextFilters(filterModalChannel)}>Delete All Textfilters</IonButton>
        </IonContent>
      </IonModal>

      <IonModal isOpen={isOpenTextFilterModal} onDidDismiss={() => setIsOpenTextFilterModal(false)}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Filter Text</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setIsOpenTextFilterModal(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonText><h3>Apply To</h3></IonText>
          <IonRadioGroup value={tfScope} onIonChange={e => setTfScope(e.detail.value)}>
            <IonItem>
              <IonLabel>Globally</IonLabel>
              <IonRadio slot="end" value="GLOBAL" />
            </IonItem>
            <IonItem>
              <IonLabel>{getChannelLabel(tfChannelContext)}</IonLabel>
              <IonRadio slot="end" value={tfChannelContext} />
            </IonItem>
          </IonRadioGroup>

          <div id="spacer_modal"></div>

          <IonText><h3>Match Type</h3></IonText>
          <IonRadioGroup value={tfMatchType} onIonChange={e => setTfMatchType(e.detail.value)}>
            <IonItem>
              <IonLabel>Exact Match</IonLabel>
              <IonRadio slot="end" value="exact" />
            </IonItem>
            <IonItem>
              <IonLabel>Consists Of</IonLabel>
              <IonRadio slot="end" value="contains" />
            </IonItem>
          </IonRadioGroup>

          <div id="spacer_modal"></div>

          <IonItem>
            <IonTextarea
              value={tfText}
              onIonInput={e => setTfText(e.detail.value ?? "")}
              autoGrow={true}
              rows={3}
              placeholder="Text to filter">
            </IonTextarea>
          </IonItem>

          <div id="spacer_modal"></div>

          <IonButton expand="block" onClick={() => applyTextFilter()}>Apply</IonButton>
        </IonContent>
      </IonModal>

      <IonModal isOpen={isOpenFavModal} onDidDismiss={() => { setIsOpenFavModal(false); setAddFavText(""); }}>
        <IonHeader>
          <IonToolbar>
            <IonTitle>Favourites</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setIsOpenFavModal(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonItem className="fav-add">
            <IonInput placeholder="Add Callsign" maxlength={MAX_CHAR_CALLSIGN} value={addFavText} onIonInput={e => setAddFavText((e.detail.value ?? "").toString())}></IonInput>
            <IonButton slot="end" onClick={() => { addFavCallsign(addFavText); setAddFavText(""); }}>Add</IonButton>
          </IonItem>
          <IonList>
            {favCallsigns.map(call => (
              <IonItem className="fav-item" key={"fav-" + call} button onClick={() => selectFavCallsign(call)}>
                <IonIcon className="fav-item-star" icon={starOutline} slot="start" color="warning" />
                <IonLabel>{call}</IonLabel>
                <IonButton slot="end" fill="clear" onClick={e => { e.stopPropagation(); removeFavCallsign(call); }}>
                  <IonIcon className="fav-item-del" icon={closeIcon} color="danger" />
                </IonButton>
              </IonItem>
            ))}
            {favCallsigns.length === 0 && <IonItem><IonLabel color="medium">No favourites yet</IonLabel></IonItem>}
          </IonList>
        </IonContent>
      </IonModal>

      {activeChatFilter !== null && (
      <IonFooter>
        <div className="send-text">

          <div className='input_bar'>
            {shCallsign &&
              <div className="textarea_field">
                <IonItem>
                  <IonInput
                    className='custominput'
                    ref={callsignInputRef}
                    placeholder='To Callsign'
                    type='text'
                    maxlength={MAX_CHAR_CALLSIGN}
                    onIonInput={(ev) => handleInput(ev)}
                    disabled={!ble_connected}
                    value={toCallsign_.current}>
                  </IonInput>
                  <IonButton slot="end" fill="clear" disabled={!ble_connected} onClick={() => setIsOpenFavModal(true)}>
                    <IonIcon className="fav-star" icon={star} color="warning" />
                  </IonButton>
                </IonItem>
              </div>}

            <div className="textarea_field">
              <IonItem>
                <IonTextarea 
                  className='customTextAreaInput'
                  ref={textAreaInputRef}
                  autoCorrect='on' 
                  spellcheck={true} 
                  autoGrow={false} 
                  maxlength={MAX_CHAR_TEXTINPUT} 
                  rows={1}
                  placeholder='Type Message'
                  onIonInput={() => updateMsgBytesRef.current()}
                  disabled={!ble_connected}>
                </IonTextarea>
              </IonItem>
              {/* always rendered, so the footer does not change its height while typing */}
              <div className={msgBytes > msgMaxBytes ? "byte-counter byte-counter-over" : "byte-counter"}>
                {msgBytes > 0 ? `${msgBytes} / ${msgMaxBytes} bytes` : ""}
              </div>
            </div>
          </div>

          <div className='send_btn'>
            <IonIcon slot='end' icon={caretForwardCircle} onClick={() => sendMsg()} {...{ color: ble_connected ? "primary" : "danger" }} size='large'></IonIcon>
          </div>
        </div>
      </IonFooter>
      )}
      
    </IonPage>
  );
};

export default Tab3;
