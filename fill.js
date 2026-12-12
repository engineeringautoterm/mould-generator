// Simplified fill preview. Not Moldflow: a voxel model of the shot (part + sprue/runner/gate),
// flow front grown from the nozzle with Dijkstra, where thin sections cost more (slot flow ~ t²),
// plus checks for thin walls, flow length vs wall thickness, air traps and weld lines.

// rough flow-length / wall-thickness limits for industrial moulding; desktop presses get a fraction of it
const LT = { PP: 250, HDPE: 230, LDPE: 270, PS: 200, ABS: 175, PA6: 200, POM: 150, TPU: 120, PLA: 150, PETG: 150 };
const DESK = { hp38: 0.32, mini: 0.25 };

function rasterize(man, g) {
  const { nx, ny, nz, h, x0, y0, z0 } = g, inside = new Uint8Array(nx * ny * nz), xs = [];
  for (let k = 0; k < nz; k++) {
    const z = z0 + (k + 0.5) * h, cs = man.slice(z), polys = cs.toPolygons(); cs.delete();
    if (!polys.length) continue;
    for (let j = 0; j < ny; j++) {
      const y = y0 + (j + 0.5) * h; xs.length = 0;
      for (const p of polys) for (let i = 0, n = p.length; i < n; i++) {
        const a = p[i], b = p[(i + 1) % n];
        if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      if (xs.length < 2) continue;
      xs.sort((p, q) => p - q);
      const row = nx * (j + ny * k);
      for (let m = 0; m + 1 < xs.length; m += 2) {
        const i0 = Math.max(0, Math.ceil((xs[m] - x0) / h - 0.5)), i1 = Math.min(nx - 1, Math.floor((xs[m + 1] - x0) / h - 0.5));
        for (let i = i0; i <= i1; i++) inside[row + i] = 1;
      }
    }
  }
  return inside;
}

// exact squared Euclidean distance transform (Felzenszwalb), in voxel units
function edt(inside, nx, ny, nz) {
  const N = nx * ny * nz, INF = 1e20, D = new Float32Array(N);
  for (let i = 0; i < N; i++) D[i] = inside[i] ? INF : 0;
  const n0 = Math.max(nx, ny, nz), f = new Float64Array(n0), d = new Float64Array(n0), v = new Int32Array(n0), zz = new Float64Array(n0 + 1);
  const pass = (len, idx) => {
    for (let q = 0; q < len; q++) f[q] = D[idx(q)];
    let k = 0; v[0] = 0; zz[0] = -INF; zz[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= zz[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
    }
    k = 0; for (let q = 0; q < len; q++) { while (zz[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
    for (let q = 0; q < len; q++) D[idx(q)] = d[q];
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) { const b = nx * (j + ny * k); pass(nx, q => b + q); }
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const b = i + nx * ny * k; pass(ny, q => b + nx * q); }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const b = i + nx * j; pass(nz, q => b + nx * ny * q); }
  for (let i = 0; i < N; i++) D[i] = Math.sqrt(D[i]);
  return D;
}

// spread each section's centre distance out to its walls (repeated 3x3x3 max inside the shot)
function sectionField(D, inside, nx, ny, nz, passes) {
  let a = Float32Array.from(D), b = new Float32Array(a.length);
  const sx = 1, sy = nx, sz = nx * ny;
  for (let p = 0; p < passes; p++) {
    for (const [st, n, other] of [[sx, nx, 0], [sy, ny, 1], [sz, nz, 2]]) {
      b.set(a);
      for (let i = 0; i < a.length; i++) {
        if (!inside[i]) continue;
        const c = other === 0 ? i % nx : other === 1 ? ((i / nx) | 0) % ny : (i / sz) | 0;
        let m = a[i];
        if (c > 0 && inside[i - st] && a[i - st] > m) m = a[i - st];
        if (c < n - 1 && inside[i + st] && a[i + st] > m) m = a[i + st];
        b[i] = m;
      }
      [a, b] = [b, a];
    }
  }
  for (let i = 0; i < a.length; i++) if (inside[i] && a[i] < D[i]) a[i] = D[i];
  return a;
}

export function simulate(M, part, chan, o) {
  const shot = chan ? part.add(chan) : part, bb = shot.boundingBox();
  const W = bb.max[0] - bb.min[0], H = bb.max[1] - bb.min[1], Z = bb.max[2] - bb.min[2];
  let h = Math.max(0.2, Math.cbrt(W * H * Z / (o.maxVox || 9e5)));
  const g = { h, x0: bb.min[0] - h, y0: bb.min[1] - h, z0: bb.min[2] - h };
  g.nx = Math.ceil(W / h) + 2; g.ny = Math.ceil(H / h) + 2; g.nz = Math.ceil(Z / h) + 2;
  const { nx, ny, nz } = g, N = nx * ny * nz;
  const inS = rasterize(shot, g), inP = rasterize(part, g);
  if (shot !== part) shot.delete();
  for (let i = 0; i < N; i++) if (inP[i]) inS[i] = 1;
  const D = edt(inS, nx, ny, nz);
  let maxD = 0; for (let i = 0; i < N; i++) if (inS[i] && D[i] > maxD) maxD = D[i];
  const S = sectionField(D, inS, nx, ny, nz, Math.min(10, Math.ceil(maxD)));
  // section thickness in mm (centre distance is to the nearest outside voxel centre, so take off half a voxel)
  const T = new Float32Array(N);
  const tAt = i => Math.max(h, 2 * (S[i] - 0.5) * h);
  const ts = []; for (let i = 0; i < N; i++) if (inP[i]) ts.push(tAt(i)); ts.sort((p, q) => p - q);
  const tref = ts.length ? ts[ts.length >> 1] : 2;
  // source: shot voxel nearest the nozzle entry
  const gi = Math.round((o.gate[0] - g.x0) / h - 0.5), gj = Math.round((o.gate[1] - g.y0) / h - 0.5), gk = Math.round((o.gate[2] - g.z0) / h - 0.5);
  let src = -1, sd = Infinity;
  for (let r = 0; r < 12 && src < 0; r++) for (let k = gk - r; k <= gk + r; k++) for (let j = gj - r; j <= gj + r; j++) for (let i = gi - r; i <= gi + r; i++) {
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; const id = i + nx * (j + ny * k);
    if (!inS[id]) continue; const dd = (i - gi) ** 2 + (j - gj) ** 2 + (k - gk) ** 2; if (dd < sd) { sd = dd; src = id; }
  }
  if (src < 0) throw new Error('Could not find where the nozzle feeds the shot.');
  // Dijkstra over 26 neighbours
  const off = [], len = [];
  for (let dz = -1; dz <= 1; dz++) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy && !dz) continue; off.push([dx, dy, dz]); len.push(Math.hypot(dx, dy, dz)); }
  const time = new Float32Array(N).fill(Infinity), path = new Float32Array(N), par = new Int32Array(N).fill(-1);
  const hk = new Float32Array(N * 2), hv = new Int32Array(N * 2); let hn = 0;
  const push = (k, v) => { let i = hn++; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
  const pop = () => { const v = hv[0], k = hn - 1 > 0 ? hk[--hn] : (hn--, 0), vv = hv[hn]; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= hn) break; if (c + 1 < hn && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = k; hv[i] = vv; return v; };
  time[src] = 0; push(0, src);
  const done = new Uint8Array(N);
  while (hn > 0) {
    const tk = hk[0], v = pop(); if (done[v]) continue; done[v] = 1; if (tk > time[v]) continue;
    const i = v % nx, j = ((v / nx) | 0) % ny, k = (v / (nx * ny)) | 0;
    for (let q = 0; q < 26; q++) {
      const a = i + off[q][0], b = j + off[q][1], c = k + off[q][2];
      if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue;
      const u = a + nx * (b + ny * c); if (!inS[u] || done[u]) continue;
      const t = Math.max(tAt(u), 0.15), w = len[q] * h * (tref / t) ** 2, nt = time[v] + w;
      if (nt < time[u]) { time[u] = nt; path[u] = path[v] + len[q] * h; par[u] = v; push(nt, u); }
    }
  }
  // fill order by volume: fraction of the shot already filled when each voxel is reached
  const ids = []; for (let i = 0; i < N; i++) if (inS[i] && isFinite(time[i])) ids.push(i);
  ids.sort((p, q) => time[p] - time[q]);
  const frac = new Float32Array(N).fill(-1); ids.forEach((id, n) => frac[id] = (n + 1) / ids.length);
  const unreached = (() => { let c = 0; for (let i = 0; i < N; i++) if (inP[i] && !isFinite(time[i])) c++; return c; })();
  // --- checks on the part only ---
  const pos = id => [g.x0 + ((id % nx) + 0.5) * h, g.y0 + ((((id / nx) | 0) % ny) + 0.5) * h, g.z0 + (((id / (nx * ny)) | 0) + 0.5) * h];
  let last = -1; for (const id of ids) if (inP[id]) last = id;
  // flow path to the last spot: length and thinnest section on the way (inside the part)
  let tmin = Infinity, L = last >= 0 ? path[last] : 0;
  for (let v = last; v >= 0; v = par[v]) if (inP[v]) tmin = Math.min(tmin, tAt(v));
  const ratio = L / Math.max(0.3, tref), limit = (LT[o.plastic] || 150) * (DESK[o.machine] || 0.3);
  // thin walls
  let thinV = 0, partV = 0; for (let i = 0; i < N; i++) if (inP[i]) { partV++; if (tAt(i) < (o.thin || 1)) thinV++; }
  // air traps: spots that fill later than everything around them
  const traps = [];
  for (const id of ids) {
    if (!inP[id]) continue; const i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0; let max = true;
    for (let q = 0; q < 26 && max; q++) { const a = i + off[q][0], b = j + off[q][1], c = k + off[q][2]; if (a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz) continue; const u = a + nx * (b + ny * c); if (inS[u] && isFinite(time[u]) && time[u] > time[id]) max = false; }
    if (max) traps.push(id);
  }
  const clusters = [];
  for (const id of traps.sort((p, q) => time[q] - time[p])) { if (frac[id] < 0.5) continue; const p = pos(id); if (clusters.some(c => Math.hypot(c.p[0] - p[0], c.p[1] - p[1], c.p[2] - p[2]) < 7)) continue; clusters.push({ p, f: frac[id] }); if (clusters.length >= 6) break; }
  for (const c of clusters) { c.vented = (o.onSplit ? o.onSplit(c.p) : Math.abs(c.p[2] - o.zp) < Math.max(1, 2 * h)) || (o.nearInsert ? o.nearInsert(c.p) : false); }
  // weld lines: neighbouring voxels reached at the same moment from opposite directions
  const weld = []; const dir = id => { const p = par[id]; if (p < 0) return null; const a = pos(id), b = pos(p), l = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) || 1; return [(a[0] - b[0]) / l, (a[1] - b[1]) / l, (a[2] - b[2]) / l]; };
  const tol = 2 * h * 1.0;
  for (const id of ids) {
    if (!inP[id] || weld.length > 4000) continue; const d0 = dir(id); if (!d0) continue;
    const i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0;
    for (const [a, b, c] of [[i + 1, j, k], [i, j + 1, k], [i, j, k + 1]]) {
      if (a >= nx || b >= ny || c >= nz) continue; const u = a + nx * (b + ny * c); if (!inP[u] || par[u] === id || par[id] === u) continue;
      const d1 = dir(u); if (!d1) continue;
      if (d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2] < -0.5 && Math.abs(path[u] - path[id]) < tol * 3) { weld.push(pos(id)); break; }
    }
  }
  const sample = (x, y, z) => {
    const ci = Math.floor((x - g.x0) / h), cj = Math.floor((y - g.y0) / h), ck = Math.floor((z - g.z0) / h); let best = -1, bd = Infinity;
    for (let k = ck - 1; k <= ck + 1; k++) for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; const id = i + nx * (j + ny * k); if (frac[id] < 0) continue;
      const p = pos(id), dd = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2; if (dd < bd) { bd = dd; best = id; }
    }
    return best < 0 ? -1 : frac[best];
  };
  return { h, voxels: ids.length, sample, last: last >= 0 ? pos(last) : null, flowLen: L, tmin: isFinite(tmin) ? tmin : tref, tref, ratio, limit, thinPct: partV ? thinV / partV * 100 : 0, traps: clusters, weld, unreached: unreached / Math.max(1, partV) * 100 };
}

