import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readLimg } from "../src/index.js";

// Smoke fuzzing: random byte flips, truncations and insertions in valid
// files must produce a clean result (ok or errors), never an exception.
const SAMPLES = join(import.meta.dirname, "..", "..", "..", "samples");

function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
}

describe("fuzz smoke test", () => {
  for (const name of ["meeting-poster.limg", "library-scenes.limg", "map-all-shapes.limg"]) {
    it(`${name}: 400 mutations never throw`, async () => {
      const base = new Uint8Array(readFileSync(join(SAMPLES, name)));
      const rand = rng(name.length * 7919);
      for (let n = 0; n < 400; n++) {
        let b = base.slice();
        const kind = n % 3;
        if (kind === 0) {
          for (let k = 0; k < 1 + Math.floor(rand() * 4); k++) { const i = Math.floor(rand() * b.length); b[i] = b[i]! ^ (1 << Math.floor(rand() * 8)); }
        } else if (kind === 1) {
          b = b.slice(0, Math.floor(rand() * b.length));
        } else {
          const at = Math.floor(rand() * b.length);
          b = new Uint8Array([...b.subarray(0, at), Math.floor(rand() * 256), ...b.subarray(at)]);
        }
        const r = await readLimg(b);
        expect(typeof r.ok).toBe("boolean");
        if (!r.ok) expect(r.errors.length).toBeGreaterThan(0);
      }
    });
  }
});
