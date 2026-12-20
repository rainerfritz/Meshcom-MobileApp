import { useRef } from 'react';
import { LocalNotifications } from '@capacitor/local-notifications';

// local notifications for new messages; thisPlatform: "android" | "ios" | ... (PlatformStore)
export function useLocalNotify(thisPlatform: string) {
  // can we show notifications? set once the permission was checked
  const canNotify = useRef<boolean>(false);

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

  return { hasNotifyPermission, notifyMsgUser };
}
