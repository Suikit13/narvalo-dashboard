/* ========================================================================
   VUE 3D D'UNE ZONE / USINE (Three.js fourni dans assets/vendor/)
   - étages détectés automatiquement à partir de l'altitude des machines ;
   - machines stylisées (volume selon l'emprise réelle des Docs) avec pastille
     circulaire indiquant la ressource produite ;
   - câbles électriques jaunes striés de bleu néon ;
   - panneau : entrées / sorties de chaque machine et bilan de la zone.
   ======================================================================== */
window.Factory3D = (function () {
  'use strict';

  const WIRE_YELLOW = '#ffd21f';
  const WIRE_NEON = '#19d7ff';
  const FLOOR_TINTS = ['#737f8c', '#687683', '#7c8896', '#616e7b', '#8491a0', '#5c6875'];
  const LINE_COLORS = { belts: '#3b4450', pipes: '#2f8f9a', rails: '#6b7280', hypertubes: '#e08a2e' };

  let overlay = null, renderer = null, scene = null, camera = null, raycaster = null;
  let floors = [], zone = null, selected = null, hovered = null;
  let opts = { exploded: false, badges: true, wires: true, lines: true, found: true, walls: false };
  let raf = 0, dragging = false, dragBtn = 0, lastX = 0, lastY = 0, movedPx = 0;
  const cam = { yaw: -0.75, pitch: 0.95, dist: 150, target: null };
  const iconImages = new Map();
  const badgeTextures = new Map();
  let stripeTex = null;

  /* ---------------- utilitaires ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmt(n, d = 1) {
    if (!isFinite(n)) return '—';
    const a = Math.abs(n);
    const dd = a >= 100 ? Math.max(0, d - 1) : d;
    return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: dd });
  }
  function fmtRate(v, unit) {
    return `${fmt(v, v >= 100 ? 0 : 1)} ${esc(unit || 'u/min')}`;
  }
  function iconImg(file, cls) {
    if (!file) return `<span class="ico ico-empty ${cls || ''}"></span>`;
    return `<img class="ico ${cls || ''}" src="assets/img/icons/${encodeURIComponent(file)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ico ico-empty'}))">`;
  }
  function hexToRgb(hex) {
    const c = new THREE.Color(hex);
    return [c.r, c.g, c.b];
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* ---------------- émetteur de géométrie (triangles non indexés, couleurs par sommet) ---------------- */
  function Builder() {
    this.pos = []; this.nrm = []; this.col = []; this.uvs = [];
    this.faces = 0;
    this.ranges = []; // {s, e, obj}
  }
  Builder.prototype._tri = function (a, b, c, n, col, uv) {
    // Orientation cohérente avec la normale voulue (les faces arrière sont masquées) :
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * n[0] + gy * n[1] + gz * n[2] < 0) { const t = b; b = c; c = t; if (uv) uv = [uv[0], uv[2], uv[1]]; }
    for (const p of [a, b, c]) { this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.col.push(col[0], col[1], col[2]); }
    if (uv) for (const t of [uv[0], uv[1], uv[2]]) this.uvs.push(t[0], t[1]);
    else this.uvs.push(0, 0, 0, 0, 0, 0);
    this.faces++;
  };
  Builder.prototype._quad = function (a, b, c, d, n, col) {
    this._tri(a, b, c, n, col); this._tri(a, c, d, n, col);
  };
  Builder.prototype.begin = function (obj) { this._cur = { s: this.faces, e: this.faces, obj }; };
  Builder.prototype.end = function () { if (this._cur) { this._cur.e = this.faces; if (this._cur.e > this._cur.s) this.ranges.push(this._cur); } this._cur = null; };

  // Boîte : centre horizontal (lx, lz), base ly0, taille w (X local) × d (Z local) × h, tournée de yaw autour de la base.
  Builder.prototype.box = function (lx, ly0, lz, w, d, h, hex, yaw, base) {
    const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
    const bx = base ? base.x : 0, by = base ? base.y : 0, bz = base ? base.z : 0;
    const hw = w / 2, hd = d / 2;
    const pt = (x, y, z) => [bx + lx + x * c + z * s, by + ly0 + y, bz + lz - x * s + z * c];
    const r = hexToRgb(hex);
    const shade = (k) => [r[0] * k, r[1] * k, r[2] * k];
    const top = shade(1.25), bot = shade(0.6), px = shade(1.0), nx = shade(0.8), pz = shade(0.92), nz = shade(0.68);
    this._quad(pt(-hw, h, -hd), pt(hw, h, -hd), pt(hw, h, hd), pt(-hw, h, hd), [0, 1, 0], top);
    this._quad(pt(-hw, 0, -hd), pt(-hw, 0, hd), pt(hw, 0, hd), pt(hw, 0, -hd), [0, -1, 0], bot);
    this._quad(pt(hw, 0, -hd), pt(hw, 0, hd), pt(hw, h, hd), pt(hw, h, -hd), [c, 0, -s], px);
    this._quad(pt(-hw, 0, -hd), pt(-hw, h, -hd), pt(-hw, h, hd), pt(-hw, 0, hd), [-c, 0, s], nx);
    this._quad(pt(-hw, 0, hd), pt(-hw, h, hd), pt(hw, h, hd), pt(hw, 0, hd), [s, 0, c], pz);
    this._quad(pt(-hw, 0, -hd), pt(hw, 0, -hd), pt(hw, h, -hd), pt(-hw, h, -hd), [-s, 0, -c], nz);
  };
  // Cylindre / tronc de cône : centre (lx, lz), base ly0, rayons bas/haut, hauteur h.
  Builder.prototype.cyl = function (lx, ly0, lz, rb, rt, h, hex, segs, capTop, capBot) {
    segs = segs || 14;
    const r = hexToRgb(hex);
    const top = [r[0] * 1.2, r[1] * 1.2, r[2] * 1.2];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p00 = [lx + c0 * rb, ly0, lz + s0 * rb], p01 = [lx + c1 * rb, ly0, lz + s1 * rb];
      const p10 = [lx + c0 * rt, ly0 + h, lz + s0 * rt], p11 = [lx + c1 * rt, ly0 + h, lz + s1 * rt];
      const nm = (a) => [Math.cos(a), (rb - rt) / Math.max(h, 0.01) * 0.5, Math.sin(a)];
      const n0 = nm(a0), n1 = nm(a1);
      const nn = [(n0[0] + n1[0]) / 2, (n0[1] + n1[1]) / 2, (n0[2] + n1[2]) / 2];
      const nnl = Math.hypot(nn[0], nn[1], nn[2]) || 1; nn[0] /= nnl; nn[1] /= nnl; nn[2] /= nnl;
      this._tri(p00, p01, p11, nn, r); this._tri(p00, p11, p10, nn, r);
      if (capTop) this._tri([lx, ly0 + h, lz], p10, p11, [0, 1, 0], top);
      if (capBot) this._tri([lx, ly0, lz], p01, p00, [0, -1, 0], r);
    }
  };
  Builder.prototype.sphere = function (lx, ly, lz, rad, hex, segs) {
    segs = segs || 12;
    const r = hexToRgb(hex);
    for (let i = 0; i < segs; i++) {
      const t0 = (i / segs) * Math.PI, t1 = ((i + 1) / segs) * Math.PI;
      for (let j = 0; j < segs; j++) {
        const p0 = (j / segs) * Math.PI * 2, p1 = ((j + 1) / segs) * Math.PI * 2;
        const f = (t, p) => { const st = Math.sin(t), ct = Math.cos(t); return [lx + rad * st * Math.cos(p), ly + rad * ct, lz + rad * st * Math.sin(p), st * Math.cos(p), ct, st * Math.sin(p)]; };
        const A = f(t0, p0), B = f(t1, p0), C = f(t1, p1), Dv = f(t0, p1);
        const nA = [A[3], A[4], A[5]], nB = [B[3], B[4], B[5]], nC = [C[3], C[4], C[5]], nD = [Dv[3], Dv[4], Dv[5]];
        this._tri([A[0], A[1], A[2]], [B[0], B[1], B[2]], [C[0], C[1], C[2]], nB, r);
        this._tri([A[0], A[1], A[2]], [C[0], C[1], C[2]], [Dv[0], Dv[1], Dv[2]], nA, r);
      }
    }
  };
  // Tube entre deux points (coordonnées monde relatives), avec UV (u = tour, v = longueur / période).
  Builder.prototype.tube = function (p0, p1, rad, hex, uPeriod, segs) {
    segs = segs || 6;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.05) return;
    const ax = dx / len, ay = dy / len, az = dz / len;
    // repère perpendiculaire
    let ux = 0, uy = 1, uz = 0;
    if (Math.abs(ay) > 0.9) { ux = 1; uy = 0; }
    let rx = uy * az - uz * ay, ry = uz * ax - ux * az, rz = ux * ay - uy * ax;
    const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
    const sx = ay * rz - az * ry, sy = az * rx - ax * rz, sz = ax * ry - ay * rx;
    const col = hex ? hexToRgb(hex) : [1, 1, 1];
    const ring = (p, a) => [p[0] + rad * (rx * Math.cos(a) + sx * Math.sin(a)), p[1] + rad * (ry * Math.cos(a) + sy * Math.sin(a)), p[2] + rad * (rz * Math.cos(a) + sz * Math.sin(a))];
    const vn = Math.max(1, len / (uPeriod || 4));
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const n0 = [rx * Math.cos(a0) + sx * Math.sin(a0), ry * Math.cos(a0) + sy * Math.sin(a0), rz * Math.cos(a0) + sz * Math.sin(a0)];
      const n1 = [rx * Math.cos(a1) + sx * Math.sin(a1), ry * Math.cos(a1) + sy * Math.sin(a1), rz * Math.cos(a1) + sz * Math.sin(a1)];
      const nn = [(n0[0] + n1[0]) / 2, (n0[1] + n1[1]) / 2, (n0[2] + n1[2]) / 2];
      const A = ring(p0, a0), B = ring(p0, a1), C = ring(p1, a1), Dv = ring(p1, a0);
      const uvA = [i / segs, 0], uvB = [(i + 1) / segs, 0], uvC = [(i + 1) / segs, vn], uvD = [i / segs, vn];
      this._tri(A, B, C, nn, col, [uvA, uvB, uvC]); this._tri(A, C, Dv, nn, col, [uvA, uvC, uvD]);
    }
  };
  Builder.prototype.mesh = function (material) {
    const g = new THREE.BufferGeometry();
    if (this.faces) {
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
      g.computeBoundingSphere();
    } else {
      // géométrie vide : un triangle dégénéré hors champ (évite un rayon de sphère NaN)
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, -99999, 0, 0, -99999, 0, 0, -99999, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, -99999, 0), 1);
    }
    const m = new THREE.Mesh(g, material);
    m.userData.ranges = this.ranges;
    return m;
  };

  /* ---------------- données : collecte de la zone ---------------- */
  function data() { return window.DASHBOARD_DATA; }

  function clipSeg(ax, ay, bx, by, x0, y0, x1, y1) {
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    const tests = [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]];
    for (const [p, q] of tests) {
      if (Math.abs(p) < 1e-9) { if (q < 0) return null; continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; }
      else { if (t < t0) return null; if (t < t1) t1 = t; }
    }
    return t1 - t0 > 1e-4 ? [t0, t1] : null;
  }

  function gather(bbox, margin) {
    const D = data(), M = D.map, V = M.v3;
    const x0 = bbox[0] - margin, y0 = bbox[1] - margin, x1 = bbox[2] + margin, y1 = bbox[3] + margin;
    const inside = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
    const z = { machines: [], generators: [], misc: [], found: [], walls: [], pieces: [], wires: [] };
    const sizes = V.sizes;
    const collectPts = (layer, arr, dst) => {
      const P = M.layers[layer].points;
      for (let i = 0; i < P.length; i += 3) {
        if (!inside(P[i], P[i + 1])) continue;
        const v = arr[i / 3];
        dst.push({ x: P[i], y: P[i + 1], info: P[i + 2], z: v[0], yaw: v[1], size: sizes[v[2]] });
      }
    };
    collectPts('machines', V.machines, z.machines);
    collectPts('generators', V.generators, z.generators);
    const collectMisc = (layer, arr, kind) => {
      const P = M.layers[layer].points;
      const classes = M.layers[layer].classes || [];
      for (let i = 0; i < P.length; i += 3) {
        if (!inside(P[i], P[i + 1])) continue;
        const v = arr[i / 3];
        z.misc.push({ x: P[i], y: P[i + 1], z: v[0], yaw: v[1], size: sizes[v[2]], kind, cls: classes[P[i + 2]] ? classes[P[i + 2]].cls : '' });
      }
    };
    collectMisc('power', V.power, 'power');
    collectMisc('logistics', V.logistics, 'logistics');
    collectMisc('transport', V.transport, 'transport');
    for (const f of V.foundations) {
      if (inside(f[0], f[1])) z.found.push({ x: f[0], y: f[1], z: f[2], size: sizes[f[3]], yaw: f[4] || 0 });
    }
    for (const w of (V.walls || [])) {
      if (inside(w[0], w[1])) z.walls.push({ x: w[0], y: w[1], z: w[2], size: sizes[w[3]], yaw: w[4] || 0 });
    }
    for (const g of ['belts', 'pipes', 'rails', 'hypertubes']) {
      const L = M.lines[g].paths;
      const Z = V.lines[g];
      for (let i = 0; i < L.length; i++) {
        const pl = L[i], zs = Z[i];
        const n = zs.length;
        for (let k = 0; k < n - 1; k++) {
          const ax = pl[k * 2], ay = pl[k * 2 + 1], bx = pl[k * 2 + 2], by = pl[k * 2 + 3];
          if (Math.max(ax, bx) < x0 || Math.min(ax, bx) > x1 || Math.max(ay, by) < y0 || Math.min(ay, by) > y1) continue;
          const t = clipSeg(ax, ay, bx, by, x0, y0, x1, y1);
          if (!t) continue;
          const az = zs[k], bz = zs[k + 1];
          z.pieces.push({ a: [ax + (bx - ax) * t[0], ay + (by - ay) * t[0], az + (bz - az) * t[0]], b: [ax + (bx - ax) * t[1], ay + (by - ay) * t[1], az + (bz - az) * t[1]], g });
        }
      }
    }
    const WL = M.lines.wires.paths, WZ = V.lines.wires;
    for (let i = 0; i < WL.length; i++) {
      const w = WL[i];
      const t = clipSeg(w[0], w[1], w[2], w[3], x0, y0, x1, y1);
      if (!t) continue;
      const z0 = WZ[i][0], z1 = WZ[i][1];
      z.wires.push({ a: [w[0] + (w[2] - w[0]) * t[0], w[1] + (w[3] - w[1]) * t[0], z0 + (z1 - z0) * t[0]], b: [w[0] + (w[2] - w[0]) * t[1], w[1] + (w[3] - w[1]) * t[1], z0 + (z1 - z0) * t[1]] });
    }
    return z;
  }

  // Niveaux d'étage : regroupement de l'altitude de base des machines/générateurs (tolérance 3 m).
  function detectLevels(z) {
    const zs = [];
    for (const m of z.machines) zs.push(m.z);
    for (const m of z.generators) zs.push(m.z);
    const sorted = [...zs].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    // Les quelques constructions posées très haut (plateformes en altitude, objets isolés) ne créent pas d'étage.
    const kept = sorted.filter((v) => Math.abs(v - median) <= 300);
    const levels = [];
    for (const v of kept) {
      if (levels.length && v - levels[levels.length - 1].max <= 3) { levels[levels.length - 1].max = v; levels[levels.length - 1].sum += v; levels[levels.length - 1].n++; }
      else levels.push({ min: v, max: v, sum: v, n: 1 });
    }
    if (!levels.length) {
      let mn = 0, any = false;
      for (const f of z.found) { if (!any || f.z < mn) mn = f.z; any = true; }
      for (const m of z.misc) { if (!any || m.z < mn) mn = m.z; any = true; }
      levels.push({ min: mn, max: mn, sum: mn, n: 1 });
    }
    // Les paliers minuscules (1 à 2 machines posées un peu plus haut) sont rattachés à l'étage voisin.
    const merged = [];
    for (const l of levels) {
      const prev = merged[merged.length - 1];
      if (prev && l.n < 3 && l.min - prev.max < 8) { prev.max = l.max; prev.sum += l.sum; prev.n += l.n; }
      else merged.push({ ...l });
    }
    return merged.map((l) => Math.round(l.sum / l.n));
  }
  function floorIndex(levels, z) {
    let k = 0;
    for (let i = 0; i < levels.length; i++) { if (z >= levels[i] - 2.5) k = i; }
    return k;
  }

  /* ---------------- modèles stylisés ---------------- */
  function machineColor(info, active) {
    const colors = (data().categories && data().categories.colors) || {};
    let key = 'production';
    if (info.type === 'generator' || info.type === 'storage') key = 'generator';
    else if (/extraction|pompe|puits|forage/i.test(info.category || '')) key = 'extraction';
    let hex = colors[key] || '#c97b2e';
    if (!active && info.type !== 'storage') {
      const c = new THREE.Color(hex);
      const l = 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
      c.r = c.r * 0.4 + l * 0.25; c.g = c.g * 0.4 + l * 0.25; c.b = c.b * 0.4 + l * 0.3;
      hex = '#' + c.getHexString();
    }
    return hex;
  }

    // Anneau vertical (accélérateur de particules, convertisseur) : R = rayon de l'anneau, r = épaisseur du tube.
  Builder.prototype.tor = function (lx, ly, lz, R, r, hex, yaw, segU, segV) {
    segU = segU || 28; segV = segV || 6;
    const c = Math.cos(yaw || 0), s = Math.sin(yaw || 0);
    const dir = [c, 0, -s], axis = [s, 0, c];
    const col = hexToRgb(hex);
    for (let i = 0; i < segU; i++) {
      const u0 = (i / segU) * Math.PI * 2, u1 = ((i + 1) / segU) * Math.PI * 2;
      for (let j = 0; j < segV; j++) {
        const v0 = (j / segV) * Math.PI * 2, v1 = ((j + 1) / segV) * Math.PI * 2;
        const P = (u, v) => {
          const n = [dir[0] * Math.cos(u), Math.sin(u), dir[2] * Math.cos(u)];
          const nn = [n[0] * Math.cos(v) + axis[0] * Math.sin(v), n[1] * Math.cos(v), n[2] * Math.cos(v) + axis[2] * Math.sin(v)];
          return { p: [lx + dir[0] * R * Math.cos(u) + nn[0] * r, ly + R * Math.sin(u) + nn[1] * r, lz + dir[2] * R * Math.cos(u) + nn[2] * r], n: nn };
        };
        const A = P(u0, v0), B = P(u1, v0), C = P(u1, v1), D = P(u0, v1);
        const nn = [(A.n[0] + C.n[0]) / 2, (A.n[1] + C.n[1]) / 2, (A.n[2] + C.n[2]) / 2];
        this._tri(A.p, B.p, C.p, nn, col); this._tri(A.p, C.p, D.p, nn, col);
      }
    }
  };

  // Tas / rampe inclinée (faces avant en pente) : base (lx, lz), largeur w (X), profondeur d (Z), hauteur h.
  Builder.prototype.wedge = function (lx, ly0, lz, w, d, h, hex, yaw, base, slopeDir) {
    const c = Math.cos(yaw || 0), sn = Math.sin(yaw || 0);
    const bx = base ? base.x : 0, by = base ? base.y : 0, bz = base ? base.z : 0;
    const hw = w / 2, hd = d / 2, f = slopeDir === -1 ? -1 : 1; // f = +1 : pente descend vers +X
    const pt = (x, y, z) => [bx + lx + x * c + z * sn, by + ly0 + y, bz + lz - x * sn + z * c];
    const col = hexToRgb(hex);
    const nrmOf = (a, b, cc) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [cc[0] - a[0], cc[1] - a[1], cc[2] - a[2]]; const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; const l = Math.hypot(n[0], n[1], n[2]) || 1; return [n[0] / l, n[1] / l, n[2] / l]; };
    const hi = (k) => [col[0] * k, col[1] * k, col[2] * k];
    // sommets : arrière haut (pleine hauteur), avant bas (pente)
    const A = pt(-hw * f, 0, -hd), B = pt(-hw * f, 0, hd), Cc = pt(-hw * f, h, hd), D = pt(-hw * f, h, -hd);
    const E = pt(hw * f, 0, -hd), F = pt(hw * f, 0, hd);
    let n;
    n = nrmOf(A, B, Cc); this._quad(A, B, Cc, D, n, hi(0.85));                       // face arrière verticale
    this._quad(E, F, B, A, [0, -1, 0], hi(0.5));                                       // dessous
    n = nrmOf(D, Cc, F); this._quad(D, Cc, F, E, n, hi(1.15));                         // face inclinée
    n = nrmOf(A, E, D); this._tri(A, E, D, n, hi(0.95));                               // côté
    n = nrmOf(B, Cc, F); this._tri(B, Cc, F, n, hi(0.7));
  };

  const C_STEEL = '#b9c2cc', C_DARK = '#343b44', C_DARK2 = '#4a525c', C_TANK = '#dfe5ea', C_ORANGE = '#e2761b', C_RUST = '#c4562a';
  const C_CYAN = '#39d3ff', C_RED = '#ff5a4a', C_HAZ = '#f2c230', C_PIPE = '#8a7a5a';
  const FAM = {
    constructor: '#e2761b', assembler: '#e8892a', manufacturer: '#d96a1c', smelter: '#4e5258', foundry: '#5b4f47',
    refinery: '#3b7f8a', blender: '#2d6a8a', packager: '#4b8f6a', miner1: '#c9a24c', miner2: '#3f7fc9', miner3: '#5c6f8a',
    oilpump: '#8a6a3a', waterpump: '#3f8fd6', nuclear: '#c9c2b2', coal: '#5a5f66', fuelgen: '#c96a2a', biomass: '#5f6f3a',
    alien: '#6a4fa0', accel: '#a678ff', converter: '#8a5bb8', encoder: '#6b4fa8'
  };
  function buildMachine(b, m, info) {
    const size = m.size || [4, 4, 3];
    const w = clamp(size[0], 1, 60), d = clamp(size[1], 1, 60), h = clamp(size[2], 1.5, 60);
    const cls = info.cls || '';
    const active = !!info.active;
    const yaw = (m.yaw || 0) * Math.PI / 180;
    const base = { x: m.x, y: 0, z: -m.y };
    const light = active ? C_CYAN : C_RED;
    // teinte : les machines à l'arrêt restent colorées mais plus sombres
    const dim = (hex) => {
      if (active) return hex;
      const c = new THREE.Color(hex);
      c.multiplyScalar(0.55);
      return '#' + c.getHexString();
    };
    const bx = (lx, ly0, lz, bw, bd, bh, c) => b.box(lx, ly0, lz, bw, bd, bh, c, yaw, base);
    const wg = (lx, ly0, lz, bw, bd, bh, c, sd) => b.wedge(lx, ly0, lz, bw, bd, bh, c, yaw, base, sd);
    const cy = (lx, ly0, lz, rb, rt, ch, c, cap) => b.cyl(lx, ly0, lz, rb, rt, ch, c, 18, cap !== false, false);
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const L = (lx, ly, lz) => [m.x + lx * c + lz * sn, ly, -m.y - lx * sn + lz * c];
    const ln = (a, b2, r, col) => b.tube(L(a[0], a[1], a[2]), L(b2[0], b2[1], b2[2]), r, col, 0, 8);
    const cylZ = (lx, ly, lz, r, len, col) => ln([lx, ly, lz - len / 2], [lx, ly, lz + len / 2], r, col);
    const cylX = (lx, ly, lz, r, len, col) => ln([lx - len / 2, ly, lz], [lx + len / 2, ly, lz], r, col);
    const stack = (lx, lz, r, hh, col) => { cy(lx, h * 0.4, lz, r, r * 0.85, hh, C_DARK2); cy(lx, h * 0.4 + hh * 0.55, lz, r * 1.12, r * 1.12, hh * 0.08, C_HAZ, false); cy(lx, h * 0.4 + hh, lz, r * 1.25, r * 0.9, 0.5, C_DARK, true); };
    const status = (lx, lz) => { bx(lx, h * 0.72, lz, 0.6, 0.6, 0.9, C_DARK); bx(lx, h * 0.72 + 0.9, lz, 0.4, 0.4, 0.4, light); };
    const hazard = (lx, ly0, lz, bw, bd) => bx(lx, ly0, lz, bw, bd, 0.35, C_HAZ);

    b.begin({ kind: 'info', info: m.info, x: m.x, y: m.y, z: m.z, w, d, h, yaw: m.yaw });
    const cat = machineColor(info, true);
    let top = h;
    const body = h * 0.55;
    if (info.type === 'storage') {
      const r = Math.min(w, d) / 2 * 0.92;
      cy(0, 0, 0, r, r, h * 0.88, dim('#3f6ea8'));
      cy(0, h * 0.25, 0, r * 1.06, r * 1.06, 0.5, C_DARK, false);
      cy(0, h * 0.62, 0, r * 1.06, r * 1.06, 0.5, C_DARK, false);
      cy(0, h * 0.88, 0, r * 0.7, r * 0.5, 0.6, C_STEEL);
      cy(0, h * 0.45, 0, r * 1.08, r * 1.08, 0.25, active ? C_CYAN : C_DARK, false);
      top = h * 0.95;
    } else if (/HadronCollider/i.test(cls)) {
      const R = Math.min(w, d) * 0.42;
      bx(0, 0, 0, w, d, 1.2, C_DARK);
      b.tor(0, 1.2 + R, 0, R, R * 0.17, dim(FAM.accel), yaw);
      b.tor(0, 1.2 + R, 0, R * 0.86, R * 0.05, C_STEEL, yaw);
      b.sphere(0, 1.2 + R, 0, R * 0.5, active ? '#efe6ff' : '#7a6e90', 16);
      bx(w * 0.38, 1.2, 0, w * 0.18, d * 0.6, h * 0.55, C_DARK2);
      bx(w * 0.38, 1.2 + h * 0.55, 0, w * 0.12, d * 0.3, 0.5, C_STEEL);
      bx(-w * 0.38, 1.2, 0, w * 0.16, d * 0.6, h * 0.4, dim(FAM.accel));
      top = 1.2 + R * 2.2;
    } else if (/Converter/i.test(cls)) {
      const R = Math.min(w, d) * 0.38;
      bx(0, 0, 0, w, d, h * 0.3, C_DARK);
      bx(0, h * 0.3, 0, w * 0.45, d * 0.45, h * 0.5, dim(FAM.converter));
      b.tor(0, h * 0.3 + R, 0, R, R * 0.15, dim(FAM.converter), yaw);
      b.tor(0, h * 0.3 + R, 0, R * 0.8, R * 0.04, C_STEEL, yaw);
      b.sphere(0, h * 0.3 + R, 0, R * 0.42, C_STEEL, 12);
      cy(-w * 0.36, h * 0.3, d * 0.3, d * 0.07, d * 0.07, h * 0.45, C_TANK);
      top = h * 0.3 + R * 2.1;
    } else if (/QuantumEncoder/i.test(cls)) {
      bx(0, 0, 0, w, d, h * 0.25, C_DARK);
      bx(0, h * 0.25, 0, w * 0.3, d * 0.3, h * 0.15, C_DARK2);
      b.sphere(0, h * 0.6, 0, Math.min(w, d) * 0.3, dim(FAM.encoder), 16);
      b.tor(0, h * 0.6, 0, Math.min(w, d) * 0.42, Math.min(w, d) * 0.025, active ? C_CYAN : C_DARK2, yaw + Math.PI / 2);
      cylZ(-w * 0.36, h * 0.5, 0, d * 0.06, d * 0.7, C_STEEL);
      cylZ(w * 0.36, h * 0.5, 0, d * 0.06, d * 0.7, C_STEEL);
      top = h * 0.95;
    } else if (/AlienPower/i.test(cls)) {
      bx(0, 0, 0, w * 0.6, d * 0.6, 1.2, '#3f3558');
      bx(0, 1.2, 0, w * 0.28, d * 0.28, h * 0.45, '#6a4fa0');
      b.sphere(0, 1.2 + h * 0.7, 0, Math.min(w, d) * 0.3, active ? '#d7b8ff' : '#6b5a80', 16);
      b.tor(0, 1.2 + h * 0.7, 0, Math.min(w, d) * 0.42, 0.25, active ? C_CYAN : C_DARK2, yaw + Math.PI / 2);
      top = 1.2 + h * 1.05;
    } else if (/GeneratorNuclear/i.test(cls)) {
      bx(0, 0, 0, w, d * 0.7, h * 0.55, dim('#b9b3a4'));
      b.sphere(0, h * 0.55, 0, Math.min(w, d * 0.35) * 0.5, dim('#c9c2b2'), 14);
      cy(-w * 0.3, 0, -d * 0.3, d * 0.2, d * 0.14, h * 1.4, C_TANK);
      cy(w * 0.3, 0, -d * 0.3, d * 0.2, d * 0.14, h * 1.4, C_TANK);
      cylX(0, h * 0.9, -d * 0.15, 0.5, w * 0.7, C_PIPE);
      bx(0, h * 0.55, d * 0.25, w * 0.5, d * 0.15, h * 0.15, C_DARK2);
      hazard(w * 0.35, 0, d * 0.3, w * 0.25, 0.5);
      status(w * 0.3, d * 0.3);
      top = h * 1.4;
    } else if (/GeneratorCoal/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.coal));
      bx(0, body, 0, w * 0.9, d * 0.9, 0.5, C_DARK);
      stack(-w * 0.22, -d * 0.25, d * 0.12, h * 1.0);
      wg(w * 0.3, body, d * 0.2, w * 0.35, d * 0.45, h * 0.45, dim('#4a4e54'), -1);
      bx(w * 0.3, body + h * 0.45 * 0.6, d * 0.2, w * 0.12, d * 0.3, 0.3, light);
      hazard(w * 0.42, 0, 0, 0.5, d * 0.8);
      top = h * 1.45;
    } else if (/GeneratorFuel/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.fuelgen));
      bx(0, body, 0, w * 0.86, d * 0.86, 0.45, C_DARK);
      stack(w * 0.3, -d * 0.2, d * 0.1, h * 0.8);
      cy(-w * 0.22, body, d * 0.2, d * 0.16, d * 0.16, h * 0.42, C_TANK);
      cylX(0, body + h * 0.42 * 0.5, d * 0.2, 0.35, w * 0.5, C_PIPE);
      bx(w * 0.1, 0, d * 0.42, w * 0.5, 0.3, body * 0.5, dim('#a8562a'));
      status(w * 0.35, d * 0.3);
      top = h * 1.25;
    } else if (/GeneratorBiomass/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.biomass));
      cy(0, body, 0, d * 0.12, d * 0.32, h * 0.5, dim('#8c6d4a'));
      cylX(0, body * 0.6, d * 0.42, 0.5, w * 0.6, C_PIPE);
      stack(-w * 0.32, -d * 0.25, d * 0.07, h * 0.6);
      status(w * 0.3, d * 0.3);
      top = h * 1.1;
    } else if (/WaterPump|PipelinePump/i.test(cls)) {
      const r = Math.min(w, d) * 0.4;
      bx(0, 0, 0, w * 0.8, d * 0.8, 0.5, C_DARK);
      cylZ(0, 0.5 + r, 0, r, d * 0.8, dim(FAM.waterpump));
      cylZ(0, 0.5 + r, 0, r * 1.08, 0.5, C_STEEL);
      cylZ(0, 0.5 + r, d * 0.1, r * 1.08, 0.5, C_STEEL);
      ln([0, 0.5 + r, 0], [w * 0.45, 0.5 + r, 0], 0.5, C_STEEL);
      ln([w * 0.45, 0.5 + r, 0], [w * 0.45, h * 1.3, 0], 0.5, C_STEEL);
      bx(-w * 0.2, 0.5 + r * 0.5, 0, w * 0.3, d * 0.3, r, C_DARK2);
      top = h * 1.4;
    } else if (/OilPump|ResourceWell/i.test(cls)) {
      bx(0, 0, 0, w, d, 1.0, C_DARK);
      const hh = Math.max(h, 8);
      ln([-w * 0.2, 1, -d * 0.25], [0, hh * 0.95, 0], 0.5, C_STEEL);
      ln([-w * 0.2, 1, d * 0.25], [0, hh * 0.95, 0], 0.5, C_STEEL);
      ln([0, hh * 0.95, 0], [0, hh * 1.05, 0], 0.7, C_DARK2);
      bx(w * 0.1, hh * 1.0, 0, w * 0.8, d * 0.12, 0.5, dim(FAM.oilpump));
      bx(w * 0.5, hh * 0.6, 0, w * 0.14, d * 0.35, hh * 0.45, dim('#a8562a'));
      bx(-w * 0.3, hh * 0.75, 0, w * 0.12, d * 0.3, hh * 0.3, C_DARK2);
      cylX(0, hh * 0.95, 0, 0.6, d * 0.6, C_HAZ);
      bx(-w * 0.3, 1, d * 0.3, w * 0.3, d * 0.25, hh * 0.35, dim(FAM.oilpump));
      top = hh * 1.3;
    } else if (/Fracker|MinerMk|ResourceCollector/i.test(cls)) {
      const mk = /Mk2/i.test(cls) ? 'miner2' : /Mk3/i.test(cls) ? 'miner3' : /MinerMk1/i.test(cls) ? 'miner1' : 'miner2';
      const hh = Math.max(h, 7);
      bx(0, 0, 0, w, d, 0.8, C_DARK);
      bx(0, 0.8, 0, w * 0.5, d * 0.5, hh * 0.25, dim(mk === 'miner1' ? C_RUST : FAM[mk]));
      const leg = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
      for (const [sx, sz] of leg) ln([sx * w * 0.3, 0.8, sz * d * 0.3], [sx * w * 0.12, hh * 0.8, sz * d * 0.12], 0.3, C_STEEL);
      cylZ(0, hh * 0.8, 0, Math.min(w, d) * 0.22, 0.7, C_HAZ);
      cylZ(0, hh * 0.8, 0, Math.min(w, d) * 0.26, 0.2, C_DARK);
      ln([0, hh * 0.8, 0], [0, 1.2, 0], 0.35, C_DARK2);
      bx(0, hh * 0.3, d * 0.3, w * 0.35, d * 0.12, hh * 0.25, dim(FAM[mk]));
      hazard(w * 0.45, 0, 0, 0.6, d * 0.7);
      top = hh * 1.05;
    } else if (/Refinery/i.test(cls)) {
      bx(0, 0, 0, w, d, body * 0.8, dim(FAM.refinery));
      bx(0, body * 0.8, 0, w * 0.95, d * 0.95, 0.4, C_DARK);
      cy(-w * 0.25, body * 0.8 + 0.4, -d * 0.22, d * 0.17, d * 0.17, h * 0.5, C_TANK);
      cy(-w * 0.25, body * 0.8 + 0.4, d * 0.22, d * 0.17, d * 0.17, h * 0.5, C_TANK);
      cy(w * 0.15, body * 0.8 + 0.4, 0, d * 0.26, d * 0.26, h * 0.38, C_STEEL);
      cylX(-w * 0.05, body * 0.8 + h * 0.5, 0, 0.45, w * 0.7, C_PIPE);
      ln([-w * 0.25, body * 0.8 + h * 0.5, -d * 0.22], [-w * 0.05, body * 0.8 + h * 0.5, 0], 0.35, C_PIPE);
      ln([-w * 0.25, body * 0.8 + h * 0.5, d * 0.22], [-w * 0.05, body * 0.8 + h * 0.5, 0], 0.35, C_PIPE);
      bx(w * 0.3, 0, d * 0.36, w * 0.3, d * 0.1, body * 0.6, C_DARK2);
      bx(w * 0.3, body * 0.3, d * 0.42, w * 0.18, 0.1, 0.8, light);
      hazard(w * 0.42, 0, -d * 0.3, 0.5, d * 0.3);
      top = body * 0.8 + h * 0.9;
    } else if (/Blender/i.test(cls)) {
      bx(0, 0, 0, w, d, body * 0.7, dim(FAM.blender));
      cy(-w * 0.15, body * 0.7, 0, Math.min(w, d) * 0.3, Math.min(w, d) * 0.3, h * 0.55, C_TANK);
      cy(-w * 0.15, body * 0.7 + h * 0.3, 0, Math.min(w, d) * 0.32, Math.min(w, d) * 0.32, 0.4, dim(FAM.blender), false);
      bx(w * 0.28, body * 0.7, 0, w * 0.3, d * 0.6, h * 0.35, dim(FAM.blender));
      cylX(w * 0.28, body * 0.7 + h * 0.35, 0, 0.5, d * 0.7, C_PIPE);
      status(w * 0.28, d * 0.3);
      top = body * 0.7 + h * 0.6;
    } else if (/Packager|Canister/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.packager));
      cy(-w * 0.25, body, 0, d * 0.24, d * 0.24, h * 0.4, C_TANK);
      cylZ(w * 0.15, body + 0.8, 0, 0.8, d * 0.7, C_STEEL);
      bx(w * 0.15, body, 0, w * 0.5, d * 0.15, 1.2, C_DARK2);
      bx(w * 0.15, body, d * 0.3, w * 0.5, d * 0.15, 1.2, C_DARK2);
      bx(-w * 0.1, body, 0, w * 0.25, d * 0.9, 0.5, C_DARK);
      top = h * 1.0;
    } else if (/Smelter/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.smelter));
      bx(0, body, 0, w * 0.85, d * 0.85, 0.6, C_DARK2);
      stack(-w * 0.25, 0, d * 0.12, h * 0.95);
      wg(0, body + 0.6, 0, w * 0.6, d * 0.6, h * 0.3, dim('#5c6066'), 1);
      bx(w * 0.42, body * 0.3, 0, 0.3, d * 0.4, body * 0.5, active ? '#ff9a2e' : '#5a3a2a');
      bx(w * 0.43, body * 0.3 - 0.3, 0, 0.2, d * 0.5, 0.3, C_DARK);
      hazard(w * 0.45, 0, -d * 0.3, 0.4, d * 0.25);
      top = h * 1.45;
    } else if (/Foundry/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.foundry));
      bx(0, body, 0, w * 0.85, d * 0.85, 0.5, C_DARK2);
      stack(-w * 0.25, -d * 0.25, d * 0.09, h * 0.85);
      stack(-w * 0.25, d * 0.25, d * 0.09, h * 0.85);
      bx(w * 0.1, body + 0.5, 0, w * 0.5, d * 0.12, 0.4, active ? '#ff8a1e' : '#6a4a3a');
      wg(w * 0.3, body + 0.5, 0, w * 0.25, d * 0.3, h * 0.3, dim('#c47a3a'), 1);
      bx(w * 0.42, body * 0.35, 0, 0.3, d * 0.35, body * 0.35, active ? '#ffb347' : '#4a3a30');
      hazard(w * 0.45, 0, d * 0.3, 0.4, d * 0.25);
      top = h * 1.3;
    } else if (/Manufacturer/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.manufacturer));
      bx(0, body, 0, w * 0.9, d * 0.9, 0.5, C_DARK);
      b.sphere(0, body + 0.5, 0, Math.min(w, d) * 0.24, dim('#e8892a'), 14);
      cy(0, body + 0.5 + Math.min(w, d) * 0.2, 0, Math.min(w, d) * 0.08, Math.min(w, d) * 0.06, h * 0.25, C_DARK2);
      for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) ln([sx * w * 0.32, body + 0.5, sz * d * 0.32], [sx * w * 0.1, body + 0.5 + Math.min(w, d) * 0.2, sz * d * 0.1], 0.3, C_STEEL);
      stack(-w * 0.35, -d * 0.3, d * 0.06, h * 0.5);
      bx(w * 0.4, body * 0.3, 0, 0.3, d * 0.4, body * 0.5, dim('#e8892a'));
      hazard(w * 0.46, 0, -d * 0.35, 0.4, d * 0.2);
      top = body + Math.min(w, d) * 0.5 + h * 0.3;
    } else if (/Assembler/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.assembler));
      bx(0, body, 0, w * 0.9, d * 0.9, 0.4, C_DARK);
      stack(-w * 0.3, -d * 0.28, d * 0.07, h * 0.7);
      stack(-w * 0.3, d * 0.28, d * 0.07, h * 0.7);
      cylZ(0, body + 0.4 + d * 0.12, 0, d * 0.12, d * 0.6, C_STEEL);
      ln([-w * 0.3, body + h * 0.3, -d * 0.28], [-d * 0.1, body + 0.4 + d * 0.12, -d * 0.2], 0.3, C_PIPE);
      ln([-w * 0.3, body + h * 0.3, d * 0.28], [-d * 0.1, body + 0.4 + d * 0.12, d * 0.2], 0.3, C_PIPE);
      wg(w * 0.35, 0, 0, w * 0.3, d * 0.5, body * 0.7, dim('#e8892a'), 1);
      status(w * 0.25, d * 0.35);
      top = h * 1.25;
    } else if (/Constructor|Fabricator|Workbench|Equipment/i.test(cls)) {
      bx(0, 0, 0, w, d, body, dim(FAM.constructor));
      bx(0, body, 0, w * 0.9, d * 0.9, 0.4, C_DARK);
      stack(-w * 0.3, -d * 0.3, d * 0.06, h * 0.75);
      bx(w * 0.1, body + 0.4, 0, w * 0.12, d * 0.9, 0.5, C_DARK2);                 // poutre travelling
      bx(w * 0.1, body + 0.9, d * 0.25, w * 0.2, d * 0.2, d * 0.18, C_HAZ);         // cabine
      ln([w * 0.1, body + 0.9, d * 0.25], [w * 0.1, body + 0.2, 0], 0.12, C_DARK);  // câble
      wg(w * 0.38, 0, 0, w * 0.25, d * 0.5, body * 0.6, dim('#f08a2a'), 1);          // rampe de sortie
      bx(-w * 0.2, body + 0.4, 0, w * 0.3, d * 0.35, h * 0.12, C_STEEL);
      status(w * 0.25, d * 0.35);
      top = h * 1.25;
    } else {
      bx(0, 0, 0, w, d, body, dim(cat));
      bx(0, body, 0, w * 0.86, d * 0.86, h * 0.14, C_DARK);
      bx(0, body + h * 0.14, w * 0.1, w * 0.4, d * 0.4, h * 0.14, light);
      top = h;
    }
    b.end();
    m.top = top + 1;
  }

  function buildMisc(b, o) {
    const size = o.size || [2, 2, 2];
    let w = clamp(size[0], 0.4, 60), d = clamp(size[1], 0.4, 60), h = clamp(size[2], 0.5, 40);
    const col = o.kind === 'power' ? '#d9b23a' : o.kind === 'transport' ? '#b87333' : '#8e9aa6';
    const yaw = (o.yaw || 0) * Math.PI / 180;
    const base = { x: o.x, y: 0, z: -o.y };
    const cls = o.cls || '';
    const bx = (lx, ly0, lz, bw, bd, bh, c) => b.box(lx, ly0, lz, bw, bd, bh, c, yaw, base);
    if (/PowerPole|PowerTower/i.test(cls) && !/Wall|Train/i.test(cls)) {
      const hh = Math.max(h, 6);
      bx(0, 0, 0, 0.5, 0.5, hh, '#5b636c');
      bx(0, hh - 0.4, 0, 1.8, 1.8, 0.35, col);
      bx(0, hh * 0.55, 0, 1.2, 0.3, 0.3, col);
    } else if (/WallPowerPole|WallOutlet/i.test(cls) && /Power|Outlet/i.test(cls)) {
      bx(0, 0, 0, Math.max(w, 0.6), Math.max(d, 0.4), Math.max(h, 0.8), col);
    } else if (/TrainPlatform|TrainStation/i.test(cls)) {
      bx(0, 0, 0, w, d, 1.2, '#6b5a4a');
      bx(-w * 0.3, 1.2, -d * 0.3, w * 0.35, d * 0.25, Math.max(h, 5), '#b87333');
      bx(-w * 0.3, 1.2 + Math.max(h, 5), -d * 0.3, w * 0.4, d * 0.3, 0.4, '#8a6a3a');
    } else if (/FluidTank/i.test(cls)) {
      const r = Math.min(w, d) * 0.45;
      b.cyl(o.x, 0, -o.y, r, r, Math.max(h, 4), '#d6dde4', 16, true, false);
      b.cyl(o.x, Math.max(h, 4) * 0.5, -o.y, r * 1.05, r * 1.05, 0.4, '#8e9aa6', 16, false, false);
    } else if (/StorageContainer|IndustTank|Storage/i.test(cls)) {
      bx(0, 0, 0, w, d, h, '#8e9aa6');
      bx(0, h * 0.3, 0, w * 1.02, d * 1.02, h * 0.12, '#d9b23a');
      bx(0, h * 0.65, 0, w * 1.02, d * 1.02, h * 0.12, '#d9b23a');
    } else if (/PipelinePump|Valve|Junction/i.test(cls)) {
      bx(0, 0, 0, Math.max(w, 1.6), Math.max(d, 1.6), Math.max(h, 1), '#2f8f9a');
    } else if (/Splitter|Merger/i.test(cls)) {
      bx(0, 0, 0, Math.max(w, 1.8), Math.max(d, 1.8), 0.8, col);
      bx(0, 0.8, 0, Math.max(w, 1.2), Math.max(d, 1.2), 0.5, '#59636f');
    } else if (/Lift|Elevator/i.test(cls)) {
      bx(0, 0, 0, 1.6, 1.6, Math.max(h, 6), '#7d8792');
    } else {
      bx(0, 0, 0, w, d, h, col);
    }
  }

