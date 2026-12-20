import { keyErrorText, keyNoticeText, signNoticeText } from "./keyErrorText";
import { KeyError } from "./keyService";
import { KeyFileError } from "./keyFile";

describe("keyErrorText", () => {
  it("has words for every reason", () => {
    for (const r of ["not_ready", "no_store", "no_key", "not_available", "too_often", "refused", "exists", "unknown_key", "revoked", "link"] as const) {
      expect(keyErrorText(new KeyError(r))).not.toBe("This did not work. Try again.");
    }
    for (const r of ["not_a_key_file", "newer", "damaged", "wrong_password", "password_short"] as const) {
      expect(keyErrorText(new KeyFileError(r))).not.toBe("This did not work. Try again.");
    }
    expect(keyErrorText(new KeyFileError("wrong_password"))).toMatch(/password is wrong/);
  });

  it("never passes raw text on", () => {
    expect(keyErrorText(new Error("secret seed abc"))).toBe("This did not work. Try again.");
    expect(keyErrorText({ reason: "__proto__" })).toBe("This did not work. Try again.");
    expect(keyErrorText(null)).toBe("This did not work. Try again.");
  });

  it("explains the notices", () => {
    expect(signNoticeText(6, 1)).toMatch(/^1 message went out without a signature: .*busy/);
    expect(signNoticeText(9, 3)).toMatch(/^3 messages went out without a signature: .*MeshCom 4/);
    expect(signNoticeText(12, 2)).toMatch(/in some minutes/);
    expect(signNoticeText(77, 2)).toMatch(/refused/);
    expect(keyNoticeText(12)).toMatch(/3 keys per hour/);
    expect(keyNoticeText(5)).toBe("The node did not send your key.");
  });
});
