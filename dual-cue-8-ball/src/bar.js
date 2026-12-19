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
  // Venue rooms paint their own: spec = { grad: [[stop, css]...], top: 'r,g,b,a' | null, bands: [[elev, thick, rgb, a]], blobs: [[u, elev, ru, rv, rgb, a]], dots: [n, elevMin, elevMax, rgbList] }
  function venueEnvTexture(spec, rand) {
    var W = 512, Hh = 256, c = mkCanvas(W, Hh), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, Hh), i;
    spec.grad.forEach(function (s) { gr.addColorStop(s[0], s[1]); });
    g.fillStyle = gr; g.fillRect(0, 0, W, Hh);
    g.globalCompositeOperation = 'lighter';
    if (spec.top) { var top = g.createLinearGradient(0, 0, 0, 56); top.addColorStop(0, 'rgba(' + spec.top + ')'); top.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = top; g.fillRect(0, 0, W, 56); }
    (spec.bands || []).forEach(function (b) {
      var y = (0.5 - b[0] / PI) * Hh, t = b[1] * Hh, bg = g.createLinearGradient(0, y - t, 0, y + t);
      bg.addColorStop(0, 'rgba(' + b[2] + ',0)'); bg.addColorStop(0.5, 'rgba(' + b[2] + ',' + b[3] + ')'); bg.addColorStop(1, 'rgba(' + b[2] + ',0)');
      g.fillStyle = bg; g.fillRect(b[4] === undefined ? 0 : b[4] * W, y - t, b[5] === undefined ? W : (b[5] - b[4]) * W, 2 * t);
    });
    (spec.blobs || []).forEach(function (b) {
      [-1, 0, 1].forEach(function (k) {
        g.save(); g.translate((b[0] + k) * W, (0.5 - b[1] / PI) * Hh); g.scale(b[2] * W, b[3] * Hh);
        var rg = g.createRadialGradient(0, 0, 0, 0, 0, 1); rg.addColorStop(0, 'rgba(' + b[4] + ',' + b[5] + ')'); rg.addColorStop(0.4, 'rgba(' + b[4] + ',' + b[5] * 0.45 + ')'); rg.addColorStop(1, 'rgba(' + b[4] + ',0)');
        g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
      });
    });
    (spec.dots || []).forEach(function (d) { for (i = 0; i < d[0]; i++) {
      var el = d[1] + rand() * (d[2] - d[1]);
      g.fillStyle = 'rgba(' + d[3][(rand() * d[3].length) | 0] + ',' + (0.4 + rand() * 0.6) + ')';
      g.fillRect(rand() * W, (0.5 - el / PI) * Hh, 1 + rand() * 1.5, 1 + rand() * 1.5);
    } });
    var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; t.mapping = THREE.EquirectangularReflectionMapping;
    return t;
  }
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

  // ------------------------------------------------------------------ venue textures (shop rooms)
  // flat painted / plaster / panel surface: rgb base, amp = noise depth, o.grooves = vertical joints per tile, o.stain = smoke blotches
  function plainTextures(S, rand, rgb, amp, o) {
    o = o || {};
    var n1 = fbm(S, S, 6, 6, 4, rand), n2 = fbm(S, S, 24, 24, 2, rand), HT = new Float32Array(S * S), gw = S * 0.006;
    var col = rgbCanvas(S, S, function (i, x, y, out) {
      var k = 1 + (n1[i] - 0.5) * amp + (n2[i] - 0.5) * amp * 0.5, h = 0.5 + 0.12 * n2[i];
      if (o.stain) { var s = smooth(0.45, 0.75, n1[i]); k *= 1 - o.stain * s; }
      if (o.grooves) { var px = (x % (S / o.grooves)), d = Math.min(px, S / o.grooves - px); var e = smooth(0, gw * 2, d); k *= 0.55 + 0.45 * e; h = e * h; }
      if (o.rows) { var py = (y % (S / o.rows)), dy = Math.min(py, S / o.rows - py), ey = smooth(0, gw * 2, dy); k *= 0.55 + 0.45 * ey; h *= ey; }
      out[0] = Math.min(255, rgb[0] * k); out[1] = Math.min(255, rgb[1] * k); out[2] = Math.min(255, rgb[2] * k); HT[i] = h;
    });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, (o.bump || 1.5) * S / 512)) };
  }
  // polished dark floor tiles (arcade): one tile of the texture = 4 × 4 tiles
  function tileTextures(S, rand) {
    var n = 4, ts = S / n, n1 = fbm(S, S, 8, 8, 3, rand), n2 = noise2(S, S, S / 4, S / 4, rand), HT = new Float32Array(S * S), RG = new Float32Array(S * S), tone = [], i;
    for (i = 0; i < n * n; i++) tone.push(0.75 + rand() * 0.5);
    var col = rgbCanvas(S, S, function (i, x, y, o) {
      var cx = (x / ts) | 0, cy = (y / ts) | 0, lx = x - cx * ts, ly = y - cy * ts, d = Math.min(lx, ts - lx, ly, ts - ly);
      var e = smooth(S * 0.002, S * 0.005, d), t = tone[cy * n + cx] * (0.85 + 0.3 * n1[i]), fleck = n2[i] > 0.93 ? 1.8 : 1;
      o[0] = (16 * t * fleck) * e + 8 * (1 - e); o[1] = (15 * t * fleck) * e + 8 * (1 - e); o[2] = (22 * t * fleck) * e + 10 * (1 - e);
      HT[i] = e; RG[i] = e < 0.5 ? 0.7 : 0.1 + 0.16 * n1[i];
    });
    var rough = rgbCanvas(S, S, function (i, x, y, o) { o[0] = o[1] = o[2] = RG[i] * 255; });
    return { map: tex(col, true), normalMap: tex(normalCanvas(S, S, HT, 2 * S / 1024)), roughnessMap: tex(rough) };
  }
  // casino carpet: burgundy field, gold medallions, navy scrolls. One tile = 1.6 m.
  function carpetTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), u = S / 256, i, k;
    g.fillStyle = '#4a0c16'; g.fillRect(0, 0, S, S);
    function petal(cx, cy, a, r0, r1, wdt, fill) {
      g.save(); g.translate(cx, cy); g.rotate(a); g.fillStyle = fill; g.beginPath(); g.moveTo(r0, 0);
      g.quadraticCurveTo((r0 + r1) / 2, wdt, r1, 0); g.quadraticCurveTo((r0 + r1) / 2, -wdt, r0, 0); g.fill(); g.restore();
    }
    function rosette(cx, cy, r) {
      for (k = 0; k < 12; k++) petal(cx, cy, k * PI / 6, r * 0.25, r, r * 0.2, '#1a2250');
      for (k = 0; k < 12; k++) petal(cx, cy, k * PI / 6 + PI / 12, r * 0.2, r * 0.78, r * 0.12, '#a8741e');
      for (k = 0; k < 8; k++) petal(cx, cy, k * PI / 4, r * 0.1, r * 0.42, r * 0.1, '#5e1420');
      g.fillStyle = '#c8922c'; g.beginPath(); g.arc(cx, cy, r * 0.1, 0, 7); g.fill();
      g.strokeStyle = '#8a5a18'; g.lineWidth = 1.2 * u; g.beginPath(); g.arc(cx, cy, r * 1.08, 0, 7); g.stroke();
    }
    // diagonal trellis of thin gold lines, rosettes on the crossings, small navy diamonds in the cells (all tileable)
    g.strokeStyle = 'rgba(176,122,40,0.8)'; g.lineWidth = 2 * u;
    for (i = -2; i <= 2; i++) { g.beginPath(); g.moveTo(i * S / 2, 0); g.lineTo(i * S / 2 + S, S); g.stroke(); g.beginPath(); g.moveTo(i * S / 2 + S, 0); g.lineTo(i * S / 2, S); g.stroke(); }
    for (i = 0; i < 3; i++) for (k = 0; k < 3; k++) rosette(i * S / 2, k * S / 2, 30 * u);
    for (i = 0; i < 2; i++) for (k = 0; k < 2; k++) {
      var cx = (i + 0.5) * S / 2, cy = (k + 0.5) * S / 2, q;
      g.fillStyle = '#1a2250'; g.beginPath(); g.moveTo(cx, cy - 16 * u); g.lineTo(cx + 11 * u, cy); g.lineTo(cx, cy + 16 * u); g.lineTo(cx - 11 * u, cy); g.closePath(); g.fill();
      g.fillStyle = '#b07a22'; g.beginPath(); g.arc(cx, cy, 3.5 * u, 0, 7); g.fill();
      for (q = 0; q < 4; q++) petal(cx, cy, q * PI / 2 + PI / 4, 18 * u, 34 * u, 5 * u, '#6e1a24');
    }
    var id = g.getImageData(0, 0, S, S), d = id.data, n = fbm(S, S, 16, 16, 2, rand);
    for (i = 0; i < S * S; i++) { var f = (0.82 + 0.3 * n[i]) * (0.86 + rand() * 0.22); d[i * 4] *= f; d[i * 4 + 1] *= f; d[i * 4 + 2] *= f; }
    g.putImageData(id, 0, 0);
    return tex(c, true);
  }
  // red velvet with a tone-on-tone damask. One tile = 0.9 m wide × 1.2 m.
  function damaskTextures(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), i, k;
    g.fillStyle = '#5c0c14'; g.fillRect(0, 0, S, S);
    function motif(cx, cy, s) {
      g.fillStyle = '#7a1620';
      g.beginPath(); g.moveTo(cx, cy - s);
      g.bezierCurveTo(cx + s * 0.7, cy - s * 0.6, cx + s * 0.55, cy - s * 0.1, cx + s * 0.18, cy); g.bezierCurveTo(cx + s * 0.6, cy + s * 0.2, cx + s * 0.5, cy + s * 0.75, cx, cy + s);
      g.bezierCurveTo(cx - s * 0.5, cy + s * 0.75, cx - s * 0.6, cy + s * 0.2, cx - s * 0.18, cy); g.bezierCurveTo(cx - s * 0.55, cy - s * 0.1, cx - s * 0.7, cy - s * 0.6, cx, cy - s);
      g.fill();
      g.fillStyle = '#4a0810'; g.beginPath(); g.ellipse(cx, cy, s * 0.12, s * 0.3, 0, 0, 7); g.fill();
      g.strokeStyle = '#86202a'; g.lineWidth = S * 0.004; for (k = -1; k <= 1; k += 2) { g.beginPath(); g.arc(cx + k * s * 0.5, cy + s * 0.05, s * 0.28, 0, 7); g.stroke(); }
    }
    for (i = 0; i < 3; i++) for (k = 0; k < 3; k++) { motif(i * S / 2, k * S / 2, S * 0.2); motif(i * S / 2 + S / 4, k * S / 2 + S / 4, S * 0.2); }
    var id = g.getImageData(0, 0, S, S), d = id.data, n = fbm(S, S, 12, 12, 2, rand), HT = new Float32Array(S * S);
    for (i = 0; i < S * S; i++) { var f = (0.85 + 0.25 * n[i]) * (0.9 + rand() * 0.16); HT[i] = d[i * 4] / 140; d[i * 4] *= f; d[i * 4 + 1] *= f; d[i * 4 + 2] *= f; }
    g.putImageData(id, 0, 0);
    return { map: tex(c, true), normalMap: tex(normalCanvas(S, S, HT, 1.2 * S / 512)) };
  }

  // old pictures / casino paintings / plates / café name board — invented content, logical size 1024
  var AB = { portA: [0, 0, 256, 320], portB: [256, 0, 256, 320], canal: [512, 0, 512, 320], mill: [0, 320, 512, 320], still: [512, 320, 256, 320],
             clock: [768, 320, 256, 256], plate: [768, 576, 128, 128], plateB: [896, 576, 128, 128], cards: [0, 640, 384, 256], wheel: [384, 640, 384, 256],
             board: [0, 896, 768, 128], dice: [768, 704, 256, 320] };
  function atlasBTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), i, k, gr;
    g.scale(S / 1024, S / 1024);
    g.fillStyle = '#222'; g.fillRect(0, 0, 1024, 1024); g.textAlign = 'center';
    var SERIF = 'Georgia, "Times New Roman", serif';
    function clip(r) { g.save(); g.beginPath(); g.rect(r[0], r[1], r[2], r[3]); g.clip(); }
    function age(r, a) {          // varnish + vignette
      var cx = r[0] + r[2] / 2, cy = r[1] + r[3] / 2, rg = g.createRadialGradient(cx, cy, r[3] * 0.2, cx, cy, r[3] * 0.8);
      rg.addColorStop(0, 'rgba(60,40,10,0)'); rg.addColorStop(1, 'rgba(30,18,4,' + a + ')'); g.fillStyle = rg; g.fillRect(r[0], r[1], r[2], r[3]);
      for (var j = 0; j < 60; j++) { g.fillStyle = 'rgba(40,25,8,' + rand() * 0.08 + ')'; g.fillRect(r[0] + rand() * r[2], r[1] + rand() * r[3], 2 + rand() * 6, 1 + rand() * 3); }
    }
    function portrait(r, bg, coat, hair, female) {
      clip(r); gr = g.createRadialGradient(r[0] + 128, r[1] + 120, 10, r[0] + 128, r[1] + 160, 200); gr.addColorStop(0, bg[0]); gr.addColorStop(1, bg[1]);
      g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]);
      var cx = r[0] + 128, cy = r[1] + 130;
      g.fillStyle = coat; g.beginPath(); g.moveTo(cx - 110, r[1] + 320); g.quadraticCurveTo(cx - 100, cy + 80, cx, cy + 70); g.quadraticCurveTo(cx + 100, cy + 80, cx + 110, r[1] + 320); g.fill();
      g.fillStyle = female ? '#e8dcc0' : '#d8ccb0'; g.beginPath(); g.moveTo(cx - 22, cy + 70); g.lineTo(cx, cy + 120); g.lineTo(cx + 22, cy + 70); g.fill();
      g.fillStyle = '#c89a78'; g.fillRect(cx - 16, cy + 30, 32, 44);
      g.beginPath(); g.ellipse(cx, cy, 44, 56, 0, 0, 7); g.fill();
      g.fillStyle = hair; g.beginPath(); g.ellipse(cx, cy - 28, 48, female ? 40 : 30, 0, PI, 0); g.fill();
      if (female) { g.beginPath(); g.ellipse(cx - 40, cy + 6, 16, 48, 0.1, 0, 7); g.ellipse(cx + 40, cy + 6, 16, 48, -0.1, 0, 7); g.fill(); g.fillStyle = '#e0d8c8'; for (k = 0; k < 9; k++) { g.beginPath(); g.arc(cx - 32 + k * 8, cy + 84 + Math.abs(k - 4) * -2, 3.5, 0, 7); g.fill(); } }
      else { g.fillStyle = hair; g.beginPath(); g.ellipse(cx - 14, cy + 24, 16, 6, 0.2, 0, 7); g.ellipse(cx + 14, cy + 24, 16, 6, -0.2, 0, 7); g.fill(); }
      g.fillStyle = '#3a2418'; g.fillRect(cx - 20, cy - 4, 10, 5); g.fillRect(cx + 10, cy - 4, 10, 5);
      age(r, 0.75); g.restore();
    }
    portrait(AB.portA, ['#6a5a3a', '#241a0e'], '#1e1812', '#2a1c12', false);
    portrait(AB.portB, ['#4a4a3a', '#16140c'], '#2c1a22', '#3a2012', true);
    // canal houses at dusk
    var r = AB.canal; clip(r);
    gr = g.createLinearGradient(0, r[1], 0, r[1] + 320); gr.addColorStop(0, '#5a6a7a'); gr.addColorStop(0.55, '#c8a878'); gr.addColorStop(0.62, '#3a3428'); gr.addColorStop(1, '#1e2228');
    g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]);
    var hx = r[0] + 10, cols = ['#5a2a1c', '#3c2a20', '#6a3a24', '#2e2620', '#4a3020', '#5c3424'];
    for (i = 0; i < 8; i++) {
      var w = 52 + rand() * 18, hh = 120 + rand() * 50, base = r[1] + 210, top = base - hh;
      g.fillStyle = cols[i % cols.length]; g.beginPath(); g.moveTo(hx, base); g.lineTo(hx, top + 26);
      if (i % 3 === 0) { g.lineTo(hx + w * 0.2, top + 26); g.lineTo(hx + w * 0.2, top + 10); g.lineTo(hx + w * 0.8, top + 10); g.lineTo(hx + w * 0.8, top + 26); }
      else if (i % 3 === 1) { g.lineTo(hx + w / 2, top - 8); }
      else { g.quadraticCurveTo(hx + w / 2, top - 30, hx + w, top + 26); }
      g.lineTo(hx + w, top + 26); g.lineTo(hx + w, base); g.closePath(); g.fill();
      g.fillStyle = 'rgba(240,200,120,0.75)'; for (k = 0; k < 3; k++) for (var j = 0; j < 2; j++) if (rand() < 0.6) g.fillRect(hx + 10 + j * (w - 30), top + 40 + k * 34, 12, 18);
      hx += w + 2;
    }
    g.fillStyle = 'rgba(240,200,120,0.25)'; for (i = 0; i < 30; i++) g.fillRect(r[0] + rand() * 512, r[1] + 222 + rand() * 90, 6 + rand() * 30, 2);
    age(r, 0.7); g.restore();
    // windmill landscape
    r = AB.mill; clip(r);
    gr = g.createLinearGradient(0, r[1], 0, r[1] + 320); gr.addColorStop(0, '#8a9aa0'); gr.addColorStop(0.6, '#d8c8a0'); gr.addColorStop(0.61, '#5a6a3a'); gr.addColorStop(1, '#2a3418');
    g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]);
    for (i = 0; i < 5; i++) { g.fillStyle = 'rgba(255,250,235,0.35)'; g.beginPath(); g.ellipse(r[0] + 60 + i * 100, r[1] + 50 + (i % 2) * 30, 60, 18, 0, 0, 7); g.fill(); }
    var mx = r[0] + 330, my = r[1] + 196;
    g.fillStyle = '#2a2018'; g.beginPath(); g.moveTo(mx - 26, my); g.lineTo(mx - 14, my - 90); g.lineTo(mx + 14, my - 90); g.lineTo(mx + 26, my); g.fill();
    g.beginPath(); g.moveTo(mx - 18, my - 90); g.lineTo(mx, my - 112); g.lineTo(mx + 18, my - 90); g.fill();
    g.strokeStyle = '#2a2018'; g.lineWidth = 5; for (k = 0; k < 4; k++) { var a = 0.4 + k * PI / 2; g.beginPath(); g.moveTo(mx, my - 98); g.lineTo(mx + Math.cos(a) * 80, my - 98 + Math.sin(a) * 80); g.stroke(); g.lineWidth = 12; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(mx + Math.cos(a) * 25, my - 98 + Math.sin(a) * 25); g.lineTo(mx + Math.cos(a) * 78, my - 98 + Math.sin(a) * 78); g.stroke(); g.globalAlpha = 1; g.lineWidth = 5; }
    g.fillStyle = '#3a4820'; g.fillRect(r[0], r[1] + 200, 512, 6); g.fillStyle = 'rgba(180,200,210,0.4)'; g.fillRect(r[0], r[1] + 250, 512, 8);
    age(r, 0.7); g.restore();
    // still life
    r = AB.still; clip(r); g.fillStyle = '#1a140c'; g.fillRect(r[0], r[1], r[2], r[3]); g.fillStyle = '#3a2a18'; g.fillRect(r[0], r[1] + 220, 256, 100);
    [['#a83a1a', 80, 200, 30], ['#c8a030', 130, 196, 26], ['#6a2a40', 170, 206, 22], ['#8a9a3a', 110, 170, 24]].forEach(function (f) { g.fillStyle = f[0]; g.beginPath(); g.arc(r[0] + f[1], r[1] + f[2], f[3], 0, 7); g.fill(); g.fillStyle = 'rgba(255,240,200,0.4)'; g.beginPath(); g.arc(r[0] + f[1] - f[3] * 0.35, r[1] + f[2] - f[3] * 0.35, f[3] * 0.25, 0, 7); g.fill(); });
    g.fillStyle = '#4a5a50'; g.beginPath(); g.moveTo(r[0] + 190, r[1] + 222); g.lineTo(r[0] + 196, r[1] + 120); g.lineTo(r[0] + 186, r[1] + 100); g.lineTo(r[0] + 214, r[1] + 100); g.lineTo(r[0] + 206, r[1] + 120); g.lineTo(r[0] + 214, r[1] + 222); g.fill();
    age(r, 0.8); g.restore();
    // clock face
    r = AB.clock; var ccx = r[0] + 128, ccy = r[1] + 128;
    g.fillStyle = '#e8dcbc'; g.beginPath(); g.arc(ccx, ccy, 124, 0, 7); g.fill(); g.strokeStyle = '#2a1a10'; g.lineWidth = 3; g.beginPath(); g.arc(ccx, ccy, 112, 0, 7); g.stroke();
    var RN = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
    g.fillStyle = '#2a1a10'; g.font = 'bold 20px ' + SERIF; for (i = 0; i < 12; i++) { var aa = i * PI / 6 - PI / 2; g.fillText(RN[i], ccx + Math.cos(aa) * 92, ccy + Math.sin(aa) * 92 + 7); }
    g.lineWidth = 6; g.beginPath(); g.moveTo(ccx, ccy); g.lineTo(ccx + Math.cos(-2.1) * 55, ccy + Math.sin(-2.1) * 55); g.stroke(); g.lineWidth = 3.5; g.beginPath(); g.moveTo(ccx, ccy); g.lineTo(ccx + Math.cos(-0.6) * 85, ccy + Math.sin(-0.6) * 85); g.stroke();
    g.beginPath(); g.arc(ccx, ccy, 6, 0, 7); g.fill(); age(r, 0.4);
    // delft-style plates
    [AB.plate, AB.plateB].forEach(function (p, n) {
      var px = p[0] + 64, py = p[1] + 64; g.fillStyle = '#eef0f2'; g.beginPath(); g.arc(px, py, 62, 0, 7); g.fill();
      g.strokeStyle = '#2a4a9a'; g.lineWidth = 4; g.beginPath(); g.arc(px, py, 56, 0, 7); g.stroke(); g.lineWidth = 2; g.beginPath(); g.arc(px, py, 38, 0, 7); g.stroke();
      g.fillStyle = '#2a4a9a'; for (k = 0; k < 12; k++) { var b = k * PI / 6; g.beginPath(); g.arc(px + Math.cos(b) * 47, py + Math.sin(b) * 47, 3.5, 0, 7); g.fill(); }
      if (n === 0) { g.fillRect(px - 2, py - 24, 4, 40); g.beginPath(); g.moveTo(px - 18, py - 10); g.lineTo(px + 18, py - 10); g.lineTo(px, py - 30); g.fill(); g.fillRect(px - 26, py + 14, 52, 4); }
      else { for (k = 0; k < 5; k++) { var b2 = k * 2 * PI / 5; g.beginPath(); g.ellipse(px + Math.cos(b2) * 14, py + Math.sin(b2) * 14, 12, 6, b2, 0, 7); g.fill(); } }
    });
    // casino: royal flush fan
    r = AB.cards; clip(r); g.fillStyle = '#0c3a2a'; g.fillRect(r[0], r[1], r[2], r[3]);
    var suits = ['A', 'K', 'Q', 'J', '10'];
    for (i = 0; i < 5; i++) {
      g.save(); g.translate(r[0] + 192, r[1] + 250); g.rotate((i - 2) * 0.24); g.fillStyle = '#f4efe4'; g.fillRect(-42, -200, 84, 118); g.strokeStyle = '#998'; g.lineWidth = 1; g.strokeRect(-42, -200, 84, 118);
      g.fillStyle = '#b01818'; g.font = 'bold 26px ' + SERIF; g.fillText(suits[i], -20, -172);
      g.beginPath(); g.moveTo(0, -112); g.bezierCurveTo(-30, -134, -18, -160, 0, -146); g.bezierCurveTo(18, -160, 30, -134, 0, -112); g.fill(); g.restore();
    }
    g.strokeStyle = '#c8a040'; g.lineWidth = 6; g.strokeRect(r[0] + 8, r[1] + 8, r[2] - 16, r[3] - 16); g.restore();
    // casino: roulette wheel art
    r = AB.wheel; clip(r); g.fillStyle = '#140808'; g.fillRect(r[0], r[1], r[2], r[3]);
    var wx = r[0] + 192, wy = r[1] + 128;
    for (i = 0; i < 37; i++) { g.fillStyle = i === 0 ? '#1a7a3a' : (i % 2 ? '#a01818' : '#141414'); g.beginPath(); g.moveTo(wx, wy); g.arc(wx, wy, 112, i * 2 * PI / 37, (i + 1) * 2 * PI / 37); g.closePath(); g.fill(); }
    g.fillStyle = '#6a4010'; g.beginPath(); g.arc(wx, wy, 70, 0, 7); g.fill(); g.fillStyle = '#d8a848'; g.beginPath(); g.arc(wx, wy, 22, 0, 7); g.fill();
    g.strokeStyle = '#d8a848'; g.lineWidth = 5; g.beginPath(); g.arc(wx, wy, 114, 0, 7); g.stroke();
    for (k = 0; k < 4; k++) { g.lineWidth = 4; g.beginPath(); g.moveTo(wx, wy); g.lineTo(wx + Math.cos(k * PI / 2 + 0.4) * 60, wy + Math.sin(k * PI / 2 + 0.4) * 60); g.stroke(); }
    g.fillStyle = '#fff'; g.beginPath(); g.arc(wx + 90, wy - 40, 7, 0, 7); g.fill(); g.restore();
    // casino: dice still
    r = AB.dice; clip(r); gr = g.createLinearGradient(0, r[1], 0, r[1] + 320); gr.addColorStop(0, '#1a0c20'); gr.addColorStop(1, '#3a0c14'); g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]);
    [[90, 200, 0.2], [170, 230, -0.3]].forEach(function (d) { g.save(); g.translate(r[0] + d[0], r[1] + d[1]); g.rotate(d[2]); g.fillStyle = '#e8e0d0'; g.fillRect(-40, -40, 80, 80); g.fillStyle = '#a01818'; [[-20, -20], [20, 20], [0, 0], [20, -20], [-20, 20]].forEach(function (p) { g.beginPath(); g.arc(p[0], p[1], 7, 0, 7); g.fill(); }); g.restore(); });
    g.fillStyle = '#d8a848'; g.font = 'italic bold 34px ' + SERIF; g.fillText('Fortuna', r[0] + 128, r[1] + 70); g.restore();
    // café name board
    r = AB.board; g.fillStyle = '#1c120a'; g.fillRect(r[0], r[1], r[2], r[3]); g.strokeStyle = '#b08a3a'; g.lineWidth = 5; g.strokeRect(r[0] + 8, r[1] + 8, r[2] - 16, r[3] - 16);
    g.fillStyle = '#d8b25a'; g.font = 'bold 58px ' + SERIF; g.fillText('CAFÉ DE KEU', r[0] + 384, r[1] + 74); g.font = 'italic 22px ' + SERIF; g.fillText('biljart  ·  bier  ·  sinds 1911', r[0] + 384, r[1] + 108);
    return tex(c, true, true);
  }

  // arcade cabinet screens + marquees, slot machine reels, high-score board. Logical size 1024.
  var EB = { board: [0, 576, 512, 256], space: [512, 576, 512, 256], jackpot: [512, 480, 512, 96] };
  (function () { var i; for (i = 0; i < 6; i++) { EB['s' + i] = [(i % 4) * 256, ((i / 4) | 0) * 192, 256, 192]; EB['m' + i] = [(i % 4) * 256, 384 + ((i / 4) | 0) * 96, 256, 96]; } for (i = 0; i < 3; i++) EB['sl' + i] = [512 + i * 170, 192, 170, 192]; })();
  function emissiveBTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), i, j, k, r, gr;
    g.scale(S / 1024, S / 1024); g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 1024); g.textAlign = 'center';
    var SANS = '"Arial Black", Impact, "DejaVu Sans", sans-serif', MONO = 'bold 15px "Courier New", monospace';
    function scan(r) { g.fillStyle = 'rgba(0,0,0,0.28)'; for (var y = r[1]; y < r[1] + r[3]; y += 3) g.fillRect(r[0], y, r[2], 1); }
    function stars(r, n) { for (var q = 0; q < n; q++) { g.fillStyle = 'rgba(255,255,255,' + (0.2 + rand() * 0.6) + ')'; g.fillRect(r[0] + rand() * r[2], r[1] + rand() * r[3], 2, 2); } }
    // s0 invaders
    r = EB.s0; g.fillStyle = '#03051a'; g.fillRect(r[0], r[1], r[2], r[3]); stars(r, 30);
    var cl = ['#ff4a6a', '#ffd23a', '#3ae0ff', '#7dff6a'];
    for (j = 0; j < 4; j++) for (i = 0; i < 8; i++) { if ((i * 5 + j * 3) % 9 === 0) continue; g.fillStyle = cl[j]; g.fillRect(r[0] + 34 + i * 24, r[1] + 36 + j * 22, 14, 10); g.fillRect(r[0] + 38 + i * 24, r[1] + 32 + j * 22, 6, 4); }
    g.fillStyle = '#e8f2ff'; g.fillRect(r[0] + 116, r[1] + 168, 26, 8); g.fillRect(r[0] + 125, r[1] + 160, 8, 8);
    g.fillStyle = '#fff'; g.font = MONO; g.fillText('1UP 012450', r[0] + 128, r[1] + 20); scan(r);
    // s1 racer
    r = EB.s1; gr = g.createLinearGradient(0, r[1], 0, r[1] + 96); gr.addColorStop(0, '#1a0638'); gr.addColorStop(1, '#ff3a8a'); g.fillStyle = gr; g.fillRect(r[0], r[1], 256, 96);
    g.fillStyle = '#ffb030'; g.beginPath(); g.arc(r[0] + 128, r[1] + 96, 36, PI, 0); g.fill();
    g.fillStyle = '#0a0418'; g.fillRect(r[0], r[1] + 96, 256, 96);
    g.strokeStyle = '#ff2aa0'; g.lineWidth = 2; for (i = 0; i < 9; i++) { g.beginPath(); g.moveTo(r[0] + 128, r[1] + 96); g.lineTo(r[0] + 128 + (i - 4) * 70, r[1] + 192); g.stroke(); }
    for (i = 1; i < 7; i++) { var yy = r[1] + 96 + 96 * Math.pow(i / 6, 2); g.beginPath(); g.moveTo(r[0], yy); g.lineTo(r[0] + 256, yy); g.stroke(); }
    g.fillStyle = '#3ae0ff'; g.fillRect(r[0] + 108, r[1] + 158, 40, 16); g.fillStyle = '#ff4a4a'; g.fillRect(r[0] + 108, r[1] + 170, 10, 5); g.fillRect(r[0] + 138, r[1] + 170, 10, 5); scan(r);
    // s2 snake
    r = EB.s2; g.fillStyle = '#061206'; g.fillRect(r[0], r[1], r[2], r[3]); g.strokeStyle = '#2aff6a'; g.lineWidth = 3; g.strokeRect(r[0] + 10, r[1] + 26, 236, 156);
    g.fillStyle = '#2aff6a'; [[4, 3], [5, 3], [6, 3], [7, 3], [7, 4], [7, 5], [8, 5], [9, 5], [10, 5], [10, 6]].forEach(function (p) { g.fillRect(r[0] + 14 + p[0] * 14, r[1] + 30 + p[1] * 14, 12, 12); });
    g.fillStyle = '#ff3a3a'; g.fillRect(r[0] + 14 + 13 * 14, r[1] + 30 + 8 * 14, 12, 12);
    g.fillStyle = '#c8ffd0'; g.font = MONO; g.fillText('LEN 10  HI 0388', r[0] + 128, r[1] + 18); scan(r);
    // s3 paddle duel
    r = EB.s3; g.fillStyle = '#04040c'; g.fillRect(r[0], r[1], r[2], r[3]);
    g.fillStyle = '#e8e8ff'; for (i = 0; i < 12; i++) g.fillRect(r[0] + 126, r[1] + 8 + i * 16, 4, 9);
    g.fillRect(r[0] + 20, r[1] + 60, 7, 40); g.fillRect(r[0] + 228, r[1] + 110, 7, 40); g.fillRect(r[0] + 160, r[1] + 92, 8, 8);
    g.font = 'bold 40px "Courier New", monospace'; g.fillText('3', r[0] + 80, r[1] + 46); g.fillText('7', r[0] + 176, r[1] + 46); scan(r);
    // s4 asteroid shooter
    r = EB.s4; g.fillStyle = '#02020a'; g.fillRect(r[0], r[1], r[2], r[3]); stars(r, 50);
    g.strokeStyle = '#c8d0ff'; g.lineWidth = 2;
    for (i = 0; i < 6; i++) { var ax = r[0] + 30 + rand() * 196, ay = r[1] + 30 + rand() * 120, ar = 8 + rand() * 16; g.beginPath(); for (k = 0; k < 8; k++) { var an = k * PI / 4; g.lineTo(ax + Math.cos(an) * ar * (0.7 + rand() * 0.4), ay + Math.sin(an) * ar * (0.7 + rand() * 0.4)); } g.closePath(); g.stroke(); }
    g.strokeStyle = '#ffe23a'; g.beginPath(); g.moveTo(r[0] + 128, r[1] + 150); g.lineTo(r[0] + 118, r[1] + 176); g.lineTo(r[0] + 138, r[1] + 176); g.closePath(); g.stroke(); scan(r);
    // s5 brick breaker
    r = EB.s5; g.fillStyle = '#060312'; g.fillRect(r[0], r[1], r[2], r[3]);
    var bc = ['#ff3a6a', '#ff9a2a', '#ffe23a', '#3aff8a', '#3ac8ff', '#a05aff'];
    for (j = 0; j < 6; j++) for (i = 0; i < 9; i++) { if (j > 3 && (i + j) % 3 === 0) continue; g.fillStyle = bc[j]; g.fillRect(r[0] + 10 + i * 26.5, r[1] + 22 + j * 12, 24, 9); }
    g.fillStyle = '#fff'; g.fillRect(r[0] + 100, r[1] + 176, 50, 7); g.beginPath(); g.arc(r[0] + 150, r[1] + 140, 5, 0, 7); g.fill(); scan(r);
    // marquees
    var MQ = [['CUE', 'BLASTER', '#ff2a8a', '#ffb020'], ['STAR', 'RACK', '#2a3aff', '#3ae0ff'], ['NEON', 'DRIFT', '#ff3aa0', '#7a2aff'], ['POCKET', 'PANIC', '#ffcc20', '#ff4a20'], ['BRICK', 'BREAK', '#2aff8a', '#1a6aff'], ['SNAKE', 'PIT', '#2aff4a', '#d0ff2a']];
    MQ.forEach(function (q, n) {
      r = EB['m' + n]; gr = g.createLinearGradient(r[0], r[1], r[0] + 256, r[1] + 96); gr.addColorStop(0, q[2]); gr.addColorStop(1, q[3]);
      g.fillStyle = gr; g.fillRect(r[0], r[1], 256, 96);
      g.font = 'italic bold 34px ' + SANS; g.fillStyle = '#14062a'; g.fillText(q[0], r[0] + 130, r[1] + 42); g.fillText(q[1], r[0] + 130, r[1] + 80);
      g.fillStyle = '#fff6e0'; g.fillText(q[0], r[0] + 127, r[1] + 39); g.fillText(q[1], r[0] + 127, r[1] + 77);
    });
    // slot reels
    var SY = [['7', '#e82020'], ['BAR', '#20202a'], ['\u2666', '#e8a020'], ['\u2605', '#2a6ae8'], ['\u2663', '#208a3a']];
    for (k = 0; k < 3; k++) {
      r = EB['sl' + k]; g.fillStyle = '#f4ecd8'; g.fillRect(r[0], r[1], r[2], r[3]);
      for (j = 0; j < 3; j++) {
        var s = SY[(k * 2 + j + (j === 1 ? 0 : 1)) % SY.length]; if (j === 1) s = SY[0];
        g.fillStyle = s[1]; g.font = 'bold ' + (s[0].length > 1 ? 30 : 50) + 'px ' + SANS; g.fillText(s[0], r[0] + 85, r[1] + 48 + j * 64);
      }
      gr = g.createLinearGradient(0, r[1], 0, r[1] + 192); gr.addColorStop(0, 'rgba(0,0,0,0.6)'); gr.addColorStop(0.3, 'rgba(0,0,0,0)'); gr.addColorStop(0.7, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)');
      g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]); g.fillStyle = '#e82020'; g.fillRect(r[0], r[1] + 95, r[2], 3);
    }
    // jackpot marquee
    r = EB.jackpot; gr = g.createLinearGradient(r[0], 0, r[0] + 512, 0); gr.addColorStop(0, '#8a0a10'); gr.addColorStop(0.5, '#e02a20'); gr.addColorStop(1, '#8a0a10'); g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]);
    for (i = 0; i < 26; i++) { g.fillStyle = i % 2 ? '#fff0b0' : '#ffc040'; g.beginPath(); g.arc(r[0] + 10 + i * 19.6, r[1] + 8, 5, 0, 7); g.arc(r[0] + 10 + i * 19.6, r[1] + 88, 5, 0, 7); g.fill(); }
    g.fillStyle = '#ffe080'; g.font = 'italic bold 52px ' + SANS; g.fillText('JACKPOT', r[0] + 256, r[1] + 66);
    // high-score board
    r = EB.board; g.fillStyle = '#05020e'; g.fillRect(r[0], r[1], r[2], r[3]); g.strokeStyle = '#ff2aa0'; g.lineWidth = 4; g.strokeRect(r[0] + 6, r[1] + 6, r[2] - 12, r[3] - 12);
    g.fillStyle = '#3ae0ff'; g.font = 'bold 34px "Courier New", monospace'; g.fillText('HIGH SCORES', r[0] + 256, r[1] + 48);
    var HS = [['1ST', 'SJK', '998 410'], ['2ND', 'BTB', '812 300'], ['3RD', 'GSE', '640 120'], ['4TH', 'SHK', '512 990'], ['5TH', 'AUT', '488 000']], hc = ['#ffe23a', '#e8e8ff', '#ff9a4a', '#7dff6a', '#ff6ab0'];
    g.font = 'bold 26px "Courier New", monospace';
    HS.forEach(function (h, n) { g.fillStyle = hc[n]; g.textAlign = 'left'; g.fillText(h[0], r[0] + 60, r[1] + 94 + n * 34); g.fillText(h[1], r[0] + 170, r[1] + 94 + n * 34); g.textAlign = 'right'; g.fillText(h[2], r[0] + 452, r[1] + 94 + n * 34); g.textAlign = 'center'; });
    // space-scape art panel
    r = EB.space; gr = g.createLinearGradient(0, r[1], 0, r[1] + 256); gr.addColorStop(0, '#0a0220'); gr.addColorStop(1, '#3a0a4a'); g.fillStyle = gr; g.fillRect(r[0], r[1], r[2], r[3]); stars(r, 120);
    gr = g.createRadialGradient(r[0] + 360, r[1] + 110, 10, r[0] + 360, r[1] + 110, 80); gr.addColorStop(0, '#ffb0e0'); gr.addColorStop(0.6, '#c02a8a'); gr.addColorStop(1, 'rgba(120,10,80,0)'); g.fillStyle = gr; g.fillRect(r[0] + 260, r[1] + 10, 200, 200);
    g.strokeStyle = '#3ae0ff'; g.lineWidth = 3; g.beginPath(); g.ellipse(r[0] + 360, r[1] + 110, 110, 22, -0.25, 0, 7); g.stroke();
    g.strokeStyle = '#ff2aa0'; g.lineWidth = 2; for (i = 0; i < 12; i++) { var yy2 = r[1] + 200 + i * i * 0.5; g.beginPath(); g.moveTo(r[0], yy2); g.lineTo(r[0] + 512, yy2); g.stroke(); }
    return tex(c, true, true);
  }

  // night sky for the rooftop dome (equirect): zenith navy → violet → warm city haze at the horizon, stars, a moon
  function skyTexture(rand) {
    var W = 1024, Hh = 512, c = mkCanvas(W, Hh), g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, Hh), i;
    gr.addColorStop(0, '#02040c'); gr.addColorStop(0.25, '#060c22'); gr.addColorStop(0.42, '#121a3e'); gr.addColorStop(0.48, '#2a2550'); gr.addColorStop(0.5, '#4a3448');
    gr.addColorStop(0.505, '#1a1420'); gr.addColorStop(0.6, '#0c0a10'); gr.addColorStop(1, '#060508');
    g.fillStyle = gr; g.fillRect(0, 0, W, Hh);
    for (i = 0; i < 900; i++) {
      var y = Math.pow(rand(), 1.6) * Hh * 0.45, a = (0.25 + rand() * 0.75) * (1 - y / (Hh * 0.47));
      g.fillStyle = 'rgba(' + (rand() < 0.2 ? '255,220,200' : '220,230,255') + ',' + a + ')'; var s = rand() < 0.06 ? 2 : 1; g.fillRect(rand() * W, y, s, s);
    }
    var mx = W * 0.62, my = Hh * 0.2, rg = g.createRadialGradient(mx, my, 4, mx, my, 60);
    rg.addColorStop(0, 'rgba(200,210,255,0.35)'); rg.addColorStop(1, 'rgba(200,210,255,0)'); g.fillStyle = rg; g.fillRect(mx - 60, my - 60, 120, 120);
    g.fillStyle = '#f4f0e0'; g.beginPath(); g.arc(mx, my, 9, 0, 7); g.fill(); g.fillStyle = 'rgba(160,160,170,0.5)'; g.beginPath(); g.arc(mx - 3, my + 2, 3, 0, 7); g.arc(mx + 3, my - 3, 2, 0, 7); g.fill();
    var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding;
    return t;
  }
  // skyline facades: a 16 × 16 grid of windows, ~35 % lit in warm / cool tones
  function cityTexture(S, rand) {
    var c = mkCanvas(S, S), g = c.getContext('2d'), n = 32, cw = S / n, i, j;
    g.fillStyle = '#000'; g.fillRect(0, 0, S, S);
    var tones = ['255,196,120', '255,214,160', '255,170,90', '200,220,255', '170,200,255', '255,236,200'];
    for (j = 0; j < n; j++) { var floorLit = rand() < 0.2; for (i = 0; i < n; i++) {
      if (rand() < (floorLit ? 0.75 : 0.3)) {
        var a = 0.35 + rand() * 0.65; g.fillStyle = 'rgba(' + tones[(rand() * tones.length) | 0] + ',' + a + ')';
        g.fillRect(i * cw + cw * 0.2, j * cw + cw * 0.22, cw * 0.6, cw * 0.56);
      } else { g.fillStyle = 'rgba(30,38,56,0.5)'; g.fillRect(i * cw + cw * 0.2, j * cw + cw * 0.22, cw * 0.6, cw * 0.56); }
    } }
    return tex(c, true);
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
    '8': [{ c: true, p: ring(0.3, 0.76, 0.22, 0.24, 16) }, { c: true, p: ring(0.3, 0.27, 0.27, 0.27, 18) }],
    F: [{ p: [[0.56, 1], [0, 1], [0, 0]] }, { p: [[0, 0.52], [0.42, 0.52]] }],
    T: [{ p: [[0, 1], [0.6, 1]] }, { p: [[0.3, 1], [0.3, 0]] }],
    I: [{ p: [[0.3, 0], [0.3, 1]] }],
    Y: [{ p: [[0, 1], [0.3, 0.5], [0.6, 1]] }, { p: [[0.3, 0.5], [0.3, 0]] }],
    K: [{ p: [[0, 0], [0, 1]] }, { p: [[0.56, 1], [0, 0.4]] }, { p: [[0.17, 0.58], [0.58, 0]] }],
    S: [{ p: arcPts(0.3, 0.75, 0.27, 0.25, PI * 0.15, PI * 1.5, 12).concat(arcPts(0.3, 0.25, 0.3, 0.25, PI * 0.5, -PI * 0.85, 12).slice(1)) }]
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

  // painted environment per shop venue (see venueEnvTexture)
  var ENV = {
    bruin: { grad: [[0, '#120c08'], [0.24, '#17100a'], [0.27, '#2c1a10'], [0.495, '#382214'], [0.505, '#1a100a'], [0.62, '#160e08'], [0.64, '#24160c'], [1, '#2a1a0e']],
      top: '255,184,110,0.4',
      blobs: [[0.5, 0.2, 0.12, 0.1, '255,165,80', 0.9], [0.06, 0.12, 0.04, 0.05, '255,150,60', 0.8], [0.94, 0.12, 0.04, 0.05, '255,150,60', 0.8],
              [0.68, 0.3, 0.035, 0.07, '70,110,200', 0.45], [0.82, 0.3, 0.035, 0.07, '70,110,200', 0.4], [0.68, 0.42, 0.03, 0.03, '255,110,50', 0.7],
              [0.125, 0.3, 0.02, 0.03, '255,170,90', 0.7], [0.375, 0.3, 0.02, 0.03, '255,170,90', 0.7], [0.625, 0.3, 0.02, 0.03, '255,170,90', 0.6], [0.875, 0.3, 0.02, 0.03, '255,170,90', 0.6]] },
    arcade: { grad: [[0, '#040309'], [0.45, '#0a0614'], [0.5, '#140a22'], [0.55, '#07040c'], [1, '#0c0814']],
      bands: [[0.5, 0.018, '255,40,170', 0.95, 0.1, 0.4], [0.47, 0.012, '160,60,255', 0.8, 0.1, 0.4], [0.5, 0.018, '50,220,255', 0.95, 0.6, 0.9], [0.47, 0.012, '60,110,255', 0.8, 0.6, 0.9],
              [0.5, 0.018, '150,60,255', 0.9, 0.88, 1], [0.5, 0.018, '150,60,255', 0.9, 0, 0.12], [0.5, 0.018, '60,120,255', 0.9, 0.38, 0.62], [-0.55, 0.05, '90,40,140', 0.35]],
      blobs: [[0.25, 0.34, 0.08, 0.06, '255,40,170', 0.9], [0.75, 0.3, 0.07, 0.07, '50,220,255', 0.8], [0, 0.12, 0.1, 0.08, '120,90,255', 0.7], [0.5, 0.12, 0.1, 0.08, '80,160,255', 0.7],
              [0.04, 0.16, 0.02, 0.04, '255,80,140', 0.8], [0.96, 0.16, 0.02, 0.04, '80,255,140', 0.8], [0.46, 0.16, 0.02, 0.04, '255,200,60', 0.8], [0.54, 0.16, 0.02, 0.04, '60,220,255', 0.8]] },
    casino: { grad: [[0, '#1a0c08'], [0.24, '#28100c'], [0.27, '#4a1410'], [0.495, '#561812'], [0.505, '#2a0c0a'], [0.62, '#200808'], [0.64, '#3a0e0e'], [1, '#3a1010']],
      top: '255,200,130,0.55',
      blobs: [[0, 0.5, 0.07, 0.08, '255,214,150', 0.95], [0.5, 0.5, 0.07, 0.08, '255,214,150', 0.95], [0.5, 0.18, 0.12, 0.1, '255,170,90', 0.8], [0.25, 0.32, 0.06, 0.04, '255,190,60', 0.8],
              [0, 0.08, 0.05, 0.05, '255,80,60', 0.6], [0.125, 0.3, 0.02, 0.03, '255,190,110', 0.7], [0.375, 0.3, 0.02, 0.03, '255,190,110', 0.7], [0.625, 0.3, 0.02, 0.03, '255,190,110', 0.7], [0.875, 0.3, 0.02, 0.03, '255,190,110', 0.7]] },
    rooftop: { grad: [[0, '#02040c'], [0.3, '#0a1230'], [0.46, '#1e2250'], [0.5, '#3a2c48'], [0.505, '#120e10'], [0.6, '#1a140e'], [1, '#221810']],
      blobs: [[0.5, 0.15, 0.1, 0.1, '255,160,80', 0.7], [0.25, 0.75, 0.25, 0.15, '255,190,110', 0.35], [0.75, 0.75, 0.25, 0.15, '255,190,110', 0.35], [0, 0.7, 0.2, 0.15, '255,190,110', 0.3], [0.62, 1.1, 0.04, 0.04, '200,210,255', 0.4]],
      dots: [[500, -0.06, 0.1, ['255,200,130', '255,220,170', '190,210,255', '255,170,90']], [160, 0.35, 1.3, ['220,230,255']], [90, 0.4, 0.9, ['255,200,130']]] }
  };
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
    var VENUE = (DC.SKIN && DC.SKIN.venue) || 'bar';                 // shop venue (the page reloads on equip)
    if (['bar', 'bruin', 'arcade', 'casino', 'rooftop'].indexOf(VENUE) < 0) VENUE = 'bar';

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
    var lmTex = new THREE.CanvasTexture(lmC); lmTex.encoding = THREE.sRGBEncoding; lmTex.generateMipmaps = false; lmTex.minFilter = THREE.LinearFilter;
    var LMI = 3.2, lmMats = [], envTex, M, fl, br, wd, pn, ce, atlasTex, emTex, radTex;
    function Std(o, name, tile) { if (envTex && o.envMap === undefined) o.envMap = envTex; var m = new THREE.MeshStandardMaterial(o); m.name = name; if (tile) m.userData.tile = tile; if (o.lightMap) lmMats.push(m); return m; }
    var tickers = [], extraDim = [], extraDimColor = [], vFills = [];   // venue rooms: per-frame animators, things that follow setDim, fill lights
    if (VENUE !== 'bar') venueMaterials();
    else {
    fl = floorTextures(TS, rand); br = brickTextures(TS, rand); wd = woodTextures(TS2, rand);
    pn = panelTextures(TS2 / 2, TS2, rand); ce = ceilTextures(256, rand);
    atlasTex = atlasTexture(lowQ ? 512 : 1024, rand); emTex = emissiveTexture(lowQ ? 256 : 512, rand); radTex = radialTexture();
    envTex = opts.useSceneEnv ? null : roomEnvTexture();
    M = {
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
    }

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
      var g = new THREE.PlaneGeometry(w, h); rectUV(g, rect, mat.userData.atlas || (mat === M.atlas ? 1024 : 512));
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

    // ---------------------------------------------------------------- shared room helpers
    var lamps = [], bottleSpots = [], glassSpots = [], signs = [];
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
    function wallQuad(mat, w, a0, a1, y0, y1, tu, tv, vOff) {
      var L = wallLen(w), g = new THREE.BufferGeometry(), pos = [], nor = [], uv = [], uv2 = [];
      var n = w === 'N' ? [0, 0, 1] : w === 'S' ? [0, 0, -1] : w === 'W' ? [1, 0, 0] : [-1, 0, 0];
      [[a0, y0], [a1, y0], [a1, y1], [a0, y1]].forEach(function (p) {
        if (w === 'N') pos.push(p[0], p[1], -HZ); else if (w === 'S') pos.push(p[0], p[1], HZ); else if (w === 'W') pos.push(-HX, p[1], p[0]); else pos.push(HX, p[1], p[0]);
        nor.push(n[0], n[1], n[2]); uv.push((p[0] + L / 2) / tu, (p[1] - (vOff || 0)) / tv);
        var u = uv2Wall(w, p[0], p[1]); uv2.push(u[0], u[1]);
      });
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('uv2', new THREE.Float32BufferAttribute(uv2, 2));
      g.setIndex((w === 'N' || w === 'E') ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]);
      return add(mat, g);
    }
    function wallWithHoles(mat, w, y0, y1, holes, tu, tv, vOff) {
      var L = wallLen(w), cuts = [-L / 2, L / 2], i;
      holes.forEach(function (h) { cuts.push(h.a0, h.a1); });
      cuts.sort(function (a, b) { return a - b; });
      for (i = 0; i < cuts.length - 1; i++) {
        var c0 = cuts[i], c1 = cuts[i + 1], hole = null;
        if (c1 - c0 < 1e-4) continue;
        holes.forEach(function (h) { if (h.a0 <= c0 + 1e-4 && h.a1 >= c1 - 1e-4) hole = h; });
        if (!hole) wallQuad(mat, w, c0, c1, y0, y1, tu, tv, vOff);
        else {
          if (hole.y0 > y0 + 1e-4) wallQuad(mat, w, c0, c1, y0, Math.min(y1, hole.y0), tu, tv, vOff);
          if (hole.y1 < y1 - 1e-4) wallQuad(mat, w, c0, c1, Math.max(y0, hole.y1), y1, tu, tv, vOff);
        }
      }
    }
    function shade(x, y, z, s, outer) {
      lathe(outer || M.green, SHADE, lowQ ? 16 : 28, x, y, z, s);
      lathe(M.shadeIn, SHADE.map(function (p) { return [Math.max(0.001, p[0] - 0.012), p[1] - 0.004]; }).slice(1), lowQ ? 16 : 28, x, y + 0.004 * s, z, s);
      cyl(M.brass, 0.03 * s, 0.05 * s, 0.045 * s, SEG, x, y + 0.29 * s, z);
      sph(M.bulb, 0.034 * s, x, y + 0.095 * s, z);
    }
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
    function chair(x, z, tx, tz) {
      begin(floorM(x, z, Math.atan2(tx - x, tz - z)));
      box(M.wood, 0.4, 0.035, 0.4, 0, 0.45, 0);
      [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]].forEach(function (p) { box(M.wood, 0.035, 0.45, 0.035, p[0], 0.225, p[1]); });
      box(M.wood, 0.035, 0.48, 0.035, -0.17, 0.7, -0.185); box(M.wood, 0.035, 0.48, 0.035, 0.17, 0.7, -0.185);
      box(M.wood, 0.38, 0.08, 0.022, 0, 0.87, -0.185); box(M.wood, 0.38, 0.05, 0.022, 0, 0.68, -0.185);
      end();
    }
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

    // ---------------------------------------------------------------- pool-table pendant + its lights (every venue)
    var SHADE = [[0.212, 0], [0.205, 0.005], [0.19, 0.045], [0.16, 0.125], [0.115, 0.205], [0.07, 0.26], [0.045, 0.275]];   // rim -> crown
    function pendant() {
    var lampBarY = LAMP_RIM + 0.36;
    cyl(M.brass, 0.017, 0.017, 2 * LAMP_X[2] + 0.34, SEG, 0, lampBarY, 0, 0, PI / 2);
    sph(M.brass, 0.03, -LAMP_X[2] - 0.17, lampBarY, 0); sph(M.brass, 0.03, LAMP_X[2] + 0.17, lampBarY, 0);
    [-0.42, 0.42].forEach(function (x) {
      cyl(M.brass, 0.007, 0.007, H - 0.2 - lampBarY, 6, x, (H - 0.2 + lampBarY) / 2, 0);
      cyl(M.brass, 0.05, 0.05, 0.02, SEG, x, H - 0.21, 0);
    });
    var coneGeoms = [];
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
    }

    // ---------------------------------------------------------------- bar counter + back-bar (E wall). CO: { mirror, taps, pendants, beer }
    function counter(CO) {
    CO = CO || {};
    begin(wallM('E', 0, 0, 0));
    (function () {
      var i, cz = (BAR.body0 + BAR.body1) / 2 - 0.02;
      // back-bar
      box(M.wood, BL + 0.2, 0.92, BAR.backD - 0.04, BC, 0.46, (BAR.backD - 0.04) / 2);
      plane(M.panel, BL + 0.2, 0.86, BC, 0.49, BAR.backD, (BL + 0.2) / 0.6, 1);
      box(M.barTop, BL + 0.3, 0.04, BAR.backD + 0.06, BC, 0.94, (BAR.backD + 0.06) / 2);
      if (CO.mirror !== false) (function () {        // mirror: coplanar insert in the wall hole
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
      if (CO.taps !== false) {
      cyl(M.brass, 0.028, 0.036, 0.3, SEG, tx, BAR.topY + 0.15, tz);
      cyl(M.brass, 0.024, 0.024, 0.5, SEG, tx, BAR.topY + 0.31, tz, 0, PI / 2);
      for (i = 0; i < 4; i++) {
        var hx = tx - 0.18 + i * 0.12;
        cyl(M.brass, 0.008, 0.008, 0.08, 6, hx, BAR.topY + 0.28, tz - 0.05, PI / 2);
        cyl(M.black, 0.013, 0.007, 0.13, 8, hx, BAR.topY + 0.4, tz - 0.02);
      }
      }
      // pendants over the counter
      if (CO.pendants !== false) [-1.75, 0, 1.75].forEach(function (a) {
        shade(BC + a, 2.02, 1.3, 0.55, CO.shadeMat);
        cyl(M.brass, 0.005, 0.005, H - 2.18, 5, BC + a, (H + 2.18) / 2, 1.3);
      });
      // glasses + pints
      [[-2.2, 1.22], [-1.5, 1.4], [-0.6, 1.18], [0.1, 1.42], [1.3, 1.25], [2.0, 1.4], [1.45, 1.36], [-1.42, 1.3]].forEach(function (p, k) {
        glassSpots.push([BC + p[0], BAR.topY, p[1]]);
        if (k % 2 === 0) { cyl(M.beer, 0.036, 0.028, 0.115, 10, BC + p[0], BAR.topY + 0.062, p[1]); cyl(M.blinds, 0.037, 0.036, 0.016, 10, BC + p[0], BAR.topY + 0.128, p[1]); }
      });
    })();
    end();
    }

    if (VENUE === 'bar') {
    // ---------------------------------------------------------------- shell: floor, rug, walls, ceiling
    // floor with the rug as a coplanar insert (no overlap => no z-fighting)
    flatQuad(M.floor, -HX, HX, -HZ, -RUG.hz, 0, true, 2.4, 0); flatQuad(M.floor, -HX, HX, RUG.hz, HZ, 0, true, 2.4, 0);
    flatQuad(M.floor, -HX, -RUG.hx, -RUG.hz, RUG.hz, 0, true, 2.4, 0); flatQuad(M.floor, RUG.hx, HX, -RUG.hz, RUG.hz, 0, true, 2.4, 0);
    (function () {
      var g = new THREE.PlaneGeometry(2 * RUG.hx, 2 * RUG.hz); add(M.rug, xf(g, 0, 0, 0, -PI / 2));
    })();
    flatQuad(M.ceiling, -HX, HX, -HZ, HZ, H, false, 0.6, 512);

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

    pendant();
    counter({});

    // ---------------------------------------------------------------- wall dressing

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
    [[-3.95, -2.9, [0.4, 1.9]], [-3.9, 3.0, [-0.5, -2.0]]].forEach(function (t) {
      cyl(M.barTop, 0.36, 0.36, 0.035, lowQ ? 16 : 28, t[0], 0.7375, t[1]);
      cyl(M.iron, 0.035, 0.035, 0.7, 8, t[0], 0.36, t[1]); cyl(M.iron, 0.06, 0.24, 0.035, SEG + 4, t[0], 0.0175, t[1]);
      cyl(M.sconce, 0.032, 0.026, 0.07, 10, t[0] + 0.05, 0.79, t[1] - 0.04);
      glassSpots.push([t[0] - 0.14, 0.755, t[1] + 0.1, true]);
      t[2].forEach(function (a) { chair(t[0] + Math.cos(a) * 0.66, t[1] + Math.sin(a) * 0.66, t[0], t[1]); });
      lmFlat(0, t[0], t[1], 0.9, 0.9, WARM, 0.3);
    });

    // ---------------------------------------------------------------- neon signs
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
    } else venueRoom();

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
    var glasses = new THREE.InstancedMesh(glassG, glassMat, Math.max(1, glassSpots.length)); if (!glassSpots.length) glasses.count = 0;
    glassSpots.forEach(function (s, i) {
      dummy.position.set(s[0], s[1], s[2]); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1); dummy.updateMatrix();
      if (!s[3]) dummy.matrix.premultiply(eM);
      glasses.setMatrixAt(i, dummy.matrix);
    });
    glasses.name = 'glasses'; glasses.frustumCulled = false; glasses.renderOrder = 3; group.add(glasses);

    // ---------------------------------------------------------------- room lights (all non-shadowing)
    var hemi, barLights, fills = [];
    if (VENUE === 'bar') {
    hemi = new THREE.HemisphereLight(0x6e5d50, 0x241a12, 0.42); hemi.name = 'roomFill'; group.add(hemi);
    barLights = [-1.3, 1.3].map(function (a) {
      var L = new THREE.PointLight(0xffb26a, 5.5, 9, 2), p = wallM('E', BC + a, 2.1, 1.8).elements;
      L.position.set(p[12], p[13], p[14]); L.name = 'barLight'; group.add(L); return L;
    });
    } else { var vl = venueLights(); hemi = vl.hemi; barLights = vl.bar; fills = vl.fills; }
    var roomLights = [{ l: hemi, base: hemi.intensity }].concat(barLights.concat(fills).map(function (l) { return { l: l, base: l.intensity }; }));
    var dimEmissive = [M.strip, M.sconce, M.glowAtlas].concat(extraDim).map(function (m) { return { m: m, base: m.emissiveIntensity }; });

    // ====================================================================================== shop venues
    // Every venue keeps the same table pendant (3 shadowed spots), the same room box (HX × HZ × H) and camera limits;
    // only the shell, dressing, lightmap and fill lights change. Budget per venue: <= 5 point lights + 1 hemisphere.

    function venueMaterials() {
      rand = mulberry({ bruin: 1911, arcade: 1982, casino: 777, rooftop: 2049 }[VENUE]);
      envTex = opts.useSceneEnv ? null : venueEnvTexture(ENV[VENUE], rand);
      wd = woodTextures(TS2, rand); pn = panelTextures(TS2 / 2, TS2, rand);
      atlasTex = atlasTexture(lowQ ? 512 : 1024, rand); emTex = emissiveTexture(lowQ ? 256 : 512, rand); radTex = radialTexture();
      M = {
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
      var LM = { lightMap: lmTex, lightMapIntensity: LMI };
      function lm(o) { for (var k in LM) o[k] = LM[k]; return o; }
      function atlasB() { var t = atlasBTexture(lowQ ? 512 : 1024, rand), m = Std({ map: t, roughness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.12, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'atlasB'); m.userData.atlas = 1024; return m; }
      function glowB(k) { var t = emissiveBTexture(lowQ ? 512 : 1024, rand), m = Std({ color: 0x000000, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: k, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }, 'glowB'); m.userData.atlas = 1024; extraDim.push(m); return m; }
      if (VENUE === 'bruin') {
        fl = floorTextures(TS, rand);
        var pl = plainTextures(lowQ ? 256 : 512, rand, [150, 116, 72], 0.4, { stain: 0.4, bump: 0.8 });
        M.floor = Std(lm({ map: fl.map, normalMap: fl.normalMap, roughnessMap: fl.roughnessMap, roughness: 1, color: 0x9a8474 }), 'floor');
        M.rug = Std({ map: rugTexture(lowQ ? 512 : 1024, lowQ ? 352 : 704, rand), roughness: 0.96 }, 'rug');
        M.wainscot = Std(lm({ map: pn.map, normalMap: pn.normalMap, roughness: 0.42, color: 0x8a7464 }), 'wainscot');
        M.upper = Std(lm({ map: pn.map, normalMap: pn.normalMap, roughness: 0.5, color: 0x8c7462 }), 'upper');
        M.ceiling = Std(lm({ map: pl.map, normalMap: pl.normalMap, roughness: 0.9 }), 'ceiling');
        M.beam.color.set(0x6a5444);
        M.cloth = Std({ map: rugTexture(lowQ ? 256 : 512, lowQ ? 256 : 512, rand), roughness: 0.95, side: THREE.DoubleSide }, 'cloth');
        M.curtain = Std({ color: 0x7a3a1c, roughness: 0.85, side: THREE.DoubleSide }, 'curtain');
        M.green = Std({ color: 0x4a2206, roughness: 0.18, emissive: 0x8a3c08, emissiveIntensity: 0.35, emissiveMap: shadeGradient(), envMapIntensity: 1.0 }, 'shade');
        M.sconce.color.set(0xffd0a0); M.sconce.emissive.set(0xff9440);
        M.amber = Std({ color: 0xffc080, emissive: 0xff9038, emissiveIntensity: 2.4, roughness: 0.5, side: THREE.DoubleSide }, 'amberLamp'); extraDim.push(M.amber);
        M.gilt = Std({ color: 0xa8803a, metalness: 0.85, roughness: 0.4 }, 'gilt');
        M.pottery = Std({ color: 0x7a4a2a, roughness: 0.45 }, 'pottery'); M.stone = Std({ color: 0xc8c0ae, roughness: 0.35 }, 'stoneware');
        M.atlasB = atlasB();
        M.floor.userData.recv = true; M.rug.userData.recv = true;
      } else if (VENUE === 'arcade') {
        var tl = tileTextures(TS, rand), wl = plainTextures(TS2, rand, [36, 33, 44], 0.35, { grooves: 2, bump: 2 }), cw = plainTextures(256, rand, [20, 19, 24], 0.3, { grooves: 2, rows: 2 });
        M.floor = Std(lm({ map: tl.map, normalMap: tl.normalMap, roughnessMap: tl.roughnessMap, roughness: 1, envMapIntensity: 2.4 }), 'floor');
        M.wall = Std(lm({ map: wl.map, normalMap: wl.normalMap, roughness: 0.8 }), 'wall');
        M.ceiling = Std(lm({ map: cw.map, normalMap: cw.normalMap, roughness: 0.9 }), 'ceiling');
        M.trim = Std({ color: 0x1a1a22, metalness: 0.8, roughness: 0.3 }, 'trim');
        M.green = Std({ color: 0x0e0e12, roughness: 0.22, metalness: 0.6, envMapIntensity: 1.6 }, 'shade');
        M.cabs = [M.cabinet, Std({ color: 0x3a0a2a, roughness: 0.35 }, 'cabB'), Std({ color: 0x0c0c0e, roughness: 0.3 }, 'cabC'), Std({ color: 0x24104a, roughness: 0.35 }, 'cabD')];
        M.glowB = glowB(1.8);
        M.floor.userData.recv = true;
      } else if (VENUE === 'casino') {
        var dm = damaskTextures(lowQ ? 512 : 1024, rand); ce = ceilTextures(256, rand);
        M.floor = Std(lm({ map: carpetTexture(lowQ ? 512 : 1024, rand), roughness: 0.97 }), 'floor');
        M.velvet = Std(lm({ map: dm.map, normalMap: dm.normalMap, roughness: 0.92 }), 'velvet');
        M.wainscot = Std(lm({ map: pn.map, normalMap: pn.normalMap, roughness: 0.32, color: 0x8a5450 }), 'wainscot');
        M.ceiling = Std(lm({ map: ce.map, normalMap: ce.normalMap, roughness: 0.45, metalness: 0.45, color: 0xd0a070 }), 'ceiling');
        M.wood.color.set(0xa86058); M.beam.color.set(0x7a4a40);
        M.gold = Std({ color: 0xf0c060, metalness: 1, roughness: 0.22, envMapIntensity: 2.4 }, 'gold');
        M.green = Std({ color: 0x4a0810, roughness: 0.28, emissive: 0x500810, emissiveIntensity: 0.12, envMapIntensity: 1.5 }, 'shade');
        M.felt = Std({ color: 0x0b4a34, roughness: 0.95 }, 'felt');
        M.crystal = Std({ color: 0xffffff, roughness: 0.03, envMapIntensity: 3.5, emissive: 0xffe2c0, emissiveIntensity: 0.5 }, 'crystal'); extraDim.push(M.crystal);
        M.candle = Std({ color: 0x000000, emissive: 0xffd49a, emissiveIntensity: 7 }, 'candle'); extraDim.push(M.candle);
        M.chips = [0xb01818, 0x141414, 0x1a3aa0, 0xe8e0d0, 0x1a7a3a].map(function (c, k) { return Std({ color: c, roughness: 0.4 }, 'chip' + k); });
        M.card = Std({ color: 0xf2eee4, roughness: 0.5 }, 'card');
        M.atlasB = atlasB(); M.glowB = glowB(1.6);
        M.floor.userData.recv = true;
      } else {     // rooftop
        fl = floorTextures(TS, rand); br = brickTextures(TS, rand);
        var cc = plainTextures(256, rand, [92, 90, 88], 0.5, {});
        M.floor = Std(lm({ map: fl.map, normalMap: fl.normalMap, roughnessMap: fl.roughnessMap, roughness: 1, color: 0xc4ad98 }), 'floor');
        M.brick = Std(lm({ map: br.map, normalMap: br.normalMap, roughness: 0.9, color: 0xa8a0a0 }), 'brick');
        M.concrete = Std({ map: cc.map, normalMap: cc.normalMap, roughness: 0.95 }, 'concrete');
        M.glass = new THREE.MeshStandardMaterial({ color: 0x9ab8c4, transparent: true, opacity: 0.13, roughness: 0.05, envMap: envTex, envMapIntensity: 2, depthWrite: false, side: THREE.DoubleSide }); M.glass.name = 'glassRail';
        M.steel = Std({ color: 0x80858c, metalness: 1, roughness: 0.35 }, 'steel');
        M.sky = new THREE.MeshBasicMaterial({ map: skyTexture(rand), side: THREE.BackSide, depthWrite: false, fog: false }); M.sky.name = 'sky';
        M.city = Std({ color: 0x141824, roughness: 0.85, emissive: 0xffffff, emissiveMap: cityTexture(lowQ ? 512 : 1024, rand), emissiveIntensity: 1.0, envMapIntensity: 0.25 }, 'city');
        M.leaf = Std({ color: 0x24401e, roughness: 0.85, flatShading: true }, 'leaf'); M.leafB = Std({ color: 0x35522a, roughness: 0.85, flatShading: true }, 'leafB');
        M.soil = Std({ color: 0x24180f, roughness: 1 }, 'soil'); M.corten = Std({ color: 0x5e2e16, roughness: 0.8, metalness: 0.2 }, 'corten');
        M.canvas = Std({ color: 0x1e3a34, roughness: 0.9, side: THREE.DoubleSide }, 'canvas');
        M.festoon = Std({ color: 0x000000, emissive: 0xffbe72, emissiveIntensity: 7 }, 'festoon'); extraDim.push(M.festoon);
        M.avi = Std({ color: 0x000000, emissive: 0xff2010, emissiveIntensity: 4 }, 'aviation');
        M.floor.userData.recv = true;
      }
    }

    // ---------------------------------------------------------------- shared venue pieces
    function floorWithRug(fm, rm, tile) {
      flatQuad(fm, -HX, HX, -HZ, -RUG.hz, 0, true, tile, 0); flatQuad(fm, -HX, HX, RUG.hz, HZ, 0, true, tile, 0);
      flatQuad(fm, -HX, -RUG.hx, -RUG.hz, RUG.hz, 0, true, tile, 0); flatQuad(fm, RUG.hx, HX, -RUG.hz, RUG.hz, 0, true, tile, 0);
      add(rm, xf(new THREE.PlaneGeometry(2 * RUG.hx, 2 * RUG.hz), 0, 0, 0, -PI / 2));
    }
    function ceilingBeams(mat, y) {
      box(mat, 2 * HX, 0.2, 0.2, 0, (y || H) - 0.1, 0);
      [-3.9, -1.95, 1.95, 3.9].forEach(function (x) { box(mat, 0.16, 0.16, 2 * HZ, x * HX / 5, (y || H) - 0.08, 0); });
    }
    function cueRack(w, a) {
      begin(wallM(w, a, 0, 0));
      box(M.wood, 1.02, 0.09, 0.05, 0, 1.76, 0.025); box(M.wood, 1.02, 0.12, 0.09, 0, 0.62, 0.045);
      box(M.wood, 0.06, 1.26, 0.035, -0.5, 1.2, 0.0175); box(M.wood, 0.06, 1.26, 0.035, 0.5, 1.2, 0.0175);
      [-0.36, -0.18, 0, 0.18].forEach(function (x) {
        cyl(M.maple, 0.0062, 0.011, 1.02, 8, x, 1.61, 0.075); cyl(M.black, 0.011, 0.0145, 0.44, 8, x, 0.88, 0.075);
        cyl(M.brass, 0.012, 0.012, 0.012, 8, x, 1.1, 0.075);
      });
      end();
    }
    function dartboard(w, a) {
      begin(wallM(w, a, 0, 0));
      box(M.wood, 0.66, 0.66, 0.04, 0, 1.73, 0.02); box(M.wood, 0.03, 0.72, 0.07, -0.345, 1.73, 0.035); box(M.wood, 0.03, 0.72, 0.07, 0.345, 1.73, 0.035);
      box(M.wood, 0.72, 0.03, 0.07, 0, 2.075, 0.035); box(M.wood, 0.72, 0.03, 0.07, 0, 1.385, 0.035);
      cyl(M.black, 0.235, 0.235, 0.035, lowQ ? 20 : 32, 0, 1.73, 0.0575, PI / 2);
      var g = new THREE.CircleGeometry(0.228, lowQ ? 20 : 32); rectUV(g, [6, 390, 500, 500], 1024); add(M.atlas, xf(g, 0, 1.73, 0.078));
      glowQ(1.1, 1.1, 0, 1.78, 0.1, 0.16, 0.11, 0.055);
      end();
      lmWall(w, a, 1.85, 1.0, WARM, 0.6);
    }
    function pFrame(w, a, y, pw, ph, rect, fm, fw, pm) {        // framed picture from any atlas
      begin(wallM(w, a, 0, 0)); fw = fw || 0.05;
      box(fm, pw + 2 * fw, fw, 0.045, 0, y + ph / 2 + fw / 2, 0.0225); box(fm, pw + 2 * fw, fw, 0.045, 0, y - ph / 2 - fw / 2, 0.0225);
      box(fm, fw, ph, 0.045, -pw / 2 - fw / 2, y, 0.0225); box(fm, fw, ph, 0.045, pw / 2 + fw / 2, y, 0.0225);
      quad(pm || M.atlas, pw, ph, 0, y, 0.028, rect);
      end();
    }
    function pictureLight(w, a, y, len) {
      begin(wallM(w, a, y, 0));
      cyl(M.brass, 0.008, 0.008, 0.16, 6, 0, -0.04, 0.08, PI / 2);
      cyl(M.brass, 0.022, 0.022, len, SEG, 0, 0, 0.16, 0, PI / 2); box(M.strip, len - 0.04, 0.006, 0.02, 0, -0.022, 0.16);
      glowQ(len * 1.6, 0.9, 0, -0.35, 0.03, 0.12, 0.08, 0.04);
      end();
      lmWall(w, a, y - 0.4, len * 0.9, WARM, 0.55, 0.6);
    }
    function pleat(w, h, x, y, z, k) {           // pleated fabric panel, local XY plane
      var g = new THREE.PlaneGeometry(w, h, lowQ ? 16 : 36, 1), p = g.attributes.position, i;
      for (i = 0; i < p.count; i++) p.setZ(i, (k || 0.012) * Math.sin(p.getX(i) * 62));
      g.computeVertexNormals(); return add(M.curtain, xf(g, x, y, z));
    }
    function cabinet(w, a, body, scr, mq, tint) {   // upright arcade / slot cabinet against a wall
      begin(wallM(w, a, 0, 0));
      var prof = [[0, 0], [0.62, 0], [0.62, 0.82], [0.74, 0.9], [0.6, 1.0], [0.5, 1.48], [0.66, 1.52], [0.66, 1.74], [0, 1.74]], sh = new THREE.Shape(), i;
      sh.moveTo(prof[0][0], prof[0][1]); for (i = 1; i < prof.length; i++) sh.lineTo(prof[i][0], prof[i][1]); sh.closePath();
      add(body, xf(new THREE.ExtrudeGeometry(sh, { depth: 0.64, bevelEnabled: false }), 0.32, 0, 0, 0, -PI / 2));
      quad(M.glowB, 0.5, 0.42, 0, 1.24, 0.558, EB[scr], -0.205);
      quad(M.glowB, 0.6, 0.2, 0, 1.63, 0.662, EB[mq]);
      box(M.black, 0.66, 0.02, 0.2, 0, 0.955, 0.67, 0, 0.62);
      cyl(M.black, 0.006, 0.006, 0.07, 6, -0.16, 1.0, 0.68, 0.3); sph(M.leather, 0.02, -0.16, 1.0 + 0.035, 0.69);
      sph(M.sconce, 0.014, 0.08, 0.98, 0.7); sph(M.strip, 0.014, 0.15, 0.975, 0.69);
      glowQ(1.1, 0.9, 0, 1.45, 0.03, tint[0] * 0.18, tint[1] * 0.18, tint[2] * 0.18);
      glowQ(0.62, 1.5, 0, 0.025, 1.45, tint[0] * 0.09, tint[1] * 0.09, tint[2] * 0.09, -PI / 2);      // wet-look floor reflection
      end();
      var c = wallM(w, a, 0, 1.1).elements, rgb = Math.round(tint[0] * 255) + ',' + Math.round(tint[1] * 255) + ',' + Math.round(tint[2] * 255);
      lmFlat(0, c[12], c[14], 0.55, 0.55, rgb, 0.45); lmWall(w, a, 1.5, 0.55, rgb, 0.3, 0.6);
    }
    function bistroTable(x, z, top, chairs) {
      cyl(top, 0.36, 0.36, 0.035, lowQ ? 16 : 28, x, 0.7375, z);
      cyl(M.iron, 0.035, 0.035, 0.7, 8, x, 0.36, z); cyl(M.iron, 0.06, 0.24, 0.035, SEG + 4, x, 0.0175, z);
      chairs.forEach(function (a) { chair(x + Math.cos(a) * 0.66, z + Math.sin(a) * 0.66, x, z); });
    }

    function venueRoom() { ({ bruin: roomBruin, arcade: roomArcade, casino: roomCasino, rooftop: roomRooftop })[VENUE](); }

    // ---------------------------------------------------------------- BRUIN CAFÉ
    function roomBruin() {
      floorWithRug(M.floor, M.rug, 2.4);
      flatQuad(M.ceiling, -HX, HX, -HZ, HZ, H, false, 1.6, 512);
      var holes = { N: [], W: [], S: WIN.xs.map(function (x) { return { a0: x - WIN.w / 2, a1: x + WIN.w / 2, y0: WIN.cy - WIN.h / 2, y1: WIN.cy + WIN.h / 2 }; }),
                    E: [{ a0: BC - BL / 2 - 0.1, a1: BC + BL / 2 + 0.1, y0: WAIN, y1: 2.36 }] };
      ['N', 'S', 'W', 'E'].forEach(function (w) {
        var L = wallLen(w);
        wallWithHoles(M.wainscot, w, 0, WAIN, [], 0.6, WAIN);
        wallWithHoles(M.upper, w, WAIN, H, holes[w], 0.6, (H - WAIN) / 2, WAIN);
        begin(wallM(w, 0, 0, 0));
        box(M.wood, L, 0.14, 0.03, 0, 0.07, 0.015); box(M.wood, L, 0.07, 0.05, 0, WAIN + 0.01, 0.025); box(M.beam, L, 0.16, 0.08, 0, H - 0.08, 0.04);
        if (w === 'N' || w === 'W') { box(M.wood, L, 0.035, 0.17, 0, 2.47, 0.085); box(M.wood, L, 0.05, 0.03, 0, 2.43, 0.015); box(M.wood, L, 0.012, 0.012, 0, 2.53, 0.16); }   // plate shelf
        end();
      });
      ceilingBeams(M.beam);
      pendant();
      counter({});
      // plate shelf dressing: delft plates and stoneware jugs
      ['N', 'W'].forEach(function (w) {
        var L = wallLen(w), a;
        for (a = -L / 2 + 0.35; a < L / 2 - 0.3; a += 0.3 + rand() * 0.2) {
          begin(wallM(w, a, 2.49, 0));
          if (rand() < 0.55) { var g = new THREE.CircleGeometry(0.11, lowQ ? 12 : 20); rectUV(g, rand() < 0.5 ? AB.plate : AB.plateB, 1024); add(M.atlasB, xf(g, 0, 0.11, 0.06, -0.22)); cyl(M.stone, 0.112, 0.112, 0.012, lowQ ? 12 : 20, 0, 0.11, 0.045, PI / 2 - 0.22); }
          else { var s = 0.8 + rand() * 0.5; lathe(rand() < 0.5 ? M.pottery : M.stone, [[0.001, 0], [0.04, 0], [0.05, 0.04], [0.045, 0.1], [0.03, 0.14], [0.034, 0.16], [0.001, 0.16]], lowQ ? 8 : 12, 0, 0, 0.09, s); }
          end();
        }
      });
      // N wall
      pFrame('N', 0.2, 1.82, 1.16, 0.72, AB.canal, M.gilt, 0.07, M.atlasB); pictureLight('N', 0.2, 2.3, 0.8);
      lmFlat(0, 0.2, -HZ + 0.8, 1.6, 0.9, WARM, 0.25);
      pFrame('N', -4.15, 1.75, 0.42, 0.52, AB.portA, M.gilt, 0.06, M.atlasB);
      cueRack('N', -2.35);
      pFrame('N', 2.75, 1.72, 0.78, 1.04, AT.chalk, M.wood, 0.06); begin(wallM('N', 2.75, 0, 0)); box(M.wood, 0.9, 0.03, 0.07, 0, 1.15, 0.035); end();
      pFrame('N', 4.25, 1.8, 0.36, 0.46, AB.portB, M.gilt, 0.05, M.atlasB);
      sconce('N', -3.3, 1.92); sconce('N', 3.75, 1.92);
      // S wall: windows with café curtains, "CAFE" neon in the left window, dartboard between them
      WIN.xs.forEach(function (x) {
        begin(wallM('S', x, 0, 0));
        var w = WIN.w, h = WIN.h, cy = WIN.cy;
        quad(M.glowAtlas, w, h, 0, cy, -0.075, EM.win);
        box(M.wood, 0.02, h, 0.085, -w / 2 + 0.01, cy, -0.035); box(M.wood, 0.02, h, 0.085, w / 2 - 0.01, cy, -0.035);
        box(M.wood, w, 0.02, 0.085, 0, cy + h / 2 - 0.01, -0.035); box(M.wood, w, 0.02, 0.085, 0, cy - h / 2 + 0.01, -0.035);
        box(M.wood, 0.035, h, 0.025, 0, cy, -0.058); box(M.wood, w, 0.035, 0.025, 0, cy + 0.02, -0.058);
        box(M.wood, 0.09, h + 0.18, 0.04, -w / 2 - 0.045, cy, 0.02); box(M.wood, 0.09, h + 0.18, 0.04, w / 2 + 0.045, cy, 0.02);
        box(M.wood, w + 0.2, 0.1, 0.05, 0, cy + h / 2 + 0.05, 0.025); box(M.wood, w + 0.26, 0.05, 0.14, 0, cy - h / 2 - 0.025, 0.07);
        cyl(M.brass, 0.008, 0.008, w - 0.02, 6, 0, cy + 0.03, 0.012, 0, PI / 2);
        pleat(w - 0.05, h / 2 - 0.02, 0, cy + 0.03 - (h / 2 - 0.02) / 2, 0.0);
        pleat(w - 0.05, 0.16, 0, cy + h / 2 - 0.1, 0.0, 0.008);
        end();
        lmWall('S', x, WIN.cy, 1.2, BLUE, 0.35);
        lmFlat(0, x, HZ - 0.9, 1.0, 1.1, BLUE, 0.35);
      });
      neonSign('S', WIN.xs[0], 2.12, 0.09, [
        { color: 0xff5a1e, strokes: textStrokes('CAFE', 0.2, -textWidth('CAFE', 0.2) / 2, -0.1), intensity: 2.6 }
      ], null, { color: 0xff7a30, intensity: 2.2, y: 2.0, off: 0.9 }, true);
      lmWall('S', WIN.xs[0], 2.1, 1.0, '255,110,50', 0.4);
      dartboard('S', 0);
      pFrame('S', -4.2, 1.8, 0.78, 0.49, AB.mill, M.gilt, 0.06, M.atlasB);
      pFrame('S', 4.15, 1.78, 0.42, 0.52, AB.still, M.gilt, 0.06, M.atlasB);
      sconce('S', -3.1, 1.92); sconce('S', 3.05, 1.92);
      // W wall: clock, pictures, wall bench with a rug-covered table
      begin(wallM('W', 0, 0, 0));
      cyl(M.wood, 0.3, 0.3, 0.06, lowQ ? 20 : 32, 0, 2.02, 0.03, PI / 2);
      (function () { var g = new THREE.CircleGeometry(0.26, lowQ ? 20 : 32); rectUV(g, AB.clock, 1024); add(M.atlasB, xf(g, 0, 2.02, 0.062)); })();
      box(M.wood, 2.4, 0.42, 0.5, 0, 0.21, 0.25); box(M.leather, 2.36, 0.08, 0.46, 0, 0.46, 0.25); box(M.leather, 2.36, 0.42, 0.08, 0, 0.72, 0.06);
      end();
      pFrame('W', -2.1, 1.72, 0.42, 0.52, AB.portA, M.gilt, 0.06, M.atlasB);
      pFrame('W', 2.1, 1.72, 0.78, 0.52, AT.picD, M.wood, 0.05);
      sconce('W', -3.05, 1.92); sconce('W', 3.05, 1.92);
      sconce('E', 3.2, 1.92); sconce('E', -3.35, 1.92);
      // rug-covered tables (the Dutch "kleedje") with amber table lamps
      function clothTable(x, z, ry, sz, chairsA, lamp) {
        begin(floorM(x, z, ry));
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (p) { box(M.wood, 0.05, 0.72, 0.05, p[0] * (sz / 2 - 0.06), 0.36, p[1] * (sz / 2 - 0.06)); });
        box(M.wood, sz, 0.03, sz, 0, 0.72, 0);
        var c = sz + 0.08, dh = 0.2, k;
        plane(M.cloth, c, c, 0, 0.762, 0, 0, 0, 0, -PI / 2);
        for (k = 0; k < 4; k++) { var g = new THREE.PlaneGeometry(c, dh); rectUV(g, [0, 0, 1, 0.14], 1); var m4 = new THREE.Matrix4().makeRotationY(k * PI / 2); m4.multiply(new THREE.Matrix4().makeTranslation(0, 0.762 - dh / 2, c / 2)); add(M.cloth, g.applyMatrix4(m4)); }
        if (lamp) {
          cyl(M.brass, 0.05, 0.06, 0.02, SEG, 0.1, 0.772, -0.05); cyl(M.brass, 0.008, 0.008, 0.22, 6, 0.1, 0.88, -0.05);
          lathe(M.amber, [[0.1, 0], [0.085, 0.05], [0.05, 0.1], [0.03, 0.12]], lowQ ? 10 : 18, 0.1, 0.92, -0.05);
          glowQ(0.8, 0.8, 0.1, 0.79, -0.05, 0.1, 0.06, 0.02, -PI / 2);
        }
        end();
        chairsA.forEach(function (a) { chair(x + Math.cos(a + ry) * 0.62, z - Math.sin(a + ry) * 0.62, x, z); });
        glassSpots.push([x - 0.12, 0.764, z + 0.08, true]);
        cyl(M.beer, 0.034, 0.026, 0.11, 10, x - 0.12, 0.764 + 0.058, z + 0.08); cyl(M.blinds, 0.035, 0.034, 0.016, 10, x - 0.12, 0.764 + 0.12, z + 0.08);
        if (lamp) {
          var L = new THREE.PointLight(0xff9a48, 1.6, 4, 2); L.position.set(x + 0.1, 1.0, z - 0.05); L.name = 'tableLampAmber'; group.add(L); vFills.push(L);
          lmFlat(0, x, z, 1.1, 1.1, '255,150,70', 0.45); lmFlat(512, x, z, 1.4, 1.4, '255,150,70', 0.3);
        }
      }
      clothTable(-3.95, -2.85, 0.15, 0.78, [0.4 + PI / 2, 2.0 + PI / 2], true);
      clothTable(-3.9, 2.95, -0.1, 0.78, [-0.5 - PI / 2, -2.0 - PI / 2], true);
      clothTable(-4.2, 0, 0, 0.7, [0], false);
      // static fill: counter glow, general warmth
      ['N', 'S', 'W'].forEach(function (w) { lmWall(w, 0, 1.7, wallLen(w) * 0.55, WARM, 0.2, 2.2); });
      lmWall('E', BC, 1.6, 4.4, WARM, 0.5, 2.2); lmWall('N', HX - 0.6, 1.6, 1.8, WARM, 0.4); lmWall('S', HX - 0.6, 1.6, 1.8, WARM, 0.4);
      lmFlat(0, HX - 1.3, BC, 2.0, 3.6, WARM, 0.7); lmFlat(512, HX - 1.0, BC, 1.6, 3.4, WARM, 0.55);
      begin(wallM('E', BC, 0, 0)); quad(M.atlasB, 1.6, 0.27, 0, 2.8, 0.03, AB.board); box(M.wood, 1.7, 0.36, 0.025, 0, 2.8, 0.0125); end();
      lmWall('E', BC, 2.8, 1.2, WARM, 0.35, 0.4);
    }

    // ---------------------------------------------------------------- NEON ARCADE
    function roomArcade() {
      flatQuad(M.floor, -HX, HX, -HZ, HZ, 0, true, 2.4, 0);
      flatQuad(M.ceiling, -HX, HX, -HZ, HZ, H, false, 1.2, 512);
      ['N', 'S', 'W', 'E'].forEach(function (w) {
        var L = wallLen(w);
        wallWithHoles(M.wall, w, 0, H, [], 1.2, 1.2);
        begin(wallM(w, 0, 0, 0));
        box(M.trim, L, 0.12, 0.03, 0, 0.06, 0.015); box(M.trim, L, 0.1, 0.06, 0, H - 0.05, 0.03);
        end();
      });
      box(M.trim, 2 * HX, 0.2, 0.2, 0, H - 0.1, 0);
      [-3.4, 3.4].forEach(function (x) { box(M.trim, 0.12, 0.12, 2 * HZ, x, H - 0.06, 0); });
      pendant();
      // wall neon: long tubes around the room + slanted "speed" stripes
      function tube(w, y, col, rad, light, from, to) {
        var L = wallLen(w), a0 = from === undefined ? -L / 2 + 0.12 : from, a1 = to === undefined ? L / 2 - 0.12 : to;
        return neonSign(w, 0, y, 0.05, [{ color: col, rad: rad || 0.012, intensity: 2.4, strokes: [{ p: [[a0, 0], [a1, 0]] }] }], null, light || null);
      }
      tube('N', 2.82, 0xff2aa0, 0.014); tube('N', 2.72, 0x9a3aff, 0.009);
      tube('S', 2.82, 0x35e2ff, 0.014); tube('S', 2.72, 0x3a6aff, 0.009);
      tube('W', 2.82, 0x9a3aff, 0.014, { color: 0x9050ff, intensity: 3.2, y: 2.5, off: 1.6 }); tube('E', 2.82, 0x3a7aff, 0.014, { color: 0x4a80ff, intensity: 3.2, y: 2.5, off: 1.6 });
      tube('W', 0.13, 0xff2aa0, 0.008); tube('E', 0.13, 0x35e2ff, 0.008);
      function stripes(w, a, cols, flip) {
        neonSign(w, a, 1.45, 0.05, cols.map(function (c, k) { var d = (k - 1) * 0.16, s = flip ? -1 : 1; return { color: c, rad: 0.011, strokes: [{ p: [[d - 0.35 * s, -0.75], [d + 0.35 * s, 0.75]] }] }; }), null, null);
        cols.forEach(function (c, k) { var col = new THREE.Color(c); lmWall(w, a + (k - 1) * 0.16, 1.45, 0.45, Math.round(col.r * 255) + ',' + Math.round(col.g * 255) + ',' + Math.round(col.b * 255), 0.3, 1.1); });
      }
      stripes('N', -3.6, [0xff2aa0, 0x9a3aff, 0x35e2ff]); stripes('N', 3.6, [0x35e2ff, 0x9a3aff, 0xff2aa0], true);
      stripes('S', -3.6, [0x9a3aff, 0x35e2ff, 0xff2aa0], true); stripes('S', 3.6, [0xff2aa0, 0x35e2ff, 0x9a3aff]);
      // N: "ARCADE" sign; S: high-score board with a cyan frame
      neonSign('N', 0.1, 2.02, 0.07, [
        { color: 0xff2f9e, rad: 0.014, strokes: textStrokes('ARCADE', 0.4, -textWidth('ARCADE', 0.4) / 2, -0.2) },
        { color: 0x35e2ff, rad: 0.01, strokes: [{ c: true, p: [[-1.42, -0.42], [1.42, -0.42], [1.42, 0.42], [-1.42, 0.42]] }], rc: 0.12 }
      ], [3.1, 1.06, 0, 0, [0.09, 0.01, 0.06]], { color: 0xff3ab0, intensity: 4.0, y: 2.1, off: 1.1 });
      lmWall('N', 0.1, 2.0, 2.4, MAG, 0.55, 1.4); lmFlat(512, 0.1, -HZ + 0.5, 2.0, 1.0, MAG, 0.3); lmFlat(0, 0.1, -HZ + 0.9, 2.4, 1.2, MAG, 0.35);
      begin(wallM('S', 0, 0, 0));
      box(M.black, 1.56, 0.82, 0.05, 0, 1.75, 0.025); quad(M.glowB, 1.44, 0.72, 0, 1.75, 0.056, EB.board);
      glowQ(2.4, 1.6, 0, 1.75, 0.03, 0.03, 0.14, 0.2);
      glowQ(1.8, 2.2, 0, 0.025, 1.1, 0.02, 0.07, 0.1, -PI / 2);
      end();
      neonSign('S', 0, 1.75, 0.07, [{ color: 0x35e2ff, rad: 0.011, strokes: [{ c: true, p: [[-0.86, -0.48], [0.86, -0.48], [0.86, 0.48], [-0.86, 0.48]] }], rc: 0.08 }],
        null, { color: 0x40d8ff, intensity: 3.6, y: 1.9, off: 1.1 });
      lmWall('S', 0, 1.75, 1.8, CYAN, 0.5, 1.3); lmFlat(0, 0, HZ - 0.9, 2.0, 1.2, CYAN, 0.35); lmFlat(512, 0, HZ - 0.4, 1.6, 0.8, CYAN, 0.25);
      [['N', -1.95], ['N', 1.95], ['S', -1.95], ['S', 1.95]].forEach(function (p, k) {
        begin(wallM(p[0], p[1], 0, 0)); box(M.black, 0.98, 0.56, 0.04, 0, 1.7, 0.02); quad(M.glowB, 0.9, 0.48, 0, 1.7, 0.046, k % 2 ? EB.space : EB['s' + (k + 1)]); end();
        lmWall(p[0], p[1], 1.7, 0.7, k % 2 ? '200,60,200' : '80,160,255', 0.3);
      });
      // the cabinet rows (W and E)
      var TINT = [[1, 0.35, 0.6], [1, 0.45, 0.8], [0.3, 1, 0.5], [0.85, 0.9, 1], [0.6, 0.7, 1], [0.9, 0.5, 1]], k = 0, i;
      ['W', 'E'].forEach(function (w, wi) {
        for (i = 0; i < 8; i++, k++) {
          var sc = (k * 5 + wi) % 6;
          cabinet(w, -2.87 + i * 0.82, M.cabs[(k + wi) % 4], 's' + sc, 'm' + ((k + 2) % 6), TINT[sc]);
        }
      });
      lmFlat(512, -HX + 0.6, 0, 0.8, 3.6, '140,80,255', 0.45); lmFlat(512, HX - 0.6, 0, 0.8, 3.6, '80,130,255', 0.45);
      lmFlat(0, -HX + 1.6, 0, 1.0, 3.8, '120,70,255', 0.25); lmFlat(0, HX - 1.6, 0, 1.0, 3.8, '70,120,255', 0.25);
      // floor-level glow reflections under the long tubes
      begin(wallM('N', 0, 0, 0)); glowQ(9.6, 0.8, 0, 0.025, 0.5, 0.06, 0.008, 0.04, -PI / 2); end();
      begin(wallM('S', 0, 0, 0)); glowQ(9.6, 0.8, 0, 0.025, 0.5, 0.008, 0.05, 0.07, -PI / 2); end();
    }

    // ---------------------------------------------------------------- HIGH-ROLLER CASINO
    function roomCasino() {
      flatQuad(M.floor, -HX, HX, -HZ, HZ, 0, true, 1.2, 0);
      flatQuad(M.ceiling, -HX, HX, -HZ, HZ, H, false, 0.6, 512);
      var holes = { N: [], W: [], S: [], E: [{ a0: BC - BL / 2 - 0.1, a1: BC + BL / 2 + 0.1, y0: WAIN, y1: 2.36 }] };
      ['N', 'S', 'W', 'E'].forEach(function (w) {
        var L = wallLen(w);
        wallWithHoles(M.wainscot, w, 0, WAIN, [], 0.6, WAIN);
        wallWithHoles(M.velvet, w, WAIN, H, holes[w], 0.9, 1.2, WAIN);
        begin(wallM(w, 0, 0, 0));
        box(M.wood, L, 0.16, 0.035, 0, 0.08, 0.0175); box(M.gold, L, 0.018, 0.04, 0, 0.165, 0.02);
        box(M.wood, L, 0.08, 0.055, 0, WAIN + 0.01, 0.0275); box(M.gold, L, 0.025, 0.065, 0, WAIN + 0.055, 0.0325);
        box(M.wood, L, 0.14, 0.07, 0, H - 0.07, 0.035); box(M.gold, L, 0.03, 0.085, 0, H - 0.155, 0.0425);
        end();
      });
      ['N', 'S'].forEach(function (w) { [-4.3, -2.55, 2.55, 4.3].forEach(function (a) {      // gold-capped pilasters
        begin(wallM(w, a, 0, 0)); var ph = H - WAIN - 0.3;
        box(M.wood, 0.16, ph, 0.05, 0, WAIN + 0.07 + ph / 2, 0.025); box(M.gold, 0.2, 0.05, 0.07, 0, WAIN + 0.07 + ph, 0.035); box(M.gold, 0.2, 0.04, 0.07, 0, WAIN + 0.09, 0.035);
        box(M.gold, 0.025, ph - 0.1, 0.055, 0, WAIN + 0.07 + ph / 2, 0.03); end();
      }); });
      ceilingBeams(M.beam);
      [-3.9, -1.95, 1.95, 3.9].forEach(function (x) { box(M.gold, 0.17, 0.02, 2 * HZ, x, H - 0.165, 0); });
      box(M.gold, 2 * HX, 0.02, 0.21, 0, H - 0.205, 0);
      pendant();
      counter({ taps: false });
      // chandeliers
      function chandelier(cx, cz) {
        var top = H - 0.02, y0 = 2.42, i, k, n1 = lowQ ? 8 : 10, n2 = 6, R1 = 0.4, R2 = 0.24;
        cyl(M.gold, 0.09, 0.07, 0.04, SEG, cx, top - 0.02, cz); cyl(M.gold, 0.008, 0.008, top - y0 - 0.32, 6, cx, (top + y0 + 0.32) / 2, cz);
        lathe(M.gold, [[0.001, -0.12], [0.05, -0.1], [0.03, -0.02], [0.06, 0.04], [0.025, 0.12], [0.04, 0.2], [0.02, 0.3], [0.001, 0.33]], SEG, cx, y0, cz);
        add(M.gold, xf(new THREE.TorusGeometry(R1, 0.012, 6, lowQ ? 24 : 40), cx, y0, cz, PI / 2));
        add(M.gold, xf(new THREE.TorusGeometry(R2, 0.01, 6, lowQ ? 18 : 30), cx, y0 + 0.24, cz, PI / 2));
        var drops = [];
        for (i = 0; i < n1; i++) {
          var a = i * 2 * PI / n1, x = cx + Math.cos(a) * R1, z = cz + Math.sin(a) * R1;
          add(M.gold, xf(new THREE.CylinderGeometry(0.007, 0.007, R1, 6), cx + Math.cos(a) * R1 / 2, y0 - 0.02, cz + Math.sin(a) * R1 / 2, 0, -a, PI / 2));
          cyl(M.gold, 0.03, 0.018, 0.03, 10, x, y0 + 0.02, z); cyl(M.card, 0.012, 0.012, 0.07, 8, x, y0 + 0.07, z); sph(M.candle, 0.014, x, y0 + 0.12, z);
          for (k = 1; k <= 3; k++) drops.push([cx + Math.cos(a + PI / n1) * R1 * 0.98, y0 - 0.03 - k * 0.045, cz + Math.sin(a + PI / n1) * R1 * 0.98, 1]);
          drops.push([x, y0 - 0.045, z, 1.4]);
        }
        for (i = 0; i < n2; i++) {
          var b = i * 2 * PI / n2 + 0.3, x2 = cx + Math.cos(b) * R2, z2 = cz + Math.sin(b) * R2;
          cyl(M.gold, 0.026, 0.016, 0.026, 10, x2, y0 + 0.26, z2); cyl(M.card, 0.011, 0.011, 0.06, 8, x2, y0 + 0.3, z2); sph(M.candle, 0.012, x2, y0 + 0.345, z2);
          drops.push([x2, y0 + 0.2, z2, 1.2]);
        }
        for (i = 0; i < 18; i++) { var c = i * 2 * PI / 18; drops.push([cx + Math.cos(c) * 0.08, y0 - 0.16 - (i % 3) * 0.03, cz + Math.sin(c) * 0.08, 1.1]); }
        chandDrops = chandDrops.concat(drops);
        var sp = new THREE.Sprite(haloMat); sp.position.set(cx, y0 + 0.12, cz); sp.scale.set(1.9, 1.5, 1); sp.renderOrder = 4; group.add(sp);
        lmFlat(512, cx, cz, 1.6, 1.6, '255,210,150', 0.6); lmFlat(0, cx, cz, 1.8, 1.8, '255,200,140', 0.25);
        var L = new THREE.PointLight(0xffd6a0, 6, 10, 2); L.position.set(cx, y0 + 0.05, cz); L.name = 'chandelier'; group.add(L); vFills.push(L);
      }
      var chandDrops = [];
      var haloMat = new THREE.SpriteMaterial({ map: radTex, color: 0x3a2a18, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }); haloMat.name = 'halo';
      extraDimColor.push([haloMat, 0x3a2a18]);
      chandelier(-3.0, 0); chandelier(3.0, 0);
      (function () {   // crystal drops (instanced octahedra)
        var g = new THREE.OctahedronGeometry(0.016, 0), im = new THREE.InstancedMesh(g, M.crystal, chandDrops.length), d = new THREE.Object3D();
        chandDrops.forEach(function (p, i) { d.position.set(p[0], p[1], p[2]); d.rotation.set(0, i * 0.7, 0); d.scale.set(p[3], p[3] * 1.9, p[3]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
        im.name = 'crystals'; im.frustumCulled = false; group.add(im);
      })();
      // blackjack tables (W corners), slot machines (W centre)
      function blackjack(x, z) {
        var R = 0.82, seg = lowQ ? 16 : 32, m = floorM(x, z, 0);
        begin(m);
        add(M.felt, xf(new THREE.CircleGeometry(R, seg, -PI / 2, PI), 0, 0.79, 0, -PI / 2));
        add(M.leather, xf(new THREE.TorusGeometry(R, 0.05, 8, seg, PI), 0, 0.79, 0, -PI / 2, 0, -PI / 2));
        box(M.wood, 0.08, 0.08, 2 * R + 0.1, -0.04, 0.77, 0);
        cyl(M.wood, R - 0.06, R - 0.04, 0.08, seg, 0, 0.735, 0, 0, 0, false, 0, PI);
        cyl(M.wood, 0.12, 0.16, 0.68, 12, 0.25, 0.36, 0); cyl(M.wood, 0.3, 0.34, 0.04, 16, 0.25, 0.02, 0);
        box(M.black, 0.12, 0.08, 0.2, 0.12, 0.83, -0.45, 0.2);                             // card shoe
        box(M.wood, 0.36, 0.02, 0.14, 0.1, 0.8, 0);                                        // chip tray
        var cols = 5, k;
        for (k = 0; k < cols; k++) cyl(M.chips[k], 0.019, 0.019, 0.03 + (k % 3) * 0.02, 10, -0.02, 0.81 + (0.03 + (k % 3) * 0.02) / 2, -0.06 + k * 0.03);
        for (k = 0; k < 5; k++) {
          var a = -PI / 2 + (k + 0.5) * PI / 5, px = Math.cos(a) * 0.6 + 0.0, pz = Math.sin(a) * 0.6;
          box(M.card, 0.063, 0.003, 0.088, px * 0.8 + 0.06, 0.795, pz * 0.8, a + 0.2); box(M.card, 0.063, 0.003, 0.088, px * 0.8 + 0.08, 0.798, pz * 0.8 + 0.02, a - 0.1);
          cyl(M.chips[(k + 2) % 5], 0.019, 0.019, 0.024, 10, px * 0.98, 0.802, pz * 0.98);
          var sx = Math.cos(a) * 1.15, sz = Math.sin(a) * 1.15;
          cyl(M.leather, 0.17, 0.16, 0.08, SEG + 2, sx, 0.68, sz); cyl(M.gold, 0.17, 0.17, 0.015, SEG + 2, sx, 0.635, sz);
          cyl(M.iron, 0.022, 0.022, 0.62, 8, sx, 0.31, sz); cyl(M.gold, 0.05, 0.16, 0.03, SEG + 2, sx, 0.015, sz);
        }
        end();
        lmFlat(0, x + 0.3, z, 1.3, 1.3, '255,190,120', 0.3);
      }
      blackjack(-4.05, -2.65); blackjack(-4.05, 2.65);
      [-0.78, 0, 0.78].forEach(function (a, i) {
        begin(wallM('W', a, 0, 0));
        var prof = [[0, 0], [0.55, 0], [0.55, 0.85], [0.66, 0.92], [0.5, 1.02], [0.46, 1.5], [0.5, 1.52], [0.5, 1.9], [0, 1.9]], sh = new THREE.Shape(), j;
        sh.moveTo(0, 0); for (j = 1; j < prof.length; j++) sh.lineTo(prof[j][0], prof[j][1]); sh.closePath();
        add(i === 1 ? M.leather : M.cabinet, xf(new THREE.ExtrudeGeometry(sh, { depth: 0.66, bevelEnabled: false }), 0.33, 0, 0, 0, -PI / 2));
        quad(M.glowB, 0.5, 0.36, 0, 1.25, 0.49, EB['sl' + i], -0.08);
        quad(M.glowB, 0.62, 0.12, 0, 1.73, 0.505, EB.jackpot);
        box(M.gold, 0.68, 0.03, 0.56, 0, 1.915, 0.28); box(M.gold, 0.035, 1.0, 0.04, -0.33, 1.4, 0.49); box(M.gold, 0.035, 1.0, 0.04, 0.33, 1.4, 0.49);
        cyl(M.gold, 0.012, 0.012, 0.25, 6, 0.36, 1.2, 0.35); sph(M.chips[0], 0.035, 0.36, 1.33, 0.35);
        glowQ(1.2, 1.0, 0, 1.45, 0.03, 0.2, 0.08, 0.03);
        end();
        lmFlat(0, -HX + 1.1, a, 0.6, 0.5, '255,120,70', 0.4);
      });
      lmWall('W', 0, 1.6, 1.8, '255,120,60', 0.4, 1.0);
      begin(wallM('W', 0, 0, 0)); box(M.gold, 2.5, 0.04, 0.6, 0, 2.08, 0.3); box(M.strip, 2.4, 0.012, 0.012, 0, 2.055, 0.58); end();
      // "CASINO" in gold neon behind the table
      neonSign('N', 0.15, 2.18, 0.07, [
        { color: 0xffb830, rad: 0.013, strokes: textStrokes('CASINO', 0.34, -textWidth('CASINO', 0.34) / 2, -0.17) },
        { color: 0xff3a2a, rad: 0.008, strokes: [{ p: [[-1.05, -0.3], [1.05, -0.3]] }], intensity: 2.2 }
      ], null, { color: 0xffb040, intensity: 3.2, y: 2.25, off: 1.0 });
      lmWall('N', 0.15, 2.15, 2.2, '255,180,60', 0.5, 1.2); lmFlat(512, 0.15, -HZ + 0.4, 1.6, 0.9, '255,180,60', 0.25);
      // paintings + sconces
      pFrame('N', -3.45, 1.75, 0.75, 0.5, AB.cards, M.gold, 0.06, M.atlasB);
      pFrame('N', 3.45, 1.75, 0.75, 0.5, AB.wheel, M.gold, 0.06, M.atlasB);
      pFrame('S', 0, 1.8, 1.2, 0.8, AT.picC, M.gold, 0.08); pictureLight('S', 0, 2.32, 0.8);
      pFrame('S', -3.45, 1.78, 0.42, 0.52, AB.dice, M.gold, 0.06, M.atlasB);
      pFrame('S', 3.45, 1.78, 0.42, 0.52, AB.portB, M.gold, 0.06, M.atlasB);
      sconce('N', -1.7, 1.95); sconce('N', 1.95, 1.95); sconce('S', -1.65, 1.95); sconce('S', 1.65, 1.95);
      sconce('W', -1.9, 1.95); sconce('W', 1.9, 1.95); sconce('E', 3.2, 1.92); sconce('E', -3.35, 1.92);
      lmWall('E', BC, 1.6, 4.4, WARM, 0.5, 2.2); lmFlat(0, HX - 1.3, BC, 2.0, 3.6, WARM, 0.6); lmFlat(512, HX - 1.0, BC, 1.6, 3.4, WARM, 0.5);
      begin(wallM('E', BC, 0, 0)); box(M.gold, BL + 0.5, 0.05, 0.05, 0, 2.6, 0.45); end();
    }

    // ---------------------------------------------------------------- ROOFTOP AT NIGHT
    function roomRooftop() {
      var dome = new THREE.Mesh(new THREE.SphereGeometry(46, lowQ ? 24 : 40, lowQ ? 12 : 20), M.sky); dome.name = 'sky'; dome.renderOrder = -10; dome.frustumCulled = false; group.add(dome);
      // skyline: one merged mesh of lit facades around the roof
      (function () {
        var list = [], tops = [], i, n = lowQ ? 56 : 84;
        for (i = 0; i < n; i++) {
          var ang = (i + rand() * 0.6) / n * 2 * PI, tower = i % 9 === 4, dist = (tower ? 30 : 19) + rand() * 14, w = 4 + rand() * 7, d = 4 + rand() * 7;
          var top = tower ? 12 + rand() * 10 : -12 + Math.pow(rand(), 2) * 20, bot = -30, h = top - bot, g = new THREE.BoxGeometry(w, h, d), p = g.attributes.position, nr = g.attributes.normal, uv = g.attributes.uv, k;
          var ou = rand(), ov = rand();
          for (k = 0; k < uv.count; k++) {
            var ax = Math.abs(nr.getX(k)) > 0.5, ay = Math.abs(nr.getY(k)) > 0.5;
            if (ay) uv.setXY(k, 0.003, 0.003); else uv.setXY(k, ((ax ? p.getZ(k) : p.getX(k)) + 20) / 30 + ou, (p.getY(k) + h / 2 + bot) / 96 + ov);
          }
          list.push(xf(g, Math.cos(ang) * dist, bot + h / 2, Math.sin(ang) * dist, 0, -ang));
          if (tower) tops.push([Math.cos(ang) * dist, top + 0.4, Math.sin(ang) * dist]);
        }
        var city = new THREE.Mesh(mergeGeoms(list), M.city); city.name = 'skyline'; city.frustumCulled = false; group.add(city);
        tops.forEach(function (t) { sph(M.avi, 0.25, t[0], t[1], t[2]); cyl(M.iron, 0.05, 0.05, 0.4, 5, t[0], t[1] - 0.2, t[2]); });
        tickers.push(function (time) { M.avi.emissiveIntensity = (Math.sin(time * 2.6) > 0.55 ? 5 : 0.15); });
      })();
      // deck, ledge, parapet
      flatQuad(M.floor, -HX, HX, -HZ, HZ, 0, true, 2.4, 0);
      var LD = 1.3;
      flatQuad(M.concrete, -HX - LD, HX + 3, -HZ - LD, -HZ, -0.04, true, 2.0, null); flatQuad(M.concrete, -HX - LD, HX + 3, HZ, HZ + LD, -0.04, true, 2.0, null);
      flatQuad(M.concrete, -HX - LD, -HX, -HZ, HZ, -0.04, true, 2.0, null);
      box(M.concrete, 0.25, 0.32, 2 * (HZ + LD) + 0.25, -HX - LD - 0.125, 0.12, 0);
      box(M.concrete, HX * 2 + LD + 3, 0.32, 0.25, (3 - LD) / 2, 0.12, -HZ - LD - 0.125); box(M.concrete, HX * 2 + LD + 3, 0.32, 0.25, (3 - LD) / 2, 0.12, HZ + LD + 0.125);
      box(M.concrete, 2 * HX + 0.02, 0.08, 0.1, 0, 0.0, -HZ - 0.05); box(M.concrete, 2 * HX + 0.02, 0.08, 0.1, 0, 0.0, HZ + 0.05); box(M.concrete, 0.1, 0.08, 2 * HZ, -HX - 0.05, 0.0, 0);
      // glass balustrade on N, S, W
      function rail(x0, z0, x1, z1) {
        var dx = x1 - x0, dz = z1 - z0, L = Math.sqrt(dx * dx + dz * dz), ry = -Math.atan2(dz, dx), n = Math.max(1, Math.round(L / 1.25)), i;
        begin(new THREE.Matrix4().makeRotationY(ry).setPosition((x0 + x1) / 2, 0, (z0 + z1) / 2));
        for (i = 0; i < n; i++) box(M.glass, L / n - 0.06, 0.96, 0.012, -L / 2 + (i + 0.5) * L / n, 0.56, 0);
        for (i = 0; i <= n; i++) box(M.steel, 0.045, 1.1, 0.045, -L / 2 + i * L / n, 0.55, 0);
        box(M.wood, L + 0.06, 0.045, 0.08, 0, 1.12, 0); box(M.steel, L, 0.06, 0.05, 0, 0.05, 0);
        end();
      }
      rail(-HX, -HZ, HX - 0.02, -HZ); rail(-HX, HZ, HX - 0.02, HZ); rail(-HX, -HZ, -HX, HZ);
      // E: the stair-house wall with the bar
      wallWithHoles(M.brick, 'E', 0, H, [], 1.8, 1.8);
      box(M.concrete, 2.6, H + 0.2, 2 * HZ + 0.3, HX + 1.6, (H + 0.2) / 2 - 0.02, 0);
      box(M.concrete, 0.32, 0.12, 2 * HZ + 0.32, HX + 0.14, H + 0.06, 0);
      box(M.concrete, 0.3, H, 0.16, HX + 0.15, H / 2, -HZ - 0.08); box(M.concrete, 0.3, H, 0.16, HX + 0.15, H / 2, HZ + 0.08);
      counter({ mirror: false, pendants: false });
      begin(wallM('E', 0, 0, 0));
      box(M.canvas, BL + 0.7, 0.025, 1.9, BC, 2.62, 0.95, 0, 0.16);
      box(M.canvas, BL + 0.7, 0.16, 0.02, BC, 2.39, 1.89);
      box(M.steel, BL + 0.7, 0.03, 0.03, BC, 2.47, 1.88);
      [-0.45, 0.45].forEach(function (k) { cyl(M.steel, 0.01, 0.01, 1.95, 6, BC + k * BL, 2.58, 0.95, PI / 2 - 0.16); });
      box(M.strip, BL + 0.6, 0.012, 0.012, BC, 2.455, 1.86);
      end();
      neonSign('E', BC, H + 0.38, -0.02, [
        { color: 0x35e2ff, rad: 0.013, strokes: textStrokes('SKY', 0.3, -textWidth('SKY BAR', 0.3) / 2, -0.15) },
        { color: 0xff3aa6, rad: 0.013, strokes: textStrokes('BAR', 0.3, -textWidth('SKY BAR', 0.3) / 2 + 4 * ADV * 0.3, -0.15) }
      ], null, null);
      begin(wallM('E', BC, H + 0.12, -0.02)); box(M.iron, 1.9, 0.03, 0.04, 0, 0.05, 0); [-0.7, 0, 0.7].forEach(function (x) { box(M.iron, 0.025, 0.22, 0.025, x, 0.14, 0); }); end();
      lmWall('E', BC, 1.6, 4.4, WARM, 0.6, 2.2); lmFlat(0, HX - 1.3, BC, 2.0, 3.6, WARM, 0.7);
      // pergola + string lights
      [[-HX + 0.12, -HZ + 0.12], [-HX + 0.12, HZ - 0.12], [-HX + 0.12, 0], [-1.95, -HZ + 0.12], [-1.95, HZ - 0.12], [1.95, -HZ + 0.12], [1.95, HZ - 0.12]].forEach(function (p) {
        box(M.iron, 0.1, H, 0.1, p[0], H / 2, p[1]); box(M.iron, 0.2, 0.02, 0.2, p[0], 0.01, p[1]);
      });
      box(M.beam, 2 * HX, 0.2, 0.2, 0, H - 0.1, 0);
      box(M.beam, 2 * HX, 0.18, 0.12, 0, H - 0.09, -HZ + 0.12); box(M.beam, 2 * HX, 0.18, 0.12, 0, H - 0.09, HZ - 0.12);
      [-HX + 0.12, -3.9, -1.95, 1.95].forEach(function (x) { box(M.beam, 0.12, 0.14, 2 * HZ, x, H - 0.27, 0); });
      pendant();
      var bulbs = [], zE = HZ - 0.14, yA = H - 0.2;
      function strand(x0, z0, x1, z1, sag, y0) {
        var dx = x1 - x0, dz = z1 - z0, L = Math.sqrt(dx * dx + dz * dz), n = Math.max(4, Math.round(L / 0.45)), pts = [], i;
        for (i = 0; i <= 24; i++) { var t = i / 24; pts.push(new THREE.Vector3(x0 + dx * t, (y0 || yA) - sag * 4 * t * (1 - t), z0 + dz * t)); }
        add(M.black, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 0.004, 4, false));
        for (i = 1; i < n; i++) { var u = i / n; bulbs.push([x0 + dx * u, (y0 || yA) - sag * 4 * u * (1 - u) - 0.05, z0 + dz * u]); }
      }
      var XS = [-4.75, -3.15, -1.6, 0.05, 1.7, 3.2];
      for (var s = 0; s < XS.length - 1; s++) strand(XS[s], s % 2 ? zE : -zE, XS[s + 1], s % 2 ? -zE : zE, 0.42);
      strand(-HX + 0.14, -zE, 3.3, -zE, 0.22); strand(-HX + 0.14, zE, 3.3, zE, 0.22); strand(-HX + 0.14, -zE, -HX + 0.14, zE, 0.3);
      (function () { var e = wallM('E', 0, 0, 1.87).elements; strand(e[12], BC - BL / 2 - 0.3, e[12], BC + BL / 2 + 0.3, 0.12, 2.42); })();
      (function () {
        var g = new THREE.SphereGeometry(0.03, lowQ ? 6 : 8, lowQ ? 4 : 6), im = new THREE.InstancedMesh(g, M.festoon, bulbs.length), d = new THREE.Object3D(), hp = [];
        bulbs.forEach(function (b, i) { d.position.set(b[0], b[1], b[2]); d.scale.set(1, 1.25, 1); d.updateMatrix(); im.setMatrixAt(i, d.matrix); hp.push(b[0], b[1], b[2]); });
        im.name = 'festoonBulbs'; im.frustumCulled = false; group.add(im);
        var pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
        var pm = new THREE.PointsMaterial({ map: radTex, color: 0x6a4420, size: 0.42, sizeAttenuation: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }); pm.name = 'festoonHalo';
        var pts = new THREE.Points(pg, pm); pts.name = 'festoonHalo'; pts.renderOrder = 4; pts.frustumCulled = false; group.add(pts);
        extraDimColor.push([pm, 0x6a4420]);
        bulbs.forEach(function (b, i) { if (i % 2 === 0 && b[0] < HX - 1.5) lmFlat(0, b[0], b[2], 0.7, 0.7, '255,180,100', 0.22); });
      })();
      lmFlat(0, -0.6, 0, 4.2, 3.4, '255,170,95', 0.25);
      // planters, a couple of small trees, bistro tables
      function blob(mat, r, x, y, z) {
        var g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position, i;
        for (i = 0; i < p.count; i++) { var vx = p.getX(i), vy = p.getY(i), vz = p.getZ(i), k = 1 + 0.2 * Math.sin(vx * 41.3 + vy * 27.1 + vz * 33.7 + x * 5); p.setXYZ(i, vx * k, vy * k * 0.85, vz * k); }
        g.computeVertexNormals(); add(mat, xf(g, x, y, z));
      }
      function planter(x, z, w, d, h, tree) {
        box(M.corten, w, h, d, x, h / 2, z); box(M.soil, w - 0.05, 0.02, d - 0.05, x, h - 0.03, z);
        var n = Math.max(3, Math.round(w * d * 30)), i;
        for (i = 0; i < n; i++) blob(rand() < 0.5 ? M.leaf : M.leafB, 0.08 + rand() * 0.09, x + (rand() - 0.5) * (w - 0.2), h + 0.06 + rand() * 0.12, z + (rand() - 0.5) * (d - 0.2));
        if (tree) {
          cyl(M.beam, 0.035, 0.05, 1.5, 7, x, h + 0.7, z);
          for (i = 0; i < 9; i++) blob(i % 2 ? M.leaf : M.leafB, 0.22 + rand() * 0.14, x + (rand() - 0.5) * 0.6, h + 1.35 + rand() * 0.7, z + (rand() - 0.5) * 0.6);
        }
      }
      planter(-HX + 0.42, 0, 0.5, 2.4, 0.55, false);
      planter(-HX + 0.45, -HZ + 0.45, 0.6, 0.6, 0.6, true); planter(-HX + 0.45, HZ - 0.45, 0.6, 0.6, 0.6, true);
      planter(HX - 0.4, -HZ + 0.42, 0.55, 0.55, 0.5, false); planter(HX - 0.4, HZ - 0.42, 0.55, 0.55, 0.5, true);
      bistroTable(-3.65, -2.45, M.steel, [0.4 + 1.2, 2.0 + 1.6]); bistroTable(-3.6, 2.5, M.steel, [-1.6, -3.3]);
      glassSpots.push([-3.75, 0.755, -2.35, true], [-3.5, 0.755, 2.6, true]);
    }

    function venueLights() {
      var hemi, bar = [], k = { bruin: [0x6a5440, 0x1c120a, 0.5], arcade: [0x2c1c48, 0x08040e, 0.34], casino: [0x6a3c30, 0x1c0808, 0.42], rooftop: [0x3a4a74, 0x1a140e, 0.5] }[VENUE];
      hemi = new THREE.HemisphereLight(k[0], k[1], k[2]); hemi.name = 'roomFill'; group.add(hemi);
      if (VENUE !== 'arcade') bar = [-1.3, 1.3].map(function (a) {
        var L = new THREE.PointLight(VENUE === 'rooftop' ? 0xffb878 : 0xffaa60, VENUE === 'rooftop' ? 4.0 : 5.0, 9, 2), p = wallM('E', BC + a, 2.1, 1.8).elements;
        L.position.set(p[12], p[13], p[14]); L.name = 'barLight'; group.add(L); return L;
      });
      if (VENUE === 'rooftop') [-2.6, 1.0].forEach(function (x) { var L = new THREE.PointLight(0xffbc7a, 4.2, 9, 2); L.position.set(x, 2.45, 0); L.name = 'stringLight'; group.add(L); vFills.push(L); });
      return { hemi: hemi, bar: bar, fills: vFills };
    }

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
      for (i = 0; i < tickers.length; i++) tickers[i](time, dE, p, dt || 0);
    }
    function setDim(k) {
      dim = Math.min(1, Math.max(0, k));
      var dE = 0.15 + 0.85 * dim;
      roomLights.forEach(function (r) { r.l.intensity = r.base * dim; });
      lmMats.forEach(function (m) { m.lightMapIntensity = LMI * dim; });
      dimEmissive.forEach(function (d) { d.m.emissiveIntensity = d.base * dE; });
      M.glow.color.setScalar(dim);
      extraDimColor.forEach(function (d) { d[0].color.setHex(d[1]).multiplyScalar(dE); });
      update(0, lastTime);
    }
    function pulse(hex) { pulseColor.set(hex === undefined ? 0xffffff : hex); pulseT = 1; }
    update(0, 0);

    return {
      group: group, lamps: lamps, update: update, setDim: setDim, pulse: pulse,
      cameraLimits: { halfX: HX - 2.0, halfZ: HZ - 0.45, maxY: H - 0.35 },
      // extras (not in the contract): the pendant's bounding box, so a camera can avoid clipping it
      lampBox: { halfX: LAMP_X[2] + 0.25, halfZ: 0.23, minY: LAMP_RIM, maxY: H },
      venue: VENUE,
      lights: { hemi: hemi, bar: barLights, fill: fills, neon: signs.map(function (s) { return s.light; }).filter(Boolean) },
      materials: M
    };
  }

  DC.Bar = { build: build };
})();