/* ---------------- pastilles (icône ressource) ---------------- */
  function badgeKey(m, info) {
    if (info.io && info.io[1] && info.io[1].length) return 'item:' + info.io[1][0][0];
    if (info.type === 'generator') return 'gen:' + (info.icon || 'gen');
    if (info.type === 'storage') return 'bat:' + (info.icon || 'bat');
    return 'mach:' + (info.icon || 'mach');
  }
  function badgeInfo(key) {
    const V = data().map.v3;
    if (key.startsWith('item:')) { const it = V.items[+key.slice(5)]; return { icon: it && it.ic, label: it ? it.n : 'Ressource' }; }
    if (key.startsWith('gen:')) return { icon: key.slice(4) !== 'gen' ? key.slice(4) : null, label: 'Énergie', bolt: true };
    if (key.startsWith('bat:')) return { icon: key.slice(4) !== 'bat' ? key.slice(4) : null, label: 'Batterie', bolt: true };
    const infos = data().map.infos;
    return { icon: key.slice(5) !== 'mach' ? key.slice(5) : null, label: 'Machine' };
  }
  function loadIcon(file) {
    if (!file || iconImages.has(file)) return;
    const img = new Image();
    img.onload = img.onerror = () => { iconImages.set(file, img); redrawBadges(file); };
    img.src = 'assets/img/icons/' + encodeURIComponent(file);
    iconImages.set(file, null);
  }
  function drawBadge(canvas, key, ring) {
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const info = badgeInfo(key);
    const cx = W / 2, cy = 70, r = 56;
    ctx.beginPath(); ctx.arc(cx, cy, r + 6, 0, Math.PI * 2); ctx.fillStyle = 'rgba(10,16,24,0.92)'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fillStyle = activeHexFor(key); ctx.fill();
    const img = info.icon ? iconImages.get(info.icon) : null;
    if (img && img.naturalWidth) {
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r - 6, 0, Math.PI * 2); ctx.clip();
      const s = (r - 8) * 2; ctx.drawImage(img, cx - s / 2, cy - s / 2, s, s); ctx.restore();
    } else {
      ctx.fillStyle = '#0b1118'; ctx.font = 'bold 54px Segoe UI, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(info.bolt ? '⚡' : '◆', cx, cy + 2);
    }
    // contour : bleu néon par défaut, rouge (problème critique) ou orange (avertissement) pour une machine à diagnostiquer
    const flagged = !!ring;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.lineWidth = flagged ? 11 : 6; ctx.strokeStyle = ring || WIRE_NEON;
    if (flagged) { ctx.shadowColor = ring; ctx.shadowBlur = 10; }
    ctx.stroke(); ctx.shadowBlur = 0;
    // libellé
    let label = info.label || '';
    ctx.font = 'bold 26px Segoe UI, Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    while (ctx.measureText(label).width > W - 16 && label.length > 4) label = label.slice(0, -2);
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(10,16,24,0.9)'; ctx.fillRect(cx - tw / 2 - 10, 138, tw + 20, 36);
    ctx.fillStyle = '#f3f6f8'; ctx.fillText(label, cx, 156);
  }
  function activeHexFor(key) { return key.startsWith('gen:') ? '#5a4a1f' : key.startsWith('item:') ? '#f4f6f8' : '#3a4450'; }
  function textureFor(key, ring) {
    const tk = key + '|' + (ring || '');
    let t = badgeTextures.get(tk);
    if (!t) {
      const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 176;
      drawBadge(canvas, key, tk.split('|')[1] || null);
      t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace;
      badgeTextures.set(tk, t);
    }
    return t;
  }
  function redrawBadges(file) {
    for (const [tk, t] of badgeTextures) {
      const key = tk.split('|')[0];
      const info = badgeInfo(key);
      if (info.icon === file) { drawBadge(t.image, key, tk.split('|')[1] || null); t.needsUpdate = true; }
    }
  }

  function stripeTexture() {
    if (stripeTex) return stripeTex;
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const ctx = c.getContext('2d');
    ctx.fillStyle = WIRE_YELLOW; ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = WIRE_NEON;
    for (let x = -64; x < 128; x += 32) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + 16, 0); ctx.lineTo(x - 48, 64); ctx.lineTo(x - 64, 64); ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 0.25; ctx.fillStyle = '#000'; ctx.fillRect(0, 48, 64, 16); ctx.globalAlpha = 1;
    stripeTex = new THREE.CanvasTexture(c); stripeTex.wrapS = stripeTex.wrapT = THREE.RepeatWrapping; stripeTex.colorSpace = THREE.SRGBColorSpace;
    stripeTex.anisotropy = 4;
    return stripeTex;
  }

  /* ---------------- construction de la scène ---------------- */
  function clearScene() {
    if (!scene) return;
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    while (scene.children.length) scene.remove(scene.children[0]);
    floors = [];
  }

  function buildScene(z, levels) {
    clearScene();
    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x3a2d22, 0.75));
    const sun = new THREE.DirectionalLight(0xffffff, 1.15); sun.position.set(0.6, 1.6, 0.8); scene.add(sun);
    const fill = new THREE.DirectionalLight(0x9fb8ff, 0.35); fill.position.set(-0.8, 0.6, -0.5); scene.add(fill);
    const grid = new THREE.GridHelper(2000, 100, 0x2a3644, 0x1b242e); grid.position.y = levels[0] - 3; scene.add(grid);

    const solidMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.12 });
    const lineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
    const wireMat = new THREE.MeshBasicMaterial({ map: stripeTexture(), vertexColors: false });
    const groups = levels.map(() => ({ found: [], walls: [], solid: [], lines: [], wires: [], machines: [], badges: [] }));
    for (const w of z.walls) { const k = floorIndex(levels, w.z); groups[k].walls.push(w); }
    for (const f of z.found) { const k = floorIndex(levels, f.z); groups[k].found.push(f); }
    for (const m of z.machines) { const k = floorIndex(levels, m.z); groups[k].machines.push(m); }
    for (const m of z.generators) { const k = floorIndex(levels, m.z); groups[k].machines.push(m); }
    for (const o of z.misc) { const k = floorIndex(levels, o.z); groups[k].solid.push(o); }
    for (const p of z.pieces) { const k = floorIndex(levels, (p.a[2] + p.b[2]) / 2); groups[k].lines.push(p); }
    for (const w of z.wires) { const k = floorIndex(levels, (w.a[2] + w.b[2]) / 2); groups[k].wires.push(w); }

    const infos = data().map.infos;
    floors = levels.map((level, k) => {
      const g = groups[k];
      const grp = new THREE.Group(); grp.position.y = level;
      const fb = new Builder();
      const tint = FLOOR_TINTS[k % FLOOR_TINTS.length];
      for (const f of g.found) {
        const s = f.size || [8, 8, 1];
        const w = clamp(s[0], 0.5, 40), d = clamp(s[1], 0.5, 40);
        fb.box(f.x, -1.2, -f.y, w - 0.1, d - 0.1, 1.0, tint, (f.yaw || 0) * Math.PI / 180);
      }
      const foundMesh = fb.mesh(lineMat); foundMesh.name = 'foundations'; grp.add(foundMesh);
      const wallB = new Builder();
      for (const w of g.walls) {
        const s = w.size || [8, 1, 4];
        const sw = clamp(s[0], 0.3, 40), sd = clamp(s[1], 0.3, 40), sh = clamp(s[2], 1, 14);
        wallB.box(w.x, -0.2, -w.y, sw, sd, sh, '#9aa6b2', (w.yaw || 0) * Math.PI / 180);
      }
      const wallMesh = wallB.mesh(lineMat); wallMesh.name = 'walls'; grp.add(wallMesh);
      const sb = new Builder();
      for (const m of g.machines) {
        buildMachine(sb, m, infos[m.info]);
        // marquage : rouge = point du diagnostic, vert = amont, bleu = aval, orange = machine suivie
        const rr = Math.max(2.2, Math.min(m.size ? m.size[0] : 4, m.size ? m.size[1] : 4) * 0.55);
        // (le diagnostic se lit sur le contour de la pastille, voir plus bas)
        if (zone.up && zone.up.has(m.info)) sb.cyl(m.x, m.top + 1.8, -m.y, rr, rr, 0.35, '#3ddc84', 22, true, true);
        if (zone.down && zone.down.has(m.info)) sb.cyl(m.x, m.top + 1.8, -m.y, rr, rr, 0.35, '#3fb8ff', 22, true, true);
        if (zone.focus != null && zone.focus === m.info) sb.cyl(m.x, m.top + 2.3, -m.y, rr * 1.25, rr * 1.25, 0.4, '#ffb347', 22, true, true);
      }
      if (zone.net && zone.net.length) {
        const nb = new Builder();
        for (const l of zone.net) {
          const y0 = (l[4] || 0) - level + 2.2, y1 = (l[5] || 0) - level + 2.2;
          nb.tube([l[0], y0, -l[1]], [l[2], y1, -l[3]], 0.3, '#ffb347', 0, 6);
        }
        const nm = nb.mesh(new THREE.MeshBasicMaterial({ vertexColors: true }));
        nm.name = 'network'; nm.renderOrder = 5;
        grp.add(nm);
      }
      for (const o of g.solid) { buildMisc(sb, o); }
      const solidMesh = sb.mesh(solidMat); solidMesh.name = 'solids'; grp.add(solidMesh);
      const lb = new Builder();
      for (const p of g.lines) {
        const a = [p.a[0], p.a[2] - level, -p.a[1]], b = [p.b[0], p.b[2] - level, -p.b[1]];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        if (len < 0.05) continue;
        if (p.g === 'belts') {
          lb.tube(a, b, 0.45, LINE_COLORS.belts, 0, 4);
          lb.tube([a[0], a[1] + 0.5, a[2]], [b[0], b[1] + 0.5, b[2]], 0.3, '#59636f', 0, 4);
        } else if (p.g === 'pipes') {
          lb.tube(a, b, 0.38, LINE_COLORS.pipes, 0, 8);
        } else if (p.g === 'rails') {
          lb.tube(a, b, 0.22, LINE_COLORS.rails, 0, 4);
          lb.tube([a[0], a[1], a[2] - 1.5], [b[0], b[1], b[2] - 1.5], 0.22, LINE_COLORS.rails, 0, 4);
        } else {
          lb.tube(a, b, 0.55, LINE_COLORS.hypertubes, 0, 8);
        }
      }
      const lineMesh = lb.mesh(lineMat); lineMesh.name = 'lines'; grp.add(lineMesh);
      const wb = new Builder();
      for (const w of g.wires) {
        const a = [w.a[0], w.a[2] - level, -w.a[1]], b = [w.b[0], w.b[2] - level, -w.b[1]];
        wb.tube(a, b, 0.22, null, 3, 6);
      }
      const wireMesh = wb.mesh(wireMat); wireMesh.name = 'wires'; grp.add(wireMesh);
      const badgeGroup = new THREE.Group(); badgeGroup.name = 'badges'; grp.add(badgeGroup);
      // contour de pastille : couleurs du diagnostic (Map indice d'info -> couleur), fournie par l'analyse ou par la vue ouverte
      if (zone.marks !== undefined) { var marks = zone.marks; }
      else if (zone.issues) { var marks = new Map([...zone.issues].map((i) => [i, '#ff4d4d'])); }
      else { var marks = window.Analysis && window.Analysis.issueMarks ? window.Analysis.issueMarks() : null; }
      for (const m of g.machines) {
        const info = infos[m.info];
        const key = badgeKey(m, info);
        const bi = badgeInfo(key); if (bi.icon) loadIcon(bi.icon);
        const ring = marks ? (marks.get(m.info) || null) : null;
        // machine en production sans aucun problème : contour vert
        const normal = !ring && infos[m.info] && infos[m.info].active ? '#3ddc84' : null;
        const mat = new THREE.SpriteMaterial({ map: textureFor(key, ring || normal), transparent: true, depthTest: false, depthWrite: false });
        const sp = new THREE.Sprite(mat);
        sp.scale.set(9, 9 * 176 / 256, 1);
        sp.position.set(m.x, m.top + 3.4, -m.y);
        sp.renderOrder = 10;
        badgeGroup.add(sp);
      }
      scene.add(grp);
      return { level, group: grp, foundMesh, wallMesh, solidMesh, lineMesh, wireMesh, badgeGroup, visible: true, count: g.machines.length, foundCount: g.found.length, wallCount: g.walls.length };
    });
    applyVisibility();
    updateCamera();
  }

  function applyVisibility() {
    floors.forEach((f, k) => {
      f.group.visible = f.visible;
      f.group.position.y = opts.exploded ? floors[0].level + k * explodeGap() : f.level;
      f.foundMesh.visible = opts.found;
      f.wallMesh.visible = opts.walls;
      f.wireMesh.visible = opts.wires;
      f.lineMesh.visible = opts.lines;
      f.badgeGroup.visible = opts.badges;
    });
    updateCamera();
  }
  function explodeGap() { return 36; }

  /* ---------------- caméra / contrôles ---------------- */
  function updateCamera() {
    if (!camera) return;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
    camera.position.set(cam.target.x + cam.dist * cp * Math.sin(cam.yaw), cam.target.y + cam.dist * sp, cam.target.z + cam.dist * cp * Math.cos(cam.yaw));
    camera.lookAt(cam.target);
  }
  function frameZone(z, levels) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const all = [...z.machines, ...z.generators, ...z.misc, ...z.found];
    for (const p of all) { if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
    if (!isFinite(x0)) { x0 = zone.bbox[0]; x1 = zone.bbox[2]; y0 = zone.bbox[1]; y1 = zone.bbox[3]; }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const zmin = levels[0], zmax = levels[levels.length - 1] + 12;
    cam.target.set(cx, (zmin + zmax) / 2, -cy);
    const span = Math.max(x1 - x0, y1 - y0, 40);
    cam.dist = clamp(span * 1.15, 40, 1400);
    cam.pitch = 0.9; cam.yaw = -0.75;
    updateCamera();
  }

  function pointerPos(e) {
    const r = overlay.querySelector('canvas').getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function raycastAt(mx, my) {
    const r = overlay.querySelector('canvas').getBoundingClientRect();
    const nd = new THREE.Vector2(((mx) / r.width) * 2 - 1, -((my) / r.height) * 2 + 1);
    raycaster.setFromCamera(nd, camera);
    const meshes = floors.filter((f) => f.visible).map((f) => f.solidMesh);
    const hits = raycaster.intersectObjects(meshes, false);
    for (const h of hits) {
      const ranges = h.object.userData.ranges || [];
      const fi = h.faceIndex;
      // recherche dichotomique de la machine propriétaire de la face touchée
      let lo = 0, hi = ranges.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1; const rg = ranges[mid];
        if (fi < rg.s) hi = mid - 1; else if (fi >= rg.e) lo = mid + 1; else return rg.obj;
      }
      return null;
    }
    return null;
  }
  function pickOutline(obj) {
    let outline = scene.getObjectByName('outline');
    if (!outline) {
      const P = (x, y, z) => [x, y, z];
      const g = new THREE.BufferGeometry().setFromPoints([
        [P(-0.5, 0, -0.5), P(0.5, 0, -0.5)], [P(0.5, 0, -0.5), P(0.5, 0, 0.5)], [P(0.5, 0, 0.5), P(-0.5, 0, 0.5)], [P(-0.5, 0, 0.5), P(-0.5, 0, -0.5)],
        [P(-0.5, 1, -0.5), P(0.5, 1, -0.5)], [P(0.5, 1, -0.5), P(0.5, 1, 0.5)], [P(0.5, 1, 0.5), P(-0.5, 1, 0.5)], [P(-0.5, 1, 0.5), P(-0.5, 1, -0.5)],
        [P(-0.5, 0, -0.5), P(-0.5, 1, -0.5)], [P(0.5, 0, -0.5), P(0.5, 1, -0.5)], [P(0.5, 0, 0.5), P(0.5, 1, 0.5)], [P(-0.5, 0, 0.5), P(-0.5, 1, 0.5)]
      ].map((p) => new THREE.Vector3(p[0], p[1], p[2])));
      outline = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x19d7ff }));
      outline.name = 'outline'; outline.renderOrder = 20;
    }
    if (!obj) { outline.visible = false; return; }
    const f = floors[floorIndex(levelsOf(), obj.z)];
    if (!f) { outline.visible = false; return; }
    if (outline.parent) outline.parent.remove(outline);
    f.group.add(outline);
    outline.visible = true;
    outline.position.set(obj.x, 0, -obj.y);
    outline.scale.set(obj.w + 1.2, obj.h + 1.6, obj.d + 1.2);
    outline.rotation.y = -(obj.yaw || 0) * Math.PI / 180;
  }
  function levelsOf() { return floors.map((f) => f.level); }

  function render() {
    if (!renderer) return;
    raf = 0;
    renderer.render(scene, camera);
  }
  function scheduleRender() { if (!raf) raf = requestAnimationFrame(render); }

  /* ---------------- interface ---------------- */
  function ensureOverlay() {
    if (overlay) return overlay;
    const el = document.createElement('div');
    el.className = 'v3d';
    el.innerHTML =
      '<canvas class="v3d-canvas"></canvas>' +
      '<header class="v3d-top">' +
      '<div class="v3d-title"><span class="v3d-kicker">Vue 3D</span><strong id="v3d-name"></strong><span id="v3d-sub"></span></div>' +
      '<div class="v3d-actions">' +
      '<button class="v3d-toggle is-on" data-opt="badges" title="Afficher/masquer les pastilles de ressource">Pastilles</button>' +
      '<button class="v3d-toggle is-on" data-opt="wires" title="Câbles électriques jaunes striés de bleu néon">Câbles</button>' +
      '<button class="v3d-toggle is-on" data-opt="lines" title="Tapis, tuyaux, rails, hyper-tubes">Tapis & tuyaux</button>' +
      '<button class="v3d-toggle is-on" data-opt="found" title="Fondations (planchers)">Fondations</button>' +
      '<button class="v3d-toggle" data-opt="walls" title="Afficher/masquer les murs">Murs</button>' +
      '<button class="v3d-toggle" data-opt="exploded" title="Séparer les étages verticalement">Vue éclatée</button>' +
      '<button class="v3d-close" id="v3d-close" title="Fermer (Échap)">✕</button>' +
      '</div></header>' +
      '<aside class="v3d-side v3d-left"><h4>Étages affichés</h4><div id="v3d-floors"></div>' +
      '<div class="v3d-legend"><h4>Légende</h4>' +
      '<span><i class="lg-wire"></i>Câble électrique</span>' +
      '<span><i class="lg-belt"></i>Tapis convoyeur</span>' +
      '<span><i class="lg-pipe"></i>Tuyau</span>' +
      '<span><i class="lg-hyper"></i>Hyper-tube</span>' +
      '<span><i class="lg-found"></i>Fondation</span>' +
      '<span><i class="lg-wall"></i>Mur</span>' +
      '<span><i class="lg-ring" style="border-color:#ff4d4d"></i>Pastille : problème critique</span>' +
      '<span><i class="lg-ring" style="border-color:#ffb347"></i>Pastille : avertissement</span>' +
      '<span><i class="lg-ring" style="border-color:#3ddc84"></i>Pastille : en production, sans problème</span>' +
      '<span><i class="lg-ring" style="border-color:#19d7ff"></i>Pastille : hors production, sans alerte</span></div></aside>' +
      '<aside class="v3d-side v3d-right" id="v3d-panel"></aside>' +
      '<div class="v3d-tip" id="v3d-tip" hidden></div>' +
      '<div class="v3d-help">Glisser : orbite · Clic droit ou molette maintenue : déplacer · Molette : zoom · Clic sur une machine : détails</div>';
    document.body.appendChild(el);
    overlay = el;
    el.querySelector('#v3d-close').addEventListener('click', close);
    el.querySelectorAll('.v3d-toggle').forEach((b) => b.addEventListener('click', () => {
      const k = b.getAttribute('data-opt');
      opts[k] = !opts[k]; b.classList.toggle('is-on', opts[k]);
      applyVisibility(); scheduleRender();
      if (k === 'exploded') { frameZone(zone.z, levelsOf()); scheduleRender(); }
    }));
    const cv = el.querySelector('canvas');
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    return el;
  }
    const range = { lo: 0, hi: 0 };
  function applyRange() {
    floors.forEach((f, k) => { f.visible = k >= range.lo && k <= range.hi; });
    applyVisibility(); renderFloors(); scheduleRender();
  }
  function renderFloors() {
    const host = overlay.querySelector('#v3d-floors');
    const n = floors.length;
    if (!n) { host.innerHTML = '<p class="muted">Aucun étage détecté.</p>'; return; }
    if (!host.querySelector('#v3d-range-lo')) {
      host.innerHTML =
        `<div class="v3d-range-label">Étages <strong id="v3d-range-text"></strong><span id="v3d-range-alt"></span></div>` +
        `<div class="v3d-range"><div class="v3d-range-track"></div><div class="v3d-range-fill" id="v3d-range-fill"></div>` +
        `<input type="range" min="0" max="${n - 1}" step="1" value="0" id="v3d-range-lo" aria-label="Premier étage affiché">` +
        `<input type="range" min="0" max="${n - 1}" step="1" value="${n - 1}" id="v3d-range-hi" aria-label="Dernier étage affiché"></div>` +
        `<div class="v3d-range-ticks">${floors.map((f, k) => `<span>${n > 12 ? (k === 0 || k === n - 1 || k === Math.round(n / 2) ? k + 1 : '·') : k + 1}</span>`).join('')}</div>` +
        `<div class="v3d-floor-tools"><button data-allf="1">Tous les étages</button><button data-explode="1">Vue éclatée : <b>${opts.exploded ? 'oui' : 'non'}</b></button></div>` +
        `<p class="muted v3d-range-info">Glissez les deux poignées pour choisir le premier et le dernier étage affichés.</p>`;
      const lo = host.querySelector('#v3d-range-lo'), hi = host.querySelector('#v3d-range-hi');
      const onInput = () => {
        let a = +lo.value, b = +hi.value;
        if (document.activeElement === lo && a > b) { a = b; lo.value = a; }
        if (document.activeElement === hi && b < a) { b = a; hi.value = b; }
        if (a > b) { if (document.activeElement === hi) a = b; else b = a; }
        range.lo = Math.min(a, b); range.hi = Math.max(a, b);
        lo.value = range.lo; hi.value = range.hi;
        applyRange();
      };
      lo.addEventListener('input', onInput); hi.addEventListener('input', onInput);
      host.querySelectorAll('[data-allf]').forEach((b) => b.addEventListener('click', () => { range.lo = 0; range.hi = n - 1; applyRange(); }));
      host.querySelectorAll('[data-explode]').forEach((b) => b.addEventListener('click', () => { opts.exploded = !opts.exploded; syncToggles(); applyVisibility(); renderFloors(); frameZone(zone.z, levelsOf()); scheduleRender(); }));
      range.lo = 0; range.hi = n - 1;
    }
    const lo = host.querySelector('#v3d-range-lo'), hi = host.querySelector('#v3d-range-hi');
    lo.max = hi.max = String(n - 1);
    range.lo = Math.min(range.lo, n - 1); range.hi = Math.min(range.hi, n - 1);
    lo.value = range.lo; hi.value = range.hi;
    const base = floors[0].level, top = floors[n - 1].level;
    const pct = (k) => (n > 1 ? k / (n - 1) * 100 : 0);
    const fill = host.querySelector('#v3d-range-fill');
    fill.style.left = pct(range.lo) + '%'; fill.style.width = Math.max(0, pct(range.hi) - pct(range.lo)) + '%';
    const shown = floors.filter((f, k) => k >= range.lo && k <= range.hi);
    const machines = shown.reduce((a, f) => a + f.count, 0);
    host.querySelector('#v3d-range-text').textContent = n > 1 ? `${range.lo + 1} → ${range.hi + 1} sur ${n}` : '1 sur 1';
    host.querySelector('#v3d-range-alt').textContent = `${machines} machine${machines > 1 ? 's' : ''} · ${fmt(floors[range.lo].level - base, 0)} à ${fmt(floors[range.hi].level - base, 0)} m`;
    const b = host.querySelector('[data-explode] b'); if (b) b.textContent = opts.exploded ? 'oui' : 'non';
  }
