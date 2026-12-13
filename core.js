// Mould generator geometry core. Pure functions over manifold-3d; runs in browser and node.
// Mould frame: draw (opening) axis = +Z, parting plane z = zp. Half A is above (z>=zp), half B below.

export const MACHINES = {
  hp38: { name: 'HoliPress 38', shot: 38, nozzle: 3, seat: 'cone', seatD: 13, seatAngle: 90, mode: 'vice',
    fit: d => { const out = []; if (d.h > 190) out.push(`Mould is ${f(d.h)} mm tall under the nozzle; max 190 mm`); if (d.h < 10) out.push('Mould under 10 mm'); return out; },
    note: 'Height under nozzle 0–190 mm, mould 10–200 mm. Clamp width: check your vice.' },
  mini: { name: 'Injection Mini V2', shot: 80, nozzle: 4, seat: 'cone', seatD: 12, seatAngle: 90, mode: 'vice',
    fit: d => { const out = []; const [a, b] = [d.w, d.d].sort((x, y) => x - y); if (a > 160 || b > 260) out.push(`Footprint ${f(d.w)} × ${f(d.d)} mm exceeds 160 × 260 mm mould space`); if (d.h > 180) out.push(`Mould ${f(d.h)} mm tall; mould space is 180 mm`); return out; },
    note: 'Mould space 160 × 260 × 180 mm. Nozzle tip size and taper not published: measure and set them.' }
};
export const PLASTICS = { PP: 1.5, HDPE: 2.0, LDPE: 2.0, ABS: 0.5, PS: 0.5, PA6: 1.2, POM: 2.0, TPU: 1.0, PLA: 0.4, PETG: 0.5 };
export const MOULD_MATS = {
  sla: { name: 'SLA print (high-temp resin)', wall: 15, roof: 12, recDraft: 2, vent: 0.1, ventLand: 1.5, ventRelief: 0.5, ventW: 4, pinClear: 0.15, pins: 'printed', minRunner: 4 },
  alu: { name: 'Aluminium (CNC)', wall: 12, roof: 10, recDraft: 1, vent: 0.03, ventLand: 1, ventRelief: 0.4, ventW: 5, pinClear: 0.01, pins: 'dowel', minRunner: 4 }
};
const f = x => (Math.round(x * 10) / 10).toString();
const D2R = Math.PI / 180;

// ---------- mesh helpers ----------
export function parseSTL(buf) {
  const dv = new DataView(buf);
  const isBin = buf.byteLength >= 84 && 84 + dv.getUint32(80, true) * 50 === buf.byteLength;
  let pos;
  if (isBin) {
    const n = dv.getUint32(80, true); pos = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = dv.getFloat32(84 + i * 50 + 12 + k * 4, true);
  } else {
    const txt = new TextDecoder().decode(buf); const a = [];
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g; let m;
    while ((m = re.exec(txt))) a.push(+m[1], +m[2], +m[3]);
    if (!a.length) throw new Error('No triangles found in this STL');
    pos = new Float32Array(a);
  }
  return weld(pos);
}
export function weld(pos, rel = 1e-7) {
  let mn = Infinity, mx = -Infinity; for (const v of pos) { if (v < mn) mn = v; if (v > mx) mx = v; }
  const q = Math.max(1e-6, (mx - mn) * rel), map = new Map(), verts = [], tri = new Uint32Array(pos.length / 3);
  for (let i = 0; i < pos.length; i += 3) {
    const key = Math.round(pos[i] / q) + ',' + Math.round(pos[i + 1] / q) + ',' + Math.round(pos[i + 2] / q);
    let id = map.get(key); if (id === undefined) { id = verts.length / 3; map.set(key, id); verts.push(pos[i], pos[i + 1], pos[i + 2]); }
    tri[i / 3] = id;
  }
  // drop degenerate triangles
  const keep = []; for (let t = 0; t < tri.length; t += 3) { const a = tri[t], b = tri[t + 1], c = tri[t + 2]; if (a !== b && b !== c && a !== c) keep.push(a, b, c); }
  return { vert: new Float32Array(verts), tri: new Uint32Array(keep) };
}
// ---------- 3MF (zip with XML) ----------
async function unzip(buf) {
  const dv = new DataView(buf), u8 = new Uint8Array(buf), out = new Map();
  let e = -1; for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This 3MF is not a valid zip file.');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    if (!/\.model$/i.test(name)) continue;
    const ds = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true), data = u8.subarray(ds, ds + csize);
    let bytes;
    if (method === 0) bytes = data;
    else if (method === 8) bytes = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    else throw new Error('This 3MF uses a compression the app cannot read.');
    out.set('/' + name.replace(/^\//, ''), new TextDecoder().decode(bytes));
  }
  return out;
}
const UNITS = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
export async function parse3MF(buf) {
  const files = await unzip(buf); if (!files.size) throw new Error('No 3D model found in this 3MF.');
  const attr = (s, a) => { const m = new RegExp('(?:^|\\s)' + a + '="([^"]*)"').exec(s); return m ? m[1] : null; };
  const mat = s => { if (!s) return null; const v = s.trim().split(/\s+/).map(Number); return v.length === 12 ? v : null; };
  const mul = (a, b) => { if (!a) return b; if (!b) return a; // row vectors: p·a·b
    const A = [[a[0], a[1], a[2]], [a[3], a[4], a[5]], [a[6], a[7], a[8]], [a[9], a[10], a[11]]], B = [[b[0], b[1], b[2]], [b[3], b[4], b[5]], [b[6], b[7], b[8]], [b[9], b[10], b[11]]], r = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) r.push(A[i][0] * B[0][j] + A[i][1] * B[1][j] + A[i][2] * B[2][j] + (i === 3 ? B[3][j] : 0));
    return r; };
  const objs = new Map(); let unit = 1, root = '/3D/3dmodel.model';
  for (const [path, xml] of files) {
    const mh = /<model\b[^>]*>/.exec(xml); if (mh && attr(mh[0], 'unit') && path === root) unit = UNITS[attr(mh[0], 'unit')] ?? 1;
    const re = /<object\b([^>]*)>([\s\S]*?)<\/object>/g; let m;
    while ((m = re.exec(xml))) {
      const id = attr(m[1], 'id'), body = m[2], o = { verts: null, tris: null, comps: [] };
      const vs = /<vertices>([\s\S]*?)<\/vertices>/.exec(body);
      if (vs) { const v = []; const r2 = /<vertex\b([^>]*)\/?>/g; let q; while ((q = r2.exec(vs[1]))) v.push(+attr(q[1], 'x'), +attr(q[1], 'y'), +attr(q[1], 'z')); o.verts = v;
        const ts = /<triangles>([\s\S]*?)<\/triangles>/.exec(body), t = []; if (ts) { const r3 = /<triangle\b([^>]*)\/?>/g; while ((q = r3.exec(ts[1]))) t.push(+attr(q[1], 'v1'), +attr(q[1], 'v2'), +attr(q[1], 'v3')); } o.tris = t; }
      const r4 = /<component\b([^>]*)\/?>/g; let c; while ((c = r4.exec(body))) o.comps.push({ id: attr(c[1], 'objectid'), path: attr(c[1], 'p:path') || path, tf: mat(attr(c[1], 'transform')) });
      objs.set(path + '#' + id, o);
    }
  }
  const pos = [];
  const emit = (key, tf, depth = 0) => { const o = objs.get(key); if (!o || depth > 20) return;
    if (o.verts) { const v = o.verts, P = i => { const x = v[i * 3], y = v[i * 3 + 1], z = v[i * 3 + 2]; return tf ? [x * tf[0] + y * tf[3] + z * tf[6] + tf[9], x * tf[1] + y * tf[4] + z * tf[7] + tf[10], x * tf[2] + y * tf[5] + z * tf[8] + tf[11]] : [x, y, z]; };
      for (const i of o.tris) pos.push(...P(i)); }
    for (const c of o.comps) emit(c.path + '#' + c.id, mul(c.tf, tf), depth + 1); };
  const rx = files.get(root) || [...files.values()][0], items = /<build\b[^>]*>([\s\S]*?)<\/build>/.exec(rx);
  if (items) { const r5 = /<item\b([^>]*)\/?>/g; let it; while ((it = r5.exec(items[1]))) emit((attr(it[1], 'p:path') || root) + '#' + attr(it[1], 'objectid'), mat(attr(it[1], 'transform'))); }
  if (!pos.length) for (const k of objs.keys()) emit(k, null);
  if (!pos.length) throw new Error('No triangles found in this 3MF.');
  const f = new Float32Array(pos); if (unit !== 1) for (let i = 0; i < f.length; i++) f[i] *= unit;
  return weld(f);
}
// ---------- repair for scans and broken exports: duplicate faces, mixed-up winding, open holes ----------
export function repairMesh(mesh) {
  const { vert: v } = mesh; let t = Array.from(mesh.tri); const n0 = t.length / 3, rep = { dups: 0, flipped: 0, holes: 0, holeTris: 0 };
  // duplicate faces (same three corners)
  const seen = new Set(), keep = [];
  for (let i = 0; i < t.length; i += 3) { const k = [t[i], t[i + 1], t[i + 2]].sort((a, b) => a - b).join(','); if (seen.has(k)) { rep.dups++; continue; } seen.add(k); keep.push(t[i], t[i + 1], t[i + 2]); }
  t = keep.slice();
  // consistent winding: neighbours across an edge must run it the opposite way
  const nT = t.length / 3, ekey = (a, b) => a < b ? a + ',' + b : b + ',' + a, edges = new Map();
  for (let f = 0; f < nT; f++) for (let k = 0; k < 3; k++) { const a = t[f * 3 + k], b = t[f * 3 + (k + 1) % 3], key = ekey(a, b); (edges.get(key) || edges.set(key, []).get(key)).push(f); }
  const dirOf = (f, a, b) => { for (let k = 0; k < 3; k++) if (t[f * 3 + k] === a && t[f * 3 + (k + 1) % 3] === b) return 1; return -1; };
  const done = new Uint8Array(nT), flip = f => { const x = t[f * 3 + 1]; t[f * 3 + 1] = t[f * 3 + 2]; t[f * 3 + 2] = x; };
  for (let s = 0; s < nT; s++) { if (done[s]) continue; done[s] = 1; const st = [s], comp = [s];
    while (st.length) { const f = st.pop(); for (let k = 0; k < 3; k++) { const a = t[f * 3 + k], b = t[f * 3 + (k + 1) % 3], nb = edges.get(ekey(a, b)); if (nb.length !== 2) continue; const g = nb[0] === f ? nb[1] : nb[0]; if (done[g]) continue;
      if (dirOf(g, a, b) === 1) { flip(g); rep.flipped++; } done[g] = 1; st.push(g); comp.push(g); } }
    // each piece should enclose positive volume
    let vol = 0; for (const f of comp) { const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3; vol += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]); }
    if (vol < 0) for (const f of comp) flip(f); }
  // holes: edges used by one face only, chained into loops and closed with a fan to the loop centre
  const half = new Map(); for (let f = 0; f < nT; f++) for (let k = 0; k < 3; k++) { const a = t[f * 3 + k], b = t[f * 3 + (k + 1) % 3]; half.set(a + '>' + b, 1); }
  // boundary edges run opposite to their face edge; follow edges (not vertices) so holes touching at a corner still close
  const out = new Map(); let nb = 0; for (const key of half.keys()) { const [a, b] = key.split('>').map(Number); if (!half.has(b + '>' + a)) { (out.get(b) || out.set(b, []).get(b)).push(a); nb++; } }
  const verts = Array.from(v);
  for (const s of [...out.keys()]) while ((out.get(s) || []).length) { const loop = [s]; let c = out.get(s).pop(), guard = 0;
    while (c !== s && guard++ < 100000) { loop.push(c); const nx = out.get(c); if (!nx || !nx.length) { c = null; break; } c = nx.pop(); }
    if (c !== s || loop.length < 3) continue;
    let cx = 0, cy = 0, cz = 0; for (const i of loop) { cx += v[i * 3]; cy += v[i * 3 + 1]; cz += v[i * 3 + 2]; } const ci = verts.length / 3; verts.push(cx / loop.length, cy / loop.length, cz / loop.length);
    for (let k = 0; k < loop.length; k++) { t.push(loop[k], loop[(k + 1) % loop.length], ci); rep.holeTris++; } rep.holes++; }
  rep.flipped = 0; for (let f = 0; f < nT; f++) { const a = keep[f * 3], b = keep[f * 3 + 1], c = keep[f * 3 + 2], x = t[f * 3], y = t[f * 3 + 1], z = t[f * 3 + 2]; if (!((x === a && y === b) || (x === b && y === c) || (x === c && y === a))) rep.flipped++; }
  rep.changed = rep.dups + rep.flipped + rep.holes > 0; rep.faces = n0;
  return { mesh: { vert: new Float32Array(verts), tri: new Uint32Array(t) }, rep };
}
export function reweld(mesh, rel) { const { vert: v, tri: t } = mesh, pos = new Float32Array(t.length * 3); for (let i = 0; i < t.length; i++) { pos[i * 3] = v[t[i] * 3]; pos[i * 3 + 1] = v[t[i] * 3 + 1]; pos[i * 3 + 2] = v[t[i] * 3 + 2]; } return weld(pos, rel); }
export function toManifold(M, mesh) {
  const m = new M.Mesh({ numProp: 3, vertProperties: mesh.vert, triVerts: mesh.tri });
  m.merge();
  try { return new M.Manifold(m); }
  catch (e) { throw new Error('This part is not a closed solid (open edges or self-intersections). Repair or re-export it as a watertight STL.'); }
}
export function meshOf(man) { const g = man.getMesh(); return { vert: g.vertProperties, tri: g.triVerts }; }
// mesh plus a key per triangle naming the original flat face it came from (for clean drawing edges)
export function meshFaces(man) {
  const g = man.getMesh(), n = g.triVerts.length / 3, key = new Float64Array(n), runs = g.runIndex || [0, g.triVerts.length];
  for (let r = 0; r + 1 < runs.length; r++) for (let t = runs[r] / 3; t < runs[r + 1] / 3; t++) key[t] = r * 4294967296 + (g.faceID ? g.faceID[t] : t);
  if (!g.runIndex || runs.length < 2) for (let t = 0; t < n; t++) key[t] = g.faceID ? g.faceID[t] : t;
  return { vert: g.vertProperties, tri: g.triVerts, face: key };
}

// ---------- orientation ----------
export const ORIENTS = [[0, 0, 0], [90, 0, 0], [-90, 0, 0], [0, 90, 0], [0, -90, 0], [180, 0, 0]];
export function orient(part, rot) {
  const r = part.rotate(rot), b = r.boundingBox();
  return r.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]);
}

