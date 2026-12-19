/* Dual Cue 8 Ball — wearables: hats. Built in UNIT HEAD SPACE (see wear.js): head = sphere r 0.5 at the origin,
 * +Y up, +Z the way the face looks; the top of the head is (0, 0.5, 0). Hats rest on the sphere around y 0.2..0.35.
 * Ids: flatcap, party, bowler, cowboy, propeller, viking, tophat, crown.
 */
(function () {
  'use strict';
  var DC = window.DC;
  if (!DC || !DC.Wear) return;
  var V2 = THREE.Vector2, V3 = THREE.Vector3, PI = Math.PI, TAU = PI * 2;
  // hex colours are authored in sRGB; r147 legacy colour mode takes hex as linear, so convert once (like wear_eyes.js)
  var LEGACY = !THREE.ColorManagement || THREE.ColorManagement.legacyMode !== false;

  // ---------------------------------------------------------------- helpers
  var texCache = {}, matCache = {};
  function rng(seed) { var s = seed % 2147483647; if (s <= 0) s += 2147483646; return function () { s = s * 16807 % 2147483647; return (s - 1) / 2147483646; }; }
  function canvasTex(key, w, h, draw, rx, ry) {
    var k = key + ':' + (rx || 1) + 'x' + (ry || 1), t = texCache[k];
    if (!t) {
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      draw(c.getContext('2d'), w, h, rng(key.length * 7919 + w));
      t = texCache[k] = new THREE.CanvasTexture(c);
      t.encoding = THREE.sRGBEncoding; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.repeat.set(rx || 1, ry || 1);
    }
    return t;
  }
  function mat(key, o) {      // materials are shared between builds of the same item
    if (!matCache[key]) {
      if (o.side == null) o.side = THREE.DoubleSide;
      var m = matCache[key] = new THREE.MeshStandardMaterial(o);
      if (LEGACY) { m.color.convertSRGBToLinear(); m.emissive.convertSRGBToLinear(); }
    }
    return matCache[key];
  }
  function add(parent, geo, m, x, y, z) { var o = new THREE.Mesh(geo, m); if (x != null) o.position.set(x, y, z); parent.add(o); return o; }
  function segs(o, n) { return Math.max(8, Math.round(n * (o.quality === 'low' ? 0.6 : o.quality === 'high' ? 1.3 : 1))); }
  // lathe around +Y, seam at the back; pts = [[radius, y], ...]
  function lathe(pts, n) { return new THREE.LatheGeometry(pts.map(function (p) { return new V2(p[0], p[1]); }), n, PI); }
  function deform(geo, f) {
    var p = geo.attributes.position, v = new V3();
    for (var i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); f(v); p.setXYZ(i, v.x, v.y, v.z); }
    p.needsUpdate = true; geo.computeVertexNormals(); return geo;
  }
  // brim deformation: sides curl up (k), front/back dip (d); r0 = where the brim starts, w = brim width
  function curlBrim(geo, r0, w, k, d) {
    return deform(geo, function (v) {
      var r = Math.hypot(v.x, v.z); if (r <= r0 + 1e-4) return;
      var t = Math.min(1, (r - r0) / w), side = v.x * v.x / (r * r);
      v.y += k * t * t * side - d * t * (1 - side);
    });
  }
  // a half-ellipse peak (cap visor) lying in XZ, pointing +Z, thickness downwards
  function peakGeo(rx, rz, th) {
    var s = new THREE.Shape(); s.moveTo(rx, 0); s.absellipse(0, 0, rx, rz, 0, PI, false); s.lineTo(rx, 0);
    var g = new THREE.ExtrudeGeometry(s, { depth: th, bevelEnabled: true, bevelThickness: th * 0.4, bevelSize: th * 0.4, bevelSegments: 1, curveSegments: 16 });
    g.rotateX(PI / 2); return g;
  }
  // tube whose radius follows rad(t), t = 0..1 along the curve
  function taperTube(curve, n, rs, rad) {
    var g = new THREE.TubeGeometry(curve, n, 1, rs, false), p = g.attributes.position, v = new V3(), c = new V3();
    for (var i = 0; i <= n; i++) {
      curve.getPointAt(i / n, c); var r = rad(i / n);
      for (var j = 0; j <= rs; j++) { var k = i * (rs + 1) + j; v.fromBufferAttribute(p, k).sub(c).multiplyScalar(r).add(c); p.setXYZ(k, v.x, v.y, v.z); }
    }
    g.computeVertexNormals(); return g;
  }
  function noise(g, w, h, rnd, n, cols, a, sz) {
    for (var i = 0; i < n; i++) { g.globalAlpha = a * (0.4 + 0.6 * rnd()); g.fillStyle = cols[(rnd() * cols.length) | 0]; var s = sz * (0.5 + rnd()); g.fillRect(rnd() * w, rnd() * h, s, s); }
    g.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- textures
  function drawTweed(g, w, h, rnd) {
    g.fillStyle = '#6d5c48'; g.fillRect(0, 0, w, h);
    var cw = 16;
    for (var x = 0; x < w; x += cw) for (var y = -8; y < h; y += 4) {
      var dir = (x / cw) % 2 ? 1 : -1;
      g.strokeStyle = ['#857256', '#5a4a38', '#7b684f', '#4c3e30'][(rnd() * 4) | 0]; g.lineWidth = 2; g.globalAlpha = 0.85;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + cw, y + dir * 6); g.stroke();
    }
    g.globalAlpha = 1;
    noise(g, w, h, rnd, 900, ['#a07448', '#38485a', '#b9a37f', '#2c241c', '#8a3c2c'], 0.7, 2);
  }
  function drawLeather(g, w, h, rnd) {
    var gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#80502b'); gr.addColorStop(1, '#6a3f20'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (var i = 0; i < 70; i++) { g.globalAlpha = 0.08 + rnd() * 0.12; g.fillStyle = rnd() < 0.5 ? '#3a2010' : '#a8743f'; g.beginPath(); g.arc(rnd() * w, rnd() * h, 6 + rnd() * 26, 0, TAU); g.fill(); }
    g.globalAlpha = 0.25; g.strokeStyle = '#2e1808'; g.lineWidth = 1;
    for (i = 0; i < 60; i++) { var x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 30, y + (rnd() - 0.5) * 8); g.stroke(); }
    g.globalAlpha = 1; noise(g, w, h, rnd, 1500, ['#2e1808', '#b07a45'], 0.25, 1.5);
  }
  function drawStripes(cols, dots) {
    return function (g, w, h, rnd) {
      g.fillStyle = cols[0]; g.fillRect(0, 0, w, h);
      var n = cols.length - 1, sw = w / 8;
      for (var i = -16; i < 16; i++) {
        g.fillStyle = cols[1 + (((i % n) + n) % n)];
        g.beginPath(); g.moveTo(i * sw * 2, h); g.lineTo(i * sw * 2 + sw, h); g.lineTo(i * sw * 2 + sw + h * 0.7, 0); g.lineTo(i * sw * 2 + h * 0.7, 0); g.fill();
      }
      if (dots) { g.fillStyle = dots; for (i = 0; i < 40; i++) { g.beginPath(); g.arc(rnd() * w, rnd() * h, 2 + rnd() * 2.5, 0, TAU); g.fill(); } }
    };
  }
  function drawGores(g, w, h) {
    var c = ['#d8262e', '#f3c316', '#1f5fc8', '#2b9b4a', '#d8262e', '#f3c316', '#1f5fc8', '#2b9b4a'];
    for (var i = 0; i < 8; i++) { g.fillStyle = c[i]; g.fillRect(i * w / 8, 0, w / 8 + 1, h); }
    g.fillStyle = 'rgba(0,0,0,0.35)'; for (i = 0; i < 8; i++) g.fillRect(i * w / 8 - 1, 0, 2, h);   // seams
    g.fillStyle = 'rgba(255,255,255,0.12)'; for (var y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);  // knit rows
  }
  function drawIron(g, w, h, rnd) {
    g.fillStyle = '#8a8984'; g.fillRect(0, 0, w, h);
    for (var i = 0; i < 260; i++) { g.globalAlpha = 0.12 + rnd() * 0.15; g.fillStyle = rnd() < 0.5 ? '#4a4844' : '#b4b2aa'; g.beginPath(); g.arc(rnd() * w, rnd() * h, 3 + rnd() * 9, 0, TAU); g.fill(); }  // hammer dents
    g.globalAlpha = 0.35; for (i = 0; i < 30; i++) { g.fillStyle = '#6b3d1c'; g.beginPath(); g.arc(rnd() * w, rnd() * h, 2 + rnd() * 7, 0, TAU); g.fill(); }        // rust
    g.globalAlpha = 1;
  }
  function drawHorn(g, w, h) {
    var gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, '#d9ccb0'); gr.addColorStop(0.55, '#ebe2cc'); gr.addColorStop(0.85, '#8d7552'); gr.addColorStop(1, '#3d2c1a');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(90,70,40,0.35)'; g.lineWidth = 1.5; for (var x = 6; x < w * 0.8; x += 7 + (x % 5)) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 2, h); g.stroke(); }
  }
  function drawRibbon(base, line) {
    return function (g, w, h) { g.fillStyle = base; g.fillRect(0, 0, w, h); g.fillStyle = line; for (var x = 0; x < w; x += 3) g.fillRect(x, 0, 1, h); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(0, h * 0.1, w, h * 0.08); g.fillRect(0, h * 0.82, w, h * 0.08); };
  }
  function drawVelvet(g, w, h, rnd) {
    g.fillStyle = '#ff6a00'; g.fillRect(0, 0, w, h);
    noise(g, w, h, rnd, 2500, ['#ff8a2a', '#e25500', '#ff9b45'], 0.35, 2);
    g.strokeStyle = 'rgba(255,214,120,0.55)'; g.lineWidth = 2;      // gold diamond lattice
    for (var x = -h; x < w; x += 32) { g.beginPath(); g.moveTo(x, h); g.lineTo(x + h, 0); g.stroke(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x + h, h); g.stroke(); }
  }

  // ---------------------------------------------------------------- hats
  function flatcap(o) {
    var root = new THREE.Group(), n = segs(o, 36);
    var tw = mat('tweed', { map: canvasTex('tweed', 256, 256, drawTweed, 3, 1.5), roughness: 0.95, metalness: 0 });
    var crown = lathe([[0.455, 0], [0.49, 0.03], [0.51, 0.08], [0.49, 0.14], [0.4, 0.19], [0.22, 0.215], [0, 0.22]], n);
    deform(crown, function (v) {                 // flat cap: long and low, the front pulled forward and down over the peak
      if (v.z > 0) { v.z *= 1.24; v.y -= v.z * 0.24 * Math.min(1, v.y / 0.06 + 0.4); }
      else v.z *= 1.02;
    });
    add(root, crown, tw, 0, 0.31, -0.02);
    var pk = add(root, peakGeo(0.4, 0.2, 0.018), tw, 0, 0.25, 0.41); pk.rotation.x = 0.3;
    add(root, new THREE.SphereGeometry(0.035, 10, 6), tw, 0, 0.49, 0.0).scale.set(1, 0.5, 1);       // button
    return root;
  }

  function party(o) {
    var root = new THREE.Group(), n = segs(o, 32);
    var st = mat('partyStripe', { map: canvasTex('partyStripe', 256, 256, drawStripes(['#ff2e88', '#ffd400', '#18c8e0', '#ff2e88'], 'rgba(255,255,255,0.85)'), 2, 1), roughness: 0.45, metalness: 0.05 });
    var tins = mat('tinsel', { color: 0xffd23a, roughness: 0.25, metalness: 0.85, emissive: 0x332200 });
    var hat = new THREE.Group(); hat.position.set(0.03, 0.31, 0); hat.rotation.z = -0.13; hat.rotation.x = -0.05; root.add(hat);
    add(hat, new THREE.ConeGeometry(0.3, 0.78, n, 1, true), st, 0, 0.39, 0);
    var trim = new THREE.TorusGeometry(0.3, 0.03, 8, n); trim.rotateX(PI / 2); add(hat, trim, tins, 0, 0.005, 0);
    // pompom: crinkled icosphere (displacement depends on the direction only, so shared corners stay shut)
    var pom = new THREE.IcosahedronGeometry(0.1, o.quality === 'low' ? 2 : 3), p = pom.attributes.position, v = new V3(), d = new V3();
    for (var i = 0; i < p.count; i++) {
      d.fromBufferAttribute(p, i).normalize();
      var h = Math.sin(d.x * 37.1 + d.y * 11.3) * Math.sin(d.y * 29.7 - d.z * 17.9) * Math.sin(d.z * 23.3 + d.x * 7.1);
      v.copy(d).multiplyScalar(0.1 * (1 + 0.45 * Math.abs(h))); p.setXYZ(i, v.x, v.y, v.z);
    }
    pom.computeVertexNormals();
    add(hat, pom, mat('pom', { color: 0xfff3fa, roughness: 0.7, metalness: 0.1, emissive: 0x221018, flatShading: true }), 0, 0.8, 0);
    return root;
  }

  function bowler(o) {
    var root = new THREE.Group(), n = segs(o, 40);
    var felt = mat('bowlerFelt', { color: 0x1a1a1d, roughness: 0.5, metalness: 0.05 });
    var body = lathe([[0.425, 0.0], [0.43, 0.08], [0.43, 0.17], [0.415, 0.26], [0.37, 0.35], [0.28, 0.42], [0.15, 0.455], [0, 0.465]], n);
    add(root, body, felt, 0, 0.27, 0);
    var brim = lathe([[0.42, 0.012], [0.55, 0.014], [0.595, 0.04], [0.6, 0.055], [0.575, 0.03], [0.54, 0.0], [0.42, -0.004]], n);
    curlBrim(brim, 0.43, 0.17, 0.07, 0.025);
    add(root, brim, felt, 0, 0.27, 0);
    var band = new THREE.CylinderGeometry(0.434, 0.436, 0.075, n, 1, true);
    add(root, band, mat('bowlerBand', { map: canvasTex('ribbonDark', 128, 32, drawRibbon('#2e2826', 'rgba(0,0,0,0.35)'), 10, 1), roughness: 0.5 }), 0, 0.32, 0);
    var bow = new THREE.SphereGeometry(0.03, 8, 6); bow.scale(1.6, 1, 0.6);
    add(root, bow, mat('bowlerBand2', { color: 0x2e2826, roughness: 0.5 }), 0.35, 0.32, -0.25).rotation.y = -0.95;
    return root;
  }

  function cowboy(o) {
    var root = new THREE.Group(), n = segs(o, 44);
    var lea = mat('leather', { map: canvasTex('leather', 256, 256, drawLeather, 2, 1), roughness: 0.72, metalness: 0.02 });
    var crown = lathe([[0.415, 0], [0.41, 0.12], [0.395, 0.26], [0.375, 0.38], [0.34, 0.44], [0.2, 0.47], [0, 0.48]], n);
    deform(crown, function (v) {
      var t = Math.max(0, (v.y - 0.3) / 0.18);                 // cattleman crease along the top, pinched at the front
      v.y -= 0.13 * t * Math.max(0, 1 - Math.pow(v.x / 0.36, 2));
      if (v.z > 0) v.x *= 1 - 0.22 * t * (v.z / 0.4);
    });
    add(root, crown, lea, 0, 0.25, 0);
    var brim = lathe([[0.41, 0.012], [0.88, 0.012], [0.93, 0.03], [0.92, 0.0], [0.86, -0.01], [0.41, -0.008]], n);
    curlBrim(brim, 0.42, 0.5, 0.3, 0.07);
    add(root, brim, lea, 0, 0.25, 0);
    var band = new THREE.CylinderGeometry(0.417, 0.414, 0.07, n, 1, true);
    add(root, band, mat('cowBand', { map: canvasTex('ribbonBraid', 128, 32, drawRibbon('#3a2414', 'rgba(255,220,170,0.18)'), 14, 1), roughness: 0.6 }), 0, 0.3, 0);
    var concho = new THREE.CylinderGeometry(0.045, 0.045, 0.012, 16); concho.rotateZ(PI / 2);
    var cm = add(root, concho, mat('silver', { color: 0xd8dde2, roughness: 0.22, metalness: 1 }), 0.41, 0.3, 0.06); cm.rotation.y = 0.15;
    return root;
  }

  function propeller(o) {
    var root = new THREE.Group(), n = segs(o, 32);
    var knit = mat('gores', { map: canvasTex('gores', 256, 64, drawGores), roughness: 0.85 });
    var cap = new THREE.SphereGeometry(0.52, n, 12, PI / 2, TAU, 0, 1.28);   // seam at the back
    add(root, cap, knit).scale.set(1, 0.98, 1.03);
    var rim = new THREE.TorusGeometry(0.505, 0.022, 6, n); rim.rotateX(PI / 2);
    add(root, rim, mat('capRim', { color: 0x1f5fc8, roughness: 0.7 }), 0, 0.52 * Math.cos(1.28) * 0.98, 0).scale.set(1, 1, 1.03);
    var vis = add(root, peakGeo(0.3, 0.17, 0.016), mat('capVisor', { color: 0xd8262e, roughness: 0.6 }), 0, 0.16, 0.45); vis.rotation.x = 0.15;
    var red = mat('propRed', { color: 0xe02a2a, roughness: 0.35, metalness: 0.1 }), yel = mat('propYel', { color: 0xf6c71a, roughness: 0.35, metalness: 0.1 });
    var metal = mat('propMetal', { color: 0xcfd4da, roughness: 0.25, metalness: 1 });
    add(root, new THREE.CylinderGeometry(0.018, 0.028, 0.12, 10), metal, 0, 0.56, 0);
    var prop = new THREE.Group(); prop.position.set(0, 0.62, 0); root.add(prop);
    add(prop, new THREE.SphereGeometry(0.035, 12, 8), metal, 0, 0, 0);
    [red, yel].forEach(function (m, i) {
      var b = new THREE.BoxGeometry(0.4, 0.012, 0.1, 8, 1, 1);
      deform(b, function (v) { var t = v.x / 0.2; v.y += v.z * 0.6 * (0.3 + 0.7 * Math.abs(t)) * (t < 0 ? -1 : 1); v.z *= 1 - 0.35 * Math.pow(Math.abs(t), 3); });   // twisted, tapered tips
      b.translate(0.22, 0, 0);
      add(prop, b, m).rotation.y = i * PI;
    });
    var spin = 0;
    root.userData.update = function (dt, t) { spin += dt * (14 + 6 * Math.sin(t * 0.7)); prop.rotation.y = spin; };
    return root;
  }

  function viking(o) {
    var root = new THREE.Group(), n = segs(o, 36);
    var iron = mat('iron', { map: canvasTex('iron', 256, 128, drawIron, 2, 1), roughness: 0.45, metalness: 0.8 });
    var bronze = mat('bronze', { color: 0xc08a48, roughness: 0.35, metalness: 1 });
    var dome = new THREE.SphereGeometry(0.535, n, 10, PI / 2, TAU, 0, PI * 0.43);
    add(root, dome, iron);
    var by = 0.535 * Math.cos(PI * 0.43), br = 0.535 * Math.sin(PI * 0.43);
    var ring = new THREE.TorusGeometry(br, 0.035, 6, n); ring.rotateX(PI / 2); add(root, ring, bronze, 0, by, 0);
    for (var k = 0; k < 2; k++) {        // crossing straps over the top
      var st = new THREE.TorusGeometry(0.545, 0.025, 6, 24, PI * 0.86); st.rotateZ(PI * 0.07);
      add(root, st, bronze).rotation.y = k * PI / 2;
    }
    var rv = new THREE.SphereGeometry(0.022, 6, 4), rn = o.quality === 'low' ? 10 : 16;
    for (var i = 0; i < rn; i++) { var a = i / rn * TAU; add(root, rv, bronze, Math.sin(a) * (br + 0.03), by, Math.cos(a) * (br + 0.03)); }
    var ng = new THREE.BoxGeometry(0.07, 0.24, 0.03); deform(ng, function (v) { if (v.y < 0) v.x *= 0.6; });   // nose guard
    add(root, ng, iron, 0, by - 0.07, br + 0.02).rotation.x = 0.12;
    var hornM = mat('horn', { map: canvasTex('horn', 128, 32, drawHorn), roughness: 0.45, metalness: 0 });
    [-1, 1].forEach(function (s) {
      var c = new THREE.CubicBezierCurve3(new V3(s * 0.4, 0.28, 0), new V3(s * 0.78, 0.36, 0.06), new V3(s * 0.9, 0.62, 0.12), new V3(s * 0.84, 0.92, 0.02));
      add(root, taperTube(c, o.quality === 'low' ? 12 : 20, 10, function (t) { return 0.1 * (1 - 0.92 * Math.pow(t, 1.3)); }), hornM);
      var cuff = taperTube(new THREE.LineCurve3(c.getPointAt(0.05), c.getPointAt(0.13)), 1, 14, function () { return 0.108; });
      add(root, cuff, bronze);
    });
    return root;
  }

  function tophat(o) {
    var root = new THREE.Group(), n = segs(o, 40);
    var silk = mat('silk', { color: 0x141418, roughness: 0.26, metalness: 0.15 });
    var crown = lathe([[0.385, 0], [0.38, 0.3], [0.392, 0.6], [0.41, 0.86], [0.405, 0.885], [0.3, 0.892], [0, 0.895]], n);
    add(root, crown, silk, 0, 0.28, 0);
    var brim = lathe([[0.38, 0.014], [0.6, 0.016], [0.65, 0.04], [0.655, 0.055], [0.625, 0.03], [0.58, 0.0], [0.38, -0.006]], n);
    curlBrim(brim, 0.39, 0.26, 0.14, 0.03);
    add(root, brim, silk, 0, 0.28, 0);
    var band = new THREE.CylinderGeometry(0.39, 0.386, 0.15, n, 1, true);
    add(root, band, mat('topBand', { map: canvasTex('ribbonGrey', 128, 32, drawRibbon('#4a3f43', 'rgba(0,0,0,0.3)'), 12, 1), roughness: 0.45 }), 0, 0.375, 0);
    var card = new THREE.BoxGeometry(0.09, 0.12, 0.006);   // a playing card tucked in the band (an ace for a pool shark)
    var cvm = mat('aceCard', { map: canvasTex('ace', 64, 96, function (g) { g.fillStyle = '#f6f2e8'; g.fillRect(0, 0, 64, 96); g.fillStyle = '#c0182a'; g.font = 'bold 22px serif'; g.fillText('A', 5, 22); g.font = 'bold 44px serif'; g.fillText('\u2665', 14, 70); }), roughness: 0.6, side: THREE.FrontSide });
    add(root, card, cvm, -0.3, 0.42, 0.26).rotation.set(0.05, -0.85, 0.18);
    return root;
  }

  function crown(o) {
    var root = new THREE.Group(), segN = segs(o, 64), P = 8, R = 0.43, h0 = 0.15, pk = 0.17;
    var vel = mat('velvet', { map: canvasTex('velvet', 256, 128, drawVelvet, 4, 1), roughness: 0.55, metalness: 0.05 });
    var gold = mat('gold', { color: 0xf0b43c, roughness: 0.24, metalness: 1 });
    function top(a) { var f = ((a / TAU * P + 0.5) % 1 + 1) % 1; return h0 + pk * (1 - Math.abs(2 * f - 1)); }    // a point at the front
    function rad(y) { return R * (1 + 0.1 * y / (h0 + pk)); }                                                      // flares out a little
    var pos = [], uv = [], idx = [];
    for (var i = 0; i <= segN; i++) {
      var a = i / segN * TAU, hy = top(a), s = Math.sin(a), c = Math.cos(a);
      pos.push(s * R, 0, c * R, s * rad(hy), hy, c * rad(hy)); uv.push(i / segN, 0, i / segN, hy / (h0 + pk));
      if (i < segN) { var b = i * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); }
    }
    var band = new THREE.BufferGeometry(); band.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    band.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); band.setIndex(idx); band.computeVertexNormals();
    var g = new THREE.Group(); g.position.y = 0.28; root.add(g);
    add(g, band, vel);
    var rim = new THREE.TorusGeometry(R + 0.005, 0.026, 5, segN >> 1); rim.rotateX(PI / 2); add(g, rim, gold, 0, 0.01, 0);
    var rim2 = new THREE.TorusGeometry(rad(h0 * 0.55) + 0.004, 0.012, 4, segN >> 1); rim2.rotateX(PI / 2); add(g, rim2, gold, 0, h0 * 0.55, 0);
    var edge = [];       // gold zigzag along the top edge + balls on the points
    for (i = 0; i < P * 2; i++) { var aa = i / (P * 2) * TAU; var hh = top(aa); edge.push(new V3(Math.sin(aa) * rad(hh), hh, Math.cos(aa) * rad(hh))); }
    add(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(edge, true, 'catmullrom', 0.05), P * 2 * 3, 0.013, 4, true), gold);
    var ball = new THREE.SphereGeometry(0.034, 8, 6), small6 = new THREE.SphereGeometry(0.034, 6, 4), jewel = new THREE.OctahedronGeometry(0.036, 0);
    var jm = [mat('jRed', { color: 0xc8102e, roughness: 0.08, metalness: 0.2, emissive: 0x3a0008 }), mat('jBlue', { color: 0x1d3fbf, roughness: 0.08, metalness: 0.2, emissive: 0x000a30 }),
              mat('jGreen', { color: 0x0e9a4a, roughness: 0.08, metalness: 0.2, emissive: 0x002a10 }), mat('jWhite', { color: 0xf4f6ff, roughness: 0.05, metalness: 0.3, emissive: 0x202430 })];
    for (i = 0; i < P; i++) {
      var ap = i / P * TAU, hp = top(ap);
      add(g, ball, gold, Math.sin(ap) * rad(hp), hp + 0.03, Math.cos(ap) * rad(hp));
      var jy = h0 * 0.28, jr = R + 0.02;
      add(g, jewel, jm[i % 4], Math.sin(ap) * jr, jy, Math.cos(ap) * jr).rotation.set(0, ap, PI / 4);
      var ab = ap + PI / P, rr = rad(h0 * 0.8) + 0.008;
      add(g, small6, jm[(i + 2) % 4], Math.sin(ab) * rr, h0 * 0.8, Math.cos(ab) * rr).scale.setScalar(0.55);
    }
    var cap = new THREE.SphereGeometry(R * 0.97, segs(o, 24), 6, 0, TAU, 0, PI / 2); add(g, cap, vel, 0, 0.02, 0).scale.y = 0.5;   // velvet cap
    add(g, new THREE.SphereGeometry(0.045, 12, 8), gold, 0, R * 0.5 + 0.06, 0);                                                    // orb + cross
    add(g, new THREE.BoxGeometry(0.016, 0.07, 0.016), gold, 0, R * 0.5 + 0.13, 0);
    add(g, new THREE.BoxGeometry(0.05, 0.016, 0.016), gold, 0, R * 0.5 + 0.14, 0);
    return root;
  }

  var HATS = { flatcap: flatcap, party: party, bowler: bowler, cowboy: cowboy, propeller: propeller, viking: viking, tophat: tophat, crown: crown };
  for (var id in HATS) DC.Wear.register('hat', id, HATS[id]);
})();
