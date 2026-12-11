# Mould generator

Browser tool that turns a part (STL or STEP) into a two-half injection mould for the HoliPress 38 and the Injection Mini V2.
Static site, no build step: Netlify publishes this folder as it is.

- `index.html` – the app
- `core.js` – mould geometry (parting plane, draft, inserts, sprue/runner/gate, pins, vents)
- `core3.js` – three-part mould: base plate plus two side halves, fixed pins, rails
- `cam.js` – CNC: height-map tool paths, G-code for GRBL (3018 Pro Ultra), G-code parser and cutting simulation
- `fill.js` – simplified fill preview (flow order, flow length, air traps, weld lines)
- `manifold.*` – manifold-3d geometry engine (Apache-2.0)
- `occt-import-js.*` – STEP reader, OpenCascade (LGPL-2.1)
