// APP-SENS-01 wave 2: replay of the sensor part of the REAL Settings page.
// The test file mocks only the native edge (DatabaseService, useBLE). Settings, its children, the stores and parseMsg
// are the real ones. Nothing of the page is mirrored here: the page is rendered, folds are opened by a click on
// their head, buttons are clicked, inputs get the Ionic events, and what reaches sendTxtCmdNode is recorded.
import { render, renderHook, fireEvent, act, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useMSG } from "../../hooks/MessageHandler";
import Settings from "../../pages/Settings";
import ConfigStore from "../../store/ConfStore";
import { frame, Judge, Scenario } from "./harness";

// ---------- what the page sends ----------
import { sent } from "./settingsSpy";

// ---------- feeding without unmounting the page ----------
export const feedLive = async (msgs: string[]): Promise<void> => {
  const h = renderHook(() => useMSG());
  await act(async () => { for (const m of msgs) await h.result.current.parseMsg(frame(m)); });
  h.unmount();
};

// ---------- the page ----------
export interface Page { container: HTMLElement, root: () => HTMLElement }
type El = HTMLElement & Record<string, unknown>;
const asEl = (e: Element | null): El => e as unknown as El;

const heads = (c: HTMLElement): HTMLElement[] => Array.from(c.querySelectorAll<HTMLElement>(".mc-fold-head"));
export const foldOpen = (head: HTMLElement): boolean => (head.parentElement?.children.length ?? 0) > 1;

export const renderSettings = (): Page => {
  const { container } = render(<MemoryRouter><Settings /></MemoryRouter>);
  return { container, root: () => container };
};

// open a fold by the text of its head, if it exists and is closed. Returns whether the head exists
export const openFold = (p: Page, name: string): boolean => {
  const h = heads(p.container).find(e => e.textContent === name);
  if (!h) return false;
  if (!foldOpen(h)) fireEvent.click(h);
  return true;
};
export const SENSOR_FOLDS = ["Hardware Pins", "Sensor Settings", "Temperature Offset", "INA226", "UV / Wind Sensor"];
export const openSensorFolds = (p: Page): void => { for (const n of SENSOR_FOLDS) openFold(p, n); };

export interface InputRead { value: string, caption: string }
export interface View {
  heads: string[],                                    // all fold heads
  buttons: Record<string, { fill: string, color: string }>,
  toggles: Record<string, boolean>,                   // by card title (UV Sensor (LTR390), Anemometer)
  inputs: Record<string, InputRead>,                  // by the label property of the ion-input
  sampSel: string | null,
  texts: string[],                                    // every .mc-field-label inside the sensor folds
}

// The Ionic components are real custom elements in jsdom but do not take the props React hands them (no browser, no
// lazy loader). What the page told the component is read from the React fiber of the element: the props of the wrapper.
type Props = Record<string, unknown>;
type Fiber = { return?: Fiber, alternate?: Fiber, memoizedProps?: Props, stateNode?: { current?: Fiber } };
// the DOM node points at a fiber or its alternate: only the one that hangs under the root's current tree is up to date
const isCurrent = (f: Fiber): boolean => {
  let top = f;
  while (top.return) top = top.return;
  return top.stateNode?.current === top;
};
const propsOf = (e: Element, marker?: string): Props => {
  const k = Object.keys(e).find(x => x.startsWith("__reactFiber$"));
  const f0 = k ? (e as unknown as Record<string, Fiber>)[k] : undefined;
  const f1 = f0 && !isCurrent(f0) && f0.alternate ? f0.alternate : f0;
  let f = f1?.return;
  for (let i = 0; f && i < 8; i++, f = f.return) {
    if (marker === undefined || (f.memoizedProps && marker in f.memoizedProps)) return f.memoizedProps ?? {};
  }
  return {};
};
const prop = (e: Element, k: string): string => {
  const v = propsOf(e)[k];
  return v === undefined || v === null ? "" : String(v);
};
const fire = (e: Element, handler: string, detail: Record<string, unknown>): void => {
  const h = propsOf(e)[handler];
  if (typeof h !== "function") throw new Error("element has no " + handler);
  act(() => { (h as (ev: unknown) => void)({ detail, target: e }); });
};

