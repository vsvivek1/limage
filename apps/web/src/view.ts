import { LIMG, type LimgViewer } from "@limg/viewer";
import { exportMenu } from "./export-menu.js";
import "./pwa.js";

const host = document.getElementById("viewer")!;
const placeholder = document.getElementById("placeholder")!;
const input = document.getElementById("open-file") as HTMLInputElement;
const fileName = document.getElementById("file-name")!;
let viewer: LimgViewer | null = null;

async function show(source: File | string, name: string) {
  viewer?.destroy();
  viewer = null;
  placeholder.hidden = true;
  host.hidden = false;
  fileName.textContent = name;
  document.title = `${name} — LIMG`;
  try {
    viewer = await LIMG.render(host, source);
  } catch (e) {
    host.textContent = `Could not open ${name}: ${(e as Error).message}`;
  }
  slot.replaceChildren();
  if (viewer) {
    const v = viewer;
    slot.append(exportMenu(async () => v.doc, () => v.currentScene, say));
    host.focus();
  }
}

const slot = document.getElementById("export-slot")!;
const statusEl = document.getElementById("status")!;
function say(msg: string, kind?: "error") {
  statusEl.textContent = msg;
  statusEl.className = "view-status" + (kind ? " " + kind : "");
}

input.addEventListener("change", () => {
  const f = input.files?.[0];
  if (f) void show(f, f.name);
  input.value = "";
});

const drop = document.getElementById("drop")!;
drop.addEventListener("dragover", (e) => e.preventDefault());
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) void show(f, f.name);
});

// ?src= loads a file from this site or an https URL, only because the link asked for it.
const src = new URLSearchParams(location.search).get("src");
if (src) {
  const url = new URL(src, location.href);
  if (url.origin === location.origin || url.protocol === "https:") void show(url.href, decodeURIComponent(url.pathname.split("/").pop() ?? "file"));
}
