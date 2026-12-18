/* Dual Cue 8 Ball — the bar room: shell, furniture, props and ALL lighting (DC.Bar).
 * Fully procedural (canvas textures, real geometry, emissive light sources). Static geometry is merged
 * per material so the whole room costs ~45 draw calls. Coordinates: see CONTRACT.md (table at the origin,
 * long axis X). Wall names: N = z −halfZ, S = z +halfZ, W = x −halfX, E = x +halfX (the bar counter).
 * NOTE: the composer target has a 16-bit depth buffer, so nothing here relies on small depth offsets:
 * coplanar inserts (rug, mirror, window holes) or >= 2.5 cm stand-off plus polygonOffset for decals.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var PI = Math.PI;

  // ------------------------------------------------------------------ small utilities
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function mkCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function smooth(a, b, x) { var t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

  // tileable value noise, W×H pixels, cx×cy lattice cells
  function noise2(W, H, cx, cy, rand) {
    cx = Math.max(1, Math.min(W, cx | 0)); cy = Math.max(1, Math.min(H, cy | 0));
    var g = new Float32Array(cx * cy), i, x, y;
    for (i = 0; i < g.length; i++) g[i] = rand();
    var out = new Float32Array(W * H), kx = cx / W, ky = cy / H;
    for (y = 0; y < H; y++) {
      var fy = y * ky, y0 = fy | 0, ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
      var r0 = (y0 % cy) * cx, r1 = ((y0 + 1) % cy) * cx;
      for (x = 0; x < W; x++) {
        var fx = x * kx, x0 = fx | 0, tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
        var xa = x0 % cx, xb = (x0 + 1) % cx;
        var a = g[r0 + xa] + (g[r0 + xb] - g[r0 + xa]) * tx, b = g[r1 + xa] + (g[r1 + xb] - g[r1 + xa]) * tx;
        out[y * W + x] = a + (b - a) * ty;
      }
    }
    return out;
  }
  function fbm(W, H, cx, cy, oct, rand) {
    var out = new Float32Array(W * H), amp = 1, tot = 0, o, i;
    for (o = 0; o < oct; o++) {
      var n = noise2(W, H, cx << o, cy << o, rand);
      for (i = 0; i < out.length; i++) out[i] += n[i] * amp;
      tot += amp; amp *= 0.5;
    }
    for (i = 0; i < out.length; i++) out[i] /= tot;
    return out;
  }
  function rgbCanvas(W, H, fn) {
    var c = mkCanvas(W, H), ctx = c.getContext('2d'), id = ctx.createImageData(W, H), d = id.data, o = [0, 0, 0], i = 0, x, y;
    for (y = 0; y < H; y++) for (x = 0; x < W; x++) {
      fn(i, x, y, o);
      d[i * 4] = o[0]; d[i * 4 + 1] = o[1]; d[i * 4 + 2] = o[2]; d[i * 4 + 3] = 255; i++;
    }
    ctx.putImageData(id, 0, 0);
    return c;
  }
  function normalCanvas(W, H, h, strength) {
    return rgbCanvas(W, H, function (i, x, y, o) {
      var xl = (x + W - 1) % W, xr = (x + 1) % W, yu = (y + H - 1) % H, yd = (y + 1) % H;
      var nx = -(h[y * W + xr] - h[y * W + xl]) * strength, ny = (h[yd * W + x] - h[yu * W + x]) * strength;
      var il = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      o[0] = (nx * il * 0.5 + 0.5) * 255; o[1] = (ny * il * 0.5 + 0.5) * 255; o[2] = (il * 0.5 + 0.5) * 255;
    });
  }
  function tex(c, srgb, clamp) {
    var t = new THREE.CanvasTexture(c);
    if (srgb) t.encoding = THREE.sRGBEncoding;
    if (!clamp) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  }

  // ------------------------------------------------------------------ procedural textures
  function floorTextures(S, rand) {           // planks run along U; one tile = 2.4 m, 16 planks
    var rows = 16, ph = S / rows, r;
    var grain = fbm(S, S, 3, 96, 3, rand), fine = noise2(S, S, 10, S / 3, rand), blot = fbm(S, S, 5, 5, 4, rand);
    var joints = [], tones = [], offs = [];
    for (r = 0; r < rows; r++) {
      var j0 = rand() * S, j1 = (j0 + S * (0.35 + rand() * 0.3)) % S;
      joints.push([Math.min(j0, j1), Math.max(j0, j1)]);
      tones.push([0.78 + rand() * 0.42, 0.78 + rand() * 0.42, rand() * 0.14, rand() * 0.14]);
      offs.push((rand() * S) | 0);
    }
    var HT = new Float32Array(S * S), RG = new Float32Array(S * S), gap = Math.max(1, S / 640);
    var col = rgbCanvas(S, S, function (i, x, y, o) {
      var rr = Math.min(rows - 1, (y / ph) | 0), ly = y - rr * ph, J = joints[rr];
      var seg = (x >= J[0] && x < J[1]) ? 0 : 1, tone = tones[rr][seg], warm = tones[rr][seg + 2];
      var gi = y * S + ((x + offs[rr]) % S), g = grain[gi] * 0.7 + fine[gi] * 0.3;
      var dEdge = Math.min(ly, ph - ly, Math.abs(x - J[0]), Math.abs(x - J[1]));
      var e = smooth(gap * 0.4, gap * 1.7, dEdge);
      var b = blot[i], wear = smooth(0.5, 0.76, b), stain = smooth(0.42, 0.2, b);
      var k = tone * (0.7 + 0.6 * g) * (1 - 0.35 * stain);
      var R = (100 + warm * 34) * k, G = 70 * k, B = (47 - warm * 20) * k;
      R += (138 - R) * wear * 0.3; G += (112 - G) * wear * 0.3; B += (84 - B) * wear * 0.3;
      var m = 0.18 + 0.82 * e;
      o[0] = R * m; o[1] = G * m; o[2] = B * m;
      HT[i] = e * (0.8 + 0.2 * g);
      RG[i] = e < 0.5 ? 0.92 : Math.min(0.9, Math.max(0.2, 0.36 + (g - 0.5) * 0.4 + wear * 0.28 - stain * 0.06));
    });
    var rough = rgbCanvas(S, S, function (i, x, y, o) { o[0] = o[1] = o[2] = RG[i] * 255; });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, 2.4 * S / 1024)), roughnessMap: tex(rough) };
  }

  function brickTextures(S, rand) {           // running bond, one tile = 1.8 m: 8 bricks × 24 courses
    var cols = 8, rows = 24, bw = S / cols, bh = S / rows, mort = S * 0.0034, i;
    var n1 = fbm(S, S, 48, 48, 3, rand), n2 = fbm(S, S, 5, 5, 3, rand);
    var pal = [[134, 62, 46], [120, 54, 42], [148, 76, 54], [102, 48, 40], [86, 52, 44], [152, 88, 60], [126, 68, 52], [112, 58, 50]];
    var bc = [], bt = [];
    for (i = 0; i < cols * rows; i++) { bc.push(pal[(rand() * pal.length) | 0]); bt.push(0.72 + rand() * 0.5); }
    var HT = new Float32Array(S * S);
    var col = rgbCanvas(S, S, function (i, x, y, o) {
      var r = Math.min(rows - 1, (y / bh) | 0), xx = (x + (r % 2) * bw * 0.5) % S, c = Math.min(cols - 1, (xx / bw) | 0);
      var lx = xx - c * bw, ly = y - r * bh, d = Math.min(lx, bw - lx, ly, bh - ly);
      var e = smooth(mort, mort + S * 0.003, d + (n1[i] - 0.5) * S * 0.004);
      var id = r * cols + c, p = bc[id], t = bt[id] * (0.78 + 0.44 * n1[i]) * (0.82 + 0.36 * n2[i]);
      var mk = 0.7 + 0.4 * n1[i];
      o[0] = 108 * mk + (p[0] * t - 108 * mk) * e;
      o[1] = 100 * mk + (p[1] * t - 100 * mk) * e;
      o[2] = 92 * mk + (p[2] * t - 92 * mk) * e;
      HT[i] = 0.22 + (0.5 + 0.3 * n1[i]) * e;
    });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, 3.2 * S / 1024)) };
  }

  function woodTextures(S, rand) {            // grain along U, one tile = 1 m
    var g1 = fbm(S, S, 3, 64, 3, rand), g2 = noise2(S, S, 8, S / 2, rand), w = fbm(S, S, 3, 3, 2, rand);
    var HT = new Float32Array(S * S);
    var col = rgbCanvas(S, S, function (i, x, y, o) {
      var rings = 0.5 + 0.5 * Math.sin((y / S) * 2 * PI * 14 + w[i] * 16);
      var g = g1[i] * 0.5 + g2[i] * 0.2 + rings * 0.3, k = 0.6 + 0.75 * g;
      o[0] = 96 * k; o[1] = 57 * k; o[2] = 34 * k; HT[i] = g;
    });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, 1.2 * S / 512)) };
  }

  function panelTextures(W, H, rand) {        // raised-panel wainscot, one tile = 0.6 m × full height
    var g1 = fbm(W, H, 40, 3, 3, rand), HT = new Float32Array(W * H);
    var st = W * 0.11, rt = H * 0.085, rb = H * 0.13, bev = W * 0.06;
    var col = rgbCanvas(W, H, function (i, x, y, o) {
      var d = Math.min(Math.min(x, W - 1 - x) - st, y - rt, H - 1 - y - rb), h;
      if (d < 0) h = 1; else if (d < bev) h = 1 - 0.55 * (d / bev); else if (d < bev * 2) h = 0.45 + 0.35 * ((d - bev) / bev); else h = 0.8;
      var g = g1[i], k = (0.68 + 0.64 * g) * (d >= 0 && d < bev ? 0.74 : 1);
      o[0] = 82 * k; o[1] = 48 * k; o[2] = 29 * k; HT[i] = h + g * 0.03;
    });
    return { map: tex(col, true), normalMap: tex(normalCanvas(W, H, HT, 5 * W / 256)) };
  }

  function ceilTextures(S, rand) {            // pressed-tin tiles, one tile = 0.6 m
    var n = fbm(S, S, 24, 24, 2, rand), HT = new Float32Array(S * S);
    var col = rgbCanvas(S, S, function (i, x, y, o) {
      var u = x / S - 0.5, v = y / S - 0.5, r = Math.sqrt(u * u + v * v), m = Math.max(Math.abs(u), Math.abs(v)), h = 0.5;
      if (m > 0.47) h = 0.15; else if (m > 0.4 && m < 0.44) h = 0.8;
      if (r < 0.3) h = 0.5 + 0.5 * Math.cos(r / 0.3 * PI / 2);
      h += 0.25 * Math.exp(-Math.pow((r - 0.34) / 0.014, 2));
      var k = (0.82 + 0.3 * n[i]) * (0.7 + 0.3 * h);
      o[0] = 60 * k; o[1] = 52 * k; o[2] = 44 * k; HT[i] = h;
    });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, 3.5 * S / 256)) };
  }

  function rugTexture(W, H, rand) {
    var c = mkCanvas(W, H), g = c.getContext('2d'), u = W / 100, i, x, y;
    g.fillStyle = '#2a1016'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#12121c'; g.fillRect(1.5 * u, 1.5 * u, W - 3 * u, H - 3 * u);
    g.fillStyle = '#6e5c3c'; g.fillRect(2.6 * u, 2.6 * u, W - 5.2 * u, H - 5.2 * u);
    g.fillStyle = '#191726'; g.fillRect(3.2 * u, 3.2 * u, W - 6.4 * u, H - 6.4 * u);
    function diamond(cx, cy, rx, ry, fill) { g.fillStyle = fill; g.beginPath(); g.moveTo(cx, cy - ry); g.lineTo(cx + rx, cy); g.lineTo(cx, cy + ry); g.lineTo(cx - rx, cy); g.closePath(); g.fill(); }
    var nx = 26, ny = Math.round(nx * H / W);
    for (i = 0; i < nx; i++) { x = 6 * u + (W - 12 * u) * i / (nx - 1); diamond(x, 5.6 * u, 1.3 * u, 1.5 * u, i % 2 ? '#7a2a2c' : '#70603e'); diamond(x, H - 5.6 * u, 1.3 * u, 1.5 * u, i % 2 ? '#7a2a2c' : '#70603e'); }
    for (i = 0; i < ny; i++) { y = 6 * u + (H - 12 * u) * i / (ny - 1); diamond(5.6 * u, y, 1.5 * u, 1.3 * u, i % 2 ? '#70603e' : '#7a2a2c'); diamond(W - 5.6 * u, y, 1.5 * u, 1.3 * u, i % 2 ? '#70603e' : '#7a2a2c'); }
    g.fillStyle = '#6e5c3c'; g.fillRect(8 * u, 8 * u, W - 16 * u, H - 16 * u);
    g.fillStyle = '#431519'; g.fillRect(8.6 * u, 8.6 * u, W - 17.2 * u, H - 17.2 * u);
    for (y = 0; y < 9; y++) for (x = 0; x < 15; x++) {       // field lattice
      var px = 12 * u + (W - 24 * u) * (x + (y % 2) * 0.5) / 14.5, py = 12 * u + (H - 24 * u) * y / 8;
      if (px > W - 11 * u) continue;
      diamond(px, py, 1.9 * u, 2.4 * u, '#34101a'); diamond(px, py, 0.9 * u, 1.2 * u, (x + y) % 3 ? '#685638' : '#1d2a3c');
    }
    diamond(W / 2, H / 2, 20 * u, H * 0.36, '#191726'); diamond(W / 2, H / 2, 18.6 * u, H * 0.335, '#6e5c3c');
    diamond(W / 2, H / 2, 17.6 * u, H * 0.315, '#521a1e'); diamond(W / 2, H / 2, 9 * u, H * 0.16, '#1d2a3c'); diamond(W / 2, H / 2, 5 * u, H * 0.09, '#70603e');
    var id = g.getImageData(0, 0, W, H), d = id.data;         // pile noise + wear
    var n = fbm(W, H, 6, 4, 3, rand);
    for (i = 0; i < W * H; i++) {
      var k = (0.8 + rand() * 0.32) * (0.78 + 0.4 * n[i]);
      d[i * 4] *= k; d[i * 4 + 1] *= k; d[i * 4 + 2] *= k;
    }
    g.putImageData(id, 0, 0);
    var t = tex(c, true, true); return t;
  }

  // pictures, posters, chalkboard, dartboard — all invented content. Logical size 1024.
  var AT = { posterA: [0, 0, 256, 384], posterB: [256, 0, 256, 384], chalk: [512, 0, 384, 512], rules: [896, 0, 128, 384],
             dart: [0, 384, 512, 512], picC: [512, 512, 384, 256], picD: [512, 768, 384, 256], sign: [0, 896, 512, 128] };
  function atlasTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), i;
    g.scale(S / 1024, S / 1024);
    g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, 1024, 1024);
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    var DISPLAY = 'Impact, "Arial Black", "DejaVu Sans", sans-serif', SERIF = 'Georgia, "Times New Roman", serif';
    var CHALK = '"Segoe Print", "Comic Sans MS", "Bradley Hand", cursive';
    // poster A — pool night
    g.fillStyle = '#d6c498'; g.fillRect(0, 0, 256, 384);
    g.strokeStyle = '#5c1c14'; g.lineWidth = 6; g.strokeRect(11, 11, 234, 362); g.lineWidth = 2; g.strokeRect(20, 20, 216, 344);
    g.fillStyle = '#5c1c14'; g.font = 'bold 50px ' + DISPLAY; g.fillText('POOL', 128, 76); g.fillText('NIGHT', 128, 126);
    g.fillStyle = '#141414'; g.beginPath(); g.arc(128, 214, 64, 0, 7); g.fill();
    g.fillStyle = '#f1ead6'; g.beginPath(); g.arc(128, 198, 27, 0, 7); g.fill();
    g.fillStyle = '#141414'; g.font = 'bold 40px ' + SERIF; g.fillText('8', 128, 212);
    g.fillStyle = 'rgba(255,255,255,0.35)'; g.beginPath(); g.ellipse(102, 176, 14, 7, -0.7, 0, 7); g.fill();
    g.fillStyle = '#5c1c14'; g.font = 'bold 21px ' + SERIF; g.fillText('EVERY THURSDAY', 128, 312);
    g.font = 'italic 18px ' + SERIF; g.fillText('winner drinks free', 128, 342);
    // poster B — live music sunburst
    g.save(); g.beginPath(); g.rect(256, 0, 256, 384); g.clip();
    g.fillStyle = '#efd9a0'; g.fillRect(256, 0, 256, 384);
    for (i = 0; i < 24; i++) { g.fillStyle = i % 2 ? '#d9772a' : '#e9b650'; g.beginPath(); g.moveTo(384, 250); g.arc(384, 250, 420, i * PI / 12, (i + 1) * PI / 12); g.closePath(); g.fill(); }
    g.fillStyle = '#12494e'; g.fillRect(256, 250, 256, 134);
    g.fillStyle = '#f3e6c0'; g.beginPath(); g.arc(384, 250, 58, PI, 0); g.fill();
    g.fillStyle = '#12494e'; g.font = 'bold 44px ' + DISPLAY; g.fillText('LIVE', 384, 70); g.fillText('MUSIC', 384, 118);
    g.fillStyle = '#f3e6c0'; g.font = 'bold 30px ' + DISPLAY; g.fillText('FRI & SAT', 384, 306); g.font = 'italic 19px ' + SERIF; g.fillText('doors at nine', 384, 344);
    g.restore();
    // chalkboard
    g.fillStyle = '#18201e'; g.fillRect(512, 0, 384, 512);
    for (i = 0; i < 60; i++) { g.strokeStyle = 'rgba(220,225,215,' + (0.015 + rand() * 0.035) + ')'; g.lineWidth = 8 + rand() * 30; g.beginPath(); var sx = 512 + rand() * 384, sy = rand() * 512; g.moveTo(sx, sy); g.lineTo(sx + (rand() - 0.5) * 220, sy + (rand() - 0.5) * 60); g.stroke(); }
    g.fillStyle = '#f0e9d6'; g.font = 'bold 40px ' + CHALK; g.fillText('TONIGHT', 704, 62);
    g.strokeStyle = '#f0e9d6'; g.lineWidth = 3; g.beginPath(); g.moveTo(590, 78); g.lineTo(818, 78); g.stroke();
    var menu = [['Cheeseburger', '9'], ['Loaded nachos', '7'], ['Hot wings x8', '8'], ['Pickled eggs', '2']], tap = [['House lager', '4'], ['Black stout', '5'], ['Amber ale', '5']];
    g.font = '25px ' + CHALK;
    function line(a, b, y, colr) { g.fillStyle = colr; g.textAlign = 'left'; g.fillText(a, 540, y); g.textAlign = 'right'; g.fillText(b, 868, y); g.textAlign = 'center'; }
    menu.forEach(function (m, k) { line(m[0], m[1], 124 + k * 40, '#e9e4d2'); });
    g.fillStyle = '#f2c94c'; g.font = 'bold 30px ' + CHALK; g.fillText('~ ON TAP ~', 704, 306);
    g.font = '25px ' + CHALK; tap.forEach(function (m, k) { line(m[0], m[1], 348 + k * 38, '#e9e4d2'); });
    g.fillStyle = '#ef8fa0'; g.font = 'bold 23px ' + CHALK; g.fillText('LOSER BUYS THE ROUND', 704, 488);
    // house rules strip
    g.fillStyle = '#cdbf9a'; g.fillRect(896, 0, 128, 384); g.strokeStyle = '#3a2a1c'; g.lineWidth = 4; g.strokeRect(904, 8, 112, 368);
    g.fillStyle = '#3a2a1c'; g.font = 'bold 21px ' + SERIF; g.fillText('HOUSE', 960, 44); g.fillText('RULES', 960, 68);
    g.font = '11px ' + SERIF;
    ['Call the eight.', 'No drinks on', 'the cloth.', 'Chalk off', 'the table.', 'Coins on the', 'rail = next up.', 'Lose with', 'a smile.', 'Tip your', 'bartender.'].forEach(function (s, k) { g.fillText(s, 960, 104 + k * 24); });
    // dartboard
    g.fillStyle = '#0d0d0d'; g.fillRect(0, 384, 512, 512);
    var order = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5], cx = 256, cy = 640;
    function wedge(r0, r1, a0, a1, fill) { g.fillStyle = fill; g.beginPath(); g.arc(cx, cy, r1, a0, a1); g.arc(cx, cy, r0, a1, a0, true); g.closePath(); g.fill(); }
    g.fillStyle = '#101010'; g.beginPath(); g.arc(cx, cy, 250, 0, 7); g.fill();
    for (i = 0; i < 20; i++) {
      var a0 = -PI / 2 + (i - 0.5) * PI / 10, a1 = a0 + PI / 10;
      wedge(18, 190, a0, a1, i % 2 ? '#e2d5b2' : '#161616');
      wedge(108, 120, a0, a1, i % 2 ? '#1c7a3c' : '#b0222b'); wedge(178, 190, a0, a1, i % 2 ? '#1c7a3c' : '#b0222b');
      g.strokeStyle = 'rgba(190,190,190,0.7)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(cx + Math.cos(a0) * 18, cy + Math.sin(a0) * 18); g.lineTo(cx + Math.cos(a0) * 190, cy + Math.sin(a0) * 190); g.stroke();
      g.fillStyle = '#e8e8e8'; g.font = 'bold 26px ' + SERIF; var am = a0 + PI / 20; g.fillText(String(order[i]), cx + Math.cos(am) * 218, cy + Math.sin(am) * 218 + 9);
    }
    g.fillStyle = '#1c7a3c'; g.beginPath(); g.arc(cx, cy, 18, 0, 7); g.fill(); g.fillStyle = '#b0222b'; g.beginPath(); g.arc(cx, cy, 8, 0, 7); g.fill();
    g.strokeStyle = 'rgba(190,190,190,0.7)'; [18, 108, 120, 178, 190].forEach(function (r) { g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); });
    // picture C — dusk hills
    var gr = g.createLinearGradient(0, 512, 0, 768); gr.addColorStop(0, '#2b2f5a'); gr.addColorStop(0.5, '#c9654a'); gr.addColorStop(0.75, '#f0b060');
    g.fillStyle = gr; g.fillRect(512, 512, 384, 256);
    g.fillStyle = '#ffe6a8'; g.beginPath(); g.arc(770, 676, 26, 0, 7); g.fill();
    g.save(); g.beginPath(); g.rect(512, 512, 384, 256); g.clip();
    [['#5a3550', 690, 26, 0.021], ['#3a2440', 712, 20, 0.033], ['#1f1a2c', 736, 14, 0.05]].forEach(function (L, k) {
      g.fillStyle = L[0]; g.beginPath(); g.moveTo(512, 768);
      for (i = 0; i <= 384; i += 8) g.lineTo(512 + i, L[1] - L[2] * Math.sin(i * L[3] + k * 2.1) - L[2] * 0.5 * Math.sin(i * L[3] * 2.7 + k));
      g.lineTo(896, 768); g.closePath(); g.fill();
    });
    g.restore();
    // picture D — sailboat
    gr = g.createLinearGradient(0, 768, 0, 1024); gr.addColorStop(0, '#9fc2c8'); gr.addColorStop(0.6, '#d8e2cc'); gr.addColorStop(0.61, '#2c5c70'); gr.addColorStop(1, '#173a4c');
    g.fillStyle = gr; g.fillRect(512, 768, 384, 256);
    g.fillStyle = '#f2ead8'; g.beginPath(); g.moveTo(700, 800); g.lineTo(700, 912); g.lineTo(636, 912); g.closePath(); g.fill();
    g.fillStyle = '#d9493a'; g.beginPath(); g.moveTo(708, 822); g.lineTo(708, 912); g.lineTo(764, 912); g.closePath(); g.fill();
    g.fillStyle = '#3a2418'; g.beginPath(); g.moveTo(626, 920); g.lineTo(776, 920); g.lineTo(756, 942); g.lineTo(646, 942); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.35)'; g.lineWidth = 2; for (i = 0; i < 9; i++) { g.beginPath(); var wx = 530 + rand() * 330, wy = 936 + rand() * 76; g.moveTo(wx, wy); g.lineTo(wx + 22 + rand() * 30, wy); g.stroke(); }
    // tavern sign
    g.fillStyle = '#10301f'; g.fillRect(0, 896, 512, 128); g.strokeStyle = '#c9a24e'; g.lineWidth = 5; g.strokeRect(8, 904, 496, 112); g.lineWidth = 1.5; g.strokeRect(16, 912, 480, 96);
    g.fillStyle = '#d8b25a'; g.font = 'bold 46px ' + SERIF; g.fillText('THE CROOKED CUE', 256, 966); g.font = 'italic 20px ' + SERIF; g.fillText('pool  ·  ales  ·  est. 1974', 256, 998);
    var t = tex(c, true, true); return t;
  }

  // self-lit panels. Logical size 512.
  var EM = { exit: [0, 0, 256, 128], marquee: [256, 0, 256, 128], screen: [0, 128, 256, 256], juke: [256, 128, 256, 384], win: [0, 384, 256, 128] };
  function emissiveTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), i, j;
    g.scale(S / 512, S / 512);
    g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512);
    g.textAlign = 'center';
    var SANS = '"Arial Black", Impact, "DejaVu Sans", sans-serif';
    // exit sign
    g.fillStyle = '#0a6a2c'; g.fillRect(0, 0, 256, 128); g.strokeStyle = '#d8ffe0'; g.lineWidth = 5; g.strokeRect(10, 10, 236, 108);
    g.fillStyle = '#eafff0'; g.font = 'bold 78px ' + SANS; g.fillText('EXIT', 128, 92);
    // arcade marquee
    var gr = g.createLinearGradient(256, 0, 512, 128); gr.addColorStop(0, '#ff2a8a'); gr.addColorStop(1, '#ffb020');
    g.fillStyle = gr; g.fillRect(256, 0, 256, 128);
    g.fillStyle = '#14062a'; g.font = 'italic bold 40px ' + SANS; g.fillText('CUE', 384, 54); g.fillText('BLASTER', 384, 102);
    g.fillStyle = '#fff6c0'; g.font = 'italic bold 40px ' + SANS; g.fillText('CUE', 381, 51); g.fillText('BLASTER', 381, 99);
    // arcade screen
    g.fillStyle = '#03051a'; g.fillRect(0, 128, 256, 256);
    for (i = 0; i < 40; i++) { g.fillStyle = 'rgba(255,255,255,' + (0.2 + rand() * 0.5) + ')'; g.fillRect(rand() * 252, 130 + rand() * 250, 2, 2); }
    var cols = ['#ff4a6a', '#ffd23a', '#3ae0ff', '#7dff6a'];
    for (j = 0; j < 4; j++) for (i = 0; i < 8; i++) { if ((i * 7 + j * 3) % 11 === 0) continue; g.fillStyle = cols[j]; g.fillRect(34 + i * 24, 176 + j * 24, 14, 10); g.fillRect(38 + i * 24, 172 + j * 24, 6, 4); }
    g.fillStyle = '#e8f2ff'; g.fillRect(116, 344, 26, 8); g.fillRect(125, 336, 8, 8); g.fillRect(128, 300, 3, 18);
    g.fillStyle = '#ffffff'; g.font = 'bold 15px "Courier New", monospace'; g.fillText('SCORE 048200', 128, 150); g.fillStyle = '#7dff6a'; g.fillText('INSERT COIN', 128, 376);
    g.fillStyle = 'rgba(0,0,0,0.25)'; for (i = 128; i < 384; i += 3) g.fillRect(0, i, 256, 1);
    // jukebox front: arch of colour bands, title cards, speaker grille
    g.fillStyle = '#120a06'; g.fillRect(256, 128, 256, 384);
    var jc = ['#ff8a1a', '#ffe24a', '#ff3a78', '#35e0d0'];
    g.lineCap = 'butt';
    for (i = 0; i < 4; i++) { var rr = 116 - i * 15; g.strokeStyle = jc[i]; g.lineWidth = 12; g.beginPath(); g.moveTo(384 - rr, 500); g.lineTo(384 - rr, 256); g.arc(384, 256, rr, PI, 0); g.lineTo(384 + rr, 500); g.stroke(); }
    g.fillStyle = '#f4e8c0'; g.fillRect(336, 236, 96, 74);
    g.fillStyle = '#7a2a1a'; for (i = 0; i < 6; i++) { g.fillRect(340, 242 + i * 11, 42, 6); g.fillRect(386, 242 + i * 11, 42, 6); }
    g.fillStyle = '#c98a2a'; g.beginPath(); g.arc(384, 196, 24, 0, 7); g.fill(); g.fillStyle = '#120a06'; g.beginPath(); g.arc(384, 196, 7, 0, 7); g.fill();
    g.fillStyle = '#2a1608'; g.fillRect(336, 326, 96, 168); g.strokeStyle = '#c98a2a'; g.lineWidth = 2; for (i = 0; i < 12; i++) { g.beginPath(); g.moveTo(340, 336 + i * 13); g.lineTo(428, 336 + i * 13); g.stroke(); }
    // window: night street glow through the glass
    gr = g.createLinearGradient(0, 384, 0, 512); gr.addColorStop(0, '#0c1f55'); gr.addColorStop(1, '#2a56a8');
    g.fillStyle = gr; g.fillRect(0, 384, 256, 128);
    g.fillStyle = 'rgba(4,8,30,0.6)'; g.fillRect(20, 452, 60, 60); g.fillRect(96, 430, 44, 82); g.fillRect(170, 462, 70, 50);
    [[60, 440, 16, '255,190,110'], [150, 420, 22, '120,210,255'], [214, 448, 14, '255,120,160'], [112, 470, 10, '255,220,150'], [30, 410, 9, '160,200,255']].forEach(function (b) {
      var rg = g.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]); rg.addColorStop(0, 'rgba(' + b[3] + ',0.95)'); rg.addColorStop(1, 'rgba(' + b[3] + ',0)');
      g.fillStyle = rg; g.fillRect(b[0] - b[2], b[1] - b[2], b[2] * 2, b[2] * 2);
    });
    return tex(c, true, true);
  }

  // Painted equirect "room" environment used by every bar material (see done/bar.md): the game's baked
  // scene.environment is captured just above the felt, which would light the whole room green from below.
  // Directions follow the real room: +x bar glow, -z magenta neon, +z cyan/blue windows, -x amber jukebox.
  function roomEnvTexture() {
    var W = 512, Hh = 256, c = mkCanvas(W, Hh), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, Hh);
    gr.addColorStop(0, '#17110c'); gr.addColorStop(0.24, '#1d1510'); gr.addColorStop(0.27, '#3b2319'); gr.addColorStop(0.495, '#45291d');
    gr.addColorStop(0.505, '#20150e'); gr.addColorStop(0.62, '#1b120c'); gr.addColorStop(0.64, '#2e1d12'); gr.addColorStop(1, '#3a2616');
    g.fillStyle = gr; g.fillRect(0, 0, W, Hh);
    g.globalCompositeOperation = 'lighter';
    function blob(u, elev, ru, rv, rgb, a) {
      [-1, 0, 1].forEach(function (k) {
        g.save(); g.translate((u + k) * W, (0.5 - elev / PI) * Hh); g.scale(ru * W, rv * Hh);
        var rg = g.createRadialGradient(0, 0, 0, 0, 0, 1); rg.addColorStop(0, 'rgba(' + rgb + ',' + a + ')'); rg.addColorStop(0.4, 'rgba(' + rgb + ',' + a * 0.45 + ')'); rg.addColorStop(1, 'rgba(' + rgb + ',0)');
        g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
      });
    }
    var top = g.createLinearGradient(0, 0, 0, 56); top.addColorStop(0, 'rgba(255,214,160,0.85)'); top.addColorStop(1, 'rgba(255,214,160,0)');
    g.fillStyle = top; g.fillRect(0, 0, W, 56);
    blob(0.5, 0.2, 0.12, 0.1, '255,170,90', 0.9);                                            // bar
    blob(0.25, 0.36, 0.06, 0.06, '255,50,160', 0.9);                                         // 8 BALL neon
    blob(0.75, 0.3, 0.05, 0.07, '60,200,255', 0.7); blob(0.68, 0.3, 0.03, 0.08, '60,110,255', 0.5); blob(0.82, 0.3, 0.03, 0.08, '60,110,255', 0.5);
    blob(0, 0.36, 0.05, 0.07, '255,150,40', 0.85); blob(0.02, 0.05, 0.04, 0.08, '255,150,100', 0.5);
    [0.125, 0.375, 0.625, 0.875].forEach(function (u) { blob(u, 0.3, 0.022, 0.035, '255,180,110', 0.8); });
    var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.mapping = THREE.EquirectangularReflectionMapping;
    return t;
  }

  function shadeGradient() {        // lathe v: 0 = rim, 1 = crown (next to the bulb)
    var c = mkCanvas(4, 64), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.4, '#d0d0d0'); gr.addColorStop(1, '#909090');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
    return tex(c, true, true);
  }
  function radialTexture() {
    var c = mkCanvas(64, 64), g = c.getContext('2d'), rg = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.25, 'rgba(255,255,255,0.5)'); rg.addColorStop(0.6, 'rgba(255,255,255,0.12)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = '#000'; g.fillRect(0, 0, 64, 64); g.fillStyle = rg; g.fillRect(0, 0, 64, 64);
    return tex(c, true, true);
  }

  // ------------------------------------------------------------------ geometry helpers
  var _m = new THREE.Matrix4(), _e = new THREE.Euler();
  function xf(g, x, y, z, rx, ry, rz) {
    _m.makeRotationFromEuler(_e.set(rx || 0, ry || 0, rz || 0)); _m.setPosition(x || 0, y || 0, z || 0);
    return g.applyMatrix4(_m);
  }
  function mergeGeoms(list) {
    var names = Object.keys(list[0].attributes), nV = 0, nI = 0, i, k;
    for (i = 0; i < list.length; i++) { var c = list[i].attributes.position.count; nV += c; nI += list[i].index ? list[i].index.count : c; }
    var arrays = {}, sizes = {};
    names.forEach(function (n) { sizes[n] = list[0].attributes[n].itemSize; arrays[n] = new Float32Array(nV * sizes[n]); });
    var idx = nV > 65535 ? new Uint32Array(nI) : new Uint16Array(nI), vo = 0, io = 0;
    for (i = 0; i < list.length; i++) {
      var g = list[i], cnt = g.attributes.position.count;
      for (k = 0; k < names.length; k++) { var a = g.attributes[names[k]]; if (a) arrays[names[k]].set(a.array.subarray(0, cnt * sizes[names[k]]), vo * sizes[names[k]]); }
      if (g.index) { var ia = g.index.array; for (k = 0; k < ia.length; k++) idx[io++] = ia[k] + vo; }
      else for (k = 0; k < cnt; k++) idx[io++] = vo + k;
      vo += cnt; g.dispose();
    }
    var out = new THREE.BufferGeometry();
    names.forEach(function (n) { out.setAttribute(n, new THREE.BufferAttribute(arrays[n], sizes[n])); });
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }
  function scaleUV(g, ru, rv) { var uv = g.attributes.uv, i; for (i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv); }
  function rectUV(g, r, S) { var uv = g.attributes.uv, i; for (i = 0; i < uv.count; i++) uv.setXY(i, (r[0] + uv.getX(i) * r[2]) / S, 1 - (r[1] + (1 - uv.getY(i)) * r[3]) / S); }

  // neon lettering: single-stroke glyphs in a 0.6 × 1 box
  function arcPts(cx, cy, rx, ry, a0, a1, n) { var o = [], i; for (i = 0; i <= n; i++) { var a = a0 + (a1 - a0) * i / n; o.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); } return o; }
  function ring(cx, cy, rx, ry, n) { return arcPts(cx, cy, rx, ry, 0, 2 * PI * (1 - 1 / n), n - 1); }
  var P_ST = [[0, 0], [0, 1]].concat(arcPts(0.33, 0.74, 0.26, 0.26, PI / 2, -PI / 2, 8), [[0, 0.48]]);
  var GLYPH = {
    O: [{ c: true, p: ring(0.3, 0.5, 0.3, 0.5, 22) }],
    P: [{ p: P_ST }],
    R: [{ p: P_ST }, { p: [[0.2, 0.48], [0.58, 0]] }],
    E: [{ p: [[0.56, 1], [0, 1], [0, 0], [0.56, 0]] }, { p: [[0, 0.5], [0.44, 0.5]] }],
    N: [{ p: [[0, 0], [0, 1], [0.58, 0], [0.58, 1]] }],
    B: [{ p: [[0, 0], [0, 1]].concat(arcPts(0.3, 0.76, 0.24, 0.24, PI / 2, -PI / 2, 8), [[0, 0.52]]) },
        { p: arcPts(0.32, 0.26, 0.27, 0.26, PI / 2, -PI / 2, 8).concat([[0, 0]]) }],
    A: [{ p: [[0, 0], [0.3, 1], [0.6, 0]] }, { p: [[0.13, 0.36], [0.47, 0.36]] }],
    L: [{ p: [[0, 1], [0, 0], [0.52, 0]] }],
    C: [{ p: arcPts(0.31, 0.5, 0.31, 0.5, PI * 0.28, PI * 1.72, 14) }],
    D: [{ c: true, p: [[0, 0], [0, 1]].concat(arcPts(0.2, 0.5, 0.38, 0.5, PI / 2, -PI / 2, 10)) }],
    '8': [{ c: true, p: ring(0.3, 0.76, 0.22, 0.24, 16) }, { c: true, p: ring(0.3, 0.27, 0.27, 0.27, 18) }]
  };
  var ADV = 0.82;
  function textWidth(s, h) { return (s.length * ADV - (ADV - 0.6)) * h; }
  function textStrokes(s, h, x0, y0) {
    var out = [], i;
    for (i = 0; i < s.length; i++) (GLYPH[s[i]] || []).forEach(function (st) {
      out.push({ c: !!st.c, p: st.p.map(function (p) { return [x0 + (i * ADV + p[0]) * h, y0 + p[1] * h]; }) });
    });
    return out;
  }
  function roundPoly(pts, closed, rc) {
    var n = pts.length, out = [], i, k;
    for (i = 0; i < n; i++) {
      var p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      if (!closed && (i === 0 || i === n - 1)) { out.push(p); continue; }
      var d0x = p[0] - a[0], d0y = p[1] - a[1], d1x = b[0] - p[0], d1y = b[1] - p[1];
      var l0 = Math.sqrt(d0x * d0x + d0y * d0y), l1 = Math.sqrt(d1x * d1x + d1y * d1y);
      if ((d0x * d1x + d0y * d1y) / (l0 * l1) > 0.86) { out.push(p); continue; }
      var r = Math.min(rc, l0 * 0.45, l1 * 0.45);
      var sx = p[0] - d0x / l0 * r, sy = p[1] - d0y / l0 * r, ex = p[0] + d1x / l1 * r, ey = p[1] + d1y / l1 * r;
      for (k = 0; k <= 4; k++) { var t = k / 4, u = 1 - t; out.push([u * u * sx + 2 * u * t * p[0] + t * t * ex, u * u * sy + 2 * u * t * p[1] + t * t * ey]); }
    }
    return out;
  }
  function tubeGeom(pts, closed, rad, radial, z) {     // planar tube in the local XY plane
    var n = pts.length, pos = [], nor = [], uv = [], idx = [], i, k;
    for (i = 0; i < n; i++) {
      var a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
      var tx = b[0] - a[0], ty = b[1] - a[1], l = Math.sqrt(tx * tx + ty * ty) || 1; tx /= l; ty /= l;
      for (k = 0; k < radial; k++) {
        var an = k / radial * 2 * PI, c = Math.cos(an), s = Math.sin(an);
        pos.push(pts[i][0] - ty * c * rad, pts[i][1] + tx * c * rad, z + s * rad);
        nor.push(-ty * c, tx * c, s); uv.push(i / n, k / radial);
      }
    }
    var segs = closed ? n : n - 1;
    for (i = 0; i < segs; i++) { var i1 = (i + 1) % n; for (k = 0; k < radial; k++) { var k1 = (k + 1) % radial; idx.push(i * radial + k, i1 * radial + k, i1 * radial + k1, i * radial + k, i1 * radial + k1, i * radial + k1); } }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    return g;
  }

  // ====================================================================================== build
  function build(opts) {
    opts = opts || {};
    var quality = opts.quality || 'medium', lowQ = quality === 'low', highQ = quality === 'high';
    var CFG = DC.CFG, ROOM = CFG.ROOM, HX = ROOM.halfX, HZ = ROOM.halfZ, H = ROOM.height;
    var SEG = lowQ ? 8 : 16, rand = mulberry(8128);
    var group = new THREE.Group(); group.name = 'DC.Bar';
    var WAIN = 1.05;                                   // wainscot height
    // bar counter, in the E-wall frame (x = along the wall = world z, z = distance from the wall)
    var BAR = { a0: -2.7, a1: 2.5, backD: 0.36, body0: 1.05, body1: 1.5, top0: 1.0, top1: 1.6, stool: 1.75, topY: 1.11 };
    var BL = BAR.a1 - BAR.a0, BC = (BAR.a0 + BAR.a1) / 2;
    var WIN = { xs: [-1.7, 1.7], w: 1.15, h: 1.25, cy: 1.85 };
    var RUG = { hx: Math.min(2.15, CFG.OUTER_HALF_X + 0.9), hz: Math.min(1.5, CFG.OUTER_HALF_Z + 0.8) };
    var LAMP_X = [-0.78, 0, 0.78], LAMP_RIM = 1.715;

    // ---------------------------------------------------------------- lightmap (static fill for the shell)
    var LMS = lowQ ? 512 : 1024, lmC = mkCanvas(LMS, LMS), lg = lmC.getContext('2d');
    lg.scale(LMS / 1024, LMS / 1024); lg.fillStyle = '#000'; lg.fillRect(0, 0, 1024, 1024);
    lg.globalCompositeOperation = 'lighter';
    var BAND = { N: 0, S: 1, W: 2, E: 3 };
    function wallLen(w) { return (w === 'N' || w === 'S') ? 2 * HX : 2 * HZ; }
    function wallPx(w, a, y) { var L = wallLen(w); return [(a + L / 2) / L * 1024, BAND[w] * 128 + 6 + (1 - y / H) * 116]; }
    function blob(px, py, rx, ry, rgb, alpha) {
      lg.save(); lg.translate(px, py); lg.scale(rx, ry);
      var rg = lg.createRadialGradient(0, 0, 0, 0, 0, 1);
      rg.addColorStop(0, 'rgba(' + rgb + ',' + alpha + ')'); rg.addColorStop(0.45, 'rgba(' + rgb + ',' + alpha * 0.4 + ')'); rg.addColorStop(1, 'rgba(' + rgb + ',0)');
      lg.fillStyle = rg; lg.beginPath(); lg.arc(0, 0, 1, 0, 7); lg.fill(); lg.restore();
    }
    function lmWall(w, a, y, rM, rgb, alpha, ryM) {
      var p = wallPx(w, a, y);
      lg.save(); lg.beginPath(); lg.rect(0, BAND[w] * 128 + 1, 1024, 126); lg.clip();
      blob(p[0], p[1], rM / wallLen(w) * 1024, (ryM || rM) / H * 116, rgb, alpha); lg.restore();
    }
    function lmFlat(off, x, z, rxM, rzM, rgb, alpha) {    // off: 0 = floor, 512 = ceiling
      lg.save(); lg.beginPath(); lg.rect(off + 1, 513, 510, 510); lg.clip();
      blob(off + 4 + (x + HX) / (2 * HX) * 504, 516 + (z + HZ) / (2 * HZ) * 504, rxM / (2 * HX) * 504, rzM / (2 * HZ) * 504, rgb, alpha); lg.restore();
    }
    function uv2Wall(w, a, y) { var p = wallPx(w, a, y); return [p[0] / 1024, 1 - p[1] / 1024]; }
    function uv2Flat(off, x, z) { return [(off + 4 + (x + HX) / (2 * HX) * 504) / 1024, 1 - (516 + (z + HZ) / (2 * HZ) * 504) / 1024]; }
    var WARM = '255,176,104', MAG = '255,60,170', CYAN = '70,215,255', AMBER = '255,150,40', BLUE = '70,120,255', GREEN = '60,255,130';

    // ---------------------------------------------------------------- materials
    var TS = lowQ ? 512 : (highQ ? 2048 : 1024), TS2 = lowQ ? 256 : 512;
    var fl = floorTextures(TS, rand), br = brickTextures(TS, rand), wd = woodTextures(TS2, rand);
    var pn = panelTextures(TS2 / 2, TS2, rand), ce = ceilTextures(256, rand);
    var atlasTex = atlasTexture(lowQ ? 512 : 1024, rand), emTex = emissiveTexture(lowQ ? 256 : 512, rand), radTex = radialTexture();
    var lmTex = new THREE.CanvasTexture(lmC); lmTex.encoding = THREE.sRGBEncoding; lmTex.generateMipmaps = false; lmTex.minFilter = THREE.LinearFilter;
    var envTex = opts.useSceneEnv ? null : roomEnvTexture();
    var LMI = 3.2, lmMats = [];
    function Std(o, name, tile) { if (envTex && o.envMap === undefined) o.envMap = envTex; var m = new THREE.MeshStandardMaterial(o); m.name = name; if (tile) m.userData.tile = tile; if (o.lightMap) lmMats.push(m); return m; }
    var M = {
      floor: Std({ map: fl.map, normalMap: fl.normalMap, roughnessMap: fl.roughnessMap, roughness: 1, lightMap: lmTex, lightMapIntensity: LMI }, 'floor'),
      rug: Std({ map: rugTexture(lowQ ? 512 : 1024, lowQ ? 352 : 704, rand), roughness: 0.96 }, 'rug'),
      brick: Std({ map: br.map, normalMap: br.normalMap, roughness: 0.9, lightMap: lmTex, lightMapIntensity: LMI }, 'brick'),
      wainscot: Std({ map: pn.map, normalMap: pn.normalMap, roughness: 0.42, lightMap: lmTex, lightMapIntensity: LMI }, 'wainscot'),
      ceiling: Std({ map: ce.map, normalMap: ce.normalMap, roughness: 0.62, metalness: 0.25, lightMap: lmTex, lightMapIntensity: LMI }, 'ceiling'),
      wood: Std({ map: wd.map, normalMap: wd.normalMap, roughness: 0.5 }, 'wood', 1.0),
      beam: Std({ map: wd.map, normalMap: wd.normalMap, roughness: 0.7, color: 0xb0a090 }, 'beam', 1.0),
      panel: Std({ map: pn.map, normalMap: pn.normalMap, roughness: 0.38, color: new THREE.Color(1.7, 1.5, 1.35) }, 'panel'),
      barTop: new THREE.MeshPhysicalMaterial({ map: wd.map, color: 0xffb890, roughness: 0.2, clearcoat: 0.7, clearcoatRoughness: 0.08, envMap: envTex, envMapIntensity: 1.3 }),
      maple: Std({ color: 0x9a7440, roughness: 0.4 }, 'maple'),
      brass: Std({ color: 0xe0aa48, metalness: 1, roughness: 0.24, envMapIntensity: 2.6 }, 'brass'),
      iron: Std({ color: 0x1d1d20, metalness: 0.7, roughness: 0.45 }, 'iron'),
      leather: Std({ color: 0x3c0c10, roughness: 0.45 }, 'leather'),
      black: Std({ color: 0x0b0b0e, roughness: 0.3 }, 'black'),
      cabinet: Std({ color: 0x141c38, roughness: 0.4 }, 'cabinet'),
      green: Std({ color: 0x06381f, roughness: 0.2, emissive: 0x0a5a30, emissiveIntensity: 0.08, envMapIntensity: 1.6 }, 'shade'),
      shadeIn: Std({ color: 0x000000, emissive: 0xffc78a, emissiveIntensity: 2.7, emissiveMap: shadeGradient(), roughness: 0.6, side: THREE.BackSide }, 'shadeIn'),
      bulb: Std({ color: 0x000000, emissive: 0xffd9a0, emissiveIntensity: 11 }, 'bulb'),
      strip: Std({ color: 0x000000, emissive: 0xffb866, emissiveIntensity: 3.2 }, 'strip'),
      sconce: Std({ color: 0xffe0b0, emissive: 0xffa858, emissiveIntensity: 2.6, roughness: 0.5, side: THREE.DoubleSide }, 'sconce'),
      mirror: Std({ color: 0xd4dcde, metalness: 1, roughness: 0.05, envMapIntensity: 2.2 }, 'mirror'),
      atlas: Std({ map: atlasTex, roughness: 0.7, emissive: 0xffffff, emissiveMap: atlasTex, emissiveIntensity: 0.14, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'atlas'),
      glowAtlas: Std({ color: 0x000000, emissive: 0xffffff, emissiveMap: emTex, emissiveIntensity: 2.0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'glowAtlas'),
      blinds: Std({ color: 0x8c8672, roughness: 0.6 }, 'blinds'),
      beer: Std({ color: 0xc87a10, roughness: 0.15, emissive: 0x8a4a05, emissiveIntensity: 0.5 }, 'beer'),
      glow: new THREE.MeshBasicMaterial({ map: radTex, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 })
    };
    M.barTop.name = 'barTop'; M.barTop.userData.tile = 1.0; M.glow.name = 'glow';
    M.floor.userData.recv = true; M.rug.userData.recv = true;

    // ---------------------------------------------------------------- batching
    var batches = {}, order = [], CUR = null;
    function add(mat, g) {
      if (CUR) g.applyMatrix4(CUR);
      if (!batches[mat.uuid]) { batches[mat.uuid] = { mat: mat, list: [] }; order.push(mat.uuid); }
      batches[mat.uuid].list.push(g); return g;
    }
    function begin(m) { CUR = m; } function end() { CUR = null; }
    function boxUV(g, w, h, d, tile) {
      var dims = [w, h, d], p = g.attributes.position.array, n = g.attributes.normal.array, uv = g.attributes.uv, ou = rand(), ov = rand(), i;
      for (i = 0; i < uv.count; i++) {
        var ax = Math.abs(n[i * 3]) > 0.5 ? 0 : (Math.abs(n[i * 3 + 1]) > 0.5 ? 1 : 2), b = (ax + 1) % 3, c = (ax + 2) % 3;
        var U = dims[b] >= dims[c] ? b : c, V = U === b ? c : b;
        uv.setXY(i, p[i * 3 + U] / tile + ou, p[i * 3 + V] / tile + ov);
      }
    }
    function box(mat, w, h, d, x, y, z, ry, rx, rz) {
      var g = new THREE.BoxGeometry(w, h, d);
      if (mat.userData.tile) boxUV(g, w, h, d, mat.userData.tile);
      return add(mat, xf(g, x, y, z, rx, ry, rz));
    }
    function cyl(mat, rt, rb, h, seg, x, y, z, rx, rz, open, ts, tl) {
      return add(mat, xf(new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!open, ts || 0, tl === undefined ? 2 * PI : tl), x, y, z, rx, 0, rz));
    }
    function sph(mat, r, x, y, z) { return add(mat, xf(new THREE.SphereGeometry(r, lowQ ? 8 : 12, lowQ ? 6 : 8), x, y, z)); }
    function plane(mat, w, h, x, y, z, ru, rv, ry, rx) {
      var g = new THREE.PlaneGeometry(w, h); if (ru || rv) scaleUV(g, ru || 1, rv || 1);
      return add(mat, xf(g, x, y, z, rx, ry));
    }
    function quad(mat, w, h, x, y, z, rect, rx) {
      var g = new THREE.PlaneGeometry(w, h); rectUV(g, rect, mat === M.atlas ? 1024 : 512);
      return add(mat, xf(g, x, y, z, rx));
    }
    function glowQ(w, h, x, y, z, r, g_, b, rx) {
      var g = new THREE.PlaneGeometry(w, h);
      g.setAttribute('color', new THREE.Float32BufferAttribute([r, g_, b, r, g_, b, r, g_, b, r, g_, b], 3));
      return add(M.glow, xf(g, x, y, z, rx));
    }
    function lathe(mat, pts, seg, x, y, z, s) {
      var g = new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0] * (s || 1), p[1] * (s || 1)); }), seg);
      return add(mat, xf(g, x, y, z));
    }
    // frame of a wall: local x = to the right when facing the wall, y = up (0 = floor), z = into the room
    var RY = { N: 0, S: PI, W: PI / 2, E: -PI / 2 };
    function wallM(w, a, y, off) {
      var m = new THREE.Matrix4().makeRotationY(RY[w]); y = y || 0; off = off || 0;
      if (w === 'N') m.setPosition(a, y, -HZ + off); else if (w === 'S') m.setPosition(a, y, HZ - off);
      else if (w === 'W') m.setPosition(-HX + off, y, a); else m.setPosition(HX - off, y, a);
      return m;
    }
    function floorM(x, z, ry) { var m = new THREE.Matrix4().makeRotationY(ry || 0); m.setPosition(x, 0, z); return m; }

    // ---------------------------------------------------------------- shell: floor, rug, walls, ceiling
    function flatQuad(mat, x0, x1, z0, z1, y, up, tile, off) {
      var g = new THREE.BufferGeometry(), P = [[x0, z1], [x1, z1], [x1, z0], [x0, z0]], pos = [], nor = [], uv = [], uv2 = [];
      P.forEach(function (p) {
        pos.push(p[0], y, p[1]); nor.push(0, up ? 1 : -1, 0); uv.push(p[0] / tile, -p[1] / tile);
        if (off !== null) { var u = uv2Flat(off, p[0], p[1]); uv2.push(u[0], u[1]); }
      });
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); if (off !== null) g.setAttribute('uv2', new THREE.Float32BufferAttribute(uv2, 2));
      g.setIndex(up ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
      return add(mat, g);
    }
    // floor with the rug as a coplanar insert (no overlap => no z-fighting)
    flatQuad(M.floor, -HX, HX, -HZ, -RUG.hz, 0, true, 2.4, 0); flatQuad(M.floor, -HX, HX, RUG.hz, HZ, 0, true, 2.4, 0);
    flatQuad(M.floor, -HX, -RUG.hx, -RUG.hz, RUG.hz, 0, true, 2.4, 0); flatQuad(M.floor, RUG.hx, HX, -RUG.hz, RUG.hz, 0, true, 2.4, 0);
    (function () {
      var g = new THREE.PlaneGeometry(2 * RUG.hx, 2 * RUG.hz); add(M.rug, xf(g, 0, 0, 0, -PI / 2));
    })();
    flatQuad(M.ceiling, -HX, HX, -HZ, HZ, H, false, 0.6, 512);

    function wallQuad(mat, w, a0, a1, y0, y1, tu, tv) {
      var L = wallLen(w), g = new THREE.BufferGeometry(), pos = [], nor = [], uv = [], uv2 = [];
      var n = w === 'N' ? [0, 0, 1] : w === 'S' ? [0, 0, -1] : w === 'W' ? [1, 0, 0] : [-1, 0, 0];
      [[a0, y0], [a1, y0], [a1, y1], [a0, y1]].forEach(function (p) {
        if (w === 'N') pos.push(p[0], p[1], -HZ); else if (w === 'S') pos.push(p[0], p[1], HZ); else if (w === 'W') pos.push(-HX, p[1], p[0]); else pos.push(HX, p[1], p[0]);
        nor.push(n[0], n[1], n[2]); uv.push((p[0] + L / 2) / tu, p[1] / tv);
        var u = uv2Wall(w, p[0], p[1]); uv2.push(u[0], u[1]);
      });
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('uv2', new THREE.Float32BufferAttribute(uv2, 2));
      g.setIndex((w === 'N' || w === 'E') ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
      return add(mat, g);
    }
    function wallWithHoles(mat, w, y0, y1, holes, tu, tv) {
      var L = wallLen(w), cuts = [-L / 2, L / 2], i;
      holes.forEach(function (h) { cuts.push(h.a0, h.a1); });
      cuts.sort(function (a, b) { return a - b; });
      for (i = 0; i < cuts.length - 1; i++) {
        var c0 = cuts[i], c1 = cuts[i + 1], hole = null;
        if (c1 - c0 < 1e-4) continue;
        holes.forEach(function (h) { if (h.a0 <= c0 + 1e-4 && h.a1 >= c1 - 1e-4) hole = h; });
        if (!hole) wallQuad(mat, w, c0, c1, y0, y1, tu, tv);
        else {
          if (hole.y0 > y0 + 1e-4) wallQuad(mat, w, c0, c1, y0, Math.min(y1, hole.y0), tu, tv);
          if (hole.y1 < y1 - 1e-4) wallQuad(mat, w, c0, c1, Math.max(y0, hole.y1), y1, tu, tv);
        }
      }
    }
    var HOLES = {
      N: [], W: [],
      S: WIN.xs.map(function (x) { return { a0: x - WIN.w / 2, a1: x + WIN.w / 2, y0: WIN.cy - WIN.h / 2, y1: WIN.cy + WIN.h / 2 }; }),
      E: [{ a0: BC - BL / 2 - 0.1, a1: BC + BL / 2 + 0.1, y0: WAIN, y1: 2.36 }]
    };
    ['N', 'S', 'W', 'E'].forEach(function (w) {
      var L = wallLen(w);
      wallWithHoles(M.wainscot, w, 0, WAIN, [], 0.6, WAIN);
      wallWithHoles(M.brick, w, WAIN, H, HOLES[w], 1.8, 1.8);
      begin(wallM(w, 0, 0, 0));
      box(M.wood, L, 0.14, 0.03, 0, 0.07, 0.015);              // skirting
      box(M.wood, L, 0.07, 0.05, 0, WAIN + 0.01, 0.025);       // dado rail
      box(M.beam, L, 0.12, 0.06, 0, H - 0.06, 0.03);           // cornice
      end();
    });
    // ceiling beams
    box(M.beam, 2 * HX, 0.2, 0.2, 0, H - 0.1, 0);
    [-3.9, -1.95, 1.95, 3.9].forEach(function (x) { box(M.beam, 0.16, 0.16, 2 * HZ, x * HX / 5, H - 0.08, 0); });

    // ---------------------------------------------------------------- pool-table pendant + its lights
    var SHADE = [[0.212, 0], [0.205, 0.005], [0.19, 0.045], [0.16, 0.125], [0.115, 0.205], [0.07, 0.26], [0.045, 0.275]];   // rim -> crown
    function shade(x, y, z, s) {
      lathe(M.green, SHADE, lowQ ? 16 : 28, x, y, z, s);
      lathe(M.shadeIn, SHADE.map(function (p) { return [Math.max(0.001, p[0] - 0.012), p[1] - 0.004]; }).slice(1), lowQ ? 16 : 28, x, y + 0.004 * s, z, s);
      cyl(M.brass, 0.03 * s, 0.05 * s, 0.045 * s, SEG, x, y + 0.29 * s, z);
      sph(M.bulb, 0.034 * s, x, y + 0.095 * s, z);
    }
    var lampBarY = LAMP_RIM + 0.36;
    cyl(M.brass, 0.017, 0.017, 2 * LAMP_X[2] + 0.34, SEG, 0, lampBarY, 0, 0, PI / 2);
    sph(M.brass, 0.03, -LAMP_X[2] - 0.17, lampBarY, 0); sph(M.brass, 0.03, LAMP_X[2] + 0.17, lampBarY, 0);
    [-0.42, 0.42].forEach(function (x) {
      cyl(M.brass, 0.007, 0.007, H - 0.2 - lampBarY, 6, x, (H - 0.2 + lampBarY) / 2, 0);
      cyl(M.brass, 0.05, 0.05, 0.02, SEG, x, H - 0.21, 0);
    });
    var lamps = [], coneGeoms = [];
    var shadowSize = (DC.Render && DC.Render.QUALITY[quality] ? DC.Render.QUALITY[quality].shadowSize : 1024);
    LAMP_X.forEach(function (x, i) {
      shade(x, LAMP_RIM, 0, 1);
      cyl(M.brass, 0.011, 0.011, lampBarY - (LAMP_RIM + 0.3), 6, x, (lampBarY + LAMP_RIM + 0.3) / 2, 0);
      var s = new THREE.SpotLight(0xffe0b4, i === 1 ? 4.4 : 5.0, 8, 1.1, 0.75, 2);
      s.position.set(x, LAMP_RIM + 0.27, 0); s.target.position.set(x, 0, 0);
      s.castShadow = !lowQ || i === 1;
      s.shadow.mapSize.set(shadowSize, shadowSize);
      s.shadow.camera.near = 0.3; s.shadow.camera.far = LAMP_RIM + 0.45;
      s.shadow.bias = -0.0005; s.shadow.normalBias = 0.0025;
      s.name = 'tableLamp' + i;
      group.add(s, s.target); lamps.push(s);
      var topY = LAMP_RIM, botY = CFG.SURFACE_Y + 0.01, cg = new THREE.CylinderGeometry(0.2, 0.2 + (topY - botY) * 0.62, topY - botY, 28, 1, true);
      coneGeoms.push(xf(cg, x, (topY + botY) / 2, 0));
    });
    var coneMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.8, 0.52) }, uStrength: { value: 0.05 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vH; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalMatrix * normal; vV = -mv.xyz; vH = uv.y; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uColor; uniform float uStrength; varying vec3 vN; varying vec3 vV; varying float vH; void main(){ float f = abs(dot(normalize(vN), normalize(vV))); f = f * f * f; float h = vH * vH; gl_FragColor = vec4(uColor * uStrength * f * (0.08 + 0.92 * h), 1.0); }',
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide
    });
    var cones = new THREE.Mesh(mergeGeoms(coneGeoms), coneMat); cones.name = 'lampCones'; cones.renderOrder = 5; group.add(cones);

    // ---------------------------------------------------------------- bar counter + back-bar (E wall)
    var bottleSpots = [], glassSpots = [];
    begin(wallM('E', 0, 0, 0));
    (function () {
      var i, cz = (BAR.body0 + BAR.body1) / 2 - 0.02;
      // back-bar
      box(M.wood, BL + 0.2, 0.92, BAR.backD - 0.04, BC, 0.46, (BAR.backD - 0.04) / 2);
      plane(M.panel, BL + 0.2, 0.86, BC, 0.49, BAR.backD, (BL + 0.2) / 0.6, 1);
      box(M.barTop, BL + 0.3, 0.04, BAR.backD + 0.06, BC, 0.94, (BAR.backD + 0.06) / 2);
      (function () {        // mirror: coplanar insert in the wall hole
        var w = BL + 0.2, g = new THREE.PlaneGeometry(w, 2.36 - WAIN); add(M.mirror, xf(g, BC, (2.36 + WAIN) / 2, 0));
      })();
      [1.27, 1.61, 1.95].forEach(function (y) {
        box(M.wood, BL + 0.14, 0.028, 0.21, BC, y, 0.105);
        box(M.strip, BL, 0.014, 0.014, BC, y - 0.024, 0.2);
      });
      box(M.strip, BL, 0.014, 0.014, BC, 0.972, 0.05);
      for (i = 0; i < 5; i++) box(M.wood, 0.08, 2.36 - 0.96, 0.27, BC - BL / 2 - 0.03 + (BL + 0.06) * i / 4, (2.36 + 0.96) / 2, 0.135);
      box(M.wood, BL + 0.34, 0.14, 0.38, BC, 2.43, 0.19); box(M.wood, BL + 0.44, 0.045, 0.44, BC, 2.52, 0.22);
      [0.96, 1.284, 1.624, 1.964].forEach(function (y, row) {
        for (var a = BC - BL / 2 + 0.12; a < BC + BL / 2 - 0.08; a += 0.118) {
          var rel = ((a - (BC - BL / 2 - 0.03)) / ((BL + 0.06) / 4)); rel -= Math.round(rel);
          if (Math.abs(rel) * (BL + 0.06) / 4 < 0.085 || rand() < 0.1) continue;
          bottleSpots.push([a + (rand() - 0.5) * 0.02, y, row === 0 ? 0.14 + rand() * 0.12 : 0.09 + rand() * 0.06]);
        }
      });
      // counter
      box(M.wood, BL, 1.06, BAR.body1 - BAR.body0 - 0.04, BC, 0.53, cz);
      plane(M.panel, BL, 0.92, BC, 0.58, BAR.body1, BL / 0.6, 1);
      box(M.wood, BL + 0.06, 0.12, BAR.body1 - BAR.body0 + 0.04, BC, 0.06, cz + 0.02);
      box(M.wood, 0.05, 1.06, BAR.body1 - BAR.body0 + 0.02, BAR.a0 - 0.025, 0.53, cz + 0.02); box(M.wood, 0.05, 1.06, BAR.body1 - BAR.body0 + 0.02, BAR.a1 + 0.025, 0.53, cz + 0.02);
      box(M.barTop, BL + 0.16, 0.05, BAR.top1 - BAR.top0, BC, BAR.topY - 0.025, (BAR.top0 + BAR.top1) / 2);
      box(M.brass, BL + 0.16, 0.012, 0.012, BC, BAR.topY - 0.056, BAR.top1 - 0.02);
      cyl(M.brass, 0.022, 0.022, BL - 0.1, SEG, BC, 0.17, BAR.top1 + 0.03, 0, PI / 2);
      for (i = 0; i < 6; i++) cyl(M.brass, 0.012, 0.012, 0.14, 6, BAR.a0 + 0.2 + (BL - 0.4) * i / 5, 0.17, BAR.body1 + 0.06, PI / 2);
      // stools
      for (i = 0; i < 6; i++) {
        var sx = BC - 2.1 + i * 0.84, sz = BAR.stool + (i % 2 ? 0.015 : -0.01);
        cyl(M.leather, 0.165, 0.15, 0.075, SEG + 4, sx, 0.7125, sz);
        cyl(M.brass, 0.168, 0.168, 0.018, SEG + 4, sx, 0.668, sz);
        cyl(M.iron, 0.024, 0.024, 0.64, 8, sx, 0.34, sz);
        cyl(M.iron, 0.05, 0.17, 0.035, SEG + 4, sx, 0.0175, sz);
        add(M.brass, xf(new THREE.TorusGeometry(0.135, 0.01, 6, SEG + 4), sx, 0.27, sz, PI / 2));
      }
      // beer taps
      var tx = BC + 0.55, tz = 1.3;
      cyl(M.brass, 0.028, 0.036, 0.3, SEG, tx, BAR.topY + 0.15, tz);
      cyl(M.brass, 0.024, 0.024, 0.5, SEG, tx, BAR.topY + 0.31, tz, 0, PI / 2);
      for (i = 0; i < 4; i++) {
        var hx = tx - 0.18 + i * 0.12;
        cyl(M.brass, 0.008, 0.008, 0.08, 6, hx, BAR.topY + 0.28, tz - 0.05, PI / 2);
        cyl(M.black, 0.013, 0.007, 0.13, 8, hx, BAR.topY + 0.4, tz - 0.02);
      }
      // pendants over the counter
      [-1.75, 0, 1.75].forEach(function (a) {
        shade(BC + a, 2.02, 1.3, 0.55);
        cyl(M.brass, 0.005, 0.005, H - 2.18, 5, BC + a, (H + 2.18) / 2, 1.3);
      });
      // glasses + pints
      [[-2.2, 1.22], [-1.5, 1.4], [-0.6, 1.18], [0.1, 1.42], [1.3, 1.25], [2.0, 1.4], [1.45, 1.36], [-1.42, 1.3]].forEach(function (p, k) {
        glassSpots.push([BC + p[0], BAR.topY, p[1]]);
        if (k % 2 === 0) { cyl(M.beer, 0.036, 0.028, 0.115, 10, BC + p[0], BAR.topY + 0.062, p[1]); cyl(M.blinds, 0.037, 0.036, 0.016, 10, BC + p[0], BAR.topY + 0.128, p[1]); }
      });
    })();
    end();

    // ---------------------------------------------------------------- wall dressing
    function frame(w, h, rect, fm, fw, x, y) {     // framed picture in the current wall frame
      fw = fw || 0.045; x = x || 0;
      box(fm, w + 2 * fw, fw, 0.04, x, y + h / 2 + fw / 2, 0.02); box(fm, w + 2 * fw, fw, 0.04, x, y - h / 2 - fw / 2, 0.02);
      box(fm, fw, h, 0.04, x - w / 2 - fw / 2, y, 0.02); box(fm, fw, h, 0.04, x + w / 2 + fw / 2, y, 0.02);
      quad(M.atlas, w, h, x, y, 0.026, rect);
    }
    function sconce(w, a, y) {
      begin(wallM(w, a, y, 0));
      box(M.brass, 0.07, 0.16, 0.03, 0, -0.04, 0.015);
      cyl(M.brass, 0.008, 0.008, 0.12, 6, 0, -0.06, 0.07, PI / 2);
      cyl(M.brass, 0.03, 0.02, 0.03, 10, 0, -0.045, 0.13);
      cyl(M.sconce, 0.085, 0.045, 0.14, SEG, 0, 0.04, 0.13, 0, 0, true);
      glowQ(1.5, 1.8, 0, 0.3, 0.03, 0.13, 0.075, 0.032);
      end();
      lmWall(w, a, y + 0.25, 1.5, WARM, 0.85, 1.25);
      var c = wallM(w, a, y, 0.4).elements; lmFlat(512, c[12], c[14], 1.3, 1.3, WARM, 0.5); lmFlat(0, c[12], c[14], 1.5, 1.5, WARM, 0.22);
    }

    // --- N wall
    begin(wallM('N', -4.3, 0, 0)); frame(0.78, 0.52, AT.picC, M.wood, 0.05, 0, 1.75); end();
    sconce('N', -3.35, 1.92); sconce('N', 3.95, 1.92);
    begin(wallM('N', -2.35, 0, 0));             // cue rack
    box(M.wood, 1.02, 0.09, 0.05, 0, 1.76, 0.025); box(M.wood, 1.02, 0.12, 0.09, 0, 0.62, 0.045);
    box(M.wood, 0.06, 1.26, 0.035, -0.5, 1.2, 0.0175); box(M.wood, 0.06, 1.26, 0.035, 0.5, 1.2, 0.0175);
    [-0.36, -0.18, 0, 0.18].forEach(function (x) {
      cyl(M.maple, 0.0062, 0.011, 1.02, 8, x, 1.61, 0.075); cyl(M.black, 0.011, 0.0145, 0.44, 8, x, 0.88, 0.075);
      cyl(M.brass, 0.012, 0.012, 0.012, 8, x, 1.1, 0.075);
    });
    end();
    begin(wallM('N', -1.58, 1.5, 0));           // ball triangle on a peg
    (function () { var s = 0.31, r = s / Math.sqrt(3); [0, 1, 2].forEach(function (k) { var a = PI / 2 + k * 2 * PI / 3 + PI / 3; box(M.maple, s + 0.02, 0.022, 0.03, Math.cos(a) * r / 2, Math.sin(a) * r / 2, 0.04, 0, 0, a + PI / 2); }); cyl(M.brass, 0.008, 0.008, 0.06, 6, 0, r * 0.94, 0.03, PI / 2); })();
    end();
    begin(wallM('N', -1.2, 0, 0)); frame(0.24, 0.72, AT.rules, M.wood, 0.03, 0, 1.25); end();
    begin(wallM('N', 1.9, 0, 0)); frame(0.78, 0.52, AT.picD, M.wood, 0.05, 0, 1.8); end();
    begin(wallM('N', 2.8, 0, 0)); frame(0.78, 1.04, AT.chalk, M.wood, 0.06, 0, 1.72); box(M.wood, 0.9, 0.03, 0.07, 0, 1.15, 0.035); end();

    // --- S wall: windows, dartboard, tavern sign
    WIN.xs.forEach(function (x) {
      begin(wallM('S', x, 0, 0));
      var w = WIN.w, h = WIN.h, cy = WIN.cy, i;
      quad(M.glowAtlas, w, h, 0, cy, -0.075, EM.win);
      box(M.wood, 0.02, h, 0.085, -w / 2 + 0.01, cy, -0.035); box(M.wood, 0.02, h, 0.085, w / 2 - 0.01, cy, -0.035);
      box(M.wood, w, 0.02, 0.085, 0, cy + h / 2 - 0.01, -0.035); box(M.wood, w, 0.02, 0.085, 0, cy - h / 2 + 0.01, -0.035);
      box(M.wood, 0.035, h, 0.025, 0, cy, -0.058); box(M.wood, w, 0.035, 0.025, 0, cy + 0.02, -0.058);
      box(M.wood, 0.09, h + 0.18, 0.04, -w / 2 - 0.045, cy, 0.02); box(M.wood, 0.09, h + 0.18, 0.04, w / 2 + 0.045, cy, 0.02);
      box(M.wood, w + 0.2, 0.1, 0.05, 0, cy + h / 2 + 0.05, 0.025); box(M.wood, w + 0.26, 0.05, 0.14, 0, cy - h / 2 - 0.025, 0.07);
      var nSl = lowQ ? 14 : 22;
      for (i = 0; i < nSl; i++) box(M.blinds, w - 0.05, 0.003, 0.042, 0, cy - h / 2 + 0.04 + (h - 0.08) * (i + 0.5) / nSl, -0.02, 0, -0.6);
      end();
      lmWall('S', x, WIN.cy, 1.25, BLUE, 0.5);
      lmFlat(0, x, HZ - 0.9, 1.0, 1.1, BLUE, 0.55); lmFlat(512, x, HZ - 0.5, 0.9, 0.8, BLUE, 0.3);
    });
    begin(wallM('S', 0, 0, 0));
    box(M.wood, 0.66, 0.66, 0.04, 0, 1.73, 0.02); box(M.wood, 0.03, 0.72, 0.07, -0.345, 1.73, 0.035); box(M.wood, 0.03, 0.72, 0.07, 0.345, 1.73, 0.035);
    box(M.wood, 0.72, 0.03, 0.07, 0, 2.075, 0.035); box(M.wood, 0.72, 0.03, 0.07, 0, 1.385, 0.035);
    cyl(M.black, 0.235, 0.235, 0.035, lowQ ? 20 : 32, 0, 1.73, 0.0575, PI / 2);
    (function () { var g = new THREE.CircleGeometry(0.228, lowQ ? 20 : 32); rectUV(g, [6, 390, 500, 500], 1024); add(M.atlas, xf(g, 0, 1.73, 0.078)); })();
    cyl(M.brass, 0.012, 0.012, 0.4, 8, 0, 2.16, 0.12, 0, PI / 2); box(M.strip, 0.36, 0.008, 0.016, 0, 2.148, 0.12); cyl(M.brass, 0.006, 0.006, 0.12, 5, 0, 2.16, 0.06, PI / 2);
    glowQ(1.1, 1.1, 0, 1.78, 0.1, 0.19, 0.13, 0.065);
    frame(1.5, 0.375, AT.sign, M.brass, 0.02, 0, 2.55);
    end();
    lmWall('S', 0, 1.85, 1.0, WARM, 0.85);
    sconce('S', -3.2, 1.92); sconce('S', 3.0, 1.92);
    begin(wallM('S', -4.3, 0, 0)); frame(0.56, 0.84, AT.posterB, M.black, 0.03, 0, 1.8); end();
    begin(wallM('S', 4.15, 0, 0)); frame(0.56, 0.84, AT.posterA, M.black, 0.03, 0, 1.82); end();

    // --- W wall: door + exit sign, jukebox, arcade cabinet, pub mirror, poster
    begin(wallM('W', 1.95, 0, 0));
    box(M.wood, 0.1, 2.14, 0.1, -0.5, 1.07, 0.05); box(M.wood, 0.1, 2.14, 0.1, 0.5, 1.07, 0.05); box(M.wood, 1.1, 0.1, 0.1, 0, 2.09, 0.05);
    (function () { var g = new THREE.BoxGeometry(0.9, 2.04, 0.05); scaleUV(g, 2, 2); add(M.panel, xf(g, 0, 1.02, 0.045)); })();
    cyl(M.brass, 0.03, 0.03, 0.012, 12, 0.36, 1.02, 0.078, PI / 2); cyl(M.brass, 0.011, 0.011, 0.12, 8, 0.31, 1.02, 0.11, 0, PI / 2); cyl(M.brass, 0.008, 0.008, 0.04, 6, 0.36, 1.02, 0.095, PI / 2);
    box(M.black, 0.38, 0.19, 0.06, 0, 2.31, 0.03); quad(M.glowAtlas, 0.34, 0.15, 0, 2.31, 0.065, EM.exit);
    end();
    lmWall('W', 1.95, 2.3, 0.8, GREEN, 0.35); lmFlat(512, -HX + 0.3, 1.95, 0.7, 0.8, GREEN, 0.25);
    begin(wallM('W', -0.1, 0, 0));              // jukebox
    box(M.wood, 0.84, 1.0, 0.56, 0, 0.5, 0.28);
    cyl(M.wood, 0.42, 0.42, 0.56, lowQ ? 14 : 24, 0, 1.0, 0.28, PI / 2, 0, false, PI / 2, PI);
    (function () {
      var sh = new THREE.Shape(); sh.moveTo(-0.39, 0); sh.lineTo(0.39, 0); sh.lineTo(0.39, 0.78); sh.absarc(0, 0.78, 0.39, 0, PI, false); sh.lineTo(-0.39, 0);
      var g = new THREE.ShapeGeometry(sh, lowQ ? 8 : 14), uv = g.attributes.uv, p = g.attributes.position, i;
      for (i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + 0.4) / 0.8, p.getY(i) / 1.2);
      rectUV(g, EM.juke, 512); add(M.glowAtlas, xf(g, 0, 0.21, 0.59));
    })();
    box(M.brass, 0.86, 0.2, 0.6, 0, 0.1, 0.29);
    glowQ(1.9, 1.7, 0, 0.9, 0.035, 0.16, 0.08, 0.05);
    end();
    lmWall('W', -0.1, 1.1, 1.3, '255,150,90', 0.6); lmFlat(0, -HX + 1.1, -0.1, 1.3, 1.3, '255,160,90', 0.7);
    begin(wallM('W', -1.9, 0, 0));              // arcade cabinet
    (function () {
      var prof = [[0, 0], [0.62, 0], [0.62, 0.82], [0.74, 0.9], [0.6, 1.0], [0.5, 1.48], [0.66, 1.52], [0.66, 1.74], [0, 1.74]], sh = new THREE.Shape(), i;
      sh.moveTo(prof[0][0], prof[0][1]); for (i = 1; i < prof.length; i++) sh.lineTo(prof[i][0], prof[i][1]); sh.closePath();
      var g = new THREE.ExtrudeGeometry(sh, { depth: 0.64, bevelEnabled: false });
      add(M.cabinet, xf(g, 0.32, 0, 0, 0, -PI / 2));
      quad(M.glowAtlas, 0.5, 0.42, 0, 1.24, 0.558, EM.screen, -0.205);
      quad(M.glowAtlas, 0.6, 0.2, 0, 1.63, 0.662, EM.marquee);
      box(M.black, 0.66, 0.02, 0.2, 0, 0.955, 0.67, 0, 0.62);
      cyl(M.black, 0.006, 0.006, 0.07, 6, -0.16, 1.0, 0.68, 0.3); sph(M.leather, 0.02, -0.16, 1.035, 0.69);
    })();
    end();
    lmWall('W', -1.9, 1.5, 1.0, '120,150,255', 0.4); lmFlat(0, -HX + 1.2, -1.9, 1.0, 1.0, '110,150,255', 0.6);
    begin(wallM('W', 0.95, 0, 0));              // second poster
    frame(0.56, 0.84, AT.posterB, M.wood, 0.045, 0, 1.76);
    end();
    begin(wallM('W', 3.15, 0, 0)); frame(0.56, 0.84, AT.posterA, M.black, 0.03, 0, 1.82); end();
    sconce('W', -3.05, 1.92);
    sconce('E', 3.2, 1.92); sconce('E', -3.35, 1.92);

    // ---------------------------------------------------------------- round tables + chairs
    function chair(x, z, tx, tz) {
      begin(floorM(x, z, Math.atan2(tx - x, tz - z)));
      box(M.wood, 0.4, 0.035, 0.4, 0, 0.45, 0);
      [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]].forEach(function (p) { box(M.wood, 0.035, 0.45, 0.035, p[0], 0.225, p[1]); });
      box(M.wood, 0.035, 0.48, 0.035, -0.17, 0.7, -0.185); box(M.wood, 0.035, 0.48, 0.035, 0.17, 0.7, -0.185);
      box(M.wood, 0.38, 0.08, 0.022, 0, 0.87, -0.185); box(M.wood, 0.38, 0.05, 0.022, 0, 0.68, -0.185);
      end();
    }
    [[-3.95, -2.9, [0.4, 1.9]], [-3.9, 3.0, [-0.5, -2.0]]].forEach(function (t) {
      cyl(M.barTop, 0.36, 0.36, 0.035, lowQ ? 16 : 28, t[0], 0.7375, t[1]);
      cyl(M.iron, 0.035, 0.035, 0.7, 8, t[0], 0.36, t[1]); cyl(M.iron, 0.06, 0.24, 0.035, SEG + 4, t[0], 0.0175, t[1]);
      cyl(M.sconce, 0.032, 0.026, 0.07, 10, t[0] + 0.05, 0.79, t[1] - 0.04);
      glassSpots.push([t[0] - 0.14, 0.755, t[1] + 0.1, true]);
      t[2].forEach(function (a) { chair(t[0] + Math.cos(a) * 0.66, t[1] + Math.sin(a) * 0.66, t[0], t[1]); });
      lmFlat(0, t[0], t[1], 0.9, 0.9, WARM, 0.3);
    });

    // ---------------------------------------------------------------- neon signs
    var signs = [];
    function neonMat(hex, intensity) { var m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: hex, emissiveIntensity: intensity, side: THREE.DoubleSide }); m.name = 'neon'; return m; }
    function neonSign(w, a, y, off, parts, panel, light, glitch) {
      var m = wallM(w, a, y, off), sign = { mats: [], light: null, phase: signs.length * 1.7 + 0.4, glitch: !!glitch };
      parts.forEach(function (p) {
        var geoms = p.strokes.map(function (st) { return tubeGeom(roundPoly(st.p, st.c, p.rc || 0.03), st.c, p.rad || 0.011, lowQ ? 5 : 6, 0); });
        var mat = neonMat(p.color, p.intensity || 2.7), mesh = new THREE.Mesh(mergeGeoms(geoms).applyMatrix4(m), mat);
        mesh.name = 'neon'; group.add(mesh);
        sign.mats.push({ mat: mat, base: mat.emissiveIntensity, col: new THREE.Color(p.color) });
      });
      if (panel) { begin(wallM(w, a, y, 0)); box(M.black, panel[0], panel[1], 0.03, panel[2] || 0, panel[3] || 0, 0.015); glowQ(panel[0] * 1.15, panel[1] * 1.5, panel[2] || 0, panel[3] || 0, 0.034, panel[4][0], panel[4][1], panel[4][2]); end(); }
      if (light) {
        var L = new THREE.PointLight(light.color, light.intensity, 9, 2), lp = wallM(w, a + (light.da || 0), light.y || y, light.off || 1.0).elements;
        L.position.set(lp[12], lp[13], lp[14]); L.name = 'neonLight'; group.add(L);
        sign.light = L; sign.lightBase = light.intensity; sign.lightCol = new THREE.Color(light.color);
      }
      signs.push(sign); return sign;
    }
    // N: "(8) BALL" + cue underline
    neonSign('N', 0.25, 2.14, 0.06, [
      { color: 0x35e2ff, strokes: [{ c: true, p: ring(-0.72, 0, 0.3, 0.3, 28) }] },
      { color: 0xff2f9e, strokes: textStrokes('8', 0.36, -0.72 - 0.108, -0.18).concat(textStrokes('BALL', 0.36, -0.28, -0.14)) },
      { color: 0xffa51e, strokes: [{ p: [[-0.28, -0.3], [0.82, -0.3]] }], intensity: 2.4 }
    ], [2.2, 0.86, -0.08, -0.01, [0.07, 0.012, 0.045]], { color: 0xff3aa6, intensity: 4.2, y: 2.25, off: 1.0 });
    lmWall('N', 0.2, 2.1, 2.1, MAG, 0.5, 1.3); lmFlat(512, 0.2, -HZ + 0.4, 1.6, 0.9, MAG, 0.22); lmFlat(0, 0.2, -HZ + 0.9, 1.9, 1.1, MAG, 0.3);
    // S: "OPEN" hung in the left window
    neonSign('S', WIN.xs[0], 1.62, 0.07, [
      { color: 0xff2a50, strokes: textStrokes('OPEN', 0.24, -textWidth('OPEN', 0.24) / 2, -0.12) },
      { color: 0x35e2ff, strokes: [{ c: true, p: [[-0.5, -0.22], [0.5, -0.22], [0.5, 0.22], [-0.5, 0.22]] }], rc: 0.07 }
    ], null, { color: 0x42dcff, intensity: 3.6, y: 1.95, off: 1.0 }, true);
    lmWall('S', WIN.xs[0], 1.6, 1.3, CYAN, 0.4); lmFlat(0, WIN.xs[0], HZ - 0.7, 1.3, 1.0, CYAN, 0.3);
    // W: "COLD BEER" above the jukebox
    neonSign('W', -0.1, 2.3, 0.06, [
      { color: 0xffa51e, rad: 0.013, intensity: 2.3, strokes: textStrokes('COLD', 0.32, -textWidth('COLD', 0.32) / 2, 0.06).concat(textStrokes('BEER', 0.32, -textWidth('BEER', 0.32) / 2, -0.38)) }
    ], [1.24, 1.0, 0, 0, [0.07, 0.032, 0.004]], { color: 0xffa030, intensity: 3.8, y: 2.3, off: 1.0 });
    lmWall('W', -0.1, 2.3, 1.7, AMBER, 0.5, 1.2); lmFlat(512, -HX + 0.4, -0.1, 1.0, 1.6, AMBER, 0.4);
    // E: "BAR" above the back-bar (lit by the counter lights)
    neonSign('E', BC, 2.82, 0.06, [
      { color: 0xff4322, strokes: textStrokes('BAR', 0.3, -textWidth('BAR', 0.3) / 2, -0.15) }
    ], [1.0, 0.46, 0, 0, [0.07, 0.014, 0.004]], null);
    lmWall('E', BC, 2.8, 1.4, '255,80,40', 0.45, 0.6); lmFlat(512, HX - 0.4, BC, 0.9, 1.5, '255,90,50', 0.35);

    // remaining static fill: the back-bar/counter glow on its surroundings
    lmWall('E', BC, 1.6, 4.4, WARM, 0.55, 2.2); lmWall('N', HX - 0.6, 1.6, 1.8, WARM, 0.45); lmWall('S', HX - 0.6, 1.6, 1.8, WARM, 0.45);
    lmFlat(0, HX - 1.3, BC, 2.0, 3.6, WARM, 0.75); lmFlat(512, HX - 1.0, BC, 1.6, 3.4, WARM, 0.6);
    lmTex.needsUpdate = true;

    // ---------------------------------------------------------------- flush the merged meshes
    order.forEach(function (k) {
      var b = batches[k], mesh = new THREE.Mesh(mergeGeoms(b.list), b.mat);
      mesh.name = b.mat.name || 'bar'; mesh.receiveShadow = !!b.mat.userData.recv; mesh.castShadow = false;
      if (b.mat === M.glow) mesh.renderOrder = 4;
      group.add(mesh);
    });

    // ---------------------------------------------------------------- bottles + glasses (instanced)
    var eM = wallM('E', 0, 0, 0), dummy = new THREE.Object3D(), cTmp = new THREE.Color();
    var bottleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1, envMap: envTex, envMapIntensity: 1.6, map: (function () { var c = mkCanvas(2, 2), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 2, 2); return tex(c, true); })() });
    bottleMat.name = 'bottles';
    bottleMat.onBeforeCompile = function (sh) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\n float dcLabel = step(0.245, vUv.y) * step(vUv.y, 0.315) * step(vUv.x, 0.58);\n diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.56, 0.44), dcLabel);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n totalEmissiveRadiance += vColor.rgb * 0.3 * (1.0 - dcLabel);\n#endif');
    };
    var BOTTLES = [
      [[0.001, 0], [0.036, 0], [0.038, 0.012], [0.038, 0.17], [0.034, 0.2], [0.015, 0.245], [0.013, 0.3], [0.016, 0.305], [0.016, 0.32], [0.001, 0.32]],
      [[0.001, 0], [0.031, 0], [0.033, 0.012], [0.033, 0.15], [0.028, 0.195], [0.013, 0.245], [0.012, 0.31], [0.015, 0.315], [0.015, 0.33], [0.001, 0.33]],
      [[0.001, 0], [0.044, 0], [0.046, 0.012], [0.046, 0.13], [0.041, 0.16], [0.018, 0.185], [0.016, 0.225], [0.02, 0.23], [0.02, 0.25], [0.001, 0.25]]
    ];
    var BCOL = [[0.55, 0.24, 0.03], [0.07, 0.3, 0.09], [0.6, 0.66, 0.66], [0.26, 0.1, 0.03], [0.08, 0.18, 0.5], [0.5, 0.05, 0.05], [0.78, 0.52, 0.12], [0.75, 0.7, 0.55], [0.1, 0.32, 0.3]];
    var byType = [[], [], []];
    bottleSpots.forEach(function (s) { byType[(rand() * 3) | 0].push(s); });
    byType.forEach(function (list, t) {
      if (!list.length) return;
      var g = new THREE.LatheGeometry(BOTTLES[t].map(function (p) { return new THREE.Vector2(p[0], p[1]); }), lowQ ? 6 : 10);
      var im = new THREE.InstancedMesh(g, bottleMat, list.length);
      list.forEach(function (s, i) {
        dummy.position.set(s[0], s[1], s[2]); dummy.rotation.set(0, rand() * 6.28, 0);
        var sy = 0.88 + rand() * 0.24, sr = 0.9 + rand() * 0.2; dummy.scale.set(sr, sy, sr); dummy.updateMatrix();
        dummy.matrix.premultiply(eM); im.setMatrixAt(i, dummy.matrix);
        var c = BCOL[(rand() * BCOL.length) | 0]; im.setColorAt(i, cTmp.setRGB(c[0] * 0.8, c[1] * 0.8, c[2] * 0.8));
      });
      im.name = 'bottles'; im.frustumCulled = false; group.add(im);
    });
    var glassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, roughness: 0.04, envMap: envTex, envMapIntensity: 2, side: THREE.DoubleSide, depthWrite: false });
    glassMat.name = 'glass';
    var glassG = new THREE.LatheGeometry([[0.001, 0.003], [0.029, 0.003], [0.031, 0.02], [0.041, 0.15]].map(function (p) { return new THREE.Vector2(p[0], p[1]); }), lowQ ? 8 : 12);
    var glasses = new THREE.InstancedMesh(glassG, glassMat, glassSpots.length);
    glassSpots.forEach(function (s, i) {
      dummy.position.set(s[0], s[1], s[2]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      if (!s[3]) dummy.matrix.premultiply(eM);
      glasses.setMatrixAt(i, dummy.matrix);
    });
    glasses.name = 'glasses'; glasses.frustumCulled = false; glasses.renderOrder = 3; group.add(glasses);

    // ---------------------------------------------------------------- room lights (all non-shadowing)
    var hemi = new THREE.HemisphereLight(0x6e5d50, 0x241a12, 0.42); hemi.name = 'roomFill'; group.add(hemi);
    var barLights = [-1.3, 1.3].map(function (a) {
      var L = new THREE.PointLight(0xffb26a, 5.5, 9, 2), p = wallM('E', BC + a, 2.1, 1.8).elements;
      L.position.set(p[12], p[13], p[14]); L.name = 'barLight'; group.add(L); return L;
    });
    var roomLights = [{ l: hemi, base: hemi.intensity }].concat(barLights.map(function (l) { return { l: l, base: l.intensity }; }));
    var dimEmissive = [M.strip, M.sconce, M.glowAtlas].map(function (m) { return { m: m, base: m.emissiveIntensity }; });

    // ---------------------------------------------------------------- runtime API
    var dim = 1, pulseT = 0, pulseColor = new THREE.Color(0xffffff), lastTime = 0;
    function update(dt, time) {
      lastTime = time = time || 0;
      if (pulseT > 0) pulseT = Math.max(0, pulseT - (dt || 0) / 0.55);
      var p = pulseT * pulseT, dE = 0.15 + 0.85 * dim, i, j;
      for (i = 0; i < signs.length; i++) {
        var s = signs[i], f = 1 + 0.035 * Math.sin(time * 31 + s.phase) + 0.02 * Math.sin(time * 73 + s.phase * 2.3);
        if (s.glitch) { var h = Math.sin(Math.floor(time * 14) * 12.9898 + s.phase * 78.233) * 43758.5453; h -= Math.floor(h); if (h > 0.982) f *= 0.3; }
        for (j = 0; j < s.mats.length; j++) {
          var m = s.mats[j]; m.mat.emissiveIntensity = m.base * f * dE * (1 + 1.3 * p);
          m.mat.emissive.copy(m.col); if (p > 0) m.mat.emissive.lerp(pulseColor, p * 0.6);
        }
        if (s.light) { s.light.intensity = s.lightBase * f * dim * (1 + 2.5 * p); s.light.color.copy(s.lightCol); if (p > 0) s.light.color.lerp(pulseColor, p * 0.8); }
      }
      M.glowAtlas.emissiveIntensity = dimEmissive[2].base * dE * (1 + 0.04 * Math.sin(time * 9)) * (1 + 0.5 * p);
    }
    function setDim(k) {
      dim = Math.min(1, Math.max(0, k));
      var dE = 0.15 + 0.85 * dim;
      roomLights.forEach(function (r) { r.l.intensity = r.base * dim; });
      lmMats.forEach(function (m) { m.lightMapIntensity = LMI * dim; });
      dimEmissive.forEach(function (d) { d.m.emissiveIntensity = d.base * dE; });
      M.glow.color.setScalar(dim);
      update(0, lastTime);
    }
    function pulse(hex) { pulseColor.set(hex === undefined ? 0xffffff : hex); pulseT = 1; }
    update(0, 0);

    return {
      group: group, lamps: lamps, update: update, setDim: setDim, pulse: pulse,
      cameraLimits: { halfX: HX - 2.0, halfZ: HZ - 0.45, maxY: H - 0.35 },
      // extras (not in the contract): the pendant's bounding box, so a camera can avoid clipping it
      lampBox: { halfX: LAMP_X[2] + 0.25, halfZ: 0.23, minY: LAMP_RIM, maxY: H },
      lights: { hemi: hemi, bar: barLights, neon: signs.map(function (s) { return s.light; }).filter(Boolean) },
      materials: M
    };
  }

  DC.Bar = { build: build };
})();
