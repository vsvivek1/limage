import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const SAMPLES = r("../../samples");

/** Serve and bundle the repository's sample .limg files under /samples/. */
function samples(): Plugin {
  return {
    name: "limg-samples",
    configureServer(server) {
      server.middlewares.use("/samples", (req, res, next) => {
        const name = (req.url ?? "").replace(/^\//, "").split("?")[0]!;
        if (!/^[a-z0-9-]+\.limg$/.test(name)) return next();
        res.setHeader("Content-Type", "application/vnd.limg");
        res.end(readFileSync(`${SAMPLES}/${name}`));
      });
    },
    generateBundle() {
      for (const f of readdirSync(SAMPLES).filter((n) => n.endsWith(".limg"))) {
        this.emitFile({ type: "asset", fileName: `samples/${f}`, source: readFileSync(`${SAMPLES}/${f}`) });
      }
    },
  };
}

/** After build, list every output file so the service worker can precache the app. */
function precache(): Plugin {
  let outDir = "";
  return {
    name: "limg-precache",
    configResolved(c) {
      outDir = c.build.outDir.startsWith("/") ? c.build.outDir : join(c.root, c.build.outDir);
    },
    writeBundle() {
      const files: string[] = [];
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (!["sw.js", "precache.json"].includes(e.name)) files.push("./" + relative(outDir, p).split("\\").join("/"));
        }
      };
      walk(outDir);
      writeFileSync(join(outDir, "precache.json"), JSON.stringify(["./", ...files.sort()], null, 1));
    },
  };
}

export default defineConfig({
  base: "./",
  resolve: {
    alias: {
      "@limg/core": r("../../packages/core/src/index.ts"),
      "@limg/viewer": r("../../packages/viewer/src/index.ts"),
      "@limg/export": r("../../packages/export/src/index.ts"),
    },
  },
  build: {
    target: "es2022",
    rollupOptions: {
      input: { index: r("index.html"), view: r("view.html"), create: r("create.html"), embed: r("embed.html") },
    },
  },
  plugins: [samples(), precache()],
  test: { environment: "happy-dom", include: ["src/**/*.test.ts"] },
});
