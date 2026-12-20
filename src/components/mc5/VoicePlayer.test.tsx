import { act, fireEvent, render, screen } from "@testing-library/react";
import { VoicePlayer, PcmPlayer } from "./VoicePlayer";
import { Format } from "../../mc5/types";

const mocks = vi.hoisted(() => ({ playPcm8k: vi.fn(), decodeVoice: vi.fn() }));
vi.mock("../../audio/player", () => mocks);

interface Call { pcm: Promise<Int16Array>; cb: { onTime?: (t: number) => void; onEnd: () => void }; stop: ReturnType<typeof vi.fn>; resolve: (v: unknown) => void; reject: (e: Error) => void }
let calls: Call[] = [];

beforeEach(() => {
  calls = [];
  mocks.decodeVoice.mockReset().mockResolvedValue(new Int16Array(10));
  mocks.playPcm8k.mockReset().mockImplementation((pcm: Promise<Int16Array>, cb: Call["cb"]) => {
    const stop = vi.fn(() => { cb.onEnd(); });
    return new Promise((resolve, reject) => { calls.push({ pcm, cb, stop, resolve: () => { resolve({ stop, duration: 1 }); }, reject }); });
  });
});

const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const bytes = new Uint8Array(12 * 6); // 12 frames = 480 ms... use 300 frames below for 12 s
const load = () => Promise.resolve(new Uint8Array(300 * 6));

describe("VoicePlayer", () => {
  it("shows the duration from the size and a 44 px button", () => {
    render(<VoicePlayer load={load} sizeBytes={300 * 6} format={Format.codec2_1200} />);
    expect(screen.getByText("0:00 / 0:12")).toBeTruthy();
    const b = screen.getByRole("button", { name: "Play voice message" });
    expect(b.className).toContain("vp-btn");
  });

  it("calls playPcm8k in the same tick as the tap, with a promise", () => {
    render(<VoicePlayer load={load} sizeBytes={bytes.length} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button", { name: "Play voice message" }));
    expect(mocks.playPcm8k).toHaveBeenCalledTimes(1);
    expect(mocks.playPcm8k.mock.calls[0][0]).toBeInstanceOf(Promise);
  });

  it("a second tap while loading does not start two", () => {
    render(<VoicePlayer load={load} sizeBytes={bytes.length} format={Format.codec2_1200} />);
    const b = screen.getByRole("button");
    fireEvent.click(b);
    fireEvent.click(b);
    expect(mocks.playPcm8k).toHaveBeenCalledTimes(1);
  });

  it("plays, shows the time, stops on tap, and ends once", async () => {
    render(<VoicePlayer load={load} sizeBytes={300 * 6} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    calls[0].resolve(null);
    await flush();
    act(() => { calls[0].cb.onTime?.(7.4); });
    expect(screen.getByText("0:07 / 0:12")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(calls[0].stop).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Play voice message" })).toBeTruthy();
    expect(screen.getByText("0:00 / 0:12")).toBeTruthy();
  });

  it("another player taking over ends this one", async () => {
    render(<VoicePlayer load={load} sizeBytes={300 * 6} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    calls[0].resolve(null);
    await flush();
    act(() => { calls[0].cb.onEnd(); });
    expect(screen.getByRole("button", { name: "Play voice message" })).toBeTruthy();
  });

  it("unmount stops a running playback", async () => {
    const { unmount } = render(<VoicePlayer load={load} sizeBytes={300 * 6} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    calls[0].resolve(null);
    await flush();
    unmount();
    expect(calls[0].stop).toHaveBeenCalledTimes(1);
  });

  it("unmount while loading stops it once it starts", async () => {
    const { unmount } = render(<VoicePlayer load={load} sizeBytes={300 * 6} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    unmount();
    calls[0].resolve(null);
    await flush();
    expect(calls[0].stop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["load gives null", () => Promise.resolve(null), 12],
    ["load rejects", () => Promise.reject(new Error("x")), 12],
  ])("%s: cannot be played", async (_n, l, size) => {
    render(<VoicePlayer load={l} sizeBytes={size} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    const pcm = mocks.playPcm8k.mock.calls[0][0] as Promise<Int16Array>;
    calls[0].reject(new Error("pcm"));
    await expect(pcm).rejects.toBeTruthy();
    await flush();
    expect(screen.getByText("This voice message cannot be played.")).toBeTruthy();
  });

  it("decode error shows the message", async () => {
    mocks.decodeVoice.mockRejectedValue(new RangeError("bad"));
    render(<VoicePlayer load={load} sizeBytes={12} format={Format.codec2_1200} />);
    fireEvent.click(screen.getByRole("button"));
    const pcm = mocks.playPcm8k.mock.calls[0][0] as Promise<Int16Array>;
    await expect(pcm).rejects.toBeTruthy();
    calls[0].reject(new Error("pcm"));
    await flush();
    expect(screen.getByText("This voice message cannot be played.")).toBeTruthy();
  });

  it("wrong size: message, no playback", () => {
    render(<VoicePlayer load={load} sizeBytes={7} format={Format.codec2_1200} />);
    expect(screen.getByText("This voice message cannot be played.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("other format: not supported, no button", () => {
    render(<VoicePlayer load={load} sizeBytes={12} format={Format.opus} />);
    expect(screen.getByText("This voice format is not supported.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("PcmPlayer", () => {
  it("plays the given PCM from the tap", () => {
    const pcm = new Int16Array(8000);
    render(<PcmPlayer pcm={pcm} durationMs={1000} />);
    expect(screen.getByText("0:00 / 0:01")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Play voice message" }));
    expect(mocks.playPcm8k).toHaveBeenCalledTimes(1);
  });
});
