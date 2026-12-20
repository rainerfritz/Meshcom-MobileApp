import { IonActionSheet, IonAlert } from '@ionic/react';
import type { ChatFilters } from './useChatFilters';
import { getChannelLabel } from './chatUtils';

interface BlockDialogProps {
  filters: ChatFilters;
}

// "Block Callsign" flow, step 2: confirmation alert after the scope was chosen
export const BlockConfirmAlert: React.FC<BlockDialogProps> = ({ filters }) => {
  const { shConfirmBlockAlert, setShConfirmBlockAlert, blockCandidateCall, confirmBlockScope, applyBlockCallsign } = filters;

  return (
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
  );
};

// "Block Callsign" flow, step 1: scope choice (action sheet)
export const BlockScopeSheet: React.FC<BlockDialogProps & { activeChatFilter: string | null }> = ({ filters, activeChatFilter }) => {
  const { isOpenBlockScopeAS, blockCandidateCall, handleBlockScopeSheet } = filters;

  return (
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
  );
};
