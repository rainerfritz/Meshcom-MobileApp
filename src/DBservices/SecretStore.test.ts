import { describe, it, expect, vi } from "vitest";
import { migrateSecrets } from "./SecretStore";

describe("migrateSecrets", () => {
  it("clears the plaintext only after the store reads the value back", async () => {
    const store = new Map<string, string>();
    const cleared: string[] = [];
    const n = await migrateSecrets(
      [{ id: "10.0.0.32", value: "pw1" }, { id: "10.0.0.106", value: "pw2" }],
      async (id, v) => { store.set(id, v); return true; },
      async (id) => store.get(id) ?? null,
      async (id) => { cleared.push(id); },
    );
    expect(n).toBe(2);
    expect(cleared).toEqual(["10.0.0.32", "10.0.0.106"]);
  });

  it("keeps the plaintext when the store fails or reads back something else", async () => {
    const clear = vi.fn(async () => {});
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => false, async () => "x", clear)).toBe(0);
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => true, async () => null, clear)).toBe(0);
    expect(await migrateSecrets([{ id: "a", value: "x" }], async () => true, async () => "y", clear)).toBe(0);
    expect(clear).not.toHaveBeenCalled();
  });

  it("skips empty values", async () => {
    const put = vi.fn(async () => true);
    expect(await migrateSecrets([{ id: "a", value: "" }], put, async () => "", async () => {})).toBe(0);
    expect(put).not.toHaveBeenCalled();
  });
});
