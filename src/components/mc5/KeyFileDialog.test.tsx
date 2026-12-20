import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { KeyFileDialog } from "./KeyFileDialog";
import type { KeyFileDialogProps } from "./KeyFileDialog";
import { KEY_FILE_MAX_BYTES, KeyFileError } from "../../mc5/keyFile";

vi.mock("../../mc5/keyFile", async (importActual) => {
  const actual = await importActual<typeof import("../../mc5/keyFile")>();
  return {
    ...actual,
    readKeyFileHead: (text: string) => {
      if (text !== "GOOD") throw new actual.KeyFileError("not_a_key_file");
      return { call: "DK5EN-1", created: 1700000000, fingerprint: "aaaa bbbb cccc dddd" };
    },
  };
});

vi.mock("@ionic/react", async (importActual) => {
  const React = await import("react");
  type P = Record<string, unknown> & { children?: React.ReactNode };
  const IonModal = ({ isOpen, children }: P) => (isOpen ? React.createElement("div", { "data-testid": "modal" }, children) : null);
  const IonButton = ({ children, disabled, onClick }: P) =>
    React.createElement("button", { disabled: disabled as boolean, onClick: onClick as () => void }, children);
  return { ...(await importActual<typeof import("@ionic/react")>()), IonModal, IonButton };
});

const GOOD_PW = "correct horse battery";
const keyFile = (text = "GOOD", size?: number) => {
  const f = new File([text], "k.json");
  if (size !== undefined) Object.defineProperty(f, "size", { value: size });
  return f;
};

function setup(over: Partial<KeyFileDialogProps> = {}) {
  const actions = { exportKey: vi.fn().mockResolvedValue(true), importKey: vi.fn().mockResolvedValue("stored") };
  const props: KeyFileDialogProps = { mode: "import", file: keyFile(), hasOwn: false, nodeCall: "DK5EN-1", actions, onClose: vi.fn(), ...over };
  const r = render(<KeyFileDialog {...props} />);
  return { props, actions, ...r, again: (o: Partial<KeyFileDialogProps>) => r.rerender(<KeyFileDialog {...props} {...o} />) };
}
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const pw = () => screen.getByLabelText("Password") as HTMLInputElement;

