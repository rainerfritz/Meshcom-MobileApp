import { IonIcon, IonText } from '@ionic/react';
import { checkmark, cloudDoneOutline, cloudOutline, cloudOfflineOutline } from 'ionicons/icons';
import type { MsgType } from '../../utils/AppInterfaces';
import type { AckDisplayState } from '../../utils/PnRetry';
import { MsgTxtLink } from '../MsgTxtLink';
import { msgType } from './chatUtils';

interface MessageBubbleProps {
  msg: MsgType;
  ownCall: string;
  activeChatFilter: string | null;
  // ack state to show for this message (own DMs turn "unconfirmed" after the timeout without ACK)
  ackState: AckDisplayState;
  onPress: () => void;
  onRelease: (msgNr: number) => void;
}

// one message of the chat; touch start/end feed the long press that opens the message actionsheet
const MessageBubble: React.FC<MessageBubbleProps> = ({ msg, ownCall, activeChatFilter, ackState, onPress, onRelease }) => (
  <div onTouchStart={onPress} onTouchEnd={() => onRelease(msg.msgNr)} className={msgType(msg, ownCall)}>

    <div className="ion-text-start msg-meta-line">
      <IonText className="msg-time">{msg.msgTime}</IonText>
      {msg.via.length > 1 ? <>
        <IonText className="msg-via"> · via {msg.via}</IonText>
      </> : <></>}
    </div>

    <div className="ion-text-start">
      {msg.isDM ? <>
        {msg.fromCall === ownCall ? <>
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

      {msg.fromCall === ownCall ? <>
        {msg.ackCall && (ackState === 'heard' || ackState === 'acked') ? <>
          <IonText className="msg-ack-call">{msg.ackCall}</IonText>
        </> : <></>}
        {ackState === 'sent' ? <>
          <IonIcon icon={checkmark} className="ack-icon" size='small' slot='end' title="sent" />
        </> : <></>}
        {ackState === 'heard' ? <>
          <IonIcon icon={cloudOutline} className="ack-icon" size='small' slot='end' title={msg.ackCall ? `heard by ${msg.ackCall}` : 'heard'} />
        </> : <></>}
        {ackState === 'acked' ? <>
          <IonIcon icon={cloudDoneOutline} className="ack-icon" size='small' slot='end' title={msg.ackCall ? `acked by ${msg.ackCall}` : 'acked'} />
        </> : <></>}
        {ackState === 'unconfirmed' ? <>
          <IonIcon icon={cloudOfflineOutline} className="ack-icon ack-icon-unconfirmed" size='small' slot='end' title="not confirmed" />
        </> : <></>}
      </> : <></>}
    </div>
  </div>
);

export default MessageBubble;
