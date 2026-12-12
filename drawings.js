// Technical drawings of the mould pieces: visible edges in standard views, overall sizes, hole labels and a hole table,
// on A3 sheets with a title block. Views are named on the sheet so there is no first/third angle confusion.
import { rayGrid } from './core.js';

const f1 = v => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, ''), f2 = v => (Math.round(v * 100) / 100).toFixed(2).replace(/0$/, '').replace(/\.0$/, '');
const esc = v => String(v ?? '').replace(/[<&>"]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' })[c]);

// a view maps a model point to [screen x, screen y, depth toward the viewer]
export const VIEWS = {
  top: { name: 'View from the cavity side', map: (p, b) => [p[0] - b.min[0], p[1] - b.min[1], p[2]] , size: b => [b.max[0] - b.min[0], b.max[1] - b.min[1]], dir: [0, 0, 1] },
  front: { name: 'Front view', map: (p, b) => [p[0] - b.min[0], p[2] - b.min[2], -p[1]], size: b => [b.max[0] - b.min[0], b.max[2] - b.min[2]], dir: [0, -1, 0] },
  side: { name: 'Side view (from the right)', map: (p, b) => [b.max[1] - p[1], p[2] - b.min[2], p[0]], size: b => [b.max[1] - b.min[1], b.max[2] - b.min[2]], dir: [1, 0, 0] },
  back: { name: 'View from the back', map: (p, b) => [p[0] - b.min[0], b.max[1] - p[1], -p[2]], size: b => [b.max[0] - b.min[0], b.max[1] - b.min[1]], dir: [0, 0, -1] },
  iso: { name: '3D view', map: (p, b) => { const q = isoRaw(p), o = isoBox(b); return [q[0] - o.x0, q[1] - o.y0, q[2]]; }, size: b => { const o = isoBox(b); return [o.w, o.h]; }, dir: [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)] },
};
// isometric from the front right, looking down: x = right, y = up on the sheet, z toward the viewer
function isoRaw(p) { const s2 = Math.SQRT2, s6 = Math.sqrt(6), s3 = Math.sqrt(3); return [(p[0] + p[1]) / s2, (-p[0] + p[1] + 2 * p[2]) / s6, (p[0] - p[1] + p[2]) / s3]; }
const ISO = new WeakMap();
function isoBox(b) { let o = ISO.get(b); if (o) return o; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) { const q = isoRaw([x, y, z]); x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
  o = { x0, y0, w: x1 - x0, h: y1 - y0 }; ISO.set(b, o); return o; }
// a framed 3D picture of a mesh, fitted into a box on the sheet; balloons label pieces when given
export function isoPicture(mesh, x, y, w, h, caption, balloons = []) {
  const b = bounds(mesh), sz = VIEWS.iso.size(b), segs = viewEdges(mesh, 'iso', b, { sharp: 32 }), s = Math.min((w - 8) / sz[0], (h - 12) / sz[1]);
  const x0 = x + (w - sz[0] * s) / 2, y0 = y + 7 + (h - 12 - sz[1] * s) / 2;
  let svg = `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="thin" fill="none"/><text x="${x + 2}" y="${y + 4.5}" class="vn">${esc(caption)}</text>` + drawView(segs, sz, s, x0, y0).replace('class="edge"', 'class="edge iso"');
  for (const bl of balloons) { const q = VIEWS.iso.map(bl.p, b), cx = x0 + q[0] * s, cy = y0 + (sz[1] - q[1]) * s, lx = cx + bl.dx, ly = cy + bl.dy;
    svg += `<line x1="${cx}" y1="${cy}" x2="${lx}" y2="${ly}" class="dim"/><circle cx="${cx}" cy="${cy}" r="0.7" fill="#000"/><circle cx="${lx}" cy="${ly}" r="3" fill="#fff" class="dim"/><text x="${lx}" y="${ly + 1.1}" class="lb" text-anchor="middle">${esc(bl.n)}</text>`; }
  return svg;
}

// exploded 3D view of the whole mould, edges tagged by piece so any one piece can be drawn bold
export function isoAssembly(parts) {
  const V = [], T = [], TAG = [], FACE = []; let off = 0, fk = new Map();
  parts.forEach((p, pi) => { const m = p.mesh, d = p.off || [0, 0, 0];
    for (let i = 0; i < m.vert.length; i += 3) V.push(m.vert[i] + d[0], m.vert[i + 1] + d[1], m.vert[i + 2] + d[2]);
    for (let i = 0; i < m.tri.length; i++) T.push(m.tri[i] + off);
    for (let f = 0; f < m.tri.length / 3; f++) { TAG.push(pi); const k = pi + ':' + (m.face ? m.face[f] : 'f' + f); let id = fk.get(k); if (id === undefined) { id = fk.size; fk.set(k, id); } FACE.push(id); }
    off += m.vert.length / 3; });
  const mesh = { vert: new Float32Array(V), tri: new Uint32Array(T), face: new Float64Array(FACE), tag: new Uint16Array(TAG) }, b = bounds(mesh);
  const segs = viewEdges(mesh, 'iso', b, { sharp: 32, cell: 3 });
  // a point on each piece for balloons: the centre of its projected bounds
  const cen = parts.map((p, pi) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const sg of segs) if (sg[4] === pi) { x0 = Math.min(x0, sg[0], sg[2]); x1 = Math.max(x1, sg[0], sg[2]); y0 = Math.min(y0, sg[1], sg[3]); y1 = Math.max(y1, sg[1], sg[3]); } return isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0] : null; });
  return { segs, size: VIEWS.iso.size(b), cen };
}
// draw it into a box: piece `hi` (or a list) bold, the rest light; balloons [{tag, n}]
export function isoAsmSvg(asm, hi, x, y, w, h, caption, balloons = []) {
  const sz = asm.size, s = Math.min((w - 8) / sz[0], (h - 13) / sz[1]), x0 = x + (w - sz[0] * s) / 2, y0 = y + 8 + (h - 13 - sz[1] * s) / 2, his = new Set([].concat(hi ?? []));
  const P = (sx, sy) => `${(x0 + sx * s).toFixed(2)},${(y0 + (sz[1] - sy) * s).toFixed(2)}`;
  let dh = '', dl = ''; for (const g of asm.segs) { const t = `M${P(g[0], g[1])}L${P(g[2], g[3])}`; if (his.has(g[4])) dh += t; else dl += t; }
  let svg = `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="thin" fill="none"/><text x="${x + 2}" y="${y + 4.5}" class="vn">${esc(caption)}</text><path d="${dl}" class="edge" style="stroke:#9aa0a8;stroke-width:${his.size ? 0.16 : 0.22}"/>${dh ? `<path d="${dh}" class="edge" style="stroke-width:.4"/>` : ''}`;
  const cx0 = x0 + sz[0] * s / 2, cy0 = y0 + sz[1] * s / 2, used = [];
  for (const bl of balloons) { const c = asm.cen[bl.tag]; if (!c) continue; const px = x0 + c[0] * s, py = y0 + (sz[1] - c[1]) * s;
    let dx = px - cx0, dy = py - cy0; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L; if (L < 3) { dx = 1; dy = -0.4; }
    let lx = px + dx * (c[2] * s / 2 + 6), ly = py + dy * (c[3] * s / 2 + 6);
    lx = Math.min(x + w - 4, Math.max(x + 4, lx)); ly = Math.min(y + h - 4, Math.max(y + 9, ly));
    for (let k = 0; k < 8 && used.some(u => Math.hypot(u[0] - lx, u[1] - ly) < 6.5); k++) ly = Math.min(y + h - 4, ly + 6.5);
    used.push([lx, ly]);
    svg += `<line x1="${px}" y1="${py}" x2="${lx}" y2="${ly}" class="dim"/><circle cx="${px}" cy="${py}" r="0.6" fill="#000"/><circle cx="${lx}" cy="${ly}" r="3" fill="#fff" class="dim"/><text x="${lx}" y="${ly + 1}" class="lb" text-anchor="middle">${esc(bl.n)}</text>`; }
  return svg;
}
// the two 3D boxes above the title block: where the piece sits in the mould, and the piece on its own
const ISO_H = 64;
function isoBoxes(piece, opts) {
  const x = SHEET.w - SHEET.m - SHEET.tb[0], y = SHEET.h - SHEET.m - SHEET.tb[1] - ISO_H - 3, w = (SHEET.tb[0] - 3) / 2;
  let svg = '';
  if (opts.asm) svg += isoAsmSvg(opts.asm.data, opts.asm.hi, x, y, w, ISO_H, 'Where it sits (exploded)');
  if (piece) svg += isoPicture(piece, opts.asm ? x + w + 3 : x, y, opts.asm ? w : SHEET.tb[0], ISO_H, '3D view');
  return { svg, top: y };
}