describe("KeyFileDialog export", () => {
  const open = (o: Partial<KeyFileDialogProps> = {}) => setup({ mode: "export", file: null, ...o });

  it("warns and needs a long password typed twice", () => {
    const { actions } = open();
    expect(screen.getByText(/Whoever has this file and the password can sign in your name/)).toBeTruthy();
    const btn = screen.getByRole("button", { name: "Export key file" }) as HTMLButtonElement;
    type("Password", "short");
    type("Password again", "short");
    expect(screen.getByRole("alert").textContent).toMatch(/at least 12/);
    expect(btn.disabled).toBe(true);
    type("Password", GOOD_PW);
    type("Password again", GOOD_PW + "x");
    expect(screen.getByRole("alert").textContent).toMatch(/not the same/);
    expect(btn.disabled).toBe(true);
    type("Password again", GOOD_PW);
    expect(btn.disabled).toBe(false);
    expect(pw().autocomplete).toBe("new-password");
    expect(pw().type).toBe("password");
    fireEvent.click(screen.getByLabelText("Show password"));
    expect(pw().type).toBe("text");
    expect(actions.exportKey).not.toHaveBeenCalled();
  });

  it("exports once, says so and takes no second tap", async () => {
    let finish: (saved: boolean) => void = () => {};
    const exportKey = vi.fn(() => new Promise<boolean>((r) => { finish = r; }));
    open({ actions: { exportKey, importKey: vi.fn() } });
    type("Password", GOOD_PW); type("Password again", GOOD_PW);
    const btn = screen.getByRole("button", { name: "Export key file" });
    fireEvent.click(btn); fireEvent.click(btn);
    expect(exportKey).toHaveBeenCalledTimes(1);
    expect(exportKey).toHaveBeenCalledWith(GOOD_PW);
    await act(async () => { finish(true); });
    expect(screen.getByRole("status").textContent).toMatch(/key file is ready/);
    expect(document.body.innerHTML).not.toContain(GOOD_PW);
  });

  it("share sheet closed without saving: says that there is no file", async () => {
    open({ actions: { exportKey: vi.fn().mockResolvedValue(false), importKey: vi.fn() } });
    type("Password", GOOD_PW); type("Password again", GOOD_PW);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Export key file" })); });
    expect(document.body.textContent).toContain("The key file was not saved.");
    expect(document.body.textContent).not.toContain("key file is ready");
  });

  it("shows a failure in words without the password and clears the fields", async () => {
    const exportKey = vi.fn().mockRejectedValue(new Error(`boom ${GOOD_PW}`));
    open({ actions: { exportKey, importKey: vi.fn() } });
    type("Password", GOOD_PW); type("Password again", GOOD_PW);
    fireEvent.click(screen.getByRole("button", { name: "Export key file" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("This did not work. Try again."));
    expect(pw().value).toBe("");
  });
});

describe("KeyFileDialog import", () => {
  it("refuses a big file before reading it", async () => {
    const f = keyFile("GOOD", KEY_FILE_MAX_BYTES + 1);
    const spy = vi.spyOn(FileReader.prototype, "readAsText");
    setup({ file: f });
    expect((await screen.findByRole("alert")).textContent).toMatch(/too big/);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("says a file that is no key file", async () => {
    setup({ file: keyFile("nope") });
    expect((await screen.findByRole("alert")).textContent).toBe("This is not a MeshCom key file.");
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("shows the head, asks the password and imports", async () => {
    const { actions } = setup();
    expect(await screen.findByText("DK5EN-1")).toBeTruthy();
    expect(screen.getByText("aaaa")).toBeTruthy();
    expect(screen.getByText(/checked only with the password/)).toBeTruthy();
    expect(screen.getByText("Created 2023-11-14")).toBeTruthy();
    expect(pw().autocomplete).toBe("off");
    const btn = screen.getByRole("button", { name: "Import key file" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    type("Password", "x");
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("The key was imported."));
    expect(actions.importKey).toHaveBeenCalledWith("GOOD", "x", false);
  });

  it("says when the key is already there", async () => {
    const importKey = vi.fn().mockResolvedValue("same");
    setup({ actions: { exportKey: vi.fn(), importKey } });
    await screen.findByText("DK5EN-1");
    type("Password", "x");
    fireEvent.click(screen.getByRole("button", { name: "Import key file" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("This key is already on this phone."));
  });

  it.each(["DK5EN-98", "DK5EN", ""])("no warning for the same station with another SSID, or without a node (%s)", async (nodeCall) => {
    setup({ nodeCall });
    await screen.findByText("These data are checked only with the password.");
    expect(screen.queryByText(/your node is/)).toBeNull();
  });

  it("warns when the callsign differs from the node", async () => {
    setup({ nodeCall: "DL1ABC-2" });
    expect((await screen.findByText(/This key is for DK5EN-1, your node is DL1ABC-2/)).textContent).toBeTruthy();
  });

  it("needs the replace box when a key exists", async () => {
    const { actions } = setup({ hasOwn: true });
    await screen.findByText("DK5EN-1");
    type("Password", "x");
    const btn = screen.getByRole("button", { name: "Import key file" }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText(/declared invalid by radio/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Replace my present key"));
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    await waitFor(() => expect(actions.importKey).toHaveBeenCalledWith("GOOD", "x", true));
  });

  it("shows a wrong password in words and clears it", async () => {
    const importKey = vi.fn().mockRejectedValue(new KeyFileError("wrong_password"));
    setup({ actions: { exportKey: vi.fn(), importKey } });
    await screen.findByText("DK5EN-1");
    type("Password", "secret-pass-123");
    fireEvent.click(screen.getByRole("button", { name: "Import key file" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/password is wrong/));
    expect(pw().value).toBe("");
    expect(document.body.innerHTML).not.toContain("secret-pass-123");
  });

  it("does not close while it runs, and drops a late result after closing", async () => {
    let finish: (v: "stored") => void = () => {};
    const importKey = vi.fn(() => new Promise<"stored">((r) => { finish = r; }));
    const { props, again } = setup({ actions: { exportKey: vi.fn(), importKey } });
    await screen.findByText("DK5EN-1");
    type("Password", "x");
    fireEvent.click(screen.getByRole("button", { name: "Import key file" }));
    fireEvent.keyDown(pw(), { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();
    again({ mode: null, file: null });
    await act(async () => { finish("stored"); });
    expect(screen.queryByRole("status")).toBeNull();
    again({ mode: "import", file: keyFile() });
    await screen.findByText("DK5EN-1");
    expect(screen.queryByRole("status")).toBeNull();
    expect(pw().value).toBe("");
  });

  it("closes on Escape when idle", async () => {
    const { props } = setup();
    await screen.findByText("DK5EN-1");
    fireEvent.keyDown(pw(), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows a hostile callsign as text", async () => {
    setup({ nodeCall: "<b>x</b>\u202e" });
    await screen.findByText("DK5EN-1");
    expect(document.querySelector("b")).toBeNull();
    expect(document.body.textContent).not.toContain("\u202e");
  });
});
