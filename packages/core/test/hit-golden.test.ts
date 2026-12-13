/**
 * Shared hit-testing golden data: for every valid corpus file and scene, the
 * region hit at each point of a 41×41 grid. Other implementations (the Dart
 * package) must reproduce it exactly. Regenerate with UPDATE_GOLDEN=1.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hitTest, readLimg } from "../src/index.js";

const REPO = join(import.meta.dirname, "..", "..", "..");
const GOLDEN = join(REPO, "conformance", "hit-golden.json");
const N = 41;

async function compute(): Promise<Record<string, Record<string, (string | null)[]>>> {
  const expected: Record<string, string[]> = JSON.parse(readFileSync(join(REPO, "conformance", "expected.json"), "utf8"));
  const out: Record<string, Record<string, (string | null)[]>> = {};
  for (const f of Object.keys(expected).filter((k) => k.startsWith("valid/")).sort()) {
    const doc = (await readLimg(new Uint8Array(readFileSync(join(REPO, "conformance", f))))).document!;
    out[f] = {};
    for (const s of doc.scenes) {
      const row: (string | null)[] = [];
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        row.push(hitTest(s.regions, i / (N - 1), j / (N - 1), s.image.width, s.image.height)?.id ?? null);
      }
      out[f][s.id] = row;
    }
  }
  return out;
}

it("hit testing matches conformance/hit-golden.json", async () => {
  const got = await compute();
  if (process.env.UPDATE_GOLDEN || !existsSync(GOLDEN)) writeFileSync(GOLDEN, JSON.stringify(got) + "\n");
  expect(got).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
});
