import "./pwa.js";
import { startCreator } from "./creator/app.js";

const model = startCreator(document.getElementById("app")!);
// Exposed for end-to-end tests and debugging.
(window as unknown as { limgEditor: unknown }).limgEditor = model;
