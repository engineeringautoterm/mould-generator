// CNC for mould pieces on a 3018-class GRBL router: height-map toolpaths, G-code writer,
// G-code parser and a height-map cutting simulation to check the result.
// Stock frame: X right, Y back, Z up; zero at the top front-left corner of the block; Z0 = top face.

export const MACHINE_3018 = { name: 'Lunyee 3018 Pro Ultra', travel: [300, 180, 78], maxFeed: 2000, rapid: 1500, rpm: 12000, smax: 1000 };
export const TOOLS_DEFAULT = [
  { id: 1, name: '3.175 mm flat, 1 flute', type: 'flat', d: 3.175, rpm: 12000, feed: 400, plunge: 80, stepdown: 0.25, stepover: 1.2, reach: 12 },
  { id: 2, name: '3 mm ball', type: 'ball', d: 3, rpm: 12000, feed: 450, plunge: 80, stepdown: 0.2, stepover: 0.4, reach: 9 },
  { id: 3, name: '2 mm ball', type: 'ball', d: 2, rpm: 12000, feed: 350, plunge: 60, stepdown: 0.15, stepover: 0.3, reach: 6 },
  { id: 4, name: '1 mm ball', type: 'ball', d: 1, rpm: 12000, feed: 250, plunge: 40, stepdown: 0.08, stepover: 0.15, reach: 3 }];

// ---------- height map of a piece, cavity face up ----------
export function heightMap(mesh, res) {
  const { vert: v, tri: t } = mesh; let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < v.length; i += 3) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); z0 = Math.min(z0, v[i + 2]); z1 = Math.max(z1, v[i + 2]); }
  const W = x1 - x0, D = y1 - y0, Hs = z1 - z0;
  if (!res) res = Math.max(0.1, Math.sqrt(W * D / 1.2e6));
  const nx = Math.floor(W / res + 1e-6) + 1, ny = Math.floor(D / res + 1e-6) + 1, H = new Float32Array(nx * ny).fill(-Infinity);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ax = v[a] - x0, ay = v[a + 1] - y0, bx = v[b] - x0, by = v[b + 1] - y0, cx = v[c] - x0, cy = v[c + 1] - y0;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(det) < 1e-12) continue;
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx, cx) / res)), i1 = Math.min(nx - 1, Math.ceil(Math.max(ax, bx, cx) / res));
    const j0 = Math.max(0, Math.floor(Math.min(ay, by, cy) / res)), j1 = Math.min(ny - 1, Math.ceil(Math.max(ay, by, cy) / res));
    const az = v[a + 2] - z1, bz = v[b + 2] - z1, cz = v[c + 2] - z1;
    for (let j = j0; j <= j1; j++) { const py = j * res; for (let ii = i0; ii <= i1; ii++) {
      const px = ii * res, l0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det, l1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det, l2 = 1 - l0 - l1;
      if (l0 < -1e-6 || l1 < -1e-6 || l2 < -1e-6) continue;
      const z = l0 * az + l1 * bz + l2 * cz, k = ii + j * nx; if (z > H[k]) H[k] = z; } }
  }
  // through holes (no surface under them): not machined from the top; drilled separately
  const through = new Uint8Array(H.length);
  for (let k = 0; k < H.length; k++) if (!(H[k] > -Hs + 0.05)) { through[k] = 1; H[k] = 0; }
  const seen = new Uint8Array(H.length), holes = [];
  for (let k = 0; k < H.length; k++) { if (!through[k] || seen[k]) continue; let n = 0, sx = 0, sy = 0; const st = [k]; seen[k] = 1;
    while (st.length) { const q = st.pop(), i = q % nx, j = (q / nx) | 0; n++; sx += i; sy += j; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue; const u = ii + jj * nx; if (through[u] && !seen[u]) { seen[u] = 1; st.push(u); } } }
    if (n * res * res > 0.2) holes.push({ x: sx / n * res, y: sy / n * res, d: 2 * Math.sqrt(n * res * res / Math.PI) }); }
  return { H, nx, ny, res, W, D, depth: Hs, x0, y0, top: z1, through, holes };
}

