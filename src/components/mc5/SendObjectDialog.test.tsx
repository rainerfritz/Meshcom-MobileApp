import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import SendObjectDialog from "./SendObjectDialog";
import type { SendObjectDialogProps } from "./SendObjectDialog";
import { ImageError } from "../../mc5/imageSniff";
import { Format, Kind } from "../../mc5/types";
import { Mc5Error } from "../../mc5/sessionTypes";
import { TransferError } from "../../mc5/transfer";

interface Call { limit: number; signal: AbortSignal; resolve: (r: unknown) => void; reject: (e: unknown) => void }
const h = vi.hoisted(() => ({ jobs: [] as { calls: Call[]; closed: number }[] }));

vi.mock("../../mc5/image", async (importActual) => {
  const actual = await importActual<typeof import("../../mc5/image")>();
  class FakeJob {
    calls: Call[] = [];
    closed = 0;
    constructor() { h.jobs.push(this); }
    shrink(limit: number, signal: AbortSignal) {
      return new Promise((resolve, reject) => { this.calls.push({ limit, signal, resolve, reject }); });
    }
    close() { this.closed += 1; }
  }
  return { ...actual, ImageJob: FakeJob };
});

// Overlays and web components are not rendered in jsdom: thin stand-ins.
vi.mock("@ionic/react", async (importActual) => {
  const React = await import("react");
  type P = Record<string, unknown> & { children?: React.ReactNode };
  const IonModal = ({ isOpen, children }: P) => (isOpen ? React.createElement("div", { "data-testid": "modal" }, children) : null);
  const IonButton = ({ children, disabled, onClick }: P) =>
    React.createElement("button", { disabled: disabled as boolean, onClick: onClick as () => void }, children);
  const IonInput = ({ value, maxlength, onIonInput, disabled }: P) =>
    React.createElement("input", {
      "aria-label": "Recipient", value: value as string, maxLength: maxlength as number, disabled: disabled as boolean,
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => (onIonInput as (e: unknown) => void)({ detail: { value: e.target.value } }),
    });
  return { ...(await importActual<typeof import("@ionic/react")>()), IonModal, IonButton, IonInput };
});

let urlSeq = 0;
const created: string[] = [];
const revoked: string[] = [];
beforeEach(() => {
  h.jobs.length = 0; created.length = 0; revoked.length = 0; urlSeq = 0;
  URL.createObjectURL = vi.fn(() => { const u = `blob:u${++urlSeq}`; created.push(u); return u; });
  URL.revokeObjectURL = vi.fn((u: string) => { revoked.push(u); });
});

const result = (n: number, over: Record<string, unknown> = {}) => ({
  data: new Uint8Array(n), mime: "image/webp", format: Format.webp, width: 320, height: 240, quality: 50, attempts: 3, ...over,
});
const photo = (name = "holiday.heic") => new File([new Uint8Array(100)], name, { type: "image/jpeg" });

const setup = (over: Partial<SendObjectDialogProps> = {}) => {
  const props: SendObjectDialogProps = {
    isOpen: true, what: "image", file: photo(), peer: "DK5EN-98", limitBytes: 25000, favCallsigns: [],
    onSend: vi.fn().mockResolvedValue(undefined), onClose: vi.fn(), ...over,
  };
  const r = render(<SendObjectDialog {...props} />);
  return { props, ...r, rerender: (o: Partial<SendObjectDialogProps>) => r.rerender(<SendObjectDialog {...props} {...o} />) };
};
const job = () => h.jobs[h.jobs.length - 1];
const lastCall = () => job().calls[job().calls.length - 1];
const finish = async (c: Call, r: unknown) => { await act(async () => { c.resolve(r); }); };
const sendBtn = () => screen.getByRole("button", { name: /^Send|Sending/ });

