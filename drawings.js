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
};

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
      if (vis) { if (!run) run = [x, y]; run[2] = x; run[3] = y; }
      else if (run) { if (run[2] !== undefined) segs.push(run); run = null; }
    }
    if (run && run[2] !== undefined) segs.push(run);
  }
  return segs;
}

// ---------- sheet layout ----------
const SHEET = { w: 420, h: 297, m: 10, tb: [170, 46] };
const SCALES = [10, 5, 4, 2, 1.5, 1, 0.75, 0.5, 0.4, 0.25, 0.2, 0.1];
const scaleText = s => s >= 1 ? `${s}:1` : `1:${f1(1 / s)}`;

function titleBlock(info) {
  const [tw, th] = SHEET.tb, x = SHEET.w - SHEET.m - tw, y = SHEET.h - SHEET.m - th, r = (yy, a, bv) => `<text x="${x + 3}" y="${y + yy}" class="tl">${esc(a)}</text><text x="${x + 42}" y="${y + yy}" class="tv">${esc(bv)}</text>`;
  return `<g><rect x="${x}" y="${y}" width="${tw}" height="${th}" class="frame"/>${[7.5, 15, 22.5, 30, 37.5].map(yy => `<line x1="${x}" y1="${y + yy}" x2="${x + tw}" y2="${y + yy}" class="thin"/>`).join('')}<line x1="${x + 40}" y1="${y}" x2="${x + 40}" y2="${y + th}" class="thin"/>
    ${r(5.5, 'Drawing', info.title)}${r(13, 'Part / mould', info.part)}${r(20.5, 'Material', info.material)}${r(28, 'Scale · sheet', `${info.scale} · ${info.sheet}`)}${r(35.5, 'Units · tolerance', 'mm · ISO 2768-m unless noted')}${r(43, 'Date · made by', `${info.date} · mould generator`)}</g>`;
}
function frame(body, info) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHEET.w} ${SHEET.h}" width="${SHEET.w}mm" height="${SHEET.h}mm" class="sheet">
  <style>.frame{fill:none;stroke:#000;stroke-width:.5}.thin{stroke:#000;stroke-width:.18}.edge{stroke:#000;stroke-width:.3;fill:none;stroke-linecap:round}.dim{stroke:#000;stroke-width:.15;fill:none}.ctr{stroke:#000;stroke-width:.13;stroke-dasharray:4 1 .6 1;fill:none}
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

// one sheet for a mould piece (or insert/strip): views, overall sizes, hole labels, hole table, notes
export function pieceSheet(piece, opts) {
  const mesh = piece.mesh, b = bounds(mesh), feats = (piece.features || []).map((f, i) => ({ ...f, label: (f.face === 'back' ? 'B' : 'H') + (i + 1) }));
  const front = feats.filter(f => f.face !== 'back'), backF = feats.filter(f => f.face === 'back');
  const wantBack = backF.length > 0;
  const views = {}; for (const k of ['top', 'front', 'side', ...(wantBack ? ['back'] : [])]) views[k] = { size: VIEWS[k].size(b), segs: viewEdges(mesh, k, b) };
  const area = { x: SHEET.m + 10, y: SHEET.m + 14, w: SHEET.w - 2 * SHEET.m - 136, h: SHEET.h - 2 * SHEET.m - SHEET.tb[1] - 30 };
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
  // hole labels and centre marks
  const tabs = []; let ty = SHEET.m + 16; const tx = SHEET.w - SHEET.m - 122, tw = 118;
  for (const [k, list, title] of [['top', front, piece.holesTitle || 'Holes from the cavity side (0,0 at the lower left corner of that view)'], ['back', backF, 'Holes from the back (0,0 at the lower left corner of that view)']]) {
    if (!list.length || !views[k]) continue;
    const { rows, marks } = holeRows(list, b, k), [x0, y0] = pos[k], sz = views[k].size;
    for (const m of marks) { const cx = x0 + m.x * s, cy = y0 + (sz[1] - m.y) * s, r = Math.max(1.5, m.d * s / 2 + 1.2);
      if (m.corner) { body += `<text x="${cx + 1}" y="${cy - 1}" class="lb">${esc(m.id)}</text>`; continue; }
      body += `<line x1="${cx - r}" y1="${cy}" x2="${cx + r}" y2="${cy}" class="ctr"/><line x1="${cx}" y1="${cy - r}" x2="${cx}" y2="${cy + r}" class="ctr"/><text x="${cx + r * 0.7 + 0.8}" y="${cy - r * 0.7 - 0.6}" class="lb">${esc(m.id)}</text>`; }
    const t = holeTable(rows, tx, ty + 4, tw, title); body += t.svg; ty += t.h + 6;
  }
  const notes = [...(piece.notes || [])];
  if (notes.length) { body += `<text x="${tx}" y="${ty + 4}" class="hh">Notes</text>`; let ln = 0; notes.forEach((n, i) => { for (const [k, line] of wrap(`${i + 1}. ${n}`, 78).entries()) { body += `<text x="${tx + (k ? 3 : 0)}" y="${ty + 9 + ln * 4.2}" class="note">${esc(line)}</text>`; ln++; } }); }
  return frame(body, { ...opts, scale: scaleText(s) });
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
  for (const [k, vw] of Object.entries(views)) { const [x0, y0] = pos[k], sz = vw.size; body += `<text x="${x0}" y="${y0 - 3}" class="vn">${esc(k === 'top' ? 'View from the top (closed)' : VIEWS[k].name)}</text>` + drawView(vw.segs, sz, s, x0, y0) + dimLine(x0, y0 + sz[1] * s, x0 + sz[0] * s, y0 + sz[1] * s, 0, 1, 6, f1(sz[0])); if (k !== 'side') body += dimLine(x0, y0 + sz[1] * s, x0, y0, -1, 0, 6, f1(sz[1])); }
  // parts list
  const x = SHEET.w - SHEET.m - 160, w = 156, rh = 5; let y = SHEET.m + 18;
  body += `<text x="${x}" y="${y - 2}" class="hh">Parts list</text><rect x="${x}" y="${y}" width="${w}" height="${rh}" fill="#eee" class="thin"/><text x="${x + 1}" y="${y + 3.5}" class="hh">Pos</text><text x="${x + 10}" y="${y + 3.5}" class="hh">Qty</text><text x="${x + 20}" y="${y + 3.5}" class="hh">Item</text><text x="${x + 110}" y="${y + 3.5}" class="hh">Drawing / note</text>`;
  bom.forEach((r, i) => { const yy = y + rh * (i + 1); body += `<rect x="${x}" y="${yy}" width="${w}" height="${rh}" fill="none" class="thin"/><text x="${x + 1}" y="${yy + 3.5}" class="ht">${i + 1}</text><text x="${x + 11}" y="${yy + 3.5}" class="ht">${esc(r[0])}</text><text x="${x + 20}" y="${yy + 3.5}" class="ht">${esc(String(r[1]).slice(0, 62))}</text><text x="${x + 110}" y="${yy + 3.5}" class="ht">${esc(String(r[2]).slice(0, 30))}</text>`; });
  y += rh * (bom.length + 2);
  let ln = 0; (opts.notes || []).forEach(n => { for (const line of wrap(n, 100)) { body += `<text x="${x}" y="${y + ln * 4.4}" class="note">${esc(line)}</text>`; ln++; } });
  return frame(body, { ...opts, scale: scaleText(s) });
}