// place a piece height map on the real block: centred in X/Y, any extra height faced off the top (dz).
// Outside the piece, edge features (vents, open slots) run on out to the block edge.
// through: 'skip' leaves through holes for drilling; 'half' cuts them half way from each side (double-sided).
export function onStock(hm, stock, o = {}) {
  const W = stock.W ?? hm.W, D = stock.D ?? hm.D, Hb = stock.H ?? hm.depth, res = hm.res;
  if (W < hm.W - 0.05 || D < hm.D - 0.05 || Hb < hm.depth - 0.05) throw new Error(`Block too small: this half needs at least ${hm.W.toFixed(1)} x ${hm.D.toFixed(1)} x ${hm.depth.toFixed(1)} mm.`);
  const dz = o.face === false ? 0 : Math.max(0, Hb - hm.depth), ox = Math.max(0, (W - hm.W) / 2), oy = Math.max(0, (D - hm.D) / 2);
  const nx = Math.floor(W / res + 1e-6) + 1, ny = Math.floor(D / res + 1e-6) + 1, H = new Float32Array(nx * ny), through = new Uint8Array(nx * ny);
  const half = -(hm.depth / 2 + 0.3);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const si = Math.min(hm.nx - 1, Math.max(0, Math.round((i * res - ox) / res))), sj = Math.min(hm.ny - 1, Math.max(0, Math.round((j * res - oy) / res))), sk = si + sj * hm.nx, k = i + j * nx;
    let h = hm.H[sk]; if (hm.through[sk]) { through[k] = 1; h = o.through === 'half' ? half : 0; }
    H[k] = h - dz;
  }
  const holes = hm.holes.filter(h => o.through !== 'half' || h.d < (o.minD ?? 3.5)).map(h => ({ ...h, x: h.x + ox, y: h.y + oy }));
  return { ...hm, H, nx, ny, W, D, depth: Hb, dz, ox, oy, through, holes, half: o.through === 'half', piece: { W: hm.W, D: hm.D, H: hm.depth } };
}

// max of the height map over a disk of radius r cells (row-run decomposition)
function maxDisk(H, nx, ny, r) {
  const out = new Float32Array(H.length).fill(-Infinity), widths = [];
  for (let dy = -r; dy <= r; dy++) widths.push([dy, Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)))]);
  const cache = new Map();
  const rowMax = w => { if (cache.has(w)) return cache.get(w); const R = new Float32Array(H.length);
    for (let j = 0; j < ny; j++) { const b = j * nx; for (let i = 0; i < nx; i++) { let m = -Infinity; const lo = Math.max(0, i - w), hi = Math.min(nx - 1, i + w); for (let k = lo; k <= hi; k++) if (H[b + k] > m) m = H[b + k]; R[b + i] = m; } }
    cache.set(w, R); return R; };
  for (const [dy, w] of widths) { const R = rowMax(w); for (let j = 0; j < ny; j++) { const jj = j + dy; if (jj < 0 || jj >= ny) continue; const b = j * nx, bb = jj * nx; for (let i = 0; i < nx; i++) if (R[bb + i] > out[b + i]) out[b + i] = R[bb + i]; } }
  return out;
}
// ball tip height at a point: lowest the ball can go without cutting the target surface
function ballOffsets(R, res) { const r = Math.ceil(R / res), o = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const d = Math.hypot(dx, dy) * res; if (d <= R) o.push(dx, dy, R - Math.sqrt(R * R - d * d)); } return o; }
function ballTip(hm, off, x, y) {
  const { H, nx, ny, res } = hm, ci = Math.round(x / res), cj = Math.round(y / res); let m = -Infinity;
  for (let k = 0; k < off.length; k += 3) { const i = ci + off[k], j = cj + off[k + 1]; if (i < 0 || j < 0 || i >= nx || j >= ny) continue; const z = H[i + j * nx] - off[k + 2]; if (z > m) m = z; }
  return m;
}

