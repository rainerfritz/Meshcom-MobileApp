import { fireEvent, render, screen } from "@testing-library/react";
import { TextStateRow, textReason } from "./TextStateRow";
import { reasonText } from "../../store/Mc5Store";
import type { TextEntry } from "../../mc5/types";

const entry = (o: Partial<TextEntry> = {}): TextEntry => ({
  id: 7, ref: 1, state: "waiting", reason: null, dst: "*", text: "hello", priority: 0, sign: false, at: 0, msgId: null, ...o,
});
const setup = (o: Partial<TextEntry>) => {
  const h = { onRetry: vi.fn(), onEdit: vi.fn(), onDelete: vi.fn() };
  const e = entry(o);
  const r = render(<TextStateRow entry={e} {...h} />);
  return { ...h, e, ...r };
};

describe("TextStateRow", () => {
  it("renders nothing when sent", () => {
    expect(setup({ state: "sent" }).container).toBeEmptyDOMElement();
  });
  it("waiting: spinner, no buttons", () => {
    setup({ state: "waiting" });
    expect(screen.getByText(/Sending\.\.\./)).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });
  it("not_sent: reason and three buttons", () => {
    const { onRetry, onEdit, onDelete, e } = setup({ state: "not_sent", reason: "link_lost" });
    expect(screen.getByText("Not sent: connection lost")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onRetry).toHaveBeenCalledWith(7);
    expect(onEdit).toHaveBeenCalledWith(e);
    expect(onDelete).toHaveBeenCalledWith(7);
  });
  it("not_confirmed: warning, no Edit", () => {
    const { onRetry, onDelete } = setup({ state: "not_confirmed", reason: "no_answer" });
    expect(screen.getByText("Not confirmed. It may already be on air, sending it again can send it twice.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send again" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onRetry).toHaveBeenCalledWith(7);
    expect(onDelete).toHaveBeenCalledWith(7);
  });
  it.each([["*", "To all"], ["262", "To group 262"], ["DK5EN-1", "To DK5EN-1"]])("destination %s", (dst, text) => {
    setup({ dst });
    expect(screen.getByText(text)).toBeInTheDocument();
  });
  it("shows the EMCOM badge only when set", () => {
    setup({ priority: 2 });
    expect(screen.getByText("EMCOM urgent")).toBeInTheDocument();
  });
  it("keeps HTML as text", () => {
    const { container } = setup({ text: "<b>bold</b>\nline" });
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText(/<b>bold<\/b>/)).toBeInTheDocument();
  });
});

describe("textReason", () => {
  it.each([
    ["no_answer", "the node did not answer"], ["link_lost", "connection lost"], ["app_restart", "the app was closed"],
    ["node_changed", "another node is connected"], ["too_late", "waited more than 10 minutes"],
    ["something", "unknown reason"], ["toString", "unknown reason"], [null, ""],
  ] as const)("%s", (r, t) => expect(textReason(r)).toBe(t));
  it("numeric goes through reasonText", () => {
    expect(textReason("12")).toBe(reasonText(12));
    expect(textReason("9")).toBe(reasonText(9));
  });
});
