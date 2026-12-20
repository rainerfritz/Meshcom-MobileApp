import { act, fireEvent, render, screen } from "@testing-library/react";
import VoiceDialog from "./VoiceDialog";
import { Format, Kind } from "../../mc5/types";
import type { VoiceRecorderApi } from "../../audio/useVoiceRecorder";

// IonModal is an overlay that jsdom does not render; the stand-in shows its children while open.
vi.mock("@ionic/react", async (importActual) => {
  const React = await import("react");
  const IonModal = ({ isOpen, children }: { isOpen: boolean; children: React.ReactNode }) =>
    isOpen ? React.createElement("div", { "data-testid": "modal" }, children) : null;
  type InProps = { value?: string; onIonInput?: (e: { detail: { value: string } }) => void; maxlength?: number; "aria-label"?: string };
  const IonInput = (p: InProps) =>
    React.createElement("input", { value: p.value, maxLength: p.maxlength, "aria-label": p["aria-label"], onChange: (e: { target: { value: string } }) => p.onIonInput?.({ detail: { value: e.target.value } }) });
  const IonButton = ({ onClick, disabled, children }: { onClick?: () => void; disabled?: boolean; children?: React.ReactNode }) =>
    React.createElement("button", { type: "button", onClick, disabled }, children);
  return { ...(await importActual<typeof import("@ionic/react")>()), IonModal, IonInput, IonButton };
});

const hook = vi.hoisted(() => ({ api: null as unknown, unmounted: vi.fn(), pcm: vi.fn() }));
vi.mock("../../audio/useVoiceRecorder", async () => {
  const React = await import("react");
  return { useVoiceRecorder: () => { React.useEffect(() => hook.unmounted, []); return hook.api; } };
});
vi.mock("./VoicePlayer", async (importActual) => {
  const React = await import("react");
  return {
    ...(await importActual<typeof import("./VoicePlayer")>()),
    PcmPlayer: () => { React.useEffect(() => hook.pcm, []); return React.createElement("div", { "data-testid": "preview" }); },
  };
});

const base = (over: Partial<VoiceRecorderApi> = {}): VoiceRecorderApi => ({
  state: "idle", level: 0, elapsed: 0, limit: 20000, problem: null, result: null,
  start: vi.fn(), stop: vi.fn(), reset: vi.fn(), ...over,
});
const data = new Uint8Array(60);
const ready = (over: Partial<VoiceRecorderApi> = {}) =>
  base({ state: "ready", result: { data, pcm: new Int16Array(100), durationMs: 400 }, ...over });

const setup = (over: Partial<React.ComponentProps<typeof VoiceDialog>> = {}) => {
  const props = { isOpen: true, peer: "DK5EN-98", limitBytes: 3000, favCallsigns: [] as string[], onSend: vi.fn().mockResolvedValue(undefined), onClose: vi.fn(), ...over };
  return { props, ...render(<VoiceDialog {...props} />) };
};

beforeEach(() => { hook.unmounted.mockReset(); hook.pcm.mockReset(); });

describe("VoiceDialog", () => {
  it("idle: record button starts directly in the tap, shows the limit", () => {
    hook.api = base();
    setup();
    expect(screen.getByText("Up to 20 s")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Record/ }));
    expect((hook.api as VoiceRecorderApi).start).toHaveBeenCalledTimes(1);
  });

  it("starting, recording and encoding states", () => {
    hook.api = base({ state: "starting" });
    const { rerender, props } = setup();
    expect(screen.getByText("Waiting for the microphone...")).toBeTruthy();
    hook.api = base({ state: "recording", elapsed: 3000, level: 0.5 });
    rerender(<VoiceDialog {...props} />);
    expect(screen.getByText("0:03 / 0:20")).toBeTruthy();
    expect(screen.getByRole("meter")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect((hook.api as VoiceRecorderApi).stop).toHaveBeenCalled();
    hook.api = base({ state: "encoding" });
    rerender(<VoiceDialog {...props} />);
    expect(screen.getByText(/Preparing/)).toBeTruthy();
  });

  it.each([
    ["no_permission", "The microphone is not allowed. Allow it for this app in the settings of the phone."],
    ["no_microphone", "No microphone was found on this device."],
    ["busy", "The microphone is in use by another app. Close that app and try again."],
    ["not_supported", "Voice needs a newer system on this device."],
    ["interrupted", "The recording was cut short."],
    ["silent", "Nothing was heard. Check that the microphone is not covered and speak closer to it."],
    ["too_short", "The recording is too short. Record a little longer."],
    ["encode_failed", "The recording could not be converted. Try again."],
  ] as const)("failed with %s", (problem, text) => {
    hook.api = base({ state: "failed", problem });
    setup();
    expect(screen.getByText(text)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((hook.api as VoiceRecorderApi).reset).toHaveBeenCalled();
  });

  it("ready with interrupted: warns and can still send", () => {
    hook.api = ready({ problem: "interrupted" });
    setup();
    expect(screen.getByText("The recording was cut short.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByText("This is how the other station hears it.")).toBeTruthy();
    expect(screen.getByText(/60 B, about 10 s over a direct link, longer over relays/)).toBeTruthy();
    expect(screen.getByText("Keep the app open until the transfer has ended.")).toBeTruthy();
    expect(screen.getByTestId("preview")).toBeTruthy();
  });

  it("group recipient: hint and send disabled; chip fills the field", () => {
    hook.api = ready();
    setup({ peer: "*", favCallsigns: ["OE1ABC-2"] });
    expect(screen.getByText(/Voice messages cannot go to a group/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "OE1ABC-2" }));
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("send: right params, one call on a double tap, closes on success", async () => {
    hook.api = ready();
    let done: () => void = () => undefined;
    const onSend = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { props } = setup({ onSend });
    const b = screen.getByRole("button", { name: "Send" });
    fireEvent.click(b);
    fireEvent.click(b);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend).toHaveBeenCalledWith({ dest: "DK5EN-98", kind: Kind.voice, format: Format.codec2_1200, name: "voice.c2", data });
    expect((screen.getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { done(); await Promise.resolve(); });
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ reason: "not_available" }, "The node does not listen for MeshCom 5 at the moment."],
    [{ reason: "too_big" }, "This is too big for the node."],
    [new Error("socket exploded 0xdead"), "It could not be sent. Try again."],
  ])("send failure %#: plain words, stays open", async (err, text) => {
    hook.api = ready();
    const { props } = setup({ onSend: vi.fn().mockRejectedValue(err) });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); await Promise.resolve(); });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/0xdead/)).toBeNull();
    expect(props.onClose).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("close while recording resets the recorder and closes", () => {
    hook.api = base({ state: "recording" });
    const { props } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect((hook.api as VoiceRecorderApi).reset).toHaveBeenCalled();
    expect(props.onClose).toHaveBeenCalled();
  });

  it("closing the dialog unmounts the recorder hook and the preview", () => {
    hook.api = ready();
    const { rerender, props } = setup();
    rerender(<VoiceDialog {...props} isOpen={false} />);
    expect(hook.unmounted).toHaveBeenCalledTimes(1);
    expect(hook.pcm).toHaveBeenCalledTimes(1);
  });
});
