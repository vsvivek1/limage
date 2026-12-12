# LIMG — Security Model

Status: Milestone 1 draft · Date: 2026-12-11

## Reporting a vulnerability

Until a dedicated address exists, report vulnerabilities through GitHub's
private vulnerability reporting on this repository ("Security" tab →
"Report a vulnerability"). Please do not open public issues for security
problems.

---

## 1. Principles

1. **Every LIMG file is untrusted input**, whatever its source, signature or
   extension.
2. **Data, never code.** The format has no scripting, no markup and no
   styling language. Nothing inside a container is ever executed.
3. **Reject, don't repair.** Readers refuse files that break the container
   profile or schema instead of guessing. Lenient parsing is how parser
   differentials become exploits.
4. **Validate before you allocate.** Check sizes and counts from headers
   before decompressing or decoding anything.
5. **No network on open.** Opening, previewing or thumbnailing a file causes
   zero network requests.
6. **Explicit user intent** for every outward action (opening a URL, calling,
   emailing, playing remote media).
7. **Defence in depth across implementations:** the same checks in every
   SDK, proven by the shared conformance corpus.

## 2. Threat model

### 2.1 Assets

- The user's device and files (code execution, file overwrite).
- The user's privacy (IP address, read receipts, tracking).
- The user's trust (deceptive links, spoofed authorship).
- Availability of the viewer and of services that process LIMG files
  (servers, email gateways, thumbnailers).

### 2.2 Attackers

- A sender who crafts a malicious `.limg` and gets the victim to open it
  (email, chat, download).
- An intermediary who modifies a file in transit.
- An attacker targeting a **server** that validates, converts or thumbnails
  uploaded LIMG files.

### 2.3 Out of scope

- A compromised operating system or viewer binary.
- Safety of the destination website after the user chooses to open a link.

## 3. Threats and controls

| # | Threat | Control | Spec ref |
|---|---|---|---|
| T1 | **Path traversal** ("zip slip"): `../../x`, absolute paths, drive letters, backslashes | Strict ASCII path grammar; no `.`/`..` segments; readers never extract to disk using entry names; if extraction is needed, write to a fresh temp directory using generated names | SPEC §4.3 |
| T2 | **Case-collision / overwrite** (`A.png` vs `a.png`) | Names unique case-insensitively | SPEC §4.3 |
| T3 | **ZIP bombs** (high ratio, overlapping entries, nested ZIP) | Limits on entries, per-entry and total uncompressed size, ratio ≤ 100:1; overlapping entries forbidden; decompressors stop at declared size; nested archives never opened | SPEC §4.1, §10 |
| T4 | **ZIP parser differentials** (local vs central header, duplicate names, prefixed/trailing data, multiple EOCD, data descriptors, ZIP64 quirks) | Strict LIMG ZIP Profile; readers reject any mismatch; conformance corpus includes each known differential class | SPEC §4.1 |
| T5 | **JSON differentials** (duplicate keys, huge numbers, deep nesting, invalid UTF-8) | I-JSON; duplicate keys rejected; depth ≤ 32; manifest ≤ 1 MiB | SPEC §5.1 |
| T6 | **Image decoder exploits** (malformed JPEG/PNG/WebP) | Only three raster types; sniff content matches `mime`; check header dimensions against limits before decoding; use maintained platform decoders; decode off the UI thread (isolate/worker); keep decoders patched | SPEC §5.3, §10.2 |
| T7 | **Decompression-of-pixels bomb** (e.g. 60000×60000 PNG) | ≤ 100 MP and ≤ 65535 per side, checked from the header first | SPEC §10.1 |
| T8 | **Script injection** via SVG/HTML assets | SVG, HTML, JS and other scriptable types forbidden as image or icon; `other` assets never rendered | SPEC §5.3, §10.2 |
| T9 | **Malicious URL schemes** (`javascript:`, `data:`, `file:`, `intent:`, custom app schemes) | Scheme allowlist `https`, `http`, `mailto`, `tel`; everything else rejected | SPEC §8.2 |
| T10 | **Deceptive links** (title says "bank.com", URL goes elsewhere; IDN homographs; userinfo tricks `https://bank.com@evil.example`) | Confirmation sheet always shows the real URL with host emphasised and IDN hosts in Punycode; userinfo forbidden; region title is never shown as if it were the destination | SPEC §8.1–8.2 |
| T11 | **Automatic or hidden activation** (tiny full-screen invisible region, auto-open on load) | Actions only on explicit activation; never on open/hover/focus/timer; "show hotspots" mode reveals every region; optional warning when one region covers most of the image | SPEC §8.1 |
| T12 | **Privacy leaks** (remote images, tracking pixels, prefetching, DNS lookups) | No network on open; no remote assets in core 1.0; remote media (`limg.media`) loaded only after activation; viewers must not prefetch link targets or favicons | SPEC §8.1 |
| T13 | **Metadata leaks** (GPS in EXIF, author names) | Editor offers "strip location and personal metadata" on import, on by default for EXIF GPS | — |
| T14 | **Tampering** (modified image or links in transit) | Per-entry SHA-256 in manifest; CRC check; optional signature over manifest bytes | SPEC §5, §9.3 |
| T15 | **Spoofed authorship** | `metadata.author` is unverified text and must be presented as such; only a valid signature from a trusted key may be shown as verified | §7 below |
| T16 | **Resource exhaustion in hit testing / rendering** (100k-point polygons, deep paths) | Point/command limits; hit testing in O(n) per region with bounds pre-check | SPEC §10.1 |
| T17 | **Export injection** (titles or URLs breaking out of generated HTML/SVG/PDF) | Exporters escape all text for the target context; HTML export sets a restrictive CSP (`default-src 'none'; img-src data:; style-src 'unsafe-inline'`) and contains no script unless the user opts into the interactive JS viewer; PDF export emits only `/URI` actions, never JavaScript or Launch actions | — |
| T18 | **Polyglot files** (a file that is both a valid JPEG and a valid LIMG) | File must start with the ZIP local header and the `mimetype` entry; no prefixed/trailing data | SPEC §4.1–4.2 |
| T20 | **Many/huge scenes** exhausting memory or decode time | ≤ 256 scenes, ≤ 100 MP per image, ≤ 500 MP in total, ≤ 10000 regions per file; lazy decoding with a bounded cache | SPEC §6A, §10 |
| T21 | **Navigation loops / history growth** (scene cycles) | Cycles are allowed but every step needs a user action; no automatic navigation; history stack capped (≤ 100) | SPEC §6A.3 |
| T22 | **Scene used to disguise a link** (a scene titled like a trusted site, then an `openUrl`) | Scene titles never replace the URL in the confirmation sheet; same URL rules on every scene | SPEC §8.1 |
| T19 | **Denial of service on servers** | All limits are configurable downward; validators are streaming and bounded in memory; time limits recommended for server-side processing | SPEC §10 |