function syncToggles() {
    overlay.querySelectorAll('.v3d-toggle').forEach((b) => b.classList.toggle('is-on', !!opts[b.getAttribute('data-opt')]));
  }

  function zoneTotals(z) {
    const V = data().map.v3, infos = data().map.infos;
    const inp = new Map(), outp = new Map();
    let power = 0, output = 0, active = 0;
    for (const m of [...z.machines, ...z.generators]) {
      const info = infos[m.info];
      if (info.active) active++;
      if (info.powerMW) power += info.powerMW;
      if (info.outputMW) output += info.outputMW;
      const io = info.io;
      if (!io) continue;
      for (const [i, v] of io[0]) inp.set(i, (inp.get(i) || 0) + v);
      for (const [i, v] of io[1]) outp.set(i, (outp.get(i) || 0) + v);
    }
    return { inp, outp, power, output, active };
  }
  function itemRows(map, sign) {
    const V = data().map.v3;
    return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([i, v]) => {
      const it = V.items[i] || {};
      return `<div class="v3d-item"><span class="v3d-ico">${iconImg(it.ic)}</span><span class="v3d-item-name">${esc(it.n || '?')}</span><span class="v3d-item-rate">${sign}${fmtRate(v, it.u)}</span></div>`;
    }).join('') || '<p class="muted">Aucune recette configurée.</p>';
  }
  function renderPanel() {
    const host = overlay.querySelector('#v3d-panel');
    const z = zone.z;
    if (!selected) {
      const t = zoneTotals(z);
      host.innerHTML =
        `<h4>Bilan de la zone</h4>` +
        `<div class="v3d-kpis"><span><strong>${z.machines.length}</strong> machines</span><span><strong>${z.generators.length}</strong> générateurs</span><span><strong>${t.active}</strong> actifs</span></div>` +
        `<div class="v3d-kpis"><span><strong>${fmt(t.power, 1)}</strong> MW consommés</span><span><strong>${fmt(t.output, 0)}</strong> MW produits</span></div>` +
        `<h4>Entrées</h4><div class="v3d-items">${itemRows(t.inp, '−')}</div>` +
        `<h4>Sorties</h4><div class="v3d-items">${itemRows(t.outp, '+')}</div>` +
        `<p class="muted v3d-hint">Cliquez sur une machine pour voir ses entrées, ses sorties, sa recette et sa puissance.</p>`;
      return;
    }
    const infos = data().map.infos, V = data().map.v3;
    const info = infos[selected.info];
    const rows = [];
    rows.push(['Machine', esc(info.name)]);
    rows.push(['Recette', info.recipe ? esc(info.recipe) : '—']);
    rows.push(['État', info.active ? '<b class="ok">En production</b>' : '<b class="ko">À l\'arrêt / veille</b>']);
    if (info.type === 'generator') { rows.push(['Production', `${fmt(info.outputMW, 1)} MW`]); if (info.fuel) rows.push(['Carburant', esc(info.fuel)]); }
    else if (info.type === 'storage') rows.push(['Stockée', `${fmt((info.storageMWh || 0), 1)} MWh`]);
    else rows.push(['Puissance', `${fmt(info.powerMW || 0, 1)} MW`]);
    if (info.potential != null) rows.push(['Horloge', `${fmt((info.potential || 1) * 100, 0)} %`]);
    const io = info.io;
    const ins = io ? `<div class="v3d-items">${io[0].map(([i, v]) => { const it = V.items[i] || {}; return `<div class="v3d-item"><span class="v3d-ico">${iconImg(it.ic)}</span><span class="v3d-item-name">${esc(it.n || '?')}</span><span class="v3d-item-rate">−${fmtRate(v, it.u)}</span></div>`; }).join('') || '<p class="muted">Aucune</p>'}</div>` : '<p class="muted">Aucune recette configurée.</p>';
    const outs = io ? `<div class="v3d-items">${io[1].map(([i, v]) => { const it = V.items[i] || {}; return `<div class="v3d-item"><span class="v3d-ico">${iconImg(it.ic)}</span><span class="v3d-item-name">${esc(it.n || '?')}</span><span class="v3d-item-rate">+${fmtRate(v, it.u)}</span></div>`; }).join('') || '<p class="muted">Aucune</p>'}</div>` : (info.type === 'generator' ? `<div class="v3d-items"><div class="v3d-item"><span class="v3d-ico">${iconImg(null)}</span><span class="v3d-item-name">Électricité</span><span class="v3d-item-rate">+${fmt(info.outputMW || 0, 1)} MW</span></div></div>` : '<p class="muted">—</p>');
    host.innerHTML =
      `<div class="v3d-sel-head">${iconImg(info.icon)}<div><strong>${esc(info.name)}</strong><span>${esc(info.cls)}</span></div></div>` +
      `<div class="v3d-rows">${rows.map((r) => `<div class="v3d-row"><span>${r[0]}</span><span>${r[1]}</span></div>`).join('')}</div>` +
      `<h4>Entrées</h4>${ins}<h4>Sorties</h4>${outs}` +
      `<button class="btn btn-sm v3d-back" id="v3d-back">← Bilan de la zone</button>`;
    const back = host.querySelector('#v3d-back');
    if (back) back.addEventListener('click', () => { selected = null; pickOutline(null); renderPanel(); renderFloors(); scheduleRender(); });
  }

  /* ---- événements souris ---- */
  function onDown(e) {
    dragging = true; dragBtn = e.button; lastX = e.clientX; lastY = e.clientY; movedPx = 0;
    try { overlay.querySelector('canvas').setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    hideTip();
  }
  function onMove(e) {
    const [mx, my] = pointerPos(e);
    if (dragging) {
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      movedPx += Math.abs(dx) + Math.abs(dy);
      if (dragBtn === 0) {
        cam.yaw -= dx * 0.006; cam.pitch = clamp(cam.pitch + dy * 0.005, 0.12, 1.5);
      } else {
        pan(dx, dy);
      }
      lastX = e.clientX; lastY = e.clientY;
      updateCamera(); scheduleRender();
      return;
    }
    const hit = raycastAt(mx, my);
    if (hit !== hovered) {
      hovered = hit;
      overlay.querySelector('canvas').style.cursor = hit ? 'pointer' : 'grab';
      scheduleRender();
    }
    if (hit) showTip(hit, e.clientX, e.clientY); else hideTip();
  }
  function onUp(e) {
    if (!dragging) return;
    dragging = false;
    try { overlay.querySelector('canvas').releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    if (movedPx > 6 || dragBtn !== 0) return;
    const [mx, my] = pointerPos(e);
    const hit = raycastAt(mx, my);
    if (hit) {
      selected = hit; pickOutline(hit); renderPanel(); renderFloors(); scheduleRender();
    }
  }
  function pan(dx, dy) {
    const k = cam.dist / 700;
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1);
    cam.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
  }
  function onWheel(e) {
    e.preventDefault();
    cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0011), 8, 2500);
    updateCamera(); scheduleRender();
  }
  function showTip(obj, cx, cy) {
    const tip = overlay.querySelector('#v3d-tip');
    const info = data().map.infos[obj.info];
    tip.innerHTML = `<strong>${esc(info.name)}</strong>${info.recipe ? `<span>${esc(info.recipe)}</span>` : ''}<span>${info.active ? 'En production' : 'À l\'arrêt'}</span>`;
    tip.hidden = false;
    const r = overlay.getBoundingClientRect();
    tip.style.left = Math.min(cx - r.left + 14, r.width - 260) + 'px';
    tip.style.top = Math.max(cy - r.top - 10, 10) + 'px';
  }
  function hideTip() { const t = overlay && overlay.querySelector('#v3d-tip'); if (t) t.hidden = true; }

  /* ---- ouverture / fermeture ---- */
  function initRenderer() {
    const cv = overlay.querySelector('canvas');
    renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(48, 1, 0.5, 6000);
    cam.target = new THREE.Vector3();
    raycaster = new THREE.Raycaster();
  }
  function resize() {
    if (!renderer) return;
    const cv = overlay.querySelector('canvas');
    const w = cv.clientWidth || overlay.clientWidth, h = cv.clientHeight || overlay.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    scheduleRender();
  }
  function open(zn) {
    if (!window.THREE) { alert('Moteur 3D introuvable (assets/vendor/three.min.js).'); return; }
    ensureOverlay();
    if (!renderer) initRenderer();
    overlay.hidden = false;
    document.body.classList.add('v3d-open');
    zone = { bbox: zn.bbox, name: zn.name || 'Zone', margin: zn.margin == null ? 12 : zn.margin, z: null, issues: zn.issues || null, marks: zn.marks, net: zn.net || null, up: zn.up || null, down: zn.down || null, focus: zn.focus == null ? null : zn.focus };
    range.lo = 0; range.hi = 0;
    const z = gather(zn.bbox, zone.margin);
    zone.z = z;
    const levels = detectLevels(z);
    range.hi = levels.length - 1;
    selected = null; hovered = null;
    buildScene(z, levels);
    frameZone(z, levels);
    overlay.querySelector('#v3d-name').textContent = zone.name;
    overlay.querySelector('#v3d-sub').textContent = `${z.machines.length + z.generators.length} machines · ${levels.length} étage${levels.length > 1 ? 's' : ''} · ${z.wires.length} câbles${z.walls.length ? ` · ${z.walls.length} murs` : ''}`;
    renderFloors(); renderPanel(); syncToggles();
    requestAnimationFrame(resize);
    scheduleRender();
  }
  function close() {
    if (!overlay) return;
    overlay.hidden = true;
    document.body.classList.remove('v3d-open');
    hideTip();
    cancelAnimationFrame(raf); raf = 0;
  }
  function onKey(e) { if (e.key === 'Escape' && overlay && !overlay.hidden) close(); }
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => { if (overlay && !overlay.hidden) resize(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (overlay && !overlay.hidden) resize(); });

  return { open, close, isOpen: () => !!(overlay && !overlay.hidden), _debug: () => ({ scene, floors, cam }) };
})();
