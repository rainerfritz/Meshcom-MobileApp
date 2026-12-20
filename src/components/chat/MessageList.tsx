import type { MutableRefObject } from 'react';
import { IonText } from '@ionic/react';
import type { MsgType } from '../../utils/AppInterfaces';
import type { AckDisplayState } from '../../utils/PnRetry';
import MessageBubble from './MessageBubble';
import { checkMidnight, getLocalDate } from './chatUtils';

interface MessageListProps {
  msgArr: MsgType[];
  ownCall: string;
  activeChatFilter: string | null;
  ackStates: AckDisplayState[];
  // timestamp of the first unseen message, "New Messages" divider is shown above it
  dividerTimestamp: number | null;
  // owned by the page so it survives leaving and re-entering a chat (checkMidnight updates it while rendering)
  lastMsgTime: MutableRefObject<number>;
  onPress: () => void;
  onRelease: (msgNr: number) => void;
}

// the #msg-box container with the date panels, the new-message divider and one bubble per message
const MessageList: React.FC<MessageListProps> = ({ msgArr, ownCall, activeChatFilter, ackStates, dividerTimestamp, lastMsgTime, onPress, onRelease }) => (
  <div id="msg-box" >

    {msgArr.map((msg, i) => (
      <>
        {checkMidnight(msg, lastMsgTime) &&
          <div className="date-panel">
            <IonText className="msg-time">{getLocalDate(msg)}</IonText>
          </div>}

        {dividerTimestamp !== null && msg.timestamp === dividerTimestamp &&
          <div className="new-msg-divider">
            <span>New Messages</span>
          </div>}

        {msg.msgNr !== 0 ? <>

          <MessageBubble
            key={i}
            msg={msg}
            ownCall={ownCall}
            activeChatFilter={activeChatFilter}
            ackState={ackStates[i]}
            onPress={onPress}
            onRelease={onRelease}
          />

        </> : <></>}

      </>
    ))}

  </div>
);

export default MessageList;
