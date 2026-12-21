# MeshCom 5 in the phone app: campaign plan

Branch `feat/mc5-dev`, based on `dd20430`. Contract: `mc5-app-api.md` (draft 2, 2026-12-19). Reference implementation:
`~/WebDev/MCProxy-mc5/src/mcapp/mc5/` (Python) and `~/WebDev/webapp/src` (TypeScript, Vue). Port, do not reinvent.
Status: reviewed by an independent critic (2026-12-20), approved 2026-12-20.

## State

| Wave | State                                                                                                                                                                                                                                                                                           |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L    | Done, `6c2ad8b`                                                                                                                                                                                                                                                                                 |
| 0    | Done. App runs in Chrome against the simulated node, config sync completes, messages survive a reload                                                                                                                                                                                           |
| S    | Done. Chat.tsx 1,750 to 781 lines, MessageHandler.ts 1,432 to 103. Golden tests and 20,000 fuzz runs equal, both parts approved by the advisor                                                                                                                                                  |
| D    | Done. `npm audit` 0 (was 8). react-router 7.18, ESLint 9, TypeScript 6.0.3, Vite 8.4, Ionic 9.1.1                                                                                                                                                                                               |
| 1    | Done. Frames and signatures equal to McApp in both directions, transfer logic checked against the firmware, three review rounds. 1,111 tests. Real photos, a fake microphone and forged signatures tried in Chrome. Not tried: phones, real node                                                |
| 2    | Done. Storage, text sending, session and store wired to BLE and LAN. Against the simulated node in Chrome: texts in pieces, lost SENT, link drop in both directions with equal SHA-256, mode 5 to 4 and back, refused and failed transfers, app restart. Not tried: phones, real node, real BLE |
| 3    | Done. "+" menu with photo, picture, voice and file, EMCOM levels, objects and unsent texts in the chat, sharing, licence texts. Checked in Chrome at 390 and 320 px, light and dark; one review round, 16 points fixed. Not tried: phones, real node                                            |
| 4    | Done. Own key with export, import and replacement, keys of other stations, marks in the chat, signed sending. Checked in Chrome: all mark states, own signed message, new key with revocation first, mode 5 to 4 and back, node restart; two review rounds. Not tried: phones, real node        |
| 5    | Done on the local branches `feat/mc5-key-transfer` of MCProxy and webapp. Key file in both directions, export by command and web page, marks judged per text and key, revocations kept in the database, outgoing transfer as in the app. Full gates, end-to-end script 68 of 68                 |
| 6    | Done. Three end reviews (old nodes and UI, hostile input, the fixes themselves), every point fixed with a test that fails without the fix. Open: everything in `operator-checklist.md`                                                                                                          |

Start the bench: in `~/WebDev/MCProxy-mc5key` run `uv run --with websockets python scripts/mc5_fake_applink.py --port 8002
--control-port 18082 --password test --listen 5`, in this repository `npx vite --host 127.0.0.1 --port 5180`. In the app: LAN, 127.0.0.1.

## Operator decisions (2026-12-20)

1. Scope: EMCOM text, then image/voice/file, then signature. Everything in this campaign.
2. Images: preview with Small 5 kB, Normal 10 kB (default), Large 25 kB, each with estimated duration.
3. Objects stay 30 days, at most 50 MB, oldest out first. Delete and share per object. Per sender 10 objects or 250 kB per day.
4. Screen stays on during a transfer, with a hint. After background: resume by QUERY / RX_OFFER. No native background code.
5. Codec2: take the wasm, source archive, build script and licence texts from webapp. Separate file, loaded at runtime, notice on the
   Info page. Agree with the app's copyright holder before a store release.
6. Key export and import, password protected, also in McApp (MCProxy and webapp) in this campaign.
7. The app never switches the listen mode. It only detects it. Mode 4: new functions invisible. Mode 5: visible, also when the mode
   changes while connected. Each function also follows its own feature bit. Received objects and shown signatures stay visible.
