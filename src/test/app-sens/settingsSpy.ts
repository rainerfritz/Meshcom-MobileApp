// What the Settings page hands to the BLE send function. No imports: the mock factory of the test loads this file.
export const sent: string[] = [];
export const seenCommands = new Set<string>();   // every command string sent so far in this test file
// the real sendTxtCmdNode (hooks/BleHandler.ts:78) drops an empty command, so the spy does the same
export const sendSpy = (cmd: string): void => { if (cmd === "") return; sent.push(cmd); seenCommands.add(cmd); };
