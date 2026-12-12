export const VIEWER_CSS = `
:host { display: block; position: relative; contain: content; }
.limg { --bg: #f5f5f4; --fg: #1c1917; --muted: #57534e; --panel: #ffffff; --line: #d6d3d1;
  --accent: #2563eb; --accent-fg: #ffffff; --hot: rgba(37, 99, 235, 0.18); --warn: #b45309;
  position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 240px;
  background: var(--bg); color: var(--fg); font: 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  overflow: hidden; outline: none; }
@media (prefers-color-scheme: dark) {
  .limg { --bg: #1c1917; --fg: #f5f5f4; --muted: #a8a29e; --panel: #292524; --line: #44403c;
    --accent: #60a5fa; --accent-fg: #0c0a09; --hot: rgba(96, 165, 250, 0.22); --warn: #fbbf24; }
}
.limg[data-theme="light"] { --bg: #f5f5f4; --fg: #1c1917; --muted: #57534e; --panel: #fff; --line: #d6d3d1; --accent: #2563eb; --accent-fg: #fff; --hot: rgba(37,99,235,.18); }
.limg[data-theme="dark"] { --bg: #1c1917; --fg: #f5f5f4; --muted: #a8a29e; --panel: #292524; --line: #44403c; --accent: #60a5fa; --accent-fg: #0c0a09; --hot: rgba(96,165,250,.22); }
.bar { display: flex; align-items: center; gap: 4px; padding: 6px 8px; background: var(--panel); border-bottom: 1px solid var(--line); min-height: 40px; box-sizing: border-box; }
.bar .title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; padding: 0 6px; }
button { font: inherit; color: inherit; background: transparent; border: 1px solid transparent; border-radius: 8px;
  min-width: 32px; height: 32px; padding: 0 8px; cursor: pointer; }
button:hover:not(:disabled) { background: var(--hot); }
button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
button:disabled { opacity: .35; cursor: default; }
button[aria-pressed="true"] { background: var(--accent); color: var(--accent-fg); }
button.primary { background: var(--accent); color: var(--accent-fg); }
.viewport { position: relative; flex: 1; overflow: hidden; touch-action: none; user-select: none; -webkit-user-select: none; }
.viewport.can-pan { cursor: grab; }
.viewport.dragging { cursor: grabbing; }
.viewport.over-region { cursor: pointer; }
.stage { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.stage img { display: block; width: 100%; height: 100%; pointer-events: none; -webkit-user-drag: none; }
.stage svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
.region { fill: transparent; stroke: transparent; stroke-width: 2; vector-effect: non-scaling-stroke; outline: none; transition: fill .15s, stroke .15s; }
.hotspots .region, .region.hover, .region:focus, .pulse .region { fill: var(--hot); stroke: var(--region-color, var(--accent)); }
.region:focus { stroke-width: 3; }
.pulse .region { animation: pulse 1.6s ease-out 1 forwards; }
@keyframes pulse { 0% { fill-opacity: 1; stroke-opacity: 1; } 70% { fill-opacity: 1; stroke-opacity: 1; } 100% { fill-opacity: 0; stroke-opacity: 0; } }
.tooltip { position: absolute; z-index: 3; max-width: 260px; padding: 6px 10px; border-radius: 8px; background: var(--fg); color: var(--bg);
  font-size: 13px; pointer-events: none; transform: translate(-50%, calc(-100% - 12px)); white-space: pre-wrap; }
.tooltip[hidden] { display: none; }
.scene-info { padding: 8px 12px; background: var(--panel); border-top: 1px solid var(--line); color: var(--muted); max-height: 30%; overflow: auto; white-space: pre-wrap; }
.scene-info[hidden] { display: none; }
.sheet-backdrop { position: absolute; inset: 0; z-index: 5; background: rgba(0,0,0,.35); display: flex; align-items: flex-end; justify-content: center; }
.sheet-backdrop[hidden] { display: none; }
.sheet { width: min(480px, 100%); box-sizing: border-box; margin: 12px; padding: 16px; border-radius: 14px; background: var(--panel); color: var(--fg); box-shadow: 0 10px 30px rgba(0,0,0,.25); }
.sheet h2 { margin: 0 0 8px; font-size: 16px; }
.sheet .label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .04em; margin-top: 10px; }
.sheet .dest { word-break: break-all; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; margin-top: 2px; }
.sheet .dest b { font-weight: 700; }
.sheet .warn { color: var(--warn); margin-top: 8px; }
.sheet .desc { white-space: pre-wrap; margin-top: 4px; }
.sheet .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
.error { padding: 24px; color: var(--fg); }
.error code { font-family: ui-monospace, monospace; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;
