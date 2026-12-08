import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.ionic.meshcom',
  appName: 'MeshCom',
  webDir: 'dist',
  server: {
    androidScheme: 'https'
  },
  android: {
    // AppLink: the app page is https://localhost, the node is ws://<LAN IP>:8002 (no TLS on the node)
    allowMixedContent: true
  },
  plugins: {
      LocalNotifications: {
        smallIcon: 'res://drawable/meshcom_logo_32x32_transp_gray',
        iconColor: '#3578e5',
        sound: 'default',
        presentationOptions: ['badge', 'sound', 'banner', 'list'],
      },
      Keyboard: {
        resize: 'ionic',
        resizeOnFullScreen: false,
      },
      CapacitorSQLite: {
        iosDatabaseLocation: 'Library/CapacitorDatabase',
        // SQLCipher on: only the secrets database (LAN passwords, BLE PINs) is encrypted, meshcom stays plain
        iosIsEncryption: true,
        iosKeychainPrefix: 'ionic7-react-sqlite-app',
        iosBiometric: {
            biometricAuth: false,
            biometricTitle : "Biometric login for capacitor sqlite"
        },
        androidIsEncryption: true,
        androidBiometric: {
            biometricAuth : false,
            biometricTitle : "Biometric login for capacitor sqlite",
            biometricSubTitle : "Log in using your biometric"
        },
        electronIsEncryption: false,
        electronWindowsLocation: "C:\\ProgramData\\CapacitorDatabases",
        electronMacLocation: "/Volumes/Development_Lacie/Development/Databases",
        electronLinuxLocation: "Databases"
        }
    }
};

export default config;
