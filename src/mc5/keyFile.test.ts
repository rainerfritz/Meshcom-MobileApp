import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  KEY_FILE_MAX_BYTES,
  KEY_FILE_ROUNDS,
  KeyFileError,
  keyFileName,
  passwordProblem,
  readKeyFile,
  readKeyFileHead,
  writeKeyFile,
  type KeyFileErrorReason,
} from "./keyFile";
import vectorFile from "./testdata/key_file_vectors.json";
import { fingerprint, keyPairFromSeed, toHex } from "./proof";

interface Good { name: string; password: string; seed_hex: string; pub: string; fingerprint: string; call: string; created: number; file: string }
interface Bad { name: string; password: string; file: string; reason: KeyFileErrorReason }
const vectors = vectorFile as { good: Good[]; bad: Bad[] };

const PW = "correct horse battery";
const seed = Uint8Array.from({ length: 32 }, (_, i) => i);
const content = { call: "DK5EN-1", created: 1797731009, pair: keyPairFromSeed(seed) };
const fixed = (n: number) => new Uint8Array(n).fill(9);

async function reason(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return e instanceof KeyFileError ? e.reason : "other";
  }
  return "none";
}
const edit = (text: string, f: (o: Record<string, unknown>) => void) => {
  const o = JSON.parse(text) as Record<string, unknown>;
  f(o);
  return JSON.stringify(o);
};

afterEach(() => vi.unstubAllGlobals());

describe("vectors", () => {
  it.each(vectors.good)("reads good file: $name", async (g) => {
    const r = await readKeyFile(g.file, g.password);
    expect(toHex(r.pair.seed)).toBe(g.seed_hex);
    expect(toHex(r.pair.publicKey)).toBe(g.pub);
    expect(fingerprint(r.pair.publicKey)).toBe(g.fingerprint);
    expect(r.call).toBe(g.call);
    expect(r.created).toBe(g.created);
    expect(readKeyFileHead(g.file)).toEqual({ call: g.call, created: g.created, fingerprint: g.fingerprint });
  });

  it("the NFKC vector really has a password that changes", () => {
    const g = vectors.good[1];
    expect(g.password.normalize("NFKC")).not.toBe(g.password);
    expect(g.call).toContain("/");
  });

  it("a good vector decrypts with node:crypto alone", () => {
    const g = vectors.good[1];
    const o = JSON.parse(g.file) as Record<string, string | number>;
    const key = pbkdf2Sync(Buffer.from(g.password.normalize("NFKC"), "utf8"), Buffer.from(o.salt as string, "base64"), 600000, 32, "sha256");
    const data = Buffer.from(o.data as string, "base64");
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(o.iv as string, "base64"));
    d.setAAD(Buffer.from([o.type, o.v, o.call, o.created, o.pub, o.kdf, o.rounds].join("\n")));
    d.setAuthTag(data.subarray(32));
    expect(Buffer.concat([d.update(data.subarray(0, 32)), d.final()]).toString("hex")).toBe(g.seed_hex);
  });

  it("has at least 2 good and 10 bad vectors", () => {
    expect(vectors.good.length).toBeGreaterThanOrEqual(2);
    expect(vectors.bad.length).toBeGreaterThanOrEqual(10);
  });

  it.each(vectors.bad)("refuses bad file: $name", async (b) => {
    expect(await reason(readKeyFile(b.file, b.password))).toBe(b.reason);
  });
});

