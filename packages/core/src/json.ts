/**
 * Strict I-JSON parser (RFC 7493) for manifest.json.
 *
 * Unlike JSON.parse it rejects duplicate object keys (different parsers
 * resolve them differently), lone surrogates, a byte-order mark and nesting
 * deeper than the configured limit.
 */
import { fatal } from "./issues.js";

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function decodeUtf8Strict(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) fatal("E010", "manifest must not start with a BOM");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fatal("E010", "manifest is not valid UTF-8");
  }
}

export function parseStrictJson(text: string, maxDepth = 32): Json {
  let i = 0;
  const err = (msg: string): never => fatal("E010", `${msg} at offset ${i}`);
  const ws = () => {
    while (i < text.length) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i++;
      else break;
    }
  };

  const str = (): string => {
    i++; // opening quote
    let out = "";
    for (;;) {
      if (i >= text.length) err("unterminated string");
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        break;
      }
      if (c < 0x20) err("control character in string");
      if (c === 0x5c) {
        const e = text[i + 1];
        i += 2;
        switch (e) {
          case '"': out += '"'; break;
          case "\\": out += "\\"; break;
          case "/": out += "/"; break;
          case "b": out += "\b"; break;
          case "f": out += "\f"; break;
          case "n": out += "\n"; break;
          case "r": out += "\r"; break;
          case "t": out += "\t"; break;
          case "u": {
            const hex = text.slice(i, i + 4);
            if (!/^[0-9A-Fa-f]{4}$/.test(hex)) err("bad \\u escape");
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
            break;
          }
          default:
            err("bad escape");
        }
      } else {
        out += text[i];
        i++;
      }
    }
    // I-JSON forbids unpaired surrogates (they can arrive via \u escapes).
    if (!out.isWellFormed()) err("unpaired surrogate in string");
    return out;
  };

  const num = (): number => {
    const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(i, i + 400));
    if (!m) err("bad number");
    i += m![0].length;
    const v = Number(m![0]);
    if (!Number.isFinite(v)) err("number out of range");
    return v;
  };

  const value = (depth: number): Json => {
    if (depth > maxDepth) err(`nesting deeper than ${maxDepth}`);
    ws();
    const c = text[i];
    if (c === "{") {
      i++;
      const obj: { [k: string]: Json } = Object.create(null);
      const keys = new Set<string>();
      ws();
      if (text[i] === "}") {
        i++;
        return obj;
      }
      for (;;) {
        ws();
        if (text[i] !== '"') err("expected object key");
        const k = str();
        if (keys.has(k)) err(`duplicate key ${JSON.stringify(k)}`);
        keys.add(k);
        ws();
        if (text[i] !== ":") err("expected ':'");
        i++;
        obj[k] = value(depth + 1);
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return obj; }
        err("expected ',' or '}'");
      }
    }
    if (c === "[") {
      i++;
      const arr: Json[] = [];
      ws();
      if (text[i] === "]") {
        i++;
        return arr;
      }
      for (;;) {
        arr.push(value(depth + 1));
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return arr; }
        err("expected ',' or ']'");
      }
    }
    if (c === '"') return str();
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) return num();
    if (text.startsWith("true", i)) { i += 4; return true; }
    if (text.startsWith("false", i)) { i += 5; return false; }
    if (text.startsWith("null", i)) { i += 4; return null; }
    return err("unexpected character");
  };

  const result = value(1);
  ws();
  if (i !== text.length) err("trailing characters after JSON value");
  return result;
}
