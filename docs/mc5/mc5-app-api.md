# MeshCom 5 app API: EMCOM, images, voice and files over BLE and AppLink

**The node is a modem. The app holds the whole object, the node carries it piece by piece between app and radio.**
Every function here works only while the node listens for MeshCom 5. In MeshCom 4 mode the app hides or greys them out.

- Status: draft 2, 2026-12-19. Not released; it can change until the first bench test has passed.
- For: the MeshCom phone app and McApp (McApp holds the reference implementation).
- Links: the same frames over BLE (Nordic UART) and AppLink (binary WebSocket message).

## Key facts

- **One new frame type `0x4D`** in both directions, with an operation byte behind it. Old nodes and old apps ignore it.
- **Ask first:** send `QUERY`. No answer within 3 s, three times: the node has no MeshCom 5 API.
- **Images, voice and files go to one station only**, never to a group and never to `*`.
- **They start at once**, the receiver does not have to confirm. The receiving node needs a connected app (later also a T-Deck on its own).
- **Limits:** image and file 25,000 bytes, voice 9,000 bytes (60 s of Codec2 at 1200 bit/s).
- **Duration:** a transfer uses at most half of the channel. Simulated for SF10 with the send pauses of the firmware: 25,000 bytes take about 7 minutes to a direct neighbour, about 13 minutes over one relay and about 34 minutes over four. Measured: 25,000 bytes direct in 7 min 35 s, 2,880 bytes direct in 58 s and over one relay in 102 to 147 s. 60 s of voice (9,000 bytes) need about a third of that. Show the progress, not an end time.
- **EMCOM signature:** the private key stays in the app. The node neither signs nor checks.

## Frame

| Byte | App to node                             | Node to app                             |
| ---- | --------------------------------------- | --------------------------------------- |
| 0    | length of the frame, this byte included | `0x4D`                                  |
| 1    | `0x4D`                                  | length of the frame, this byte included |
| 2    | operation, `0x01` to `0x7F`             | operation, `0x81` to `0xFF`             |
| 3... | fields in the order of the tables       | fields in the order of the tables       |

The first two bytes differ because each direction keeps the rule it has today: the app sends the length first, the node the type.

- **Integers are little endian** on this link, as in the other phone frames. Exception: `proof` and `key` bodies are copied from the radio frame and stay big endian.
- `str` is 1 byte length and then that many UTF-8 bytes, no NUL.
- Ignore bytes after the given length. The node may append filler bytes or a time tag.
- A frame has at most 244 bytes. **BLE: ask for an ATT MTU of 247.** With a smaller one the node reports feature bits 1 to 4 as 0. Unknown operations are ignored by both sides. New fields are only ever added at the end.
- The node sends operations only after the first `QUERY` of a session, so an old app never counts as receiver.
- The hello (`0x10`) and the login come first, as for every other frame.

## Is MeshCom 5 available?

| Op     | Name  | Direction   | Fields                                                                                                                                                                                                                                                          |
| ------ | ----- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x01` | QUERY | app to node | none                                                                                                                                                                                                                                                            |
| `0x81` | STATE | node to app | `u8` API version (1), `u8` listen mode (4 or 5), `u32` features, `u8` block length, `u16` longest text in bytes, `u32` image limit, `u32` voice limit, `u32` file limit, `u16` outgoing transfer (0 none), `u16` incoming transfer (0 none), `str` own callsign |

Features (bits): 0 EMCOM priority, 1 EMCOM proof and key, 2 image, 3 voice, 4 file.

- The node also sends `STATE` without being asked when the listen mode changes.
- **Listen mode 4:** every feature bit is 0. Show the functions as "needs MeshCom 5 reception", do not send the operations. The node answers them with `ERROR`, reason 9. Exception: `SEND_TEXT` with priority 0 also works in mode 4.
- The mode is set with the text command `--listen 5` or `--listen 4` (frame `0xA0`, as today). After a reboot the node is back in mode 4.

## Text with EMCOM priority

| Op     | Name      | Direction   | Fields                                                                                                                                                                                                         |
| ------ | --------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x02` | SEND_TEXT | app to node | `u16` reference, `u8` priority (0 normal, 1 EMCOM, 2 EMCOM urgent), `str` destination (`*`, group number, callsign), `u8` piece (bit 0: 1 = text goes on, bits 1 to 7: number of the piece from 0), rest: text |
| `0x82` | SENT      | node to app | `u16` reference, `u8` result (0 ok), `u8` number of parts, `u32` message id of the first part                                                                                                                  |