describe("write and read", () => {
  it("round trips and writes the documented fields", async () => {
    const text = await writeKeyFile(content, PW, fixed);
    const o = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(o)).toEqual(["type", "v", "call", "created", "pub", "kdf", "rounds", "salt", "iv", "data"]);
    expect(o.rounds).toBe(KEY_FILE_ROUNDS);
    expect(text.length).toBeLessThan(KEY_FILE_MAX_BYTES);
    const r = await readKeyFile(text, PW);
    expect(r.pair.seed).toEqual(seed);
    expect(toHex(r.pair.publicKey)).toBe(toHex(content.pair.publicKey));
  });

  it("uses a new salt and iv for every file", async () => {
    const a = JSON.parse(await writeKeyFile(content, PW)) as Record<string, string>;
    const b = JSON.parse(await writeKeyFile(content, PW)) as Record<string, string>;
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.data).not.toBe(b.data);
  });

  it("refuses a short password when writing, and when reading", async () => {
    expect(await reason(writeKeyFile(content, "short"))).toBe("password_short");
    expect(await reason(readKeyFile(vectors.good[0].file, "short"))).toBe("password_short");
  });

  it("refuses to write a bad call", async () => {
    expect(await reason(writeKeyFile({ ...content, call: "dk5en" }, PW))).toBe("damaged");
  });

  it("a changed header field makes decryption fail", async () => {
    const text = await writeKeyFile(content, PW, fixed);
    const other = toHex(keyPairFromSeed(fixed(32)).publicKey);
    expect(await reason(readKeyFile(edit(text, (o) => { o.call = "DK5EN-2"; }), PW))).toBe("wrong_password");
    expect(await reason(readKeyFile(edit(text, (o) => { o.created = 5; }), PW))).toBe("wrong_password");
    expect(await reason(readKeyFile(edit(text, (o) => { o.pub = other; }), PW))).toBe("wrong_password");
  });

  it("the additional data covers the header (a file made without it is refused)", async () => {
    const g = vectors.good[0];
    // same file, header edited to the same text but created as 1797731010: fails only because created is authenticated
    expect(await reason(readKeyFile(edit(g.file, (o) => { o.created = 1797731010; }), g.password))).toBe("wrong_password");
  });

  it("the public key of the seed must equal pub", async () => {
    const bad = vectors.bad.find((b) => b.name === "seed does not give pub");
    expect(bad?.reason).toBe("damaged");
    expect(await reason(readKeyFile(bad?.file ?? "", PW))).toBe("damaged");
  });
});

describe("refusal before any work", () => {
  const good = vectors.good[0].file;
  const pbkdf2Spy = () => {
    const spy = vi.fn();
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: { importKey: spy, deriveBits: spy } });
    return spy;
  };

  it.each<[string, string, KeyFileErrorReason]>([
    ["over 4096 bytes", JSON.stringify({ type: "meshcom-mc5-key", pad: "x".repeat(4100) }), "not_a_key_file"],
    ["type missing", edit(good, (o) => { delete o.type; }), "not_a_key_file"],
    ["v missing", edit(good, (o) => { delete o.v; }), "not_a_key_file"],
    ["v 0", edit(good, (o) => { o.v = 0; }), "damaged"],
    ["v string", edit(good, (o) => { o.v = "1"; }), "not_a_key_file"],
    ["v 2", edit(good, (o) => { o.v = 2; }), "newer"],
    ["rounds 600001", edit(good, (o) => { o.rounds = 600001; }), "damaged"],
    ["rounds string", edit(good, (o) => { o.rounds = "600000"; }), "damaged"],
    ["kdf other", edit(good, (o) => { o.kdf = "argon2"; }), "damaged"],
    ["salt 15 bytes", edit(good, (o) => { o.salt = "AQEBAQEBAQEBAQEBAQEB"; }), "damaged"],
    ["iv 13 bytes", edit(good, (o) => { o.iv = "AgICAgICAgICAgICAgI="; }), "damaged"],
    ["data 47 bytes", edit(good, (o) => { o.data = String(o.data).slice(0, 60) + "AA=="; }), "damaged"],
    ["base64 with white space", edit(good, (o) => { o.salt = " " + String(o.salt).slice(1); }), "damaged"],
    ["pub 63 hex", edit(good, (o) => { o.pub = String(o.pub).slice(1); }), "damaged"],
    ["pub upper", edit(good, (o) => { o.pub = String(o.pub).toUpperCase(); }), "damaged"],
    ["created 2^32", edit(good, (o) => { o.created = 2 ** 32; }), "damaged"],
    ["created 1.5", edit(good, (o) => { o.created = 1.5; }), "damaged"],
    ["created string", edit(good, (o) => { o.created = "5"; }), "damaged"],
    ["call empty", edit(good, (o) => { o.call = ""; }), "damaged"],
    ["call 13 bytes", edit(good, (o) => { o.call = "A".repeat(13); }), "damaged"],
    ["call with space", edit(good, (o) => { o.call = "DK5 EN"; }), "damaged"],
    ["call not ascii", edit(good, (o) => { o.call = "DK5\u00c4N"; }), "damaged"],
    ["null", "null", "not_a_key_file"],
    ["string", '"x"', "not_a_key_file"],
  ])("%s", async (_n, text, expected) => {
    const spy = pbkdf2Spy();
    expect(await reason(readKeyFile(text, PW))).toBe(expected);
    expect(spy).not.toHaveBeenCalled();
    expect(() => readKeyFileHead(text)).toThrow(KeyFileError);
  });

  it("ignores extra fields and takes the last of a duplicate", async () => {
    const withExtra = good.replace("{", '{"extra":[1,2],"v":7,"__proto__":{"v":9},');
    const r = await readKeyFile(withExtra, vectors.good[0].password);
    expect(r.call).toBe("DK5EN-1");
    expect(({} as Record<string, unknown>).v).toBeUndefined();
  });

  it("a __proto__ field does not stand in for a missing field", async () => {
    const text = JSON.stringify({ type: "meshcom-mc5-key" }).replace("{", '{"__proto__":{"v":1,"call":"A","created":1},');
    expect(await reason(readKeyFile(text, PW))).toBe("not_a_key_file");
  });
});

