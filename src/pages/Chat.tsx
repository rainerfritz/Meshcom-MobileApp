import { IonButton, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonPage, IonTitle, IonToolbar, useIonViewDidEnter, useIonViewWillEnter, IonButtons } from '@ionic/react';
import React,{ useCallback, useEffect, useRef, useState } from 'react';
import {ConfType, MsgType, InfoData} from '../utils/AppInterfaces';
import {useBLE} from '../hooks/BleHandler';
import './Chat.css';
import { useStoreState } from 'pullstate';
import { DevIDStore } from '../store';
import { getConfigStore, getDevID, getMsgStore, getPlatformStore } from '../store/Selectors';
import MsgStore from '../store/MsgStore';
import ConfigStore from '../store/ConfStore';
import { arrowBack, chevronDownCircle } from 'ionicons/icons';
import PlatformStore from '../store/PlatformStore';
import ChatList from '../components/chat/ChatList';
import MessageList from '../components/chat/MessageList';
import Composer from '../components/chat/Composer';
import FilterModals from '../components/chat/FilterModals';
import FavouritesModal from '../components/chat/FavouritesModal';
import MessageActionSheet from '../components/chat/MessageActionSheet';
import { BlockConfirmAlert, BlockScopeSheet } from '../components/chat/BlockDialogs';
import { useLongPress } from '../components/chat/useLongPress';
import { useChatScroll } from '../components/chat/useChatScroll';
import { markObjectsSeen, useMc5Chat } from '../components/chat/useMc5Chat';
import { EmcomBanner, EmcomButton } from '../components/mc5/EmcomPicker';
import { Mc5Attach } from '../components/mc5/Mc5Attach';
import { ObjectBubble } from '../components/mc5/ObjectBubble';
import { TextStateRow } from '../components/mc5/TextStateRow';
import { IncomingRow } from '../components/mc5/TransferRow';
import { mc5App } from '../mc5/app';
import { errorText } from '../mc5/errorText';
import { stripEmcom } from '../mc5/rawText';
import type { Priority, TextEntry } from '../mc5/types';
import { textDest } from '../mc5/uiRules';
import { emcomAvailable } from '../store/Mc5Store';
import { useMsgInputResize } from '../components/chat/useMsgInputResize';
import { useChatBackNavigation } from '../components/chat/useChatBackNavigation';
import { useLocalNotify } from '../components/chat/useLocalNotify';
import { useFavCallsigns } from '../components/chat/useFavCallsigns';
import { useChatFilters } from '../components/chat/useChatFilters';
import { getChannelLabel, notifyChannel, sendProblem } from '../components/chat/chatUtils';
import { Keyboard } from '@capacitor/keyboard';
import { Clipboard } from '@capacitor/clipboard';
import type { OverlayEventDetail } from '@ionic/core';
import AppActiveState  from '../store/AppActive';
import ConfigObject from '../utils/ConfigObject';
import BLEconnStore from '../store/BLEconnected';
import {getBLEconnStore} from '../store/Selectors';
import DMfrmMapStore from '../store/DMfrmMap';
import NotifyMsgState from '../store/NotifyMsg';
import LogS from '../utils/LogService';
import DatabaseService from '../DBservices/DataBaseService';
import AlertCard from '../components/AlertCard';
import NodeInfoStore from '../store/NodeInfoStore';
import ChatSettingsStore from '../store/ChatSettingsStore';
import { useLocation, useNavigate } from 'react-router-dom';
import { APP_SETTING_CHAT_FAV_CALLS } from '../utils/AppSettingKeys';
import ChatUnseenStore from '../store/ChatUnseenStore';
import ChatPreviewStore from '../store/ChatPreviewStore';
import { buildTestMsgs } from '../utils/TestMsgsPosis';
import { buildChatText, buildTxtFrame, chatDestination, chatTextLength, checkChatText } from '../utils/BleTextFrame';
import UpdateFW from '../store/UpdtFW';
import { RECOMMENDED_FW_VERSION } from '../utils/FwVersion';
import { displayAckState } from '../utils/PnRetry';
import { SignButton } from '../components/mc5/SignButton';
import { setSignSwitch } from '../mc5/signSwitch';
import { useAckNow } from '../components/chat/useAckNow';

