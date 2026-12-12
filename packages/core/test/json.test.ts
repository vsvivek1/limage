import { describe, expect, it } from "vitest";
import { FatalIssue } from "../src/issues.js";
import { decodeUtf8Strict, parseStrictJson } from "../src/json.js";

const code = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof FatalIssue ? e.issue.code : "other";
  }
  return "none";
};

describe("strict JSON", () => {
  it("parses ordinary JSON like JSON.parse", () => {
    const text = '{"a":[1,-2.5e3,true,false,null,"x\\u00e9\\n"],"b":{}}';
    expect(JSON.stringify(parseStrictJson(text))).toBe(JSON.stringify(JSON.parse(text)));
  });
  it("rejects duplicate keys at any depth", () => {
    expect(code(() => parseStrictJson('{"a":1,"a":2}'))).toBe("E010");
    expect(code(() => parseStrictJson('{"x":{"a":1,"a":1}}'))).toBe("E010");
  });
  it("rejects deep nesting", () => {
    expect(code(() => parseStrictJson("[".repeat(40) + "]".repeat(40), 32))).toBe("E010");
    expect(code(() => parseStrictJson("[".repeat(10) + "]".repeat(10), 32))).toBe("none");
  });
  it("rejects lone surrogates, trailing data, comments, NaN", () => {
    for (const t of ['"\\ud800"', "{} x", "{/*c*/}", "NaN", "[1,]", "01", '{"a":1,}', "1e999"]) {
      expect(code(() => parseStrictJson(t)), t).toBe("E010");
    }
  });
  it("treats __proto__ as a plain key", () => {
    const o = parseStrictJson('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(o)).toEqual(["__proto__"]);
  });
  it("rejects BOM and invalid UTF-8", () => {
    expect(code(() => decodeUtf8Strict(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d])))).toBe("E010");
    expect(code(() => decodeUtf8Strict(new Uint8Array([0x7b, 0xff, 0x7d])))).toBe("E010");
  });
});