// ---------- toolpaths: list of ops, each { tool, moves:[{g:0|1, x,y,z, f}] } ----------
export function makeToolpaths(hm, opts) {
  const { H, nx, ny, res, W, D } = hm, tools = opts.tools, safe = opts.safeZ ?? 3, ops = [], warn = [];
  const T = id => tools.find(t => t.id === id);
  const dz = hm.dz || 0, cavity = new Uint8Array(H.length); let cavN = 0, minH = -dz;
  for (let k = 0; k < H.length; k++) { if (H[k] < -dz - 0.01) { cavity[k] = 1; cavN++; } if (H[k] < minH) minH = H[k]; }
  if (!cavN && dz < 0.01) { warn.push('Nothing to machine on this side: the face is flat.'); return { ops, warn }; }
  // --- facing: take the extra block height off the whole top, with the flat tool, running out past the edges ---
  if (dz >= 0.01) {
    const tl = T(opts.rough || 1), r = tl.d / 2, so = Math.min(tl.stepover, tl.d * 0.7), mv = [], lv = [];
    for (let z = -tl.stepdown; z > -dz + 1e-6; z -= tl.stepdown) lv.push(z); lv.push(-dz);
    const xa = -(r + 1), xb = W + r + 1;
    for (const L of lv) {
      let dir = 1; mv.push({ g: 0, z: safe }, { g: 0, x: xa, y: 0 }, { g: 0, z: L + 0.5 }, { g: 1, z: L, f: tl.plunge });
      for (let y = 0; y <= D + 1e-6; y = Math.min(D, y + so)) {
        mv.push({ g: 1, x: dir > 0 ? xb : xa, y, z: L, f: tl.feed }); dir = -dir;
        if (y >= D - 1e-6) break; mv.push({ g: 1, x: dir > 0 ? xa : xb, y: Math.min(D, y + so), z: L, f: tl.feed });
      }
      mv.push({ g: 0, z: safe });
    }
    ops.push({ name: `Facing ${dz.toFixed(2)} mm`, tool: tl, moves: mv });
    if (!cavN) return { ops, warn };
  }
  // --- roughing with the flat tool, layer by layer ---
  if (opts.rough) {
    const tl = T(opts.rough), r = Math.ceil(tl.d / 2 / res), leave = opts.leave ?? 0.05, mv = [];
    const A = maxDisk(H, nx, ny, r); for (let k = 0; k < A.length; k++) A[k] += leave;
    const step = Math.max(1, Math.round(tl.stepover / res)), levels = [];
    const zLow = Math.max(minH + leave, -dz - tl.reach);
    for (let z = -dz - tl.stepdown; z > zLow - 1e-6 - tl.stepdown; z -= tl.stepdown) levels.push(Math.max(z, zLow));
    if (-minH - dz > tl.reach) warn.push(`Parts are ${(-minH - dz).toFixed(1)} mm deep; roughing stops at the ${tl.name}'s reach of ${tl.reach} mm.`);
    let last = null;
    for (const L of [...new Set(levels.map(z => +z.toFixed(3)))]) {
      let dir = 1;
      for (let j = 0; j < ny; j += step) {
        const runs = []; let s = -1;
        for (let i = 0; i <= nx; i++) { const ok = i < nx && A[i + j * nx] <= L + 1e-6 && i * res >= tl.d / 2 - 0.01 && i * res <= W - tl.d / 2 + 0.01 ? true : (i < nx && A[i + j * nx] <= L + 1e-6); if (ok && s < 0) s = i; if (!ok && s >= 0) { runs.push([s, i - 1]); s = -1; } }
        if (!runs.length) continue;
        const ordered = dir > 0 ? runs : runs.slice().reverse().map(([a, b]) => [b, a]);
        for (const [a, b] of ordered) {
          const p = [a * res, j * res], q = [b * res, j * res];
          // short hop at the same level if the straight path between is legal
          let link = false;
          if (last && last.z === L && Math.abs(last.y - p[1]) <= step * res + 1e-6) { link = true; const n = Math.ceil(Math.hypot(p[0] - last.x, p[1] - last.y) / res); for (let k = 0; k <= n && link; k++) { const x = last.x + (p[0] - last.x) * k / Math.max(1, n), y = last.y + (p[1] - last.y) * k / Math.max(1, n), ci = Math.round(x / res), cj = Math.round(y / res); if (A[ci + cj * nx] > L + 1e-6) link = false; } }
          if (!link) { mv.push({ g: 0, z: safe }, { g: 0, x: p[0], y: p[1] }, { g: 0, z: L + tl.stepdown + 0.2 }, { g: 1, z: L, f: tl.plunge }); }
          else mv.push({ g: 1, x: p[0], y: p[1], z: L, f: tl.feed });
          mv.push({ g: 1, x: q[0], y: q[1], z: L, f: tl.feed }); last = { x: q[0], y: q[1], z: L };
        }
        dir = -dir;
      }
      last = null; mv.push({ g: 0, z: safe });
    }
    ops.push({ name: 'Roughing', tool: tl, moves: mv });
  }
  // --- ball finishing, raster in X and/or Y ---
  const raster = (tl, axis, mask) => {
    const R = tl.d / 2, off = ballOffsets(R, res), step = tl.stepover, mv = [], sres = res;
    const along = axis === 'x' ? W : D, across = axis === 'x' ? D : W; let dir = 1;
    let cutoff = 0;
    for (let c = 0; c <= across + 1e-6; c += step) {
      const pts = [];
      for (let a = 0; a <= along + 1e-6; a += sres) {
        const x = axis === 'x' ? a : c, y = axis === 'x' ? c : a, i = Math.round(x / res), j = Math.round(y / res), k = i + j * nx;
        const active = mask ? mask[k] : cavity[k];
        const z = ballTip(hm, off, x, y), deep = z < -dz - tl.reach; if (deep && active) cutoff++;
        pts.push({ x, y, z, on: !!active && !deep });
      }
      // widen active stretches by the tool radius so the cutter rolls in and out of the cavity edge
      const rr = Math.ceil(R / sres), on = pts.map(p => p.on); for (let n = 0; n < pts.length; n++) if (on[n]) for (let m = Math.max(0, n - rr); m <= Math.min(pts.length - 1, n + rr); m++) pts[m].on = true;
      const runs = []; let cur = null; for (const p of pts) { if (p.on && p.z < -dz - 0.005) { (cur = cur || []).push(p); } else if (cur) { runs.push(cur); cur = null; } } if (cur) runs.push(cur);
      const ord = dir > 0 ? runs : runs.reverse().map(r => r.reverse());
      for (const run of ord) {
        const s = simplify(run, 0.004);
        mv.push({ g: 0, z: safe }, { g: 0, x: s[0].x, y: s[0].y }, { g: 0, z: s[0].z + 1 }, { g: 1, z: s[0].z, f: tl.plunge });
        for (let n = 1; n < s.length; n++) mv.push({ g: 1, x: s[n].x, y: s[n].y, z: s[n].z, f: tl.feed });
      }
      dir = -dir;
    }
    mv.push({ g: 0, z: safe });
    if (cutoff) warn.push(`${tl.name} skips spots deeper than its ${tl.reach} mm reach; the flat roughing pass covers those.`);
    return mv;
  };
  if (opts.finish) { const tl = T(opts.finish); for (const ax of opts.finishDir === 'xy' ? ['x', 'y'] : [opts.finishDir || 'x']) ops.push({ name: `Finishing (${ax.toUpperCase()})`, tool: tl, moves: raster(tl, ax) }); }
  // --- detail: smaller ball only where the finishing ball could not reach ---
  if (opts.detail && opts.finish) {
    const big = T(opts.finish), tl = T(opts.detail), off = ballOffsets(big.d / 2, res), rest = new Uint8Array(H.length); let n = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const k = i + j * nx; if (!cavity[k]) continue; if (ballTip(hm, off, i * res, j * res) - H[k] > 0.05) { rest[k] = 1; n++; } }
    if (n) { const r = Math.ceil(1 / res), grow = new Uint8Array(H.length); for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (rest[i + j * nx]) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const ii = i + a, jj = j + b; if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) grow[ii + jj * nx] = 1; }
      ops.push({ name: 'Detail (rest)', tool: tl, moves: raster(tl, opts.finishDir === 'y' ? 'y' : 'x', grow) }); }
  }
  return { ops, warn };
}
function simplify(pts, tol) {
  if (pts.length < 3) return pts; const out = [pts[0]];
  for (let n = 1; n < pts.length - 1; n++) { const a = out[out.length - 1], b = pts[n + 1], p = pts[n], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (L * L), zi = a.z + (b.z - a.z) * t; if (Math.abs(p.z - zi) > tol || Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L > tol) out.push(p); }
  out.push(pts[pts.length - 1]); return out;
}