## 4. Safe link launching

Interactive readers MUST:

1. Re-validate the URL at activation time (scheme allowlist, length, no
   userinfo) using a WHATWG-compliant URL parser.
2. Show a confirmation sheet with: region title (labelled as "Label"), the
   full URL, the host in bold (Punycode for IDN), and the scheme type
   (web / email / phone).
3. Launch via the platform's external handler only (Android `Intent` with
   `ACTION_VIEW` and `CATEGORY_BROWSABLE`; `url_launcher` with
   `LaunchMode.externalApplication`; `window.open(url, "_blank",
   "noopener,noreferrer")` in browsers). Never inside an embedded web view
   that shares the viewer's privileges.
4. Never pass URLs through a shell or command line.

## 5. Implementation checklist (for every SDK)

- [ ] Parse the central directory first; validate profile and limits before
      decompressing.
- [ ] Bounded inflate: stop at declared size; reject if output differs.
- [ ] Compare local and central headers for each entry.
- [ ] Reject duplicate and case-colliding names.
- [ ] Manifest: size cap, UTF-8 check, duplicate-key rejection, depth cap,
      schema validation, semantic validation.
- [ ] Verify `bytes` and `sha256` for every referenced entry before use.
- [ ] Sniff image type; read header dimensions; enforce pixel limit.
- [ ] Decode images off the UI thread.
- [ ] URL policy at load time **and** at activation time.
- [ ] No network access during open.
- [ ] Fuzz the reader (container + JSON) in CI; corpus seeded from the
      conformance suite and ZipDiff-style cases.

## 6. Handling corrupt files

- Viewers show a clear message with the validator error code (e.g.
  "This file is damaged (E006: checksum mismatch)").
- A "show image only" recovery path MAY be offered when the container and
  image are valid but the manifest fails semantic checks; links are then
  disabled entirely.
- Never partially apply an invalid manifest.

## 7. Digital signatures (design direction, not in 1.0 core)

- **What is signed:** the exact bytes of `manifest.json`. Because the manifest
  lists every other entry with its SHA-256 and size, this covers the whole
  package without depending on ZIP-level structure (which is how signed-JAR
  attacks work).
- **Format:** detached JWS (RFC 7515) with `EdDSA` (Ed25519) or `ES256`,
  stored at `META-INF/signature.jws`, with the signer's certificate chain or
  key id in the JWS header.
- **Trust:** a valid signature only proves the file was not changed since a
  given key signed it. It says nothing about who owns the key unless the
  viewer has a trust policy (pinned keys, a CA, or C2PA trust lists). The UI
  must distinguish "signed by an unknown key" from "verified publisher".
- **C2PA alternative:** C2PA Content Credentials are an established
  provenance standard for images. Before finalising `limg.signature`,
  evaluate whether a C2PA manifest (stored at `META-INF/c2pa.c2pa` or
  embedded in the primary image) can replace a custom scheme.

## 8. Residual risks

- Users can still be persuaded to click a legitimate-looking link to a
  phishing site. The confirmation sheet reduces but does not remove this.
- Image decoders remain the largest native attack surface; LIMG can only
  limit and isolate them.
- Third-party implementations may skip checks; the conformance suite and a
  public "known bad files" corpus are the main countermeasures.
