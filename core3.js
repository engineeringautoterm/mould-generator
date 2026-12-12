// Three-part mould: a base plate under the part, and two side halves on top of it that open left and right.
// Frame: base pulls down (-Z) and forms the part's underside (below zb = part bottom);
// the side halves split on the plane x = xs and pull -X (left) and +X (right).
// The nozzle comes down on the split line from the top.
import * as C from './core.js';
const D2R = Math.PI / 180;

export const ORIENTS3 = []; // base direction (6 part rotations) x split axis (0 or 90 deg about Z)
for (const r of C.ORIENTS) for (const z of [0, 90]) ORIENTS3.push({ r, z });
export function orient3(base, o) { const p = base.rotate(o.r).rotate([0, 0, o.z]), b = p.boundingBox(); return p.translate([-(b.min[0] + b.max[0]) / 2, -(b.min[1] + b.max[1]) / 2, -b.min[2]]); }

// per-triangle data with the "draw axis" taken along X (for the side halves)
export function triDataX(mesh) {
  const td = C.triData(mesh), { vert: v, tri: t } = mesh;
  for (let i = 0; i < td.n; i++) { const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3; td.N[i * 3 + 2] = td.N[i * 3]; td.C[i] = (v[a] + v[b] + v[c]) / 3; }
  return td;
}
// which piece forms each face, and whether it releases: 0 ok, 1 low draft, 2 no draft, 3 undercut, 4 insert
export function classify3(mesh, xs, zb, recDraft, mask) {
  const td = C.triData(mesh), { vert: v, tri: t } = mesh, cls = new Uint8Array(td.n), area = [0, 0, 0, 0, 0], piece = new Uint8Array(td.n);
  const s = Math.sin(recDraft * D2R), s0 = Math.sin(0.25 * D2R);
  for (let i = 0; i < td.n; i++) {
    if (mask && mask[i]) { cls[i] = 4; area[4] += td.A[i]; continue; }
    const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3, cx = (v[a] + v[b] + v[c]) / 3, cz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
    const nx = td.N[i * 3], nz = td.N[i * 3 + 2];
    let dz;
    if (cz < zb + 0.05 && nz < -0.5) { piece[i] = 0; dz = -nz; } // base: pulls down
    else if (cx < xs || (Math.abs(cx - xs) < 1e-4 && nx < 0)) { piece[i] = 1; dz = -nx; } // left half pulls -X
    else { piece[i] = 2; dz = nx; } // right half pulls +X
    let k = 0; if (dz < -s0) k = 3; else if (dz < s0) k = 2; else if (dz < s * 0.999) k = 1;
    // faces parallel to the side pull (tops, ends, overhang undersides) slide out sideways: count them as "no draft", not undercut
    cls[i] = k; area[k] += td.A[i];
  }
  return { cls, area, piece };
}
// split position along X with the least undercut (same method as the two-part parting plane)
export function autoSplit(part, mesh, mask) {
  const r = part.rotate([0, -90, 0]), ap = C.autoParting(r, triDataX(mesh), mask); r.delete(); return ap; // z' = x
}
// draft for the side halves: tilt faces that run along X about the split plane; the base face stays flat
export function addDraft3(M, part, mesh, xs, angle, mask) {
  if (!(angle > 0)) return part;
  const td = C.triData(mesh), m2 = new Uint8Array(td.n), zb = part.boundingBox().min[2], { vert: v, tri: t } = mesh;
  for (let i = 0; i < td.n; i++) { const cz = (v[t[i * 3] * 3 + 2] + v[t[i * 3 + 1] * 3 + 2] + v[t[i * 3 + 2] * 3 + 2]) / 3; m2[i] = (mask && mask[i]) || (cz < zb + 0.05 && td.N[i * 3 + 2] < -0.99) ? 1 : 0; }
  const r = part.rotate([0, -90, 0]); // x -> z
  const d = C.addDraft(M, r, xs, angle, m2); r.delete();
  if (!d) return null; const back = d.rotate([0, 90, 0]); d.delete(); return back;
}
export function autoOrient3(M, base) {
  let best = null;
  ORIENTS3.forEach((o, i) => {
    if (o.r === C.ORIENTS[5]) return; // upside-down duplicate of 0 for the side split, but base changes: keep it simple and skip
    const p = orient3(base, o), mesh = C.meshOf(p), cores = C.findCores(M, p, ['+Y', '−Y', 'top']), fp = fixedPins(M, p), mask = C.coreMask(mesh, [...cores, ...fp.down, ...fp.side]);
    const ap = autoSplit(p, mesh, mask), cl = classify3(mesh, ap.zp, 0, 1, mask);
    // flat underside to sit on the base is a plus
    const td = C.triData(mesh); let flat = 0; for (let k = 0; k < td.n; k++) if (td.N[k * 3 + 2] < -0.99 && td.C[k] < 0.05) flat += td.A[k];
    let ca = 0; const cm = C.coreMask(mesh, cores); for (let k = 0; k < td.n; k++) if (cm[k]) ca += td.A[k];
    const score = cl.area[3] * 1000 + cores.length * 60 + ca * 2 - flat * 0.3 + p.boundingBox().max[2] * 0.01;
    if (globalThis.DEBUG3) console.log('o3', i, JSON.stringify(o), 'under', cl.area[3].toFixed(1), 'cores', cores.map(c => c.name).join(','), 'pins', fp.down.length + '/' + fp.side.length, 'flat', flat.toFixed(0), 'score', score.toFixed(0));
    if (!best || score < best.score) best = { i, score };
    p.delete();
  });
  return best ? best.i : 0;
}
// sprue spot on the split line: top of the part, near the middle, thick enough, clear of inserts
export function autoFeed3(part, mesh, xs, cores) {
  const b = part.boundingBox(); let best = null;
  for (let k = 0; k <= 60; k++) {
    const y = b.min[1] + (b.max[1] - b.min[1]) * (0.02 + 0.96 * k / 60), h = C.zHits(mesh, xs, y);
    if (h.length < 2 || h[0] - h[1] < 0.8) continue;
    if (cores.length && C.inCores(cores, [xs, y, h[0] - 1.5], 2.5)) continue;
    if (cores.some(c => c.d[2] > 0.5 && Math.hypot(c.axisPt[0] - xs, c.axisPt[1] - y) < Math.max(12, c.size * 1.5 + 4) / 2 + 5)) continue;
    const score = Math.abs(y) + (b.max[2] - h[0]) * 0.5;
    if (!best || score < best.score) best = { score, y, top: h[0] };
  }
  return best ? { directY: +best.y.toFixed(1) } : { directY: 0 };
}