export const readView = (p: Page): View => {
  const c = p.container;
  const buttons: View["buttons"] = {};
  c.querySelectorAll(".settings_btns ion-button").forEach(b => { buttons[b.textContent ?? ""] = { fill: b.getAttribute("fill") ?? "", color: b.getAttribute("color") ?? "" }; });
  const toggles: View["toggles"] = {};
  const inputs: View["inputs"] = {};
  const texts: string[] = [];
  let caption = "";
  let lastTitle = "";
  const sensorFolds = Array.from(c.querySelectorAll(".mc-fold")).filter(f => SENSOR_FOLDS.includes(f.querySelector(".mc-fold-head")?.textContent ?? ""));
  for (const f of sensorFolds) {
    f.querySelectorAll(".mc-card-title, .mc-field-label, ion-input, ion-toggle").forEach(e => {
      if (e.matches(".mc-card-title")) { lastTitle = e.textContent ?? ""; caption = lastTitle; }
      else if (e.matches(".mc-field-label")) { caption = e.textContent ?? ""; texts.push(caption); }
      else if (e.matches("ion-toggle")) toggles[lastTitle] = Boolean(propsOf(e).checked);
      else inputs[prop(e, "label")] = { value: prop(e, "value"), caption };
    });
  }
  const sel = c.querySelector("ion-select");
  return { heads: heads(c).map(h => h.textContent ?? ""), buttons, toggles, inputs, sampSel: sel ? prop(sel, "value") : null, texts };
};

// Text the page last put into its alert ("header / message"; the alert component closes at once in jsdom, so only the
// text is read). Compare before and after an action: a change means the action raised an alert.
export const alertText = (p: Page): string[] =>
  Array.from(p.container.ownerDocument.querySelectorAll("ion-alert")).map(a => {
    const pr = propsOf(a, "isOpen");
    return String(pr.header ?? "") + " / " + String(pr.message ?? "");
  });
export const withAlert = <T,>(p: Page, act_: () => T): [T, string[]] => {
  const before = alertText(p);
  const r = act_();
  act(() => undefined);   // the alert props lag one render behind the click
  const after = alertText(p);
  return [r, after.filter((t, i) => t !== before[i] && t !== " / ")];
};

// ---------- driving ----------
export const clickButton = (p: Page, label: string): string[] => {
  sent.length = 0;
  const b = Array.from(p.container.querySelectorAll(".settings_btns ion-button")).find(e => e.textContent === label);
  if (!b) throw new Error("no button " + label);
  fireEvent.click(b);
  return [...sent];
};

const inputEl = (p: Page, label: string): El => {
  const e = Array.from(p.container.querySelectorAll("ion-input")).find(i => prop(i, "label") === label);
  if (!e) throw new Error("no input " + label);
  return asEl(e);
};
export const typeInto = (p: Page, label: string, text: string): void => {
  const e = inputEl(p, label);
  e.value = text;                                        // ref based inputs: the page reads the property of the element
  if (typeof propsOf(e).onIonInput === "function") fire(e, "onIonInput", { value: text });   // controlled inputs: the event
};
export const pickSamples = (p: Page, v: number): void => {
  const e = p.container.querySelector("ion-select");
  if (!e) throw new Error("no select");
  fire(e, "onIonChange", { value: v });
};
export const flipToggle = (p: Page, title: string, checked: boolean): string[] => {
  sent.length = 0;
  let found: Element | null = null;
  let last = "";
  p.container.querySelectorAll(".mc-card-title, ion-toggle").forEach(e => {
    if (e.matches(".mc-card-title")) last = e.textContent ?? "";
    else if (last === title && !found) found = e;
  });
  if (!found) throw new Error("no toggle " + title);
  fire(found, "onIonChange", { checked });
  return [...sent];
};
// the check mark button of a card, found by the card title in front of it
export const clickCheck = (p: Page, title: string): string[] => {
  sent.length = 0;
  const t = Array.from(p.container.querySelectorAll(".mc-card-title")).find(e => e.textContent === title);
  const btn = t?.closest(".mc-card-head")?.querySelector("ion-button");
  if (!btn) throw new Error("no check button " + title);
  fireEvent.click(btn);
  return [...sent];
};

