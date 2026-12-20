import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { KeysContent } from "./KeysContent";
import type { KeyActions } from "./KeysContent";
import type { KeysView } from "../../mc5/keyService";
import { KeyError } from "../../mc5/keyService";
import type { KeyInfo } from "../../mc5/types";

vi.mock("./KeyFileDialog", () => ({
  KeyFileDialog: ({ mode }: { mode: string | null }) => (mode ? <div data-testid="kfd">{mode}</div> : null),
}));

const key = (call: string, n: number, over: Partial<KeyInfo> = {}): KeyInfo => ({ call, fingerprint: `00${n} 1111 2222 3333`, keyHex: `0${n}`.repeat(32), created: 1700000000, confirmed: false, revoked: false, ...over });
const own: KeyInfo = key("DK5EN-1", 9, { fingerprint: "abcd ef01 2345 6789" });
const view = (over: Partial<KeysView> = {}): KeysView => ({ ready: true, storeOk: true, own: null, unsent: false, oldValidAt: [], nextSendAt: null, known: [], ...over });

const mkActions = (): { [K in keyof KeyActions]: ReturnType<typeof vi.fn> } => ({
  retryStore: vi.fn().mockResolvedValue(undefined), createOwn: vi.fn().mockResolvedValue(undefined), replaceOwn: vi.fn().mockResolvedValue(true), sendOwn: vi.fn().mockResolvedValue(undefined),
  exportKey: vi.fn().mockResolvedValue(true), importKey: vi.fn().mockResolvedValue("stored"),
  confirm: vi.fn().mockResolvedValue(undefined), unconfirm: vi.fn().mockResolvedValue(undefined), remove: vi.fn().mockResolvedValue(undefined),
});
const setup = (v: KeysView, over: Partial<React.ComponentProps<typeof KeysContent>> = {}) => {
  const actions = mkActions();
  const r = render(<KeysContent view={v} canSign={true} focusCall={null} now={1_000_000} actions={actions as unknown as KeyActions} {...over} />);
  return { actions, ...r };
};
const btn = (n: string | RegExp) => screen.getByRole("button", { name: n }) as HTMLButtonElement;

