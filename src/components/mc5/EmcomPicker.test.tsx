import { fireEvent, render, screen } from "@testing-library/react";
import { EmcomBadge, EmcomBanner, EmcomButton } from "./EmcomPicker";

type Btn = { text: string; role?: string; data?: unknown };
vi.mock("@ionic/react", async importActual => {
  const React = await import("react");
  type Props = { isOpen: boolean; buttons: Btn[]; onDidDismiss: (ev: { detail: { data?: unknown; role?: string } }) => void };
  const IonActionSheet = ({ isOpen, buttons, onDidDismiss }: Props) =>
    isOpen
      ? React.createElement("div", { "data-testid": "sheet" },
        buttons.map(b => React.createElement("button", { key: b.text, onClick: () => onDidDismiss({ detail: { data: b.data, role: b.role } }) }, b.text)))
      : null;
  return { ...(await importActual<typeof import("@ionic/react")>()), IonActionSheet };
});

describe("EmcomButton", () => {
  it("opens the sheet with three choices and marks the current one", () => {
    render(<EmcomButton priority={1} onChange={vi.fn()} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Message priority" }));
    const t = screen.getAllByRole("button").map(b => b.textContent).slice(1);
    expect(t).toEqual(["Normal", "EMCOM (selected)", "EMCOM urgent", "Cancel"]);
  });
  it.each([["Normal", 0], ["EMCOM urgent", 2]])("choosing %s reports %i", (label, p) => {
    const onChange = vi.fn();
    render(<EmcomButton priority={1} onChange={onChange} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Message priority" }));
    fireEvent.click(screen.getByText(label));
    expect(onChange).toHaveBeenCalledWith(p);
    expect(screen.queryByTestId("sheet")).toBeNull();
  });
  it("cancel changes nothing", () => {
    const onChange = vi.fn();
    render(<EmcomButton priority={0} onChange={onChange} disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Message priority" }));
    fireEvent.click(screen.getByText("Cancel"));
    expect(onChange).not.toHaveBeenCalled();
  });
  it("disabled does not open", () => {
    render(<EmcomButton priority={0} onChange={vi.fn()} disabled />);
    fireEvent.click(screen.getByRole("button", { name: "Message priority" }));
    expect(screen.queryByTestId("sheet")).toBeNull();
  });
});

describe("EmcomBanner", () => {
  it("renders nothing at 0", () => {
    const { container } = render(<EmcomBanner priority={0} target="all" onClear={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
  it.each([[1, "EMCOM to DK5EN-1"], [2, "EMCOM urgent to DK5EN-1"]] as const)("priority %i", (p, text) => {
    const onClear = vi.fn();
    render(<EmcomBanner priority={p} target="DK5EN-1" onClear={onClear} />);
    expect(screen.getByRole("status")).toHaveTextContent(text);
    fireEvent.click(screen.getByRole("button", { name: "Back to normal message" }));
    expect(onClear).toHaveBeenCalled();
  });
});

describe("EmcomBadge", () => {
  it("nothing at 0", () => {
    const { container } = render(<EmcomBadge priority={0} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("labels", () => {
    const { rerender } = render(<EmcomBadge priority={1} />);
    expect(screen.getByText("EMCOM")).toBeInTheDocument();
    rerender(<EmcomBadge priority={2} />);
    expect(screen.getByText("EMCOM urgent")).toBeInTheDocument();
  });
});
