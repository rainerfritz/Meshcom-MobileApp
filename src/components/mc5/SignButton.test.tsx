import { fireEvent, render, screen } from "@testing-library/react";
import { SignButton } from "./SignButton";

const setup = (p: Partial<React.ComponentProps<typeof SignButton>> = {}) => {
  const props = { on: false, hasKey: true, onChange: vi.fn(), onSetup: vi.fn(), ...p };
  render(<SignButton {...props} />);
  return { props, btn: screen.getByRole("button", { name: "Sign messages" }) };
};

describe("SignButton", () => {
  it("toggles with a key", () => {
    const { props, btn } = setup();
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(props.onChange).toHaveBeenCalledWith(true);
    expect(props.onSetup).not.toHaveBeenCalled();
  });

  it("switches off when on", () => {
    const { props, btn } = setup({ on: true });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(btn);
    expect(props.onChange).toHaveBeenCalledWith(false);
  });

  it("without a key opens the setup and never looks on", () => {
    const { props, btn } = setup({ on: true, hasKey: false });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(props.onSetup).toHaveBeenCalledTimes(1);
    expect(props.onChange).not.toHaveBeenCalled();
  });

  it("does nothing when disabled", () => {
    const { props, btn } = setup({ disabled: true });
    fireEvent.click(btn);
    expect(props.onChange).not.toHaveBeenCalled();
  });
});