describe("KeysContent my key", () => {
  it("shows only a loading line before ready", () => {
    setup(view({ ready: false }));
    expect(screen.getByText("Loading keys...")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("the place of the key cannot be read: no talk of a lost key, try again", async () => {
    const { actions } = setup(view({ storeOk: false }));
    expect(screen.getByText(/cannot be read at the moment/)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(btn("Try again"));
    await waitFor(() => expect(actions.retryStore).toHaveBeenCalled());
  });

  it("offers to create or import without a key", async () => {
    const { actions } = setup(view());
    expect(screen.getByText(/Receivers can check that a message comes from you/)).toBeTruthy();
    fireEvent.click(btn("Create key"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Key created."));
    expect(actions.createOwn).toHaveBeenCalledTimes(1);
    expect(btn("Import key file")).toBeTruthy();
  });

  it("shows the key in 4 groups and the date", () => {
    setup(view({ own }));
    for (const g of ["abcd", "ef01", "2345", "6789"]) expect(screen.getByText(g)).toBeTruthy();
    expect(screen.getByText("Created 2023-11-14")).toBeTruthy();
  });

  it("explains why sending is off", () => {
    const a = setup(view({ own, nextSendAt: 1_000_000 + 35 * 60000 }));
    expect(btn("Send my key by radio").disabled).toBe(true);
    expect(screen.getByText("You can send it again in 35 min.")).toBeTruthy();
    a.unmount();
    setup(view({ own }), { canSign: false });
    expect(btn("Send my key by radio").disabled).toBe(true);
    expect(screen.getByText(/not ready for MeshCom 5/)).toBeTruthy();
  });

  it("sends without a question, once, and shows the node's refusal", async () => {
    let fail: (e: unknown) => void = () => {};
    const a = setup(view({ own, unsent: true }));
    expect(screen.getByText(/do not know this key yet/)).toBeTruthy();
    a.actions.sendOwn.mockImplementation(() => new Promise((_, rej) => { fail = rej; }));
    fireEvent.click(btn("Send my key by radio")); fireEvent.click(btn("Send my key by radio"));
    expect(a.actions.sendOwn).toHaveBeenCalledTimes(1);
    expect(btn("New key").disabled).toBe(true);
    expect(btn("Export key file").disabled).toBe(true);
    await act(async () => { fail(new KeyError("too_often")); });
    expect(screen.getByRole("alert").textContent).toMatch(/sent too recently/);
    expect(btn("New key").disabled).toBe(false);
  });

  it("own key declared invalid from another device: says so, no sending and no export", () => {
    setup(view({ own: { ...own, revoked: true }, unsent: true }));
    expect(screen.getByText(/declared invalid by radio, from another device/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send my key by radio" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Export key file" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "New key" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("says where the old key is still valid", () => {
    setup(view({ own, unsent: true, oldValidAt: ["DK5EN-1", "DK5EN-9"] }));
    expect(screen.getByText("Your old key is not declared invalid yet. Send by radio once more.")).toBeTruthy();
    expect(screen.getByText(/not declared invalid yet for DK5EN-9\. Connect to the node/)).toBeTruthy();
    expect(screen.queryByText(/do not know this key yet/)).toBeNull();
  });

  it("asks before a new key", async () => {
    const { actions } = setup(view({ own }));
    fireEvent.click(btn("New key"));
    expect(actions.replaceOwn).not.toHaveBeenCalled();
    expect(screen.getByText("The old key is declared invalid by radio. Stations that confirmed it must compare the new fingerprint.")).toBeTruthy();
    fireEvent.click(btn("Cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(btn("New key"));
    fireEvent.click(btn("Make new key"));
    await waitFor(() => expect(actions.replaceOwn).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("New key made and sent."));
  });

  it("opens the file dialogs", () => {
    setup(view({ own }));
    fireEvent.click(btn("Export key file"));
    expect(screen.getByTestId("kfd").textContent).toBe("export");
  });
});

describe("KeysContent keys of others", () => {
  it("groups by callsign with the state of each key", () => {
    setup(view({ known: [key("DL1ABC", 1), key("DL1ABC", 2, { confirmed: true }), key("OE1XYZ", 3, { revoked: true })] }));
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["DL1ABC", "OE1XYZ"]);
    expect(screen.getByText("heard only")).toBeTruthy();
    expect(screen.getByText("confirmed")).toBeTruthy();
    expect(screen.getByText("declared invalid")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Confirm key .* of OE1XYZ$/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Remove key .* of OE1XYZ$/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Withdraw confirmation of DL1ABC" })).toBeTruthy();
  });

  it("confirms only after the comparison question", async () => {
    const { actions } = setup(view({ known: [key("DL1ABC", 1), key("OE1XYZ", 2)] }));
    fireEvent.click(btn(/^Confirm key 00\d .* of DL1ABC$/));
    expect(actions.confirm).not.toHaveBeenCalled();
    const q = within(screen.getByRole("dialog"));
    expect(q.getByText("Compare these 16 characters with the station by telephone or in person, not over radio.")).toBeTruthy();
    expect(q.getByText("001")).toBeTruthy();
    fireEvent.click(q.getByRole("button", { name: "They are the same" }));
    await waitFor(() => expect(actions.confirm).toHaveBeenCalledWith("DL1ABC", "001 1111 2222 3333"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Key confirmed."));
    expect(screen.getByRole("status").closest(".kc-group")?.textContent).toContain("DL1ABC"); // next to the key, the list can be long
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says that the new key takes the place of a confirmed one", () => {
    setup(view({ known: [key("DL1ABC", 1, { confirmed: true }), key("DL1ABC", 2)] }));
    fireEvent.click(btn(/^Confirm key 00\d .* of DL1ABC$/));
    expect(within(screen.getByRole("dialog")).getByText(/takes the place of the key you confirmed before/)).toBeTruthy();
  });

  it("withdraws at once and asks before removing", async () => {
    const { actions } = setup(view({ known: [key("DL1ABC", 1, { confirmed: true })] }));
    fireEvent.click(btn(/^Remove key 00\d .* of DL1ABC$/));
    expect(actions.remove).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(actions.remove).toHaveBeenCalledWith("DL1ABC", "001 1111 2222 3333"));
    fireEvent.click(btn("Withdraw confirmation of DL1ABC"));
    await waitFor(() => expect(actions.unconfirm).toHaveBeenCalledWith("DL1ABC"));
  });

  it("shows an error where it happened and locks the area while it runs", async () => {
    let fail: (e: unknown) => void = () => {};
    const a = setup(view({ known: [key("DL1ABC", 1, { confirmed: true }), key("OE1XYZ", 2, { confirmed: true })] }));
    a.actions.unconfirm.mockImplementation(() => new Promise((_, rej) => { fail = rej; }));
    fireEvent.click(btn("Withdraw confirmation of DL1ABC"));
    fireEvent.click(btn("Withdraw confirmation of DL1ABC"));
    expect(a.actions.unconfirm).toHaveBeenCalledTimes(1);
    expect((btn("Withdraw confirmation of OE1XYZ")).disabled).toBe(true);
    await act(async () => { fail(new KeyError("unknown_key")); });
    expect(screen.getByRole("alert").textContent).toMatch(/not known any more/);
    expect((btn("Withdraw confirmation of OE1XYZ")).disabled).toBe(false);
  });

  it("shows at most 50 keys, searches over 8 and shows more", () => {
    const known = Array.from({ length: 120 }, (_, i) => key(`DL${String(i).padStart(3, "0")}`, i));
    setup(view({ known }));
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(50);
    fireEvent.click(btn(/Show more/));
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(100);
    fireEvent.change(screen.getByLabelText("Search callsign"), { target: { value: "dl05" } });
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toHaveLength(10);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("has no search for a few keys", () => {
    setup(view({ known: [key("DL1ABC", 1)] }));
    expect(screen.queryByLabelText("Search callsign")).toBeNull();
  });

  it("puts the asked callsign first, scrolled into view", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    setup(view({ known: [key("DL1ABC", 1), key("OE1XYZ", 2)] }), { focusCall: "oe1xyz" });
    expect(screen.getAllByRole("heading", { level: 3 })[0].textContent).toContain("OE1XYZ");
    expect(scroll).toHaveBeenCalled();
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it("says when no key of the asked callsign is known", () => {
    setup(view({ known: [key("DL1ABC", 1)] }), { focusCall: "OE1XYZ" });
    expect(screen.getByText("No key of OE1XYZ was heard yet. Ask the station to send it.")).toBeTruthy();
  });

  it("shows a hostile callsign as plain text", () => {
    setup(view({ known: [key("<img src=x>\u202e\u0001", 1)] }));
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.textContent).not.toContain("\u202e");
    expect(document.body.textContent).not.toContain("\u0001");
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("<img src=x>");
  });
});