- A long text comes in several `SEND_TEXT` frames with the same reference, priority and destination. The piece byte counts: 1, 3, 5 and so on,
  and the last one has bit 0 clear, for example 1, 3, 4 for three pieces. A text in one frame has 0. Cut anywhere, also inside a character.
- **A missing piece:** when a piece is missing or comes twice, the node sends nothing on air and answers once with `ERROR`, reason 10. Send
  the whole text again. Number 0 always starts a new text, so a broken attempt can be repeated with the same reference.
- **No answer:** the node answers every complete text with `SENT` or `ERROR`. Nothing within 5 s: send all pieces again with the same
  reference, destination, priority and text, at most 3 times, then show "not sent". This is safe: within 60 s the node takes it for the
  same message, sends nothing a second time and answers with the same `SENT`. It remembers the last 4 texts. Use a new reference for every
  new message.
- The destination has at most 15 bytes here and 12 in `TX_START`.
- The node changes the text as it always did, for example `{` becomes `(` in a personal message. What counts is the `0x40` frame that
  comes back (the echo), not what the app has sent.
- The message itself comes back in the usual `0x40` frame. `SENT` gives the id needed for the signature. After a reconnect the node can
  deliver older `0x40` frames again, own texts too. Only `SENT` proves that a text was sent; match the echo by its id, never by its words.
- Received EMCOM messages also come as `0x40` frames. The text starts with `[EMCOM] ` or `[EMCOM!] `.
- The node lets at most 5 EMCOM messages per sender and 10 minutes go first. More keep their marker but wait in the normal order.

## Image, voice, file: sending

| Op     | Name     | Direction   | Fields                                                                                                                                       |
| ------ | -------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `0x03` | TX_START | app to node | `u16` transfer number, `u8` kind (1 image, 2 voice, 3 file), `u8` format, `u32` size, 8 bytes digest, `str` destination callsign, `str` name |
| `0x83` | TX_NEED  | node to app | `u16` transfer number, `u8` block index, `u8` count                                                                                          |
| `0x04` | TX_DATA  | app to node | `u16` transfer number, `u8` block index, rest: the block                                                                                     |
| `0x84` | TX_STATE | node to app | `u16` transfer number, `u8` state, `u8` reason, `u8` blocks confirmed, `u8` blocks in all                                                    |
| `0x05` | CANCEL   | app to node | `u16` transfer number, `u8` direction (0 outgoing, 1 incoming)                                                                               |