// per-triangle data for analysis
export function triData(mesh) {
  const { vert: v, tri: t } = mesh, n = t.length / 3, N = new Float32Array(n * 3), A = new Float32Array(n), C = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1;
    N[i * 3] = nx / l; N[i * 3 + 1] = ny / l; N[i * 3 + 2] = nz / l; A[i] = l / 2; C[i] = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
  }
  return { n, N, A, C };
}
// classify each triangle: 0 ok, 1 below recommended draft, 2 no draft (vertical), 3 undercut
// ---------- which half forms each face ----------
// Inside the part's outline the split follows the part itself: mould material with nothing of the part above it
// belongs to the top half (A), with nothing below it to the bottom half (B). Outside the outline it is the flat
// parting plane. That lets the top half reach down into an open casing as a core (like a real cavity/core pair).
export function rayGrid(mesh, cell) {
  const { vert: v, tri: t } = mesh; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < v.length; i += 3) { x0 = Math.min(x0, v[i]); x1 = Math.max(x1, v[i]); y0 = Math.min(y0, v[i + 1]); y1 = Math.max(y1, v[i + 1]); }
  // dense meshes (fine STEP tessellation) get smaller cells so each holds few triangles
  if (!cell) cell = Math.max(0.4, Math.min(2, Math.sqrt((x1 - x0) * (y1 - y0) / Math.max(1, t.length / 3) * 12)));
  const nx = Math.max(1, Math.ceil((x1 - x0) / cell)), ny = Math.max(1, Math.ceil((y1 - y0) / cell)), bins = Array.from({ length: nx * ny }, () => []);
  for (let i = 0; i < t.length; i += 3) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const i0 = Math.max(0, Math.floor((Math.min(v[a], v[b], v[c]) - x0) / cell)), i1 = Math.min(nx - 1, Math.floor((Math.max(v[a], v[b], v[c]) - x0) / cell));
    const j0 = Math.max(0, Math.floor((Math.min(v[a + 1], v[b + 1], v[c + 1]) - y0) / cell)), j1 = Math.min(ny - 1, Math.floor((Math.max(v[a + 1], v[b + 1], v[c + 1]) - y0) / cell));
    for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) bins[ii + j * nx].push(i); }
  const hits = (x, y) => { const ii = Math.floor((x - x0) / cell), j = Math.floor((y - y0) / cell); if (ii < 0 || j < 0 || ii >= nx || j >= ny) return []; const out = [];
    for (const i of bins[ii + j * nx]) { const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3, X0 = v[a], Y0 = v[a + 1], X1 = v[b], Y1 = v[b + 1], X2 = v[c], Y2 = v[c + 1];
      const d = (Y1 - Y2) * (X0 - X2) + (X2 - X1) * (Y0 - Y2); if (Math.abs(d) < 1e-12) continue;
      const l0 = ((Y1 - Y2) * (x - X2) + (X2 - X1) * (y - Y2)) / d, l1 = ((Y2 - Y0) * (x - X2) + (X0 - X2) * (y - Y2)) / d, l2 = 1 - l0 - l1;
      if (l0 < 0 || l1 < 0 || l2 < 0) continue; out.push(l0 * v[a + 2] + l1 * v[b + 2] + l2 * v[c + 2]); }
    return out; };
  return { hits };
}
export function envelope(mesh, part) {
  const { vert: v, tri: t } = mesh, n = t.length / 3, g = rayGrid(mesh), inSil = new Uint8Array(n), up = new Uint8Array(n), down = new Uint8Array(n), qz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const qx = (v[a] + v[b] + v[c]) / 3 + nx * 0.15, qy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3 + ny * 0.15, q2 = (v[a + 2] + v[b + 2] + v[c + 2]) / 3 + nz * 0.15;
    const hs = g.hits(qx, qy); qz[i] = q2;
    if (hs.length) { inSil[i] = 1; for (const z of hs) { if (z > q2 + 1e-3) up[i] = 1; else if (z < q2 - 1e-3) down[i] = 1; } }
  }
  const env = { n, inSil, up, down, qz, holes: [] };
  if (part) throughHoles(mesh, part, env);
  return env;
}
// holes straight through the part along the pull: each half forms its end of the hole, meeting where it is narrowest
function throughHoles(mesh, part, env) {
  const { vert: v, tri: t } = mesh, bb = part.boundingBox(), zs = []; for (let z = bb.min[2] + 0.05; z < bb.max[2] - 0.04; z += 0.25) zs.push(z);
  const sl = zs.map(z => { const cs = part.slice(z), q = cs.toPolygons(); cs.delete(); return q; });
  const outer = sl.flat().filter(q => sArea(q) > 0), obb = outer.map(q => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of q) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x0, y0, x1, y1]; });
  // inside any slice outline: rasterise all outlines once (0.05 mm rows, even-odd per outline) instead of a point-in-polygon test per face
  const res = 0.05, gx0 = bb.min[0] - 1, gy0 = bb.min[1] - 1, GW = Math.ceil((bb.max[0] - bb.min[0] + 2) / res) + 1, GH = Math.ceil((bb.max[1] - bb.min[1] + 2) / res) + 1, occ = new Uint8Array(GW * GH);
  for (const q of outer) { const rows = new Map();
    for (let k = 0; k < q.length; k++) { const [ax, ay] = q[k], [bx, by] = q[(k + 1) % q.length]; if (ay === by) continue;
      const r0 = Math.ceil((Math.min(ay, by) - gy0) / res - 0.5), r1 = Math.floor((Math.max(ay, by) - gy0) / res - 0.5);
      for (let r = r0; r <= r1; r++) { const yy = gy0 + (r + 0.5) * res; if (yy < Math.min(ay, by) || yy >= Math.max(ay, by)) continue; const xx = ax + (yy - ay) / (by - ay) * (bx - ax); (rows.get(r) || rows.set(r, []).get(r)).push(xx); } }
    for (const [r, xs] of rows) { if (r < 0 || r >= GH) continue; xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) { const c0 = Math.max(0, Math.ceil((xs[k] - gx0) / res - 0.5)), c1 = Math.min(GW - 1, Math.floor((xs[k + 1] - gx0) / res - 0.5)); occ.fill(1, r * GW + c0, r * GW + c1 + 1); } } }
  const filled = (x, y) => { const c = Math.floor((x - gx0) / res), r = Math.floor((y - gy0) / res); return c >= 0 && r >= 0 && c < GW && r < GH && occ[r * GW + c] === 1; }, th = [], pts = [];
  for (let i = 0; i < env.n; i++) { if (env.inSil[i]) continue; const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz; const l = Math.hypot(nx, ny, ux * wy - uy * wx) || 1;
    const qx = (v[a] + v[b] + v[c]) / 3 + nx / l * 0.15, qy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3 + ny / l * 0.15;
    if (filled(qx, qy)) { th.push(i); pts.push([qx, qy]); } }
  if (!th.length) return;
  // group the faces of each hole
  // join faces into holes (points closer than 1.5 mm belong together); dense STEP meshes put thousands of faces in one hole,
  // so link one sample point per 0.2 mm cell and let every face follow its cell's sample
  const rc = 0.2, repOf = new Map(), reps = [], repK = new Int32Array(pts.length);
  pts.forEach((p, k) => { const key = Math.floor(p[0] / rc) * 1000003 + Math.floor(p[1] / rc); let r = repOf.get(key); if (r === undefined) { r = reps.length; repOf.set(key, r); reps.push(p); } repK[k] = r; });
  const par = reps.map((_, k) => k), find = k => { while (par[k] !== k) k = par[k] = par[par[k]]; return k; }, cell = 1.5, grid = new Map(), gc = cell + rc * 1.42;
  reps.forEach((p, k) => { const key = Math.floor(p[0] / gc) + ',' + Math.floor(p[1] / gc); (grid.get(key) || grid.set(key, []).get(key)).push(k); });
  reps.forEach((p, k) => { const ci = Math.floor(p[0] / gc), cj = Math.floor(p[1] / gc); for (let a = -1; a <= 1; a++) for (let b2 = -1; b2 <= 1; b2++) for (const j of grid.get((ci + a) + ',' + (cj + b2)) || []) if (j > k && Math.hypot(reps[j][0] - p[0], reps[j][1] - p[1]) < cell + rc * 1.42) par[find(j)] = find(k); });
  const groups = new Map(); th.forEach((i, k) => { const r = find(repK[k]); (groups.get(r) || groups.set(r, []).get(r)).push(k); });
  env.thSide = new Int8Array(env.n);
  for (const ks of groups.values()) {
    let cx = 0, cy = 0; for (const k of ks) { cx += pts[k][0]; cy += pts[k][1]; } cx /= ks.length; cy /= ks.length;
    const lv = zs.map((z, n) => { let best = null; for (const q of sl[n]) { const a = sArea(q); if (a < 0 && pip([cx, cy], q) && (!best || -a < best.a)) best = { a: -a, q }; } return best; });
    let zw = null, amin = Infinity; lv.forEach((L, n) => { if (L && L.a < amin - 1e-6) { amin = L.a; zw = zs[n]; } });
    if (zw === null) continue;
    const wz = lv.map((L, n) => L && L.a <= amin * 1.01 ? zs[n] : null).filter(z => z !== null); zw = wz[Math.floor((wz.length - 1) / 2)];
    // one big opening reached from many face groups is still one hole: keep a single entry per outline and shut-off level
    const nz = zs.indexOf(zw), qw = lv[nz]?.q, dup = env.holes.find(h => h.zw === zw && h.qw === qw);
    if (!dup) env.holes.push({ c: [cx, cy], zw, qw, levels: zs.map((z, n) => lv[n] ? { z, q: lv[n].q } : null).filter(Boolean) });
    for (const k of ks) env.thSide[th[k]] = env.qz[th[k]] >= zw ? 1 : -1;
  }
}
// +1: formed by the top half, -1: by the bottom half, 0: enclosed (needs an insert)
export function faceSide(env, i, zp) {
  if (env.thSide && env.thSide[i]) return env.thSide[i];
  if (env.inSil[i]) return !env.up[i] ? 1 : !env.down[i] ? -1 : 0;
  return env.qz[i] >= zp ? 1 : -1;
}
export function classify(td, zp, recDraft, mask, env) {
  const cls = new Uint8Array(td.n), s = Math.sin(recDraft * D2R), s0 = Math.sin(0.25 * D2R), s3 = Math.sin(3 * D2R), area = [0, 0, 0, 0, 0];
  for (let i = 0; i < td.n; i++) {
    if (mask && mask[i]) { cls[i] = 4; area[4] += td.A[i]; continue; }
    const nz = td.N[i * 3 + 2];
    let side;
    if (env) { side = faceSide(env, i, zp); if (!side || (!env.inSil[i] && (side > 0 ? env.up[i] : env.down[i]))) { cls[i] = 3; area[3] += td.A[i]; continue; } }
    else side = td.C[i] > zp + 1e-4 || (Math.abs(td.C[i] - zp) <= 1e-4 && nz > 0) ? 1 : -1;
    const dz = side * nz; // positive = releases toward its own half
    // up to 3° the wrong way is fixed by adding draft; steeper is a real undercut
    let c = 0; if (dz < -s3) c = 3; else if (dz < s0) c = 2; else if (dz < s * 0.999) c = 1;
    cls[i] = c; area[c] += td.A[i];
  }
  return { cls, area };
}
export function undercutCurve(td, zmin, zmax, steps = 80, mask, env) {
  const s0 = env ? Math.sin(3 * D2R) : Math.sin(0.25 * D2R), out = [];
  let fixed = 0; const outside = [];
  if (env) for (let i = 0; i < td.n; i++) { if (mask && mask[i]) continue; if (env.inSil[i]) { if (faceSide(env, i, 0) * td.N[i * 3 + 2] < -s0 || !faceSide(env, i, 0)) fixed += td.A[i]; } else outside.push(i); }
  for (let k = 0; k <= steps; k++) {
    const zp = steps ? zmin + (zmax - zmin) * k / steps : zmin; let u = fixed;
    if (env) { for (const i of outside) { const sd = faceSide(env, i, zp), nz = td.N[i * 3 + 2]; if (sd * nz < -s0 || (sd > 0 ? env.up[i] : env.down[i])) u += td.A[i]; } }
    else for (let i = 0; i < td.n; i++) { if (mask && mask[i]) continue; const nz = td.N[i * 3 + 2]; if (nz < -s0 && td.C[i] > zp + 1e-4) u += td.A[i]; else if (nz > s0 && td.C[i] < zp - 1e-4) u += td.A[i]; }
    out.push([zp, u]);
  }
  return out;
}
export function autoParting(part, td, mask, env) {
  const b = part.boundingBox(), z0 = b.min[2], z1 = b.max[2], curve = undercutCurve(td, z0, z1, 80, mask, env);
  const umin = Math.min(...curve.map(c => c[1])), tol = Math.max(1e-3, umin * 0.02);
  const cands = curve.filter(c => c[1] <= umin + tol).map(c => c[0]);
  const secA = z => { const zs = Math.min(z1 - 0.02, Math.max(z0 + 0.02, z)); const cs = part.slice(zs), ps = cs.toPolygons(); cs.delete(); let a = 0; for (const q of ps) { const s2 = sArea(q); if (s2 > 0) a += s2; } return a; };
  let best = cands[0], bestA = -1;
  const areas = cands.map(secA), amax = Math.max(...areas);
  // among near-equal widest sections, take the middle one (round parts split on their centreline)
  const top = cands.filter((z, i) => areas[i] >= amax * 0.995); best = top[Math.floor((top.length - 1) / 2)]; if (top.length % 2 === 0) best = (top[top.length / 2 - 1] + top[top.length / 2]) / 2; bestA = amax;
  const endI = cands.findIndex((z, i) => (z === z0 || z === z1) && areas[i] >= amax * 0.99); if (endI >= 0) best = cands[endI];
  return { zp: best, undercut: umin };
}
export function autoOrient(M, base) {
  let best = null;
  ORIENTS.forEach((rot, i) => {
    if (i === 5) return; // 180 is same axis as 0
    const p = orient(base, rot), mesh = meshOf(p), td = triData(mesh), cores = findCores(M, p), mask = coreMask(mesh, cores), env = envelope(mesh, p), { zp, undercut } = autoParting(p, td, mask, env), cl = classify(td, zp, 1, mask, env);
    // prefer orientations where the halves form the features themselves (fewer, smaller inserts)
    const score = undercut * 1000 + cl.area[2] + cl.area[4] * 2 + cores.reduce((a, c) => a + 50 + c.size * c.size * 2, 0) + p.boundingBox().max[2] * 0.01;
    if (!best || score < best.score) best = { i, score };
    p.delete();
  });
  return best.i;
}

// ---------- draft ----------
export function addDraft(M, part, zp, angle, mask, env) {
  if (!(angle > 0)) return part;
  const mesh = meshOf(part), v = mesh.vert.slice(), t = mesh.tri, td = triData(mesh), tn = Math.tan(angle * D2R);
  const nv = v.length / 3, acc = Array.from({ length: nv }, () => []), lim = Math.sin(Math.max(angle, 3) * D2R) * 1.5 + 0.05;
  for (let i = 0; i < td.n; i++) {
    if (mask && mask[i]) continue;
    const nx = td.N[i * 3], ny = td.N[i * 3 + 1], nz = td.N[i * 3 + 2]; if (Math.abs(nz) > lim) continue;
    const l = Math.hypot(nx, ny); if (l < 1e-6) continue;
    const sd = env ? (faceSide(env, i, zp) || 1) : 0;
    for (let k = 0; k < 3; k++) acc[t[i * 3 + k]].push([nx / l, ny / l, sd]);
  }
  for (let i = 0; i < nv; i++) {
    const ns = acc[i]; if (!ns.length) continue;
    // faces formed by the top half lean in going up, by the bottom half going down (signed about the parting plane)
    let sd = 0; for (const q of ns) sd += q[2]; const dzp = v[i * 3 + 2] - zp;
    const h = (env && sd !== 0 ? Math.sign(sd) * dzp : Math.abs(dzp)) * tn; if (Math.abs(h) < 1e-7) continue;
    // pick the two most different wall normals; solve d·n = -h for both
    let a = ns[0], b = ns[0], md = 1;
    for (const q of ns) { const d = q[0] * a[0] + q[1] * a[1]; if (d < md) { md = d; b = q; } }
    let dx, dy;
    if (md > 0.87) { let sx = 0, sy = 0; for (const q of ns) { sx += q[0]; sy += q[1]; } const l = Math.hypot(sx, sy) || 1; dx = -sx / l * h; dy = -sy / l * h; }
    else { const det = a[0] * b[1] - a[1] * b[0]; dx = -h * (b[1] - a[1]) / det; dy = -h * (a[0] - b[0]) / det; const L = Math.hypot(dx, dy); if (L > 3 * Math.abs(h)) { dx *= 3 * Math.abs(h) / L; dy *= 3 * Math.abs(h) / L; } }
    v[i * 3] += dx; v[i * 3 + 1] += dy;
  }
  const m = new M.Mesh({ numProp: 3, vertProperties: v, triVerts: t });
  try { return new M.Manifold(m); } catch (e) { return null; }
}

// ---------- vertical ray (thickness) ----------
export function zHits(mesh, x, y) {
  const { vert: v, tri: t } = mesh, hits = [];
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const x0 = v[a], y0 = v[a + 1], x1 = v[b], y1 = v[b + 1], x2 = v[c], y2 = v[c + 1];
    if ((x < x0 && x < x1 && x < x2) || (x > x0 && x > x1 && x > x2) || (y < y0 && y < y1 && y < y2) || (y > y0 && y > y1 && y > y2)) continue;
    const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2); if (Math.abs(d) < 1e-12) continue;
    const l0 = ((y1 - y2) * (x - x2) + (x2 - x1) * (y - y2)) / d, l1 = ((y2 - y0) * (x - x2) + (x0 - x2) * (y - y2)) / d, l2 = 1 - l0 - l1;
    if (l0 < 0 || l1 < 0 || l2 < 0) continue;
    hits.push(l0 * v[a + 2] + l1 * v[b + 2] + l2 * v[c + 2]);
  }
  hits.sort((p, q) => q - p); const u = []; for (const h of hits) if (!u.length || Math.abs(u[u.length - 1] - h) > 1e-4) u.push(h);
  return u; // top to bottom
}
export function insideMesh(mesh, p) { let n = 0; for (const z of zHits(mesh, p[0], p[1])) if (z > p[2]) n++; return n % 2 === 1; }
export function thicknessAt(mesh, x, y) { const h = zHits(mesh, x, y); return h.length >= 2 ? { top: h[0], t: h[0] - h[1] } : null; }

