import { describe, it, expect } from "vitest";
import { isPinRejectDrop, pinRejectText, PIN_REJECT_WINDOW_MS } from "./PinReject";

describe("isPinRejectDrop", () => {
  const hello = 1_000_000;

  it("is a PIN reject when the node drops the link right after the hello without sending anything", () => {
    expect(isPinRejectDrop(hello, false, hello + 380)).toBe(true);
    expect(isPinRejectDrop(hello, false, hello + PIN_REJECT_WINDOW_MS)).toBe(true);
  });

  it("is no PIN reject once the node sent a frame", () => {
    expect(isPinRejectDrop(hello, true, hello + 380)).toBe(false);
  });

  it("is no PIN reject when the link drops later or no hello was sent", () => {
    expect(isPinRejectDrop(hello, false, hello + PIN_REJECT_WINDOW_MS + 1)).toBe(false);
    expect(isPinRejectDrop(null, false, hello)).toBe(false);
    expect(isPinRejectDrop(hello, false, hello - 1)).toBe(false);
  });
});

describe("pinRejectText", () => {
  it("asks to check a stored PIN or to enter one", () => {
    expect(pinRejectText(true)).toContain("stored PIN");
    expect(pinRejectText(false)).toContain("enter the PIN");
  });
});