// visible edges of a mesh in one view: sharp edges and silhouettes, hidden parts removed by a ray test toward the viewer
export function viewEdges(mesh, view, b, o = {}) {
  const { vert: v, tri: t } = mesh, n = t.length / 3, V = VIEWS[view], d = V.dir;
  const P = new Float32Array(v.length); for (let i = 0; i < v.length; i += 3) { const q = V.map([v[i], v[i + 1], v[i + 2]], b); P[i] = q[0]; P[i + 1] = q[1]; P[i + 2] = q[2]; }
  const N = new Float32Array(n * 3), AR = new Float32Array(n);
  for (let f = 0; f < n; f++) { const a = t[f * 3] * 3, bb = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
    const ux = v[bb] - v[a], uy = v[bb + 1] - v[a + 1], uz = v[bb + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; const l = Math.hypot(x, y, z) || 1; AR[f] = l / 2; N[f * 3] = x / l; N[f * 3 + 1] = y / l; N[f * 3 + 2] = z / l; }
  // area-weighted normal of each original face: thin triangles left by the booleans no longer decide the edges
  const GN = new Map(); if (mesh.face) { for (let f = 0; f < n; f++) { const k = mesh.face[f], gq = GN.get(k) || [0, 0, 0]; gq[0] += N[f * 3] * AR[f]; gq[1] += N[f * 3 + 1] * AR[f]; gq[2] += N[f * 3 + 2] * AR[f]; GN.set(k, gq); } for (const gq of GN.values()) { const l = Math.hypot(...gq) || 1; gq[0] /= l; gq[1] /= l; gq[2] /= l; } }
  const nrm = f => mesh.face ? GN.get(mesh.face[f]) : [N[f * 3], N[f * 3 + 1], N[f * 3 + 2]];
  // hair-thin faces (steps of a few hundredths left where booleans meet) draw no lines: width = area / longest edge
  const GA = new Map(), GL = new Map(), key = f => mesh.face ? mesh.face[f] : f;
  for (let f = 0; f < n; f++) { const k = key(f); GA.set(k, (GA.get(k) || 0) + AR[f]); let ml = 0; for (let e = 0; e < 3; e++) { const p = t[f * 3 + e] * 3, q = t[f * 3 + (e + 1) % 3] * 3; ml = Math.max(ml, Math.hypot(v[p] - v[q], v[p + 1] - v[q + 1], v[p + 2] - v[q + 2])); } GL.set(k, Math.max(GL.get(k) || 0, ml)); }
  const thin = f => { const k = key(f); return GA.get(k) / (GL.get(k) || 1) < (o.minWidth ?? 0.05); };
  const edges = new Map();
  for (let f = 0; f < n; f++) for (let k = 0; k < 3; k++) { const a = t[f * 3 + k], c = t[f * 3 + (k + 1) % 3], key = a < c ? a * 4294967296 + c : c * 4294967296 + a; const e = edges.get(key); if (e) e.push(f); else edges.set(key, [a, c, f]); }
  const cosS = Math.cos((o.sharp ?? 28) * Math.PI / 180), g = rayGrid({ vert: P, tri: t }, o.cell || 2), eps = o.eps ?? 0.03, segs = [];
  const span = Math.max(...V.size(b)), step = Math.max(0.2, span / 700);
  for (const e of edges.values()) {
    if (e.length < 4) continue; const [a, c, f1_, f2_] = e;
    if (mesh.face && mesh.face[f1_] === mesh.face[f2_]) continue; // same flat face of the model: no edge
    if (thin(f1_) || thin(f2_)) continue;
    const d1 = N[f1_ * 3] * d[0] + N[f1_ * 3 + 1] * d[1] + N[f1_ * 3 + 2] * d[2], d2 = N[f2_ * 3] * d[0] + N[f2_ * 3 + 1] * d[1] + N[f2_ * 3 + 2] * d[2];
    if (d1 < -0.02 && d2 < -0.02) continue; // both faces turned away: hidden
    const n1 = nrm(f1_), n2 = nrm(f2_), dot = n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2];
    // outline where the surface turns away; faces seen exactly edge-on (|d| tiny) do not count, or curved walls hatch
    const sil = (d1 > 0.01 && d2 < -0.01) || (d2 > 0.01 && d1 < -0.01) || (Math.abs(d1) <= 0.01 && d2 > 0.05) || (Math.abs(d2) <= 0.01 && d1 > 0.05);
    if (dot > cosS && !sil) continue;
    const A = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]], C = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]], L = Math.hypot(C[0] - A[0], C[1] - A[1]);
    if (L < 1e-4) continue;
    const ns = Math.max(1, Math.ceil(L / step)); let run = null;
    for (let s = 0; s <= ns; s++) {
      const u = s / ns, x = A[0] + (C[0] - A[0]) * u, y = A[1] + (C[1] - A[1]) * u, z = A[2] + (C[2] - A[2]) * u;
      const vis = !g.hits(x, y).some(h => h > z + eps);
      if (vis) { if (!run) { run = [x, y]; if (mesh.tag) run[4] = mesh.tag[f1_]; } run[2] = x; run[3] = y; }
      else if (run) { if (run[2] !== undefined) segs.push(run); run = null; }
    }
    if (run && run[2] !== undefined) segs.push(run);
  }
  return segs;
}

// ---------- sheet layout ----------
const SHEET = { w: 420, h: 297, m: 10, tb: [170, 53] };
const SCALES = [10, 5, 4, 2, 1.5, 1, 0.75, 0.5, 0.4, 0.25, 0.2, 0.1];
const scaleText = s => s >= 1 ? `${s}:1` : `1:${f1(1 / s)}`;

