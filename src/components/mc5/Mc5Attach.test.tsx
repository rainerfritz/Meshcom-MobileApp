import { fireEvent, render, screen } from "@testing-library/react";
import { Mc5Attach } from "./Mc5Attach";
import type { Mc5Status } from "../../mc5/types";

// the sheet as plain buttons, the dialogs as their props
vi.mock("@ionic/react", async (importActual) => ({
  ...(await importActual<typeof import("@ionic/react")>()),
  IonActionSheet: ({ isOpen, buttons }: { isOpen: boolean; buttons: { text: string; handler?: () => void }[] }) =>
    isOpen ? <div>{buttons.map((b) => <button key={b.text} onClick={b.handler}>{b.text}</button>)}</div> : null,
}));
vi.mock("./SendObjectDialog", () => ({
  default: (p: { isOpen: boolean; what: string; file: File | null; peer: string; limitBytes: number }) =>
    p.isOpen ? <p>{`${p.what} ${p.file?.name} ${p.peer} ${p.limitBytes}`}</p> : null,
}));
vi.mock("./VoiceDialog", () => ({
  default: (p: { isOpen: boolean; peer: string; limitBytes: number }) => (p.isOpen ? <p>{`voice ${p.peer} ${p.limitBytes}`}</p> : null),
}));

const status = (over: Partial<Mc5Status> = {}): Mc5Status => ({
  available: true, listen: 5, features: 31, blockLength: 100, textMax: 700, imageLimit: 25_000, voiceLimit: 9_000, fileLimit: 20_000, call: "DK5EN-1", ...over,
});
const show = (s: Mc5Status) => render(<Mc5Attach status={s} getPeer={() => "DL1ABC-2"} favCallsigns={[]} onSend={vi.fn()} />);
const plus = () => screen.queryByRole("button", { name: /Send photo/ });
const choose = (id: string, name: string) => fireEvent.change(screen.getByTestId(id), { target: { files: [new File(["x"], name)] } });

describe("Mc5Attach", () => {
  it("is not there in mode 4 and without any of the three functions", () => {
    const a = show(status({ available: false }));
    expect(plus()).toBeNull();
    a.unmount();
    show(status({ features: 3 }));
    expect(plus()).toBeNull();
  });

  it("offers only what the node supports", () => {
    show(status({ features: 8 }));
    fireEvent.click(plus() as HTMLElement);
    expect(screen.getByText("Voice message")).toBeInTheDocument();
    for (const other of ["Take photo", "Picture", "File"]) expect(screen.queryByText(other)).toBeNull();
  });

  it.each([["Take photo", "pick-camera"], ["Picture", "pick-picture"], ["File", "pick-file"]])("%s opens its chooser during the tap", (text, id) => {
    show(status());
    const click = vi.spyOn(screen.getByTestId(id), "click").mockImplementation(() => undefined);
    fireEvent.click(plus() as HTMLElement);
    fireEvent.click(screen.getByText(text));
    expect(click).toHaveBeenCalledTimes(1);
  });

  it("hands file, recipient and the limit of the kind to the dialog", () => {
    show(status());
    fireEvent.click(plus() as HTMLElement);
    choose("pick-picture", "a.jpg");
    expect(screen.getByText("image a.jpg DL1ABC-2 25000")).toBeInTheDocument();
    choose("pick-file", "b.pdf");
    expect(screen.getByText("file b.pdf DL1ABC-2 20000")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Voice message"));
    expect(screen.getByText("voice DL1ABC-2 9000")).toBeInTheDocument();
  });

  it("an open dialog stays when the node leaves MeshCom 5, with the limits it was opened with", () => {
    const { rerender } = show(status());
    fireEvent.click(plus() as HTMLElement);
    choose("pick-picture", "a.jpg");
    rerender(<Mc5Attach status={status({ available: false, imageLimit: 0 })} getPeer={() => ""} favCallsigns={[]} onSend={vi.fn()} />);
    expect(screen.getByText("image a.jpg DL1ABC-2 25000")).toBeInTheDocument();
    expect(plus()).toBeNull();
  });
});
