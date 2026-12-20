import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ObjectBubble, shownName } from "./ObjectBubble";
import type { ObjectBubbleProps } from "./ObjectBubble";
import { Format, Kind } from "../../mc5/types";
import type { StoredObject } from "../../mc5/types";
import type { TransferRow } from "../../store/Mc5Store";

vi.mock("./VoicePlayer", () => ({ VoicePlayer: (p: { sizeBytes: number }) => <div data-testid="voice">{p.sizeBytes}</div> }));

// Overlays are not rendered in jsdom: thin stand-ins.
vi.mock("@ionic/react", async (importActual) => {
  const React = await import("react");
  type P = Record<string, unknown> & { children?: React.ReactNode };
  const IonModal = ({ isOpen, children }: P) => (isOpen ? React.createElement("div", { "data-testid": "modal" }, children) : null);
  const IonAlert = ({ isOpen, message, buttons }: P) => isOpen
    ? React.createElement("div", { role: "alertdialog" }, message as string,
      (buttons as { text: string; handler: () => void }[]).map(b => React.createElement("button", { key: b.text, onClick: b.handler }, `alert:${b.text}`)))
    : null;
  return { ...(await importActual<typeof import("@ionic/react")>()), IonModal, IonAlert };
});

// PNG header only: enough for the magic bytes and the size
function pngBytes(w: number, h: number): Uint8Array {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  b[24] = 8; b[25] = 2;
  return b;
}

const obj = (p: Partial<StoredObject> = {}): StoredObject => ({
  id: 7, direction: 1, peer: "DL1ABC-1", ownCall: "DK5EN-1", kind: Kind.image, format: Format.png, name: "p.png",
  size: 1234, at: 1_700_000_000_000, seen: true, state: "done", reason: 0, ...p,
});
const row = (p: Partial<TransferRow> = {}): TransferRow => ({
  direction: 0, xid: 1, peer: "DL1ABC-1", state: "in_progress", reason: 0, done: 12, total: 56, meta: null,
  key: "0:1", objectId: 7, endedAt: null, ...p,
});

function setup(p: Partial<ObjectBubbleProps> = {}) {
  const props: ObjectBubbleProps = {
    object: obj(), transfer: null, load: vi.fn(async () => pngBytes(100, 50)),
    onShare: vi.fn(), onDelete: vi.fn(), onResend: vi.fn(), onCancel: vi.fn(), ...p,
  };
  return { props, ...render(<ObjectBubble {...props} />) };
}

