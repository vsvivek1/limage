#!/usr/bin/env node
/** limg-validate FILE.limg [...] — prints issues; exit 1 if any file has errors. */
import { readFile } from "node:fs/promises";
import { readLimg } from "./reader.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: limg-validate FILE.limg [...]");
  process.exit(2);
}
let failed = false;
for (const f of files) {
  const r = await readLimg(new Uint8Array(await readFile(f)));
  failed ||= !r.ok;
  console.log(`${f}: ${r.ok ? "valid" : "INVALID"}`);
  for (const i of r.issues) console.log(`  ${i.code} ${i.message}`);
}
process.exit(failed ? 1 : 0);
