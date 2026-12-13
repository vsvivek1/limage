import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readLimg } from "../src/index.js";

const REPO = join(import.meta.dirname, "..", "..", "..");
const CORPUS = join(REPO, "conformance");
const expected: Record<string, string[]> = JSON.parse(readFileSync(join(CORPUS, "expected.json"), "utf8"));
const files = Object.keys(expected);

const load = (f: string) => new Uint8Array(readFileSync(join(CORPUS, f)));

describe("conformance corpus (TypeScript reader)", () => {
  it("has files", () => expect(files.length).toBeGreaterThan(30));

  for (const f of files) {
    it(f, async () => {
      const r = await readLimg(load(f));
      const codes = r.errors.map((e) => e.code);
      if (expected[f]!.length === 0) {
        expect(codes).toEqual([]);
        expect(r.ok).toBe(true);
        expect(r.document).toBeDefined();
      } else {
        expect(r.ok).toBe(false);
        expect(codes).toContain(expected[f]![0]);
        expect(r.document).toBeUndefined();
      }
    });
  }

  it("warns about EXIF orientation", async () => {
    const r = await readLimg(load("valid/exif-orientation-warning.limg"));
    expect(r.warnings.map((w) => w.code)).toContain("W003");
  });
});

describe("cross-check: TypeScript and Python validators agree", () => {
  it("report the same error codes for every corpus file", async () => {
    const out = execFileSync(
      "python3",
      ["-I", join(REPO, "tools", "limg_validate.py"), "--json", ...files.map((f) => join(CORPUS, f))],
      { encoding: "utf8" },
    );
    const py: Record<string, string[]> = JSON.parse(out);
    const mismatches: string[] = [];
    for (const f of files) {
      const ts = [...new Set((await readLimg(load(f))).errors.map((e) => e.code))].sort();
      const p = [...new Set(py[join(CORPUS, f)]!.filter((c) => c.startsWith("E")))].sort();
      if (JSON.stringify(ts) !== JSON.stringify(p)) mismatches.push(`${f}: ts=${ts} py=${p}`);
    }
    expect(mismatches).toEqual([]);
  });
});
