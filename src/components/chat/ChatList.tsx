import { IonButton, IonIcon, IonItem, IonLabel, IonList, IonNote } from '@ionic/react';
import { funnel, mail, volumeHigh, volumeMute } from 'ionicons/icons';
import type { InfoData, MsgType } from '../../utils/AppInterfaces';
import type { TextFilter } from '../../DBservices/DataBaseService';
import { getChannelLabel, hasActiveFilter } from './chatUtils';

interface ChatListProps {
  nodeInfo: Pick<InfoData, 'GCB0' | 'GCB1' | 'GCB2' | 'GCB3' | 'GCB4' | 'GCB5'>;
  unseenFlags: Record<string, boolean>;
  unseenCounts: Record<string, number>;
  chatPreviews: Record<string, MsgType | null>;
  audioFlags: Record<string, boolean>;
  blockedCallsigns: Record<string, string[]>;
  textFilters: Record<string, TextFilter[]>;
  onOpenChat: (channel: string, isGrp: boolean) => void;
  onOpenFilter: (channel: string, e: React.MouseEvent) => void;
  onToggleAudio: (channel: string, e: React.MouseEvent) => void;
}

interface ChatListItemProps extends Omit<ChatListProps, 'nodeInfo'> {
  channel: string;
  isGrp: boolean;
}

// one row of the chat list: unseen marker, label with preview, filter button, audio button, unseen counter
const ChatListItem: React.FC<ChatListItemProps> = ({ channel, isGrp, unseenFlags, unseenCounts, chatPreviews, audioFlags, blockedCallsigns, textFilters, onOpenChat, onOpenFilter, onToggleAudio }) => {
  // renders the "callsign: message text" preview line under a chat list item's label, if a preview exists for that channel
  const renderChatPreview = () => {
    const preview = chatPreviews[channel];
    if (!preview) return null;
    return <p className="chat-list-preview">{preview.fromCall}: {preview.msgTXT}</p>;
  }

  return (
    <IonItem className="chat-list-item" button onClick={() => onOpenChat(channel, isGrp)}>
      {unseenFlags[channel] && <IonIcon icon={mail} color="success" slot="start" />}
      <IonLabel><h3>{getChannelLabel(channel)}</h3>{renderChatPreview()}</IonLabel>
      <IonButton slot="end" fill="clear" onClick={e => onOpenFilter(channel, e)}>
        <IonIcon icon={funnel} color={hasActiveFilter(channel, blockedCallsigns, textFilters) ? "warning" : "medium"} />
      </IonButton>
      <IonButton slot="end" fill="clear" onClick={e => onToggleAudio(channel, e)}>
        <IonIcon icon={audioFlags[channel] !== false ? volumeHigh : volumeMute} color={audioFlags[channel] !== false ? "primary" : "medium"} />
      </IonButton>
      {(unseenCounts[channel] ?? 0) > 0 && <IonNote slot="end" color="primary" className="unseen-count-badge">{unseenCounts[channel]}</IonNote>}
    </IonItem>
  );
}

// the conversation list: To All, Direct Messages and the groups configured on the node
const ChatList: React.FC<ChatListProps> = ({ nodeInfo, ...rest }) => {
  const groups = [nodeInfo.GCB0, nodeInfo.GCB1, nodeInfo.GCB2, nodeInfo.GCB3, nodeInfo.GCB4, nodeInfo.GCB5];
  return (
    <IonList>
      <ChatListItem channel="ALL" isGrp={false} {...rest} />
      <ChatListItem channel="DM" isGrp={false} {...rest} />
      {groups[0] !== 0 && <ChatListItem channel={groups[0].toString()} isGrp={true} {...rest} />}
      {groups[1] !== 0 && <ChatListItem channel={groups[1].toString()} isGrp={true} {...rest} />}
      {groups[2] !== 0 && <ChatListItem channel={groups[2].toString()} isGrp={true} {...rest} />}
      {groups[3] !== 0 && <ChatListItem channel={groups[3].toString()} isGrp={true} {...rest} />}
      {groups[4] !== 0 && <ChatListItem channel={groups[4].toString()} isGrp={true} {...rest} />}
      {groups[5] !== 0 && <ChatListItem channel={groups[5].toString()} isGrp={true} {...rest} />}
    </IonList>
  );
}

export default ChatList;