// ---------- node truth from the recorded messages ----------
export type J = Record<string, unknown>;
export const lastOf = (sc: Scenario, typ: string): J | undefined => {
  let r: J | undefined;
  for (const m of sc.msgs) { try { const j = JSON.parse(m) as J; if (j.TYP === typ) r = j; } catch { /* not json */ } }
  return r;
};

export const setHw = (hw: string): void => { ConfigStore.update(s => { s.config.hw = hw; }); };

// ---------- judging the page against the node's flags ----------
const num = (t: string): number => +t.trim().replace(",", ".");
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));

// button label -> [flag key, found key, source message, expected colour rule]
const BUTTONS: [string, string, string | null, "SE" | "S1"][] = [
  ["BME280", "BME", "BMXF", "SE"], ["BMP280", "BMP", "BMXF", "SE"], ["BMP390", "BMP3", "BMP3F", "SE"], ["BME680", "680", "680F", "SE"],
  ["MCU-811", "811", "811F", "SE"], ["AHT-20", "AHT", "AHTF", "SE"], ["One Wire", "OW", "OWF", "SE"], ["LPS33", "LPS33", null, "SE"],
  ["SHT21", "SHT", "SHTF", "S1"],
];
export const BUTTON_LABELS = BUTTONS.map(b => b[0]);

