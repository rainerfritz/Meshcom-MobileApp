// The chat page as a whole, with Ionic inputs and overlays as plain elements: what is sent where, with which priority.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ReactNode } from "react";
import { makeMsg } from "../components/chat/testMsg";
import type { Mc5Status, StoredObject, TextEntry } from "../mc5/types";
import AppActiveState from "../store/AppActive";
import BLEconnStore from "../store/BLEconnected";
import ConfigStore from "../store/ConfStore";
import DMfrmMapStore from "../store/DMfrmMap";
import Mc5Store, { initialMc5State } from "../store/Mc5Store";
import MsgStore from "../store/MsgStore";
import NodeInfoStore from "../store/NodeInfoStore";
import Chat from "./Chat";

const h = vi.hoisted(() => ({
  sendDV: vi.fn(async (): Promise<void> => undefined), sendText: vi.fn(async () => ({})),
  markSeen: vi.fn(async () => undefined), removeText: vi.fn(async () => undefined), scroll: vi.fn(), bubbles: vi.fn(),
}));
vi.mock("@capacitor/keyboard", () => ({ Keyboard: { addListener: async () => ({ remove: () => undefined }), hide: async () => undefined } }));
vi.mock("../hooks/BleHandler", () => ({ useBLE: () => ({ sendDV: h.sendDV }) }));
vi.mock("../DBservices/DataBaseService", () => ({ default: {
  getAppSetting: async () => null, getChatSettings: async () => ({ audioFlags: {}, blockedCallsigns: {}, textFilters: {} }),
  isBlocked: () => false, isTextFiltered: () => false, setChatFilters: async () => undefined, setChatAudio: async () => undefined,
} }));
vi.mock("../mc5/app", () => ({ mc5App: () => ({
  session: { sendText: h.sendText }, markSeen: h.markSeen, removeText: h.removeText, objectData: async () => new Uint8Array([1]),
}) }));
vi.mock("../components/MsgTxtLink", () => ({ MsgTxtLink: (p: { msgTxt: string }) => { h.bubbles(); return <span>{p.msgTxt}</span>; } }));
vi.mock("../components/mc5/SendObjectDialog", () => ({
  default: (p: { isOpen: boolean; file: File | null; peer: string }) => p.isOpen ? <p>{`DIALOG ${p.file?.name} ${p.peer}`}</p> : null,
}));
vi.mock("../components/mc5/VoiceDialog", () => ({ default: () => null }));
vi.mock("@ionic/react", async (importActual) => {
  const R = await import("react");
  type P = { children?: ReactNode; isOpen?: boolean; header?: string; message?: string; buttons?: { text: string; data?: unknown; role?: string; handler?: () => void }[]; onDidDismiss?: (e: unknown) => void };
  type Field = { value?: string; onIonInput?: (e: { target: EventTarget }) => void };
  return {
    ...(await importActual<typeof import("@ionic/react")>()),
    IonContent: R.forwardRef((p: P, ref) => {
      R.useImperativeHandle(ref, () => ({ scrollToBottom: async () => { h.scroll(); }, getScrollElement: async () => ({ scrollHeight: 100, scrollTop: 0, clientHeight: 100 }) }));
      return <div>{p.children}</div>;
    }),
    // the node build of the Ionic wrappers sets no value and hears no ionInput (see Composer.input.test.tsx)
    IonInput: R.forwardRef<HTMLInputElement, Field>(function IonInput({ value, onIonInput }, ref) {
      const el = R.useRef<HTMLInputElement>(null);
      R.useImperativeHandle(ref, () => el.current as HTMLInputElement);
      R.useLayoutEffect(() => { if (el.current) el.current.value = value ?? ""; }, [value]);
      return <input ref={el} data-testid="call" onInput={e => onIonInput?.({ target: e.target })} />;
    }),
    IonTextarea: R.forwardRef<HTMLTextAreaElement, Field>(function IonTextarea(_p, ref) {
      const el = R.useRef<HTMLTextAreaElement>(null);
      R.useImperativeHandle(ref, () => Object.assign(el.current as HTMLTextAreaElement, { getInputElement: async () => el.current }));
      return <textarea ref={el} data-testid="text" />;
    }),
    IonPage: (p: P) => <div>{p.children}</div>,
    IonModal: (p: P) => p.isOpen ? <div>{p.children}</div> : null,
    IonAlert: (p: P) => p.isOpen ? <div role="alertdialog">{p.header} {p.message}</div> : null,
    IonActionSheet: (p: P) => p.isOpen ? <div>{p.buttons?.map(b =>
      <button key={b.text} onClick={() => { b.handler?.(); p.onDidDismiss?.({ detail: { data: b.data, role: b.role } }); }}>{"AS:" + b.text}</button>)}</div> : null,
    useIonViewDidEnter: () => undefined, useIonViewWillEnter: () => undefined,
  };
});