function titleBlock(info) {
  const [tw, th] = SHEET.tb, x = SHEET.w - SHEET.m - tw, y = SHEET.h - SHEET.m - th, r = (yy, a, bv) => `<text x="${x + 3}" y="${y + yy}" class="tl">${esc(a)}</text><text x="${x + 42}" y="${y + yy}" class="tv">${esc(bv)}</text>`;
  const by = [info.drawnBy, info.checkedBy ? 'checked ' + info.checkedBy : ''].filter(Boolean).join(' · ') || 'mould generator';
  return `<g><rect x="${x}" y="${y}" width="${tw}" height="${th}" class="frame"/>${[7.5, 15, 22.5, 30, 37.5, 45].map(yy => `<line x1="${x}" y1="${y + yy}" x2="${x + tw}" y2="${y + yy}" class="thin"/>`).join('')}<line x1="${x + 40}" y1="${y}" x2="${x + 40}" y2="${y + th}" class="thin"/>
    ${r(5.5, 'Company', info.company || '')}${r(13, 'Drawing', info.title)}${r(20.5, 'Part / mould', info.part)}${r(28, 'Material', info.material)}${r(35.5, 'Scale · sheet', `${info.scale} · ${info.sheet}`)}${r(43, 'Units · tolerance', `mm · ${info.tolerance || 'ISO 2768-m'} unless noted`)}${r(50.5, 'Date · drawn by', `${info.date} · ${by}`)}</g>`;
}
function frame(body, info) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.w} ${SHEET.h}" width="${SHEET.w}mm" height="${SHEET.h}mm" class="sheet">
  <style>.frame{fill:none;stroke:#000;stroke-width:.5}.thin{stroke:#000;stroke-width:.18}.edge{stroke:#000;stroke-width:.3;fill:none;stroke-linecap:round}.dim{stroke:#000;stroke-width:.15;fill:none}.ol{stroke:#000;stroke-width:.18;fill:none}.iso{stroke-width:.22}.cut{fill:#d8dbe0;stroke:#000;stroke-width:.3}.hid{stroke:#000;stroke-width:.18;stroke-dasharray:1.2 .8;fill:none}.ctr{stroke:#000;stroke-width:.13;stroke-dasharray:4 1 .6 1;fill:none}
  text{font-family:Arial,Helvetica,sans-serif;fill:#000}.tl{font-size:2.6px;fill:#444}.tv{font-size:3.2px}.dt{font-size:3px}.vn{font-size:3.4px;font-weight:bold}.lb{font-size:2.6px;font-weight:bold}.ht{font-size:2.6px}.hh{font-size:2.6px;font-weight:bold}.note{font-size:2.8px}</style>
  <rect x="${SHEET.m}" y="${SHEET.m}" width="${SHEET.w - 2 * SHEET.m}" height="${SHEET.h - 2 * SHEET.m}" class="frame"/>${body}${titleBlock(info)}</svg>`;
}
// dimension line between two sheet points with text, offset outward along (nx, ny)
function dimLine(x1, y1, x2, y2, nx, ny, off, text) {
  const ax = x1 + nx * off, ay = y1 + ny * off, bx = x2 + nx * off, by = y2 + ny * off, mx = (ax + bx) / 2, my = (ay + by) / 2, ang = Math.atan2(by - ay, bx - ax) * 180 / Math.PI;
  const ah = (px, py, dx, dy) => { const L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L; return `<path d="M${px},${py} l${(-ux * 2.2 - uy * 0.7).toFixed(2)},${(-uy * 2.2 + ux * 0.7).toFixed(2)} l${(uy * 1.4).toFixed(2)},${(-ux * 1.4).toFixed(2)}z" fill="#000"/>`; };
  const rot = Math.abs(ang) > 90 ? ang + 180 : ang;
  return `<line x1="${x1 + nx}" y1="${y1 + ny}" x2="${ax + nx * 1.5}" y2="${ay + ny * 1.5}" class="dim"/><line x1="${x2 + nx}" y1="${y2 + ny}" x2="${bx + nx * 1.5}" y2="${by + ny * 1.5}" class="dim"/><line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" class="dim"/>${ah(ax, ay, ax - bx, ay - by)}${ah(bx, by, bx - ax, by - ay)}
    <text x="${mx + nx * 1.3}" y="${my + ny * 1.3}" class="dt" text-anchor="middle" dominant-baseline="${ny > 0.5 ? 'hanging' : 'auto'}" transform="rotate(${rot.toFixed(1)} ${mx + nx * 1.3} ${my + ny * 1.3})">${esc(text)}</text>`;
}

// place the views of a piece, pick a scale, return SVG body and the transform per view
function layoutViews(views, area) {
  const gap = 22; let best = null;
  for (const s of SCALES) {
    const top = views.top.size, front = views.front.size, side = views.side.size, back = views.back ? views.back.size : null;
    const w = top[0] * s + gap + Math.max(side[0] * s, back ? back[0] * s : 0), h = top[1] * s + gap + front[1] * s;
    if (w <= area.w && h <= area.h) { best = s; break; }
  }
  const s = best || SCALES[SCALES.length - 1], top = views.top.size, front = views.front.size, side = views.side.size;
  const totalW = top[0] * s + gap + Math.max(side[0] * s, views.back ? views.back.size[0] * s : 0), totalH = top[1] * s + gap + front[1] * s;
  const ox = area.x + Math.max(0, (area.w - totalW) / 2), oy = area.y + Math.max(0, (area.h - totalH) / 2) + 4;
  const pos = { top: [ox, oy], front: [ox, oy + top[1] * s + gap], side: [ox + top[0] * s + gap, oy + top[1] * s + gap] };
  if (views.back) pos.back = [ox + top[0] * s + gap, oy];
  return { s, pos };
}
function drawView(segs, size, s, x0, y0) {
  // screen y up in the model, down on the sheet
  let d = ''; for (const [ax, ay, bx, by] of segs) d += `M${(x0 + ax * s).toFixed(2)},${(y0 + (size[1] - ay) * s).toFixed(2)}L${(x0 + bx * s).toFixed(2)},${(y0 + (size[1] - by) * s).toFixed(2)}`;
  return `<path d="${d}" class="edge"/>`;
}

// hole table rows for features shown in a view; returns labels to draw and table rows
function holeRows(feats, b, view) {
  const V = VIEWS[view], rows = [], marks = [];
  feats.forEach((f, i) => {
    const q = V.map([f.x, f.y, view === 'top' ? b.max[2] : b.min[2]], b), id = f.label;
    if (f.type === 'pocket') { const c2 = V.map([f.x - f.w / 2, f.y + f.l / 2, 0], b), c3 = V.map([f.x + f.w / 2, f.y - f.l / 2, 0], b); marks.push({ id, x: Math.min(c2[0], c3[0]), y: Math.max(c2[1], c3[1]), d: 0, corner: true }); }
    else marks.push({ id, x: q[0], y: q[1], d: f.d || 0 });
    rows.push([id, f1(q[0]), f1(q[1]), describe(f), f.note || '']);
  });
  return { rows, marks };
}
function describe(f) {
  switch (f.type) {
    case 'hole': return `Ø${f2(f.d)}${f.fit ? ' ' + f.fit : ''} ↧${f1(f.depth)}`;
    case 'through': return `Ø${f2(f.d)} through`;
    case 'boss': return `pin Ø${f2(f.d)} × ${f1(f.h)} high`;
    case 'pinhole': return `Ø${f2(f.d)} ${f.fit || ''} through · ⌴Ø${f1(f.cb)} ↧${f1(f.cbDepth)}`;
    case 'tap': return `${f.thread} (Ø${f2(f.d)} drill) ↧${f1(f.depth)}`;
    case 'pocket': return `pocket ${f1(f.w)} × ${f1(f.l)} R${f1(f.r)} ↧${f1(f.depth)}`;
    case 'slot': return f.cb ? `U-slot ${f2(f.d)} wide through · ⌴Ø${f1(f.cb)} ↧${f1(f.cbDepth)}` : `U-slot ${f2(f.d)} wide through · nut ${f2(f.nut)} wide ↧${f1(f.nutDepth)}`;
    case 'sprue': return `sprue Ø${f2(f.d)} half-round, 3° taper${f.seat ? ` · ${f.seatAngle}° seat Ø${f1(f.seat)}` : ''}`;
    case 'sprueV': return `sprue Ø${f2(f.d)} (small end), 3° taper${f.seat ? ` · ${f.seatAngle}° seat Ø${f1(f.seat)}` : ''}`;
    case 'rail': return `rail ${f2(f.w)} wide × ${f2(f.h)} high, ${f1(f.len)} long`;
    case 'groove': return `groove ${f2(f.w)} wide × ${f2(f.depth)} deep in the bottom face, through`;
    case 'csk': return `Ø${f2(f.d)} through · ⌵ ${f.angle}° to Ø${f1(f.cb)}`;
    default: return f.type;
  }
}
function holeTable(rows, x, y, w, title) {
  if (!rows.length) return { svg: '', h: 0 };
  const cw = [10, 16, 16, w - 42 - 0], rh = 4.6; let svg = `<text x="${x}" y="${y - 1.5}" class="hh">${esc(title)}</text>`;
  const cols = [[x, 'Hole'], [x + 10, 'X'], [x + 26, 'Y'], [x + 42, 'Size']];
  svg += `<rect x="${x}" y="${y}" width="${w}" height="${rh}" fill="#eee" class="thin"/>` + cols.map(([cx, t]) => `<text x="${cx + 1}" y="${y + 3.3}" class="hh">${t}</text>`).join('');
  rows.forEach((r, i) => { const yy = y + rh * (i + 1); svg += `<rect x="${x}" y="${yy}" width="${w}" height="${rh}" fill="none" class="thin"/>` + `<text x="${x + 1}" y="${yy + 3.3}" class="ht">${esc(r[0])}</text><text x="${x + 11}" y="${yy + 3.3}" class="ht">${esc(r[1])}</text><text x="${x + 27}" y="${yy + 3.3}" class="ht">${esc(r[2])}</text><text x="${x + 43}" y="${yy + 3.3}" class="ht">${esc(r[3])}</text>`; });
  return { svg, h: rh * (rows.length + 1) + 4 };
}

// labels: H1.. on the cavity side, B1.. on the back, in the order the features were recorded
export function labelFeatures(list) { let h = 0, k = 0, r = 0; return (list || []).map(f => ({ ...f, label: f.face === 'back' ? 'B' + (++k) : f.face === 'bottom' ? 'R' + (++r) : 'H' + (++h) })); }
// one sheet for a mould piece (or insert/strip): views, overall sizes, hole labels, hole table, notes, 3D views
export function pieceSheet(piece, opts) {
  const mesh = piece.mesh, b = bounds(mesh), feats = labelFeatures(piece.features);
  const front = feats.filter(f => f.face !== 'back' && f.face !== 'bottom'), backF = feats.filter(f => f.face === 'back');
  const wantBack = backF.length > 0;
  const views = {}; for (const k of ['top', 'front', 'side', ...(wantBack ? ['back'] : [])]) views[k] = { size: VIEWS[k].size(b), segs: viewEdges(mesh, k, b) };
  const area = { x: SHEET.m + 10, y: SHEET.m + 14, w: SHEET.w - 2 * SHEET.m - 136 - 52, h: SHEET.h - 2 * SHEET.m - 30 };
  const { s, pos } = layoutViews(views, area);
  let body = `<text x="${SHEET.m + 6}" y="${SHEET.m + 8}" class="vn" style="font-size:5px">${esc(piece.title)}</text>`;
  for (const [k, vw] of Object.entries(views)) {
    const [x0, y0] = pos[k], sz = vw.size;
    body += `<text x="${x0}" y="${y0 - 3}" class="vn">${esc(VIEWS[k].name)}</text>` + drawView(vw.segs, sz, s, x0, y0);
    // overall sizes
    body += dimLine(x0, y0 + sz[1] * s, x0 + sz[0] * s, y0 + sz[1] * s, 0, 1, 6, f1(sz[0]));
    if (k === 'top' || k === 'front') body += dimLine(x0, y0 + sz[1] * s, x0, y0, -1, 0, 6, f1(sz[1]));
    if (k === 'top' || k === 'back') body += `<circle cx="${x0}" cy="${y0 + sz[1] * s}" r="1.2" class="dim"/><text x="${x0 - 2}" y="${y0 + sz[1] * s + 4.5}" class="lb">0,0</text>`;
  }
  const iso = isoBoxes(mesh, opts); body += iso.svg;
  // hole labels and centre marks; tables fill the right column down to the 3D boxes, the rest goes on the detail sheet
  let ty = SHEET.m + 16; const tx = SHEET.w - SHEET.m - 170, tw = 170, rh = 4.6, yMax = iso.top - 4, over = [];
  for (const [k, list, title] of [['top', front, piece.holesTitle || 'Holes from the cavity side (0,0 at the lower left corner of that view)'], ['back', backF, 'Holes from the back (0,0 at the lower left corner of that view)']]) {
    if (!list.length || !views[k]) continue;
    const { rows, marks } = holeRows(list, b, k), [x0, y0] = pos[k], sz = views[k].size;
    for (const m of marks) { const cx = x0 + m.x * s, cy = y0 + (sz[1] - m.y) * s, r = Math.max(1.5, m.d * s / 2 + 1.2);
      if (m.corner) { body += `<text x="${cx + 1}" y="${cy - 1}" class="lb">${esc(m.id)}</text>`; continue; }
      body += `<line x1="${cx - r}" y1="${cy}" x2="${cx + r}" y2="${cy}" class="ctr"/><line x1="${cx}" y1="${cy - r}" x2="${cx}" y2="${cy + r}" class="ctr"/><text x="${cx + r * 0.7 + 0.8}" y="${cy - r * 0.7 - 0.6}" class="lb">${esc(m.id)}</text>`; }
    const fit = Math.max(0, Math.floor((yMax - ty - 4 - 4) / rh) - 1);
    const shown = rows.length > fit ? rows.slice(0, Math.max(0, fit - 1)) : rows;
    if (shown.length) { const t = holeTable(shown, tx, ty + 4, tw, title); body += t.svg; ty += t.h + 6; }
    if (shown.length < rows.length) { over.push({ title, rows: rows.slice(shown.length) }); body += `<text x="${tx}" y="${ty - 3}" class="note">… ${rows.length - shown.length} more on the detail sheet</text>`; ty += 3; }
  }
  const notes = [...(piece.notes || [])], lines = []; notes.forEach((n, i) => wrap(`${i + 1}. ${n}`, 112).forEach((l, k) => lines.push([k ? 3 : 0, l])));
  if (lines.length && ty + 9 + lines.length * 4.2 < yMax) { body += `<text x="${tx}" y="${ty + 4}" class="hh">Notes</text>`; lines.forEach(([ind, l], k) => { body += `<text x="${tx + ind}" y="${ty + 9 + k * 4.2}" class="note">${esc(l)}</text>`; }); }
  else if (lines.length) over.push({ notes });
  if (piece.detailRef) body += `<text x="${area.x}" y="${SHEET.h - SHEET.m - 5}" class="note">Slot, pocket, pin hole and sprue sizes: see detail sheet ${esc(piece.detailRef)}.</text>`;
  piece.overflow = over;
  return frame(body, { ...opts, scale: scaleText(s) });
}

// ---------- detail sheet for a mould half: every hole type drawn large with all its sizes ----------
const SQ3 = Math.sqrt(3);
function poly(pts, X, Y, cls = 'edge', close = true) { return `<path d="M${pts.map(([u, v]) => `${X(u).toFixed(2)},${Y(v).toFixed(2)}`).join('L')}${close ? 'Z' : ''}" class="${cls}"/>`; }
function arcPts(cx, cy, r, a0, a1, n = 24) { const pts = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return pts; }
// a box with a caption, its drawing in local mm (v up) scaled to fit above the note lines
function detailBox(x, y, w, h, caption, ext, note, draw) {
  const lines = note ? wrap(note, Math.floor((w - 5) / 1.42)) : [], nh = lines.length * 3.8 + 2;
  const [u0, v0, u1, v1] = ext, aw = w - 6, ah = h - 10 - nh - 3;
  const sc = [10, 8, 6, 5, 4, 3, 2.5, 2, 1.5, 1, 0.75, 0.5].find(k => (u1 - u0) * k <= aw && (v1 - v0) * k <= ah) || 0.5;
  const ox = x + (w - (u1 - u0) * sc) / 2 - u0 * sc, oy = y + 9 + (ah - (v1 - v0) * sc) / 2 + v1 * sc;
  const X = u => ox + u * sc, Y = v => oy - v * sc;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="ol"/><text x="${x + 2.5}" y="${y + 5}" class="vn">${esc(caption)}</text><text x="${x + w - 2.5}" y="${y + h - 2}" class="tl" text-anchor="end">scale ${scaleText(sc)}</text>`
    + draw(X, Y, sc) + lines.map((l, k) => `<text x="${x + 2.5}" y="${y + h - nh - 1 + k * 3.8}" class="note">${esc(l)}</text>`).join('');
}
const dimU = (X, Y, u0, u1, v, off, t) => dimLine(X(u0), Y(v), X(u1), Y(v), 0, off < 0 ? 1 : -1, Math.abs(off), t);
const dimV = (X, Y, v0, v1, u, off, t) => dimLine(X(u), Y(v0), X(u), Y(v1), off < 0 ? -1 : 1, 0, Math.abs(off), t);
const lbl = (X, Y, u, v, t, anchor = 'start') => `<text x="${X(u)}" y="${Y(v)}" class="tl" text-anchor="${anchor}">${esc(t)}</text>`;
const ctr = (X, Y, u0, v0, u1, v1) => `<line x1="${X(u0)}" y1="${Y(v0)}" x2="${X(u1)}" y2="${Y(v1)}" class="ctr"/>`;

// clamp slot: plan from the back face (side face at the bottom) and the view onto the side face
function slotDetail(l, H, insets, bolt) {
  const f = l[0], r = f.d / 2, head = !!f.cb, W = head ? f.cb : f.nut, dp = head ? f.cbDepth : f.nutDepth, inset = insets[0], back = head ? 0 : (f.nut - 0.25) / SQ3 + 0.25, half = W / 2 + 7;
  const c = 2 * half + 22, top = Math.max(inset + (head ? W / 2 : back) + 6, H + 5);
  const insTxt = Math.max(...insets) - Math.min(...insets) > 0.05 ? `${f1(Math.min(...insets))}–${f1(Math.max(...insets))}` : f1(inset);
  return { span: 2, want: 3, caption: `Clamp slot ${ids(l)}: ${head ? 'bolt head side' : 'nut side'}`, ext: [-half - 10, -9, c + half + 24, top + 6],
    note: `U-slot ${f2(f.d)} wide through both halves, open to the side face, centre ${insTxt} from the edge. ${head ? `Socket head cap screw M5 × ${bolt || '?'} ISO 4762 sits in the ${f2(W)} wide pocket, ${f1(dp)} deep from the back face.` : `M5 nut ISO 4032 sits in the ${f2(W)} wide pocket (flats to the sides), ${f1(dp)} deep from the back face.`}`,
    draw: (X, Y) => {
      let g = lbl(X, Y, -half - 8, top + 3.5, 'Plan from the back face') + lbl(X, Y, c - half, top + 3.5, 'Looking at the side face');
      g += poly([[-half, 0], [half, 0]], X, Y, 'edge', false) + poly([[-half, 0], [-half, inset + W / 2 + 5]], X, Y, 'ol', false) + poly([[half, 0], [half, inset + W / 2 + 5]], X, Y, 'ol', false);
      g += poly([[-r, 0], [-r, inset], ...arcPts(0, inset, r, Math.PI, 0), [r, 0]], X, Y, 'edge', false);
      g += head ? poly([[-W / 2, 0], [-W / 2, inset], ...arcPts(0, inset, W / 2, Math.PI, 0), [W / 2, 0]], X, Y, 'edge', false)
        : poly([[-W / 2, 0], [-W / 2, inset + back], [W / 2, inset + back], [W / 2, 0]], X, Y, 'edge', false);
      g += ctr(X, Y, -W / 2 - 2, inset, W / 2 + 2, inset) + ctr(X, Y, 0, -2, 0, inset + W / 2 + 2);
      g += dimV(X, Y, 0, inset, -half, -5, insTxt) + dimU(X, Y, -r, r, 0, -5, f2(f.d));
      g += head ? `<text x="${X(W / 2 * 0.71) + 1.5}" y="${Y(inset + W / 2 * 0.71) - 1}" class="dt">R${f2(W / 2)}</text>` + dimU(X, Y, -W / 2, W / 2, inset + W / 2, 4, f2(W))
        : dimU(X, Y, -W / 2, W / 2, inset + back, 4, f2(W)) + dimV(X, Y, 0, inset + back, half, 5, f2(inset + back));
      g += lbl(X, Y, 0, -8, 'side face (open)', 'middle');
      g += poly([[c - half, 0], [c + half, 0], [c + half, H], [c - half, H]], X, Y, 'ol');
      g += poly([[c - r, 0], [c - r, H - dp], [c - W / 2, H - dp], [c - W / 2, H], [c + W / 2, H], [c + W / 2, H - dp], [c + r, H - dp], [c + r, 0]], X, Y, 'edge', false);
      g += dimV(X, Y, H - dp, H, c + half, 5, f1(dp)) + dimV(X, Y, 0, H, c - half, -5, f1(H)) + dimU(X, Y, c - W / 2, c + W / 2, H, 4, f2(W)) + dimU(X, Y, c - r, c + r, 0, -5, f2(f.d));
      g += lbl(X, Y, c + half + 11, H - 1, 'back face') + lbl(X, Y, c + half + 11, 0.5, 'split face');
      return g; } };
}
function pinDetail(l, H, pk) {
  const f = l[0], r = f.d / 2, R = f.cb / 2, cd = f.cbDepth, P = pk ? pk.depth : 0, pw = pk ? Math.min(pk.w, pk.l) / 2 : 0, half = Math.max(R, pw) + 6;
  const side = s => `<path d="M${s * half},0L${s * r},0L${s * r},${H - cd}L${s * R},${H - cd}L${s * R},${H - P}L${s * (P ? pw : R)},${H - P}L${s * (P ? pw : R)},${H}L${s * half},${H}Z"/>`;
  return { span: 1, want: 2.5, caption: `Pin hole ${ids(l)}: section`, ext: [-half - 10, -9, half + (P ? 16 : 10), H + 9],
    note: `Drill Ø${f2(f.d - 0.2)}, ream Ø${f2(f.d)} H7 through to the cavity (sliding fit). Counterbore Ø${f1(f.cb)} for the pin head, ${f1(cd)} deep from the back face: head plus push-out stroke.`,
    draw: (X, Y) => {
      const sect = s => { const pts = [[s * half, 0], [s * r, 0], [s * r, H - cd], [s * R, H - cd], [s * R, H - P], ...(P ? [[s * pw, H - P], [s * pw, H]] : [[s * R, H]]), [s * half, H]]; return poly(pts, X, Y, 'cut'); };
      let g = sect(-1) + sect(1) + ctr(X, Y, 0, -3, 0, H + 3);
      g += dimU(X, Y, -r, r, 0, -5, `Ø${f2(f.d)} ${f.fit || ''}`) + `<text x="${X(R) + 1}" y="${Y(H - cd) + 3.5}" class="dt">Ø${f1(f.cb)}</text>` + dimV(X, Y, H - cd, H, half, 5, f1(cd)) + dimV(X, Y, 0, H, -half, -5, f1(H));
      if (P) g += dimV(X, Y, H - P, H, half, 12, f1(P)) + dimU(X, Y, -pw, pw, H, 3.5, f1(2 * pw));
      g += lbl(X, Y, -half - 9, H + 4.5, P ? 'back face (strip pocket)' : 'back face') + lbl(X, Y, -half - 9, -7, 'cavity side');
      return g; } };
}
function pocketDetail(l, inside) {
  const pk = l[0], W = pk.w, L = pk.l, R = pk.r, u0 = -W / 2, v0 = -L / 2;
  const us = [...new Set(inside.map(q => +(q.x - pk.x - u0).toFixed(1)))].sort((a, b) => a - b);
  const vsAll = inside.map(q => q.y - pk.y - v0), vs = []; for (const v of vsAll.sort((a, b) => a - b)) if (!vs.length || v - vs[vs.length - 1] > 0.3) vs.push(v);
  const nU = us.length <= 8 ? us.length : 0;
  return { span: 2, want: 2.5, caption: `Strip pocket ${ids(l)}: plan from the back`, ext: [u0 - 12, v0 - 9, -u0 + 4 + Math.min(2, vs.length) * 6, -v0 + 4 + nU * 4.4],
    note: `Pocket ${f1(W)} × ${f1(L)}, ${f1(pk.depth)} deep (the strip sits flush), corners R${f1(R)}: Ø${Math.min(6, 2 * R - 0.2).toFixed(1)} end mill or smaller. Hole positions from the lower left corner; sizes in the hole table.`,
    draw: (X, Y) => {
      const pts = [...arcPts(W / 2 - R, L / 2 - R, R, 0, Math.PI / 2, 8), ...arcPts(-W / 2 + R, L / 2 - R, R, Math.PI / 2, Math.PI, 8), ...arcPts(-W / 2 + R, -L / 2 + R, R, Math.PI, 1.5 * Math.PI, 8), ...arcPts(W / 2 - R, -L / 2 + R, R, 1.5 * Math.PI, 2 * Math.PI, 8)];
      let g = poly(pts, X, Y);
      g += dimU(X, Y, u0, -u0, v0, -5, f1(W)) + dimV(X, Y, v0, -v0, u0, -5, f1(L)) + `<text x="${X(W / 2) + 0.5}" y="${Y(L / 2) - 0.8}" class="dt">R${f1(R)}</text>`;
      const k = X(1) - X(0);
      for (const q of inside) { const u = q.x - pk.x, v = q.y - pk.y, rr = Math.max(q.d / 2, 1); g += `<circle cx="${X(u)}" cy="${Y(v)}" r="${rr * k}" class="edge"/>` + ctr(X, Y, u - rr - 1, v, u + rr + 1, v) + ctr(X, Y, u, v - rr - 1, u, v + rr + 1) + `<text x="${X(u)}" y="${Y(v - rr) + 3.2}" class="lb" text-anchor="middle">${esc(q.label)}</text>`; }
      if (nU) us.forEach((du, j) => { g += dimU(X, Y, u0, u0 + du, -v0, 3 + j * 4.2, f1(du)); });
      if (vs.length <= 2) vs.forEach((dv, j) => { g += dimV(X, Y, v0, v0 + dv, -u0, 4 + j * 6, f1(dv)); });
      return g; } };
}
function sprueDetail(f) {
  const r = f.d / 2, seat = f.seat || 0, ang = (f.seatAngle || 90) / 2 * Math.PI / 180, sl = seat ? (seat / 2 - r) / Math.tan(ang) : 0, len = f.len || 20, vert = f.type === 'sprueV';
  const r2 = Math.max(0.3, r + Math.tan(1.5 * Math.PI / 180) * (len - sl)), mx = Math.max(seat / 2, r, r2);
  return { span: 1, want: 3, caption: `Sprue ${f.label}: section along it`, ext: [-8, vert ? -mx - 4 : -6, len + 4, mx + 11],
    note: `${vert ? 'Through half A, small end at the nozzle.' : 'Half-round in each half; closed, they make the round sprue.'} ${seat ? `${f.seatAngle}° seat for the nozzle, Ø${f1(seat)} at the edge. ` : ''}3° taper. Polish it so the sprue pulls out.`,
    draw: (X, Y) => {
      const prof = seat ? [[0, seat / 2], [sl, r], [len, r2]] : [[0, r], [len, r2]];
      let g = poly(prof, X, Y, 'edge', false) + poly([[0, vert ? -(seat ? seat / 2 : r) : 0], [0, seat ? seat / 2 : r]], X, Y, 'edge', false);
      g += vert ? poly(prof.map(([u, v]) => [u, -v]), X, Y, 'edge', false) : poly([[-2, 0], [len + 3, 0]], X, Y, 'ol', false);
      g += ctr(X, Y, -3, 0, len + 3, 0);
      if (seat) g += dimV(X, Y, vert ? -seat / 2 : 0, seat / 2, 0, -5, vert ? `Ø${f1(seat)}` : `R${f1(seat / 2)}`) + `<text x="${X(sl) + 1}" y="${Y(seat / 2) - 1}" class="dt">${f.seatAngle}°</text>`;
      g += dimV(X, Y, vert ? -r : 0, r, sl + 0.3 * (len - sl), 0.01, '') + `<text x="${X(sl + 0.3 * (len - sl)) + 1}" y="${Y(vert ? -r : 0) + 3.5}" class="dt">${vert ? `Ø${f2(f.d)}` : `R${f2(r)}`}</text>` + dimU(X, Y, 0, len, mx, 6, f1(len)) + `<text x="${X(len) - 1}" y="${Y(r2) - 1.5}" class="dt" text-anchor="end">3°</text>`;
      g += lbl(X, Y, 0, vert ? -mx - 3 : -4, vert ? 'nozzle side (back of half A)' : 'split face · nozzle at the block edge');
      return g; } };
}
function holeDetail(l) {
  const f = l[0], r = f.d / 2, D = f.depth || 10, half = r + 7;
  return { span: 1, want: 3, caption: `${f.fit ? 'Dowel hole' : 'Hole'} ${ids(l)}: section`, ext: [-half - 9, -D - 5, half + 10, 6],
    note: `${f.note || ''}${f.fit ? '. Drill Ø5.8, ream Ø6 H7.' : ''}`,
    draw: (X, Y) => {
      let g = poly([[-half, 0], [-r, 0], [-r, -D], [r, -D], [r, 0], [half, 0], [half, -D - 3], [-half, -D - 3]], X, Y, 'cut') + ctr(X, Y, 0, 3, 0, -D - 4);
      g += dimU(X, Y, -r, r, 0, 4, `Ø${f2(f.d)}${f.fit ? ' ' + f.fit : ''}`) + dimV(X, Y, -D, 0, half, 5, f1(D)) + lbl(X, Y, -half, 1.2, 'split face');
      return g; } };
}
function railDetail(l) {
  const f = l[0], g = f.type === 'groove', w = f.w, h = g ? f.depth : f.h, half = w / 2 + 9;
  return { span: 1, want: 4, caption: `${g ? 'Rail groove' : 'Rail'} ${ids(l)}: section`, ext: [-half - 9, -8, half + 10, h + 8],
    note: g ? `Groove ${f2(w)} wide × ${f2(h)} deep along the bottom face; the base rail slides in it with clearance.` : `Rail ${f2(w)} wide × ${f2(h)} high along the top of the base; the side halves slide on it.`,
    draw: (X, Y) => {
      const pts = g ? [[-half, h + 4], [-half, 0], [-w / 2, 0], [-w / 2, h], [w / 2, h], [w / 2, 0], [half, 0], [half, h + 4]] : [[-half, -5], [-half, 0], [-w / 2, 0], [-w / 2, h], [w / 2, h], [w / 2, 0], [half, 0], [half, -5]];
      let s2 = poly(pts, X, Y, 'cut') + dimU(X, Y, -w / 2, w / 2, g ? 0 : h, g ? -5 : 4, f2(w)) + dimV(X, Y, 0, h, half, 5, f2(h));
      s2 += lbl(X, Y, -half, g ? -4 : 1.2, g ? 'bottom face of the side half' : 'top of the base');
      return s2; } };
}
let ids = list => { const l = list.map(f => f.label); return l.length > 4 ? `${l[0]}…${l[l.length - 1]} (${l.length})` : l.join(', '); };
function howTo(f, alu) {
  switch (f.type) {
    case 'slot': return alu ? 'mill from the back (CNC back side)' : 'printed';
    case 'pinhole': return `drill Ø${f2(f.d - 0.2)}, ream Ø${f2(f.d)} H7, counterbore Ø${f1(f.cb)}`;
    case 'tap': return 'drill Ø4.2, tap M5 by hand';
    case 'pocket': return alu ? `mill, Ø${Math.min(6, 2 * f.r - 0.2).toFixed(1)} end mill or smaller` : 'printed';
    case 'hole': return f.fit ? 'drill Ø5.8, ream Ø6 H7' : alu ? 'drill' : 'printed';
    case 'through': return 'drill Ø5.5 through';
    case 'boss': return 'printed with the half';
    case 'rail': return alu ? 'leave standing when facing the base' : 'printed with the base';
    case 'groove': return alu ? 'mill along the bottom face' : 'printed';
    case 'sprue': case 'sprueV': return alu ? 'CNC with the cavity, polish' : 'printed, polish';
    default: return '';
  }
}
// one or more detail sheets for a mould half; sheet numbers are filled in later ('@@' in the title block)
export function detailSheets(piece, opts) {
  const feats = labelFeatures(piece.features), b = bounds(piece.mesh), H = b.max[2] - b.min[2], alu = !!opts.alu;
  const by = fn => { const g = new Map(); for (const f of feats) { const k = fn(f); if (k == null) continue; (g.get(k) || g.set(k, []).get(k)).push(f); } return [...g.values()]; };
  const insetOf = f => f.dir[0] ? (f.dir[0] < 0 ? f.x - b.min[0] : b.max[0] - f.x) : (f.dir[1] < 0 ? f.y - b.min[1] : b.max[1] - f.y);
  const pockets = feats.filter(f => f.type === 'pocket'), inPk = (pk, q) => Math.abs(q.x - pk.x) <= pk.w / 2 && Math.abs(q.y - pk.y) <= pk.l / 2;
  const boxes = [];
  for (const l of by(f => f.type === 'slot' ? `${f.cb || f.nut}|${f.cbDepth || f.nutDepth}` : null)) boxes.push(slotDetail(l, H, l.map(insetOf), opts.slotBolt));
  for (const l of by(f => f.type === 'pinhole' ? `${f.d}|${f.cb}|${f.cbDepth.toFixed(1)}` : null)) boxes.push(pinDetail(l, H, pockets.find(p => inPk(p, l[0]))));
  for (const f of feats.filter(f => f.type === 'sprue' || f.type === 'sprueV')) boxes.push(sprueDetail(f));
  for (const l of by(f => f.type === 'hole' ? `${f.d}|${f.depth}|${f.fit || ''}` : null)) boxes.push(holeDetail(l));
  for (const l of by(f => f.type === 'rail' || f.type === 'groove' ? `${f.type}|${f.w}` : null)) boxes.push(railDetail(l));
  for (const l of by(f => f.type === 'pocket' ? `${f.x}|${f.y}` : null)) boxes.push(pocketDetail(l, feats.filter(q => (q.type === 'tap' || q.type === 'pinhole') && inPk(l[0], q))));
  const gx = SHEET.m + 6, gy = SHEET.m + 14, gw = SHEET.w - 2 * SHEET.m - SHEET.tb[0] - 16, gBot = SHEET.h - SHEET.m - 6, hw = (gw - 4) / 2;
  // right column of the first sheet: feature summary, leftover hole rows and notes; detail boxes may use the room under it
  const tx = SHEET.w - SHEET.m - SHEET.tb[0], tw = SHEET.tb[0], rh = 4.6, isoTop = SHEET.h - SHEET.m - SHEET.tb[1] - ISO_H - 3;
  let ty = SHEET.m + 16, side1 = '';
  { const sum = new Map(); for (const f of feats) { const k = describe(f); const g = sum.get(k); if (g) g.push(f); else sum.set(k, [f]); }
    side1 += `<text x="${tx}" y="${ty + 2.5}" class="hh">Feature summary</text>`; ty += 4;
    side1 += `<rect x="${tx}" y="${ty}" width="${tw}" height="${rh}" fill="#eee" class="thin"/><text x="${tx + 1}" y="${ty + 3.3}" class="hh">Qty</text><text x="${tx + 9}" y="${ty + 3.3}" class="hh">Feature</text><text x="${tx + 98}" y="${ty + 3.3}" class="hh">How</text>`;
    for (const [k, l] of sum) { ty += rh; side1 += `<rect x="${tx}" y="${ty}" width="${tw}" height="${rh}" fill="none" class="thin"/><text x="${tx + 1}" y="${ty + 3.3}" class="ht">${l.length}</text><text x="${tx + 9}" y="${ty + 3.3}" class="ht">${esc(k.slice(0, 56))}</text><text x="${tx + 98}" y="${ty + 3.3}" class="ht">${esc(howTo(l[0], alu).slice(0, 46))}</text>`; }
    ty += rh + 8;
    for (const o of piece.overflow || []) {
      if (o.rows) { const room = Math.floor((isoTop - 6 - ty) / rh) - 2; if (room < 1) continue; const t = holeTable(o.rows.slice(0, room), tx, ty + 4, tw, o.title + ' (continued)'); side1 += t.svg; ty += t.h + 6; }
      if (o.notes) { side1 += `<text x="${tx}" y="${ty + 4}" class="hh">Notes</text>`; let ln = 0; o.notes.forEach((n, i) => { for (const [k, l] of wrap(`${i + 1}. ${n}`, 112).entries()) { if (ty + 9 + ln * 4.2 > isoTop - 4) return; side1 += `<text x="${tx + (k ? 3 : 0)}" y="${ty + 9 + ln * 4.2}" class="note">${esc(l)}</text>`; ln++; } }); ty += 9 + ln * 4.2 + 2; }
    } }
  const pack = fct => {
    for (const bx of boxes) { const w = bx.span === 2 ? gw : hw, [u0, v0, u1, v1] = bx.ext, nl = bx.note ? wrap(bx.note, Math.floor((w - 5) / 1.42)).length : 0, sc = Math.min((bx.want || 2) * fct, (w - 6) / (u1 - u0));
      bx.h = Math.min(gBot - gy, Math.max(45, (v1 - v0) * sc + 13 + nl * 3.8 + 2 + 4)); }
    // each sheet: the left area takes full-width boxes and rows of two half boxes; the right column above the 3D views takes half boxes one by one
    const sheets = [], newSheet = () => { const sh = { y: gy, ry: sheets.length ? gy : ty, list: [], open: null }; sheets.push(sh); return sh; };
    for (const bx of boxes.filter(q => q.span === 2)) { const sh = sheets.find(q => q.y + bx.h <= gBot) || newSheet(); sh.list.push({ bx, x: gx, y: sh.y, w: gw, h: bx.h }); sh.y += bx.h + 4; }
    for (const bx of boxes.filter(q => q.span === 1).sort((p, q) => q.h - p.h)) {
      let sh = sheets.find(q => q.open && q.open.h >= bx.h);
      if (sh) { sh.list.push({ bx, x: gx + hw + 4, y: sh.open.y, w: hw, h: sh.open.h }); sh.open = null; continue; }
      sh = sheets.find(q => q.ry + bx.h <= isoTop - 4);
      if (sh) { sh.list.push({ bx, x: tx, y: sh.ry, w: tw, h: bx.h }); sh.ry += bx.h + 4; continue; }
      sh = sheets.find(q => !q.open && q.y + bx.h <= gBot) || newSheet();
      if (!sh.open && sh.y + bx.h <= gBot) { sh.list.push({ bx, x: gx, y: sh.y, w: hw, h: bx.h }); sh.open = { y: sh.y, h: bx.h }; sh.y += bx.h + 4; }
    }
    if (!sheets.length) newSheet();
    // stretch each column to the room it has, so the details come out as large as they can
    for (const sh of sheets) for (const [isL, y0, y1] of [[true, gy, gBot], [false, sh === sheets[0] ? ty : gy, isoTop - 4]]) {
      const its = sh.list.filter(it => (it.x === tx) !== isL); if (!its.length) continue;
      const used = Math.max(...its.map(it => it.y + it.h)) - y0, k = Math.min(1.6, (y1 - y0) / used);
      if (k > 1.02) for (const it of its) { it.y = y0 + (it.y - y0) * k; it.h = it.h * k - 4 * (k - 1); } }
    return sheets.map(q => q.list);
  };
  // the largest scale that fits on one sheet, or else on two
  const F = [1, 0.85, 0.7, 0.6, 0.5, 0.4]; let pages = null;
  for (const lim of [1, 2, 99]) { for (const fct of F) { const pg = pack(fct); if (pg.length <= lim) { pages = pg; break; } } if (pages) break; }
  return pages.map((list, pi) => {
    let body = `<text x="${SHEET.m + 6}" y="${SHEET.m + 8}" class="vn" style="font-size:5px">${esc(piece.title)}: details${pages.length > 1 ? ` (${pi + 1} of ${pages.length})` : ''}</text>`;
    for (const it of list) body += detailBox(it.x, it.y, it.w, it.h, it.bx.caption, it.bx.ext, it.bx.note, it.bx.draw);
    body += isoBoxes(piece.mesh, opts).svg + (pi === 0 ? side1 : '');
    return frame(body, { ...opts, title: opts.title + (pages.length > 1 ? ` (${pi + 1}/${pages.length})` : ''), scale: 'as noted' });
  });
}

// pin: a simple turned part, drawn from its numbers
export function pinSheet(pin, opts) {
  const m = pin.meta, L = m.L, s = [10, 8, 6, 5, 4, 3, 2].find(k => L * k <= 250) || 2, x0 = 50, yc = 105, H = m.dk / 2, Rs = m.D / 2;
  const X = v => x0 + v * s, Y = v => yc - v * s;
  const tipL = m.kind === 'screw' ? m.len : 0, rT = (m.dTip || m.D) / 2, rE = (m.dEnd || m.D) / 2;
  let pts = [[0, H], [m.k, H], [m.k, Rs], [L - tipL, Rs]];
  if (tipL) pts.push([L - tipL, rT], [L, rE]); else pts.push([L, Rs]);
  const top = pts.map(([u, v]) => `${X(u).toFixed(2)},${Y(v).toFixed(2)}`).join(' L'), bot = [...pts].reverse().map(([u, v]) => `${X(u).toFixed(2)},${Y(-v).toFixed(2)}`).join(' L');
  let body = `<text x="${SHEET.m + 6}" y="${SHEET.m + 8}" class="vn" style="font-size:5px">${esc(pin.title)}${pin.qty > 1 ? ` · ${pin.qty} off` : ''}</text>
    <path d="M${top} L${bot} Z" class="edge"/><line x1="${X(m.k)}" y1="${Y(H)}" x2="${X(m.k)}" y2="${Y(-H)}" class="edge"/>${tipL ? `<line x1="${X(L - tipL)}" y1="${Y(Rs)}" x2="${X(L - tipL)}" y2="${Y(-Rs)}" class="edge"/>` : ''}
    <line x1="${X(-3)}" y1="${yc}" x2="${X(L + 3)}" y2="${yc}" class="ctr"/>`;
  body += dimLine(X(0), Y(-H), X(L), Y(-H), 0, 1, 14, `${f2(L)} (cut length)`);
  body += dimLine(X(0), Y(-H), X(m.k), Y(-H), 0, 1, 6, f1(m.k));
  if (tipL) body += dimLine(X(L - tipL), Y(-Rs), X(L), Y(-Rs), 0, 1, 6, f2(tipL));
  body += dimLine(X(0), Y(-H), X(0), Y(H), -1, 0, 6, `Ø${f1(m.dk)}`);
  body += dimLine(X(m.k + 2), Y(-Rs), X(m.k + 2), Y(Rs), 1, 0, 0, '') + `<text x="${X(m.k + 4)}" y="${Y(Rs) - 2}" class="dt">Ø${f1(m.D)}</text>`;
  if (tipL) body += `<text x="${X(L) + 3}" y="${Y(rE) - 2}" class="dt">tip Ø${f2(m.dTip)} → Ø${f2(m.dEnd)}</text>`;
  const notes = [`Stock: ${m.stock} (Meusburger E1710 / ISO 6751 headed ejector pin).`, `Cut to ${f2(L)} mm from under the head${m.kind === 'screw' ? `; turn the tip to Ø${f2(m.dTip)} at the shoulder, tapering to Ø${f2(m.dEnd)} at the end.` : '; the face finishes flush with the part. Grind it to follow the part shape if it is not flat.'}`, m.kind === 'screw' ? 'Moulds the screw hole and also pushes the part out.' : 'Ejector pin: pushes the part out.', 'Sliding fit in a reamed H7 hole.'];
  body += `<text x="${SHEET.m + 10}" y="200" class="hh">Notes</text>` + notes.map((n, i) => `<text x="${SHEET.m + 10}" y="${206 + i * 4.6}" class="note">${i + 1}. ${esc(n)}</text>`).join('');
  body += isoBoxes(pin.faces || pin.mesh, opts).svg;
  return frame(body, { ...opts, scale: `${s}:1` });
}

export function wrap(t, n) { const out = []; let cur = ''; for (const w of String(t).split(' ')) { if ((cur + ' ' + w).trim().length > n && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); } if (cur) out.push(cur); return out; }
export function bounds(mesh) { const v = mesh.vert, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < v.length; i += 3) for (let k = 0; k < 3; k++) { if (v[i + k] < mn[k]) mn[k] = v[i + k]; if (v[i + k] > mx[k]) mx[k] = v[i + k]; } return { min: mn, max: mx }; }