export const judgeSettings = (sc: Scenario, v: View): Judge[] => {
  const out: Judge[] = [];
  const bad = (verdict: string, control: string, cause: string, detail: string) =>
    out.push({ quantity: control, verdict: verdict as Judge["verdict"], cause, detail });
  const se = lastOf(sc, "SE") ?? {};
  const s1 = lastOf(sc, "S1") ?? {};
  const w = lastOf(sc, "W") ?? {};

  // sensor buttons: filled = node flag, red = enabled but not found
  for (const [label, flag, found, src] of BUTTONS) {
    const j = src === "SE" ? se : s1;
    const b = v.buttons[label];
    if (!b) { bad("SWITCH_MISSING", label, "button not on the page", ""); continue; }
    const on = j[flag] === true;
    if ((b.fill === "solid") !== on) bad("SWITCH_MISMATCH", label, "button " + (b.fill === "solid" ? "filled" : "outline") + ", node flag " + flag + "=" + on, flag + "=" + on);
    if (found) {
      const wantDanger = on && j[found] !== true;
      if ((b.color === "danger") !== wantDanger) bad("SWITCH_MISMATCH", label, wantDanger ? "enabled but not found is not red" : "red though found or off", flag + "=" + on + " " + found + "=" + j[found]);
    }
  }

  // INA226 section
  const hasIna = "226F" in s1;
  const inaHead = v.heads.includes("INA226");
  if (inaHead !== hasIna) bad("SECTION_MISMATCH", "ina226", inaHead ? "INA226 section offered, node sent no 226F" : "INA226 section missing, node sent 226F", "S1 keys " + Object.keys(s1).join(","));
  if (inaHead) {
    const sh = v.inputs["Set Shunt"], im = v.inputs["Set Max. Current"];
    if (!sh || !near(num(sh.value), s1.SHUNT as number)) bad("VALUE_MISMATCH", "shunt", "input shows other value", "node " + s1.SHUNT + ", input '" + sh?.value + "'");
    if (sh && !/Ohm/.test(sh.caption)) bad("UNIT_MISMATCH", "shunt", "no ohm label", sh.caption);
    if (!im || !near(num(im.value), s1.IMAX as number)) bad("VALUE_MISMATCH", "imax", "input shows other value", "node " + s1.IMAX + ", input '" + im?.value + "'");
    if (im && !/ in A/.test(im.caption)) bad("UNIT_MISMATCH", "imax", "no ampere label", im.caption);
    if (v.sampSel !== null && v.sampSel !== String(s1.SAMP)) bad("VALUE_MISMATCH", "samp", "select shows other value", "node " + s1.SAMP + ", select '" + v.sampSel + "'");
    const claimsActive = v.texts.some(t => /it is active/.test(t));
    const active = s1["226F"] === true && s1["226"] === true;
    if (claimsActive !== active) bad("SWITCH_MISMATCH", "ina226", claimsActive ? "text says active though --ina226 is off" : "text says not found though active", "226=" + s1["226"] + " 226F=" + s1["226F"]);
  }

  // UV and wind
  const hasUv = "UV" in s1, hasWind = "WIND" in s1;
  const uwHead = v.heads.includes("UV / Wind Sensor");
  if (uwHead !== (hasUv || hasWind)) bad("SECTION_MISMATCH", "uvwind", uwHead ? "UV/Wind section offered, node sent no UV/WIND" : "UV/Wind section missing", "S1 keys " + Object.keys(s1).join(","));
  const uvT = v.toggles["UV Sensor (LTR390)"], windT = v.toggles["Anemometer"];
  if ((uvT !== undefined) !== hasUv) bad("SECTION_MISMATCH", "uv", uvT !== undefined ? "UV switch offered, node sent no UV" : "UV switch missing", "");
  if (hasUv && uwHead && uvT !== undefined && uvT !== s1.UV) bad("SWITCH_MISMATCH", "uv", "switch " + uvT + ", node UV=" + s1.UV, "");
  if ((windT !== undefined) !== hasWind) bad("SECTION_MISMATCH", "wind", windT !== undefined ? "wind switch offered, node sent no WIND" : "wind switch missing", "");
  if (hasWind && uwHead && windT !== undefined && windT !== s1.WIND) bad("SWITCH_MISMATCH", "wind", "switch " + windT + ", node WIND=" + s1.WIND, "");
  if (hasWind && uwHead) {
    const wp = v.inputs["Set Wind Pin"];
    if (!wp || wp.value !== String(s1.WINDP)) bad("VALUE_MISMATCH", "windpin", "input shows other value", "node " + s1.WINDP + ", input '" + wp?.value + "'");
    if (wp && !/GPIO Pin/.test(wp.caption)) bad("UNIT_MISMATCH", "windpin", "no pin label", wp.caption);
  }
  if (hasUv && uwHead && s1.UV === true) {
    const t = v.texts.find(x => /UV sensor/.test(x));
    const claimsFound = !!t && /found on/.test(t) && !/No UV/.test(t);
    if (claimsFound !== (s1.UVF === true)) bad("SWITCH_MISMATCH", "uv", "found text disagrees with UVF", "UVF=" + s1.UVF + ", text '" + t + "'");
  }

  // pins and offsets (node truth: SE OWPIN, USERPIN, W TOFFI/TOFFO)
  const pin = (label: string, want: unknown, ctl: string) => {
    const i = v.inputs[label];
    if (!i) { bad("SECTION_MISMATCH", ctl, "input missing", ""); return; }
    if (i.value !== String(want)) bad("VALUE_MISMATCH", ctl, "input shows other value", "node " + want + ", input '" + i.value + "'");
  };
  if (v.heads.includes("Hardware Pins")) {
    pin("Set Onewire Pin", se.OWPIN, "owpin");
    pin("Set Userbutton Pin", se.USERPIN, "userpin");
  }
  for (const [label, key, ctl] of [["Set BME/BMP Offset", "TOFFI", "toffi"], ["Set Onewire Offset", "TOFFO", "toffo"]] as const) {
    const i = v.inputs[label];
    if (!i) continue;
    if (key in w && !near(num(i.value), w[key] as number)) bad("VALUE_MISMATCH", ctl, "input shows other value", "node " + w[key] + ", input '" + i.value + "'");
    if (!/°C|degC|\bC\b/.test(i.caption + " " + label)) bad("UNIT_MISMATCH", ctl, "no degree label", "caption '" + i.caption + "'");
  }
  return out;
};

export const cleanupAll = (): void => cleanup();
