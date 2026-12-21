import { IonActionSheet } from '@ionic/react';
import type { OverlayEventDetail } from '@ionic/core';
import type { MsgType } from '../../utils/AppInterfaces';

interface MessageActionSheetProps {
  isOpen: boolean;
  msgArr: MsgType[];
  // msgNr of the message that was long-pressed
  msgNrAS: number | undefined;
  activeChatFilter: string | null;
  ownCall: string;
  // callsign of the connected node (Resend is only offered for own messages)
  nodeCall: string;
  favCallsigns: string[];
  onAction: (detail: OverlayEventDetail) => void;
}

// the actionsheet that opens on a long press on a message
const MessageActionSheet: React.FC<MessageActionSheetProps> = ({ isOpen, msgArr, msgNrAS, activeChatFilter, ownCall, nodeCall, favCallsigns, onAction }) => (
        <IonActionSheet
          isOpen={isOpen}
          buttons={[
            {
              text: 'Copy Text',
              data: {
                action: 'copy',
              },
            },
            ...(msgArr.some(m => m.msgNr === msgNrAS && m.fromCall === nodeCall) ? [{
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
            ...(activeChatFilter === "DM" && msgArr.some(m => m.msgNr === msgNrAS && !favCallsigns.includes(m.fromCall === ownCall ? m.toCall : m.fromCall)) ? [{
              text: 'Add Favourite',
              data: {
                action: 'addFavourite',
              },
            }] : []),
            ...(msgArr.some(m => m.msgNr === msgNrAS && m.fromCall !== ownCall) ? [{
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
          onDidDismiss={({ detail }) => onAction(detail)}
        ></IonActionSheet>
);

export default MessageActionSheet;