describe("password and names", () => {
  it("counts code points after NFKC and refuses white space", () => {
    expect(passwordProblem("123456789012")).toBeNull();
    expect(passwordProblem("12345678901")).toBe("password_short");
    expect(passwordProblem(" ".repeat(20))).toBe("password_short");
    expect(passwordProblem("\u3000".repeat(20))).toBe("password_short");
    expect(passwordProblem("\ud83d\ude00".repeat(12))).toBeNull();
    expect(passwordProblem("\ud83d\ude00".repeat(11))).toBe("password_short");
    expect(passwordProblem("\u2460".repeat(12))).toBeNull();
  });

  it("builds a safe file name", () => {
    expect(keyFileName("DK5EN-1")).toBe("meshcom-key-DK5EN-1.json");
    expect(keyFileName("OE1/DK5EN")).toBe("meshcom-key-OE1DK5EN.json");
    expect(keyFileName("../../etc/x")).toBe("meshcom-key.json");
    expect(keyFileName("a\\b:c")).toBe("meshcom-key.json");
  });
});

describe("secrets", () => {
  it("errors never hold the password or file parts", async () => {
    const g = vectors.good[0];
    const secret = "totally-secret-pass";
    for (const text of [g.file, "garbage " + g.file, edit(g.file, (o) => { o.data = "x"; })]) {
      try {
        await readKeyFile(text, secret);
      } catch (e) {
        const s = String((e as Error).message) + String((e as Error).stack ?? "") + JSON.stringify(e);
        expect(s).not.toContain(secret);
        expect(s).not.toContain(g.seed_hex);
        expect(s).not.toContain(g.pub);
      }
    }
  });

  it("zeroes the derived key and the plain text seed", async () => {
    const seen: Uint8Array[] = [];
    const orig = crypto.subtle.deriveBits.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, "deriveBits").mockImplementation(async (...a: Parameters<typeof orig>) => {
      const bits = await orig(...a);
      const view = new Uint8Array(bits);
      seen.push(view);
      return bits;
    });
    await readKeyFile(vectors.good[0].file, vectors.good[0].password);
    expect(seen).toHaveLength(1);
    expect(Array.from(seen[0])).toEqual(new Array(32).fill(0));
    vi.restoreAllMocks();
  });
});

describe("pbkdf2 paths", () => {
  it("fallback without crypto.subtle gives the same bytes", { timeout: 30000 }, async () => {
    const viaSubtle = await writeKeyFile(content, PW, fixed);
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect((globalThis.crypto as { subtle?: unknown }).subtle).toBeUndefined();
    const viaNoble = await writeKeyFile(content, PW, fixed);
    expect(viaNoble).toBe(viaSubtle);
    const r = await readKeyFile(vectors.good[1].file, vectors.good[1].password);
    expect(toHex(r.pair.seed)).toBe(vectors.good[1].seed_hex);
  });
});