// wall thickness per triangle of a part mesh (voxel section field, same as the fill preview)
export function wallThickness(M, part, mesh, o = {}) {
  const bb = part.boundingBox(), W = bb.max[0] - bb.min[0], H = bb.max[1] - bb.min[1], Z = bb.max[2] - bb.min[2];
  const h = Math.max(0.15, Math.cbrt(W * H * Z / (o.maxVox || 1.2e6)));
  const g = { h, x0: bb.min[0] - h, y0: bb.min[1] - h, z0: bb.min[2] - h }; g.nx = Math.ceil(W / h) + 2; g.ny = Math.ceil(H / h) + 2; g.nz = Math.ceil(Z / h) + 2;
  const { nx, ny, nz } = g, inP = rasterize(part, g), D = edt(inP, nx, ny, nz);
  let maxD = 0; for (let i = 0; i < D.length; i++) if (inP[i] && D[i] > maxD) maxD = D[i];
  const S = sectionField(D, inP, nx, ny, nz, Math.min(14, Math.ceil(maxD)));
  const tAt = i => Math.max(h, 2 * (S[i] - 0.5) * h);
  const { vert: v, tri: t } = mesh, n = t.length / 3, th = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
    const ux = v[b] - v[a], uy = v[b + 1] - v[a + 1], uz = v[b + 2] - v[a + 2], wx = v[c] - v[a], wy = v[c + 1] - v[a + 1], wz = v[c + 2] - v[a + 2];
    let qx = uy * wz - uz * wy, qy = uz * wx - ux * wz, qz = ux * wy - uy * wx; const l = Math.hypot(qx, qy, qz) || 1; qx /= l; qy /= l; qz /= l;
    const cx = (v[a] + v[b] + v[c]) / 3, cy = (v[a + 1] + v[b + 1] + v[c + 1]) / 3, cz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
    let best = 0;
    // step a little into the material and read the section thickness there
    for (const d of [0.6, 1.2, 2]) { const i = Math.floor((cx - qx * d * h - g.x0) / h), j = Math.floor((cy - qy * d * h - g.y0) / h), k = Math.floor((cz - qz * d * h - g.z0) / h);
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue; const id = i + nx * (j + ny * k); if (inP[id]) { best = tAt(id); break; } }
    th[f] = best;
  }
  const vals = Array.from(th).filter(x => x > 0).sort((p, q) => p - q), nominal = vals.length ? vals[vals.length >> 1] : 2;
  const thin = Math.max(0.8, nominal * 0.55), thick = nominal * 1.7;
  let aThin = 0, aThick = 0, aTot = 0;
  for (let f = 0; f < n; f++) { const a = t[f * 3] * 3, b = t[f * 3 + 1] * 3, c = t[f * 3 + 2] * 3;
    const ar = Math.hypot((v[b + 1] - v[a + 1]) * (v[c + 2] - v[a + 2]) - (v[b + 2] - v[a + 2]) * (v[c + 1] - v[a + 1]), (v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]), (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a])) / 2;
    aTot += ar; if (th[f] > 0 && th[f] < thin) aThin += ar; else if (th[f] > thick) aThick += ar; }
  return { th, nominal, thin, thick, thinPct: aThin / aTot * 100, thickPct: aThick / aTot * 100, max: vals[vals.length - 1] || 0, min: vals[0] || 0, h };
}