// ---------- G-code ----------
const f3m = v => (Math.round(v * 1000) / 1000).toString();
export function writeGcode(tp, hm, o) {
  const dz = hm.dz || 0, zre = dz > 0 ? ` and set it as Z${f3m(-dz)} (the top was faced down)` : ' as Z0';
  const m = o.machine || MACHINE_3018, f3 = v => (Math.round(v * 1000) / 1000).toString(), safe = o.safeZ ?? 3;
  const S = rpm => Math.round(Math.min(m.rpm, rpm) / m.rpm * (o.smax || m.smax));
  const allTools = [...new Set(tp.ops.map(op => op.tool))];
  const header = (title, tools) => [`(${title}${o.side === 'back' ? ' - side 1, back' : o.side === 'cavity' ? ' - side 2, cavity' : ''})`, `(Made by the mould generator for ${m.name}, GRBL 1.1)`,
    `(Block ${f3(hm.W)} x ${f3(hm.D)} x ${f3(hm.depth)} mm aluminium${hm.piece && (hm.ox > 0.05 || hm.oy > 0.05) ? `, mould half ${f3(hm.piece.W)} x ${f3(hm.piece.D)} centred in it` : ''}${dz > 0 ? `; facing takes ${f3(dz)} mm off the top first` : ''}. Zero: X0 Y0 at the front-left corner, Z0 on the top face as the block is now)`,
    ...(o.side === 'back' ? [`(Side 1 of 2: BACK face up. Pockets for bolt heads, nuts and pins, roughing only${hm.half ? '; through holes are cut half way from each side' : ''})`] : o.side === 'cavity' ? ['(Side 2 of 2: CAVITY face up. Turn the block over left-to-right, front edge stays at the front, then push it into the same corner again)'] : []),
    `(${o.side === 'back' ? 'Back' : 'Cavity'} face up. Tools: ${tools.map(t => `T${t.id} ${t.name}`).join(', ')})`,
    ...(hm.holes.length ? [`(Not cut here: ${hm.holes.length} through hole${hm.holes.length > 1 ? 's' : ''}, drill by hand: ${hm.holes.map(h => `D${f3(h.d)} at X${f3(h.x)} Y${f3(h.y)}`).join(', ')})`] : []),
    ...(o.stop ? ['(Block pushed into the corner stop. Home the machine first: $H. Homing lifts Z, then goes to the front-left corner)',
      '(X0 Y0 is set from the corner stop below, so homing again at any time brings X and Y back; only Z needs setting for each bit)'] : ['(Home first if your machine homes, then zero X and Y at the block corner: homing again later keeps that zero)']),
    '(Tip: $1=255 keeps the motors locked during the tool-change pause so X and Y cannot be pushed)',
    'G21 G90 G17 G94', ...(o.stop ? [`G10 L2 P1 X${f3(o.stop.x)} Y${f3(o.stop.y)}`] : []), 'G54'];
  // spot for tool changes and Z re-zero: over the top face near the front-left corner, clear of the cavity
  const spot = flatSpot(hm, 6);
  const probeHere = (fz = 0) => ['G91 G38.2 Z-40 F80', 'G90', `G10 L20 P1 Z${f3((o.plate || 0) - fz)}`, 'G91 G0 Z5', 'G90'];
  const cut = (L, op, st) => {
    const emit = mv => {
      let s = mv.g === 0 ? 'G0' : 'G1';
      if (mv.x !== undefined && mv.x !== st.x) { s += ` X${f3(mv.x)}`; st.x = mv.x; }
      if (mv.y !== undefined && mv.y !== st.y) { s += ` Y${f3(mv.y)}`; st.y = mv.y; }
      if (mv.z !== undefined && mv.z !== st.z) { s += ` Z${f3(mv.z)}`; st.z = mv.z; }
      if (s.length <= 2) return;
      if (mv.g === 1) { const ff = Math.min(m.maxFeed, mv.f); if (ff !== st.f) { s += ` F${Math.round(ff)}`; st.f = ff; } }
      L.push(s);
    };
    L.push(`(${op.name} with T${op.tool.id})`);
    for (const mv of op.moves) emit(mv);
  };
  const startTool = (L, tool) => { L.push(`S${S(tool.rpm)} M3`, 'G4 P3', `G0 Z${f3(safe)}`); };
  const end = L => L.push('M5', `G0 Z${f3(Math.max(safe, 15))}`, 'G0 X0 Y0', 'M30');
  // one program, pausing for each tool change
  const L = header(o.title || 'Mould piece', allTools);
  let tool = null, st = {};
  tp.ops.forEach(op => {
    if (!tool || op.tool.id !== tool.id) {
      if (tool) {
        L.push('M5', `G0 Z${f3(Math.max(safe, 15))}`, `G0 X${f3(spot[0])} Y${f3(spot[1])}`);
        L.push(`(TOOL CHANGE: fit T${op.tool.id} ${op.tool.name})`);
        if (o.zero === 'probe') {
          L.push(`M0 (Fit T${op.tool.id}, put the probe plate on the top face under the tool, clip on, then resume)`,
            'G38.2 Z-25 F80', `G10 L20 P1 Z${f3((o.plate || 0) - dz)}`, `G0 Z${f3(Math.max(safe, 10))}`, 'M0 (Remove the probe plate and clip, then resume)');
        } else L.push(`M0 (Fit T${op.tool.id} ${op.tool.name}, then touch off on the top face${zre} and resume)`);
        st = {};
      } else L.push(`(Fit T${op.tool.id} ${op.tool.name} and set Z0 on the top face of the block before starting)`);
      tool = op.tool; startTool(L, tool); st.z = safe;
    }
    cut(L, op, st);
  });
  end(L);
  const text = L.join('\n') + '\n';
  if (!o.split) return text;
  // one program per tool: home or re-zero freely between files
  const files = [];
  for (const t of allTools) {
    const n = files.length + 1, label = [...new Set(tp.ops.filter(op => op.tool === t).map(op => op.name.replace(/ \(.*\)/, '')))].join(' + '), F = header(`${o.title || 'Mould piece'} - file ${n} of ${allTools.length}: ${label} with T${t.id} ${t.name}`, [t]);
    const fz = n > 1 ? dz : 0;
    if (o.zero === 'probe') F.push(`M0 (Fit T${t.id} ${t.name}. Put the probe plate on the top face near the front-left corner, jog the bit a few mm above it, clip on, then resume)`, ...probeHere(fz), 'M0 (Remove the probe plate and clip, then resume)');
    else F.push(`(Fit T${t.id} ${t.name} and touch off on the top face${fz > 0 ? ` as Z${f3(-fz)} (the top was faced down in file 1)` : ' as Z0'} before starting)`);
    startTool(F, t); const s2 = { z: safe };
    for (const op of tp.ops) if (op.tool === t) cut(F, op, s2);
    end(F);
    files.push({ tool: t, n, label, text: F.join('\n') + '\n' });
  }
  return { text, files };
}

