import { Fragment } from 'react';
import type { ReactNode } from 'react';
import { IonText } from '@ionic/react';
import type { MsgType } from '../../utils/AppInterfaces';
import type { AckDisplayState } from '../../utils/PnRetry';
import type { ChatRow } from '../../mc5/chatMerge';
import type { ShownMark, StoredObject } from '../../mc5/types';
import MessageBubble from './MessageBubble';
import { getLocalDate, sameDay } from './chatUtils';

interface MessageListProps {
  // messages and, in the direct messages, the objects between them, oldest first
  rows: ChatRow[];
  ownCall: string;
  activeChatFilter: string | null;
  ackOf: (msg: MsgType) => AckDisplayState;
  // signature of a message (MeshCom 5), see MessageBubble
  markOf?: (msg: MsgType) => ShownMark | null;
  unsignedOf?: (msg: MsgType) => boolean;
  onOpenKey?: (call: string) => void;
  renderObject: (object: StoredObject) => ReactNode;
  // time of the first unseen message or object, "New Messages" divider is shown above it
  dividerTimestamp: number | null;
  // today, for the date panel above the first message
  now?: number;
  onPress: () => void;
  onRelease: (msgNr: number) => void;
}

// the #msg-box container with the date panels, the new-message divider and one bubble per message
const MessageList: React.FC<MessageListProps> = ({ rows, ownCall, activeChatFilter, ackOf, markOf, unsignedOf, onOpenKey, renderObject, dividerTimestamp, now = Date.now(), onPress, onRelease }) => {
  // a message without a number has no bubble, so it gets no date panel either
  const shown = rows.filter(r => r.kind === "object" || r.msg.msgNr !== 0);
  const dividerAt = dividerTimestamp === null ? -1 : shown.findIndex(r => r.at === dividerTimestamp);

  return (
    <div id="msg-box" >

      {shown.map((row, i) => (
        <Fragment key={row.key}>
          {!sameDay(row.at, i === 0 ? now : shown[i - 1].at) &&
            <div className="date-panel">
              <IonText className="msg-time">{getLocalDate(row.at)}</IonText>
            </div>}

          {i === dividerAt &&
            <div className="new-msg-divider">
              <span>New Messages</span>
            </div>}

          {row.kind === "object" ? renderObject(row.object) :
            <MessageBubble
              msg={row.msg}
              ownCall={ownCall}
              activeChatFilter={activeChatFilter}
              ackState={ackOf(row.msg)}
              mark={markOf?.(row.msg)}
              showUnsigned={unsignedOf?.(row.msg)}
              onOpenKey={onOpenKey}
              onPress={onPress}
              onRelease={onRelease}
            />}
        </Fragment>
      ))}

    </div>
  );
};

export default MessageList;