let created: string[] = [];
let revoked: string[] = [];
beforeEach(() => {
  created = []; revoked = [];
  URL.createObjectURL = vi.fn((b: Blob) => { created.push(b.type); return `blob:x${created.length}`; });
  URL.revokeObjectURL = vi.fn((u: string) => { revoked.push(u); });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("image", () => {
  it("shows a checked image with exactly the sniffed type and revokes the URL at unmount", async () => {
    const { unmount } = setup();
    const img = await screen.findByAltText("Image from DL1ABC-1");
    expect(img).toHaveAttribute("src", "blob:x1");
    expect(created).toEqual(["image/png"]);
    unmount();
    expect(revoked).toEqual(["blob:x1"]);
  });
  it.each([
    ["text", new TextEncoder().encode("hello world, not an image at all")],
    ["svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
    ["huge png", pngBytes(60000, 60000)],
  ])("does not show %s", async (_n, data) => {
    const onShare = vi.fn();
    setup({ load: vi.fn(async () => data), onShare });
    expect(await screen.findByText("This image cannot be shown.")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
    expect(created).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(onShare).toHaveBeenCalled();
  });
  it("does not load before the bubble is near, then loads", async () => {
    let cb: (e: { isIntersecting: boolean }[]) => void = () => undefined;
    vi.stubGlobal("IntersectionObserver", class {
      constructor(c: typeof cb) { cb = c; }
      observe() { /* nothing */ }
      disconnect() { /* nothing */ }
    });
    const { props } = setup();
    await act(async () => { await Promise.resolve(); });
    expect(props.load).not.toHaveBeenCalled();
    act(() => cb([{ isIntersecting: true }]));
    await screen.findByAltText("Image from DL1ABC-1");
    expect(props.load).toHaveBeenCalledWith(7);
  });
  it("opens large on a tap", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Open image large" }));
    expect(screen.getByTestId("modal")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("modal")).toBeNull();
  });
  it("shows a failed load as not shown", async () => {
    setup({ load: vi.fn(async () => null) });
    expect(await screen.findByText("This image cannot be shown.")).toBeInTheDocument();
  });
});

describe("kinds", () => {
  it("voice uses the player", () => {
    setup({ object: obj({ kind: Kind.voice, format: Format.codec2_1200, size: 600 }) });
    expect(screen.getByTestId("voice")).toHaveTextContent("600");
  });
  it("received file warns once, own file does not", () => {
    const w = "Files from other stations can be dangerous. Share only what you expect.";
    const { unmount } = setup({ object: obj({ kind: Kind.file, format: Format.other, name: "a.pdf" }) });
    expect(screen.getAllByText(w)).toHaveLength(1);
    expect(screen.getByText("a.pdf")).toBeInTheDocument();
    unmount();
    setup({ object: obj({ kind: Kind.file, direction: 0, name: "a.pdf" }) });
    expect(screen.queryByText(w)).toBeNull();
  });
  it("removes direction characters from names, as plain text", () => {
    expect(shownName("a\u202Etxt.exe\u2066\u200e\u200f\u0007b")).toBe("atxt.exeb");
    setup({ object: obj({ kind: Kind.file, name: "<b>x</b>\u202Egpj.exe" }) });
    expect(screen.getByText("<b>x</b>gpj.exe")).toBeInTheDocument();
  });
  it("breaks long names", () => {
    setup({ object: obj({ kind: Kind.file, name: "x".repeat(300) }) });
    expect(document.querySelector(".mc5-file")).toBeInTheDocument();
  });
});

describe("states and buttons", () => {
  it("own is on the right with To:, received on the left with PEER:", () => {
    const { container, unmount } = setup({ object: obj({ direction: 0 }) });
    expect(container.querySelector(".own-message")).toBeInTheDocument();
    expect(screen.getByText("To: DL1ABC-1")).toBeInTheDocument();
    unmount();
    const r = setup();
    expect(r.container.querySelector(".received-message")).toBeInTheDocument();
    expect(screen.getByText("DL1ABC-1:")).toBeInTheDocument();
  });
  it("a running own transfer: state, Cancel, no Delete", () => {
    const { props } = setup({ object: obj({ direction: 0, state: "waiting" }), transfer: row() });
    expect(screen.getByText("Sending 12 of 56")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancel).toHaveBeenCalled();
  });
  it("waiting without a transfer", () => {
    setup({ object: obj({ direction: 0, state: "waiting" }) });
    expect(screen.getByText("Waiting")).toBeInTheDocument();
  });
  it("a delivered own object shows no end text and no Send again", () => {
    setup({ object: obj({ direction: 0 }), transfer: row({ state: "done", endedAt: 5 }) });
    expect(screen.queryByRole("button", { name: "Send again" })).toBeNull();
  });
  it("an ended transfer shows the reason and Send again", () => {
    const { props } = setup({ object: obj({ direction: 0, state: "waiting" }), transfer: row({ state: "refused", reason: 1, endedAt: 5 }) });
    expect(screen.getByText("The other station has no MeshCom 5 app connected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    expect(props.onResend).toHaveBeenCalled();
  });
  it("without a transfer the object state decides", () => {
    setup({ object: obj({ direction: 0, state: "failed", reason: 6 }) });
    expect(screen.getByText("Timeout")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send again" })).toBeInTheDocument();
  });
  it("Delete asks first", () => {
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Delete this image from this phone?");
    fireEvent.click(screen.getByRole("button", { name: "alert:No" }));
    expect(props.onDelete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "alert:Delete" }));
    expect(props.onDelete).toHaveBeenCalledTimes(1);
  });
  it("Share calls back with the object", async () => {
    const { props } = setup();
    await waitFor(() => expect(created.length).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Share" }));
    expect(props.onShare).toHaveBeenCalledWith(props.object);
  });
});
