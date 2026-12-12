# @limg/core

Reference TypeScript implementation of the [LIMG specification](../../SPECIFICATION.md).
Runs in browsers and Node 20+. No network access, no pixel decoding.

```ts
import { readLimg, writeLimg, getLinks, hitTest } from "@limg/core";

// Read and fully validate (strict ZIP profile, schema, hashes, image headers).
const result = await readLimg(bytes);          // bytes: Uint8Array
if (!result.ok) console.log(result.errors);    // [{ code: "E004", message: "..." }]
const doc = result.document!;

getLinks(doc);                                 // every openUrl link, across scenes
const scene = doc.scene("main")!;
const region = hitTest(scene.regions, 0.5, 0.85, scene.image.width, scene.image.height);

// Write: sizes, hashes, MIME types and dimensions are filled in for you.
const out = await writeLimg({
  manifest: { format: "LIMG", version: "1.0", image: { path: "image/poster.jpg", alt: "Poster" }, regions: [] },
  files: { "image/poster.jpg": jpegBytes },
});
```

`writeLimg` reads its own output back and throws `LimgWriteError` if the
result would not be a conforming file.

CLI: `npx limg-validate file.limg`

Dependencies: `fflate` (DEFLATE) and `ajv` (JSON Schema), both MIT.