describe("SendObjectDialog image", () => {
  it("prefills the peer, shrinks to Normal and shows the facts", async () => {
    setup();
    expect((screen.getByLabelText("Recipient") as HTMLInputElement).value).toBe("DK5EN-98");
    expect(lastCall().limit).toBe(10000);
    expect(screen.getByTestId("shrinking")).toBeTruthy();
    expect(sendBtn()).toHaveProperty("disabled", true);
    await finish(lastCall(), result(9000));
    expect(screen.getByAltText(/Preview/)).toHaveProperty("src", "blob:u1");
    expect(screen.getByText(/320 x 240, 9\.0 kB, about \d+ min over a direct link, longer over relays/)).toBeTruthy();
    expect(screen.getByText("Location and other photo data are removed.")).toBeTruthy();
    expect(screen.getByText("Keep the app open until the transfer has ended.")).toBeTruthy();
    expect(sendBtn()).toHaveProperty("disabled", false);
  });

  it("offers only sizes within the limit, or the limit alone", () => {
    const a = setup({ limitBytes: 12000 });
    expect(screen.queryByText(/Large/)).toBeNull();
    expect(screen.getByText(/Small/)).toBeTruthy();
    a.unmount();
    setup({ limitBytes: 3000 });
    expect(screen.queryByText(/Small/)).toBeNull();
    expect(screen.getByText(/Limit\s*3 kB/)).toBeTruthy();
    expect(lastCall().limit).toBe(3000);
  });

  it("a size change aborts the running shrink and the old result never appears", async () => {
    setup();
    const first = lastCall();
    fireEvent.click(screen.getByText(/Large/));
    expect(first.signal.aborted).toBe(true);
    const second = lastCall();
    expect(second.limit).toBe(25000);
    await finish(second, result(20000));
    await finish(first, result(9000)); // late answer of the old choice
    expect(screen.getByText(/20\.0 kB/)).toBeTruthy();
    expect(screen.queryByText(/9\.0 kB, about/)).toBeNull();
    expect(created).toHaveLength(1);
  });

  it("a late old result does not show while the new one is still running", async () => {
    setup();
    const first = lastCall();
    fireEvent.click(screen.getByText(/Small/));
    await finish(first, result(9000));
    expect(screen.queryByAltText(/Preview/)).toBeNull();
    expect(screen.getByTestId("shrinking")).toBeTruthy();
  });

  it("closes the job when the dialog closes, the file changes and on unmount", () => {
    const a = setup();
    const j1 = job();
    a.rerender({ file: photo("b.png") });
    expect(j1.closed).toBe(1);
    const j2 = job();
    expect(j2).not.toBe(j1);
    a.rerender({ isOpen: false });
    expect(j2.closed).toBe(1);
    a.rerender({ isOpen: true });
    const j3 = job();
    a.unmount();
    expect(j3.closed).toBe(1);
  });

  it("close during a shrink aborts it and shows nothing", async () => {
    const a = setup();
    const c = lastCall();
    a.rerender({ isOpen: false });
    expect(c.signal.aborted).toBe(true);
    await finish(c, result(5000));
    expect(created).toHaveLength(0);
  });

  it("revokes the object URL when replaced and at unmount", async () => {
    const a = setup();
    await finish(lastCall(), result(9000));
    fireEvent.click(screen.getByText(/Large/));
    expect(revoked).toEqual(["blob:u1"]);
    await finish(lastCall(), result(20000));
    a.unmount();
    expect(revoked).toEqual(["blob:u1", "blob:u2"]);
  });

  it("sends the shrunk bytes under the new extension, once on a double tap", async () => {
    let done!: () => void;
    const onSend = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { props } = setup({ onSend });
    const r = result(9000, { format: Format.jpeg, mime: "image/jpeg" });
    await finish(lastCall(), r);
    fireEvent.click(sendBtn());
    fireEvent.click(sendBtn());
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith({ dest: "DK5EN-98", kind: Kind.image, format: Format.jpeg, name: "holiday.jpg", data: r.data });
    expect(sendBtn()).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Close" })).toHaveProperty("disabled", true);
    await act(async () => { done(); });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("cuts a long name but keeps the extension", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    setup({ onSend, file: photo("x".repeat(80) + ".png") });
    await finish(lastCall(), result(9000));
    fireEvent.click(sendBtn());
    const name = (onSend.mock.calls[0] as [{ name: string }])[0].name;
    expect(name).toBe("x".repeat(35) + ".webp");
    expect(new TextEncoder().encode(name).length).toBe(40);
  });

  it.each([
    ["not_an_image", /This picture format is not supported on this device\. Choose a JPEG or PNG\./],
    ["too_large", /too large.*smaller size/],
    ["cannot_shrink", /could not be made small enough.*smaller size/],
    ["no_memory", /ran out of memory.*smaller size/],
  ] as const)("shows %s in plain words", async (reason, text) => {
    setup();
    await act(async () => { lastCall().reject(new ImageError(reason, "raw text")); });
    expect(screen.getByRole("alert").textContent).toMatch(text);
    expect(screen.queryByText(/raw text/)).toBeNull();
    expect(sendBtn()).toHaveProperty("disabled", true);
  });

  it("a smaller size can be taken after no_memory", async () => {
    setup();
    await act(async () => { lastCall().reject(new ImageError("no_memory", "x")); });
    fireEvent.click(screen.getByText("Use small size"));
    expect(lastCall().limit).toBe(5000);
  });

  it("aborted shows nothing", async () => {
    setup();
    await act(async () => { lastCall().reject(new ImageError("aborted", "x")); });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("SendObjectDialog recipient", () => {
  it("refuses a group and shows the hint", async () => {
    setup({ peer: "262" });
    await finish(lastCall(), result(9000));
    expect(screen.getByText("One callsign, for example DK5EN-98. Images and files cannot go to a group.")).toBeTruthy();
    expect(sendBtn()).toHaveProperty("disabled", true);
  });

  it("limits the field to 11 characters and takes a favourite chip", async () => {
    setup({ peer: "", favCallsigns: ["OE1ABC-2"] });
    expect(screen.getByLabelText("Recipient")).toHaveProperty("maxLength", 11);
    await finish(lastCall(), result(9000));
    expect(sendBtn()).toHaveProperty("disabled", true);
    fireEvent.click(screen.getByText("OE1ABC-2"));
    expect((screen.getByLabelText("Recipient") as HTMLInputElement).value).toBe("OE1ABC-2");
    expect(sendBtn()).toHaveProperty("disabled", false);
  });

  it("sends to the typed station in upper case", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    setup({ onSend, peer: "" });
    await finish(lastCall(), result(9000));
    fireEvent.change(screen.getByLabelText("Recipient"), { target: { value: "dl1abc-1" } });
    fireEvent.click(sendBtn());
    expect((onSend.mock.calls[0] as [{ dest: string }])[0].dest).toBe("DL1ABC-1");
  });
});

describe("SendObjectDialog send errors", () => {
  it.each([
    [new Mc5Error("not_available"), "The node does not listen for MeshCom 5 at the moment."],
    [new Mc5Error("feature_missing"), "The node does not support this function."],
    [new Mc5Error("too_big"), "This is too big for the node."],
    [new Mc5Error("ended"), "The transfer ended before it could start. Try again."],
    [new TransferError("busy"), "Another transfer is running. Try again when it has ended."],
    [new Error("socket exploded 0xdead"), "It could not be sent. Try again."],
  ])("stays open and shows a reason for %s", async (err, text) => {
    const onSend = vi.fn().mockRejectedValue(err);
    const { props } = setup({ onSend });
    await finish(lastCall(), result(9000));
    await act(async () => { fireEvent.click(sendBtn()); });
    expect(screen.getByRole("alert").textContent).toBe(text);
    expect(props.onClose).not.toHaveBeenCalled();
    expect(sendBtn()).toHaveProperty("disabled", false);
  });
});

describe("SendObjectDialog file", () => {
  const bin = (n: number, name = "notes.tar.gz") => new File([new Uint8Array(n).fill(7)], name);

  it("sends the bytes as they are with the name and extension kept", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    setup({ what: "file", file: bin(300), onSend, limitBytes: 1000 });
    expect(h.jobs).toHaveLength(0);
    expect(screen.getByText("The file is sent as it is.")).toBeTruthy();
    expect(screen.getByText(/notes\.tar\.gz, 300 B, about/)).toBeTruthy();
    await waitFor(() => expect(sendBtn()).toHaveProperty("disabled", false));
    await act(async () => { fireEvent.click(sendBtn()); });
    const p = (onSend.mock.calls[0] as [{ data: Uint8Array; name: string; kind: number; format: number }])[0];
    expect(p).toMatchObject({ kind: Kind.file, format: Format.other, name: "notes.tar.gz" });
    expect(p.data).toHaveLength(300);
  });

  it("refuses a file above the limit without reading it", () => {
    const f = bin(2500);
    const read = vi.spyOn(FileReader.prototype, "readAsArrayBuffer");
    setup({ what: "file", file: f, limitBytes: 1000 });
    expect(screen.getByRole("alert").textContent).toBe("This file has 2.5 kB, the limit is 1.0 kB.");
    expect(read).not.toHaveBeenCalled();
    expect(sendBtn()).toHaveProperty("disabled", true);
    read.mockRestore();
  });

  it("refuses an empty file", () => {
    setup({ what: "file", file: bin(0), limitBytes: 1000 });
    expect(screen.getByRole("alert").textContent).toMatch(/empty/);
    expect(sendBtn()).toHaveProperty("disabled", true);
  });

  it("cuts a long file name and keeps its extension", async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    setup({ what: "file", file: bin(10, "é".repeat(40) + ".pdf"), onSend, limitBytes: 1000 });
    await waitFor(() => expect(sendBtn()).toHaveProperty("disabled", false));
    await act(async () => { fireEvent.click(sendBtn()); });
    const name = (onSend.mock.calls[0] as [{ name: string }])[0].name;
    expect(name.endsWith(".pdf")).toBe(true);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(40);
  });
});