1. The app picks a transfer number from 1 to 65535. It must not use it again within 10 minutes. `ERROR` reason 2 (another transfer is running, or the last frame of the one just ended is still leaving the radio) does not use the number up: try the same `TX_START` again a little later.
2. `digest` is the first 8 bytes of SHA-256 over the whole object. `name` has at most 40 bytes, no `/`, no `\`, no control characters.
3. The node asks for blocks with `TX_NEED`, also again for lost ones. Block `n` starts at byte `n * block length`; only the last one is shorter.
4. Answer within 5 s. `ERROR` reason 10 to a `TX_DATA` means: this block is not asked for any more, for example because the node has asked twice and got two answers. The transfer goes on, do not cancel it. Only `TX_STATE` ends it. Keep the object until `TX_STATE` says done, refused, cancelled or failed.
5. `TX_NEED` for an object this app does not have: send `CANCEL`.

## Image, voice, file: receiving

| Op     | Name     | Direction   | Fields                                                                                                                 |
| ------ | -------- | ----------- | ---------------------------------------------------------------------------------------------------------------------- |
| `0x85` | RX_OFFER | node to app | `u16` transfer number, `str` sender, `u8` kind, `u8` format, `u32` size, `u8` block length, 8 bytes digest, `str` name |
| `0x86` | RX_DATA  | node to app | `u16` transfer number, `u8` block index, rest: the block                                                               |
| `0x06` | RX_ACK   | app to node | `u16` transfer number, `u8` block index                                                                                |
| `0x87` | RX_STATE | node to app | `u16` transfer number, `u8` state, `u8` reason, `u8` blocks received, `u8` blocks in all                               |
| `0x07` | RX_DONE  | app to node | `u16` transfer number, `u8` result (0 digest right, 1 digest wrong)                                                    |
| `0x0A` | RX_HAVE  | app to node | `u16` transfer number, 32 bytes map: block `n` is bit `7 - n % 8` of byte `n / 8`                                      |

1. The app answers every `RX_OFFER` with `RX_HAVE`: the blocks it already has, all 0 for a new object. This replaces what the node
   knew, so another app can take over. To refuse it (sender blocked in the app, storage full), answer with `CANCEL`, direction 1,
   instead. The sender then sees `TX_STATE` cancelled (5), reason 7. Reason 4 is only for a sender blocked in the node itself.
2. The app stores each block and then sends `RX_ACK` within 3 s. Only then the node confirms it to the sender. A block can come twice.
3. With all blocks there the app checks size and digest and sends `RX_DONE`.
4. The app was away: it sends `QUERY`. If an incoming transfer is open, the node sends `RX_OFFER` again and goes on.
5. Limit what one sender can store, for example 10 objects or 250 kB per day. Nobody confirms an offer, and any callsign can send one.
6. The sender is a claim, as with every MeshCom message. Treat name and content as untrusted: never open a file by itself, decode images with a size limit.

Unknown reason or format: keep the number and show "unknown". Unknown state or kind: ignore the frame.

States: 1 accepted, 2 in progress, 3 done, 4 refused, 5 cancelled, 6 failed.

| Reason | Meaning                          | Reason | Meaning                            |
| ------ | -------------------------------- | ------ | ---------------------------------- |
| 0      | none                             | 5      | digest wrong                       |
| 1      | no app connected at the receiver | 6      | timeout                            |
| 2      | another transfer is running      | 7      | stopped by the user                |
| 3      | too big                          | 8      | no way to the station found        |
| 4      | sender is blocked                | 9      | node does not listen for MeshCom 5 |

Formats: 0 other, 1 JPEG, 2 WebP, 3 AVIF, 4 PNG, 16 Codec2 1200, 17 Codec2 700C, 18 Opus. Voice between apps: Codec2 1200 is the one every app must play.

**Voice, format 16:** the bare Codec2 1200 frames, first frame first, without a `.c2` header. 8 kHz, mono, 6 bytes for each 40 ms. The
size is a multiple of 6; 60 s are 9,000 bytes.

## EMCOM signature

Made for EMCOM, allowed for every message: normal messages (priority 0) are signed and checked in the same way. Offer it as a switch. Show "not signed" only for EMCOM messages.

| Op     | Name     | Direction   | Fields                            |
| ------ | -------- | ----------- | --------------------------------- |
| `0x08` | PROOF_TX | app to node | `u16` reference, rest: proof body |
| `0x88` | PROOF_RX | node to app | `str` sender, rest: proof body    |
| `0x09` | KEY_TX   | app to node | `u16` reference, rest: key body   |
| `0x89` | KEY_RX   | node to app | `str` sender, rest: key body      |

Ed25519 (RFC 8032). `|` joins bytes, `call` is the sender with SSID as written (`DK5EN-1`), integers are big endian here. `|` adds nothing in between, only a written `0` is a zero byte. Text is UTF-8, callsigns are used as written, upper case.

| Value                  | Calculation                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Key number (4 bytes)   | first 4 bytes of SHA-256(public key)                                                                                              |
| Fingerprint            | first 8 bytes of SHA-256(public key), shown as 4 groups of 4 hex digits                                                           |
| Message hash (8 bytes) | first 8 bytes of SHA-256(`"MC5E1"` \| 0 \| call \| 0 \| `u32` (id AND `0xFFFFF3FF`) \| `u8` priority \| destination \| 0 \| text) |
| Proof body             | key number \| `u32` UTC now \| `u8` count (1 to 10) \| list \| 64 bytes signature, once for all. 73 + 12 x count bytes            |
| list                   | per message 12 bytes: `u32` (id AND `0xFFFFF3FF`), 8 bytes message hash                                                           |
| Proof signature        | over `"MC5P1"` \| 0 \| call \| 0 \| key number \| UTC \| count \| list                                                            |
| Key body               | `u8` flags (bit 0 revoked) \| `u32` created (UTC) \| 32 bytes public key \| 64 bytes signature                                    |
| Key signature          | over `"MC5K1"` \| 0 \| call \| 0 \| flags \| created \| public key                                                                |

- **Text and destination come from the `0x40` frame**, at the sender from the echo, at the receiver from the received frame. Take the
  text, remove `[EMCOM] ` or `[EMCOM!] ` once, then one part number such as `(2/3) `, then an ACK request `{123` at the end. Join the
  parts of a long text without anything in between, trim nothing. Priority is the one of the marker, the id that of the first part.
- **Parts that belong together** have the same sender, destination and total and the same value of `(counter - (part - 1)) mod 1000`,
  where counter is the id AND 0x3FF. It runs from 0 to 999, so a text can start at 999 and go on at 0.
- **Bits 10 and 11 of the id are left out** because a repeated personal message changes them. Match messages with the same mask.
- **Sending:** `SEND_TEXT`, wait for `SENT` and for the echo of every part (the order is not fixed), then `PROOF_TX`. One proof can cover up to 10 messages; send it after 10 messages or 60 s, but **for every EMCOM message (priority 1 and 2) at once**. Normal messages that wait at that moment go into the same proof. `PROOF_TX` and `KEY_TX` get no answer when all is well. If the channel gives the node no gap for 5 minutes, it drops the frame and sends `ERROR` with reason 6 and the reference: offer the user to send it again. The same with reason 9 when the node goes back to listen mode 4 before the frame left.
- **Receiving:** show the message at once as "not signed". A proof can come before or after its message; keep both for 30 minutes, at most 100 proofs, and per callsign at most 10 whose key is unknown.

| Shown as        | When                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------ |
| not signed      | no proof yet                                                                                     |
| signed, unknown | signature right, key only heard by radio                                                         |
| confirmed       | signature right, fingerprint of this key compared by the user (QR code, telephone)               |
| wrong key       | signature right, but the callsign has another confirmed key, or the key is revoked. Warn clearly |

- **Never hide an EMCOM message**, whatever the proof says.
- **A proof that does not verify is dropped without a trace.** Anyone can send junk for a real message; it must not mark the message.
  A valid proof of the confirmed key always wins.
- **Show the age:** the proof carries the time of the signature. More than 30 minutes away from the own clock at the first reception: show "old", never
  "confirmed". Otherwise a recorded message could be played again.
- **Refuse a body** with bit 10 or 11 set in an id.
- **Refuse keys of small order** (8 points, for example 32 zero bytes): anybody can write a signature they accept. Many libraries do not check this by themselves.
- **Revoked key:** it never counts as confirmed again, and the next key of that callsign can be confirmed.
- **Test data:** `proof_vectors.json` (signature) and `vectors.txt` (frames), next to this document.
- A second key for a callsign never replaces a confirmed one by itself. The user decides.
- Send the own key on request of the user and at most once per hour. The node sends at most 3 `KEY_TX` per hour, so a replacement also fits right after that: the old key revoked, then the new one. It refuses more with `ERROR`, reason 12: tell the user, the key did not go out.

## Errors

| Op     | Name  | Direction   | Fields                                                                           |
| ------ | ----- | ----------- | -------------------------------------------------------------------------------- |
| `0x8A` | ERROR | node to app | `u8` operation that was refused, `u16` reference or transfer number, `u8` reason |

Reasons as above, and 10 bad frame, 11 unknown transfer number, 12 too often.

## Not in this version

- Images, voice and files to groups: 50 to 135 frames must not flood the network.
- Files over the internet server. The transfer runs by radio only, every relay on the way must listen for MeshCom 5.
- Encryption. Everything on air is readable by anyone.

## Sources

Radio frames: `docs/architecture/13-mc5-frame-format.md`, types 16 to 23. Link: `docs/applink-api-contract.md`. Code: `src/mc5_link.h`.