8. Test against a simulated node. No radio, no device install. The operator tests phones and radio at the end from a checklist.

9. `Chat.tsx` (1,765 lines) and `MessageHandler.ts` (1,471) are split in an own wave before MeshCom 5. `Settings.tsx`, `Connect.tsx` and
   `DataBaseService.ts` are a later campaign.

10. Dependency update after wave S, until `npm audit` reports 0: react-router 7, ESLint 9, minor updates. TypeScript goes to 6.0, not 7:
    typescript-eslint 8.76 supports only versions below 6.1. Capacitor stays on 8, React on 18.

## Defaults chosen by the orchestrator

- Long texts: in mode 5 up to the text limit in STATE through SEND_TEXT; in mode 4 everything stays as today (frame 0xA0, 160 bytes).
- EMCOM choice resets to normal after each send. Received EMCOM messages are never hidden.
- Voice: tap to start and stop, stops at 60 s, the coded result can be played before sending.
- Photos and files through the system file chooser (camera included), no camera plugin.
- Fingerprints are compared by reading them aloud. QR code display and scan is a follow-up (needs a scanner plugin).
- WebP through `@jsquash/webp`, so iOS gives the same quality; canvas JPEG when the wasm does not load.
- "Clear Text Msgs" also deletes signature marks, not objects. Objects have their own delete.
- Mode 5 with only feature bit 0 (MTU below 247): show one line with the reason and the way out (LAN).
- Plugins pinned to major 8: keep-awake 8.0.1, filesystem 8.1.x, share 8.0.3. Signature: `@noble/curves`, strict mode, own small-order test.
- No UI for opening received files: share or save only.

## Waves

| Wave | Content                                                                                                                                                                                                      | Writers          |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| L    | All 106 lint problems fixed, own commit                                                                                                                                                                      | 1                |
| S    | Split `Chat.tsx` and `MessageHandler.ts`, no change in behaviour. Parser tests that record today's behaviour come first                                                                                      | 2                |
| 0    | Dependencies, build target iOS 14 / Chrome 79 as in `.browserslistrc`, `src/mc5/types.ts` with all signatures frozen; AppLink bridge to the simulated node; app in a desktop browser (jeep-sqlite, dev only) | orchestrator + 1 |
| 1    | Pure building blocks: link frames, signature, transfer state machine, codec, capture and player, image resizer                                                                                               | 4, then 2        |
| 2    | 2a storage and 2b text sender, then 2c session and 2d store; hook into receive, connect and reconnect; EMCOM exemption in the text filter                                                                    | 2, then 2        |
| 3    | UI: EMCOM composer and text states, send dialog for image/file, voice dialog and player, object bubbles and transfer rows                                                                                    | 4                |
| 4    | 4a1 keys, 4a2 proofs, 4c key file, then 4b key page and proof marks                                                                                                                                          | 3, then 1        |
| 5    | McApp key export/import: MCProxy routes, webapp card                                                                                                                                                         | 2                |
| 6    | Campaign-end review (finder fan-out, hostile-input lens, UI lens), fixes, docs, operator checklist                                                                                                           | reviewers        |

Writers: Sonnet medium. Advisor before each commit: Opus medium, fresh. Rework: Sonnet high, fresh.

## File ownership