// support point of section polygons in direction (dx,dy)
// gate spot facing a direction: on the outer edge whose wall faces that way, nearest the middle of the part,
// and reachable straight from outside; falls back to the furthest point
function support(polys, dx, dy, ok, o0 = 0) {
  let best = null, off = Infinity;
  const reach = q => { const st = [q[0] + dx * 0.3, q[1] + dy * 0.3], far = [q[0] + dx * 1000, q[1] + dy * 1000]; return !polys.some(p => p.some((a, i) => segX(st, far, a, p[(i + 1) % p.length]))); };
  for (const p of polys) {
    if (sArea(p) <= 0) continue;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], ex = b[0] - a[0], ey = b[1] - a[1], L = Math.hypot(ex, ey); if (L < 1e-6) continue;
      if ((ey * dx - ex * dy) / L < 0.9) continue; // wall must face the feed direction
      // point on this edge closest to the line through the part centre along the feed direction
      const pa = a[0] * -dy + a[1] * dx, pb = b[0] * -dy + b[1] * dx, t0 = Math.abs(pb - pa) < 1e-9 ? 0.5 : Math.max(0, Math.min(1, (o0 - pa) / (pb - pa)));
      const ts = [t0]; if (ok) for (let n = 1; n <= 40; n++) { const u = n * 0.5 / L; if (t0 + u <= 1) ts.push(t0 + u); if (t0 - u >= 0) ts.push(t0 - u); }
      for (const t of ts) {
        const q = [a[0] + ex * t, a[1] + ey * t], o = Math.abs(q[0] * -dy + q[1] * dx - o0);
        if (o >= off - 1e-6) continue;
        if (reach(q) && (!ok || ok(q))) { off = o; best = q; break; }
      }
    }
  }
  if (best || ok) return best;
  let bd = -Infinity; for (const p of polys) for (const q of p) { const d = q[0] * dx + q[1] * dy; if (d > bd) { bd = d; best = q; } }
  return best;
}
function sectionPolys(part, zp) { const b = part.boundingBox(), zs = Math.min(b.max[2] - 0.05, Math.max(b.min[2] + 0.05, zp)), cs = part.slice(zs), p = cs.toPolygons(); cs.delete(); return p; }

// ---------- auto feed (sprue / runner / gate) ----------
export function autoFeed(part, mesh, zp, mode, machine, mat, cores = []) {
  const avoid = cores.filter(c => Math.abs(c.d[2]) < 0.5).map(c => Math.atan2(c.d[1], c.d[0]));
  const polys = sectionPolys(part, zp), b = part.boundingBox();
  const nozzle = machine.nozzle, runnerD = Math.min(6, Math.max(mat.minRunner, nozzle + 1));
  const W = b.max[0] - b.min[0], H = b.max[1] - b.min[1];
  const res = { gateType: mode === 'vice' ? 'side' : 'side', runnerD, sprueD: nozzle + 0.5, runnerLen: 14, gateW: 4, gateT: 1.5, angle: 270, directX: 0, directY: 0 };
  // side gate: try 24 directions, gate into thickest wall at the boundary
  let best = null;
  for (let k = 0; k < 24; k++) {
    const ang = k * 15; if (mode === 'vice' && ang % 90) continue;
    if (avoid.some(a => Math.cos(a - ang * D2R) > 0.7)) continue;
    const dx = Math.cos(ang * D2R), dy = Math.sin(ang * D2R);
    const clearOf = q => !cores.length || ![-1, 0, 1].some(k => inCores(cores, [q[0] - dx * 1.5 - dy * k * 3, q[1] - dy * 1.5 + dx * k * 3, zp], 2.5));
    const p = support(polys, dx, dy, cores.length ? clearOf : null); if (!p) continue;
    const th = thicknessAt(mesh, p[0] - dx * 1.2, p[1] - dy * 1.2); const t = th ? th.t : 0;
    // thick enough to feed, and as near the middle as possible so the flow paths stay short
    const score = Math.min(t, 3) - 3 * Math.hypot(p[0], p[1]) / Math.max(W, H, 1) - (ang === 270 ? 0 : 0.02);
    if (!best || score > best.score + 1e-6) best = { score, ang, t };
  }
  if (best) { res.angle = best.ang; res.gateT = +Math.max(0.6, Math.min(runnerD * 0.6, best.t * 0.6)).toFixed(1); res.gateW = +Math.max(2, Math.min(8, runnerD * 1.2)).toFixed(1); }
  // direct gate: thickest point near centre, reachable from top
  let bd = null;
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
    const x = b.min[0] + W * (0.04 + 0.92 * i / 12), y = b.min[1] + H * (0.04 + 0.92 * j / 12), th = thicknessAt(mesh, x, y);
    if (!th || th.t < 0.8) continue; const r = Math.hypot(x, y) / Math.max(W, H);
    // landing must be flat under the whole sprue end, and well clear of any insert
    const rs = (nozzle + 0.5) / 2 + 1; let lo = th.top, hi = th.top, bad = false;
    for (let k = 0; k < 8 && !bad; k++) { const a = k * Math.PI / 4, q = thicknessAt(mesh, x + Math.cos(a) * rs, y + Math.sin(a) * rs); if (!q) { bad = true; break; } lo = Math.min(lo, q.top); hi = Math.max(hi, q.top); }
    if (bad || hi - lo > 0.6) continue;
    if (cores.length && [0, 1, 2, 3, 4, 5, 6, 7, 8].some(k => { const a = k * Math.PI / 4, rr = k === 8 ? 0 : rs; return inCores(cores, [x + Math.cos(a) * rr, y + Math.sin(a) * rr, lo - 0.3 - 1.2]); })) continue;
    const score = Math.min(th.t, 8) - r * 4 + (th.top >= b.max[2] - 0.05 ? 0.5 : 0);
    if (!bd || score > bd.score) bd = { score, x, y };
  }
  if (bd) { res.directX = +bd.x.toFixed(1); res.directY = +bd.y.toFixed(1); }
  // never pick a direct sprue into the part by default: once the plastic cools the sprue can lock the part
  // in that half (it happened on F107); feed from the split line instead. Direct gating stays a manual choice.
  return res;
}

