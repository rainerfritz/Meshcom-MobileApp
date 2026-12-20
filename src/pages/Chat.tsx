import { IonButton, IonContent, IonFab, IonFabButton, IonHeader, IonIcon, IonPage, IonTitle, IonToolbar, useIonViewDidEnter, useIonViewWillEnter, useIonViewWillLeave, IonButtons } from '@ionic/react';
import React,{ useEffect, useRef, useState } from 'react';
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
import { useMsgInputResize } from '../components/chat/useMsgInputResize';
import { useChatBackNavigation } from '../components/chat/useChatBackNavigation';
import { useLocalNotify } from '../components/chat/useLocalNotify';
import { useFavCallsigns } from '../components/chat/useFavCallsigns';
import { useChatFilters } from '../components/chat/useChatFilters';
import { getChannelLabel, notifyChannel } from '../components/chat/chatUtils';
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
import { useLocation } from 'react-router-dom';
import { APP_SETTING_CHAT_FAV_CALLS } from '../utils/AppSettingKeys';
import ChatUnseenStore from '../store/ChatUnseenStore';
import ChatPreviewStore from '../store/ChatPreviewStore';
import { buildTestMsgs } from '../utils/TestMsgsPosis';
import { buildChatText, buildTxtFrame, chatDestination, chatTextLength, checkChatText } from '../utils/BleTextFrame';
import UpdateFW from '../store/UpdtFW';
import { RECOMMENDED_FW_VERSION } from '../utils/FwVersion';
import { PN_CONFIRM_TIMEOUT_MS, displayAckState, isOwnPn } from '../utils/PnRetry';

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

  // block callsign flow, filter management modal and text filter modal
  const filters = useChatFilters();
  const { setBlockCandidateCall, setIsOpenBlockScopeAS, openTextFilterForMessage, openFilterModal } = filters;

  // scrolling of the message list
  const { contentRef, isAtBottomRef, showScrollDownBtn, scrollToBottom, handleScroll, restoreScrollPosition } = useChatScroll(activeChatFilter);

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

  // height of the message input, see useMsgInputResize
  const scheduleMsgInputResize = useMsgInputResize(textAreaInputRef, activeChatFilter, updateMsgBytesRef);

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

      const msgType = notifyChannel(notifyMsg_s.isDM, notifyMsg_s.isGrpMsg, notifyMsg_s.grpNum);

      console.log("Message Type: " + msgType);

      // a blocked callsign or matching text filter (global or channel-specific) means this message is hidden from chat, so it must not alert or flag as unseen either
      const isFiltered = DatabaseService.isBlocked(notifyMsg_s.fromCall, msgType) || DatabaseService.isTextFiltered(notifyMsg_s.msgTXT, msgType);

      if (!isFiltered) {
        const audioOn = ChatSettingsStore.getRawState().audioFlags[msgType] !== false;
        const notify_title = "New Message from " + notifyMsg_s.fromCall;
        notifyMsgUser(notify_title, notifyMsg_s.msgTXT, audioOn);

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
    updateMsgBytesRef.current();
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
            unseenFlags={unseenFlags}
            unseenCounts={unseenCounts}
            chatPreviews={chatPreviews}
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
            <MessageList
              msgArr={msgArr_s}
              ownCall={config_s.callSign}
              activeChatFilter={activeChatFilter}
              ackStates={ackStates}
              dividerTimestamp={dividerTimestamp}
              lastMsgTime={lastMsgTime}
              onPress={handleButtonPress}
              onRelease={handleButtonRelease}
            />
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
          onSend={() => sendMsg()}
        />
      )}
      
    </IonPage>
  );
};

export default Tab3;