const st = (over: Partial<Mc5Status> = {}): Mc5Status => ({
  available: true, listen: 5, features: 31, blockLength: 100, textMax: 600, imageLimit: 25_000, voiceLimit: 9_000, fileLimit: 25_000, call: "DK5EN-1", ...over,
});
const OFF = st({ available: false, listen: 4 });
const object = (over: Partial<StoredObject> = {}): StoredObject => ({
  id: 5, direction: 1, peer: "DL1ABC-1", ownCall: "DK5EN-1", kind: 3, format: 0, name: "a.txt", size: 10, at: Date.now(), seen: false, state: "done", reason: 0, ...over,
});
const settle = (ms = 50) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const mc5 = (over: Partial<ReturnType<typeof initialMc5State>>) => act(async () => { Mc5Store.replace({ ...Mc5Store.getRawState(), ...over }); });
const open = async (label: string) => { fireEvent.click(screen.getByText(label)); await settle(200); };
const field = (id: "call" | "text") => screen.getByTestId(id) as HTMLInputElement;
const typeCall = async (v: string) => { fireEvent.input(field("call"), { target: { value: v } }); await settle(10); };
const typeText = (v: string) => { field("text").value = v; };
const send = () => act(async () => { fireEvent.click(document.querySelector(".send_btn ion-icon") as Element); });
const urgent = async () => { fireEvent.click(screen.getByLabelText(/Message priority/)); await settle(10); fireEvent.click(screen.getByText("AS:EMCOM urgent")); await settle(10); };
const press = async (text: string, action: RegExp) => {
  const b = screen.getByText(text).closest(".own-message, .received-message") as Element;
  fireEvent.touchStart(b); await settle(1_050); fireEvent.touchEnd(b); await settle();
  fireEvent.click(screen.getByText(action)); await settle(200);
};
const banner = () => document.querySelector(".emcom-banner")?.textContent ?? "";
const alertText = () => screen.queryByRole("alertdialog")?.textContent ?? "";

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  vi.clearAllMocks();
  Mc5Store.replace({ ...initialMc5State(), status: st() });
  BLEconnStore.update(s => { s.ble_connected = true; });
  AppActiveState.update(s => { s.active = true; });
  MsgStore.update(s => { s.msgArr = []; });
  NodeInfoStore.update(s => { s.infoData.GCB0 = 262; s.infoData.CALL = "DK5EN-1"; });
  ConfigStore.update(s => { s.config = { ...s.config, callSign: "DK5EN-1" }; });
  render(<MemoryRouter initialEntries={["/chat"]}><Chat /></MemoryRouter>);
  await settle();
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Chat page", () => {
  it("a direct message without a callsign is not sent, in both modes", async () => {
    await open("Direct Messages");
    for (const status of [st(), OFF]) {
      await mc5({ status });
      typeText("private words");
      await send();
      expect(alertText()).toContain("No callsign");
    }
    expect(h.sendText).not.toHaveBeenCalled();
    expect(h.sendDV).not.toHaveBeenCalled();
  });

  it("the EMCOM banner names the station in the field, and the message goes there once with that priority", async () => {
    await open("Direct Messages");
    await typeCall("DL1ABC-1");
    await urgent();
    await typeCall("DL2ABC-1");
    expect(banner()).toContain("DL2ABC-1");
    typeText("help");
    await send();
    expect(h.sendText).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ text: "help", dst: "DL2ABC-1", priority: 2 }));
    expect(field("text").value).toBe("");
    expect(banner()).toBe("");
  });

  it("an open dialog survives a short loss of the link", async () => {
    await open("Direct Messages");
    await typeCall("OE1XYZ-9");
    fireEvent.click(screen.getByLabelText(/Send photo/));
    fireEvent.change(screen.getByTestId("pick-picture"), { target: { files: [new File(["x"], "a.jpg")] } });
    await mc5({ status: OFF });
    expect(screen.getByText("DIALOG a.jpg OE1XYZ-9")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Send photo/)).toBeNull();
    expect(screen.queryByLabelText(/Message priority/)).toBeNull();
  });

  it("an EMCOM text that is edited while the node is away stays an EMCOM text", async () => {
    const t: TextEntry = { id: 1, ref: 1, state: "not_sent", reason: null, dst: "OE1XYZ-9", text: "need doctor", priority: 2, sign: false, at: 1, msgId: null };
    await open("Direct Messages");
    await mc5({ texts: [t], status: OFF });
    fireEvent.click(screen.getByText("Edit"));
    await settle();
    await send();
    expect(alertText()).toContain("Not sent as EMCOM");
    expect(h.sendDV).not.toHaveBeenCalled();
    await mc5({ status: st(), texts: [] });
    await send();
    expect(h.sendText).toHaveBeenCalledWith(expect.objectContaining({ dst: "OE1XYZ-9", priority: 2 }));
  });

  it("an EMCOM message that is sent again in MeshCom 4 does not go out as a normal one", async () => {
    await mc5({ status: OFF });
    MsgStore.update(s => { s.msgArr = [makeMsg({ msgNr: 1, isDM: 1, fromCall: "DK5EN-1", toCall: "OE1XYZ-9", msgTXT: "[EMCOM!] need doctor" })]; });
    await open("Direct Messages");
    await press("need doctor", /AS:Resend/i);
    expect(field("text").value).toBe("need doctor");
    await send();
    expect(h.sendDV).not.toHaveBeenCalled();
    expect(alertText()).toContain("Not sent as EMCOM");
  });

  it("a text written in a group is gone after the change to the direct messages", async () => {
    MsgStore.update(s => { s.msgArr = [makeMsg({ msgNr: 1, isDM: 1, isGrpMsg: 1, grpNum: 262, fromCall: "DL1ABC-1", toCall: "262", msgTXT: "hello group" })]; });
    await open("Group 262");
    typeText("for the group only");
    await press("hello group", /AS:.*Direct/i);
    expect(field("call").value).toBe("DL1ABC-1");
    expect(field("text").value).toBe("");
  });

  it("the direct message button of the map opens the direct messages, also from a group", async () => {
    await open("Group 262");
    await act(async () => { DMfrmMapStore.update(s => { s.dmfDMfrmMap.dmCallMap = "OE1XYZ-9"; s.dmfDMfrmMap.shDMfrmMap = true; }); });
    await settle(200);
    typeText("hello");
    await send();
    expect(h.sendText).toHaveBeenCalledWith(expect.objectContaining({ dst: "OE1XYZ-9" }));
  });

  it("two taps on send in MeshCom 4 send once; what is typed meanwhile stays", async () => {
    await mc5({ status: OFF });
    await open("To All Channel");
    let done = (): void => undefined;
    h.sendDV.mockImplementation(() => new Promise<void>(r => { done = r; }));
    typeText("first");
    await send();
    await send();
    typeText("second");
    await act(async () => { done(); });
    expect(h.sendDV).toHaveBeenCalledTimes(1);
    expect(field("text").value).toBe("second");
  });

  it("an object that comes while the app is in the background is not seen, the first one on the screen scrolls into view", async () => {
    await open("Direct Messages");
    await settle(300);
    h.markSeen.mockClear(); h.scroll.mockClear();
    const o = object();
    await act(async () => { AppActiveState.update(s => { s.active = false; }); });
    await mc5({ objects: [o], lastStored: o });
    await settle(300);
    expect(h.scroll).toHaveBeenCalled();
    expect(h.markSeen).not.toHaveBeenCalled();
    await act(async () => { AppActiveState.update(s => { s.active = true; }); });
    await settle(300);
    expect(h.markSeen).toHaveBeenCalled();
  });

  it("a progress frame does not render the messages again", async () => {
    MsgStore.update(s => { s.msgArr = Array.from({ length: 50 }, (_, i) => makeMsg({ msgNr: i + 1, timestamp: i, isDM: 1, fromCall: "DL1ABC-1", toCall: "DK5EN-1" })); });
    await open("Direct Messages");
    h.bubbles.mockClear();
    await mc5({ transfers: [{ key: "1:4", direction: 1, xid: 4, peer: "DL1ABC-1", state: "in_progress", reason: 0, done: 1, total: 9, meta: null, objectId: null, endedAt: null }] });
    expect(screen.getByText(/1 of 9/)).toBeInTheDocument();
    expect(h.bubbles).not.toHaveBeenCalled();
  });

  it("the preview in the chat list shows no direction characters", async () => {
    await mc5({ objects: [object({ name: "a\u202Egpj.exe" })] });
    expect(document.body.textContent).toContain("agpj.exe");
    expect(document.body.textContent).not.toContain("\u202E");
  });
});
