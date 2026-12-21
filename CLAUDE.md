# MeshCom App

Ionic 9 + React 18 + Capacitor 8 app (iOS/Android) that controls MeshCom LoRa nodes over
BLE or LAN (AppLink, WebSocket). Firmware: github.com/icssw-org/MeshCom-Firmware.

## Commands
- `npm run dev`: Vite dev server (browser only: no BLE, no SQLite, no native plugins)
- `npx vitest run`: unit tests (`npm run test.unit` starts watch mode, don't use it non-interactively)
- `npx vitest run src/utils/NodeJson.test.ts`: a single test file
- `npm run build`: `tsc` + vite build, the type check that counts
- `npm run lint`
- `npm run build && npx cap sync`: before a device test (the user runs it from the open Xcode / Android Studio)
- `postinstall` runs patch-package: `patches/capacitor-zeroconf+4.0.0.patch` must stay applied

Before reporting a change as done: `npx vitest run` and `npm run build` must pass.

## Structure
- `src/pages/`: one tab each (Connect, Settings, Chat, Map, Mheard, Info). Settings.tsx (~3900 lines),
  Connect.tsx (~2300) are large: search with grep, don't read them whole.
  The parts of the chat are in `src/components/chat/`.
- `src/hooks/MessageHandler.ts`: entry for node frames/JSON; one module per frame type in `src/hooks/frames/`,
  they write the stores
- `src/mc5/`: MeshCom 5 (frames, session with the node, transfers, signatures, images), UI in `src/components/mc5/`,
  voice in `src/audio/`. Contract with the firmware: `docs/mc5/mc5-app-api.md`.
- `src/hooks/BleHandler.ts`, `src/transport/`: transport layer. `NodeTransport` abstracts BLE and LAN;
  everything above it (frame builders, parser, stores) is shared. AppLink is in `src/transport/applink/`.
- `src/store/`: pullstate stores, one file per topic, exported via `store/index.ts`.
  Store defaults are the fallback for missing firmware JSON fields.
- `src/utils/`: pure logic, each with a `*.test.ts` beside it. New logic goes here, testable,
  not into the pages.
- `src/DBservices/`: SQLite (plain `meshcom` DB + encrypted secrets DB for LAN passwords/BLE PINs)
- `src/components/`: shared UI; `PageErrorBoundary` wraps every tab route in App.tsx
- `android/`, `ios/`: native projects, change them only when needed and say so

## Conventions
- Code, comments and commit messages in English; conventional commits (`feat(ble): …`, `fix(json): …`)
- State: pullstate (`Store.update`, `useStoreState`), no new state library
- Ionic components (`Ion*`) for UI; styling via `theme/variables.css` / per-page CSS
- Routing: react-router-dom v7 with `IonReactRouter`
- TypeScript strict; no `any` without a reason

## Firmware JSON
Firmware builds change their JSON (types G, W, I, IS1, IS2, SE, S1, SW, S2, SN, SN1, SN2, SA …).
Pages call `.toFixed()` etc. without guards, so for a new type or field:
1. add it to the store default
2. for a new TYP, add it to `DEFAULTS` in `utils/NodeJson.ts` (`normalizeNodeJson`)
3. add a test case
Hardware IDs (HWID) and modules: `store/HwTable.ts`, `store/ModTable.ts`.

## Platform pitfalls
- Android BLE permissions depend on the version (minSdk 24, targetSdk 36):
  - Android 11 and older (API <= 30): the scan needs the location permission AND the location services
    switched on, otherwise it finds nothing without an error (`utils/BleLocation.ts`,
    `checkLocSettingAndroid` in Connect.tsx).
  - Android 12+ (API >= 31): only "Nearby devices" (BLUETOOTH_SCAN with neverForLocation, BLUETOOTH_CONNECT).
    Location is not used for BLE. Always call `BleClient.initialize({ androidNeverForLocation: true })`,
    for scan AND connect: without the flag the plugin also asks for location and the connect fails if it is denied.
  - Android 13+ (API >= 33): POST_NOTIFICATIONS is its own runtime dialog. Android shows one permission
    dialog at a time and denies a second request at once, so the first scan waits for the notification
    request (`notifyPermReq` in Connect.tsx). Don't start a new permission request in parallel.
  - The location permission is still needed for "Set Location - Phone GPS" (`utils/PhoneGps.ts`), not for BLE.
- Android: the WebView pauses JS ~1 min after going to the background even with the foreground
  service; data arrives on resume. No native workaround (visibility hack, custom plugin) wanted.
- AppLink: page is https://localhost, the node is ws:// (allowMixedContent in capacitor.config.ts)

## Testing on devices
The user tests manually on real devices, iPhone in Xcode and an Android phone in Android Studio.
Both IDEs are already open, so don't suggest `npx cap open`.
- After a change that needs a device test, the step is: `npm run build && npx cap sync`,
  then the user runs it from the IDEs.
- I can't run these device tests. After changes to BLE, permissions, background behavior,
  notifications or native code, say which device test is needed and what to check.
- Report clearly what was only covered by unit tests.
- Android permission changes: if possible test on Android 11 or older AND 12+ (see Platform pitfalls).

## Firmware source
The upstream firmware (github.com/icssw-org/MeshCom-Firmware) is often checked out locally, but its
path differs per machine. When a task needs it (JSON format, BLE frames, commands):
1. Usually the user has added the local firmware folder to the session (Claude desktop app):
   check the session's added directories first.
2. If not, search locally (e.g. `find ~ -maxdepth 4 -type d -iname "*meshcom*firmware*"`), confirm the
   found path with the user and remember it in auto-memory, not in this file.
3. Docs: upstream has a `docs/` folder (feature specs, ADRs, change lists since a firmware version).
   AppLink (LAN/WebSocket transport) is documented there: `docs/applink.html`.
   The wire format (`11-wire-format.md`, phone frames app <-> node) exists only in the
   fork: https://github.com/DK5EN/MeshCom-Firmware/tree/fork-dev/docs/architecture
   It is not in the upstream checkout; read it from GitHub (`gh api` or the raw URL).
Read only: no app docs or changes in the firmware repo unless asked.

## Workflow
- Branch before the first edit (`feat/…`, `fix/…`), never work on main.
  Commit / merge into main / delete the branch only when asked. Push only when asked.
- One topic per branch and commit. Unrelated problems found along the way: report them, don't fix them too.
- "die Doku" = the app manual (DE+EN HTML, not in git, back it up before editing),
  never the firmware repo.
