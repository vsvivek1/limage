import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseStrictJson, validateManifest } from "../src/index.js";

const EX = join(import.meta.dirname, "..", "..", "..", "spec", "examples");

describe("spec/examples manifests (shared with the Python checker)", () => {
  for (const f of readdirSync(join(EX, "valid"))) {
    it(`valid/${f}`, () => {
      const issues = validateManifest(parseStrictJson(readFileSync(join(EX, "valid", f), "utf8")));
      expect(issues.filter((i) => i.code.startsWith("E"))).toEqual([]);
    });
  }
  for (const f of readdirSync(join(EX, "invalid"))) {
    it(`invalid/${f}`, () => {
      const codes = validateManifest(parseStrictJson(readFileSync(join(EX, "invalid", f), "utf8"))).map((i) => i.code);
      expect(codes).toContain(f.split("-")[0]);
    });
  }
});