| Task | Exclusive files                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L    | the 17 files with lint problems                                                                                                                                                                                                                                                                                                                                                                                                              |
| S1   | `src/pages/Chat.tsx`, new `src/components/chat/**` (message list, bubble, composer, chat list) and tests                                                                                                                                                                                                                                                                                                                                     |
| S2   | `src/hooks/MessageHandler.ts`, new `src/hooks/frames/**` (one module per frame type: text, ack, position, JSON) and tests                                                                                                                                                                                                                                                                                                                    |
| 0a   | MCProxy worktree `scripts/mc5_fake_applink.py`; app `src/dev/**`                                                                                                                                                                                                                                                                                                                                                                             |
| 1a   | `src/mc5/link.ts`, `link.test.ts`, `src/mc5/testdata/vectors.txt`                                                                                                                                                                                                                                                                                                                                                                            |
| 1b   | `src/mc5/proof.ts`, `proof.test.ts`, `src/mc5/testdata/proof_vectors.json`                                                                                                                                                                                                                                                                                                                                                                   |
| 1c   | `src/mc5/transfer.ts`, `transfer.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                    |
| 1d   | `src/audio/codec2.ts` and test, `vendor/codec2/**`, `scripts/build-codec2.sh`, `public/assets/codec2.wasm`                                                                                                                                                                                                                                                                                                                                   |
| 1f   | `src/audio/capture*`, `resample.ts`, `player.ts` and tests                                                                                                                                                                                                                                                                                                                                                                                   |
| 1e   | `src/mc5/image.ts`, `image.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2a   | `src/DBservices/Mc5Db.ts` and test (objects, parts, texts, keys, proofs, retention)                                                                                                                                                                                                                                                                                                                                                          |
| 2b   | `src/mc5/textSender.ts`, `rawText.ts` and tests                                                                                                                                                                                                                                                                                                                                                                                              |
| 2c   | `src/mc5/session.ts`, `keepAwake.ts` and tests                                                                                                                                                                                                                                                                                                                                                                                               |
| 2d   | `src/store/Mc5Store.ts`, `src/mc5/chatMerge.ts` and tests                                                                                                                                                                                                                                                                                                                                                                                    |
| 3a   | `src/components/mc5/EmcomPicker.tsx`, `TextStateRow.tsx` and tests                                                                                                                                                                                                                                                                                                                                                                           |
| 3b   | `src/components/mc5/SendObjectDialog.tsx` and test                                                                                                                                                                                                                                                                                                                                                                                           |
| 3c   | `src/components/mc5/VoiceDialog.tsx`, `VoicePlayer.tsx` and tests                                                                                                                                                                                                                                                                                                                                                                            |
| 3d   | `src/components/mc5/ObjectBubble.tsx`, `TransferRow.tsx` and tests                                                                                                                                                                                                                                                                                                                                                                           |
| 4a1  | `src/mc5/keyService.ts` and test                                                                                                                                                                                                                                                                                                                                                                                                             |
| 4a2  | `src/mc5/proofService.ts` and test                                                                                                                                                                                                                                                                                                                                                                                                           |
| 4b   | `src/pages/Mc5Keys.tsx`, `src/components/mc5/ProofMark.tsx` and tests                                                                                                                                                                                                                                                                                                                                                                        |
| 4c   | `src/mc5/keyFile.ts` and test, `src/mc5/testdata/key_file_vectors.json`                                                                                                                                                                                                                                                                                                                                                                      |
| 5a   | MCProxy `src/mcapp/mc5/key_file.py`, `service_keys.py`, `sse_routes/mc5.py`, their suites                                                                                                                                                                                                                                                                                                                                                    |
| 5b   | webapp `src/components/settings/Mc5KeysCard.vue` and specs, `src/composables/useMc5Api.ts`, `src/stores/mc5.ts`                                                                                                                                                                                                                                                                                                                              |
| orch | `src/mc5/types.ts`, `package*.json`, `MessageHandler.ts`, `BleHandler.ts`, `Connect.tsx`, `Chat.tsx`, `App.tsx`, `Info.tsx`, `SecretStore.ts`, `DataBaseService.ts`, `vite.config.ts`, `AndroidManifest.xml`, `Info.plist`, `main.tsx`, `AppInterfaces.ts`, `AppSettingKeys.ts`, `Chat.css`, `MsgFilter.ts`, Capacitor gradle files, `Podfile`, MCProxy `doc/mc5.md`, `docs/mc5/**`, all git. `Podfile.lock` comes from the operator's build |

MCProxy and webapp: own worktrees from `development`, branch `feat/mc5-key-transfer`, created in wave 0. MCProxy also needs `2a4075a` from `mc5-app`. Their running checkouts stay untouched.

## Key file

JSON, the same in both apps: `type`, `v` 1, `call`, `created`, PBKDF2-SHA256 (600,000 rounds, 16 byte salt), AES-256-GCM (12 byte iv, header
fields as associated data), content: 32 byte seed. Import checks call and public key and asks before it replaces an own key. McApp decrypts in
the backend. One shared vector file proves both sides.

## Rules every brief must carry, each with a test

- **Session:** QUERY three times at 3 s, again after CONFFIN and after every reconnect. One ordered queue for incoming frames.
- **Raw text:** tapped in `onNodeFrame` before `parseMsg`, strict UTF-8. Never hash database text.
- **Sending texts:** draft stays until SENT. One unanswered text at a time, repeats every 5 s, three times. `--` commands stay on 0xA0.
- **Transfers:** number not reused for 10 minutes, also across an app restart. ERROR 2 tries the same number again, ERROR 10 does not cancel.
- **Receiving:** every RX_OFFER gets RX_HAVE, or CANCEL direction 1 when blocked, full or over the limit. Block stored before RX_ACK.
- **Chat:** objects merge into the personal view by time, count as unseen and notify. The dialog shows the recipient, refuses groups and `*`.
- **EMCOM:** one exemption inside `isTextFiltered`; a blocked station stays blocked.
- **Signature:** 30 minutes, 100 proofs, 10 unknown per callsign. Mark stored with the message hash, because ids repeat. Key at most once per hour;
  reasons 6, 9 and 12 are shown.
- **Private key:** only in SecretStore. No SecretStore on a phone: no key, no plaintext fallback. The browser backend exists in dev builds only.
- **Database:** closes on disconnect today; `Mc5Db` reopens it, so objects can be read offline.
- **Untrusted input:** magic bytes and pixel size before decoding, no SVG, names cleaned before sharing, key file with size limit and fixed rounds.

## Key transfer in McApp (operator decision 2026-12-20)

All three ways: export by a command on the Pi, export in the web page for the LAN only, import in the web page. The operator accepts that any
device in the LAN can fetch the key.

- Export and import routes use the existing LAN guard (`check_lan_request`) and, unlike it, also refuse requests without an Origin.
- Password of at least 12 characters. Every export is logged and shown as a notice in McApp, without any key material.
- Import never replaces an existing own key without a second confirmation.

## Acceptance, one real check per wave

| Wave | Check                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L    | eslint 0 problems, typecheck and 300 tests green, diff read for lost side effects                                                                                          |
| S    | Recorded frames give the same store and database calls before and after the split; chat screen in Chrome looks and works the same                                          |
| 0    | Chrome over AppLink: config sync completes, a chat message shows and is still there after a reload                                                                         |
| 1    | All given vectors pass, changed bytes fail. Codec2 output equals `ref.bit` / `ref_dec.raw`. Real photos (12 MP, portrait EXIF, PNG with alpha) land under 5, 10 and 25 kB  |
| 2    | Simulated node: STATE seen, mode 4 to 5 and back, long text in pieces, lost SENT, link dropped in the middle of a transfer in both directions, SHA-256 equal on both sides |
| 3    | Chrome at 390 px: mode 4 shows nothing new; mode 5: send image, voice, file, cancel, refuse; receive and play; Chrome fake microphone                                      |
| 4    | Signature made by the app verifies in McApp code and the other way round; replay shows "old"; wrong key warns; junk proof leaves no mark                                   |
| 5    | Two running backends. Export in app, import in McApp, and back; wrong password refused; both sign as the same key                                                          |
| 6    | Full gate, wave 3 run repeated on the production build, no dev code in `dist`, review findings closed (at most 4 finders)                                                  |

## Gate

`tsc --noEmit`, vitest, `vite build`, eslint with 0 problems. There is no formatter
in this repository and none is added. Baseline tests: 300 pass.

## Shared resources

Simulated node and dev server ports: orchestrator only. Writers run their own test file. One `vite build` at a time. No Docker build: the
wasm is copied and its checksum compared.

## Not possible on this Mac

No CocoaPods, no Java, no Android SDK: no native build. Manifest, Info.plist and plugin changes are unproven until the operator builds.

## Risks

- `getUserMedia` in the iOS web view has known bugs on older iOS. If it fails on a real iPhone, a native recorder plugin is needed.
- The contract is still marked draft. The radio test between McApp and firmware passed on 2026-12-19, so few changes are expected.
- Chrome comparison for wave S needs the browser setup of wave 0: 0a runs first, then S.
- BLE writes are with response and go through one queue: blocks must not starve other frames, and the 3 s RX_ACK limit includes the database write.
- The web view is paused in the background: Android keeps the link, but a transfer can time out.

## Follow-ups: old bugs found on the way (in `main` too)

Fixed in wave 3 with a regression test, when `Chat.tsx` is touched anyway:

- Opening or closing the keyboard scrolls the chat down but never clears the unseen counter, and it also jumps while older messages are read.
- The date panel disappears on the second render when all messages are from one earlier day.
- A message with number 0 can leave a date panel without a bubble below it.
- Message list without React keys on the outer fragment.

Reported to the operator, not planned: text frames without `>` in the route throw or give a wrong callsign (`frames/textHeader.ts`); the relay
path stays empty for the form `A>B,C:`.

Also in McApp (`mc5/proof.py`), found by the review of wave 1, to fix in wave 5 with the key work:

- A changed copy of a proof that arrives before the genuine one blocks it when the key is still unknown.
- The signature state goes by message id only, so a forged message with the same id can be shown as confirmed.

Voice needs Safari 15 and Chrome 85 (instructions used by the Codec2 wasm). The iOS app starts at 15.6. On an older Android web view the voice
function says that it is not supported; the rest works.

Wave 3 must add, or voice and camera fail without a way out for the user: `RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` in AndroidManifest.xml
(Capacitor asks for both and denies when one is missing), `NSMicrophoneUsageDescription` and `NSCameraUsageDescription` in Info.plist.

For the operator's phone checklist: first recording right after the permission question (both systems), phone call during recording and playback,
Bluetooth headset, photo from the iOS picker (HEIC), 48 megapixel photo on an old iPhone, time to shrink a photo on an old phone.

Transfer facts read in the firmware (mc5fmt `4cd5c55f`) that the contract does not say clearly: an accepted TX_START gets no answer for minutes; a
repeated TX_START of the running number gets ERROR 2; RX_DONE is ignored silently while a block is unconfirmed; ERROR and STATE can overtake TX_STATE
and RX_STATE. Wave 2: the session sends QUERY when the transfer logic asks for it. Wave 5: check `mc5/transfer.py` in McApp for the same points,
and `scripts/mc5_fake_applink.py` for the same answers.

Wave 1, decided after the second review:

- `ProofBook(utc, steady)`: wave 4 passes `performance.now() / 1000` as the second clock. `confirmKey` gets the whole key body that was on
  the screen. A revoked key can be pushed out unless the user had confirmed it: anybody can make and revoke keys for a callsign.
- Accepted: a key made to have the same 32-bit number as the genuine one (about 2^32 tries), heard first, makes proofs of the genuine key
  drop until that key is heard. The contract asks for dropping what does not verify.
- Each encode still blocks the main thread for 0.1 s on a Mac. Measure on an old phone before release; if it is above 1 s, move it to a worker.
- HEIC cannot be read by Chrome and Android web views: wave 3 shows "this photo format is not supported here" instead of "not an image".
- McApp (`mc5/proof.py`, wave 5): check the same points, above all revoked junk keys that fill the four places of a callsign.

Wave 2, how to use the transfer logic: call `frameParts()` and `tickParts()` and apply each promise as soon as it settles, do not await one
frame before passing the next; `tick` once a second also while the link is down; `linkLost()` on every disconnect. Storage rules stand at the top
of `src/mc5/transferIn.ts`: `open()` of a finished object answers the full map, `finish()` the same id every time, put is safe to repeat;
the consumer of `stored` tells objects apart by id. After a wait for the node (up to 10 minutes) the state shown is "waiting" with reason 0.

Wave 4, how signatures are shown:

- Stored is evidence, not a verdict: which key signed exactly this text (callsign, number, text hash, full public key). `judge.ts` makes the
  verdict at display from the keys known now. A forged text with the same number has no evidence, and a stranger cannot push out a genuine mark.
- A signature is "old" when its time and the arrival of the message are more than 30 minutes apart.
- A long text is only judged whole. Up to four variants per part are kept, every whole text is hashed once when a part arrives.
- A replaced key is declared invalid by radio before the new one goes out. The revocation is kept until 330 s with the link up have passed
  without an error of the node. Only the node with the same callsign can send it; the key page says where it is still waiting.
- The node takes 3 keys per hour. A refused key is shown, not tried again by itself.

- The signature covers the words, not where a long text was cut. `splitRule.ts` takes only a cut that the firmware makes for this sender and
  this destination (its length limit depends on both); the test table comes from the firmware code. Without it, "evacuate" out of a signed "Do
  not evacuate" could get a mark. When the firmware changes `ltPartBudget` or `ltCut`, this file and `split_rule.py` in McApp must follow.
- Accepted: when the app is killed within the 5 minutes in which the node still looks for a gap, and the node then drops the proof, the own message
  keeps "signed". The same for a text whose echo had not come back yet when the app was killed: it goes without a signature and without a notice.
- An offer of an object counts for the daily limit of a station only with its first block: offers alone can be forged at no cost.

The fake node in `transferNode.ts` is simpler than the firmware: no check phase after the last block, free at once after CANCEL.

Wave 2 map (line numbers as of `28083da`):

- Storage is an own database file `meshcom_mc5`, not tables in the main database.
- Link up: `markLinkUp` (Connect.tsx 1369), LAN resume sets `ble_connected` directly (1565). Link down: `markLinkDown` (1408), `lanLinkSoftDown`
  (1577), `lanLinkEnd` (1593), `doDisco` (1829). One hook on `BLEconnStore.ble_connected` covers all of them. Config sync done: `BleConfigFinish`.
- `sendDV` has no queue and no check for a connection; two callers can interleave. Nothing in the app asks for an MTU, it is only read (1190).
- Own timers outside React: copy the singleton style of `TimeSyncService.ts`.
- Chat: send in Chat.tsx ~266, unseen in `ChatUnseenStore`, notification from Connect.tsx 997 to Chat.tsx 396, selection in
  `DatabaseService.applyFilters` (966), `isTextFiltered` (1181), `isBlocked(fromCall, channelKey)` (1089).
- The app has one "DM" list for all peers, no chat per peer. Objects of all peers go into that list by time (`mergeChat`), each bubble names its
  peer; opening the list marks all of them as seen. Wave 3 wires it: Chat.tsx 126/131 (preview, unseen), 402-418 (notification), 604-634 (seen),
  725 and `MessageList.tsx` (rows instead of messages: `ackStates[i]` is indexed by message, `checkMidnight` takes a message).
- Destination in `rawText.ts` is the byte string of the frame, as McApp hashes it, not the last part of a path.

Notes for wave 3 (interface of wave 2):

- The user interface uses only `mc5App()` from `src/mc5/app.ts` (`session.sendText`, `retryText`, `startObject`, `cancelObject`, `removeText`,
  `removeObject`, `objectData`, `markSeen`) and reads `Mc5Store`. Errors carry `reason`: Mc5Error, TextError, TransferError.
- Text states: waiting, sent, not_sent, not_confirmed (it may be on air: say so, offer "send again"). Reasons besides the numbers of the contract:
  `no_answer`, `link_lost`, `app_restart`, `node_changed`, `too_late` (waited more than 10 minutes).
- The firmware gives up an outgoing transfer after about 24 s without an answer of the app (8 times 3 s): a longer link loss ends it as failed,
  offer to send it again.
- A change of the dev server's files makes a second copy of `app.ts` for scripts in the browser console: restart the server before a check.