// assembly overview: the halves closed (front view), the parts list and the hardware
export function assemblySheet(pieces, bom, opts) {
  let body = `<text x="${SHEET.m + 6}" y="${SHEET.m + 8}" class="vn" style="font-size:5px">${esc(opts.part)}: assembly and parts list</text>`;
  // front and top view of the whole mould
  const all = { vert: [], tri: [] }; let off = 0;
  for (const p of pieces) { const v = p.mesh.vert, t = p.mesh.tri; for (let i = 0; i < v.length; i++) all.vert.push(v[i]); for (let i = 0; i < t.length; i++) all.tri.push(t[i] + off); off += v.length / 3; }
  const mesh = { vert: new Float32Array(all.vert), tri: new Uint32Array(all.tri) }, b = bounds(mesh);
  const views = { top: { size: VIEWS.top.size(b), segs: viewEdges(mesh, 'top', b) }, front: { size: VIEWS.front.size(b), segs: viewEdges(mesh, 'front', b) }, side: { size: VIEWS.side.size(b), segs: viewEdges(mesh, 'side', b) } };
  const { s, pos } = layoutViews(views, { x: SHEET.m + 8, y: SHEET.m + 12, w: 230, h: 240 });
  if (opts.asm) { const iy = SHEET.m + 18 + 5 * (bom.length + 2) + (opts.notes || []).reduce((a, n) => a + wrap(n, 100).length, 0) * 4.4 + 4, ih = SHEET.h - SHEET.m - SHEET.tb[1] - 4 - iy;
    if (ih > 50) body += isoAsmSvg(opts.asm.data, null, SHEET.w - SHEET.m - 160, iy, 156, ih, 'Exploded 3D view (numbers = parts list)', opts.asm.balloons || []); }
  for (const [k, vw] of Object.entries(views)) { const [x0, y0] = pos[k], sz = vw.size; body += `<text x="${x0}" y="${y0 - 3}" class="vn">${esc(k === 'top' ? 'View from the top (closed)' : VIEWS[k].name)}</text>` + drawView(vw.segs, sz, s, x0, y0) + dimLine(x0, y0 + sz[1] * s, x0 + sz[0] * s, y0 + sz[1] * s, 0, 1, 6, f1(sz[0])); if (k !== 'side') body += dimLine(x0, y0 + sz[1] * s, x0, y0, -1, 0, 6, f1(sz[1])); }
  // parts list
  const x = SHEET.w - SHEET.m - 160, w = 156, rh = 5; let y = SHEET.m + 18;
  body += `<text x="${x}" y="${y - 2}" class="hh">Parts list</text><rect x="${x}" y="${y}" width="${w}" height="${rh}" fill="#eee" class="thin"/><text x="${x + 1}" y="${y + 3.5}" class="hh">Pos</text><text x="${x + 10}" y="${y + 3.5}" class="hh">Qty</text><text x="${x + 20}" y="${y + 3.5}" class="hh">Item</text><text x="${x + 110}" y="${y + 3.5}" class="hh">Drawing / note</text>`;
  bom.forEach((r, i) => { const yy = y + rh * (i + 1); body += `<rect x="${x}" y="${yy}" width="${w}" height="${rh}" fill="none" class="thin"/><text x="${x + 1}" y="${yy + 3.5}" class="ht">${i + 1}</text><text x="${x + 11}" y="${yy + 3.5}" class="ht">${esc(r[0])}</text><text x="${x + 20}" y="${yy + 3.5}" class="ht">${esc(String(r[1]).slice(0, 62))}</text><text x="${x + 110}" y="${yy + 3.5}" class="ht">${esc(String(r[2]).slice(0, 30))}</text>`; });
  y += rh * (bom.length + 2);
  let ln = 0; (opts.notes || []).forEach(n => { for (const line of wrap(n, 100)) { body += `<text x="${x}" y="${y + ln * 4.4}" class="note">${esc(line)}</text>`; ln++; } });
  return frame(body, { ...opts, scale: scaleText(s) });
}