function flatSpot(hm, margin) {
  const { H, nx, ny, res } = hm, r = Math.ceil(4 / res);
  for (let s = margin; s < Math.min(hm.W, hm.D) / 2; s += 1) { const i = Math.round(s / res), j = Math.round(s / res); let ok = true; for (let b = -r; b <= r && ok; b++) for (let a = -r; a <= r && ok; a++) { const k = (i + a) + (j + b) * nx; if (i + a < 0 || j + b < 0 || i + a >= nx || j + b >= ny || H[k] < -(hm.dz || 0) - 0.01) ok = false; } if (ok) return [s, s]; }
  return [margin, margin];
}

// ---------- G-code parser (GRBL subset) ----------
export function parseGcode(text) {
  const lines = text.split(/\r?\n/), moves = [], warn = []; let x = 0, y = 0, z = 0, f = 0, s = 0, mode = 0, abs = true, mm = true, spindle = false, toolTag = '';
  lines.forEach((raw, n) => {
    const cm = raw.match(/\(([^)]*)\)/); const comment = cm ? cm[1] : '';
    const line = raw.replace(/\(.*?\)/g, '').replace(/;.*$/, '').toUpperCase().trim(); if (!line) { if (/^TOOL CHANGE|^Fit T/i.test(comment)) toolTag = comment; return; }
    const words = [...line.matchAll(/([A-Z])\s*(-?\d*\.?\d+)/g)].map(m => [m[1], +m[2]]);
    let nx = null, ny = null, nz = null, gProbe = false, pause = false, g10 = false;
    for (const [L, v] of words) {
      if (L === 'G') { if (v === 0 || v === 1) mode = v; else if (v === 2 || v === 3) { mode = v; warn.push(`Line ${n + 1}: arcs (G2/G3) are drawn as straight lines in this viewer.`); } else if (v === 90) abs = true; else if (v === 91) abs = false; else if (v === 20) mm = false; else if (v === 21) mm = true; else if (Math.abs(v - 38.2) < 1e-6) gProbe = true; else if (v === 10) g10 = true; }
      else if (L === 'X') nx = v; else if (L === 'Y') ny = v; else if (L === 'Z') nz = v; else if (L === 'F') f = v; else if (L === 'S') s = v;
      else if (L === 'M') { if (v === 3 || v === 4) spindle = true; if (v === 5) spindle = false; if (v === 0 || v === 1) pause = true; if (v === 6) warn.push(`Line ${n + 1}: M6 is not supported by GRBL 1.1; use M0 pauses.`); }
    }
    if (g10) return; // work offset change (probe re-zero): position stays
    const k = mm ? 1 : 25.4, tx = nx === null ? x : abs ? nx * k : x + nx * k, ty = ny === null ? y : abs ? ny * k : y + ny * k, tz = nz === null ? z : abs ? nz * k : z + nz * k;
    if (pause) moves.push({ line: n, pause: true, comment, x, y, z });
    if (gProbe) { moves.push({ line: n, probe: true, x, y, z, comment }); return; }
    if (nx !== null || ny !== null || nz !== null) { moves.push({ line: n, g: mode === 0 ? 0 : 1, x0: x, y0: y, z0: z, x: tx, y: ty, z: tz, f, s, spindle, tool: toolTag }); x = tx; y = ty; z = tz; }
  });
  return { lines, moves, warn };
}
export function checkMoves(pm, hm, m = MACHINE_3018) {
  const out = [...pm.warn]; let t = 0, cutLen = 0, minZ = 0, maxF = 0, bx = [Infinity, -Infinity], by = [Infinity, -Infinity];
  for (const mv of pm.moves) { if (mv.pause || mv.probe) continue; const L = Math.hypot(mv.x - mv.x0, mv.y - mv.y0, mv.z - mv.z0);
    if (mv.g === 0) t += L / m.rapid; else { t += L / Math.max(1, mv.f); cutLen += L; maxF = Math.max(maxF, mv.f); if (!mv.spindle && L > 0.01) out.push(`Line ${mv.line + 1}: cutting move with the spindle off.`); }
    minZ = Math.min(minZ, mv.z); bx = [Math.min(bx[0], mv.x), Math.max(bx[1], mv.x)]; by = [Math.min(by[0], mv.y), Math.max(by[1], mv.y)]; }
  if (maxF > m.maxFeed) out.push(`Feed up to ${maxF} mm/min; the ${m.name} cuts at up to ${m.maxFeed}.`);
  if (bx[1] - bx[0] > m.travel[0] || by[1] - by[0] > m.travel[1]) out.push(`Moves span ${(bx[1] - bx[0]).toFixed(0)} × ${(by[1] - by[0]).toFixed(0)} mm; travel is ${m.travel[0]} × ${m.travel[1]} mm.`);
  if (hm && minZ < -hm.depth + 0.2) out.push(`Goes down to Z${minZ.toFixed(2)}, within 0.2 mm of the block's underside.`);
  return { warn: [...new Set(out)].slice(0, 12), minutes: t, cutLen, minZ, maxF };
}

