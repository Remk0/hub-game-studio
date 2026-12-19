/* Dual Cue 8 Ball — pool table, balls and cue. Everything is procedural (canvas textures + real geometry).
 *   DC.Table.build({quality}) -> { group, setPocketMarker(player, pocketIndex|null), update(dt, time) }
 *   DC.Balls.create({type, number, quality}) -> THREE.Mesh
 *   DC.Cue.build({player, quality}) -> { group, length, setPose({...}) }
 * All dimensions come from DC.CFG at build time.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var TAU = Math.PI * 2;

  var QUAL = {
    low:    { cloth: 1024, detail: 256, wood: 512,  ball: 512,  seg: [40, 28], aniso: 4,  curve: 40, cue: 1024 },
    medium: { cloth: 2048, detail: 512, wood: 1024, ball: 1024, seg: [64, 48], aniso: 8,  curve: 64, cue: 2048 },
    high:   { cloth: 4096, detail: 512, wood: 2048, ball: 2048, seg: [96, 64], aniso: 16, curve: 96, cue: 2048 }
  };
  function qual(name) { return QUAL[name] || QUAL.medium; }

  // ------------------------------------------------------------------ utils
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function canvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function rgb(hex) { return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]; }
  function css(hex, a) { var c = rgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + (a === undefined ? 1 : a) + ')'; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function smooth(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function lin(hex) { return new THREE.Color(hex).convertSRGBToLinear(); }   // r147: hex colours are not converted for us
  function wrapPi(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }

  function makeNoise(seed) {
    var r = rng(seed), perm = new Uint8Array(512), vals = new Float32Array(256), i, j, t;
    for (i = 0; i < 256; i++) { perm[i] = i; vals[i] = r(); }
    for (i = 255; i > 0; i--) { j = (r() * (i + 1)) | 0; t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (i = 0; i < 256; i++) perm[i + 256] = perm[i];
    function n(x, y, px, py) {   // tileable value noise, periods px/py (powers of two)
      var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
      var x0 = (((xi % px) + px) % px) & 255, x1 = ((x0 + 1) % px) & 255;
      var y0 = (((yi % py) + py) % py) & 255, y1 = ((y0 + 1) % py) & 255;
      var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
      var a = vals[perm[perm[x0] + y0]], b = vals[perm[perm[x1] + y0]], c = vals[perm[perm[x0] + y1]], d = vals[perm[perm[x1] + y1]];
      return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }
    n.fbm = function (x, y, px, py, oct) {
      var s = 0, a = 0.5, tot = 0;
      for (var o = 0; o < oct; o++) { s += a * n(x, y, px, py); tot += a; x *= 2; y *= 2; px *= 2; py *= 2; a *= 0.5; }
      return s / tot;
    };
    return n;
  }

  function tex(c, aniso, srgb, clampT) {
    var t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping; t.wrapT = clampT ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    if (srgb) t.encoding = THREE.sRGBEncoding;
    t.anisotropy = aniso || 8;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    return t;
  }

  function normalCanvas(h, w, hh, strength) {   // tangent-space normal map from a wrapped height field
    var c = canvas(w, hh), ctx = c.getContext('2d'), img = ctx.createImageData(w, hh), d = img.data, x, y, i = 0;
    for (y = 0; y < hh; y++) {
      var yu = ((y + hh - 1) % hh) * w, yd = ((y + 1) % hh) * w, yc = y * w;
      for (x = 0; x < w; x++, i += 4) {
        var dx = (h[yc + (x + 1) % w] - h[yc + (x + w - 1) % w]) * strength;
        var dy = (h[yd + x] - h[yu + x]) * strength;
        var l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
        d[i] = (-dx * l * 0.5 + 0.5) * 255; d[i + 1] = (dy * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); return c;
  }

  // ------------------------------------------------------------------ geometry builder
  function V(x, y, z, nx, ny, nz, u, v) { return { p: [x, y, z], n: [nx, ny, nz], uv: [u || 0, v || 0] }; }
  function GB() { this.p = []; this.n = []; this.u = []; }
  GB.prototype.vert = function (v) { this.p.push(v.p[0], v.p[1], v.p[2]); this.n.push(v.n[0], v.n[1], v.n[2]); this.u.push(v.uv[0], v.uv[1]); };
  GB.prototype.tri = function (a, b, c) {   // winding is chosen to agree with the vertex normals
    var ux = b.p[0] - a.p[0], uy = b.p[1] - a.p[1], uz = b.p[2] - a.p[2];
    var vx = c.p[0] - a.p[0], vy = c.p[1] - a.p[1], vz = c.p[2] - a.p[2];
    var cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    var d = cx * (a.n[0] + b.n[0] + c.n[0]) + cy * (a.n[1] + b.n[1] + c.n[1]) + cz * (a.n[2] + b.n[2] + c.n[2]);
    this.vert(a); if (d < 0) { this.vert(c); this.vert(b); } else { this.vert(b); this.vert(c); }
  };
  GB.prototype.quad = function (a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); };
  GB.prototype.strip = function (r0, r1) { for (var i = 0; i < r0.length - 1; i++) this.quad(r0[i], r0[i + 1], r1[i + 1], r1[i]); };
  GB.prototype.add = function (g, uvScale) {
    var s = g.index ? g.toNonIndexed() : g, P = s.attributes.position.array, N = s.attributes.normal.array;
    var U = s.attributes.uv ? s.attributes.uv.array : null, n = P.length / 3, i, k = uvScale || 1;
    for (i = 0; i < n; i++) {
      this.p.push(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); this.n.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
      this.u.push(U ? U[i * 2] * k : 0, U ? U[i * 2 + 1] * k : 0);
    }
  };
  GB.prototype.build = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  };
  GB.prototype.box = function (cx, cy, cz, sx, sy, sz, uvScale) {
    var b = new THREE.BoxGeometry(sx, sy, sz); b.translate(cx, cy, cz); this.add(b, uvScale);
  };

  // 2D polyline normals: segment normal = sign * (-db, da), averaged at shared points. Duplicate a point for a hard edge.
  function profileNormals(pts, sign) {
    var seg = [], out = [], i;
    for (i = 0; i < pts.length - 1; i++) {
      var da = pts[i + 1][0] - pts[i][0], db = pts[i + 1][1] - pts[i][1], l = Math.hypot(da, db);
      seg.push(l < 1e-9 ? [0, 0] : [-db / l * sign, da / l * sign]);
    }
    for (i = 0; i < pts.length; i++) {
      var a = seg[i - 1] || [0, 0], b = seg[i] || [0, 0], x = a[0] + b[0], y = a[1] + b[1], m = Math.hypot(x, y) || 1;
      out.push([x / m, y / m]);
    }
    return out;
  }
  function arcLengths(pts) { var s = [0]; for (var i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return s; }

  function revolve(gb, prof, seg, sign, make) {
    var nrm = profileNormals(prof, sign), rings = [], k, i;
    for (k = 0; k <= seg; k++) {
      var th = k / seg * TAU, c = Math.cos(th), s = Math.sin(th), ring = [];
      for (i = 0; i < prof.length; i++) ring.push(make(prof[i], nrm[i], c, s, k / seg, i));
      rings.push(ring);
    }
    for (k = 0; k < seg; k++) gb.strip(rings[k], rings[k + 1]);
  }

  // Smooth the normals of a non-indexed geometry across edges flatter than the crease angle.
  function smoothNormals(g, creaseDeg) {
    if (g.index) g = g.toNonIndexed();
    var P = g.attributes.position.array, nf = P.length / 9, fn = new Float32Array(nf * 3), fu = new Float32Array(nf * 3);
    var map = {}, keys = new Array(nf * 3), i, k;
    for (i = 0; i < nf; i++) {
      var o = i * 9, ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2];
      var vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
      var cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx, l = Math.hypot(cx, cy, cz) || 1;
      fu[i * 3] = cx; fu[i * 3 + 1] = cy; fu[i * 3 + 2] = cz; fn[i * 3] = cx / l; fn[i * 3 + 1] = cy / l; fn[i * 3 + 2] = cz / l;
      for (k = 0; k < 3; k++) {
        var key = Math.round(P[o + k * 3] * 2e4) + '_' + Math.round(P[o + k * 3 + 1] * 2e4) + '_' + Math.round(P[o + k * 3 + 2] * 2e4);
        keys[i * 3 + k] = key; (map[key] || (map[key] = [])).push(i);
      }
    }
    var N = new Float32Array(P.length), cosT = Math.cos(creaseDeg * Math.PI / 180);
    for (i = 0; i < nf; i++) for (k = 0; k < 3; k++) {
      var list = map[keys[i * 3 + k]], sx = 0, sy = 0, sz = 0;
      for (var j = 0; j < list.length; j++) {
        var f = list[j] * 3;
        if (fn[f] * fn[i * 3] + fn[f + 1] * fn[i * 3 + 1] + fn[f + 2] * fn[i * 3 + 2] >= cosT) { sx += fu[f]; sy += fu[f + 1]; sz += fu[f + 2]; }
      }
      var m = Math.hypot(sx, sy, sz) || 1, q = (i * 3 + k) * 3;
      N[q] = sx / m; N[q + 1] = sy / m; N[q + 2] = sz / m;
    }
    g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    return g;
  }

  // Rounded rectangle contour in XZ with outward normals: [[x, z, nx, nz, perimeter], ...] (closed: last == first)
  function roundRect(hx, hz, r, seg) {
    var pts = [], corners = [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]], i, k, per = 0;
    for (i = 0; i < 4; i++) for (k = 0; k <= seg; k++) {
      var a = (corners[i][2] + k / seg) * Math.PI / 2, nx = Math.cos(a), nz = Math.sin(a);
      pts.push([corners[i][0] * (hx - r) + nx * r, corners[i][1] * (hz - r) + nz * r, nx, nz, 0]);
    }
    pts.push(pts[0].slice());
    for (i = 1; i < pts.length; i++) { per += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); pts[i][4] = per; }
    return pts;
  }
  // Vertical-ish wall between two rounded rectangles (bottom may be smaller: taper).
  function loft(gb, cx, cz, top, yTop, bot, yBot, uS, vS) {
    var a = top.map(function (p) { return V(cx + p[0], yTop, cz + p[1], p[2], 0, p[3], p[4] * uS, yTop * vS); });
    var b = bot.map(function (p, i) { return V(cx + p[0], yBot, cz + p[1], p[2], 0, p[3], top[i][4] * uS, yBot * vS); });
    gb.strip(a, b);
  }

  // ------------------------------------------------------------------ textures: cloth
  function clothDetail(N, seed) {   // tileable weave: normal map + (r = albedo multiplier, g = roughness)
    var r = rng(seed), noise = makeNoise(seed + 3), PX = 8, T = N / PX, h = new Float32Array(N * N), x, y, i;
    var tw = new Float32Array(T), tf = new Float32Array(T);
    for (i = 0; i < T; i++) { tw[i] = 0.8 + 0.4 * r(); tf[i] = 0.8 + 0.4 * r(); }
    var c = canvas(N, N), ctx = c.getContext('2d'), img = ctx.createImageData(N, N), d = img.data;
    for (y = 0; y < N; y++) for (x = 0; x < N; x++) {
      var tx = x / PX, ty = y / PX, ix = tx | 0, iy = ty | 0, fx = tx - ix - 0.5, fy = ty - iy - 0.5, v;
      if (((ix + iy) & 3) < 2) v = Math.cos(fx * Math.PI) * (0.5 + 0.5 * Math.cos(fy * Math.PI)) * tw[ix];
      else v = Math.cos(fy * Math.PI) * (0.5 + 0.5 * Math.cos(fx * Math.PI)) * tf[iy];
      var fuzz = noise.fbm(x / 4, y / 4, N / 4, N / 4, 2) - 0.5 + (r() - 0.5) * 0.5;
      v = v * 0.8 + fuzz * 0.45;
      h[y * N + x] = v;
      var o = (y * N + x) * 4;
      d[o] = clamp(212 + v * 30 + (r() - 0.5) * 14, 0, 255);      // albedo multiplier
      d[o + 1] = clamp(242 - v * 26, 0, 255);                      // roughness
      d[o + 2] = 0; d[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { normal: normalCanvas(h, N, N, 1.6), rough: c };
  }

  // Unique map over the whole bed: felt colour, mottling, wear, chalk, ball tracks, baked contact shading, foot spot.
  function clothMap(Wd, UX, UZ, CFG, seed) {
    var Hd = Wd / 2, c = canvas(Wd, Hd), ctx = c.getContext('2d'), r = rng(seed), s = Wd / (2 * UX), G = CFG.geometry;
    ctx.fillStyle = css(CFG.COLORS.felt); ctx.fillRect(0, 0, Wd, Hd);
    if (DC.Patterns && CFG.CLOTH && CFG.CLOTH.pattern) DC.Patterns.draw(ctx, Wd, Hd, s, CFG.CLOTH);   // shop cloth pattern (under the wear and mottling)
    function layer(cell, alpha) {
      var w = Math.ceil(Wd / cell) + 2, h = Math.ceil(Hd / cell) + 2, n = canvas(w, h), nx = n.getContext('2d'), id = nx.createImageData(w, h);
      for (var i = 0; i < w * h; i++) { var v = (r() * 255) | 0; id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = v; id.data[i * 4 + 3] = 255; }
      nx.putImageData(id, 0, 0);
      ctx.save(); ctx.globalAlpha = alpha; ctx.globalCompositeOperation = 'overlay'; ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(n, 0, 0, w, h, -cell, -cell, w * cell, h * cell); ctx.restore();
    }
    layer(Wd / 3, 0.045); layer(Wd / 11, 0.035); layer(Wd / 60, 0.05); layer(Wd / 300, 0.09); layer(Wd / 800, 0.10);

    ctx.save(); ctx.setTransform(s, 0, 0, s, Wd / 2, Hd / 2);     // from here on: metres, canvas y = world z
    var hx = CFG.L / 2, hz = CFG.W / 2, i, g;
    // slightly lighter, worn areas: break box and rack
    [[-CFG.L * 0.27, 0, 0.42, 0.035], [CFG.RACK_APEX_X + 0.1, 0, 0.3, 0.04], [0, 0, 0.9, 0.02]].forEach(function (a) {
      g = ctx.createRadialGradient(a[0], a[1], 0, a[0], a[1], a[2]);
      g.addColorStop(0, 'rgba(190,230,200,' + a[3] + ')'); g.addColorStop(1, 'rgba(190,230,200,0)');
      ctx.fillStyle = g; ctx.fillRect(a[0] - a[2], a[1] - a[2], a[2] * 2, a[2] * 2);
    });
    // ball tracks (nap brushed by rolling balls)
    ctx.lineCap = 'round';
    for (i = 0; i < 70; i++) {
      var x0, z0, x1, z1;
      if (i < 16) { x0 = -hx * (0.35 + 0.4 * r()); z0 = (r() - 0.5) * hz * 0.9; x1 = CFG.RACK_APEX_X + (r() - 0.3) * 0.1; z1 = (r() - 0.5) * 0.12; }
      else { x0 = (r() * 2 - 1) * hx * 0.97; z0 = (r() * 2 - 1) * hz * 0.95; var an = r() * TAU, ln = 0.2 + r() * 1.3;
             x1 = clamp(x0 + Math.cos(an) * ln, -hx * 0.98, hx * 0.98); z1 = clamp(z0 + Math.sin(an) * ln, -hz * 0.97, hz * 0.97); }
      ctx.strokeStyle = r() < 0.75 ? 'rgba(200,240,215,' + (0.010 + r() * 0.018) + ')' : 'rgba(0,25,12,' + (0.02 + r() * 0.03) + ')';
      ctx.lineWidth = 0.004 + r() * 0.009; ctx.beginPath(); ctx.moveTo(x0, z0); ctx.lineTo(x1, z1); ctx.stroke();
    }
    // chalk smudges and specks
    for (i = 0; i < 110; i++) {
      var nearRail = r() < 0.45, cx, cz, rad = 0.004 + r() * r() * 0.03;
      if (nearRail) { if (r() < 0.6) { cx = (r() * 2 - 1) * hx; cz = (r() < 0.5 ? -1 : 1) * (hz - 0.01 - r() * 0.09); } else { cx = (r() < 0.5 ? -1 : 1) * (hx - 0.01 - r() * 0.09); cz = (r() * 2 - 1) * hz; } }
      else { cx = (r() * 2 - 1) * hx * 0.95; cz = (r() * 2 - 1) * hz * 0.95; if (r() < 0.4) { cx = -hx * (0.3 + 0.5 * r()); } }
      g = ctx.createRadialGradient(cx, cz, 0, cx, cz, rad); var al = 0.05 + r() * 0.09;
      g.addColorStop(0, 'rgba(150,195,235,' + al + ')'); g.addColorStop(0.5, 'rgba(150,195,235,' + al * 0.45 + ')'); g.addColorStop(1, 'rgba(150,195,235,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cz, rad, rad * (0.5 + r() * 0.5), r() * 3.14, 0, TAU); ctx.fill();
    }
    for (i = 0; i < 260; i++) {
      ctx.fillStyle = 'rgba(190,215,235,' + (0.06 + r() * 0.14) + ')';
      ctx.beginPath(); ctx.arc((r() * 2 - 1) * hx, (r() * 2 - 1) * hz, 0.0007 + r() * 0.0014, 0, TAU); ctx.fill();
    }
    // baked contact shading under the cushion noses and round the pocket drops
    G.cushions.forEach(function (cu) {
      var q0 = 0.04, px = cu.a.x - cu.n.x * CFG.CUSHION_DEPTH, pz = cu.a.z - cu.n.z * CFG.CUSHION_DEPTH;
      g = ctx.createLinearGradient(px, pz, cu.a.x + cu.n.x * q0, cu.a.z + cu.n.z * q0);
      var t0 = CFG.CUSHION_DEPTH / (CFG.CUSHION_DEPTH + q0);
      g.addColorStop(0, 'rgba(0,8,4,0.6)'); g.addColorStop(t0 * 0.75, 'rgba(0,8,4,0.5)'); g.addColorStop(t0, 'rgba(0,8,4,0.26)');
      g.addColorStop(t0 + (1 - t0) * 0.35, 'rgba(0,8,4,0.08)'); g.addColorStop(1, 'rgba(0,8,4,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(cu.backA.x, cu.backA.z); ctx.lineTo(cu.backB.x, cu.backB.z);
      ctx.lineTo(cu.b.x + cu.n.x * q0, cu.b.z + cu.n.z * q0); ctx.lineTo(cu.a.x + cu.n.x * q0, cu.a.z + cu.n.z * q0); ctx.closePath(); ctx.fill();
    });
    G.pockets.forEach(function (p) {
      // (inside the drop circle the texture is the unrolled slate wall: it fades to black with depth)
      var ri = p.r - 0.034, sp = 0.064;
      g = ctx.createRadialGradient(p.x, p.z, ri, p.x, p.z, p.r + 0.03);
      g.addColorStop(0, 'rgba(0,4,2,0.97)'); g.addColorStop(0.016 / sp, 'rgba(0,4,2,0.9)'); g.addColorStop(0.027 / sp, 'rgba(0,6,3,0.6)');
      g.addColorStop(0.034 / sp, 'rgba(0,8,4,0.3)'); g.addColorStop(0.046 / sp, 'rgba(0,8,4,0.1)'); g.addColorStop(1, 'rgba(0,8,4,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(p.x, p.z, p.r + 0.03, 0, TAU); ctx.fill();
    });
    // foot spot sticker (+ a faint worn halo round it)
    g = ctx.createRadialGradient(CFG.RACK_APEX_X, 0, 0.008, CFG.RACK_APEX_X, 0, 0.03);
    g.addColorStop(0, 'rgba(200,235,210,0.10)'); g.addColorStop(1, 'rgba(200,235,210,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(CFG.RACK_APEX_X, 0, 0.03, 0, TAU); ctx.fill();
    ctx.fillStyle = '#0b0c0b'; ctx.beginPath(); ctx.arc(CFG.RACK_APEX_X, 0, 0.0085, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(70,80,74,0.8)'; ctx.lineWidth = 0.0009; ctx.beginPath(); ctx.arc(CFG.RACK_APEX_X, 0, 0.0079, 0, TAU); ctx.stroke();
    ctx.restore();
    // per-pixel fibre grain
    var img = ctx.getImageData(0, 0, Wd, Hd), d = img.data, n = d.length;
    for (i = 0; i < n; i += 4) { var k = 0.9 + r() * 0.2; d[i] = d[i] * k; d[i + 1] = d[i + 1] * k; d[i + 2] = d[i + 2] * k; }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  function clothMaterial(opts) {
    var m = new THREE.MeshPhysicalMaterial({
      color: opts.map ? 0xffffff : opts.color, map: opts.map || null,
      normalMap: opts.detail.normal, roughnessMap: opts.detail.rough, roughness: 1, metalness: 0,
      normalScale: new THREE.Vector2(0.65, 0.65),
      sheen: 0.7, sheenRoughness: 0.5, sheenColor: opts.sheen, envMapIntensity: 0.6
    });
    var rep = new THREE.Vector2(opts.repX, opts.repY);
    m.onBeforeCompile = function (shader) {
      shader.uniforms.uDetail = { value: rep };
      var C = THREE.ShaderChunk;
      shader.fragmentShader = 'uniform vec2 uDetail;\n' + shader.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.rgb *= texture2D( roughnessMap, vUv * uDetail ).r * 1.1;')
        .replace('#include <roughnessmap_fragment>', C.roughnessmap_fragment.split('texture2D( roughnessMap, vUv )').join('texture2D( roughnessMap, vUv * uDetail )'))
        .replace('#include <normal_fragment_maps>', C.normal_fragment_maps.split('texture2D( normalMap, vUv )').join('texture2D( normalMap, vUv * uDetail )'));
    };
    m.customProgramCacheKey = function () { return 'dc-cloth'; };
    return m;
  }

  /* The game bakes ONE environment probe just above the cloth, so its lower hemisphere is green felt. That is right
   * for balls, but the table's own lacquer/metal would mirror "felt" on every face that reflects downwards or
   * outwards (rail sides, cabinet, castings seen from outside). Fade those reflections towards a dark floor instead. */
  function exteriorEnv(mat) {
    mat.onBeforeCompile = function (shader) {
      var chunk = THREE.ShaderChunk.envmap_physical_pars_fragment
        .replace('vec4 envMapColor = textureCubeUV( envMap, worldNormal, 1.0 );\n\t\t\treturn PI * envMapColor.rgb * envMapIntensity;',
                 'vec4 envMapColor = textureCubeUV( envMap, normalize( worldNormal + vec3( 0.0, 0.85, 0.0 ) ), 1.0 );\n\t\t\treturn PI * envMapColor.rgb * envMapIntensity * mix( 0.3, 1.0, smoothstep( -0.2, 0.7, worldNormal.y ) );')
        .replace('return envMapColor.rgb * envMapIntensity;', 'return envMapColor.rgb * envMapIntensity * mix( 0.012, 1.0, smoothstep( -0.16, 0.12, reflectVec.y ) );');
      shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', chunk);
    };
    mat.customProgramCacheKey = function () { return 'dc-exterior'; };
    return mat;
  }

  // ------------------------------------------------------------------ textures: wood, metal
  /* table frame finishes (DC.SKIN.frame): wood palette dark/mid/light, grain contrast, metal trim colour + roughness scale */
  var FRAMES = {
    classic: { pal: [[20, 8, 5], [66, 27, 13], [118, 58, 27]], metal: 0xc6c4bf, mRough: 1 },
    oak:     { pal: [[118, 82, 44], [176, 134, 84], [218, 184, 136]], grain: 0.85, metal: 0xc9a04e, mRough: 0.85 },        // pale oak, brass
    ebony:   { pal: [[5, 4, 4], [17, 13, 11], [44, 33, 27]], grain: 0.9, metal: 0xdfe1e5, mRough: 0.6 },                 // ebony, silver
    ivory:   { pal: [[214, 207, 192], [236, 231, 220], [247, 244, 236]], grain: 0.06, rough: 0.35, metal: 0xf2f3f6, mRough: 0.75, nScale: 0.05 },   // white lacquer, chrome
    steel:   { pal: [[20, 8, 5], [66, 27, 13], [118, 58, 27]], steel: true, metal: 0x34363a, mRough: 1.1 },                // brushed steel, black legs
    gold:    { pal: [[5, 4, 4], [17, 13, 11], [44, 33, 27]], grain: 0.9, metal: 0xe8b84a, mRough: 0.7, inlay: true }       // ebony with gold inlay
  };
  function woodTextures(Wd, seed, F) {   // F = FRAMES[id] (palette, grain contrast)
    F = F || FRAMES.classic;
    var Hd = Wd / 2, n = makeNoise(seed), n2 = makeNoise(seed + 11), c = canvas(Wd, Hd), ctx = c.getContext('2d');
    var img = ctx.createImageData(Wd, Hd), d = img.data, rc = canvas(Wd, Hd), rx = rc.getContext('2d'), rimg = rx.createImageData(Wd, Hd), rd = rimg.data;
    var h = new Float32Array(Wd * Hd), x, y, o = 0, K = F.grain === undefined ? 1 : F.grain;
    var A = F.pal[0], B = F.pal[1], Cc = F.pal[2];
    for (y = 0; y < Hd; y++) for (x = 0; x < Wd; x++, o += 4) {
      var u = x / Wd, v = y / Hd;
      var warp = n.fbm(u * 2, v * 4, 2, 4, 3);
      var ribbon = 0.5 + 0.5 * Math.sin((v * 5 + warp * 1.6) * TAU);
      var ring = 0.5 + 0.5 * Math.sin((v * 34 + warp * 7 + n.fbm(u * 4, v * 32, 4, 32, 2) * 1.2) * TAU); ring *= ring;
      var streak = n.fbm(u * 8, v * 128, 8, 128, 3);
      var pv = n2(u * 64, v * 512, 64, 512), pore = pv > 0.78 ? (pv - 0.78) / 0.22 : 0;
      var fig = n.fbm(u * 2 + 7, v * 2, 2, 2, 2);
      var sh = (0.16 + 0.17 * ribbon + 0.15 * ring + 0.40 * streak) * (0.82 + 0.36 * fig) - pore * 0.2;
      sh = clamp(0.5 + (sh - 0.5) * K, 0, 1);
      var k = sh < 0.5 ? sh * 2 : (sh - 0.5) * 2, P = sh < 0.5 ? A : B, Qc = sh < 0.5 ? B : Cc;
      d[o] = P[0] + (Qc[0] - P[0]) * k; d[o + 1] = P[1] + (Qc[1] - P[1]) * k; d[o + 2] = P[2] + (Qc[2] - P[2]) * k; d[o + 3] = 255;
      var rough = (0.30 + 0.34 * pore + 0.10 * (1 - ring) + 0.08 * streak) * (F.rough || 1);
      rd[o] = 0; rd[o + 1] = clamp(rough, 0, 1) * 255; rd[o + 2] = 0; rd[o + 3] = 255;
      h[y * Wd + x] = (-pore * 1.0 + streak * 0.5 + ring * 0.15) * K;
    }
    ctx.putImageData(img, 0, 0); rx.putImageData(rimg, 0, 0);
    return { map: c, rough: rc, normal: normalCanvas(h, Wd, Hd, 1.3) };
  }

  function brushedCanvas(N, seed) {   // g = roughness of finely brushed metal (hairlines along u)
    var n = makeNoise(seed), r = rng(seed), c = canvas(N, N), ctx = c.getContext('2d'), img = ctx.createImageData(N, N), d = img.data, x, y, o = 0;
    for (y = 0; y < N; y++) {
      var row = r();
      for (x = 0; x < N; x++, o += 4) {
        var v = row * 0.55 + n(x / N * 8, y / 2, 8, N / 2) * 0.3 + r() * 0.15;
        d[o] = 0; d[o + 1] = clamp(0.25 + v * 0.17, 0, 1) * 255; d[o + 2] = 255; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0); return c;
  }

  // ------------------------------------------------------------------ pocket plan curves
  var LINER_T = 0.010, LINER_EXT = 0.010, CAP_MARGIN = 0.036;
  function pocketCurves(p, CFG, seg) {
    var backs = [], G = CFG.geometry;
    G.cushions.forEach(function (c) {
      var dx = c.backB.x - c.backA.x, dz = c.backB.z - c.backA.z, l = Math.hypot(dx, dz); dx /= l; dz /= l;
      backs.push({ x: c.backA.x, z: c.backA.z, ex: dx, ez: dz }, { x: c.backB.x, z: c.backB.z, ex: -dx, ez: -dz });
    });
    backs.sort(function (a, b) { return Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z); });
    var sgx = p.kind === 'corner' ? Math.sign(p.x) : 0, sgz = Math.sign(p.z), phiOut = Math.atan2(sgz, sgx);
    var ends = [backs[0], backs[1]].map(function (b) {
      var ex = b.x + b.ex * LINER_EXT, ez = b.z + b.ez * LINER_EXT;
      return { d: wrapPi(Math.atan2(b.z - p.z, b.x - p.x) - phiOut), rho: Math.hypot(b.x - p.x, b.z - p.z),
               dE: wrapPi(Math.atan2(ez - p.z, ex - p.x) - phiOut), rhoE: Math.hypot(ex - p.x, ez - p.z) };
    });
    ends.sort(function (a, b) { return a.d - b.d; });
    var inner = [], outer = [], rhoFar = p.r + 0.003, beta = 0.95, j;
    function curve(d0, d1, r0, r1, far, tau) {
      var d = d0 + (d1 - d0) * tau, k0 = smooth((d - d0) / beta), k1 = smooth((d1 - d) / beta);
      var rho = far + (r0 - far) * (1 - k0) + (r1 - far) * (1 - k1);
      return [p.x + rho * Math.cos(phiOut + d), p.z + rho * Math.sin(phiOut + d)];
    }
    for (j = 0; j <= seg; j++) {
      inner.push(curve(ends[0].d, ends[1].d, ends[0].rho, ends[1].rho, rhoFar, j / seg));
      outer.push(curve(ends[0].dE, ends[1].dE, ends[0].rhoE, ends[1].rhoE, rhoFar + LINER_T, j / seg));
    }
    return { inner: inner, outer: outer, sgx: sgx, sgz: sgz };
  }

  // ================================================================== TABLE
  function buildTable(opts) {
    opts = opts || {};
    var CFG = DC.CFG, G = CFG.geometry, q = qual(opts.quality), SEG = q.curve;
    var S = CFG.SURFACE_Y, D = CFG.CUSHION_DEPTH, H = CFG.RAIL_TOP_H, hN = CFG.CUSHION_NOSE_H, RW = CFG.RAIL_WIDTH;
    var hx = CFG.L / 2, hz = CFG.W / 2, OX = CFG.OUTER_HALF_X, OZ = CFG.OUTER_HALF_Z, RLx = hx + D, RLz = hz + D;
    var EX = OX - 0.03, EZ = OZ - 0.03, UX = Math.max(EX, 2 * EZ), UZ = UX / 2;
    var group = new THREE.Group(); group.name = 'table';
    function bedUV(x, z) { return [(x + UX) / (2 * UX), 1 - (z + UZ) / (2 * UZ)]; }

    // ---------------- materials
    var felt = lin(CFG.COLORS.felt);
    var detail = clothDetail(q.detail, 41);
    var detailTex = { normal: tex(detail.normal, q.aniso, false), rough: tex(detail.rough, q.aniso, false) };
    var TILE = 0.0512;                                  // metres covered by one weave tile (0.8 mm thread pitch)
    var sheenCol = felt.clone().lerp(new THREE.Color(0xffffff), 0.10);
    var bedMap = tex(clothMap(q.cloth, UX, UZ, CFG, 9), q.aniso, true);
    var clothBed = clothMaterial({ map: bedMap, detail: detailTex, sheen: sheenCol, repX: 2 * UX / TILE, repY: 2 * UZ / TILE });
    var clothCush = clothMaterial({ color: felt.clone().multiplyScalar(0.96), detail: detailTex, sheen: sheenCol, repX: 2 * UX / TILE, repY: 2 * UZ / TILE });

    var FR = FRAMES[DC.SKIN && DC.SKIN.frame] || FRAMES.classic, woodMat, woodSatin, legMat;
    var brushed = tex(brushedCanvas(256, 17), q.aniso, false);
    var metalMat = new THREE.MeshStandardMaterial({ color: lin(FR.metal), metalness: 1, roughness: FR.mRough, roughnessMap: brushed });
    if (FR.steel) {   // brushed stainless rails and apron (hairlines run along the rails), powder-coated black legs
      var steelR = tex(brushedCanvas(Math.min(1024, q.wood / 2), 29), q.aniso, false);
      woodMat = new THREE.MeshStandardMaterial({ color: lin(0xc4c7cb), metalness: 0.82, roughness: 1.3, roughnessMap: steelR });
      woodSatin = new THREE.MeshStandardMaterial({ color: lin(0xb4b7bb), metalness: 0.8, roughness: 1.5, roughnessMap: steelR });
      legMat = new THREE.MeshStandardMaterial({ color: lin(0x121213), metalness: 0.2, roughness: 0.55 });
    } else {
      var wt = woodTextures(q.wood, 5, FR), nS = FR.nScale === undefined ? 1 : FR.nScale;
      var woodMap = tex(wt.map, q.aniso, true), woodN = tex(wt.normal, q.aniso, false), woodR = tex(wt.rough, q.aniso, false);
      woodMat = new THREE.MeshPhysicalMaterial({ map: woodMap, normalMap: woodN, roughnessMap: woodR, roughness: 1, metalness: 0,
        normalScale: new THREE.Vector2(0.3 * nS, 0.3 * nS), clearcoat: 1, clearcoatRoughness: 0.06 });
      woodSatin = new THREE.MeshStandardMaterial({ map: woodMap, normalMap: woodN, roughnessMap: woodR, roughness: FR.rough ? 0.6 : 1.5, metalness: 0,
        normalScale: new THREE.Vector2(0.5 * nS, 0.5 * nS) });
      legMat = woodSatin;
    }
    var inlayMat = FR.inlay ? metalMat.clone() : null;
    if (inlayMat) { inlayMat.roughness = 0.42; inlayMat.metalness = 0.55; inlayMat.roughnessMap = null; inlayMat.emissive = lin(0x8a6418); inlayMat.emissiveIntensity = 0.55; inlayMat.polygonOffset = true; inlayMat.polygonOffsetFactor = -2; inlayMat.polygonOffsetUnits = -2; exteriorEnv(inlayMat); }
    exteriorEnv(woodMat); exteriorEnv(woodSatin); exteriorEnv(metalMat); if (legMat !== woodSatin) exteriorEnv(legMat);
    var rubberMat = new THREE.MeshStandardMaterial({ color: lin(0x1b1b1c), roughness: 0.62, metalness: 0 });
    var pitMat = new THREE.MeshStandardMaterial({ color: lin(0x0c0c0c), roughness: 0.95, metalness: 0 });
    var pearlMat = new THREE.MeshPhysicalMaterial({ color: 0xf3efe4, roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
      iridescence: 1, iridescenceIOR: 1.7, iridescenceThicknessRange: [180, 520], polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });

    var gCloth = new GB(), gCush = new GB(), gWood = new GB(), gSatin = new GB(), gMetal = new GB(), gRubber = new GB(), gPit = new GB(), gPearl = new GB();
    var gLeg = new GB(), gInlay = new GB();

    // ---------------- bed: cloth over slate with open pocket holes
    var FIL = 0.004, SLATE = 0.030, k, i, j;
    var shape = new THREE.Shape([new THREE.Vector2(-EX, -EZ), new THREE.Vector2(EX, -EZ), new THREE.Vector2(EX, EZ), new THREE.Vector2(-EX, EZ)]);
    G.pockets.forEach(function (p) {
      var pts = [];
      for (k = 0; k < SEG; k++) { var a = k / SEG * TAU; pts.push(new THREE.Vector2(p.x + p.r * Math.cos(a), p.z + p.r * Math.sin(a))); }
      shape.holes.push(new THREE.Path(pts));
    });
    var sg = new THREE.ShapeGeometry(shape, 1).toNonIndexed(), sp = sg.attributes.position.array;
    for (i = 0; i < sp.length; i += 9) {
      var tri = [0, 3, 6].map(function (o2) { var x = sp[i + o2], z = sp[i + o2 + 1], uv = bedUV(x, z); return V(x, S, z, 0, 1, 0, uv[0], uv[1]); });
      gCloth.tri(tri[0], tri[1], tri[2]);
    }
    G.pockets.forEach(function (p) {
      // cloth rolled over the slate edge, then the slate wall
      var prof = [], NA = 5;
      for (k = 0; k <= NA; k++) { var a = k / NA * Math.PI / 2; prof.push([S - FIL + FIL * Math.cos(a), p.r - FIL * Math.sin(a)]); }
      prof.push([S - SLATE, p.r - FIL]);
      var arc = arcLengths(prof);
      revolve(gCloth, prof, SEG, 1, function (pt, nr, c, s, u, idx) {
        var uv = bedUV(p.x + (p.r - arc[idx]) * c, p.z + (p.r - arc[idx]) * s);
        return V(p.x + pt[1] * c, pt[0], p.z + pt[1] * s, nr[1] * c, nr[0], nr[1] * s, uv[0], uv[1]);
      });
      // black bucket below the slate
      var R2 = p.r + 0.012, bp = [[S - SLATE + 0.0005, p.r - FIL], [S - SLATE - 0.004, R2], [S - 0.150, R2], [S - 0.168, R2 * 0.8], [S - 0.178, R2 * 0.45], [S - 0.181, 0.0005]];
      revolve(gPit, bp, Math.max(24, SEG / 2 | 0), 1, function (pt, nr, c, s, u, idx) {
        return V(p.x + pt[1] * c, pt[0], p.z + pt[1] * s, nr[1] * c, nr[0], nr[1] * s, u, idx / 5);
      });
    });

    // ---------------- cushions (K-66 style profile, exact plan outline backA -> a -> b -> backB)
    var cprof = [[D, H - 0.0032], [D - 0.004, H - 0.0012]], RN = 0.0032, cyN = hN - 0.0012;
    cprof.push([D * 0.5, (H - 0.0012 + cyN + RN) / 2 + 0.0002]);
    for (k = 0; k <= 6; k++) { var ps = (90 + k * 20) * Math.PI / 180; cprof.push([RN + RN * Math.cos(ps), cyN + RN * Math.sin(ps)]); }
    var lastN = cprof[cprof.length - 1]; cprof.push([lastN[0] + lastN[1] / Math.tan(Math.PI / 3), 0]);
    var cnrm = profileNormals(cprof, -1), carc = arcLengths(cprof);
    G.cushions.forEach(function (c, ci) {
      var len = Math.hypot(c.b.x - c.a.x, c.b.z - c.a.z), tx = c.t.x, tz = c.t.z, nx = c.n.x, nz = c.n.z;
      var extA = (c.a.x - c.backA.x) * tx + (c.a.z - c.backA.z) * tz, extB = (c.backB.x - c.b.x) * tx + (c.backB.z - c.b.z) * tz;
      function pos(e, u) { var s = e ? len + extB * u / D : -extA * u / D; return [c.a.x + tx * s - nx * u, c.a.z + tz * s - nz * u, s]; }
      var rings = [0, 1].map(function (e) {
        return cprof.map(function (pt, idx) {
          var P = pos(e, pt[0]);
          return V(P[0], S + pt[1], P[1], -nx * cnrm[idx][0], cnrm[idx][1], -nz * cnrm[idx][0], (P[2] + ci * 0.37) / (2 * UX), carc[idx] / (2 * UZ));
        });
      });
      gCush.strip(rings[0], rings[1]);
      // pocket facings (flat, in the vertical plane of the physics jaw segment)
      [0, 1].forEach(function (e) {
        var tip = e ? c.b : c.a, back = e ? c.backB : c.backA, fx = back.x - tip.x, fz = back.z - tip.z, fl = Math.hypot(fx, fz); fx /= fl; fz /= fl;
        var px = fz, pz = -fx, sgn = (px * tx + pz * tz) * (e ? 1 : -1) > 0 ? 1 : -1; px *= sgn; pz *= sgn;
        var ring = cprof.map(function (pt) { var P = pos(e, pt[0]); return V(P[0], S + pt[1], P[1], px, 0, pz, pt[0] / D * fl / (2 * UX), pt[1] / (2 * UZ)); });
        var bb = pos(e, D), BB = V(bb[0], S + 0.0004, bb[1], px, 0, pz, fl / (2 * UX), 0);
        for (var m = 0; m < ring.length - 1; m++) gCush.tri(BB, ring[m], ring[m + 1]);
      });
      // closed underside + back so the solid casts clean shadows
      var u0 = cprof[cprof.length - 1][0], yb = S + 0.0004;
      var b0 = pos(0, u0), b1 = pos(1, u0), b2 = pos(1, D), b3 = pos(0, D);
      gCush.quad(V(b0[0], yb, b0[1], 0, -1, 0), V(b1[0], yb, b1[1], 0, -1, 0), V(b2[0], yb, b2[1], 0, -1, 0), V(b3[0], yb, b3[1], 0, -1, 0));
      gCush.quad(V(b3[0], yb, b3[1], -nx, 0, -nz), V(b2[0], yb, b2[1], -nx, 0, -nz), V(b2[0], S + cprof[0][1], b2[1], -nx, 0, -nz), V(b3[0], S + cprof[0][1], b3[1], -nx, 0, -nz));
    });

    // ---------------- pocket liners + metal castings
    var CAPTOP = H + 0.003, CAPBOT = -0.050, LIP = 0.0025, RC = 0.10, BV = 0.0026;
    var OXo = OX + LIP, OZo = OZ + LIP, XC = 0, ZC = 0, XS = 0;
    var lprof = [[0, -0.034], [0, H - 0.0045], [0.10, H - 0.0016], [0.26, H + 0.0006], [0.74, H + 0.0006], [1, H - 0.0008]];
    var lnrm = profileNormals(lprof.map(function (pt) { return [pt[0] * LINER_T, pt[1]]; }), 1);
    function extrudeCap(pts) {
      var sh = new THREE.Shape(pts.map(function (pt) { return new THREE.Vector2(pt[0], -pt[1]); }));
      var total = CAPTOP - CAPBOT;
      var eg = new THREE.ExtrudeGeometry(sh, { depth: total - 2 * BV, steps: 1, bevelEnabled: true, bevelThickness: BV, bevelSize: BV, bevelOffset: -BV, bevelSegments: 3, curveSegments: 1 });
      eg.rotateX(-Math.PI / 2); eg.translate(0, S + CAPBOT + BV, 0);
      gMetal.add(smoothNormals(eg, 38), 5);
    }
    var curves = G.pockets.map(function (p) { return pocketCurves(p, CFG, SEG); });
    G.pockets.forEach(function (p, pi) {
      var cv = curves[pi], rings = [];
      for (j = 0; j < cv.inner.length; j++) {
        var I = cv.inner[j], O = cv.outer[j], wx = O[0] - I[0], wz = O[1] - I[1], wl = Math.hypot(wx, wz); wx /= wl; wz /= wl;
        rings.push(lprof.map(function (pt, idx) {
          return V(I[0] + wx * wl * pt[0], S + pt[1], I[1] + wz * wl * pt[0], wx * lnrm[idx][0], lnrm[idx][1], wz * lnrm[idx][0], j / 8, idx / 5);
        }));
      }
      for (j = 0; j < rings.length - 1; j++) gRubber.strip(rings[j], rings[j + 1]);
      [rings[0], rings[rings.length - 1]].forEach(function (rg, e) {   // end caps against the cushion backs
        var o2 = cv.inner[e ? cv.inner.length - 2 : 1], o1 = cv.inner[e ? cv.inner.length - 1 : 0], ex = o1[0] - o2[0], ez = o1[1] - o2[1], el = Math.hypot(ex, ez) || 1;
        var capRing = rg.map(function (v) { return V(v.p[0], v.p[1], v.p[2], ex / el, 0, ez / el); });
        var base = V(rg[rg.length - 1].p[0], S - 0.034, rg[rg.length - 1].p[2], ex / el, 0, ez / el);
        for (var m = 0; m < capRing.length - 1; m++) gRubber.tri(base, capRing[m], capRing[m + 1]);
      });

      var o = cv.outer.slice(), pts = [];
      if (p.kind === 'corner') {
        var sx = cv.sgx, sz = cv.sgz;
        if (Math.abs(Math.abs(o[0][1]) - RLz) > 1e-4) o.reverse();          // o[0] on the long rail line
        XC = Math.abs(o[0][0]) - CAP_MARGIN; ZC = Math.abs(o[o.length - 1][1]) - CAP_MARGIN;
        pts.push([sx * XC, sz * (RLz - 0.0007)]); pts = pts.concat(o);
        pts.push([sx * (RLx - 0.0007), sz * ZC], [sx * OXo, sz * ZC]);
        for (k = 0; k <= 14; k++) { var a = k / 14 * Math.PI / 2; pts.push([sx * (OXo - RC + RC * Math.cos(a)), sz * (OZo - RC + RC * Math.sin(a))]); }
        pts.push([sx * XC, sz * OZo]);
      } else {
        var s2 = cv.sgz;
        if (o[0][0] > o[o.length - 1][0]) o.reverse();
        XS = Math.abs(o[0][0]) + CAP_MARGIN;
        pts.push([-XS, s2 * (RLz - 0.0007)]); pts = pts.concat(o);
        pts.push([XS, s2 * (RLz - 0.0007)], [XS, s2 * OZo], [-XS, s2 * OZo]);
      }
      extrudeCap(pts);
    });

    // ---------------- hardwood rails (6 pieces between the castings)
    var RO = 0.015, rprof = [[0, H - 0.016], [0, H - 0.0022], [0.0007, H - 0.0007], [0.0024, H]];
    for (k = 0; k <= 6; k++) { var ra = (90 - k * 15) * Math.PI / 180; rprof.push([RW - RO + RO * Math.cos(ra), H - RO + RO * Math.sin(ra)]); }
    rprof.push([RW, -0.044], [RW - 0.004, -0.048]);
    var rnrm = profileNormals(rprof, 1), rarc = arcLengths(rprof), OV = 0.004;
    function rail(px, pz, dx, dz, ox, oz, len, uoff) {
      var rings = [0, 1].map(function (e) {
        return rprof.map(function (pt, idx) {
          var s = e * len;
          return V(px + dx * s + ox * pt[0], S + pt[1], pz + dz * s + oz * pt[0], ox * rnrm[idx][0], rnrm[idx][1], oz * rnrm[idx][0], (s + uoff) / 0.95, rarc[idx] / 0.36 + uoff * 0.61);
        });
      });
      gWood.strip(rings[0], rings[1]);
      var yb = S - 0.048, w1 = RW - 0.004;   // closed underside (shadow caster)
      gWood.quad(V(px, yb, pz, 0, -1, 0), V(px + dx * len, yb, pz + dz * len, 0, -1, 0), V(px + dx * len + ox * w1, yb, pz + dz * len + oz * w1, 0, -1, 0), V(px + ox * w1, yb, pz + oz * w1, 0, -1, 0));
      if (FR.inlay) [0.0075, RW - RO - 0.004].forEach(function (a) {   // two gold inlay lines along the rail top
        var s0 = 0.014, s1 = len - 0.014, b = a + 0.0024, yI = S + H + 0.0002;
        gInlay.quad(V(px + dx * s0 + ox * a, yI, pz + dz * s0 + oz * a, 0, 1, 0, 0, 0), V(px + dx * s1 + ox * a, yI, pz + dz * s1 + oz * a, 0, 1, 0, 1, 0),
                    V(px + dx * s1 + ox * b, yI, pz + dz * s1 + oz * b, 0, 1, 0, 1, 1), V(px + dx * s0 + ox * b, yI, pz + dz * s0 + oz * b, 0, 1, 0, 0, 1));
      });
    }
    [-1, 1].forEach(function (sz, a) {
      [-1, 1].forEach(function (sx, b) { rail(sx * (XS - OV), sz * RLz, sx, 0, 0, sz, XC - XS + 2 * OV, 0.13 + a * 0.9 + b * 1.7); });
    });
    [-1, 1].forEach(function (sx, a) { rail(sx * RLx, -ZC - OV, 0, 1, sx, 0, 2 * ZC + 2 * OV, 3.1 + a * 1.3); });

    // ---------------- mother-of-pearl diamond sights
    var wD = (RW - RO) / 2 + 0.002, yD = S + H + 0.0004, DA = 0.0135, DB = 0.0068;
    function diamond(x, z, ax, az) {   // long axis along (ax, az)
      var bx = -az, bz = ax;
      gPearl.quad(V(x - ax * DA, yD, z - az * DA, 0, 1, 0, 0, 0.5), V(x + bx * DB, yD, z + bz * DB, 0, 1, 0, 0.5, 1),
                  V(x + ax * DA, yD, z + az * DA, 0, 1, 0, 1, 0.5), V(x - bx * DB, yD, z - bz * DB, 0, 1, 0, 0.5, 0));
    }
    for (i = 1; i <= 3; i++) [-1, 1].forEach(function (sx) { [-1, 1].forEach(function (sz) { diamond(sx * i * CFG.L / 8, sz * (RLz + wD), 1, 0); }); });
    for (i = -1; i <= 1; i++) [-1, 1].forEach(function (sx) { diamond(sx * (RLx + wD), i * CFG.W / 4, 0, 1); });

    // ---------------- cabinet, legs, feet, coin-op details
    var CIN = 0.016, yCabTop = S - 0.046, yCabBot = 0.47, cabR = RC - CIN, cHX = OX - CIN, cHZ = OZ - CIN;
    var top = roundRect(cHX, cHZ, cabR, 10);
    loft(gSatin, 0, 0, top, yCabTop, top, yCabBot, 1 / 0.95, 1 / 0.36);
    gSatin.quad(V(-cHX + 0.03, yCabBot, -cHZ + 0.03, 0, -1, 0), V(cHX - 0.03, yCabBot, -cHZ + 0.03, 0, -1, 0, 2, 0), V(cHX - 0.03, yCabBot, cHZ - 0.03, 0, -1, 0, 2, 1), V(-cHX + 0.03, yCabBot, cHZ - 0.03, 0, -1, 0, 0, 1));
    var kick = roundRect(cHX - 0.012, cHZ - 0.012, cabR - 0.012, 10);    // dark plinth strip under the cabinet
    loft(gRubber, 0, 0, kick, yCabBot + 0.002, kick, yCabBot - 0.03, 1, 1);
    gRubber.quad(V(-cHX, yCabBot - 0.03, -cHZ + 0.05, 0, -1, 0), V(cHX, yCabBot - 0.03, -cHZ + 0.05, 0, -1, 0), V(cHX, yCabBot - 0.03, cHZ - 0.05, 0, -1, 0), V(-cHX, yCabBot - 0.03, cHZ - 0.05, 0, -1, 0));
    var trim = roundRect(cHX + 0.0025, cHZ + 0.0025, cabR + 0.0025, 10);  // thin metal trim band at the cabinet foot
    loft(gMetal, 0, 0, trim, yCabBot + 0.022, trim, yCabBot + 0.002, 5, 5);
    gMetal.strip(trim.map(function (p) { return V(p[0], yCabBot + 0.022, p[1], 0, 1, 0); }), top.map(function (p) { return V(p[0], yCabBot + 0.022, p[1], 0, 1, 0); }));
    var legT = roundRect(0.078, 0.078, 0.014, 4), legB = roundRect(0.058, 0.058, 0.011, 4), footTop = 0.05;
    [-1, 1].forEach(function (sx) {
      [-1, 1].forEach(function (sz) {
        var lx = sx * (OX - 0.235), lz = sz * (OZ - 0.185);
        loft(gLeg, lx, lz, legT, yCabBot - 0.03, legB, footTop, 1 / 0.95, 1 / 0.36);
        gLeg.quad(V(lx - 0.058, footTop, lz - 0.058, 0, -1, 0), V(lx + 0.058, footTop, lz - 0.058, 0, -1, 0), V(lx + 0.058, footTop, lz + 0.058, 0, -1, 0), V(lx - 0.058, footTop, lz + 0.058, 0, -1, 0));
        var fp = [[0.064, 0.013], [0.032, 0.013], [0.032, 0.013], [0.025, 0.034], [0.015, 0.048], [0.015, 0.048], [0.003, 0.051], [0.0, 0.048]];
        revolve(gMetal, fp, 28, -1, function (pt, nr, c, s, u, idx) {   // levelling foot standing on y = 0
          return V(lx + pt[1] * c, pt[0], lz + pt[1] * s, nr[1] * c, nr[0], nr[1] * s, u * 2, idx / 4);
        });
      });
    });
    if (FR.inlay) [yCabTop - 0.024, yCabBot + 0.05].forEach(function (y) {   // gold inlay bands around the apron
      var band = roundRect(cHX + 0.0006, cHZ + 0.0006, cabR + 0.0006, 10);
      loft(gInlay, 0, 0, band, y + 0.0016, band, y - 0.0016, 1, 1);
    });
    // ball-return window (foot end) and coin mechanism (long side)
    var fx = cHX, wy = yCabTop - 0.13;
    gMetal.box(fx + 0.004, wy, 0, 0.012, 0.13, 0.52, 5);
    gRubber.box(fx + 0.0065, wy, 0, 0.012, 0.094, 0.47);
    gMetal.box(fx + 0.012, wy - 0.052, 0, 0.022, 0.012, 0.47, 5);
    var mz = -cHZ, mx = -0.42, my = yCabTop - 0.12;
    gMetal.box(mx, my, mz - 0.004, 0.17, 0.15, 0.012, 5);
    gRubber.box(mx, my + 0.03, mz - 0.0075, 0.12, 0.03, 0.010);
    gMetal.box(mx, my - 0.03, mz - 0.03, 0.11, 0.022, 0.05, 5);
    gRubber.box(mx, my - 0.03, mz - 0.056, 0.085, 0.03, 0.008);

    // ---------------- meshes
    function mesh(gb, mat, name, cast, recv) {
      var m = new THREE.Mesh(gb.build(), mat); m.name = name; m.castShadow = cast; m.receiveShadow = recv; group.add(m); return m;
    }
    var meshes = {
      bed: mesh(gCloth, clothBed, 'bed', false, true),
      cushions: mesh(gCush, clothCush, 'cushions', true, true),
      rails: mesh(gWood, woodMat, 'rails', true, true),
      body: mesh(gSatin, woodSatin, 'cabinet', true, true),
      legs: mesh(gLeg, legMat, 'legs', true, true),
      metal: mesh(gMetal, metalMat, 'castings', true, true),
      rubber: mesh(gRubber, rubberMat, 'liners', true, true),
      pits: mesh(gPit, pitMat, 'pocketBuckets', false, true),
      sights: mesh(gPearl, pearlMat, 'sights', false, true)
    };
    if (FR.inlay) meshes.inlay = mesh(gInlay, inlayMat, 'inlay', false, true);

    // ---------------- pocket markers (arcade: neon halo rings, glowing pocket, cloth glow, bobbing chevrons)
    var chevShape = new THREE.Shape([[-0.058, 0.05], [0, 0], [0.058, 0.05], [0.058, 0.086], [0, 0.036], [-0.058, 0.086]].map(function (p) { return new THREE.Vector2(p[0], p[1]); }));
    var cg = new THREE.ExtrudeGeometry(chevShape, { depth: 0.016, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 1, curveSegments: 1 });
    cg.translate(0, 0, -0.008);
    var cgb = new GB(); cgb.add(cg); var cg2 = cg.clone(); cg2.translate(0, 0.068, 0); cgb.add(cg2);
    var cg3 = cg.clone(); cg3.rotateY(Math.PI / 2); cgb.add(cg3); var cg4 = cg2.clone(); cg4.rotateY(Math.PI / 2); cgb.add(cg4);   // crossed: reads from every side
    var chevGeom = cgb.build();
    var GLOW_R = 0.30, gc = canvas(128, 128), gx = gc.getContext('2d'), gg = gx.createRadialGradient(64, 64, 64 * 0.23, 64, 64, 64);
    gg.addColorStop(0, 'rgba(255,255,255,1)'); gg.addColorStop(0.2, 'rgba(255,255,255,0.45)'); gg.addColorStop(0.55, 'rgba(255,255,255,0.12)'); gg.addColorStop(1, 'rgba(255,255,255,0)');
    gx.fillStyle = gg; gx.fillRect(0, 0, 128, 128);
    gx.globalCompositeOperation = 'destination-out'; gx.beginPath(); gx.arc(64, 64, 64 * 0.23, 0, TAU); gx.fill();
    var glowTex = new THREE.CanvasTexture(gc);
    var glowGeoms = G.pockets.map(function (p) {   // cloth-level quad clipped to the bed so it never floats outside the table
      var x0 = clamp(p.x - GLOW_R, -RLx, RLx), x1 = clamp(p.x + GLOW_R, -RLx, RLx), z0 = clamp(p.z - GLOW_R, -RLz, RLz), z1 = clamp(p.z + GLOW_R, -RLz, RLz), gb = new GB();
      function gv(x, z) { return V(x, 0, z, 0, 1, 0, ((x - p.x) / GLOW_R + 1) / 2, ((z - p.z) / GLOW_R + 1) / 2); }
      gb.quad(gv(x0, z0), gv(x1, z0), gv(x1, z1), gv(x0, z1));
      return gb.build();
    });
    var ringGeom = new THREE.TorusGeometry(1, 0.055, 10, 72), ring2Geom = new THREE.TorusGeometry(1, 0.036, 8, 72);
    var tubeGeom = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true), discGeom = new THREE.CircleGeometry(1, 40);
    var hc = canvas(64, 64), hcx = hc.getContext('2d'), hg = hcx.createRadialGradient(32, 32, 0, 32, 32, 32);
    hg.addColorStop(0, 'rgba(255,255,255,0.9)'); hg.addColorStop(0.35, 'rgba(255,255,255,0.3)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    hcx.fillStyle = hg; hcx.fillRect(0, 0, 64, 64);
    var haloTex = new THREE.CanvasTexture(hc);
    function glowMatFor(col, k) { return new THREE.MeshStandardMaterial({ color: 0x000000, emissive: col, emissiveIntensity: k, roughness: 1, metalness: 0, envMapIntensity: 0 }); }
    var markers = [0, 1].map(function (pl) {
      var col = lin(pl === 0 ? CFG.COLORS.p1 : CFG.COLORS.p2), luma = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b;
      // thin rings run hot (they bloom into a neon halo); big surfaces stay near 1 so ACES keeps red red and yellow yellow
      var gains = { ring: 1.75 / luma, chev: clamp(0.62 / luma, 1.08, 2.0), pit: clamp(0.42 / luma, 0.6, 1.4) };
      var mat = glowMatFor(col, gains.ring), chevMat = glowMatFor(col, gains.chev), pitGlow = glowMatFor(col, gains.pit); pitGlow.side = THREE.BackSide;
      var glowMat = new THREE.MeshBasicMaterial({ color: col.clone().multiplyScalar(1.1), map: glowTex, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
      var g = new THREE.Group(); g.visible = false; g.name = 'pocketMarker' + pl;
      var ring = new THREE.Mesh(ringGeom, mat); ring.rotation.x = Math.PI / 2;
      var ring2 = new THREE.Mesh(ring2Geom, mat); ring2.rotation.x = Math.PI / 2;
      var chev = new THREE.Mesh(chevGeom, chevMat);
      var halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: col.clone().multiplyScalar(1.6), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.scale.set(0.27, 0.27, 1);
      var glow = new THREE.Mesh(glowGeoms[0], glowMat); glow.renderOrder = 3; glow.visible = false; glow.name = 'pocketGlow' + pl;
      var tube = new THREE.Mesh(tubeGeom, pitGlow), disc = new THREE.Mesh(discGeom, pitGlow); disc.rotation.x = Math.PI / 2;
      g.add(ring, ring2, chev, halo, tube, disc); group.add(g, glow);
      return { group: g, mat: mat, chevMat: chevMat, pitGlow: pitGlow, glowMat: glowMat, gains: gains, ring: ring, ring2: ring2, chev: chev, halo: halo, glow: glow, tube: tube, disc: disc, pocket: null, t: 0, level: 0 };
    });
    function layoutMarkers() {
      var same = markers[0].pocket !== null && markers[0].pocket === markers[1].pocket;
      markers.forEach(function (m, pl) {
        m.group.visible = m.glow.visible = m.pocket !== null; if (m.pocket === null) return;
        var p = G.pockets[m.pocket]; m.level = same ? pl : 0; m.shared = same;
        m.group.position.set(p.x, S, p.z);
        m.rad = p.r + 0.018; m.ringY = 0.088 + m.level * 0.03;
        m.glow.geometry = glowGeoms[m.pocket]; m.glow.position.y = S + 0.0012 + pl * 0.0004;
        var yTop = -SLATE - 0.006, yBot = -0.152, mid = (yTop + yBot) / 2, a = same ? (pl ? mid : yTop) : yTop, b = same ? (pl ? yBot : mid) : yBot;
        m.tube.position.y = (a + b) / 2; m.tube.scale.set(p.r + 0.0105, a - b, p.r + 0.0105);
        m.disc.visible = !(same && pl === 0); m.disc.position.y = -0.164; m.disc.scale.setScalar(p.r + 0.01);
        m.baseY = 0.27 + m.level * 0.2;
      });
    }
    function animate(time) {
      markers.forEach(function (m, pl) {
        if (m.pocket === null) return;
        var e = clamp(m.t / 0.45, 0, 1), c1 = 1.70158, c3 = c1 + 1, pop = 1 + c3 * Math.pow(e - 1, 3) + c1 * Math.pow(e - 1, 2);
        var pulse = Math.sin(time * 5.2 + pl * 1.9);
        m.mat.emissiveIntensity = m.gains.ring * (1 + 0.25 * pulse);
        m.chevMat.emissiveIntensity = m.gains.chev * (1 + 0.12 * pulse);
        m.pitGlow.emissiveIntensity = m.gains.pit * (1 + 0.2 * pulse) * e;
        m.ring.position.y = m.ringY + 0.006 * Math.sin(time * 2.6 + pl);
        m.ring.scale.setScalar(Math.max(0.001, m.rad * (1 + 0.03 * pulse) * pop));
        m.ring2.position.y = m.ringY - 0.022; m.ring2.scale.setScalar(Math.max(0.001, (m.rad - 0.014) * pop));
        m.chev.position.y = m.baseY + 0.03 * Math.sin(time * 3.1 + pl * 2.1);
        m.chev.rotation.y = time * 1.9 + pl * Math.PI / 2;
        m.chev.scale.setScalar(Math.max(0.001, pop));
        m.halo.position.y = m.chev.position.y + 0.075; m.halo.material.opacity = 0.32 * e;
        m.glowMat.opacity = (0.5 + 0.18 * pulse) * e * (m.shared ? 0.7 : 1);
      });
    }

    var api = {
      group: group, meshes: meshes, materials: { cloth: clothBed, cushion: clothCush, wood: woodMat, metal: metalMat },
      setPocketMarker: function (player, pocketIndex) {
        var m = markers[player ? 1 : 0];
        var idx = (pocketIndex === null || pocketIndex === undefined || pocketIndex < 0 || pocketIndex > 5) ? null : pocketIndex | 0;
        if (m.pocket !== idx) { m.pocket = idx; m.t = 0; }
        layoutMarkers(); animate(api._time || 0);
      },
      update: function (dt, time) {
        api._time = time || 0;
        markers.forEach(function (m) { if (m.pocket !== null) m.t += dt || 0; });
        animate(api._time);
      }
    };
    return api;
  }

  // ================================================================== BALLS
  var ballCache = { geo: {}, mat: {}, scratch: {}, blob: null };
  function contactBlob(ball) {   // soft ambient-occlusion patch on the cloth under a ball (stays flat while the ball spins)
    var CFG = DC.CFG;
    if (!ballCache.blob) {
      var c = canvas(64, 64), x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, 'rgba(0,0,0,0.78)'); g.addColorStop(0.3, 'rgba(0,0,0,0.5)'); g.addColorStop(0.62, 'rgba(0,0,0,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g; x.fillRect(0, 0, 64, 64);
      var geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
      ballCache.blob = { geo: geo, mat: new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }) };
    }
    var blob = new THREE.Mesh(ballCache.blob.geo, ballCache.blob.mat);
    blob.name = 'contactShadow'; blob.matrixAutoUpdate = false; blob.frustumCulled = false; blob.renderOrder = 1;
    blob.updateMatrixWorld = function () {
      var e = ball.matrixWorld.elements, lift = Math.abs(e[13] - CFG.BALL_Y), k = clamp(1 - lift / (0.5 * CFG.R), 0, 1), sz = Math.max(1e-5, CFG.R * 3.3 * k);
      this.matrixWorld.set(sz, 0, 0, e[12], 0, 1, 0, CFG.SURFACE_Y + 0.0007, 0, 0, sz, e[14], 0, 0, 0, 1);
    };
    ball.add(blob);
    return blob;
  }

  function scratchCanvas(Wd, seed) {   // g: roughness multiplier — polished with hairline scratches and faint haze
    var Hd = Wd / 2, c = canvas(Wd, Hd), x = c.getContext('2d'), r = rng(seed), i;
    x.fillStyle = 'rgb(0,96,0)'; x.fillRect(0, 0, Wd, Hd);
    for (i = 0; i < 26; i++) {
      var gx = r() * Wd, gy = r() * Hd, gr = (0.04 + r() * 0.1) * Wd, g = x.createRadialGradient(gx, gy, 0, gx, gy, gr);
      g.addColorStop(0, 'rgba(0,' + (130 + r() * 70 | 0) + ',0,0.5)'); g.addColorStop(1, 'rgba(0,130,0,0)'); x.fillStyle = g; x.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
    }
    for (i = 0; i < 520; i++) {
      var sx = r() * Wd, sy = r() * Hd, a = r() * TAU, l = (0.01 + r() * r() * 0.12) * Wd;
      x.strokeStyle = 'rgba(0,' + (170 + r() * 85 | 0) + ',0,' + (0.25 + r() * 0.55) + ')'; x.lineWidth = 0.6 + r() * 0.9;
      x.beginPath(); x.moveTo(sx, sy); x.lineTo(sx + Math.cos(a) * l, sy + Math.sin(a) * l); x.stroke();
    }
    return c;
  }

  function stamp(d, Wd, Hd, ax, e1, e2, ang, shade) {   // paint an undistorted disc decal onto an equirect image
    var sinA = Math.sin(ang), cosLim = Math.cos(ang * 1.06), lat = Math.asin(clamp(ax[1], -1, 1));
    var y0 = clamp(Math.floor((0.5 - (lat + ang * 1.08) / Math.PI) * Hd), 0, Hd - 1), y1 = clamp(Math.ceil((0.5 - (lat - ang * 1.08) / Math.PI) * Hd), 0, Hd - 1);
    var cs = stamp.cs && stamp.cs.length === Wd * 2 ? stamp.cs : (stamp.cs = new Float32Array(Wd * 2)), px, py;
    if (stamp.w !== Wd) { for (px = 0; px < Wd; px++) { var ph = TAU * (px + 0.5) / Wd; cs[px * 2] = Math.cos(ph); cs[px * 2 + 1] = Math.sin(ph); } stamp.w = Wd; }
    for (py = y0; py <= y1; py++) {
      var th = Math.PI * (py + 0.5) / Hd, sy = Math.cos(th), sr = Math.sin(th);
      for (px = 0; px < Wd; px++) {
        var x = -cs[px * 2] * sr, z = cs[px * 2 + 1] * sr, dot = x * ax[0] + sy * ax[1] + z * ax[2];
        if (dot < cosLim) continue;
        var col = shade((x * e1[0] + sy * e1[1] + z * e1[2]) / sinA, (x * e2[0] + sy * e2[1] + z * e2[2]) / sinA);
        if (!col || col[3] <= 0) continue;
        var o = (py * Wd + px) * 4, a = col[3];
        d[o] += (col[0] - d[o]) * a; d[o + 1] += (col[1] - d[o + 1]) * a; d[o + 2] += (col[2] - d[o + 2]) * a;
      }
    }
  }
  function frame(ax, roll) {   // right/up vectors of a decal seen from outside the ball
    var up = Math.abs(ax[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0];
    var e1 = [up[1] * ax[2] - up[2] * ax[1], up[2] * ax[0] - up[0] * ax[2], up[0] * ax[1] - up[1] * ax[0]], l = Math.hypot(e1[0], e1[1], e1[2]);
    e1 = [e1[0] / l, e1[1] / l, e1[2] / l];
    var e2 = [ax[1] * e1[2] - ax[2] * e1[1], ax[2] * e1[0] - ax[0] * e1[2], ax[0] * e1[1] - ax[1] * e1[0]], c = Math.cos(roll), s = Math.sin(roll);
    return [[e1[0] * c + e2[0] * s, e1[1] * c + e2[1] * s, e1[2] * c + e2[2] * s], [-e1[0] * s + e2[0] * c, -e1[1] * s + e2[1] * c, -e1[2] * s + e2[2] * c]];
  }

  // ---------------- personal cue-ball designs (DC.SKIN.cueBall, player 0's cue ball only)
  var CUE_DOT_ROT = [0.62, 0.35, 0.48];
  function cueAxes(set) {   // 'dot': the 6 player markers; 'face': the 2 opposite cube corners furthest from every marker
    var rot = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(CUE_DOT_ROT[0], CUE_DOT_ROT[1], CUE_DOT_ROT[2])), k = 1 / Math.sqrt(3);
    var src = set === 'face' ? [[k, k, k], [-k, -k, -k]] : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
    return src.map(function (a) { var v = new THREE.Vector3(a[0], a[1], a[2]).applyMatrix4(rot); return [v.x, v.y, v.z]; });
  }
  function noise3(seed) {   // smooth 3D value noise on the unit sphere (no equirect seams or pole pinching)
    var r = rng(seed), perm = new Uint8Array(512), vals = new Float32Array(256), i, j, t;
    for (i = 0; i < 256; i++) { perm[i] = i; vals[i] = r(); }
    for (i = 255; i > 0; i--) { j = (r() * (i + 1)) | 0; t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
    for (i = 0; i < 256; i++) perm[i + 256] = perm[i];
    function h(x, y, z) { return vals[perm[perm[perm[x & 255] + (y & 255)] + (z & 255)]]; }
    function n(x, y, z) {
      var xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
      var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
      var a = h(xi, yi, zi), b = h(xi + 1, yi, zi), c = h(xi, yi + 1, zi), d = h(xi + 1, yi + 1, zi);
      var e = h(xi, yi, zi + 1), f = h(xi + 1, yi, zi + 1), g = h(xi, yi + 1, zi + 1), k2 = h(xi + 1, yi + 1, zi + 1);
      var l0 = a + (b - a) * u, l1 = c + (d - c) * u, l2 = e + (f - e) * u, l3 = g + (k2 - g) * u;
      var m0 = l0 + (l1 - l0) * v, m1 = l2 + (l3 - l2) * v;
      return m0 + (m1 - m0) * w;
    }
    n.fbm = function (x, y, z, oct) {
      var s = 0, a = 0.5, tot = 0;
      for (var o = 0; o < oct; o++) { s += a * n(x + o * 17.3, y - o * 9.1, z + o * 5.7); tot += a; x *= 2.03; y *= 2.03; z *= 2.03; a *= 0.5; }
      return s / tot;
    };
    return n;
  }
  function mixc(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

  /* base pattern of a design as an equirect canvas (Wd x Wd/2); generated at most 1024 wide and scaled up */
  function designCanvas(id, Wd) {
    var CFG = DC.CFG, W = Math.min(Wd, 1024), H = W >> 1, c = canvas(W, H), ctx = c.getContext('2d'), img = ctx.createImageData(W, H), d = img.data;
    var n1 = noise3(71), n2 = noise3(137), n3 = noise3(211), white = rgb(CFG.COLORS.cue), px, py, o = 0, col;
    var cs = new Float32Array(W * 2); for (px = 0; px < W; px++) { var ph = TAU * (px + 0.5) / W; cs[px * 2] = Math.cos(ph); cs[px * 2 + 1] = Math.sin(ph); }
    var PIX = [[255, 241, 232], [29, 43, 83], [41, 173, 255], [0, 228, 54], [131, 118, 156], [194, 195, 199]];
    for (py = 0; py < H; py++) {
      var th = Math.PI * (py + 0.5) / H, y = Math.cos(th), sr = Math.sin(th);
      for (px = 0; px < W; px++, o += 4) {
        var x = -cs[px * 2] * sr, z = cs[px * 2 + 1] * sr;
        if (id === 'marble') {
          var w = n1.fbm(x * 1.6, y * 1.6, z * 1.6, 5), w2 = n2.fbm(x * 3, y * 3, z * 3, 4);
          var t1 = Math.abs(Math.sin((x * 1.7 + y * 0.9 - z * 0.6 + w * 4.2) * Math.PI)), t2 = Math.abs(Math.sin((z * 2.4 - y * 1.3 + w2 * 6.5) * Math.PI));
          var vein = Math.pow(1 - t1, 9) * 0.75 + Math.pow(1 - t2, 26) * 0.45 + (w - 0.5) * 0.12;
          col = mixc([246, 245, 241], [128, 128, 132], clamp(vein, 0, 0.85));
        } else if (id === 'pixel') {   // cube-projected 8-bit tiles: a checker with a few retro-palette pixels
          var axx = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), f, a, b, m;
          if (axx >= ay && axx >= az) { f = x > 0 ? 0 : 1; m = axx; a = z; b = y; } else if (ay >= az) { f = y > 0 ? 2 : 3; m = ay; a = x; b = z; } else { f = z > 0 ? 4 : 5; m = az; a = x; b = y; }
          var N = 6, ci = Math.min(N - 1, ((a / m + 1) / 2 * N) | 0), cj = Math.min(N - 1, ((b / m + 1) / 2 * N) | 0);
          var hh = n3(ci * 7.13 + f * 31.7, cj * 5.71 + 3.3, f * 13.9 + 0.5), chk = (ci + cj + f) & 1;
          col = PIX[hh > 0.78 ? 2 : hh < 0.2 ? 3 : hh > 0.7 ? 4 : chk ? 1 : 0];
        } else if (id === 'planet') {
          var e = n1.fbm(x * 1.5, y * 1.5, z * 1.5, 6), lat = Math.abs(y), cl = n2.fbm(x * 2.2 + n3(x * 2, y * 6, z * 2) * 0.8, y * 5, z * 2.2, 5);
          if (e > 0.52) { var hgt = (e - 0.52) / 0.2; col = mixc([46, 118, 44], [122, 100, 60], smooth(hgt * 0.8)); if (lat < 0.35 && n3(x * 5, y * 5, z * 5) > 0.55) col = mixc(col, [196, 170, 110], 0.7); }
          else col = mixc([14, 46, 120], [40, 112, 196], smooth((e - 0.3) / 0.22));
          col = mixc(col, [240, 246, 250], smooth((lat + (e - 0.5) * 0.4 - 0.8) / 0.06));
          col = mixc(col, [250, 252, 255], smooth((cl - 0.56) / 0.12) * 0.85);
        } else if (id === 'galaxy') {
          var q1 = n1.fbm(x * 1.4, y * 1.4, z * 1.4, 4), q2 = n2.fbm(x * 1.4 + 4, y * 1.4, z * 1.4, 4);
          var g1 = n3.fbm(x * 2 + q1 * 2.2, y * 2 + q2 * 2.2, z * 2 - q1 * 1.5, 5), g2 = n1.fbm(x * 3 - q2 * 2, y * 3 + q1 * 2, z * 3, 4);
          col = [8, 6, 22];
          col = mixc(col, [92, 36, 160], smooth((g1 - 0.45) / 0.22) * 0.9);
          col = mixc(col, [30, 92, 200], smooth((g2 - 0.5) / 0.2) * 0.75);
          col = mixc(col, [26, 170, 176], smooth((g1 * g2 - 0.33) / 0.12) * 0.6);
          col = mixc(col, [236, 214, 255], Math.pow(clamp((g1 - 0.62) / 0.2, 0, 1), 2) * 0.8);
        } else if (id === 'chrome') col = [244, 245, 247];
        else col = white;
        d[o] = col[0]; d[o + 1] = col[1]; d[o + 2] = col[2]; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    if (id === 'galaxy') {   // stars (stretched with latitude so they stay round on the sphere)
      var r = rng(91);
      for (var i = 0; i < 700; i++) {
        var yy = r() * 2 - 1, ph2 = r() * TAU, th2 = Math.acos(yy), sx = ph2 / TAU * W, sy = th2 / Math.PI * H, rad = (0.4 + r() * r() * 1.6) * W / 1024;
        ctx.fillStyle = 'rgba(255,' + (235 + r() * 20 | 0) + ',' + (220 + r() * 35 | 0) + ',' + (0.55 + r() * 0.45) + ')';
        ctx.beginPath(); ctx.ellipse(sx, sy, rad / Math.max(0.12, Math.sin(th2)), rad, 0, 0, TAU); ctx.fill();
      }
    }
    if (W === Wd) return c;
    var big = canvas(Wd, Wd >> 1), bx = big.getContext('2d'); bx.imageSmoothingQuality = 'high'; bx.drawImage(c, 0, 0, Wd, Wd >> 1); return big;
  }

  function decalSampler(dd, DS) {   // bilinear, alpha-weighted lookup into a square decal canvas (lx, ly in -1..1)
    return function (lx, ly) {
      var u = (lx + 1) * 0.5 * DS - 0.5, v = (1 - ly) * 0.5 * DS - 0.5;
      if (u < 0 || v < 0 || u >= DS - 1 || v >= DS - 1) return null;
      var x0 = u | 0, y0 = v | 0, fx = u - x0, fy = v - y0, o = (y0 * DS + x0) * 4, o2 = o + DS * 4, out = [0, 0, 0, 0], w, k, tot = 0;
      var ws = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy], os = [o, o + 4, o2, o2 + 4];
      for (k = 0; k < 4; k++) { w = ws[k] * dd[os[k] + 3] / 255; out[0] += dd[os[k]] * w; out[1] += dd[os[k] + 1] * w; out[2] += dd[os[k] + 2] * w; tot += w; }
      if (tot <= 0.001) return null;
      return [out[0] / tot, out[1] / tot, out[2] / tot, tot];
    };
  }

  /* marker ring per design: dark/light outline so the player colour reads on busy or mirror finishes */
  var CUE_RING = { pixel: [255, 255, 255], planet: [255, 255, 255], galaxy: [255, 255, 255], chrome: [16, 16, 18] };

  function ballCanvas(type, number, size, design) {
    var CFG = DC.CFG, Wd = size, Hd = size >> 1, c = canvas(Wd, Hd), ctx = c.getContext('2d');
    var isCue = type === 'cue1' || type === 'cue2';
    var base = type === 'red' ? CFG.COLORS.red : type === 'yellow' ? CFG.COLORS.yellow : type === 'eight' ? CFG.COLORS.eight : CFG.COLORS.cue;
    if (type !== 'cue1' || !design || design === 'classic') design = null;
    ctx.fillStyle = css(base); ctx.fillRect(0, 0, Wd, Hd);
    if (design && design !== 'smiley') ctx.drawImage(designCanvas(design, Wd), 0, 0);
    if (DC.SKIN && DC.SKIN.ballStyle === 'stripe' && (type === 'red' || type === 'yellow')) {
      ctx.fillStyle = '#f3efe2'; ctx.fillRect(0, 0, Wd, Hd * 0.30); ctx.fillRect(0, Hd * 0.70, Wd, Hd * 0.30);
    }
    var img = ctx.getImageData(0, 0, Wd, Hd), d = img.data;
    if (design === 'smiley') {   // two cartoon faces on the cube corners between the markers
      var FS = Math.max(256, size >> 2), fc = canvas(FS, FS), fx = fc.getContext('2d'), R0 = FS / 2;
      fx.translate(R0, R0); fx.scale(R0, R0); fx.fillStyle = fx.strokeStyle = '#141416'; fx.lineCap = 'round';
      fx.lineWidth = 0.05; fx.beginPath(); fx.arc(0, 0, 0.9, 0, TAU); fx.stroke();
      [-0.3, 0.3].forEach(function (ex) { fx.beginPath(); fx.ellipse(ex, -0.24, 0.085, 0.15, 0, 0, TAU); fx.fill(); });
      fx.lineWidth = 0.09; fx.beginPath(); fx.arc(0, 0.02, 0.5, 0.18 * Math.PI, 0.82 * Math.PI); fx.stroke();
      var fsamp = decalSampler(fx.getImageData(0, 0, FS, FS).data, FS);
      cueAxes('face').forEach(function (ax) { var f = frame(ax, 0); stamp(d, Wd, Hd, ax, f[0], f[1], 40 * Math.PI / 180, fsamp); });
    }
    var mask = null;
    if (isCue) {
      var pc = new THREE.Color(type === 'cue1' ? CFG.COLORS.p1 : CFG.COLORS.p2), hsl = {}; pc.getHSL(hsl);
      if (type === 'cue2') pc.setHSL(Math.max(0, hsl.h - 0.028), 1, 0.40); else pc.setHSL(hsl.h, 0.92, 0.50);
      var dot = [pc.r * 255, pc.g * 255, pc.b * 255], dark = [dot[0] * 0.5, dot[1] * 0.42, dot[2] * 0.3];
      var ring = design && CUE_RING[design], ang = (ring ? 15 : 12.5) * Math.PI / 180, edge = 1.6 / (ang / TAU * Wd);
      if (design === 'chrome') { mask = new Uint8ClampedArray(Wd * Hd * 4); mask.fill(255); }   // b = metalness: the marker is painted, not mirror
      cueAxes('dot').forEach(function (ax) {
        var f = frame(ax, 0);
        stamp(d, Wd, Hd, ax, f[0], f[1], ang, function (lx, ly) {
          var rr = Math.hypot(lx, ly), al = 1 - smooth((rr - (1 - edge)) / (2 * edge));
          if (type === 'cue2') { var k = smooth((rr - 0.66) / 0.08); return [dot[0] + (dark[0] - dot[0]) * k, dot[1] + (dark[1] - dot[1]) * k, dot[2] + (dark[2] - dot[2]) * k, al]; }
          if (ring) { var kr = smooth((rr - 0.76) / (1.6 * edge)); return [dot[0] + (ring[0] - dot[0]) * kr, dot[1] + (ring[1] - dot[1]) * kr, dot[2] + (ring[2] - dot[2]) * kr, al]; }
          return [dot[0], dot[1], dot[2], al];
        });
        if (mask) stamp(mask, Wd, Hd, ax, f[0], f[1], ang, function (lx, ly) { var rr = Math.hypot(lx, ly); return [0, 0, 0, 1 - smooth((rr - (1 - edge)) / (2 * edge))]; });
      });
    } else {
      var DS = Math.max(128, size >> 2), dc = canvas(DS, DS), dx = dc.getContext('2d');
      dx.fillStyle = '#f7f4ea'; dx.beginPath(); dx.arc(DS / 2, DS / 2, DS / 2 - 1.5, 0, TAU); dx.fill();
      dx.fillStyle = '#101012'; dx.textAlign = 'center'; dx.textBaseline = 'alphabetic';
      dx.font = '900 ' + Math.round(DS * 0.76) + 'px "Times New Roman", Times, "Liberation Serif", serif';
      var str = String(number === undefined || number === null ? '' : number), mt = dx.measureText(str);
      var asc = mt.actualBoundingBoxAscent || DS * 0.5, desc = mt.actualBoundingBoxDescent || 0;
      var bl = mt.actualBoundingBoxLeft || 0, br = mt.actualBoundingBoxRight || 0;
      dx.fillText(str, DS / 2 + (bl - br) / 2, DS / 2 + (asc - desc) / 2);
      if (number === 6 || number === 9) dx.fillRect(DS * 0.34, DS / 2 + (asc + desc) / 2 + DS * 0.035, DS * 0.32, DS * 0.035);
      var dd = dx.getImageData(0, 0, DS, DS).data;
      var r = rng(1000 + (number | 0) * 37 + type.length * 101), el = (22 + r() * 30) * Math.PI / 180, az = (r() * 2 - 1) * 1.0, roll = (r() * 2 - 1) * 0.45;
      var ax = [-Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
      var sample = decalSampler(dd, DS);
      var discAng = 19.5 * Math.PI / 180, f1 = frame(ax, roll), ax2 = [-ax[0], -ax[1], -ax[2]], f2 = frame(ax2, -roll + 0.6);
      stamp(d, Wd, Hd, ax, f1[0], f1[1], discAng, sample);
      stamp(d, Wd, Hd, ax2, f2[0], f2[1], discAng, sample);
    }
    ctx.putImageData(img, 0, 0);
    if (mask) { var mc = canvas(Wd, Hd), mx = mc.getContext('2d'), mi = mx.createImageData(Wd, Hd); mi.data.set(mask); mx.putImageData(mi, 0, 0); c.metalMask = mc; }
    return c;
  }

  /* shop swatch: a lit sphere of the design (2D projection of its equirect texture) */
  var previewCache = {};
  function cueBallPreview(id, size) {
    size = size || 92;
    var src = previewCache[id] || (previewCache[id] = (function () {
      var cv = ballCanvas('cue1', undefined, 512, id), m = cv.metalMask;
      return { W: 512, H: 256, d: cv.getContext('2d').getImageData(0, 0, 512, 256).data, m: m ? m.getContext('2d').getImageData(0, 0, 512, 256).data : null };
    })());
    var out = canvas(size, size), ox = out.getContext('2d'), img = ox.createImageData(size, size), d = img.data;
    var dots = cueAxes('dot'), fwd = id === 'smiley' ? cueAxes('face')[0] : (function () {
      var a = dots[0], b = cueAxes('face')[0], v = [a[0] * 0.55 + b[0], a[1] * 0.55 + b[1], a[2] * 0.55 + b[2]], l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l];
    })();
    var up = [0 - fwd[1] * fwd[0], 1 - fwd[1] * fwd[1], 0 - fwd[1] * fwd[2]], ul = Math.hypot(up[0], up[1], up[2]); up = [up[0] / ul, up[1] / ul, up[2] / ul];
    var rt = [up[1] * fwd[2] - up[2] * fwd[1], up[2] * fwd[0] - up[0] * fwd[2], up[0] * fwd[1] - up[1] * fwd[0]];
    var L = [-0.45, 0.62, 0.64], ll = Math.hypot(L[0], L[1], L[2]); L = [L[0] / ll, L[1] / ll, L[2] / ll];
    var R = size / 2 - 1, cx = size / 2, chrome = id === 'chrome';
    function lerp(a, b, t) { return a + (b - a) * t; }
    for (var py = 0; py < size; py++) for (var px = 0; px < size; px++) {
      var sx = (px + 0.5 - cx) / R, sy = -(py + 0.5 - cx) / R, r2 = sx * sx + sy * sy, o = (py * size + px) * 4;
      if (r2 > 1.0 + 2 / R) continue;
      var sz = Math.sqrt(Math.max(0, 1 - r2)), lx = rt[0] * sx + up[0] * sy + fwd[0] * sz, ly = rt[1] * sx + up[1] * sy + fwd[1] * sz, lz = rt[2] * sx + up[2] * sy + fwd[2] * sz;
      var th = Math.acos(clamp(ly, -1, 1)), ph = Math.atan2(lz, -lx); if (ph < 0) ph += TAU;
      var tx = Math.min(src.W - 1, ph / TAU * src.W | 0), ty = Math.min(src.H - 1, th / Math.PI * src.H | 0), so = (ty * src.W + tx) * 4;
      var cr = src.d[so], cg = src.d[so + 1], cb = src.d[so + 2], metal = chrome && src.m ? src.m[so + 2] / 255 : 0;
      var nl = Math.max(0, sx * L[0] + sy * L[1] + sz * L[2]), rz = 2 * sz * sz - 1, ry = 2 * sz * sy, rx = 2 * sz * sx;   // reflection of the view ray
      var spec = Math.pow(Math.max(0, rx * L[0] + ry * L[1] + rz * L[2]), 70) * 1.1, dif = 0.28 + 0.8 * nl, fr = 0.04 + 0.5 * Math.pow(1 - sz, 3);
      var e = smooth((ry + 0.15) / 0.5), env = [lerp(34, 214, e), lerp(92, 222, e), lerp(52, 232, e)], band = Math.exp(-Math.pow((ry - 0.08) / 0.05, 2)) * 0.6;
      var cols = [cr, cg, cb].map(function (cc, k) {
        var diel = cc * dif + env[k] * fr * 0.5, mir = cc / 255 * env[k] * (1 - band) + 30 * band;
        return lerp(diel, mir, metal) + spec * 255;
      });
      var a = clamp((1 - Math.sqrt(r2)) * R + 0.5, 0, 1);
      d[o] = clamp(cols[0], 0, 255); d[o + 1] = clamp(cols[1], 0, 255); d[o + 2] = clamp(cols[2], 0, 255); d[o + 3] = a * 255;
    }
    ox.putImageData(img, 0, 0);
    return out;
  }

  function createBall(opts) {
    opts = opts || {};
    var CFG = DC.CFG, qn = QUAL[opts.quality] ? opts.quality : 'medium', q = QUAL[qn], type = opts.type || 'red';
    var number = type === 'eight' ? 8 : opts.number;
    var geo = ballCache.geo[qn] || (ballCache.geo[qn] = new THREE.SphereGeometry(CFG.R, q.seg[0], q.seg[1]));
    var scratch = ballCache.scratch[qn] || (ballCache.scratch[qn] = tex(scratchCanvas(Math.max(512, q.ball / 2), 23), q.aniso, false, true));
    var design = type === 'cue1' && DC.SKIN && DC.SKIN.cueBall && DC.SKIN.cueBall !== 'classic' ? DC.SKIN.cueBall : null;
    var key = qn + ':' + type + ':' + number + (design ? ':' + design : ''), mat = ballCache.mat[key];
    if (!mat) {
      var bc = ballCanvas(type, number, q.ball, design);
      if (design === 'chrome') {   // mirror chrome; the painted markers stay dielectric through the metalness mask
        mat = ballCache.mat[key] = new THREE.MeshPhysicalMaterial({
          map: tex(bc, q.aniso, true, true), metalness: 1, metalnessMap: tex(bc.metalMask, q.aniso, false, true),
          roughness: 0.07, clearcoat: 0.6, clearcoatRoughness: 0.04, envMapIntensity: 1.15
        });
      } else {
        mat = ballCache.mat[key] = new THREE.MeshPhysicalMaterial({
          map: tex(bc, q.aniso, true, true),
          roughness: 0.22, roughnessMap: scratch, metalness: 0, ior: 1.6,
          clearcoat: 1, clearcoatRoughness: 0.06, clearcoatRoughnessMap: scratch, envMapIntensity: 1
        });
      }
    }
    var m = new THREE.Mesh(geo, mat);
    m.castShadow = true; m.receiveShadow = true; m.name = 'ball:' + type + (number !== undefined ? ':' + number : '');
    m.userData.type = type; m.userData.number = number;
    if (opts.contactShadow !== false) m.userData.contactShadow = contactBlob(m);
    return m;
  }

  // ================================================================== CUE
  /* figured wood on the cue butt: W = { type, dark, light } (see meta.js SHOP.cue) */
  function woodFigure(x, x0, x1, Hh, W, r) {
    var w = x1 - x0, i, j, y, dk = W.dark || 'rgba(0,0,0,.5)', lt = W.light || 'rgba(255,240,210,.2)';
    function line(y0, amp, fr, ph, col, lw) { x.strokeStyle = col; x.lineWidth = lw; x.beginPath(); for (j = 0; j <= 40; j++) x[j ? 'lineTo' : 'moveTo'](x0 + w * j / 40, y0 + Math.sin(j * fr + ph) * amp); x.stroke(); }
    x.save(); x.beginPath(); x.rect(x0, 0, w, Hh); x.clip();
    var T = W.type;
    if (T === 'straight' || T === 'ray' || T === 'birdseye') for (i = 0; i < 46; i++) { x.globalAlpha = 0.3 + r() * 0.6; line(r() * Hh, 0.6 + r(), 0.2 + r() * 0.3, r() * 6, r() < 0.7 ? dk : lt, 0.5 + r() * 1.4); }
    if (T === 'ray') for (i = 0; i < 260; i++) { x.globalAlpha = 0.4 + r() * 0.6; x.fillStyle = lt; x.fillRect(x0 + r() * w, r() * Hh, 3 + r() * 14, 0.7 + r() * 1.3); }
    if (T === 'birdseye') for (i = 0; i < 300; i++) { var bx = x0 + r() * w, by = r() * Hh, br = 0.7 + r() * 1.4; x.globalAlpha = 0.8;
      x.fillStyle = dk; x.beginPath(); x.ellipse(bx, by, br * 1.4, br, 0, 0, TAU); x.fill(); x.fillStyle = lt; x.beginPath(); x.ellipse(bx, by, br * 0.5, br * 0.4, 0, 0, TAU); x.fill(); }
    if (T === 'zebra') for (y = r() * 3; y < Hh; y += 3.5 + r() * 3.5) { x.globalAlpha = 0.7 + r() * 0.3; line(y, 0.8 + r() * 1.2, 0.15 + r() * 0.2, r() * 6, dk, 1.2 + r() * 1.8); }
    if (T === 'wavy') for (y = 0; y < Hh; y += 2 + r() * 4) { x.globalAlpha = 0.5 + r() * 0.5; line(y, 2 + r() * 3.5, 0.35 + r() * 0.35, r() * 6, r() < 0.75 ? dk : lt, 0.6 + r() * 2.2); }
    if (T === 'curly') for (var px = x0, k = 0; px < x1; px += 2 + r() * 5, k++) { x.globalAlpha = 0.5 + r() * 0.5; x.fillStyle = k & 1 ? lt : dk;
      var sl = (r() - 0.5) * 6, bw = 1 + r() * 3; x.beginPath(); x.moveTo(px, 0); x.lineTo(px + bw, 0); x.lineTo(px + bw + sl, Hh); x.lineTo(px + sl, Hh); x.fill(); }
    if (T === 'burl') for (i = 0; i < 170; i++) { var ex = x0 + r() * w, ey = r() * Hh; x.globalAlpha = 0.5 + r() * 0.5; x.strokeStyle = r() < 0.7 ? dk : lt; x.lineWidth = 0.6 + r();
      for (j = 0; j < 3; j++) { x.beginPath(); x.ellipse(ex, ey, 1.5 + j * 2 + r() * 2, 1 + j * 1.4 + r(), r() * 3, r() * 2, r() * 2 + 3.5); x.stroke(); }
      x.fillStyle = dk; x.beginPath(); x.arc(ex, ey, 0.8, 0, TAU); x.fill(); }
    if (T === 'snake') for (i = 0; i < 200; i++) { var sx = x0 + r() * w, sy = r() * Hh, sw = 4 + r() * 12, sh = 1.5 + r() * 3; x.globalAlpha = 0.85;
      x.fillStyle = lt; x.beginPath(); x.ellipse(sx, sy, sw + 1.2, sh + 1, (r() - 0.5) * 0.4, 0, TAU); x.fill();
      x.fillStyle = dk; x.beginPath(); x.ellipse(sx, sy, sw, sh, (r() - 0.5) * 0.4, 0, TAU); x.fill(); }
    x.restore(); x.globalAlpha = 1;
  }

  function cueTextures(player, CW, skin) {
    var CFG = DC.CFG, Hh = 64, c = canvas(CW, Hh), x = c.getContext('2d'), m = canvas(CW, Hh), y = m.getContext('2d');
    var r = rng(77 + player * 13), L = 1.47, i, SK = skin || ((DC.SKIN && DC.SKIN.cue && player === 0) ? DC.SKIN.cue : {}), acc = SK.acc || css(player ? CFG.COLORS.p2 : CFG.COLORS.p1);
    function X(z) { return z / L * CW; }
    function band(z0, z1, col, rough, metal) {
      x.fillStyle = col; x.fillRect(X(z0), 0, X(z1) - X(z0) + 0.6, Hh);
      y.fillStyle = 'rgb(0,' + (rough * 255 | 0) + ',' + (metal * 255 | 0) + ')'; y.fillRect(X(z0), 0, X(z1) - X(z0) + 0.6, Hh);
    }
    band(0, L, '#000', 0.5, 0);
    band(0, 0.0042, '#3d72b8', 0.95, 0); band(0.0042, 0.007, '#5d3f29', 0.8, 0); band(0.007, 0.032, '#f3eee0', 0.3, 0);
    var g = x.createLinearGradient(X(0.032), 0, X(0.735), 0); g.addColorStop(0, '#e6c996'); g.addColorStop(1, '#d9b47a');
    band(0.032, 0.735, SK.shaft || '#ddb980', 0.4, 0); if (!SK.shaft) { x.fillStyle = g; x.fillRect(X(0.032), 0, X(0.735) - X(0.032), Hh); }
    for (i = 0; i < (SK.grain === false ? 0 : 90); i++) {
      x.strokeStyle = 'rgba(120,80,30,' + (0.05 + r() * 0.13) + ')'; x.lineWidth = 0.5 + r();
      var gy = r() * Hh, gx0 = X(0.032) + r() * (X(0.735) - X(0.032)), gl = (0.05 + r() * 0.3) * CW;
      x.beginPath(); x.moveTo(gx0, gy); x.lineTo(Math.min(X(0.735), gx0 + gl), gy + (r() - 0.5) * 1.5); x.stroke();
    }
    var steel = SK.ring || '#c9cacd';
    band(0.735, 0.742, steel, 0.22, 1); band(0.742, 0.747, '#0e0e0f', 0.3, 0); band(0.747, 0.754, acc, 0.28, 0); band(0.754, 0.759, '#0e0e0f', 0.3, 0); band(0.759, 0.765, steel, 0.22, 1);
    band(0.765, 1.10, SK.butt || '#1f0d07', 0.16, 0);
    if (SK.wood) woodFigure(x, X(0.765), X(1.10), Hh, SK.wood, r);
    for (i = 0; i < (SK.wood ? 30 : 140); i++) {
      x.strokeStyle = 'rgba(' + (r() < 0.5 ? '90,40,18,' : '0,0,0,') + (0.1 + r() * 0.25) + ')'; x.lineWidth = 0.5 + r();
      var wy = r() * Hh, wx = X(0.765) + r() * (X(1.455) - X(0.765));
      x.beginPath(); x.moveTo(wx, wy); x.lineTo(wx + (0.03 + r() * 0.15) * CW, wy + (r() - 0.5) * 2); x.stroke();
    }
    for (i = 0; i < 4; i++) {   // four maple points with coloured veneers
      var yc = (i + 0.5) * Hh / 4;
      x.fillStyle = acc; x.beginPath(); x.moveTo(X(1.094), yc - 7.2); x.lineTo(X(0.80), yc); x.lineTo(X(1.094), yc + 7.2); x.fill();
      x.fillStyle = '#101010'; x.beginPath(); x.moveTo(X(1.094), yc - 6.0); x.lineTo(X(0.825), yc); x.lineTo(X(1.094), yc + 6.0); x.fill();
      x.fillStyle = '#e2c48f'; x.beginPath(); x.moveTo(X(1.094), yc - 4.8); x.lineTo(X(0.85), yc); x.lineTo(X(1.094), yc + 4.8); x.fill();
    }
    band(1.094, 1.098, acc, 0.28, 0); band(1.098, 1.104, steel, 0.22, 1);
    band(1.104, 1.396, SK.wrap || '#17171a', 0.88, 0);
    for (i = X(1.104); i < X(1.396); i += 2) { x.fillStyle = 'rgba(70,70,74,' + (0.25 + r() * 0.3) + ')'; x.fillRect(i, 0, 1, Hh); }
    for (i = 0; i < 5200; i++) { x.fillStyle = 'rgba(215,212,200,' + (0.25 + r() * 0.55) + ')'; x.fillRect(X(1.104) + r() * (X(1.396) - X(1.104)), r() * Hh, 1, 1); }
    band(1.396, 1.402, steel, 0.22, 1); band(1.402, 1.455, SK.butt || '#1f0d07', 0.16, 0);
    if (SK.wood) woodFigure(x, X(1.402), X(1.455), Hh, SK.wood, r);
    band(1.410, 1.416, acc, 0.28, 0); band(1.441, 1.447, acc, 0.28, 0);
    for (i = 0; i < 8; i++) { var dy = (i + 0.5) * Hh / 8, dxm = X(1.4285); x.fillStyle = '#ead9b0'; x.beginPath(); x.moveTo(dxm - 8, dy); x.lineTo(dxm, dy - 3); x.lineTo(dxm + 8, dy); x.lineTo(dxm, dy + 3); x.fill(); }
    band(1.455, L, '#0b0b0b', 0.85, 0);
    return { map: c, orm: m };
  }

  function buildCue(opts) {
    opts = opts || {};
    var CFG = DC.CFG, player = opts.player ? 1 : 0, q = qual(opts.quality), LEN = 1.47, gb = new GB();
    var prof = [[0, 0.0002], [0.0005, 0.0030], [0.0016, 0.0050], [0.0032, 0.0062], [0.0050, 0.0065], [0.007, 0.0065], [0.032, 0.0065], [0.20, 0.0066], [0.36, 0.0072],
      [0.735, 0.0104], [0.765, 0.0107], [1.10, 0.0128], [1.104, 0.0127], [1.396, 0.0140], [1.402, 0.0142], [1.455, 0.0145], [1.455, 0.0145],
      [1.457, 0.0139], [1.465, 0.0134], [1.4695, 0.0112], [1.47, 0.0002]];
    revolve(gb, prof, q.seg[0] > 48 ? 28 : 18, 1, function (pt, nr, c, s, u) {
      return V(pt[1] * c, pt[1] * s, pt[0], nr[1] * c, nr[1] * s, nr[0], pt[0] / LEN, u);
    });
    var t = cueTextures(player, q.cue), map = tex(t.map, q.aniso, true), orm = tex(t.orm, q.aniso, false);
    map.wrapS = orm.wrapS = THREE.ClampToEdgeWrapping;
    var mat = exteriorEnv(new THREE.MeshStandardMaterial({ map: map, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1 }));
    var mesh = new THREE.Mesh(gb.build(), mat); mesh.castShadow = true; mesh.receiveShadow = true; mesh.name = 'cue' + player;
    var group = new THREE.Group(); group.name = 'cueGroup' + player; group.add(mesh);
    var vT = new THREE.Vector3(), vB = new THREE.Vector3(), qz = new THREE.Quaternion(), qp = new THREE.Quaternion(), ZA = new THREE.Vector3(0, 0, 1);
    var api = {
      group: group, mesh: mesh, length: LEN, player: player,
      setPose: function (p) {
        var R = CFG.R, dl = Math.hypot(p.dirX, p.dirZ) || 1, dx = p.dirX / dl, dz = p.dirZ / dl;
        var el = p.elevation === undefined ? 0.09 : p.elevation, gap = p.gap || 0, tx = (p.tipX || 0) * R, ty = (p.tipY || 0) * R;
        var ce = Math.cos(el), se = Math.sin(el), off = Math.min(R * 0.98, Math.hypot(tx, ty)), reach = Math.sqrt(R * R - off * off) + gap;
        vB.set(-dx * ce, se, -dz * ce);                                 // tip -> butt
        vT.set(p.ballX - dz * tx, CFG.BALL_Y + ty, p.ballZ + dx * tx).addScaledVector(vB, reach);
        qz.setFromUnitVectors(ZA, vB);
        if (group.parent) {
          group.parent.updateWorldMatrix(true, false);
          group.parent.worldToLocal(vT);
          group.parent.getWorldQuaternion(qp); qz.premultiply(qp.invert());
        }
        group.position.copy(vT); group.quaternion.copy(qz);
      }
    };
    return api;
  }

  DC.Table = { build: buildTable };
  DC.Balls = { create: createBall, cueBallPreview: cueBallPreview };
  DC.Cue = { build: buildCue,
    /* shop swatch: the butt half of the cue texture (0.62 m to the end) for a skin */
    preview: function (skin, w, h) {
      var t = cueTextures(0, 1024, skin || {}).map, c = canvas(w, h), x = c.getContext('2d'), a = 0.62 / 1.47 * 1024;
      x.drawImage(t, a, 0, 1024 - a, 64, 0, 0, w, h); return c;
    } };
})();