// solid prism of a found bore, from its inner end to past the outside face (mould frame)
function borePrism(M, c, extra = 2) { const cs = new M.CrossSection([c.poly]), e = cs.extrude(c.top + extra - c.zIn + 0.02), t = e.translate([0, 0, c.zIn - 0.01]), r = t.rotate(c.rot.map(v => -v)); cs.delete(); e.delete(); t.delete(); return r; }
// bores the base forms with fixed pins (open downward), minus whatever the side halves form (bores along X)
export function fixedPins(M, part) {
  const down = C.findCores(M, part, ['bottom']), side = C.findCores(M, part, ['+X', '−X']);
  return { down, side };
}
export function pinMask(mesh, fp) { return C.coreMask(mesh, [...fp.down, ...fp.side]); }
export function buildMould3(M, part, mesh, o) {
  const { Manifold } = M, b = part.boundingBox(), keep = [], K = m => { keep.push(m); return m; }, info = { warnings: [], features: [] }, F = info.features;
  const mat = C.MOULD_MATS[o.mat], xs = o.xs, zb = b.min[2], cores = (o.cores || []).filter(c => c.on !== false);
  const cyl = (h, r1, r2) => K(Manifold.cylinder(h, r1, r2 ?? r1, 40));
  // block
  let ext = [b.min[0], b.min[1], b.max[0], b.max[1]], zHi = b.max[2] + o.roof;
  for (const c of cores) {
    c.hs = Math.max(o.coreHead || 12, c.size * 1.5 + 4); const h = c.hs / 2 + 3, a = c.axisPt;
    if (Math.abs(c.d[2]) > 0.5) { ext = [Math.min(ext[0], a[0] - h), Math.min(ext[1], a[1] - h), Math.max(ext[2], a[0] + h), Math.max(ext[3], a[1] + h)]; }
    else { ext[0] = Math.min(ext[0], a[0] - h); ext[2] = Math.max(ext[2], a[0] + h); zHi = Math.max(zHi, a[2] + h); }
  }
  const m = o.wall, X0 = ext[0] - m, Y0 = ext[1] - m, X1 = ext[2] + m, Y1 = ext[3] + m, Z0 = zb - o.roof, Z1 = zHi;
  if (xs - X0 < 8 || X1 - xs < 8) info.warnings.push('Split line is close to the mould edge; one side half is thin.');
  // ---- sprue: from the top, on the split line, straight down onto the part ----
  const sy = o.directY ?? 0, hit = C.zHits(mesh, xs, sy), zTop = hit.length ? hit[0] : b.max[2];
  if (!hit.length) info.warnings.push('The sprue spot is not over the part; move it along the split line.');
  const r0 = o.sprueD / 2, taper = Math.tan(1.5 * D2R), z0 = zTop - 0.3, L = Z1 + 0.1 - z0;
  const ch = [cyl(L, r0 + L * taper, r0).translate([xs, sy, z0])];
  if (o.seat === 'cone' && o.seatD > o.sprueD) { const h = (o.seatD - o.sprueD) / 2 / Math.tan(o.seatAngle / 2 * D2R); ch.push(K(cyl(h + 0.01, o.sprueD / 2, o.seatD / 2).translate([xs, sy, Z1 - h + 0.01]))); }
  const chan = K(Manifold.union(ch));
  info.sprueTop = [xs, sy, Z1]; info.gateP = [xs, sy]; info.gates = [[xs, sy]];
  // features for the drawings, in the mould frame (x, y, z); the drawing turns them with each piece
  for (const pc of ['left', 'right']) F.push({ piece: pc, face: 'parting', type: 'sprue', x: xs, y: sy, z: Z1, d: o.sprueD, len: L, seat: o.seat === 'cone' ? o.seatD : 0, seatAngle: o.seatAngle, note: `sprue half-round Ø${o.sprueD} at the bottom, 3° taper, from the top face down onto the part` });
  // ---- vents on the split face, out to the front and back ----
  const vents = [];
  if (o.vents) {
    const mv = C.MOULD_MATS[o.mat] || C.MOULD_MATS.sla, VW = mv.ventW, VL = mv.ventLand, VR = Math.max(mv.ventRelief, o.ventD + 0.2);
    // rotated frame: (x', y', z') = (-z, y, x) for rotate [0,-90,0]; polygon coords are (x', y') = (-z, y)
    const r = part.rotate([0, -90, 0]), rb = r.boundingBox(), sl = x => { const cs = r.slice(Math.min(rb.max[2] - 0.05, Math.max(rb.min[2] + 0.05, x))), p = cs.toPolygons(); cs.delete(); return p; };
    const polys = sl(xs), all = [...polys, ...sl(xs - VR)]; r.delete();
    info.vents = [];
    for (const sgn of [1, -1]) {
      let best = null; for (const p of polys) for (const q of p) if (!best || q[1] * sgn > best[1] * sgn) best = q;
      if (!best) continue; const z = -best[0];
      // furthest reach of the part across the vent width, at the split face and as deep as the relief channel
      let y = best[1]; for (const p of all) for (const q of p) if (Math.abs(-q[0] - z) <= VW / 2 + 0.3 && q[1] * sgn > y * sgn) y = q[1];
      if (cores.length && C.inCores(cores, [xs, y + sgn * 2, z], 1.5)) continue;
      const len = sgn > 0 ? Y1 - y : y - Y0; if (len < VL + 2) continue;
      const land = K(Manifold.cube([o.ventD + 0.001, VL + 1, VW])).translate([xs - o.ventD, sgn > 0 ? y - 1 : y - VL, z - VW / 2]);
      const relief = K(Manifold.cube([VR, len - VL + 1, VW])).translate([xs - VR, sgn > 0 ? y + VL : y - len - 1, z - VW / 2]);
      vents.push(K(Manifold.union([land, relief]))); info.vents.push({ p: [xs, y, z], d: [0, sgn, 0] });
    }
  }
  // ---- core inserts (bores across both pull directions) ----
  const coreSolids = [], corePockets = [], coreOut = [];
  const faceT = d => d[0] > .5 ? X1 : d[0] < -.5 ? -X0 : d[1] > .5 ? Y1 : d[1] < -.5 ? -Y0 : d[2] > .5 ? Z1 : -Z0;
  for (const c of [...cores].sort((p, q) => (q.paired ? 1 : 0) - (p.paired ? 1 : 0))) {
    const tf = faceT(c.d), wallAlong = tf - c.top; let P = Math.min(8, wallAlong - 4); if (P < 3) P = Math.max(1.5, wallAlong - 1.5);
    const inv = c.rot.map(v => -v), cs = K(new M.CrossSection([c.poly])), hz = tf - P, grip = o.coreGrip ?? 10, clr = o.coreClr ?? 0.15;
    const shank = K(K(cs.extrude(hz - c.zIn + 0.02)).translate([0, 0, c.zIn - 0.01]));
    const ih = C.insertHead(M, c, hz, tf, P, grip, clr), head = K(ih.head); K(ih.pocket);
    const solidR = K(Manifold.union([shank, head])), off = K(cs.offset(clr, 'Round'));
    const pk = K(Manifold.union([K(K(off.extrude(hz - c.top + 1.02)).translate([0, 0, c.top - 1])), ih.pocket]));
    let fin = K(K(solidR.rotate(inv)).subtract(part)); for (const q of coreSolids) fin = K(fin.subtract(q));
    coreSolids.push(fin); corePockets.push(K(solidR.rotate(inv)), K(pk.rotate(inv)));
    coreOut.push({ name: c.name, d: c.d, rot: c.rot, mesh: C.meshFaces(fin), vol: fin.volume(), hs: c.hs });
    const ko = K(K(K(K(cs.offset(0.8, 'Round')).extrude(tf + grip - c.zIn + 0.8)).translate([0, 0, c.zIn - 0.8])).rotate(inv));
    if (K(chan.intersect(ko)).volume() > 0.01) info.warnings.push(`The sprue runs into insert ${c.name}; move it along the split line.`);
  }
  // ---- vent holes at chosen air traps ----
  const ventHoles = [];
  for (const vp of o.ventAt || []) {
    const rr = (o.ventHoleD || 0.8) / 2; let best = null;
    for (const d of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const face = d[0] > 0 ? X1 : d[0] < 0 ? -X0 : d[1] > 0 ? Y1 : d[1] < 0 ? -Y0 : d[2] > 0 ? Z1 : -Z0, len = face - (vp[0] * d[0] + vp[1] * d[1] + vp[2] * d[2]); if (len <= 0) continue;
      let out = -1, bad = false;
      for (let t = 0.25; t < len; t += 0.4) { const q = [vp[0] + d[0] * t, vp[1] + d[1] * t, vp[2] + d[2] * t], inP = C.insideMesh(mesh, q); if (out < 0) { if (!inP) out = t; else if (t > 2) { bad = true; break; } } else if (inP || C.inCores(cores, q, 0.6)) { bad = true; break; } }
      if (bad || out < 0) continue; if (!best || len < best.len) best = { d, len };
    }
    if (!best) { info.warnings.push('No straight path out for one vent hole; vent that spot by hand.'); continue; }
    const { d, len } = best, rot = d[2] > 0.5 ? [0, 0, 0] : d[2] < -0.5 ? [180, 0, 0] : d[0] > 0.5 ? [0, 90, 0] : d[0] < -0.5 ? [0, -90, 0] : d[1] > 0.5 ? [-90, 0, 0] : [90, 0, 0];
    ventHoles.push(K(K(K(Manifold.cylinder(len + 1.5, rr, rr, 16)).rotate(rot)).translate([vp[0] - d[0] * 0.3, vp[1] - d[1] * 0.3, vp[2] - d[2] * 0.3])));
    (info.ventHoles = info.ventHoles || []).push({ p: vp, d, len });
  }
  // ---- locating: rails on the base along X (sides slide on them), pins across the split ----
  const railW = 6, railH = Math.min(3, o.roof * 0.4), off = Math.max(5, m * 0.45), clr = mat.pinClear;
  for (const y of [Y0 + off, Y1 - off]) { F.push({ piece: 'base', face: 'parting', type: 'rail', x: (X0 + X1) / 2, y, z: zb, w: railW, h: railH, len: X1 - X0, note: 'rail for the side halves, full length' });
    for (const pc of ['left', 'right']) F.push({ piece: pc, face: 'bottom', type: 'groove', x: pc === 'left' ? (X0 + xs) / 2 : (xs + X1) / 2, y, z: zb, w: railW + 2 * clr, depth: railH + clr, len: pc === 'left' ? xs - X0 : X1 - xs, note: 'groove for the base rail, full length' }); }
  const rails = [Y0 + off, Y1 - off].map(y => K(Manifold.cube([X1 - X0, railW, railH + 0.01])).translate([X0, y - railW / 2, zb - 0.01]));
  const grooves = [Y0 + off, Y1 - off].map(y => K(Manifold.cube([X1 - X0 + 2, railW + 2 * clr, railH + clr + 0.01])).translate([X0 - 1, y - railW / 2 - clr, zb - 0.01]));
  const pinR = 3, pinL = Math.min(8, (Math.min(xs - X0, X1 - xs)) * 0.6), po = Math.max(6, m * 0.5);
  const pinSpots = [[Y0 + po, Z1 - po], [Y1 - po, Z1 - po], [Y1 - po - 5, zb + railH + po]].filter(([y, z]) => {
    if (z - pinR < zb + railH + 1 || z + pinR > Z1 - 1) return false;
    if (y + pinR > b.min[1] - 2 && y - pinR < b.max[1] + 2 && z - pinR < b.max[2] + 2) return false; // keep off the part
    if (Math.abs(y - sy) < pinR + r0 + 4 && z > zTop - 2) return false; // keep off the sprue
    return !cores.some(c => C.inCores([c], [xs, y, z], pinR + 3));
  });
  if (pinSpots.length < 2) info.warnings.push('Not enough room for two pins across the split; increase the side wall.');
  const pinsR = [], holesL = [];
  for (const [y, z] of pinSpots) {
    if (mat.pins === 'printed') { F.push({ piece: 'right', face: 'parting', type: 'boss', x: xs, y, z, d: 2 * pinR, h: pinL, note: `alignment pin Ø${2 * pinR} × ${pinL.toFixed(1)} (printed)` }, { piece: 'left', face: 'parting', type: 'hole', x: xs, y, z, d: 2 * (pinR + clr), depth: pinL + 0.5, note: 'for alignment pin' }); }
    else { const dh = Math.min(10, (Math.min(xs - X0, X1 - xs)) - 3); for (const pc of ['left', 'right']) F.push({ piece: pc, face: 'parting', type: 'hole', x: xs, y, z, d: 6, depth: dh, fit: 'H7', note: 'dowel Ø6 m6' }); }
    if (mat.pins === 'printed') { pinsR.push(K(K(cyl(pinL, pinR).rotate([0, -90, 0])).translate([xs + 0.01, y, z]))); holesL.push(K(K(cyl(pinL + 0.5, pinR + clr).rotate([0, -90, 0])).translate([xs + 0.01, y, z]))); }
    else { const dh = Math.min(10, (Math.min(xs - X0, X1 - xs)) - 3); holesL.push(K(K(cyl(dh, pinR).rotate([0, -90, 0])).translate([xs + 0.01, y, z]))); pinsR.push(K(K(cyl(dh, pinR).rotate([0, 90, 0])).translate([xs - 0.01, y, z]))); }
  }
  // ---- fixed pins on the base for bores that open downward (saddle-cut where side-formed bores cross) ----
  const basePins = [];
  if (o.fixed) {
    const sideP = o.fixed.side.map(c => K(borePrism(M, c, 0.5)));
    for (const c of o.fixed.down) {
      let pin = K(borePrism(M, c, 0.5)); // reaches 0.5 mm below the part bottom into the base
      if (sideP.length) pin = K(pin.subtract(K(Manifold.union(sideP))));
      basePins.push(K(pin.subtract(part)));
    }
  }
  info.basePins = basePins.length; info.sidePins = o.fixed ? o.fixed.side.length : 0;
  // ---- clamping screw slots across both side halves (along the vice direction), open at front and back; head and nut pockets inside the block ----
  const slots = [];
  if (o.slots) {
    const bsz = o.clampSize && o.clampSize !== 'auto' ? +o.clampSize : C.autoClampSize(Y1 - Y0, Z1 - Z0), CB = C.CLAMP_BOLTS[bsz] || C.CLAMP_BOLT;
    const r5 = CB.r, rh = CB.headD / 2 + 0.5, inset = Math.min(Math.max(7, rh + 2.5), m - rh - 2), zMid = (zb + railH + Z1) / 2, bolt = C.pickClampBolt(X1 - X0, bsz);
    if (!bolt) info.warnings.push(`Mould too narrow for an M${bsz} clamping bolt with nut.`);
    else if (inset >= r5 + 1.5) for (const fy of [-1, 1]) {
      const y = fy < 0 ? Y0 + inset : Y1 - inset;
      // pick a height clear of the pins across the split and the part
      const zs = [zMid, zMid - 6, zMid + 6, zb + railH + rh + 1, Z1 - rh - 1].filter(z => z - rh > zb + railH + 0.5 && z + rh < Z1 - 1 && !pinSpots.some(([py, pz]) => Math.hypot(py - y, pz - z) < pinR + r5 + 2.5) && !(y + rh > b.min[1] - 2 && y - rh < b.max[1] + 2));
      if (!zs.length) continue; const z = zs[0];
      // local: bolt along +Z, opening +Y  →  bolt along +X, opening toward the face
      let s3 = K(C.clampSlot(M, X1 - X0, bolt, inset + 1));
      if (fy < 0) s3 = K(s3.rotate([0, 0, 180]));
      slots.push(K(K(s3.rotate([0, 90, 0])).translate([X0, y, z])));
      // the nut pocket opens on the outer face of the left half, the bolt head pocket on the right half
      F.push({ piece: 'right', face: 'back', type: 'slot', x: X1, y, z, dir: [0, fy], d: 2 * CB.r, cb: CB.headD + 4 * CB.clr, cbDepth: bolt.hd, thread: 'M' + bsz, note: 'U-slot open to the side, head pocket' });
      F.push({ piece: 'left', face: 'back', type: 'slot', x: X0, y, z, dir: [0, fy], d: 2 * CB.r, nut: CB.nutAF + CB.clr, nutDepth: bolt.nd, thread: 'M' + bsz, note: 'U-slot open to the side, nut pocket' });
    }
    if (!slots.length) info.warnings.push('No clear spot for clamping screw slots; increase the side wall.');
    else info.slotBolt = bolt;
  }
  info.slots = slots.length;
  // ---- pieces ----
  const common = [part, chan, ...corePockets, ...ventHoles, ...slots];
  let base = K(K(Manifold.cube([X1 - X0, Y1 - Y0, zb - Z0])).translate([X0, Y0, Z0]));
  base = K(K(base.add(K(Manifold.union([...rails, ...basePins])))).subtract(K(Manifold.union(common))));
  let left = K(K(Manifold.cube([xs - X0, Y1 - Y0, Z1 - zb])).translate([X0, Y0, zb]));
  let right = K(K(Manifold.cube([X1 - xs, Y1 - Y0, Z1 - zb])).translate([xs, Y0, zb]));
  const cutSides = K(Manifold.union([...common, ...grooves, ...basePins]));
  left = K(left.subtract(K(Manifold.union([cutSides, ...holesL, ...vents]))));
  right = K(right.subtract(cutSides));
  if (pinsR.length) right = mat.pins === 'printed' ? K(right.add(K(Manifold.union(pinsR)))) : K(right.subtract(K(Manifold.union(pinsR))));
  // drop zero-volume slivers left where cut faces coincide
  const clean = man => { const parts = man.decompose(), keepP = parts.filter(q => q.volume() > 1); const r = keepP.length === parts.length ? man : K(Manifold.compose(keepP)); parts.forEach(q => { if (!keepP.includes(q)) q.delete(); }); return r; };
  base = clean(base); left = clean(left); right = clean(right);
  const pieces = [
    { key: 'base', name: 'Base', man: base, mesh: C.meshOf(base), out: [0, 0, -1], print: [0, 0, 0] },
    { key: 'left', name: 'Left half', man: left, mesh: C.meshOf(left), out: [-1, 0, 0], print: [0, 90, 0] },
    { key: 'right', name: 'Right half', man: right, mesh: C.meshOf(right), out: [1, 0, 0], print: [0, -90, 0] }];
  const feedVol = (() => { const c = K(chan.subtract(part)); return c.volume(); })();
  info.block = { x0: X0, y0: Y0, z0: Z0, x1: X1, y1: Y1, z1: Z1, w: X1 - X0, d: Y1 - Y0, h: Z1 - Z0 };
  info.partVol = part.volume(); info.feedVol = feedVol; info.pins = pinSpots.length; info.bolts = 0; info.cores = coreOut.length; info.gateDir = [0, -1];
  info.press = { h: Z1 - Z0, w: X1 - X0, d: Y1 - Y0 }; info.xs = xs; info.zb = zb;
  const chanMesh = C.meshOf(chan);
  for (const k of keep) if (!pieces.some(p => p.man === k)) { try { k.delete(); } catch (e) { } }
  return { pieces, info, chanMesh, cores: coreOut, three: true };
}
// export a piece in a printable pose: base as is, side halves lying on their split face
export function stlPiece(M, piece) {
  const r = piece.man.rotate(piece.print), bb = r.boundingBox(), t = r.translate([-bb.min[0], -bb.min[1], -bb.min[2]]), mesh = C.meshOf(t); r.delete(); t.delete();
  return C.stlBinary(mesh, false);
}