// ---------- cutting simulation on a height grid ----------
export function makeStock(hm, simRes) {
  const res = simRes || Math.max(0.2, hm.res), nx = Math.ceil(hm.W / res) + 1, ny = Math.ceil(hm.D / res) + 1;
  return { Z: new Float32Array(nx * ny).fill(0), nx, ny, res, W: hm.W, D: hm.D, depth: hm.depth };
}
export function toolShape(type, d, res) { const R = d / 2, r = Math.ceil(R / res), o = []; for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const q = Math.hypot(dx, dy) * res; if (q <= R) o.push(dx, dy, type === 'ball' ? R - Math.sqrt(Math.max(0, R * R - q * q)) : 0); } return o; }
export function carve(st, shape, mv) {
  if (mv.g === 0 || mv.pause || mv.probe) return;
  const { Z, nx, ny, res } = st, L = Math.hypot(mv.x - mv.x0, mv.y - mv.y0, mv.z - mv.z0), n = Math.max(1, Math.ceil(L / (res * 0.5)));
  for (let s = 0; s <= n; s++) { const t = s / n, x = mv.x0 + (mv.x - mv.x0) * t, y = mv.y0 + (mv.y - mv.y0) * t, z = mv.z0 + (mv.z - mv.z0) * t; if (z >= 0) continue;
    const ci = Math.round(x / res), cj = Math.round(y / res);
    for (let k = 0; k < shape.length; k += 3) { const i = ci + shape[k], j = cj + shape[k + 1]; if (i < 0 || j < 0 || i >= nx || j >= ny) continue; const zz = z + shape[k + 2], q = i + j * nx; if (zz < Z[q]) Z[q] = zz; } }
}
// compare the cut stock with the target: over-cut (gouge) and material left
export function compare(st, hm) {
  // a cell counts as over-cut only if it is below the target everywhere within one grid cell (walls are not gouges)
  const dev = new Float32Array(st.Z.length), rr = Math.ceil(st.res / hm.res) + 1; let over = 0, left = 0, maxOver = 0, cells = 0;
  for (let j = 0; j < st.ny; j++) for (let i = 0; i < st.nx; i++) {
    const q = i + j * st.nx, hi = Math.min(hm.nx - 1, Math.round(i * st.res / hm.res)), hj = Math.min(hm.ny - 1, Math.round(j * st.res / hm.res)), hk = hi + hj * hm.nx;
    if (hm.through[hk]) { dev[q] = 0; continue; }
    let tmin = Infinity, tmax = -Infinity;
    for (let b = -rr; b <= rr; b++) for (let a = -rr; a <= rr; a++) { const ii = hi + a, jj = hj + b; if (ii < 0 || jj < 0 || ii >= hm.nx || jj >= hm.ny) continue; const v = Math.min(0, hm.H[ii + jj * hm.nx]); if (v < tmin) tmin = v; if (v > tmax) tmax = v; }
    const target = Math.min(0, hm.H[hk]), z = st.Z[q];
    let d = z - target; if (d < 0 && z >= tmin - 0.03) d = 0; // within a wall cell
    dev[q] = d;
    if (target < -0.01 || d < -0.01) { cells++; if (d < -0.03) { over++; maxOver = Math.max(maxOver, -d); } else if (z - tmax > 0.08) left++; }
  }
  return { dev, overPct: cells ? over / cells * 100 : 0, leftPct: cells ? left / cells * 100 : 0, maxOver };
}
