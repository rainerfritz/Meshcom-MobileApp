# Changelog

## MeshCom 5 support (2026-12-20)

**The app can send and receive EMCOM texts, images, voice messages and files with MeshCom 5 nodes, and sign texts. So far this was tested only against a simulated node in Chrome, not on phones, a real node or radio.**

> [!WARNING]
> **Before a store release**
>
> - Agree on the Codec2 licence (LGPL 2.1). The codec is a separate file, with source archive and licence texts in `vendor/codec2/`.
> - Go through the test list for phones and radio: [`docs/mc5/operator-checklist.md`](docs/mc5/operator-checklist.md).

### Key facts

- **Nodes in MeshCom 4:** the new functions are not visible. They appear when the node listens in MeshCom 5. The app never switches this mode itself.
- **Transport:** works the same over Bluetooth and LAN (AppLink).
- **Data:** messages, settings and paired nodes stay. MeshCom 5 data has its own database file.
- **New plugins:** keep-awake, filesystem and share. Run `npm ci && npm run build && npx cap sync`, then `pod install` in `ios/App`.
- **New permissions:** microphone for voice messages. On iOS also the camera and saving photos.
- **Based on:** `main` at `ad3dbbb` (release 4.31), with position precision, the firmware 4.41a sensor keys, the log window fix and the sensor validity of pull request 11.

### New

**Texts**

- **Emergency texts:** EMCOM and EMCOM urgent. Text filters no longer hide them, a blocked callsign stays blocked.
- **Long texts:** the node splits them into parts and confirms them. A text is repeated at most twice.

**Images, voice and files**

- **Images:** reduced to about 5, 10 (default) or 25 kB as WebP or JPEG, without EXIF data such as the position. The dialog shows the expected duration.
- **Voice:** recorded with Codec2 at 1200 bit/s, up to 60 s, with a preview before sending.
- **Interrupted transfers:** go on after a lost connection, a time in the background or a restart of the app. The screen stays on during a transfer.
- **Recipients:** images, voice and files go to one callsign only, not to groups.
- **Storage:** 30 days and 50 MB at most. Per sender and day, 10 objects or 250 kB are accepted.

**Signatures**

- **Own key:** an Ed25519 key, kept in the encrypted key store of the phone. It is created, exported and imported on the Info page under "Signature keys". The export file is protected by a password.
- **Other stations:** their keys arrive by radio and are confirmed by comparing the fingerprint.
- **Marks in the chat:** show whether a text is signed and whether the key is confirmed.
- **Key replacement:** the old key is declared invalid by radio.

### Fixed

- **A direct message without a callsign** no longer goes to all stations.
- **Own messages** no longer appear twice after an app start.
- **Two quick taps on send** send the text once.
- **A text typed for a group** no longer stays in the input of a direct message.
- **The encrypted key store** can also be opened again on iOS.

### Internal changes

- **Chat and parser:** `Chat.tsx` and `MessageHandler.ts` are split into smaller modules. Tests compare the parser with the old code.
- **Lint:** all 106 ESLint problems are fixed.
- **Dependencies:** react-router 7, ESLint 9, TypeScript 6.0, Vite 8.4 and Ionic 9.1.1. Capacitor stays on 8, React on 18. TypeScript 7 does not work with the ESLint plugin yet.
- **Build targets:** iOS 14 and Chrome 79.

### Verification

- **Passed on 2026-12-21, with `main` 4.31 merged:** type check, lint, 1,960 tests and the web build. `npm audit` reports 0 vulnerabilities.
- **Tried in Chrome against the simulated node, before `main` was merged:** texts, transfers with a dropped connection, all signature marks, and switching the node between MeshCom 4 and 5.

### Known gaps

**Not tested**

- Phones, native iOS and Android builds, real Bluetooth, a real node and radio.
- `scripts/build-codec2.sh`, which rebuilds the codec, was never run.

**Open bugs, not caused by this change**

- Text frames without `>` are read wrongly.
- Own messages are shown on the left while no node is connected.

**Accepted behaviour**

- If the app is closed shortly after sending and the node then drops the signature, the own message can keep the mark "signed".
- If the firmware changes how it splits long texts, the app has to follow. Until then, parts of signed texts show no mark.
