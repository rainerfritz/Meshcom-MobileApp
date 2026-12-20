import { fireEvent, render, screen } from "@testing-library/react";
import { ProofMarkView } from "./ProofMark";
import type { ShownMark } from "../../mc5/types";

const mark = (over: Partial<ShownMark> = {}): ShownMark => ({ call: "DK5EN-1", state: "signed_unknown", old: false, ...over });
const view = (p: Partial<React.ComponentProps<typeof ProofMarkView>> = {}) =>
  render(<ProofMarkView mark={mark()} showUnsigned={true} onOpen={() => {}} {...p} />);

describe("ProofMarkView", () => {
  it("says not signed only when asked", () => {
    const a = view({ mark: null });
    expect(screen.getByText("not signed")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    a.unmount();
    const b = view({ mark: null, showUnsigned: false });
    expect(b.container.textContent).toBe("");
    b.unmount();
    const c = view({ mark: mark({ state: "not_signed" }), showUnsigned: false });
    expect(c.container.textContent).toBe("");
  });

  it("shows each state in words", () => {
    const words: [Partial<ShownMark>, string][] = [
      [{ state: "signed_unknown" }, "signed, key not confirmed"],
      [{ state: "confirmed" }, "signed and confirmed"],
      [{ state: "wrong_key" }, "wrong key"],
    ];
    for (const [m, w] of words) {
      const r = view({ mark: mark(m) });
      expect(screen.getByRole("button").getAttribute("aria-label")).toContain(w);
      expect(r.container.textContent).toContain(w);
      r.unmount();
    }
  });

  it("explains wrong key and old", () => {
    const a = view({ mark: mark({ state: "wrong_key" }) });
    expect(screen.getByText("The signature does not come from the key you confirmed for this station, or the key was declared invalid.")).toBeTruthy();
    a.unmount();
    view({ mark: mark({ old: true }) });
    expect(screen.getByText("signed, old")).toBeTruthy();
    expect(screen.queryByText("signed and confirmed")).toBeNull();
    expect(screen.getByText(/repeated recording/)).toBeTruthy();
  });

  it("opens the key of a received message", () => {
    const onOpen = vi.fn();
    view({ onOpen });
    fireEvent.click(screen.getByRole("button"));
    expect(onOpen).toHaveBeenCalledWith("DK5EN-1");
  });

  it("is plain text for an own message", () => {
    const r = view({ mark: mark({ state: "signed" }) });
    expect(screen.queryByRole("button")).toBeNull();
    expect(r.container.textContent).toBe("signed");
  });

  it("shows a hostile callsign as text without control and direction characters", () => {
    view({ mark: mark({ call: "<img src=x onerror=1>\u202eAB\u0007" }) });
    const label = screen.getByRole("button").getAttribute("aria-label") ?? "";
    expect(label).toContain("<img src=x onerror=1>AB");
    expect(label).not.toContain("\u202e");
    expect(label).not.toContain("\u0007");
    expect(document.querySelector("img")).toBeNull();
  });
});
