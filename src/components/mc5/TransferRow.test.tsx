import { fireEvent, render, screen } from "@testing-library/react";
import { endText, IncomingRow, TransferState } from "./TransferRow";
import { Kind, Format } from "../../mc5/types";
import { reasonText } from "../../store/Mc5Store";
import type { TransferRow } from "../../store/Mc5Store";

const row = (p: Partial<TransferRow> = {}): TransferRow => ({
  direction: 1, xid: 1, peer: "DL1ABC-1", state: "in_progress", reason: 0, done: 12, total: 56,
  meta: { kind: Kind.file, format: Format.other, size: 2500, blockLength: 40, name: "doc\u202E.txt" },
  key: "1:1", objectId: null, endedAt: null, ...p,
});

describe("TransferState", () => {
  it.each([
    ["waiting", "Waiting for the node"], ["accepted", "Looking for the station"], ["in_progress", "Receiving 12 of 56"],
  ] as const)("%s", (state, text) => {
    render(<TransferState row={row({ state })} />);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "12");
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "56");
  });
  it("Sending for direction 0", () => {
    render(<TransferState row={row({ direction: 0 })} />);
    expect(screen.getByText("Sending 12 of 56")).toBeInTheDocument();
  });
  it("an ended row shows words and no time", () => {
    render(<TransferState row={row({ direction: 0, state: "done", endedAt: 99 })} />);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

describe("endText", () => {
  it.each([
    [1, "The other station has no MeshCom 5 app connected"], [8, "No way to the station found"], [6, "Timeout"],
    [7, "Stopped"], [9, "The node does not listen for MeshCom 5"],
  ])("outgoing reason %i", (reason, text) => {
    expect(endText("failed", reason, 0)).toBe(text);
  });
  it("uses the store words otherwise", () => {
    expect(endText("refused", 2, 0)).toBe("Refused: other side busy");
    expect(endText("cancelled", 6, 1)).toBe("Cancelled: " + reasonText(6));
    expect(endText("failed", 99, 1)).toContain("Failed: ");
    expect(endText("done", 0, 0)).toBe("Delivered");
    expect(endText("waiting", 0, 0)).toBe("");
  });
});

describe("IncomingRow", () => {
  it("shows sender, kind, clean name, size and Cancel", () => {
    const onCancel = vi.fn();
    const r = row();
    const { container } = render(<IncomingRow row={r} onCancel={onCancel} />);
    expect(container.querySelector(".received-message")).toBeInTheDocument();
    expect(screen.getByText("DL1ABC-1:")).toBeInTheDocument();
    expect(screen.getByText("File")).toBeInTheDocument();
    expect(screen.getByText("doc.txt")).toBeInTheDocument();
    expect(screen.getByText("(2.5 kB)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledWith(r);
  });
  it("copes with missing meta and has no Cancel once ended", () => {
    render(<IncomingRow row={row({ meta: null, state: "failed", reason: 6, endedAt: 3 })} onCancel={vi.fn()} />);
    expect(screen.getByText("Incoming transfer")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});
