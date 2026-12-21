// What the user must know about signatures, on every tab: messages that went out without one, a key the node did not send.
import { IonToast } from '@ionic/react';
import { mc5App } from '../../mc5/app';
import { keyNoticeText, revocationNoticeText, signNoticeText } from '../../mc5/keyErrorText';
import Mc5Store, { dropNotice, updateMc5 } from '../../store/Mc5Store';

export const SignNotices: React.FC = () => {
  const notice = Mc5Store.useState(s => s.notices[0]);
  if (!notice) return null;
  const proof = notice.kind === 'proof';
  return (
    <IonToast
      key={notice.id}
      isOpen
      position="top"
      duration={15_000}
      message={proof ? signNoticeText(notice.reason, notice.count) : notice.kind === 'key' ? keyNoticeText(notice.reason) : revocationNoticeText()}
      buttons={[
        ...(proof && mc5App().signing.proofs.canResend() ? [{ text: 'Sign again', handler: () => { mc5App().signing.proofs.resend(); } }] : []),
        { text: 'Close', role: 'cancel' },
      ]}
      onDidDismiss={() => updateMc5(s => dropNotice(s, notice.id))}
    />
  );
};
