// LED settings of the node (SN register). A key is only there if the node has that LED.

import { NodeSettings } from "./AppInterfaces";

export interface LedSettings {
  board: boolean,   // show the board LED switch
  charge: boolean,  // show the charge LED menu
  any: boolean      // show the LED card at all
}

export const ledSettings = (sn: Pick<NodeSettings, "BLED" | "CHGLED">): LedSettings => {
  const board = sn.BLED !== undefined;
  const charge = sn.CHGLED !== undefined;
  return { board, charge, any: board || charge };
};

// value of the charge LED menu <-> node: "on" = follows charging, "off" = dark
export type ChargeLedChoice = "on" | "off";
export const chargeLedChoice = (chgled: boolean): ChargeLedChoice => (chgled ? "on" : "off");
export const chargeLedCmd = (choice: ChargeLedChoice): string => "--charge led " + choice;

// board LED command. The firmware has no "flash" word: "--board led on" switches the LED on in flash mode,
// "--board led steady" switches it on steady. Switching on keeps the steady mode the node reported (BLEDS).
export const boardLedCmd = (on: boolean, steady?: boolean): string =>
  "--board led " + (!on ? "off" : steady ? "steady" : "on");
