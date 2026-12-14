# Mould generator: handoff notes

For whoever (person or Claude session) picks this project up next. Read this before changing anything.

## What it is

A static browser app: load a part (STL, STEP, 3MF, or a saved `.mould.json` project) and it generates an injection mould for two small machines:

- **Holimaker HoliPress 38**: 90° conical nozzle seat on the sprue.
- **Sustainable Design Studio Injection Mini V2**: pneumatic.

Two mould materials: **SLA resin print** (Elegoo Saturn 4 class) or **aluminium**, machined on a **Lunyee 3018 Pro Ultra** (GRBL). The CNC tab writes G-code for it.

- Live site: Netlify project `at-mould-gen`, published from this repo's root on every push to `main`. There is no build step.
- Repo: `engineeringautoterm/mould-generator`.

## Files

| File | What it does |
|---|---|
| `index.html` | The whole UI: state `S`, the rebuild pipeline (`rebuild()` / `schedule(level)`), viewer (three.js r128 from cdnjs), CNC tab, drawings overlay, setup sheet, projects |
| `core.js` | Two-part mould geometry: orientation, parting plane, envelope split, draft, inserts (loose core pins), sprue/runner/gate (side, tunnel, direct), vents, clamp slots, dowels, back pins and strips, multi-cavity, text marks, 3MF import, mesh repair, `info.features` for drawings |
| `core3.js` | Three-part mould: base plus two side halves on rails; fixed pins |
| `fill.js` | Simplified fill preview and wall-thickness map |
| `cam.js` | Height-map tool paths, GRBL G-code (G10 L2 corner stop, one file per stage, two-sided machining), G-code parser and cut simulation |
| `drawings.js` | A3 drawing set: assembly with exploded 3D view and balloons, one sheet per piece, detail sheets for the halves, editable title block |
| `lib/` | jsPDF, svg2pdf, html2canvas and a DejaVu font subset, for "Save as PDF" (window.print is blocked inside the claude.ai viewer) |
| `manifold.*`, `occt-import-js.*` | Geometry engine (manifold-3d 3.0.0, WASM) and STEP reader |
| `samples/*.json` | Base64 STL samples (casing hook, back panel), approved for public use |

## Decisions that came from the shop floor (keep them)

- **Sprue on the parting line, never direct through a half.** A previous mould had a direct sprue and the part could not be removed once cold. Side-sprue ("vice") mode is the default.
- **Inserts are loose, hand-removable core pins** with a square key head; no slides.
- **Ejector pins:** E1710 headed pins under steel strips held by countersunk M5 screws.
  - Each strip has a hole over every pin so it can be punched out.
  - Pins that mould screw holes also act as ejectors.
  - Threads are tapped by hand: aluminium gets a 1 mm spot, SLA a Ø4.2 hole.
- **Pins go in the half the part stays in** (`holdingHalf`, the half that forms the inside); the user can override this.
- **Clamp U-slots must surround the cavity** on opposite sides. One-sided clamping makes the far side open and flash.
  - Bolt size is M5/M6/M8, chosen automatically by block size; at most 6 slots.
  - If the slots can't surround the cavity, the wall widens by 4 mm, then 8 mm, before the app gives up with a warning.
- **Vents:** a shallow land, then a deeper relief channel, placed at the last-to-fill spots.
- **Back side machining:** roughing only, and only for ejector-pin parts.
- **CNC zero:** front-left corner stop, set with `G10 L2`.

## Performance notes

Dense STEP files (over 100k triangles) used to take minutes. What fixed it:

- Split regions are built from one closed solid per face patch, not a hull per triangle.
- Through-holes are de-duplicated per opening.
- The hole test uses a rasterised mask; the ray grid is sized to the mesh.
- STEP files over 40k triangles get a **fast preview mesh** (about 0.1–0.2 mm chord) for interactive work. Downloads, G-code, drawings, the setup sheet and saved projects rebuild at full detail first (`needFull`).
- The prepared part, the feed analysis, the wall map and the split regions are cached between setting changes (`partCache`, `SPLIT_CACHE`).

## How to test changes

There is no test suite in the repo. What has been used:

- **Node scripts** that import `core.js` with `manifold.js` and build moulds for the samples, checking:
  - every half is one piece (`decompose()` with volume > 1);
  - the clamp slot count and positions;
  - pins don't intersect the halves;
  - timings.
- **Playwright** (Chromium) against `index.html`: load a sample or upload a file, wait for `#busy` to hide, read `#blockMeta` / `#pinMsg`, open the drawings, save a PDF.

## Working style the owner asked for

- Keep a **roadmap progress page** for the project and tick items off as they ship.
- Keep the UI simple despite the number of features.
- Company mould files (for example the F107 STEP files) and customer parts stay private. Do not commit them; only the two samples above are approved as public.

## Open ideas

- A lighter copy for heavy STL files and scans (the fast preview only works for STEP today).
- Run the build in a Web Worker so the page never freezes.
- Detail sheets for loose-insert pockets and the fixed base pins of 3-part moulds.
