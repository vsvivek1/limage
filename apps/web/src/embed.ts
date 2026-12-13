import { LIMG } from "@limg/viewer";
import "./pwa.js";

const src = "samples/meeting-poster.limg";
await LIMG.render(document.getElementById("embed-demo")!, src);
const list = document.getElementById("embed-links")!;
for (const l of await LIMG.getLinks(src)) {
  const li = document.createElement("li");
  li.textContent = `${l.title}: ${l.url}`;
  list.append(li);
}