// ---------- build mould ----------
const SPLIT_CACHE = { part: null, zp: null, mesh: null, X: null, Y: null };
function splitCached(M, part, mesh, zp) {
  if (SPLIT_CACHE.part === part && SPLIT_CACHE.zp === zp && SPLIT_CACHE.mesh === mesh) return SPLIT_CACHE;
  for (const m of [SPLIT_CACHE.X, SPLIT_CACHE.Y]) if (m) try { m.delete(); } catch (e) { }
  const r = splitRegions(M, part, mesh, zp); if (r.X) r.X.numTri(); if (r.Y) r.Y.numTri();
  return Object.assign(SPLIT_CACHE, { part, zp, mesh, X: r.X, Y: r.Y });
}
// which half the part stays in when the mould opens: the one that reaches into it as a core (the part shrinks onto it).
// That half forms the inside of a box-like part, so ejector pins push from its back.
export function holdingHalf(M, part, mesh, zp) {
  const { X, Y } = splitCached(M, part, mesh, zp), a = X ? X.volume() : 0, b = Y ? Y.volume() : 0;
  return b > a * 1.2 && b > 1 ? 'B' : 'A';
}
function buildMould1(M, part, mesh, o) {
  const { Manifold } = M, zp = o.zp, mat = MOULD_MATS[o.mat], keep = [];
  let b = part.boundingBox();
  const K = m => { keep.push(m); return m; };
  const cyl = (h, r1, r2) => K(Manifold.cylinder(h, r1, r2 ?? r1, 40));
  // segment cylinder from p to q (3D), radii r1 at p, r2 at q
  const seg = (p, q, r1, r2) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], L = Math.hypot(dx, dy, dz);
    const pitch = Math.acos(Math.max(-1, Math.min(1, dz / L))) / D2R, yaw = Math.atan2(dy, dx) / D2R;
    return K(cyl(L, r1, r2).rotate([0, pitch, 0]).rotate([0, 0, yaw]).translate(p));
  };
  let polys = sectionPolys(part, zp);
  const ch = [], vents = [], info = { warnings: [], features: [] }, F = info.features;
  const sprueR0 = o.sprueD / 2, taper = Math.tan(1.5 * D2R), rr = o.runnerD / 2;
  const partAbove = zp <= b.min[2] + 0.05, partBelow = zp >= b.max[2] - 0.05;
  const gz0 = partAbove ? zp : partBelow ? zp - o.gateT : zp - o.gateT / 2;
  let cores = (o.cores || []).filter(c => c.on !== false);
  let ext = [b.min[0], b.min[1], b.max[0], b.max[1]]; const grow = (x, y, r) => { ext = [Math.min(ext[0], x - r), Math.min(ext[1], y - r), Math.max(ext[2], x + r), Math.max(ext[3], y + r)]; };
  let gateDir = [0, -1], gateP = null;
  if (o.gateType === 'direct' && o.mode === 'stacked') {
    const th = thicknessAt(mesh, o.directX, o.directY);
    if (!th) info.warnings.push('Direct gate point is not over the part; move it.');
    info.direct = { x: o.directX, y: o.directY, zTop: th ? th.top : b.max[2] };
  } else {
    if (o.gateAt) {
      // gate where the user tapped: nearest point on the outer edge of the part at the split line, fed straight from outside
      let bd = Infinity, bn = [0, -1]; gateP = null;
      for (const p of polys) { if (sArea(p) <= 0) continue; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], ex = c[0] - a[0], ey = c[1] - a[1], L2 = ex * ex + ey * ey; if (!L2) continue;
        const t = Math.max(0, Math.min(1, ((o.gateAt[0] - a[0]) * ex + (o.gateAt[1] - a[1]) * ey) / L2)), q = [a[0] + ex * t, a[1] + ey * t], d = Math.hypot(q[0] - o.gateAt[0], q[1] - o.gateAt[1]);
        if (d < bd) { bd = d; gateP = q; const L = Math.sqrt(L2); bn = [ey / L, -ex / L]; } } }
      if (!gateP) gateP = [0, 0];
      gateDir = o.mode === 'vice' ? (Math.abs(bn[0]) > Math.abs(bn[1]) ? [Math.sign(bn[0]), 0] : [0, Math.sign(bn[1])]) : bn;
      // the feed path out to the edge must not cross the part again
      const far = [gateP[0] + gateDir[0] * 1000, gateP[1] + gateDir[1] * 1000], st = [gateP[0] + gateDir[0] * 0.3, gateP[1] + gateDir[1] * 0.3];
      if (polys.some(p => p.some((a, i) => segX(st, far, a, p[(i + 1) % p.length])))) info.warnings.push('The feed from that gate spot would cross the part. Tap a spot on the outside edge.');
    } else {
      let ang = o.angle; if (o.mode === 'vice') ang = Math.round(ang / 90) * 90 % 360;
      gateDir = [Math.cos(ang * D2R), Math.sin(ang * D2R)]; if (Math.abs(gateDir[0]) < 1e-9) gateDir[0] = 0; if (Math.abs(gateDir[1]) < 1e-9) gateDir[1] = 0;
      const gx = gateDir[0], gy = gateDir[1], clearOf = q => ![-1, 0, 1].some(k => inCores(cores, [q[0] - gx * 1.5 - gy * k * 3, q[1] - gy * 1.5 + gx * k * 3, zp], 2.5));
      gateP = support(polys, gx, gy, cores.length ? clearOf : null) || support(polys, gx, gy) || [0, 0];
    }
    let gates = [gateP];
    if (o.gates === 2) {
      // two gates on the same wall, either side of the middle, fed from one sprue on the centre line
      const gx = gateDir[0], gy = gateDir[1]; let tl = Infinity, th = -Infinity;
      for (const p of polys) for (const q of p) { const t = q[0] * -gy + q[1] * gx; tl = Math.min(tl, t); th = Math.max(th, t); }
      const spread = o.gateSpread > 0 ? o.gateSpread : +((th - tl) / 4).toFixed(1); info.gateSpread = spread;
      const ok = cores.length ? q => ![-1, 0, 1].some(k => inCores(cores, [q[0] - gx * 1.5 - gy * k * 3, q[1] - gy * 1.5 + gx * k * 3, zp], 2.5)) : null;
      const g1 = support(polys, gx, gy, ok, spread), g2 = support(polys, gx, gy, ok, -spread);
      if (g1 && g2 && Math.hypot(g1[0] - g2[0], g1[1] - g2[1]) > 4) { gates = [g1, g2]; gateP = g1; }
      else info.warnings.push('No room for a second gate on that side; using one gate.');
    }
    const land = 1.5, wall = Math.max(...gates.map(g => g[0] * gateDir[0] + g[1] * gateDir[1]));
    let nCav = [2, 4].includes(+o.cavities) ? +o.cavities : 1;
    if (nCav > 1 && cores.length) {
      // an insert has to come out through the block side: not toward the sprue, and with four cavities not sideways either
      const u = gateDir, bad = cores.filter(c => Math.abs(c.d[2]) < 0.5 && (c.d[0] * u[0] + c.d[1] * u[1] > 0.5 || (nCav === 4 && Math.abs(c.d[0] * u[1] - c.d[1] * u[0]) > 0.5)));
      if (bad.length) { info.warnings.push(`Insert ${bad[0].name} would have to come out through ${bad[0].d[0] * u[0] + bad[0].d[1] * u[1] > 0.5 ? 'the sprue' : 'another cavity'}; making one cavity. ${nCav === 4 ? 'Try 2 cavities, or' : 'Try'} moving the gate to another side.`); nCav = 1; }
    }
    if (nCav > 1) {
      // copies turned 180° so the gates face each other across the sprue; four = two such pairs either side of a main runner
      const u = gateDir, v = [-u[1], u[0]], d0 = land + o.runnerLen, S0 = [gateP[0] + u[0] * d0, gateP[1] + u[1] * d0];
      let hv = 0; for (const p of polys) for (const q of p) hv = Math.max(hv, Math.abs((q[0] - S0[0]) * v[0] + (q[1] - S0[1]) * v[1]));
      const gapC = Math.max(8, 2 * sprueR0 + 8, 2 * rr + 6), dv = nCav === 4 ? hv + gapC / 2 : 0;
      const copies = [];
      for (const s2 of nCav === 4 ? [1, -1] : [0]) { const t = [v[0] * dv * s2, v[1] * dv * s2];
        copies.push({ rot: 0, t, gate: [gateP[0] + t[0], gateP[1] + t[1]], dir: u, P: [S0[0] + t[0], S0[1] + t[1]] });
        copies.push({ rot: 180, t: [2 * S0[0] + t[0], 2 * S0[1] + t[1]], gate: [2 * S0[0] - gateP[0] + t[0], 2 * S0[1] - gateP[1] + t[1]], dir: [-u[0], -u[1]], P: [S0[0] + t[0], S0[1] + t[1]] }); }
      const all = K(Manifold.union(copies.map(c => K(K(part.rotate([0, 0, c.rot])).translate([c.t[0], c.t[1], 0])))));
      info.copies = copies.map(c => ({ rot: c.rot, t: c.t })); info.cavities = nCav;
      info.tree = { S: S0, junctions: nCav === 4 ? [copies[0].P, copies[2].P] : [], legs: copies.map(c => ({ from: c.P, to: [c.gate[0] + c.dir[0] * land, c.gate[1] + c.dir[1] * land], gate: c.gate, dir: c.dir })) };
      info.sprueDir = o.mode === 'vice' ? (nCav === 4 ? u : v) : null;
      part = all; mesh = meshOf(all); polys = sectionPolys(all, zp); b = all.boundingBox();
      // each cavity gets its own copy of every insert, moved and turned with it
      if (cores.length) cores = copies.flatMap(cp => cores.map(c => moveCore(c, cp.rot, cp.t)));
      ext = [b.min[0], b.min[1], b.max[0], b.max[1]];
      gates = copies.map(c => c.gate); info.gateDirs = copies.map(c => c.dir);
      info.sprue = { x: S0[0], y: S0[1] }; info.gates = gates; if (o.mode === 'stacked') grow(S0[0], S0[1], sprueR0 + 3);
      // pins from the back follow every copy
      if (o.backPins) { const tf = (c, q) => c.rot ? { ...q, x: c.t[0] - q.x, y: c.t[1] - q.y } : { ...q, x: q.x + c.t[0], y: q.y + c.t[1] };
        o = { ...o, backPins: { ...o.backPins, screw: copies.flatMap(c => (o.backPins.screw || []).map(q => tf(c, q))), eject: copies.flatMap(c => (o.backPins.eject || []).map(q => tf(c, q))) } }; }
    } else {
    const sx = gates.length > 1 ? gateDir[0] * (wall + land + o.runnerLen) : gateP[0] + gateDir[0] * (land + o.runnerLen);
    const sy = gates.length > 1 ? gateDir[1] * (wall + land + o.runnerLen) : gateP[1] + gateDir[1] * (land + o.runnerLen);
    info.sprue = { x: sx, y: sy }; info.gates = gates; if (o.mode === 'stacked') grow(sx, sy, sprueR0 + 3);
    }
  }
  // core insert heads need room around them
  let zLo = Math.min(b.min[2], zp) - o.roof, zHi = Math.max(b.max[2], zp) + o.roof;
  if (o.backPins && ((o.backPins.screw || []).length || (o.backPins.eject || []).length)) {
    // room behind the part for the strip, pin heads and their push stroke
    const need = (o.backPins.stripT ?? 5) + 5 + (o.backPins.stroke ?? 3) + 3;
    if ((o.backPins.half || 'A') === 'A') zHi = Math.max(zHi, b.max[2] + need); else zLo = Math.min(zLo, b.min[2] - need);
  }
  info.coresUsed = cores;
  for (const c of cores) {
    c.hs = Math.max(o.coreHead || 12, c.size * 1.5 + 4); const h = c.hs / 2 + 3, a = c.axisPt;
    if (Math.abs(c.d[2]) > 0.5) grow(a[0], a[1], h);
    else { if (Math.abs(c.d[0]) > 0.5) { ext[1] = Math.min(ext[1], a[1] - h); ext[3] = Math.max(ext[3], a[1] + h); } else { ext[0] = Math.min(ext[0], a[0] - h); ext[2] = Math.max(ext[2], a[0] + h); } zLo = Math.min(zLo, a[2] - h); zHi = Math.max(zHi, a[2] + h); }
  }
  const m = o.wall, X0 = ext[0] - m, Y0 = ext[1] - m, X1 = ext[2] + m, Y1 = ext[3] + m;
  const Z0 = zLo, Z1 = zHi;
  // ---- channels ----
  if (info.direct) {
    const d = info.direct, z1 = Z1 + 0.1, z0 = d.zTop - 0.3, L = z1 - z0;
    ch.push(cyl(L, sprueR0 + L * taper, sprueR0).translate([d.x, d.y, z0]));
    info.sprueTop = [d.x, d.y, Z1]; info.feedLen = L;
  } else {
    const land = 1.5, ux = gateDir[0], uy = gateDir[1], two = info.gates.length > 1;
    // gate: rectangular land from runner end into the cavity
    const gl = land + 1.2, gate0 = K(K(Manifold.cube([gl, o.gateW, o.gateT])).translate([-1.2, -o.gateW / 2, 0]));
    if (o.gateStyle === 'tunnel') {
      // tunnel (sub) gate: a small cone from the runner end, dipping below the split line into the part wall;
      // when the part and runner come apart the plastic snaps at the tip, so there is no gate to trim
      const tip = (o.tunnelD || (mat.pins === 'printed' ? 1.2 : 1.0)) / 2; info.tunnel = [];
      info.gates.forEach((g, i) => {
        const d = info.gateDirs ? info.gateDirs[i] : [ux, uy], q = [g[0] - d[0] * 0.6, g[1] - d[1] * 0.6], hs = zHits(mesh, q[0], q[1]);
        const below = hs.length ? zp - Math.min(...hs) : 0, above = hs.length ? Math.max(...hs) - zp : 0, sg = below >= above ? -1 : 1, e = Math.max(0.8, Math.min(2.2, (sg < 0 ? below : above) - 0.8));
        const A = [g[0] + d[0] * land, g[1] + d[1] * land, zp], T = [g[0] - d[0] * 0.3, g[1] - d[1] * 0.3, zp + sg * e];
        ch.push(seg(A, T, Math.max(tip + 0.6, rr * 0.75), tip)); ch.push(K(Manifold.sphere(rr, 24)).translate(A));
        info.tunnel.push({ g, depth: e, side: sg < 0 ? 'B' : 'A' });
        if ((sg < 0 ? below : above) < 1.4) info.warnings.push('The wall at the gate is too shallow for a tunnel gate; it enters right at the split line.');
      });
    } else
    info.gates.forEach((g, i) => { const d = info.gateDirs ? info.gateDirs[i] : [ux, uy]; ch.push(K(K(gate0.rotate([0, 0, Math.atan2(d[1], d[0]) / D2R])).translate([g[0], g[1], gz0]))); });
    // with two gates the runner splits at the sprue end: a cross runner, then a short leg to each gate
    const S0 = [info.sprue.x, info.sprue.y];
    let L0 = [gateP[0] + ux * land, gateP[1] + uy * land];
    info.feedSegs = [];
    const ball = q => ch.push(K(Manifold.sphere(rr, 24)).translate([q[0], q[1], zp]));
    if (info.tree) {
      // balanced runner: sprue → (main runner → junction) → leg to each gate, all the same length
      const T0 = info.tree; L0 = S0; ball(S0);
      for (const J of T0.junctions) { ch.push(seg([S0[0], S0[1], zp], [J[0], J[1], zp], rr, rr)); ball(J); info.feedSegs.push([S0, J]); }
      for (const lg of T0.legs) { ch.push(seg([lg.from[0], lg.from[1], zp], [lg.to[0], lg.to[1], zp], rr, rr)); info.feedSegs.push([lg.from, lg.to]); }
    } else if (two) {
      L0 = S0;
      for (const g of info.gates) { const Lg = [g[0] + ux * land, g[1] + uy * land], d = (S0[0] - Lg[0]) * ux + (S0[1] - Lg[1]) * uy, C1 = [Lg[0] + ux * d, Lg[1] + uy * d];
        ch.push(seg([S0[0], S0[1], zp], [C1[0], C1[1], zp], rr, rr)); ch.push(K(Manifold.sphere(rr, 24)).translate([C1[0], C1[1], zp]));
        if (d > 0.05) ch.push(seg([C1[0], C1[1], zp], [Lg[0], Lg[1], zp], rr, rr)); info.feedSegs.push([S0, C1], [C1, Lg]); }
      ch.push(K(Manifold.sphere(rr, 24)).translate([S0[0], S0[1], zp]));
    }
    if (o.mode === 'stacked') {
      const sx = info.sprue.x, sy = info.sprue.y;
      if (!two && !info.tree) ch.push(seg([L0[0], L0[1], zp], [sx, sy, zp], rr, rr));
      ch.push(K(Manifold.sphere(rr, 32)).translate([sx, sy, zp]));
      const well = 3, zA = Z1 + 0.1, L = zA - (zp - well);
      ch.push(cyl(L, sprueR0 + L * taper, sprueR0).translate([sx, sy, zp - well]));
      info.sprueTop = [sx, sy, Z1]; info.feedLen = L + o.runnerLen;
      F.push({ piece: 'A', face: 'back', type: 'sprueV', x: sx, y: sy, d: o.sprueD, seat: o.seat === 'cone' ? o.seatD : 0, seatAngle: o.seatAngle, note: `sprue Ø${o.sprueD} at the bottom, 3° taper, through to the runner${o.seat === 'cone' ? `; ${o.seatAngle}° seat Ø${o.seatD}` : ''}` });
    } else {
      // vice: sprue runs in the parting plane from the block edge to the gate
      const sdx = info.sprueDir ? info.sprueDir[0] : ux, sdy = info.sprueDir ? info.sprueDir[1] : uy;
      const edge = sdx > 0.5 ? X1 : sdx < -0.5 ? X0 : null, edgeY = sdy > 0.5 ? Y1 : sdy < -0.5 ? Y0 : null;
      const ex = edge !== null ? edge + sdx * 0.1 : L0[0], ey = edgeY !== null ? edgeY + sdy * 0.1 : L0[1];
      const L = Math.hypot(ex - L0[0], ey - L0[1]);
      ch.push(seg([ex, ey, zp], [L0[0], L0[1], zp], sprueR0, Math.max(rr, sprueR0 + L * taper)));
      info.sprueTop = [ex, ey, zp]; info.feedLen = L;
      for (const pc of ['A', 'B']) F.push({ piece: pc, face: 'parting', type: 'sprue', x: ex, y: ey, dir: [sdx, sdy], d: o.sprueD, len: L, seat: o.seat === 'cone' ? o.seatD : 0, seatAngle: o.seatAngle, note: `sprue half-round Ø${o.sprueD} at the entry, 3° taper${o.seat === 'cone' ? `, ${o.seatAngle}° seat Ø${o.seatD}` : ''}` });
    }
  }
  // split-line vents where the plastic arrives last: a short shallow land at the cavity, then a deeper relief channel out to the edge
  if (o.vents) {
    const mv = MOULD_MATS[o.mat] || MOULD_MATS.sla, VW = mv.ventW, VL = mv.ventLand, VR = Math.max(mv.ventRelief, o.ventD + 0.2), nV = o.ventN || 3;
    const GL = info.direct ? [[info.direct.x, info.direct.y]] : info.gates, S0 = info.direct ? null : [info.sprue.x, info.sprue.y], fs = info.direct ? [] : [...info.feedSegs, ...info.gates.map(g => [g, S0]), [S0, [info.sprueTop[0], info.sprueTop[1]]]];
    const low = zp - VR > b.min[2] + 0.05 ? sectionPolys(part, zp - VR) : [], all = [...polys, ...low];
    const inside = q => polys.reduce((n, p) => n + (pip(q, p) ? 1 : 0), 0) % 2 === 1 || low.reduce((n, p) => n + (pip(q, p) ? 1 : 0), 0) % 2 === 1;
    const cand = []; let carry = 0;
    for (const p of polys) { if (sArea(p) <= 0) continue; for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length], ex = c[0] - a[0], ey = c[1] - a[1], L = Math.hypot(ex, ey); if (L < 1e-6) continue; for (; carry < L; carry += 1.5) cand.push({ q: [a[0] + ex * carry / L, a[1] + ey * carry / L], n: [ey / L, -ex / L] }); carry -= L; } }
    const gd = q => Math.min(...GL.map(g => Math.hypot(q[0] - g[0], q[1] - g[1])));
    const blocked = (x, y) => {
      if (inCores(cores, [x, y, zp], VW / 2 + 1)) return true;
      if (fs.some(([a2, b2]) => distSeg([x, y], a2, b2) < rr + VW / 2 + 1.5)) return true;
      for (const c of cores) { if (Math.abs(c.d[2]) > 0.5) continue; const px = -c.d[1], py = c.d[0], lat = Math.abs((x - c.axisPt[0]) * px + (y - c.axisPt[1]) * py), along = (x - c.axisPt[0]) * c.d[0] + (y - c.axisPt[1]) * c.d[1]; if (along > 0 && lat < c.hs / 2 + VW / 2 + 1) return true; }
      return false;
    };
    const route = (q, nrm) => {
      let best = null;
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (d[0] * nrm[0] + d[1] * nrm[1] < 0.35) continue;
        const len = d[0] > 0 ? X1 - q[0] : d[0] < 0 ? q[0] - X0 : d[1] > 0 ? Y1 - q[1] : q[1] - Y0;
        if (best && len >= best.len) continue;
        const lx = -d[1], ly = d[0]; let tEx = 0, ok = true;
        for (const k of [-VW / 2, 0, VW / 2]) {
          const s0 = [q[0] + lx * k, q[1] + ly * k]; let tl = -3;
          for (let t = -3; t <= 8; t += 0.1) if (inside([s0[0] + d[0] * t, s0[1] + d[1] * t])) tl = t + 0.1;
          tEx = Math.max(tEx, tl);
          const st = [s0[0] + d[0] * (tl + 0.05), s0[1] + d[1] * (tl + 0.05)], far = [s0[0] + d[0] * (len + 2), s0[1] + d[1] * (len + 2)];
          if (all.some(p => p.some((a, i) => segX(st, far, a, p[(i + 1) % p.length])))) { ok = false; break; }
        }
        if (!ok || tEx + VL > len - 1) continue;
        for (let t = tEx; t <= len && ok; t += 1) if (blocked(q[0] + d[0] * t, q[1] + d[1] * t)) ok = false;
        if (ok) best = { d, len, tEx };
      }
      return best;
    };
    // first vent: where the fill preview says the plastic arrives last (else furthest from the gate); then each next one
    // as far as possible from both the gate and the vents already placed
    const lastOk = o.ventLast && (!o.ventLastGates || (o.ventLastGates.length === GL.length && o.ventLastGates.every((g, i) => Math.hypot(g[0] - GL[i][0], g[1] - GL[i][1]) < 1)));
    const gap = Math.max(6, Math.min(30, Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1]) / nV)), picked = [], rc = new Map();
    const tryRoute = c => { if (!rc.has(c)) rc.set(c, route(c.q, c.n)); return rc.get(c); };
    const pool = cand.filter(c => gd(c.q) >= (info.direct ? 3 : rr + 5));
    if (lastOk) { const lq = o.ventLast, dl = c => Math.hypot(c.q[0] - lq[0], c.q[1] - lq[1]); for (const c of [...pool].sort((A, B) => dl(A) - dl(B)).slice(0, 25)) { const r = tryRoute(c); if (r) { picked.push({ ...c, ...r }); break; } } }
    while (picked.length < nV) {
      const dm = c => picked.length ? Math.min(...picked.map(p => Math.hypot(p.q[0] - c.q[0], p.q[1] - c.q[1]))) : Infinity;
      const order = pool.filter(c => dm(c) >= gap).map(c => [Math.min(gd(c.q), dm(c)), c]).sort((A, B) => B[0] - A[0]);
      let got = null; for (const [, c] of order) { const r = tryRoute(c); if (r) { got = { ...c, ...r }; break; } }
      if (!got) break; picked.push(got);
    }
    for (const v of picked) {
      const a0 = v.tEx + VL, yaw = Math.atan2(v.d[1], v.d[0]) / D2R;
      vents.push(K(K(Manifold.union([Manifold.cube([a0 + 1, VW, o.ventD + 0.001]).translate([-1, -VW / 2, -o.ventD]), Manifold.cube([v.len - a0 + 2, VW, VR]).translate([a0, -VW / 2, -VR])])).rotate([0, 0, yaw])).translate([v.q[0], v.q[1], zp]));
    }
    info.vents = picked.map(v => ({ p: v.q, d: v.d, last: lastOk && v === picked[0] && Math.hypot(v.q[0] - o.ventLast[0], v.q[1] - o.ventLast[1]) < 15 }));
    if (!picked.length) info.warnings.push('No clear path for split-line vents; add vent holes from the fill preview.');
  }
  // nozzle seat
  if (o.seat === 'cone' && o.seatD > o.sprueD) {
    const [sx, sy, sz] = info.sprueTop, h = (o.seatD - o.sprueD) / 2 / Math.tan(o.seatAngle / 2 * D2R);
    let c = cyl(h + 0.01, o.sprueD / 2, o.seatD / 2);
    if (o.mode === 'vice' && !info.direct) { const sd = info.sprueDir || gateDir, ux = sd[0], uy = sd[1]; c = K(c.rotate([0, 90, 0])).rotate([0, 0, Math.atan2(uy, ux) / D2R]); c = K(c).translate([sx - ux * (h + 0.1), sy - uy * (h + 0.1), sz]); }
    else c = K(c).translate([sx, sy, sz - h + 0.01]);
    ch.push(K(c));
  }
  // ---- pins / bolts ----
  const off = Math.max(6, m * 0.5), corners = [[X0 + off, Y0 + off], [X1 - off, Y0 + off], [X1 - off, Y1 - off], [X0 + off, Y1 - off]];
  const clear = (x, y, r) => {
    if (x + r > ext[0] - 2 && x - r < ext[2] + 2 && y + r > ext[1] - 2 && y - r < ext[3] + 2) return false;
    if (info.sprue && o.mode === 'stacked') { const L = [gateP[0], gateP[1]], S = [info.sprue.x, info.sprue.y]; if (distSeg([x, y], L, S) < r + rr + 3) return false; }
    if (o.mode === 'vice' && gateP) { const S = info.sprueTop; if (distSeg([x, y], [info.sprue.x, info.sprue.y], [S[0], S[1]]) < r + rr + 3 || distSeg([x, y], [gateP[0], gateP[1]], [info.sprue.x, info.sprue.y]) < r + rr + 3) return false; }
    for (const [a2, b2] of info.feedSegs || []) if (distSeg([x, y], a2, b2) < r + rr + 3) return false;
    if (gateP && o.vents) for (const k of [1, 2, 3]) { const a = Math.atan2(gateDir[1], gateDir[0]) + k * Math.PI / 2, p = support(polys, Math.cos(a), Math.sin(a)); if (p && distSeg([x, y], p, [p[0] + Math.cos(a) * 500, p[1] + Math.sin(a) * 500]) < r + 4) return false; }
    for (const c of cores) { if (Math.abs(c.d[2]) > 0.5) continue; const a = c.axisPt, w = c.hs / 2 + r + 3;
      if (Math.abs(c.d[0]) > 0.5) { if (Math.abs(y - a[1]) < w && (c.d[0] > 0 ? x > a[0] : x < a[0])) return false; }
      else if (Math.abs(x - a[0]) < w && (c.d[1] > 0 ? y > a[1] : y < a[1])) return false; }
    return true;
  };
  const pinR = 3, pinH = Math.min(8, o.roof * 0.7), pinsA = [], pinsB = [];
  let pinPos = [], boltPos = [];
  // one pin is shifted so the halves only fit together one way
  const asym = [[X0 + off, Y0 + off], [X1 - off, Y0 + off], [X1 - off - 5, Y1 - off], [X0 + off, Y1 - off]];
  if (o.bolts) {
    pinPos = [asym[0], asym[2], asym[1], asym[3]].filter(c => clear(c[0], c[1], pinR)).slice(0, 2);
    boltPos = corners.filter(c => !pinPos.some(p => Math.hypot(p[0] - c[0], p[1] - c[1]) < 12) && clear(c[0], c[1], 3.5));
  } else pinPos = asym.filter(c => clear(c[0], c[1], pinR)).slice(0, 3);
  if (pinPos.length < 2) info.warnings.push('Not enough room for alignment pins; increase wall margin.');
  for (const [x, y] of pinPos) {
    if (mat.pins === 'printed') {
      F.push({ piece: 'B', face: 'parting', type: 'boss', x, y, d: 2 * pinR, h: pinH, note: `alignment pin Ø${2 * pinR} × ${pinH} (printed), 0.8 mm lead-in` });
      F.push({ piece: 'A', face: 'parting', type: 'hole', x, y, d: 2 * (pinR + o.pinClear), depth: pinH + 0.5, note: 'for alignment pin' });
      pinsB.push(K(Manifold.union([cyl(pinH - 1, pinR), K(cyl(1.01, pinR, pinR - 0.8).translate([0, 0, pinH - 1]))])).translate([x, y, zp - 0.01]));
      pinsA.push(cyl(pinH + 0.5, pinR + o.pinClear).translate([x, y, zp - 0.01]));
    } else {
      const dh = Math.min(10, o.roof - 2); info.dowel = { d: 6, depth: dh };
      for (const pc of ['A', 'B']) F.push({ piece: pc, face: 'parting', type: 'hole', x, y, d: 6, depth: dh, fit: 'H7', note: 'dowel Ø6 m6' });
      pinsA.push(cyl(dh, pinR).translate([x, y, zp - 0.01])); pinsB.push(cyl(dh, pinR).translate([x, y, zp - dh + 0.01]));
    }
  }
  const bolts = boltPos.map(([x, y]) => cyl(Z1 - Z0 + 2, 2.75).translate([x, y, Z0 - 1]));
  for (const [x, y] of boltPos) for (const pc of ['A', 'B']) F.push({ piece: pc, face: 'parting', type: 'through', x, y, d: 5.5, note: 'M5 bolt' });
  if (boltPos.length) { const need = Z1 - Z0 + 1 + 4 + 2; info.boltThrough = { d: 5, L: [25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 80, 90, 100, 110, 120].find(l => l >= need) || Math.ceil(need / 10) * 10 }; }
  // pry slots at two opposite corners
  const pry = o.pry ? [[X0, Y0], [X1, Y1]].map(([x, y]) => K(K(Manifold.cube([10, 10, 3], true)).rotate([0, 0, 45])).translate([x, y, zp])) : [];
  // ---- assemble ----
  const chan = ch.length ? K(Manifold.union(ch)) : null;
  // ---- core inserts: shank fills the bore, square head locks into a pocket split across both halves ----
  const coreSolids = [], corePockets = [], coreOut = [];
  const faceT = d => d[0] > .5 ? X1 : d[0] < -.5 ? -X0 : d[1] > .5 ? Y1 : d[1] < -.5 ? -Y0 : d[2] > .5 ? Z1 : -Z0;
  const ordered = [...cores].sort((p, q) => (q.paired ? 1 : 0) - (p.paired ? 1 : 0));
  for (const c of ordered) {
    const tf = faceT(c.d), wallAlong = tf - c.top; let P = Math.min(8, wallAlong - 4);
    if (P < 3) { P = Math.max(1.5, wallAlong - 1.5); info.warnings.push(`Insert ${c.name}: wall is thin for its head pocket; increase the side wall.`); }
    const inv = c.rot.map(v => -v), cs = K(new M.CrossSection([c.poly]));
    const hz = tf - P, grip = o.coreGrip ?? 10, clr = o.coreClr ?? 0.15;
    const shank = K(K(cs.extrude(hz - c.zIn + 0.02)).translate([0, 0, c.zIn - 0.01]));
    const ih = insertHead(M, c, hz, tf, P, grip, clr), head = K(ih.head); K(ih.pocket);
    if (!ih.locked) info.warnings.push(`Insert ${c.name}: no room for its locking lip; it is held by the clamped halves only.`);
    const solidR = K(Manifold.union([shank, head]));
    const off = K(cs.offset(clr, 'Round'));
    const pk = K(Manifold.union([K(K(off.extrude(hz - c.top + 1.02)).translate([0, 0, c.top - 1])), ih.pocket]));
    const solid = K(K(solidR.rotate(inv)).subtract(part));
    let fin = solid; for (const q of coreSolids) fin = K(fin.subtract(q));
    coreSolids.push(fin); corePockets.push(K(solidR.rotate(inv)), K(pk.rotate(inv)));
    coreOut.push({ name: c.name, d: c.d, rot: c.rot, mesh: meshFaces(fin), vol: fin.volume(), hs: c.hs });
    // keep-out zone 0.8 mm around the insert: sprue, runner, gate and vents must stay out of it
    if (chan || vents.length) {
      const ko = K(K(K(K(cs.offset(0.8, 'Round')).extrude(tf + grip - c.zIn + 0.8)).translate([0, 0, c.zIn - 0.8])).rotate(inv));
      const hitC = chan ? K(chan.intersect(ko)).volume() : 0;
      if (hitC > 0.01) info.warnings.push(`Sprue or runner runs into insert ${c.name}. Move the gate (or use a side gate).`);
      if (vents.length) { const hv = K(K(Manifold.union(vents)).intersect(ko)).volume(); if (hv > 0.001) info.warnings.push(`A vent crosses insert ${c.name}.`); }
    }
  }
  let A0 = K(Manifold.cube([X1 - X0, Y1 - Y0, Z1 - zp])).translate([X0, Y0, zp]);
  let B0 = K(Manifold.cube([X1 - X0, Y1 - Y0, zp - Z0])).translate([X0, Y0, Z0]);
  // inside the part's outline the split follows the part: the top half reaches down into an open casing as a core,
  // the bottom half up into one that opens downward; through holes are shut off where they are narrowest
  if (o.followPart !== false) {
    // the regions depend only on the part and the parting height: keep the last ones, so changing vents, slots or the gate rebuilds faster
    const { X, Y } = splitCached(M, part, mesh, zp);
    if (X) { A0 = K(A0.add(X)); B0 = K(B0.subtract(X)); info.coreDown = true; }
    if (Y) { A0 = K(A0.subtract(Y)); B0 = K(B0.add(Y)); info.coreUp = true; }
  }
  const ventHoles = [];
  for (const vp of o.ventAt || []) {
    const r0 = (o.ventHoleD || 0.8) / 2; let best = null;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const face = d[0] > 0 ? X1 : d[0] < 0 ? -X0 : d[1] > 0 ? Y1 : d[1] < 0 ? -Y0 : d[2] > 0 ? Z1 : -Z0;
      const len = face - (vp[0] * d[0] + vp[1] * d[1] + vp[2] * d[2]); if (len <= 0) continue;
      // must leave the part within 2 mm and never re-enter it, an insert or the feed
      let out = -1, bad = false;
      for (let t = 0.25; t < len; t += 0.4) { const q = [vp[0] + d[0] * t, vp[1] + d[1] * t, vp[2] + d[2] * t], inP = insideMesh(mesh, q);
        if (out < 0) { if (!inP) out = t; else if (t > 2) { bad = true; break; } } else if (inP || inCores(cores, q, 0.6)) { bad = true; break; } }
      if (bad || out < 0) continue;
      if (!best || len < best.len) best = { d, len };
    }
    if (!best) { info.warnings.push('No straight path out for one vent hole; vent that spot by hand.'); continue; }
    const { d, len } = best, c = K(Manifold.cylinder(len + 1.5, r0, r0, 16));
    const rot = d[2] > 0.5 ? [0, 0, 0] : d[2] < -0.5 ? [180, 0, 0] : d[0] > 0.5 ? [0, 90, 0] : d[0] < -0.5 ? [0, -90, 0] : d[1] > 0.5 ? [-90, 0, 0] : [90, 0, 0];
    ventHoles.push(K(K(c.rotate(rot)).translate([vp[0] - d[0] * 0.3, vp[1] - d[1] * 0.3, vp[2] - d[2] * 0.3])));
    (info.ventHoles = info.ventHoles || []).push({ p: vp, d, len });
  }
  // ---- pins from the back of the core half ----
  let cutAextra = [], cutBextra = [];
  let pinOut = [], pinCut = [];
  if (o.backPins && ((o.backPins.screw || []).length || (o.backPins.eject || []).length)) {
    const half = o.backPins.half || (info.coreUp ? 'B' : 'A');
    const bp = backPins(M, { ...o.backPins, printed: mat.pins === 'printed' }, { F, K, half, A0, B0, part, mesh, X0, X1, Y0, Y1, Z0, Z1, clr: o.pinClear ?? (mat.pins === 'printed' ? 0.15 : 0.01) });
    pinCut = bp.cut; pinOut = bp.solids.map(sd => ({ name: sd.name, kind: sd.kind, d: [0, 0, half === 'A' ? 1 : -1], rot: [0, 0, 0], mesh: meshOf(sd.man), size: sd.size, features: sd.features, meta: sd.meta, frame: sd.frame, faces: sd.kind === 'strip' ? meshFaces(sd.man) : null }));
    info.pinTable = bp.table; info.pinHalf = half; info.warnings.push(...bp.warn); info.stripRects = bp.rects;
  }
  if (info.pinHalf === 'B') cutBextra = pinCut; else cutAextra = pinCut;
  // ---- clamping screw slots: U-slots open to the long sides, through both halves; bolt head and nut sit in pockets inside the block ----
  const slots = [];
  if (o.slots) {
    const bsz = o.clampSize && o.clampSize !== 'auto' ? +o.clampSize : autoClampSize(X1 - X0, Y1 - Y0), CB = CLAMP_BOLTS[bsz] || CLAMP_BOLT;
    const r5 = CB.r, rh = CB.headD / 2 + 0.5, inset = Math.min(Math.max(7, rh + 2.5), m - rh - 2), bolt = pickClampBolt(Z1 - Z0, bsz), reachMax = CLAMP_REACH[bsz] || 35;
    if (inset < r5 + 1.5) { info.slotsUneven = true; info.warnings.push(`Side wall too thin for M${bsz} clamping screw slots; increase it to ${Math.ceil(r5 + 1.5 + rh + 2)} mm or more.`); }
    else if (!bolt) { info.slotsUneven = true; info.warnings.push(`Mould too thin for an M${bsz} clamping bolt with nut.`); }
    else {
      // long sides first; the short sides too when the long ones are crowded (pins, strips, sprue)
      const longX = (X1 - X0) >= (Y1 - Y0), faces = longX ? [[0, -1], [0, 1], [-1, 0], [1, 0]] : [[-1, 0], [1, 0], [0, -1], [0, 1]];
      const feedSegs = [...(info.feedSegs || [])]; if (gateP && info.sprue) feedSegs.push([gateP, [info.sprue.x, info.sprue.y]]); if (info.sprueTop && gateP) feedSegs.push([[info.sprue?.x ?? gateP[0], info.sprue?.y ?? gateP[1]], [info.sprueTop[0], info.sprueTop[1]]]); if (info.direct) feedSegs.push([[info.direct.x, info.direct.y], [info.direct.x, info.direct.y]]);
      const okSlot = (x, y) => {
        if (x + rh > ext[0] - 2 && x - rh < ext[2] + 2 && y + rh > ext[1] - 2 && y - rh < ext[3] + 2) return false;
        if (pinPos.some(([px, py]) => Math.hypot(px - x, py - y) < pinR + rh + 2)) return false;
        if ((info.stripRects || []).some(([x0, y0, x1, y1]) => x + rh + 1.5 > x0 && x - rh - 1.5 < x1 && y + rh + 1.5 > y0 && y - rh - 1.5 < y1)) return false;
        if (boltPos.some(([px, py]) => Math.hypot(px - x, py - y) < r5 + rh + 3)) return false;
        if (feedSegs.some(([a2, b2]) => distSeg([x, y], a2, b2) < rr + rh + 2)) return false;
        for (const c of cores) { if (Math.abs(c.d[2]) > 0.5) continue; const px = -c.d[1], py = c.d[0], lat = Math.abs((x - c.axisPt[0]) * px + (y - c.axisPt[1]) * py), along = (x - c.axisPt[0]) * c.d[0] + (y - c.axisPt[1]) * c.d[1]; if (along > 0 && lat < c.hs / 2 + rh + 2) return false; }
        return true;
      };
      // the injection pressure pushes the halves apart over the whole cavity, so the bolts must surround it:
      // try every set of 4 free spots round the block and keep the one that best encloses the middle of the cavity
      const W = X1 - X0, Dd = Y1 - Y0, cx0 = (ext[0] + ext[2]) / 2, cy0 = (ext[1] + ext[3]) / 2, size = Math.min(W, Dd);
      const ts = []; for (let t = 0.1; t < 0.905; t += 0.05) ts.push(+t.toFixed(2));
      const cand = [];
      for (const [fx, fy] of faces) for (const t of ts) {
        const x = fx ? (fx < 0 ? X0 + inset : X1 - inset) : X0 + W * t, y = fy ? (fy < 0 ? Y0 + inset : Y1 - inset) : Y0 + Dd * t;
        if (okSlot(x, y)) cand.push({ x, y, fx, fy, a: Math.atan2(y - cy0, x - cx0) });
      }
      // spacing: 18 mm apart; on two sides that meet, not both near the shared corner (that would cut the corner off)
      const cornerGap = inset + 2 * rh + 3;
      const far = (p, q) => {
        if (Math.hypot(p.x - q.x, p.y - q.y) < 18) return false;
        if (!(p.fx && q.fy) && !(p.fy && q.fx)) return true;
        const [a, c] = p.fx ? [p, q] : [q, p]; // a on a side face (x), c on an end face (y)
        const nearA = c.fy > 0 ? Y1 - a.y : a.y - Y0, nearC = a.fx > 0 ? X1 - c.x : c.x - X0;
        return nearA > cornerGap || nearC > cornerGap;
      };
      // how well a set holds the cavity shut: the middle well inside the bolt polygon, bolts' centre near the middle, every cavity corner near a bolt
      const corners = [[ext[0], ext[1]], [ext[2], ext[1]], [ext[0], ext[3]], [ext[2], ext[3]]];
      const score = set => {
        const s2 = [...set].sort((p, q) => p.a - q.a); let inside = Infinity;
        for (let i = 0; i < s2.length; i++) { const p = s2[i], q = s2[(i + 1) % s2.length], ex = q.x - p.x, ey = q.y - p.y, L = Math.hypot(ex, ey) || 1; inside = Math.min(inside, ((cx0 - p.x) * ey - (cy0 - p.y) * ex) / L * -1); }
        const mx = set.reduce((t, p) => t + p.x, 0) / set.length - cx0, my = set.reduce((t, p) => t + p.y, 0) / set.length - cy0;
        const reach = Math.max(...corners.map(([x, y]) => Math.min(...set.map(p => Math.hypot(p.x - x, p.y - y)))));
        return (inside - Math.hypot(mx, my) - 0.35 * reach) / size + (inside > 0.12 * size ? 1 : 0);
      };
      let best = null;
      const pick = (k, from, set) => {
        if (set.length === k) { const sc = score(set); if (!best || sc > best.sc) best = { sc, set: [...set] }; return; }
        for (let i = from; i < cand.length; i++) if (set.every(q => far(q, cand[i]))) { set.push(cand[i]); pick(k, i + 1, set); set.pop(); }
      };
      if (cand.length >= 4) pick(4, 0, []);
      if (!best && cand.length >= 3) pick(3, 0, []);
      if (!best && cand.length) { const set = []; for (const c of cand) if (set.every(q => far(q, c))) set.push(c); best = { sc: -9, set: set.slice(0, 2) }; }
      const chosen = best ? best.set : [];
      // long or crowded moulds: add slots (up to 6) where a stretch of the cavity edge is still far from any bolt
      const reachOf = set => corners.concat([[ext[0], cy0], [ext[2], cy0], [cx0, ext[1]], [cx0, ext[3]]]).reduce((t, [x, y]) => t + Math.max(0, Math.min(...set.map(p => Math.hypot(p.x - x, p.y - y))) - reachMax + 5), 0);
      const maxSlots = 6;
      while (chosen.length >= 3 && chosen.length < maxSlots) {
        const r0 = reachOf(chosen); if (r0 < 0.5) break;
        let add = null; for (const c of cand) if (!chosen.includes(c) && chosen.every(q => far(q, c))) { const r = reachOf([...chosen, c]); if (r < r0 - 4 && (!add || r < add.r)) add = { c, r }; }
        if (!add) break; chosen.push(add.c);
      }
      const pts8 = corners.concat([[ext[0], cy0], [ext[2], cy0], [cx0, ext[1]], [cx0, ext[3]]]), maxReach = chosen.length ? Math.max(...pts8.map(([x, y]) => Math.min(...chosen.map(p => Math.hypot(p.x - x, p.y - y))))) : Infinity;
      if (!chosen.length || !(best.sc > 1) || maxReach > reachMax) info.slotsUneven = true;
      if (chosen.length && best.sc > 1 && maxReach > reachMax) info.warnings.push(`One edge of the cavity is ${maxReach.toFixed(0)} mm from the nearest M${bsz} clamping bolt; it may open and flash there. A wider side wall or a bigger bolt helps.`);
      if (chosen.length && !(best.sc > 1)) info.warnings.push('The clamping slots cannot surround the cavity evenly (sprue, pins or strips are in the way); the far side may open and flash. Make the side wall wider or clamp the mould in a vice as well.');
      for (const { x, y, fx, fy } of chosen) {
        (info.slotXY = info.slotXY || []).push([+x.toFixed(2), +y.toFixed(2), fx, fy]);
        // local slot opens toward +Y; turn it to face the side it opens to
        const yaw = fy > 0 ? 0 : fy < 0 ? 180 : fx > 0 ? -90 : 90;
        slots.push(K(K(clampSlot(M, Z1 - Z0, bolt, inset + 1).rotate([0, 0, yaw])).translate([x, y, Z0])));
        F.push({ piece: 'A', face: 'back', type: 'slot', x, y, dir: [fx, fy], d: 2 * CB.r, cb: CB.headD + 4 * CB.clr, cbDepth: bolt.hd, thread: 'M' + bsz, note: `U-slot open to the side, head pocket Ø${(CB.headD + 4 * CB.clr).toFixed(1)} × ${bolt.hd.toFixed(1)} deep` });
        F.push({ piece: 'B', face: 'back', type: 'slot', x, y, dir: [fx, fy], d: 2 * CB.r, nut: CB.nutAF + CB.clr, nutDepth: bolt.nd, thread: 'M' + bsz, note: `U-slot open to the side, nut pocket ${(CB.nutAF + CB.clr).toFixed(2)} wide × ${bolt.nd.toFixed(1)} deep` });
      }
      if (!slots.length) { info.slotsUneven = true; info.warnings.push('No clear spot for clamping screw slots.'); }
      else info.slotBolt = bolt;
    }
  }
  info.slots = slots.length;
  const cutA = [...cutAextra, part, ...corePockets, ...ventHoles, ...slots, ...(chan ? [chan] : []), ...bolts, ...pry, ...(mat.pins === 'printed' ? pinsA : pinsA)];
  const cutB = [...cutBextra, part, ...corePockets, ...ventHoles, ...slots, ...(chan ? [chan] : []), ...vents, ...bolts, ...pry, ...(mat.pins === 'printed' ? [] : pinsB)];
  let A = A0.subtract(K(Manifold.union(cutA)));
  let B = B0.subtract(K(Manifold.union(cutB)));
  if (mat.pins === 'printed' && pinsB.length) { const t = B; B = B.add(K(Manifold.union(pinsB))); t.delete(); }
  // drop zero-volume slivers left where cut faces coincide
  const clean = man => { const parts = man.decompose(), keepP = parts.filter(q => q.volume() > 1); if (keepP.length === parts.length) { parts.forEach(q => q.delete()); return man; } const r = Manifold.compose(keepP); parts.forEach(q => q.delete()); man.delete(); return r; };
  A = clean(A); B = clean(B);
  for (const [nm, h] of [['A', A], ['B', B]]) { const n = h.decompose().filter(q => q.volume() > 1).length; if (n > 1) info.warnings.push(`Half ${nm} comes out in ${n} pieces; something cuts a part of it loose. Try moving the gate or turning off clamp slots.`); }
  const feedVol = chan ? (() => { const c = chan.subtract(part), v = c.volume(); c.delete(); return v; })() : 0;
  info.block = { x0: X0, y0: Y0, z0: Z0, x1: X1, y1: Y1, z1: Z1, w: X1 - X0, d: Y1 - Y0, h: Z1 - Z0 };
  info.partVol = part.volume(); info.feedVol = feedVol; info.gateP = gateP; info.gateDir = gateDir; info.pins = pinPos.length; info.bolts = boltPos.length;
  // press orientation dims
  if (o.mode === 'vice' && gateP) { const sdir = info.sprueDir || gateDir, alongX = Math.abs(sdir[0]) > 0.5; info.press = { h: alongX ? X1 - X0 : Y1 - Y0, w: alongX ? Y1 - Y0 : X1 - X0, d: Z1 - Z0 }; }
  else info.press = { h: Z1 - Z0, w: X1 - X0, d: Y1 - Y0 };
  const chanMesh = chan ? meshOf(chan) : null;
  for (const k of keep) { try { k.delete(); } catch (e) { } }
  info.cores = coreOut.length;
  return { A, B, info, chanMesh, cores: coreOut, pins: pinOut, partAllMesh: info.copies ? mesh : null };
}
// the clamping bolts hold the halves shut against the injection pressure, so they must surround the cavity;
// when the walls are too crowded for that, widen them (4 then 8 mm) and keep the first mould that clamps evenly
export function buildMould(M, part, mesh, o) {
  const r = buildMould1(M, part, mesh, o);
  if (!o.slots || o.autoWall === false || !r.info.slotsUneven) return r;
  const sz = r.info.slotBolt?.size, auto = !o.clampSize || o.clampSize === 'auto', smaller = auto && sz > 5 ? (sz === 8 ? 6 : 5) : null;
  const tries = [{ add: 4 }, ...(smaller ? [{ add: 0, size: smaller }, { add: 4, size: smaller }] : []), { add: 8 }];
  for (const t of tries) {
    const r2 = buildMould1(M, part, mesh, { ...o, wall: o.wall + t.add, ...(t.size ? { clampSize: t.size } : {}) });
    if (!r2.info.slotsUneven) {
      for (const h of [r.A, r.B]) try { h.delete(); } catch (e) { }
      if (t.add) { r2.info.wallAdded = t.add; r2.info.warnings.unshift(`Side wall widened by ${t.add} mm (to ${o.wall + t.add} mm) so the clamping slots can surround the cavity and hold it shut.`); }
      if (t.size) r2.info.warnings.unshift(`M${t.size} clamping bolts instead of M${sz}: the bigger slots did not fit round the cavity.`);
      return r2;
    }
    for (const h of [r2.A, r2.B]) try { h.delete(); } catch (e) { }
  }
  return r;
}
function segX(p1, p2, p3, p4) { const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]); if (Math.abs(d) < 1e-12) return false; const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d, u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d; return t > 0 && t < 1 && u >= 0 && u <= 1; }
function distSeg(p, a, b) { const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy; let t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }

// ---------- export ----------
export function stlBinary(mesh, flip) {
  const { vert: v, tri: t } = mesh, n = t.length / 3, buf = new ArrayBuffer(84 + n * 50), dv = new DataView(buf);
  let zmin = Infinity, zmax = -Infinity; for (let i = 2; i < v.length; i += 3) { zmin = Math.min(zmin, v[i]); zmax = Math.max(zmax, v[i]); }
  const P = i => flip ? [v[i], -v[i + 1], zmax - v[i + 2]] : [v[i], v[i + 1], v[i + 2] - zmin];
  dv.setUint32(80, n, true);
  for (let i = 0; i < n; i++) {
    const a = P(t[i * 3] * 3), b = P(t[i * 3 + 1] * 3), c = P(t[i * 3 + 2] * 3), o = 84 + i * 50;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx; const l = Math.hypot(nx, ny, nz) || 1;
    [nx / l, ny / l, nz / l, ...a, ...b, ...c].forEach((x, k) => dv.setFloat32(o + k * 4, x, true));
  }
  return buf;
}

// ---------- core inserts (loose cores for bores, e.g. a coolant tee) ----------
// only bores across the opening direction need loose inserts; holes along it are formed by the halves
const DIRS = [{ n: '+X', d: [1, 0, 0], r: [0, -90, 0] }, { n: '−X', d: [-1, 0, 0], r: [0, 90, 0] }, { n: '+Y', d: [0, 1, 0], r: [90, 0, 0] }, { n: '−Y', d: [0, -1, 0], r: [-90, 0, 0] }, { n: 'top', d: [0, 0, 1], r: [0, 0, 0] }, { n: 'bottom', d: [0, 0, -1], r: [180, 0, 0] }];
const sArea = q => q.reduce((a, v, i) => { const w = q[(i + 1) % q.length]; return a + v[0] * w[1] - w[0] * v[1]; }, 0) / 2;
function centroid(q) { let cx = 0, cy = 0, A = 0; q.forEach((v, i) => { const w = q[(i + 1) % q.length], c = v[0] * w[1] - w[0] * v[1]; A += c; cx += (v[0] + w[0]) * c; cy += (v[1] + w[1]) * c; }); return [cx / (3 * A), cy / (3 * A)]; }
function pip(p, q) { let ins = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const a = q[i], b = q[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
function polyDist(p, q) { let m = Infinity; for (let i = 0, j = q.length - 1; i < q.length; j = i++) m = Math.min(m, distSeg(p, q[j], q[i])); return m; }
export function rotPoint(r, p) { const [x, y, z] = p; if (r[0]) { const c = Math.cos(r[0] * D2R), s = Math.sin(r[0] * D2R); return [x, y * c - z * s, y * s + z * c]; } if (r[1]) { const c = Math.cos(r[1] * D2R), s = Math.sin(r[1] * D2R); return [x * c + z * s, y, -x * s + z * c]; } return [x, y, z]; }
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export function findCores(M, part, names = ['+X', '−X', '+Y', '−Y']) {
  const out = [];
  // a point is in an enclosed hole of a slice: inside some outer outline but not in material
  const enclosed = (polys, x, y) => { let inMat = false, inOuter = false; for (const p of polys) { if (pip([x, y], p)) { if (sArea(p) > 0) inOuter = true; inMat = !inMat; } } return inOuter && !inMat; };
  for (const D of DIRS) {
    if (!names.includes(D.n)) continue;
    const r = part.rotate(D.r), rb = r.boundingBox(), ext = rb.max[2] - rb.min[2];
    let rm = null, k = 0; const found = [];
    // look a few depths in from the face, so holes behind raised ribs or ridges are found too
    const depths = [...new Set([0.8, 2, 4, ext * 0.3].map(d => Math.min(d, ext * 0.45)).map(d => +d.toFixed(2)))];
    for (const dz of depths) {
      const zs = rb.max[2] - dz, cs = r.slice(zs), polys = cs.toPolygons(); cs.delete();
      for (const poly of polys) {
        const a = sArea(poly); if (a >= 0 || -a < 3) continue;
        const [cx, cy] = centroid(poly); if (!pip([cx, cy], poly)) continue;
        if (found.some(f => Math.hypot(f[0] - cx, f[1] - cy) < 1)) continue;
        rm = rm || meshOf(r);
        const all = zHits(rm, cx, cy);
        if (all.some(z => z > zs + 1e-3)) continue; // material above: not open to this side
        found.push([cx, cy]);
        const hits = all.filter(z => z < zs - 1e-3);
        // for a hole that runs right through, find where it stops being an enclosed hole (e.g. a window through a wall)
        let zOpen = rb.min[2];
        if (!hits.length) {
          let lo = zs, z = zs, step = Math.max(0.3, ext / 80);
          while (z > rb.min[2] + 0.05) { const zz = z - step; const c2 = r.slice(zz), pp = c2.toPolygons(); c2.delete(); if (!enclosed(pp, cx, cy)) { let a2 = zz, b2 = z; for (let it = 0; it < 6; it++) { const m = (a2 + b2) / 2, c3 = r.slice(m), q3 = c3.toPolygons(); c3.delete(); if (enclosed(q3, cx, cy)) b2 = m; else a2 = m; } zOpen = (a2 + b2) / 2; break; } z = zz; }
        }
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const v of poly) { x0 = Math.min(x0, v[0]); x1 = Math.max(x1, v[0]); y0 = Math.min(y0, v[1]); y1 = Math.max(y1, v[1]); }
        out.push({ name: D.n + (k ? ' ' + (k + 1) : ''), key: D.n + k, d: D.d, rot: D.r, poly: poly.map(v => [v[0], v[1]]).reverse(), cx, cy, top: rb.max[2], zEnd: hits.length ? hits[0] : null, zMin: rb.min[2], zOpen, size: Math.max(x1 - x0, y1 - y0) });
        k++;
      }
    }
    r.delete();
  }
  for (const c of out) { c.zIn = c.zEnd ?? c.zMin; c.axisPt = rotPoint(c.rot.map(v => -v), [c.cx, c.cy, c.top]); }
  // opposite through-bores: two inserts meeting where a cross bore joins, else in the middle
  for (const c of out) {
    if (c.zEnd !== null || c.paired) continue;
    const o = out.find(q => q !== c && q.zEnd === null && !q.paired && dot(q.d, c.d) < -0.9 && (() => { const v = [0, 1, 2].map(i => c.axisPt[i] - q.axisPt[i]), t = dot(v, c.d); return Math.hypot(...v.map((x, i) => x - t * c.d[i])) < 1; })());
    if (!o) continue;
    let s = (c.top - o.top) / 2;
    const x = out.find(q => q !== c && q !== o && Math.abs(dot(q.d, c.d)) < 0.5); if (x) s = dot(x.axisPt, c.d);
    c.zIn = s; o.zIn = -s; c.paired = o.paired = true;
  }
  for (const c of out) if (c.zEnd === null && !c.paired) c.zIn = c.zOpen;
  return out;
}
// insert head: a square key inside the pocket, a narrower neck through a lip at the mould face, and a wide grip
// outside. Closed, the lip traps the key, so injection pressure can't push the insert out and it can't turn.
// ---- M5 clamping bolt slot: U-slot open to one side, socket-head pocket at the top, hex-nut pocket at the bottom ----
// Built in a local frame: bolt axis along +Z from 0 to H, slot opening toward +Y (openLen past the centre).
// socket head cap screw ISO 4762 + hex nut ISO 4032; tensile stress area As (mm²) sets the clamping force at the same torque class
export const CLAMP_BOLTS = {
  5: { size: 5, d: 5, r: 2.75, headD: 8.5, headH: 5, nutAF: 8, nutT: 4.7, clr: 0.25, As: 14.2 },
  6: { size: 6, d: 6, r: 3.3, headD: 10, headH: 6, nutAF: 10, nutT: 5.2, clr: 0.25, As: 20.1 },
  8: { size: 8, d: 8, r: 4.4, headD: 13, headH: 8, nutAF: 13, nutT: 6.8, clr: 0.3, As: 36.6 } };
export const CLAMP_BOLT = CLAMP_BOLTS[5];
// automatic size: small blocks M5, medium M6, large M8 (fewer, stronger bolts instead of many M5)
export function autoClampSize(W, D) { const L = Math.max(W, D); return L <= 80 ? 5 : L <= 125 ? 6 : 8; }
// how far a stretch of cavity edge may be from the nearest bolt before it is likely to lift and flash
export const CLAMP_REACH = { 5: 35, 6: 42, 8: 52 };
const BOLT_L = [12, 16, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100, 110, 120, 130, 140, 150];
export function pickClampBolt(H, size = 5) {
  const b = CLAMP_BOLTS[size] || CLAMP_BOLT, hd = b.headH + 0.5;
  const L = BOLT_L.filter(l => l <= H - hd - 0.5 && H - hd - l + b.nutT + 0.5 <= Math.max(b.nutT + 1, H * 0.45)).pop();
  if (!L) return null;
  return { L, hd, nd: H - hd - L + b.nutT + 0.5, size: b.size, b, name: `M${b.size} × ${L}` };
}
export function clampSlot(M, H, bolt, openLen) {
  const { Manifold } = M, b = bolt.b || CLAMP_BOLT, r = b.r, rh = b.headD / 2 + b.clr * 2, w = b.nutAF + b.clr, cr = b.nutAF / Math.sqrt(3) + b.clr;
  const seg = (z0, z1, rad) => Manifold.union([Manifold.cylinder(z1 - z0, rad, rad, 40).translate([0, 0, z0]), Manifold.cube([2 * rad, openLen + 1, z1 - z0]).translate([-rad, 0, z0])]);
  return Manifold.union([
    seg(-1, H + 1, r),
    seg(H - bolt.hd, H + 1, rh),
    Manifold.cube([w, openLen + 1 + cr, bolt.nd + 1]).translate([-w / 2, -cr, -1]),
  ]);
}

// corner stop for the 3018 bed: an L that the block is pushed into; inside corner at (0,0), block sits at x>=0, y>=0
export function cornerStop(M, arm = 70, w = 16, h = 8) {
  const { Manifold } = M, U = a => Manifold.union(a);
  const body = U([Manifold.cube([arm + w, w, h]).translate([-w, -w, 0]), Manifold.cube([w, arm + w, h]).translate([-w, -w, 0])]);
  const slot = (cx, cy, along) => { const L = 18, r = 3.25, c = Manifold.cylinder(h + 2, r, r, 32), seg = along === 'x' ? Manifold.cube([L, 2 * r, h + 2]).translate([-L / 2, -r, 0]) : Manifold.cube([2 * r, L, h + 2]).translate([-r, -L / 2, 0]);
    const e1 = along === 'x' ? [-L / 2, 0] : [0, -L / 2], e2 = along === 'x' ? [L / 2, 0] : [0, L / 2];
    return U([seg, c.translate([e1[0], e1[1], 0]), c.translate([e2[0], e2[1], 0])]).translate([cx, cy, -1]); };
  const relief = Manifold.cylinder(h + 2, 1.5, 1.5, 24).translate([0, 0, -1]);
  return body.subtract(U([slot(arm * 0.35, -w / 2, 'x'), slot(arm * 0.8, -w / 2, 'x'), slot(-w / 2, arm * 0.35, 'y'), slot(-w / 2, arm * 0.8, 'y'), relief]));
}
// regions that cross the parting plane: X = mould material below zp that the top half forms, Y = above zp formed by the bottom half
export function splitRegions(M, part, mesh, zp, K = m => m) {
  const { Manifold, CrossSection } = M, env = envelope(mesh, part), { vert: v, tri: t } = mesh, s3 = Math.sin(3 * D2R), xs = [], ys = [];
  const selX = [], selY = [];
  for (let i = 0; i < env.n; i++) {
    if (!env.inSil[i]) continue;
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
    const nzA = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a]); // 2x projected area, signed
    if (Math.abs(nzA) < 1e-6) continue;
    const zc = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
    if (nzA > 0 && !env.up[i] && zc < zp - 1e-4) selX.push(i);
    else if (nzA < 0 && !env.down[i] && zc > zp + 1e-4) selY.push(i);
  }
  // the region between each such face and the parting plane: one closed solid per connected patch of faces
  // (the patch, its copy on the plane, side walls along the patch edge) instead of a hull per triangle, which
  // made dense STEP meshes take minutes
  const hullOf = (i, zc) => { const P = [0, 1, 2].map(k => { const a = t[i * 3 + k] * 3; return [v[a], v[a + 1], v[a + 2]]; }); return Manifold.hull([...P, ...P.map(q => [q[0], q[1], zc])]); };
  const patches = (sel0, zc, below, out) => {
    // faces that cross the plane keep a hull each (the patch solid needs every face on its own side)
    const sel = []; for (const i of sel0) { let cross = false; for (let k = 0; k < 3; k++) { const z = v[t[i * 3 + k] * 3 + 2]; if (below ? z > zc - 1e-4 : z < zc + 1e-4) cross = true; } if (cross) out.push(hullOf(i, zc)); else sel.push(i); }
    if (!sel.length) return;
    const inSel = new Map(sel.map((i, k) => [i, k])), edgeOwner = new Map(), par = sel.map((_, k) => k), find = k => { while (par[k] !== k) k = par[k] = par[par[k]]; return k; };
    const ek = (p, q) => p < q ? p * 4294967296 + q : q * 4294967296 + p;
    sel.forEach((i, k) => { for (let e = 0; e < 3; e++) { const p = t[i * 3 + e], q = t[i * 3 + (e + 1) % 3], key = ek(p, q), o2 = edgeOwner.get(key); if (o2 === undefined) edgeOwner.set(key, k); else par[find(o2)] = find(k); } });
    const comps = new Map(); sel.forEach((i, k) => { const r = find(k); (comps.get(r) || comps.set(r, []).get(r)).push(i); });
    for (const tris of comps.values()) {
      const vid = new Map(), V = [], T = [], idx = p => { let j = vid.get(p); if (j === undefined) { j = V.length / 3; vid.set(p, j); const z = v[p * 3 + 2]; V.push(v[p * 3], v[p * 3 + 1], z); } return j; };
      for (const i of tris) idx(t[i * 3]), idx(t[i * 3 + 1]), idx(t[i * 3 + 2]);
      const nb = V.length / 3; for (let j = 0; j < nb; j++) V.push(V[j * 3], V[j * 3 + 1], zc);
      const ecount = new Map(); for (const i of tris) for (let e = 0; e < 3; e++) { const key = ek(t[i * 3 + e], t[i * 3 + (e + 1) % 3]); ecount.set(key, (ecount.get(key) || 0) + 1); }
      for (const i of tris) {
        const [p, q, r] = [t[i * 3], t[i * 3 + 1], t[i * 3 + 2]].map(idx);
        T.push(p, r, q, p + nb, q + nb, r + nb); // the face turned inside out, and its copy on the plane
        for (const [u, w] of [[p, q], [q, r], [r, p]]) { const gu = t[i * 3 + [p, q, r].indexOf(u)], gw = t[i * 3 + [p, q, r].indexOf(w)]; if (ecount.get(ek(gu, gw)) === 1) T.push(u, w, w + nb, u, w + nb, u + nb); }
      }
      let m = null;
      try { m = new Manifold(new M.Mesh({ numProp: 3, vertProperties: new Float32Array(V), triVerts: new Uint32Array(T) })); if (m.status && m.status() !== 'NoError' && m.status().value !== 0) { m.delete(); m = null; } } catch (e) { m = null; }
      if (m && !(m.volume() > 0)) { m.delete(); m = null; }
      if (m) out.push(m); else for (const i of tris) out.push(hullOf(i, zc)); // odd patch: fall back to one hull per face
    }
  };
  patches(selX, zp + 0.01, true, xs); patches(selY, zp - 0.01, false, ys);
  const holeCol = (h, z0, z1) => { const L = h.levels.filter(l => l.z >= z0 - 0.13 && l.z <= z1 + 0.13); if (!L.length) return null;
    const cs = CrossSection.union(L.map(l => new CrossSection([sArea(l.q) < 0 ? l.q.slice().reverse() : l.q]))); if (cs.isEmpty()) return null; const m = cs.extrude(z1 - z0).translate([0, 0, z0]); cs.delete(); return m; };
  for (const h of env.holes) {
    if (h.zw < zp - 0.1) { const m = holeCol(h, h.zw, zp + 0.01); if (m) xs.push(m); }
    else if (h.zw > zp + 0.1) { const m = holeCol(h, zp - 0.01, h.zw); if (m) ys.push(m); }
  }
  const okm = a => a.filter(m => { const g = m.volume() > 1e-6; if (!g) m.delete(); return g; }); xs.splice(0, xs.length, ...okm(xs)); ys.splice(0, ys.length, ...okm(ys));
  const X = xs.length ? K(Manifold.union(xs)) : null, Y = ys.length ? K(Manifold.union(ys)) : null;
  xs.forEach(m => m.delete()); ys.forEach(m => m.delete());
  return { X, Y, env };
}
// ---------- pins from the back: screw-hole pins and ejector pins under a screwed strip (as on F107) ----------
// Standard headed ejector pins (ISO 6751 / Meusburger E1710) go in from the back of the core half. Screw-hole pins
// have their tip ground to the hole; ejector pins finish flush with the part. The heads sit in counterbores under
// a strip in a pocket on the back face, held by countersunk M5 screws; a hole in the strip over each pin lets you
// push the pins (and the part) out with a punch.
export const EJ_HEAD = { 3: { dk: 6, k: 3 }, 4: { dk: 8, k: 3 }, 5: { dk: 10, k: 3 }, 6: { dk: 12, k: 5 } };
const PIN_STOCK = [40, 50, 63, 80, 100, 125, 160];
export function findPinSpots(M, part, mesh, env, zp, half = 'A', o = {}) {
  const sgn = half === 'A' ? 1 : -1, g = rayGrid(mesh), out = { screw: [], eject: [] };
  for (const h of env.holes) {
    const L = h.levels.filter(l => sgn > 0 ? l.z >= h.zw - 0.01 : l.z <= h.zw + 0.01); if (!L.length) continue;
    const zEnd = sgn > 0 ? Math.max(...L.map(l => l.z)) : Math.min(...L.map(l => l.z)), len = Math.abs(zEnd - h.zw);
    const aw = Math.min(...h.levels.map(l => Math.abs(sArea(l.q)))), amax = Math.max(...L.map(l => Math.abs(sArea(l.q))));
    const dw = 2 * Math.sqrt(aw / Math.PI), dTop = 2 * Math.sqrt(amax / Math.PI);
    if (len < 2 || dTop > 5.2 || dw < 0.8) continue;
    // round enough for a turned pin tip
    const q = L[L.length - 1].q; let r0 = Infinity, r1 = 0; for (const [x, y] of q) { const r = Math.hypot(x - h.c[0], y - h.c[1]); r0 = Math.min(r0, r); r1 = Math.max(r1, r); }
    if (r1 - r0 > 0.35 * r1) continue;
    const D = [3, 4, 5, 6].find(d => d >= dTop + 0.8); if (!D) continue;
    out.screw.push({ kind: 'screw', x: h.c[0], y: h.c[1], zTip: h.zw, zEnd, D, dTip: dTop, dEnd: dw, len });
  }
  // ejector: flat spots that face the pin half, on the inside of the part (lowest first), clear of walls and screw pins
  const b = part.boundingBox(), D = o.ejectD || 3, rr = D / 2 + 0.6, cands = [];
  const topAt = (x, y) => { const hs = g.hits(x, y); return hs.length ? (sgn > 0 ? Math.max(...hs) : Math.min(...hs)) : null; };
  for (let x = b.min[0] + rr; x <= b.max[0] - rr; x += 1) for (let y = b.min[1] + rr; y <= b.max[1] - rr; y += 1) {
    const z = topAt(x, y); if (z === null) continue;
    let flat = true; for (let k = 0; k < 8 && flat; k++) { const a = k * Math.PI / 4, z2 = topAt(x + Math.cos(a) * rr, y + Math.sin(a) * rr); if (z2 === null || Math.abs(z2 - z) > 0.03) flat = false; }
    if (!flat) continue;
    cands.push({ x, y, z });
  }
  const zIn = sgn > 0 ? Math.min(...cands.map(c => c.z)) : Math.max(...cands.map(c => c.z));
  const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2;
  const ok = c => out.screw.every(p => Math.hypot(p.x - c.x, p.y - c.y) > p.D / 2 + D / 2 + 3);
  // like F107: put the ejector in a row with screw-hole pins, midway between two of them, so they share a strip
  const rows = []; for (const p of out.screw) for (const q of out.screw) if (p !== q && Math.abs(p.x - q.x) < 2.5 && p.y < q.y) rows.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, ax: 'y' }); else if (p !== q && Math.abs(p.y - q.y) < 2.5 && p.x < q.x) rows.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, ax: 'x' });
  const rowD = c => rows.length ? Math.min(...rows.map(r => (r.ax === 'y' ? Math.abs(c.x - r.x) : Math.abs(c.y - r.y)) * 10 + Math.hypot(c.x - r.x, c.y - r.y))) : Math.hypot(c.x - cx, c.y - cy);
  const inside = cands.filter(c => Math.abs(c.z - zIn) < 0.3 && ok(c)).sort((a, c) => rowD(a) - rowD(c));
  out.ejectCands = inside;
  return out;
}
export function backPins(M, o, c) {
  const { Manifold, CrossSection } = M, K = c.K, sgn = c.half === 'A' ? 1 : -1, back = sgn > 0 ? c.Z1 : c.Z0, H0 = c.half === 'A' ? c.A0 : c.B0;
  const stripT = o.stripT ?? 5, stroke = o.stroke ?? 3, clr = c.clr, warn = [], cut = [], solids = [], table = [];
  const cyl = (x, y, r, za, zb) => K(Manifold.cylinder(Math.abs(zb - za), r, r, 40).translate([x, y, Math.min(za, zb)]));
  const g = rayGrid(c.mesh), faceAt = (x, y) => { const hs = g.hits(x, y); return hs.length ? (sgn > 0 ? Math.max(...hs) : Math.min(...hs)) : null; };
  const pins = [...(o.screw || []), ...(o.eject || []).map(e => ({ kind: 'eject', x: e.x, y: e.y, D: e.D || 3 }))];
  const headTop = back - sgn * stripT;
  pins.forEach((p, n) => {
    const hd = EJ_HEAD[p.D], hb = headTop - sgn * hd.k;
    const face = p.kind === 'screw' ? p.zEnd : faceAt(p.x, p.y); if (face === null) { warn.push(`Pin ${n + 1} is not over the part; skipped.`); return; }
    const zTip = p.kind === 'screw' ? p.zTip : face;
    if ((hb - sgn * stroke - sgn * 2 - face) * sgn < 0) { warn.push(`Not enough room behind pin ${n + 1} for its head and stroke; make the ${c.half === 'A' ? 'top' : 'bottom'} half thicker (Roof).`); return; }
    const shank = K(K(cyl(p.x, p.y, p.D / 2, zTip - sgn * 0.02, hb).intersect(H0)).subtract(c.part));
    const pin = K(shank.add(cyl(p.x, p.y, hd.dk / 2, hb, headTop)));
    cut.push(K(cyl(p.x, p.y, p.D / 2 + clr, zTip - sgn * 0.05, back).intersect(H0)), cyl(p.x, p.y, hd.dk / 2 + 0.3, hb - sgn * stroke, back));
    if (c.F) c.F.push({ piece: c.half, face: 'back', type: 'pinhole', x: p.x, y: p.y, d: p.D, fit: 'H7', cb: hd.dk + 0.6, cbDepth: Math.abs(back - (hb - sgn * stroke)), note: `${p.kind === 'screw' ? 'screw-hole pin' : 'ejector pin'} Ø${p.D}: ream through, head counterbore Ø${(hd.dk + 0.6).toFixed(1)}` });
    const L = Math.abs(headTop - zTip), stock = PIN_STOCK.find(l => l >= L + 2) || Math.ceil(L);
    p.n = n + 1; p.L = L; p.hb = hb;
    table.push({ n: n + 1, kind: p.kind, D: p.D, x: p.x, y: p.y, stock: `E1710/${p.D}x${stock}`, cut: +L.toFixed(2),
      tip: p.kind === 'screw' ? `tip Ø${p.dTip.toFixed(2)} → Ø${p.dEnd.toFixed(2)} over ${p.len.toFixed(2)} mm, shoulder Ø${p.D}` : 'face flush with the part (follow its shape)' });
    solids.push({ name: `${p.kind === 'screw' ? 'Screw-hole pin' : 'Ejector pin'} ${n + 1} (Ø${p.D})`, kind: 'pin', man: pin, meta: { n: n + 1, kind: p.kind, D: p.D, dk: hd.dk, k: hd.k, L, stock: `E1710/${p.D}x${stock}`, dTip: p.dTip, dEnd: p.dEnd, len: p.len } });
  });
  // strips: pins in a row share one strip; screws at both ends
  const placed = pins.filter(p => p.L), strips = [], rects = [];
  const group = axis => { const k = axis === 'y' ? 'x' : 'y', srt = [...placed].sort((a, b) => a[k] - b[k]), gs = []; for (const p of srt) { const gp = gs[gs.length - 1]; if (gp && Math.abs(p[k] - gp[0][k]) < 3) gp.push(p); else gs.push([p]); } return gs; };
  const gy = group('y'), gx = group('x'), axis = gy.length <= gx.length ? 'y' : 'x', groups = axis === 'y' ? gy : gx;
  groups.forEach((gp, si) => {
    const a = axis === 'y' ? 'y' : 'x', b = axis === 'y' ? 'x' : 'y', dk = Math.max(...gp.map(p => EJ_HEAD[p.D].dk));
    const lo = Math.min(...gp.map(p => p[a])), hi = Math.max(...gp.map(p => p[a])), mid = gp.reduce((s, p) => s + p[b], 0) / gp.length, dev = Math.max(...gp.map(p => Math.abs(p[b] - mid)));
    const W = Math.max(14, dk + 6 + 2 * dev), srt = [...gp].sort((p, q) => p[a] - q[a]), rad = p => EJ_HEAD[p.D].dk / 2;
    // screws go in the gaps between pins when there is room (as on F107), otherwise past the ends
    const gaps = []; for (let k = 0; k + 1 < srt.length; k++) { const p = srt[k], q = srt[k + 1], room = (q[a] - rad(q)) - (p[a] + rad(p)); gaps.push({ lo: p[a] + rad(p), hi: q[a] - rad(q), room }); }
    let screws = [];
    const big = gaps.filter(g2 => g2.room >= 14 + 2 * 3.75).sort((u, w) => w.room - u.room);
    const one = gaps.filter(g2 => g2.room >= 2 * 2.75 + 2).sort((u, w) => w.room - u.room);
    if (one.length >= 2) screws = one.slice(0, 2).map(g2 => (g2.lo + g2.hi) / 2);
    else if (big.length) { const m2 = (big[0].lo + big[0].hi) / 2; screws = [m2 - 7, m2 + 7]; }
    const inner = screws.length === 2, ends = dk / 2 + 6.5;
    if (!inner) screws = [lo - ends, hi + ends];
    const sA = Math.min(lo - dk / 2 - 4.5, ...screws.map(u => u - 6)), sB = Math.max(hi + dk / 2 + 4.5, ...screws.map(u => u + 6)), Ls = sB - sA;
    const at = (u, v) => a === 'y' ? [v, u] : [u, v];
    const rect = (l, w, r) => K(K(CrossSection.square([l - 2 * r, w - 2 * r], true)).offset(r, 'Round'));
    const sec = rect(Ls, W, 3), c0 = at((sA + sB) / 2, mid), rot = a === 'y' ? 90 : 0;
    const zs = sgn > 0 ? back - stripT : back;
    const pocket = K(K(K(K(rect(Ls + 2 * Math.max(0.1, clr), W + 2 * Math.max(0.1, clr), 3.1).extrude(stripT + 1)).rotate([0, 0, rot])).translate([c0[0], c0[1], sgn > 0 ? back - stripT : back - 1])));
    cut.push(pocket);
    if (c.F) c.F.push({ piece: c.half, face: 'back', type: 'pocket', x: c0[0], y: c0[1], w: a === 'y' ? W + 2 * Math.max(0.1, clr) : Ls + 2 * Math.max(0.1, clr), l: a === 'y' ? Ls + 2 * Math.max(0.1, clr) : W + 2 * Math.max(0.1, clr), r: 3.1, depth: stripT, note: `pocket for strip ${si + 1}, corners R3.1` });
    let strip = K(K(K(sec.extrude(stripT)).rotate([0, 0, rot])).translate([c0[0], c0[1], zs]));
    const holes = [];
    for (const p of gp) holes.push(cyl(p.x, p.y, (p.D + 1) / 2, zs - 1, zs + stripT + 1));
    for (const u of screws) { const [x, y] = at(u, mid);
      // countersunk M5 from the outside face, tapped hole into the half
      holes.push(cyl(x, y, 2.75, zs - 1, zs + stripT + 1));
      const outer = sgn > 0 ? zs + stripT : zs, csk = K(Manifold.cylinder(2.875 + 0.01, 2.75, 5.75, 40)); holes.push(K(sgn > 0 ? csk.translate([x, y, outer - 2.875]) : K(csk.rotate([180, 0, 0])).translate([x, y, outer + 2.875])));
      // tapped by hand: aluminium gets a 1 mm spot to drill from; a print gets the Ø4.2 tapping hole
      const depth = 10, zt = headTop - sgn * depth, f = faceAt(x, y);
      if (f !== null && (zt - f) * sgn < 1.5) warn.push(`Strip ${si + 1} screw hole would come close to the cavity; check it.`);
      cut.push(cyl(x, y, 2.1, o.printed ? zt : headTop - sgn * 1, headTop + sgn * 0.01));
      if (c.F) c.F.push({ piece: c.half, face: 'back', type: 'tap', x, y, d: 4.2, depth: depth, depthFrom: stripT, thread: 'M5', note: `M5 × ${depth} from the pocket floor (drill Ø4.2), tap by hand` });
      table.push({ n: `S${si + 1}`, kind: 'tap', x, y, D: 5, note: `M5 for strip ${si + 1}: drill Ø4.2 × ${depth} mm and tap by hand${o.printed ? '' : ' (spot-marked)'}` }); }
    strip = K(strip.subtract(K(Manifold.union(holes))));
    const sf = []; const loc = (x, y) => a === 'y' ? [y - (c0[1] - Ls / 2), (c0[0] + W / 2) - x] : [x - (c0[0] - Ls / 2), y - (c0[1] - W / 2)];
    for (const p of gp) { const [u, v] = loc(p.x, p.y); sf.push({ type: 'through', x: u, y: v, d: p.D + 1, note: `punch hole over pin ${p.n}` }); }
    for (const u2 of screws) { const [x, y] = at(u2, mid), [u, v] = loc(x, y); sf.push({ type: 'csk', x: u, y: v, d: 5.5, cb: 11.5, angle: 90, note: 'M5 countersunk, 90° to Ø11.5' }); }
    strips.push({ name: `Strip ${si + 1} (${Ls.toFixed(0)} × ${W.toFixed(0)} × ${stripT})`, kind: 'strip', man: strip, size: [Ls, W, stripT], features: sf, radius: 3, frame: { axis: a, c0, Ls, W, z0: zs, T: stripT } });
    rects.push(a === 'y' ? [c0[0] - W / 2, c0[1] - Ls / 2, c0[0] + W / 2, c0[1] + Ls / 2] : [c0[0] - Ls / 2, c0[1] - W / 2, c0[0] + Ls / 2, c0[1] + W / 2]);
    if (Math.min(c0[0] - Ls / 2 - c.X0, c.X1 - c0[0] - Ls / 2, c0[1] - W / 2 - c.Y0, c.Y1 - c0[1] - W / 2) < 0 && a === 'x' || Math.min(c0[1] - Ls / 2 - c.Y0, c.Y1 - c0[1] - Ls / 2) < 0 && a === 'y') warn.push(`Strip ${si + 1} runs off the mould; make the walls wider.`);
  });
  return { cut, solids: [...solids, ...strips], table, warn, rects };
}
// ---------- single-stroke lettering for marks in the cavity ----------
// glyphs on a 4 × 6 grid (x right, y up), strokes as point lists
const GLYPHS = {
  A: [[0, 0, 0, 4, 2, 6, 4, 4, 4, 0], [0, 3, 4, 3]], B: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3], [3, 3, 4, 2, 4, 1, 3, 0, 0, 0]], C: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1]],
  D: [[0, 0, 0, 6, 2, 6, 4, 4, 4, 2, 2, 0, 0, 0]], E: [[4, 6, 0, 6, 0, 0, 4, 0], [0, 3, 3, 3]], F: [[4, 6, 0, 6, 0, 0], [0, 3, 3, 3]], G: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 3, 2, 3]],
  H: [[0, 0, 0, 6], [4, 0, 4, 6], [0, 3, 4, 3]], I: [[1, 6, 3, 6], [2, 6, 2, 0], [1, 0, 3, 0]], J: [[4, 6, 4, 1, 3, 0, 1, 0, 0, 1]], K: [[0, 0, 0, 6], [4, 6, 0, 2], [1.4, 3.4, 4, 0]],
  L: [[0, 6, 0, 0, 4, 0]], M: [[0, 0, 0, 6, 2, 3, 4, 6, 4, 0]], N: [[0, 0, 0, 6, 4, 0, 4, 6]], O: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0]],
  P: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3]], Q: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0], [2.5, 1.5, 4, 0]], R: [[0, 0, 0, 6, 3, 6, 4, 5, 4, 4, 3, 3, 0, 3], [2, 3, 4, 0]],
  S: [[4, 5, 3, 6, 1, 6, 0, 5, 0, 4, 1, 3, 3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1]], T: [[0, 6, 4, 6], [2, 6, 2, 0]], U: [[0, 6, 0, 1, 1, 0, 3, 0, 4, 1, 4, 6]], V: [[0, 6, 2, 0, 4, 6]],
  W: [[0, 6, 1, 0, 2, 3, 3, 0, 4, 6]], X: [[0, 0, 4, 6], [0, 6, 4, 0]], Y: [[0, 6, 2, 3, 4, 6], [2, 3, 2, 0]], Z: [[0, 6, 4, 6, 0, 0, 4, 0]],
  0: [[1, 0, 0, 1, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0], [0.5, 1, 3.5, 5]], 1: [[1, 5, 2, 6, 2, 0], [1, 0, 3, 0]], 2: [[0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 0, 0, 4, 0]],
  3: [[0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 1.5, 3], [3, 3, 4, 2, 4, 1, 3, 0, 1, 0, 0, 1]], 4: [[3, 0, 3, 6, 0, 2, 4, 2]], 5: [[4, 6, 0, 6, 0, 3, 3, 3, 4, 2, 4, 1, 3, 0, 0, 0]],
  6: [[3, 6, 1, 6, 0, 5, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 3, 3, 0, 3]], 7: [[0, 6, 4, 6, 1.5, 0]], 8: [[1, 3, 0, 4, 0, 5, 1, 6, 3, 6, 4, 5, 4, 4, 3, 3, 1, 3, 0, 2, 0, 1, 1, 0, 3, 0, 4, 1, 4, 2, 3, 3]],
  9: [[4, 3, 1, 3, 0, 4, 0, 5, 1, 6, 3, 6, 4, 5, 4, 1, 3, 0, 1, 0]], '-': [[0.5, 3, 3.5, 3]], '.': [[1.8, 0, 2.2, 0]], '/': [[0, 0, 4, 6]], '>': [[0.5, 5, 3.5, 3, 0.5, 1]], '<': [[3.5, 5, 0.5, 3, 3.5, 1]],
  '+': [[2, 1.5, 2, 4.5], [0.5, 3, 3.5, 3]], ':': [[2, 1, 2, 1.3], [2, 4, 2, 4.3]], '%': [[0, 0, 4, 6], [0.5, 5.5, 0.6, 5.5], [3.4, 0.5, 3.5, 0.5]], '(': [[2.5, 6, 1.5, 4.5, 1.5, 1.5, 2.5, 0]], ')': [[1.5, 6, 2.5, 4.5, 2.5, 1.5, 1.5, 0]],
};
// text as a CrossSection, height h mm, centred on the origin; letters run along +X
export function textSection(M, text, h, minStroke = 0.35) {
  const { CrossSection } = M, s = h / 6, w = Math.max(minStroke, h * 0.13), r = w / 2, adv = 5.2 * s, parts = [];
  const chars = [...String(text).toUpperCase()]; let x = 0;
  for (const ch of chars) {
    const g = GLYPHS[ch];
    if (g) for (const st of g) {
      const pts = []; for (let i = 0; i < st.length; i += 2) pts.push([x + st[i] * s, st[i + 1] * s]);
      for (let i = 0; i + 1 < pts.length; i++) { const [a, b] = [pts[i], pts[i + 1]], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-6, nx = -dy / L * r, ny = dx / L * r;
        parts.push(new CrossSection([[[a[0] + nx, a[1] + ny], [a[0] - nx, a[1] - ny], [b[0] - nx, b[1] - ny], [b[0] + nx, b[1] + ny]]])); }
      for (const p of pts) parts.push(CrossSection.circle(r, 12).translate(p));
    }
    x += adv;
  }
  if (!parts.length) return null;
  const u = CrossSection.union(parts); parts.forEach(p => p.delete());
  const tw = x - adv + 4 * s, out = u.translate([-tw / 2, -h / 2]); u.delete();
  return { cs: out, width: tw };
}
// a mark solid on the part surface at p with outward normal n: raised (added to the part) or recessed (cut from it)
export function markSolid(M, mk) {
  const t = textSection(M, mk.text, mk.size, mk.minStroke); if (!t) return null;
  const n = mk.n, L = Math.hypot(...n) || 1, nz = [n[0] / L, n[1] / L, n[2] / L];
  // letters read along X (or Y when the face looks along X), upright toward +Y / +Z
  let ux = Math.abs(nz[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]; const d = ux[0] * nz[0] + ux[1] * nz[1] + ux[2] * nz[2];
  ux = [ux[0] - d * nz[0], ux[1] - d * nz[1], ux[2] - d * nz[2]]; const ul = Math.hypot(...ux); ux = ux.map(v => v / ul);
  const uy = [nz[1] * ux[2] - nz[2] * ux[1], nz[2] * ux[0] - nz[0] * ux[2], nz[0] * ux[1] - nz[1] * ux[0]];
  const z0 = mk.raised ? -0.4 : -mk.depth, z1 = mk.raised ? mk.depth : 0.4;
  const e = t.cs.extrude(z1 - z0).translate([0, 0, z0]); t.cs.delete();
  const rot = mk.rot || 0, c = Math.cos(rot * Math.PI / 180), s = Math.sin(rot * Math.PI / 180), ax = ux.map((v, i) => c * v + s * uy[i]), ay = uy.map((v, i) => -s * ux[i] + c * v);
  const m = [ax[0], ax[1], ax[2], 0, ay[0], ay[1], ay[2], 0, nz[0], nz[1], nz[2], 0, mk.p[0], mk.p[1], mk.p[2], 1]; // column-major 4×4
  const out = e.transform(m); e.delete(); return out;
}
export function insertHead(M, c, hz, tf, P, grip, clr) {
  const { Manifold } = M, hs = c.hs, ns = Math.min(hs - 3, Math.max(c.size + 2, hs * 0.55)), lip = Math.min(3, Math.max(1.5, P * 0.4)), kt = tf - lip, all = [];
  const box = (w, z0, z1) => { const b = Manifold.cube([w, w, z1 - z0]), t = b.translate([c.cx - w / 2, c.cy - w / 2, z0]); b.delete(); all.push(t); return t; };
  const locked = ns >= c.size + 1 && kt - hz >= 1.5;
  const head = locked ? Manifold.union([box(hs, hz, kt), box(ns, kt - 0.01, tf + 0.5), box(hs, tf + 0.5, tf + grip)]) : Manifold.union([box(hs, hz, tf + grip)]);
  const pocket = locked ? Manifold.union([box(hs + 2 * clr, hz - clr, kt + clr), box(ns + 2 * clr, kt - 0.01, tf + 1)]) : Manifold.union([box(hs + 2 * clr, hz - clr, tf + 1)]);
  all.forEach(m => m.delete());
  return { head, pocket, locked };
}
// an insert of a part copy turned by rot (0 or 180° about Z) and moved by t
export function moveCore(c, rot, t) {
  if (!rot && !t[0] && !t[1]) return { ...c };
  const map = p => { const q = rot ? [-p[0], -p[1], p[2]] : p; return [q[0] + t[0], q[1] + t[1], q[2]]; };
  const d = rot ? [-c.d[0], -c.d[1], c.d[2]] : c.d, D = DIRS.find(e => Math.abs(e.d[0] - d[0]) + Math.abs(e.d[1] - d[1]) + Math.abs(e.d[2] - d[2]) < 1e-6);
  const inv = c.rot.map(v => -v), toNew = p => rotPoint(D.r, map(rotPoint(inv, p)));
  const poly = c.poly.map(([x, y]) => { const q = toNew([x, y, c.top]); return [q[0], q[1]]; });
  const zOf = z => toNew([c.poly[0][0], c.poly[0][1], z])[2];
  const out = { ...c, name: D.n, d: D.d, rot: D.r, poly: sArea(poly) < 0 ? poly.reverse() : poly, top: zOf(c.top), zIn: zOf(c.zIn), axisPt: map(c.axisPt) };
  if (c.zEnd != null) out.zEnd = zOf(c.zEnd); if (c.zOpen != null) out.zOpen = zOf(c.zOpen); if (c.zMin != null) out.zMin = zOf(c.zMin);
  if (c.cx != null) { const q = rotPoint(D.r, out.axisPt); out.cx = q[0]; out.cy = q[1]; }
  return out;
}
export function inCores(cores, p, m = 0) {
  for (const k of cores) { const q = rotPoint(k.rot, p); if (q[2] < k.zIn - m || q[2] > k.top + 50) continue; if (pip([q[0], q[1]], k.poly) || (m > 0 && polyDist([q[0], q[1]], k.poly) < m)) return true; }
  return false;
}
export function coreMask(mesh, cores, on) {
  const { vert: v, tri: t } = mesh, n = t.length / 3, mask = new Uint8Array(n); if (!cores.length) return mask;
  const act = cores.filter(c => !on || on(c));
  for (let i = 0; i < n; i++) {
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3, p = [(v[a] + v[b] + v[c]) / 3, (v[a + 1] + v[b + 1] + v[c + 1]) / 3, (v[a + 2] + v[b + 2] + v[c + 2]) / 3];
    for (const k of act) { const q = rotPoint(k.rot, p); if (q[2] < k.zIn - 0.3 || q[2] > k.top + 0.5) continue; if (pip([q[0], q[1]], k.poly) || polyDist([q[0], q[1]], k.poly) < 0.4) { mask[i] = 1; break; } }
  }
  return mask;
}

// ---------- sample part: cap with boss, hole and tab, straight walls (no draft) ----------
export function sampleTee(M) {
  const { Manifold } = M, k = [], K = m => { k.push(m); return m; };
  const run = K(Manifold.cylinder(64, 8, 8, 64, true).rotate([0, 90, 0])), br = K(Manifold.cylinder(34, 8, 8, 64).rotate([-90, 0, 0]));
  const rb = K(Manifold.cylinder(70, 5.5, 5.5, 48, true).rotate([0, 90, 0])), bb = K(Manifold.cylinder(40, 5.5, 5.5, 48).rotate([-90, 0, 0]));
  const barbs = [];
  for (const s of [-1, 1]) for (const x of [22, 27]) barbs.push(K(K(Manifold.cylinder(4, 9.2, 8, 64).rotate([0, s * 90, 0])).translate([s * x, 0, 0])));
  for (const y of [24, 29]) barbs.push(K(K(Manifold.cylinder(4, 9.2, 8, 64).rotate([-90, 0, 0])).translate([0, y, 0])));
  const body = K(Manifold.union([run, br, ...barbs])), r = body.subtract(K(Manifold.union([rb, bb])));
  for (const m of k) m.delete(); return r;
}
export function samplePart(M) {
  const { Manifold } = M, k = [];
  const K = m => { k.push(m); return m; };
  const outer = K(Manifold.cylinder(14, 20, 20, 96)), inner = K(Manifold.cylinder(12, 18, 18, 96).translate([0, 0, -0.01]));
  const boss = K(Manifold.cylinder(8.5, 4, 4, 48).translate([0, 0, 3.6])), hole = K(Manifold.cylinder(20, 1.5, 1.5, 32).translate([0, 0, -1]));
  const tab = K(Manifold.cube([12, 8, 2]).translate([18, -4, 12]));
  const tabHole = K(Manifold.cylinder(4, 1.6, 1.6, 32).translate([26, 0, 11]));
  const cup = K(outer.subtract(inner)), u = K(Manifold.union([cup, boss, tab]));
  const r = u.subtract(K(Manifold.union([hole, tabHole])));
  for (const m of k) m.delete();
  return r;
}
