# MeshCom 5 in the phone app: what to test on phones and radio

Everything here was tried only against a simulated node in Chrome. No phone, no real node and no radio was used so far.

## 1. Build

1. `npm ci && npm run build && npx cap sync`, then `pod install` in `ios/App`.
2. Build both apps. New plugins: keep-awake, filesystem, share. iOS also has a new privacy manifest and the permission to save photos.

## 2. Old node, or a node that listens in MeshCom 4

| Step                                                        | Expected                                          |
| ----------------------------------------------------------- | ------------------------------------------------- |
| Update over the app that is installed now, do not delete it | Old messages, settings and paired nodes are there |
| Connect by Bluetooth and by LAN, send and receive texts     | As before, no "+" button, no EMCOM, no signature  |
| Switch the node to MeshCom 5 while the app is connected     | The new buttons appear without a new connection   |
| Switch it back                                              | They are gone, received pictures and marks stay   |

## 3. Texts and EMCOM

| Step                                                   | Expected                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------- |
| Text of about 400 characters                           | Arrives in parts, complete, umlauts correct                     |
| EMCOM and EMCOM urgent to a group                      | Yellow or red label on both sides, the choice is off afterwards |
| Walk out of Bluetooth range while a text waits, return | Sent once, not twice                                            |

## 4. Pictures, voice, files

| Step                                                      | Expected                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------ |
| Photo from the camera, HEIC from the library, 48 MP photo | Preview in Small, Normal, Large; no crash                    |
| Picture to a direct neighbour, then over one relay        | Progress is shown, the screen stays on                       |
| App to the background during a transfer, back after 2 min | Goes on where it stopped                                     |
| First recording ever                                      | Question for the microphone, then the recording works        |
| Phone call during a recording; recording with a headset   | Recording stops or goes on, clear message, no hanging dialog |
| Listen to a received voice message                        | Speech is understandable                                     |
| Share a received picture: Save Image, send by mail        | Works; closing the share sheet is no error                   |

## 5. Signature

| Step                                                        | Expected                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------- |
| Info page, "Signature keys", create a key, send it by radio | Second phone or McApp shows the key as not confirmed      |
| Compare the fingerprint aloud, confirm it                   | Marks change from "signed" to "confirmed"                 |
| Close the app completely, open it again                     | Own key and confirmed keys are still there                |
| Export the key file, import it in McApp, and the other way  | Same fingerprint on both, wrong password is refused       |
| Make a new key in the app while McApp still has the old one | McApp shows its key as declared invalid and does not sign |
| Signed long text between two nodes                          | Every part carries the mark                               |

## 6. Before a store release

- Agree with the copyright holder of the app on the Codec2 licence (LGPL 2.1, separate file, notice on the Info page).
- Run `scripts/build-codec2.sh` once; it was written but not run.