// dev only: inject demo bubbles into the chat to check the bubble design without a connected
// node. They live in the Pullstate store only, are never written to the database and vanish on
// the next real store rebuild. Keep this false for normal operation and for commits.
const INJECT_TEST_MSGS = false;

const Tab3: React.FC = () => {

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

  // notifications for new messages
  const { hasNotifyPermission, notifyMsgUser } = useLocalNotify(thisPlatform);

  // flag we got a new message to fire notification - has full new message object
  const notifyMsg_s = useStoreState(NotifyMsgState, s => s.notifyMsg);

  // state to show callsign on DMs at Textinput
  const [shCallsign, setShCallsign] = useState<boolean>(false);
  // inputref for to callsign
  const callsignInputRef = useRef<HTMLIonInputElement>(null);
  // remember last dm to callsign
  const toCallsign_ = useRef<string>("");
  const [, setTypedCall] = useState<string>(""); // typing renders: the EMCOM banner names the station
  // last callsign when DM segment was active
  const lastDMcallsign = useRef<string>("");

  // longpress event
  //actionsheet
  const [isOpenAS, setIsOpenAS] = useState(false);
  // message number from long press event
  const [msgNrAS, setMsgNrAS] = useState<number>();

  // reference to bottom of chat
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // DM callsign trigger from Map
  const dmFrmMap_ = DMfrmMapStore.useState(s => s.dmfDMfrmMap);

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

  // block callsign flow, filter management modal and text filter modal
  const filters = useChatFilters();
  const { setBlockCandidateCall, setIsOpenBlockScopeAS, openTextFilterForMessage, openFilterModal } = filters;

  // Chat tab shown (derived from the route, Ionic view events do not fire in this tab setup)
  const location = useLocation();
  const chatTabActive = location.pathname.replace(/\/+$/, "") === "/chat";
  const isVisible = () => chatTabActive && isAppActive;

  // scrolling of the message list
  const { contentRef, listRef, isAtBottomRef, showScrollDownBtn, scrollToBottom, keepAtBottom, clearUnseen, handleScroll, restoreScrollPosition } = useChatScroll(activeChatFilter, markObjectsSeen, isVisible);

  const showAlert = (header: string, text: string) => { setAlHeader(header); setAlMsg(text); setShAlertCard(true); };

  // the end of this channel is on the screen right now
  const isSeenNow = (channel: string) => isVisible() && channel === activeChatFilter && isAtBottomRef.current;

  // MeshCom 5: objects between the direct messages, texts that are not sent yet, attach and priority
  const mc5 = useMc5Chat({
    msgArr: msgArr_s,
    activeChatFilter,
    groups: [nodeInfo_s.GCB0, nodeInfo_s.GCB1, nodeInfo_s.GCB2, nodeInfo_s.GCB3, nodeInfo_s.GCB4, nodeInfo_s.GCB5].map(String),
    isSeen: isSeenNow,
    notify: notifyMsgUser,
    onUnseenObject: at => { if (activeChatFilter === "DM" && dividerTimestampRef.current === null) setDividerTimestamp(at); },
    onError: showAlert
  });
  // priority of the text in the input, back to normal after sending and in another chat
  const [priority, setPriority] = useState<Priority>(0);

  const [ackNow, updateAckNow] = useAckNow(msgArr_s, config_s.callSign);

  // Tasks we do when we entered the screen.
  useIonViewDidEnter (()=>{
    LogS.log(0,"Chat window did enter");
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
    updateAckNow();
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

  // actions when app goes or comes from background
  useEffect(() => {
    LogS.log(0,"Chat - App active: " + isAppActive);
    // update BLE Hook
    LogS.log(0,"Chat - BLE Connected: " + ble_connected);
    console.log("Chat - BLE DevID: " + devID_s);
    // scroll down if Chat screen gets active again
    if (isAppActive) {
      updateAckNow();

      if (activeChatFilter !== null) scrollToBottom();
    } 
  }, [isAppActive]);

  // back on this tab: what came in meanwhile is below the end that was in view
  useEffect(() => { if (chatTabActive && activeChatFilter !== null) keepAtBottom(); }, [chatTabActive]);

  // destination the message in the input would be sent to, "" for all
  const currentGroup = activeChatFilter !== null && activeChatFilter !== "ALL" && activeChatFilter !== "DM" ? activeChatFilter : null;
  const currentDestination = () => chatDestination(shCallsign ? callsignInputRef.current?.value : null, currentGroup);
  // commands for the node always go as before, everything else over the MeshCom 5 functions while the node has them
  const goesOverMc5 = (txt: string) => mc5.status.available && !txt.startsWith("--");

  // byte counter below the message input, 0 = nothing typed
  const [msgBytes, setMsgBytes] = useState<number>(0);
  const [msgMaxBytes, setMsgMaxBytes] = useState<number>(0);
  const updateMsgBytesRef = useRef<() => void>(() => {});
  updateMsgBytesRef.current = () => {
    const txt = (textAreaInputRef.current?.value ?? "").toString();
    const { len, max } = goesOverMc5(txt) ? { len: new TextEncoder().encode(txt).length, max: mc5.status.textMax }
      : chatTextLength(buildChatText(txt, currentDestination()));
    setMsgBytes(txt ? len : 0);
    setMsgMaxBytes(max);
  };
  // after every render: destination and text are also set by code (reply, resend, channel change)
  useEffect(() => updateMsgBytesRef.current());

  // sending a textmessage, one at a time: a second tap while the first one is on its way does nothing
  const sending = useRef<boolean>(false);
  const onSend = async () => {
    if (sending.current) return;
    sending.current = true;
    try { await sendMsg(); } finally { sending.current = false; }
  }
  const sendMsg = async () => {

    if(!ble_connected){
      console.log("BLE not connected");
      // ask the app-wide BleDiscoAlert (App.tsx) to (re-)show itself
      BLEconnStore.update(s => { s.discoAlertRequestCount++; });
      return;
    }
    const text = (textAreaInputRef.current?.value ?? "").toString();
    if (!text) return;
    const dest = currentDestination();

    const problem = sendProblem({ text, dest, toField: shCallsign || activeChatFilter === "DM", priority, emcomAvailable: emcomAvailable(mc5.status) });
    if (problem) {
      showAlert(...problem);
      return; // the text stays in the input
    }

    // remember the callsign of a DM
    if (dest && currentGroup === null) {
      toCallsign_.current = dest;
      lastDMcallsign.current = dest;
    }

    if (goesOverMc5(text)) {
      try {
        // from here on the text stands below the messages until the node has confirmed it
        await mc5App().session.sendText({ text, dst: textDest(dest), priority, sign: mc5.sign });
      } catch (error) {
        showAlert("Not sent", errorText(error));
        return; // the text stays in the input
      }
    } else if (!await sendOverOldPath(buildChatText(text, dest))) return;

    if ((textAreaInputRef.current?.value ?? "").toString() === text) { // not what was typed meanwhile
      fillInput("");
      setPriority(0);
    }
    Keyboard.hide().catch(() => undefined); // there is no keyboard plugin in the browser
    // always jump to the bottom to show the message just sent
    scrollToBottom();
  }

  // text frame 0xA0, the only way in MeshCom 4 and for commands. false: not sent, the user was told
  const sendOverOldPath = async (final_msg_str: string): Promise<boolean> => {
    LogS.log(0,"CHAT SendMsg: " + final_msg_str);

    // limits count UTF-8 bytes, the input field only counts characters
    const lengthError = checkChatText(final_msg_str);
    const frame = lengthError ? null : buildTxtFrame(final_msg_str);
    if (frame === null) {
      LogS.log(1,"CHAT - Message too long, not sent");
      showAlert("Message too long", lengthError);
      return false; // the text stays in the input to be shortened
    }

    try {
      await sendDV(frame, ConfigObject.getBleDevId());
    } catch (error) {
      LogS.log(1,"CHAT - Error sending message to node: " + error);
      showAlert("Error sending message", "Error sending message to node: " + error);
      return false;
    }
    return true;
  }

  // put a text (back) into the input
  const fillInput = (text: string) => {
    if (!textAreaInputRef.current) return;
    textAreaInputRef.current.value = text;
    scheduleMsgInputResize();
  }
  const fillCallsign = (call: string) => {
    toCallsign_.current = call;
    lastDMcallsign.current = call;
    setShCallsign(true);
    if (callsignInputRef.current) callsignInputRef.current.value = call;
  }
  const editText = (t: TextEntry) => {
    if ((textAreaInputRef.current?.value ?? "").trim() !== "") {
      showAlert("Text in the input", "Send or delete the text in the input first, then edit this one.");
      return;
    }
    fillInput(t.text);
    setPriority(t.priority); // also while the node cannot send it: sendProblem() asks, it never becomes a normal one silently
    if (activeChatFilter === "DM") fillCallsign(t.dst);
    mc5.removeText(t.id);
  }

  // run once at mount - the webview is resized natively for the keyboard,
  // we only have to keep the newest message in view when it opens or closes
  const keepAtBottomRef = useRef(keepAtBottom);
  keepAtBottomRef.current = keepAtBottom;
  useEffect(() => {
    const listeners = [
      Keyboard.addListener('keyboardDidShow', () => keepAtBottomRef.current()),
      Keyboard.addListener('keyboardDidHide', () => keepAtBottomRef.current())
    ];

    LogS.log(0,"Chat - Mounted Page");

    return () => {
      listeners.forEach(l => l.then(handle => handle.remove()));
    };
  }, []);

  // height of the message input, see useMsgInputResize
  const scheduleMsgInputResize = useMsgInputResize(textAreaInputRef, activeChatFilter, updateMsgBytesRef);

  // scroll to bottom if new message arrives, but only if the user hasn't scrolled up
  useEffect(() => {

    if (msgArr_s.length + mc5.rows.length + mc5.incoming.length + mc5.openTexts.length > 0) keepAtBottom();

  }, [msgArr_s, mc5.rows.length, mc5.incoming.length, mc5.openTexts.length]);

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

      const msgType = notifyChannel(notifyMsg_s.isDM, notifyMsg_s.isGrpMsg, notifyMsg_s.grpNum);

      console.log("Message Type: " + msgType);

      // a blocked callsign or matching text filter (global or channel-specific) means this message is hidden from chat, so it must not alert or flag as unseen either
      const isFiltered = DatabaseService.isBlocked(notifyMsg_s.fromCall, msgType) || DatabaseService.isTextFiltered(notifyMsg_s.msgTXT, msgType);

      if (!isFiltered) {
        const audioOn = ChatSettingsStore.getRawState().audioFlags[msgType] !== false;
        const notify_title = "New Message from " + notifyMsg_s.fromCall;
        notifyMsgUser(notify_title, notifyMsg_s.msgTXT, audioOn);

        // only counts as "seen" if the chat tab is visible, showing this exact channel, scrolled to the bottom
        const isSeen = isSeenNow(msgType);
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

  // handle the Direct Message Button from the map
  useEffect(() => {
    if(dmFrmMap_.shDMfrmMap){
      console.log("Chat - DM from Map to Call: " + dmFrmMap_.dmCallMap);
      // it goes into the direct messages, also when a group is open
      lastDMcallsign.current = dmFrmMap_.dmCallMap;
      void handleSegmentChange("DM");
      if (activeChatFilter === "DM") fillCallsign(dmFrmMap_.dmCallMap);
      DMfrmMapStore.update(s => {
        s.dmfDMfrmMap.shDMfrmMap = false;
      });
    }
  }, [dmFrmMap_]);

  // LongPress Handling on Messages to fire actionsheet
  const { handleButtonPress, handleButtonRelease } = useLongPress((msgNr) => {
    setMsgNrAS(msgNr);
    setIsOpenAS(true);
  });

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
        const { priority: oldPriority, text } = stripEmcom(selMsg[0].msgTXT);
        fillInput(text);
        setPriority(oldPriority);
        // If DM segment is active, fill toCall (the original recipient) into To Callsign input
        if (activeChatFilter === "DM") fillCallsign(selMsg[0].toCall);
      }

      if (asActionDetail === "replyTo") {
        console.log("Reply To pressed");
        const replyToCall = selMsg[0].fromCall;
        // in ALL/group channels prefill the message text with an @mention instead
        if (activeChatFilter === "DM") fillCallsign(replyToCall);
        else fillInput("@" + replyToCall + " ");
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
          handleSegmentChange("DM");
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

  // favourite callsigns: add / remove, kept in the store and the DB
  const { addFavCallsign, removeFavCallsign } = useFavCallsigns(favCallsigns);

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
    setTypedCall(inp);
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

  const handleSegmentChange = async (val: string) => {
    console.log("Chat Filter Change to: " + val);

    setActiveChatFilter(val);
    if (val !== activeChatFilter) fillInput(""); // a text belongs to the chat it was written in

    // snapshot the pre-reset unseen count first so the "New Messages" divider can be positioned once this channel's messages are loaded
    const unseenCountSnapshot = ChatUnseenStore.getRawState().unseenCounts[val] ?? 0;
    const firstObject = val === "DM" ? mc5.firstUnseen() : null;
    setPriority(0);
    setDividerTimestamp(null);

    await DatabaseService.setChatFilters(val);

    const freshMsgs = MsgStore.getRawState().msgArr;
    if (unseenCountSnapshot > 0 && unseenCountSnapshot < freshMsgs.length) {
      setDividerTimestamp(Math.min(freshMsgs[freshMsgs.length - unseenCountSnapshot].timestamp, firstObject ?? Infinity));
    } else if (firstObject !== null && unseenCountSnapshot === 0) setDividerTimestamp(firstObject);

    if (val === "DM") {
      toCallsign_.current = lastDMcallsign.current;
      setShCallsign(true);
    } else {
      setShCallsign(false);
    }

    // clear unseen flag + counter for this filter now that we're viewing it
    clearUnseen(val);

    // delay until chat DOM is rendered, then restore the saved scroll position or jump to bottom
    setTimeout(() => restoreScrollPosition(val), 100);
  }

  const goBackToList = () => {
    // scroll position of the outgoing channel is already tracked continuously by handleScroll
    setActiveChatFilter(null);
    setShCallsign(false);
    setPriority(0);
    setDividerTimestamp(null);
  }

  // tell the app that a chat is open (router swipe back off on iOS), iOS edge swipe and Android back button
  // lead back to the chat list
  useChatBackNavigation(chatTabActive, activeChatFilter, goBackToList);

  const toggleAudio = (channel: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const current = audioFlags[channel] !== false; // missing key = enabled by default
    const next = !current;
    ChatSettingsStore.update(s => { s.audioFlags = { ...s.audioFlags, [channel]: next }; });
    DatabaseService.setChatAudio(channel, next);
  }
  

  // ack state to show per message (own DMs turn "unconfirmed" after the timeout without ACK)
  const ackOf = (m: MsgType) => displayAckState(m, config_s.callSign, ackNow);

  // the page with the keys, of one station or the own one
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const openKeys = useCallback((call?: string) => navigateRef.current("/mc5keys" + (call ? "?call=" + encodeURIComponent(call) : "")), []);

  const unseen = mc5.mergeUnseen(unseenCounts);
  const target = currentGroup !== null ? "group " + currentGroup : shCallsign ? (toCallsign_.current.trim().toUpperCase() || "...") : "all";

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

        <BlockConfirmAlert filters={filters} />

        <MessageActionSheet
          isOpen={isOpenAS}
          msgArr={msgArr_s}
          msgNrAS={msgNrAS}
          activeChatFilter={activeChatFilter}
          ownCall={config_s.callSign}
          nodeCall={nodeInfo_s.CALL}
          favCallsigns={favCallsigns}
          onAction={handleActionSheet}
        />

        <BlockScopeSheet filters={filters} activeChatFilter={activeChatFilter} />

        {activeChatFilter === null ? (
          <ChatList
            nodeInfo={nodeInfo_s}
            unseenFlags={{ ...unseenFlags, DM: unseenFlags["DM"] || (unseen["DM"] ?? 0) > 0 }}
            unseenCounts={unseen}
            chatPreviews={mc5.mergePreviews(chatPreviews)}
            audioFlags={audioFlags}
            blockedCallsigns={blockedCallsigns}
            textFilters={textFilters}
            onOpenChat={handleSegmentChange}
            onOpenFilter={openFilterModal}
            onToggleAudio={toggleAudio}
          />
        ) : (
          <>
            <div id="spacer-top"></div>
            <div ref={listRef} className="chat-rows">
            <MessageList
              rows={mc5.rows}
              ownCall={config_s.callSign}
              activeChatFilter={activeChatFilter}
              ackOf={ackOf}
              markOf={mc5.markOf}
              unsignedOf={mc5.unsignedOf}
              onOpenKey={openKeys}
              renderObject={o => <ObjectBubble object={o} transfer={mc5.transferOf(o)} load={mc5.load} {...mc5.actions} />}
              dividerTimestamp={dividerTimestamp}
              onPress={handleButtonPress}
              onRelease={handleButtonRelease}
            />
            {mc5.incoming.map(t => <IncomingRow key={t.key} row={t} onCancel={mc5.actions.onCancel} />)}
            {mc5.openTexts.map(t => <TextStateRow key={t.id} entry={t} onRetry={mc5.retryText} onEdit={editText} onDelete={mc5.removeText} />)}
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

      <FilterModals filters={filters} blockedCallsigns={blockedCallsigns} textFilters={textFilters} />

      <FavouritesModal
        isOpen={isOpenFavModal}
        onClose={() => setIsOpenFavModal(false)}
        favCallsigns={favCallsigns}
        addFavText={addFavText}
        setAddFavText={setAddFavText}
        addFavCallsign={addFavCallsign}
        removeFavCallsign={removeFavCallsign}
        selectFavCallsign={selectFavCallsign}
      />

      {activeChatFilter !== null && (
        <Composer
          shCallsign={shCallsign}
          toCallsign={toCallsign_.current}
          bleConnected={ble_connected}
          callsignInputRef={callsignInputRef}
          textAreaInputRef={textAreaInputRef}
          msgBytes={msgBytes}
          msgMaxBytes={msgMaxBytes}
          onCallsignInput={handleInput}
          onTextInput={() => updateMsgBytesRef.current()}
          onOpenFavourites={() => setIsOpenFavModal(true)}
          onSend={() => { void onSend(); }}
          maxChars={mc5.status.available ? mc5.status.textMax : undefined}
          attach={activeChatFilter === "DM" && <Mc5Attach status={mc5.status} favCallsigns={favCallsigns} onSend={mc5.sendObject}
            getPeer={() => (callsignInputRef.current?.value ?? toCallsign_.current).toString().trim().toUpperCase()} />}
          tools={<>
            {emcomAvailable(mc5.status) && <EmcomButton priority={priority} onChange={setPriority} disabled={!ble_connected} />}
            {mc5.canSign && <SignButton on={mc5.sign} hasKey={mc5.hasKey} disabled={!ble_connected} onChange={setSignSwitch} onSetup={openKeys} />}
            <EmcomBanner priority={priority} target={target} onClear={() => setPriority(0)} />
          </>}
        />
      )}
      
    </IonPage>
  );
};

export default Tab3;
