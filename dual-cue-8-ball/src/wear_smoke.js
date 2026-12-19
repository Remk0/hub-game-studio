/* Dual Cue 8 Ball — wearables: SMOKABLES (held in the mouth, sticking out along +Z).
 * Built in unit head space (see wear.js): mouth at (0, -0.2, 0.47), head radius 0.5.
 * Particles (smoke puffs, bubbles, rings) live in a child group that is counter-rotated every frame so they
 * rise along WORLD up even when the head tilts. Sizes/speeds are given in metres and converted with ctx.worldScale.
 */
(function () {
  'use strict';
  var DC = window.DC, W = DC.Wear;
  var TAU = Math.PI * 2;
  var LEGACY = !THREE.ColorManagement || THREE.ColorManagement.legacyMode !== false;

  // ---------- shared textures / helpers ----------
  var texCache = {};
  function canvasTex(key, size, draw) {
    if (texCache[key]) return texCache[key];
    var c = document.createElement('canvas'); c.width = c.height = size;
    draw(c.getContext('2d'), size);
    var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding;
    return (texCache[key] = t);
  }
  function puffTex() {
    return canvasTex('puff', 64, function (g, s) {
      var r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
      r.addColorStop(0.7, 'rgba(255,255,255,0.12)'); r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r; g.fillRect(0, 0, s, s);
    });
  }
  function bubbleTex() {
    return canvasTex('bubble', 64, function (g, s) {
      var c = s / 2, R = s / 2 - 2;
      var f = g.createRadialGradient(c, c, R * 0.2, c, c, R);
      f.addColorStop(0, 'rgba(255,255,255,0.04)'); f.addColorStop(0.8, 'rgba(220,240,255,0.12)'); f.addColorStop(1, 'rgba(255,255,255,0.0)');
      g.fillStyle = f; g.beginPath(); g.arc(c, c, R, 0, TAU); g.fill();
      g.lineWidth = 3.2;
      for (var i = 0; i < 36; i++) {                          // iridescent rim: hue sweeps around the bubble
        var a0 = i / 36 * TAU, a1 = (i + 1.2) / 36 * TAU;
        g.strokeStyle = 'hsla(' + ((i * 17 + 180) % 360) + ',95%,70%,0.85)';
        g.beginPath(); g.arc(c, c, R - 2, a0, a1); g.stroke();
      }
      var h = g.createRadialGradient(c - R * 0.38, c - R * 0.4, 0, c - R * 0.38, c - R * 0.4, R * 0.32);
      h.addColorStop(0, 'rgba(255,255,255,0.95)'); h.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = h; g.beginPath(); g.arc(c - R * 0.38, c - R * 0.4, R * 0.32, 0, TAU); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.arc(c + R * 0.42, c + R * 0.36, R * 0.07, 0, TAU); g.fill();
    });
  }
  function leafTex() {                                         // cigar wrapper leaf: brown with veins
    return canvasTex('leaf', 128, function (g, s) {
      g.fillStyle = '#6b4022'; g.fillRect(0, 0, s, s);
      for (var i = 0; i < 260; i++) {
        var x = Math.random() * s, y = Math.random() * s, l = 6 + Math.random() * 26;
        g.strokeStyle = Math.random() < 0.5 ? 'rgba(40,20,8,0.25)' : 'rgba(150,100,60,0.2)';
        g.lineWidth = 0.6 + Math.random() * 1.2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + l * 0.35, y + l); g.stroke();
      }
      g.strokeStyle = 'rgba(30,15,5,0.35)'; g.lineWidth = 1.2;
      for (var j = 0; j < 5; j++) { var yy = (j + 0.5) * s / 5; g.beginPath(); g.moveTo(0, yy); g.lineTo(s, yy + s * 0.25); g.stroke(); }   // spiral wrap seam
    });
  }
  function bandTex(gold) {
    return canvasTex('band' + (gold ? 'G' : 'R'), 128, function (g, s) {
      g.fillStyle = gold ? '#e8b830' : '#b0182a'; g.fillRect(0, 0, s, s);
      g.fillStyle = gold ? '#fff2a8' : '#f0c040'; g.fillRect(0, s * 0.12, s, s * 0.08); g.fillRect(0, s * 0.8, s, s * 0.08);
      g.fillStyle = gold ? '#8a1020' : '#ffffff';
      for (var i = 0; i < 4; i++) { g.beginPath(); g.ellipse((i + 0.5) * s / 4, s / 2, s * 0.08, s * 0.2, 0, 0, TAU); g.fill(); }
      g.fillStyle = gold ? '#fff6c0' : '#f0c040';
      for (var k = 0; k < 4; k++) { g.beginPath(); g.arc((k + 0.5) * s / 4, s / 2, s * 0.03, 0, TAU); g.fill(); }
    });
  }

  function std(color, rough, extra) {
    var o = { color: color, roughness: rough == null ? 0.6 : rough, metalness: 0 };
    for (var k in extra) o[k] = extra[k];
    var m = new THREE.MeshStandardMaterial(o);
    if (LEGACY) { m.color.convertSRGBToLinear(); m.emissive.convertSRGBToLinear(); }   // r147: author colours in sRGB
    return m;
  }
  function emberMat() { return std(0x1a0500, 0.9, { emissive: 0xff4a10, emissiveIntensity: 1.2 }); }
  // cylinder lying along +Z from z0 to z1
  function rod(r0, r1, z0, z1, seg, mat) {
    var g = new THREE.CylinderGeometry(r1, r0, z1 - z0, seg, 1);
    g.rotateX(Math.PI / 2); g.translate(0, 0, (z0 + z1) / 2);
    return new THREE.Mesh(g, mat);
  }
  // mount at the mouth (slightly inside), aimed forward / to the side (+X) / down
  function mount(root, x, yawDeg, pitchDeg) {
    var m = new THREE.Group();
    m.position.set(x, -0.2, 0.43);
    m.rotation.set(pitchDeg * Math.PI / 180, yawDeg * Math.PI / 180, 0, 'YXZ');
    root.add(m); return m;
  }
  function marker(parent, x, y, z) { var o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o; }
  function nq(opts, hi, lo) { return opts.quality === 'low' ? lo : hi; }

  // ---------- world-up particle space ----------
  var _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Vector3();
  function makeSpace(root) {
    var sp = new THREE.Group(); sp.name = 'wear_smoke_space'; root.add(sp);
    var st = { space: sp, scale: 1 };
    st.sync = function () {                         // orient the space to world axes; remember the root's world scale
      root.updateWorldMatrix(true, false);
      root.matrixWorld.decompose(_p, _q, _s);
      sp.quaternion.copy(_q).invert();
      st.scale = _s.x || 1; st.origin = st.origin || new THREE.Vector3(); st.origin.copy(_p);
    };
    st.toSpace = function (mk, out) {               // marker position -> particle-space coords (world-aligned, head units)
      mk.updateWorldMatrix(true, false);
      _m.setFromMatrixPosition(mk.matrixWorld);
      return out.copy(_m).sub(st.origin).divideScalar(st.scale);
    };
    return st;
  }

  // pool of camera-facing sprites. kind: 'smoke' | 'bubble'
  function Pool(space, n, kind, opt) {
    this.kind = kind; this.opt = opt; this.list = []; this.next = 0;
    var tex = kind === 'bubble' ? bubbleTex() : puffTex();
    for (var i = 0; i < n; i++) {
      var mat = new THREE.SpriteMaterial({ map: tex, color: opt.color || 0xffffff, transparent: true, depthWrite: false, opacity: 0, fog: true });
      var s = new THREE.Sprite(mat); s.visible = false;
      s.userData = { age: 0, life: 1, vel: new THREE.Vector3(), s0: 0, s1: 0, ph: 0, alive: false };
      space.add(s); this.list.push(s);
    }
  }
  Pool.prototype.emit = function (pos, ws, k) {
    var s = this.list[this.next], u = s.userData, o = this.opt; this.next = (this.next + 1) % this.list.length;
    k = k || 1;
    var j = o.jitter / ws;
    s.position.set(pos.x + (Math.random() - 0.5) * j, pos.y + (Math.random() - 0.5) * j, pos.z + (Math.random() - 0.5) * j);
    u.age = 0; u.life = o.life * (0.8 + Math.random() * 0.4); u.alive = true; s.visible = true;
    var sp = o.spread / ws;
    u.vel.set((Math.random() - 0.5) * sp + (o.push ? o.push.x / ws : 0), o.rise / ws * (0.8 + Math.random() * 0.4), (Math.random() - 0.5) * sp + (o.push ? o.push.z / ws : 0));
    u.s0 = o.size0 / ws * k * (0.8 + Math.random() * 0.4); u.s1 = o.size1 / ws * k * (0.8 + Math.random() * 0.4);
    u.ph = Math.random() * TAU; u.ws = ws;
    s.material.rotation = Math.random() * TAU;
    return s;
  };
  Pool.prototype.step = function (dt, t) {
    var o = this.opt;
    for (var i = 0; i < this.list.length; i++) {
      var s = this.list[i], u = s.userData;
      if (!u.alive) continue;
      u.age += dt;
      var a = u.age / u.life;
      if (a >= 1) { u.alive = false; s.visible = false; continue; }
      var curl = o.curl / u.ws;
      s.position.x += (u.vel.x + Math.sin(t * o.curlF + u.ph) * curl) * dt;
      s.position.y += u.vel.y * dt;
      s.position.z += (u.vel.z + Math.cos(t * o.curlF * 0.8 + u.ph * 1.3) * curl) * dt;
      u.vel.x *= 1 - 0.8 * dt; u.vel.z *= 1 - 0.8 * dt;                       // horizontal push dies out
      if (this.kind === 'bubble') {
        var pop = o.popAt, sz = u.s0, op = o.opacity;
        var wob = 0.09 * Math.sin(u.age * 11 + u.ph);
        if (a > pop) { var q = (a - pop) / (1 - pop); sz *= 1 + q * 0.6; op *= 1 - q; wob = 0; }
        else op *= Math.min(1, a * 8);
        s.scale.set(sz * (1 + wob), sz * (1 - wob), 1);
        s.material.opacity = op;
        s.material.rotation += dt * 0.4;
      } else {
        var sz2 = u.s0 + (u.s1 - u.s0) * Math.sqrt(a);
        s.scale.set(sz2, sz2, 1);
        s.material.opacity = o.opacity * Math.min(1, a * 6) * Math.pow(1 - a, 1.4);
        s.material.rotation += dt * 0.5 * (u.ph > Math.PI ? 1 : -1);
      }
    }
  };

  // smoke rings (torus meshes in particle space)
  var ringGeo = null, _ax = new THREE.Vector3(), _zAxis = new THREE.Vector3(0, 0, 1);
  function Rings(space, n) {
    ringGeo = ringGeo || new THREE.TorusGeometry(1, 0.28, 6, 20);
    this.list = []; this.next = 0;
    for (var i = 0; i < n; i++) {
      var m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xc8c8c8, transparent: true, opacity: 0, depthWrite: false, fog: true }));
      m.visible = false; m.userData = { age: 0, life: 3.2, alive: false, ws: 0.25, tilt: 0 }; space.add(m); this.list.push(m);
    }
  }
  Rings.prototype.emit = function (pos, ws, dir) {
    var m = this.list[this.next], u = m.userData; this.next = (this.next + 1) % this.list.length;
    m.position.copy(pos); u.age = 0; u.alive = true; u.ws = ws; m.visible = true;
    u.vx = dir.x * 0.06 / ws; u.vz = dir.z * 0.06 / ws;
    _ax.set(dir.x * 0.7 + (Math.random() - 0.5) * 0.3, 0.75, dir.z * 0.7 + (Math.random() - 0.5) * 0.3).normalize();
    m.quaternion.setFromUnitVectors(_zAxis, _ax);
  };
  Rings.prototype.step = function (dt) {
    for (var i = 0; i < this.list.length; i++) {
      var m = this.list[i], u = m.userData;
      if (!u.alive) continue;
      u.age += dt; var a = u.age / u.life;
      if (a >= 1) { u.alive = false; m.visible = false; continue; }
      m.position.y += 0.07 / u.ws * dt * (1 - a * 0.5);
      m.position.x += u.vx * dt; m.position.z += u.vz * dt; u.vx *= 1 - dt; u.vz *= 1 - dt;
      var r = (0.018 + 0.05 * Math.sqrt(a)) / u.ws;
      m.scale.set(r, r * (0.92 + 0.08 * Math.sin(u.age * 5)), r);
      m.material.opacity = 0.42 * Math.min(1, a * 5) * Math.pow(1 - a, 1.2);
    }
  };

  // ember with gentle pulse plus periodic "draw" (brightens, then a bigger puff)
  function Ember(mats, base, amp) { this.mats = mats; this.base = base; this.amp = amp; this.draw = 0; this.nextDraw = 1 + Math.random() * 2; }
  Ember.prototype.step = function (dt, t) {
    this.nextDraw -= dt; var puffed = false;
    if (this.nextDraw <= 0) { this.draw = 1; this.nextDraw = 2.6 + Math.random() * 2.2; puffed = true; }
    this.draw = Math.max(0, this.draw - dt * 1.4);
    var I = this.base + this.amp * (0.5 + 0.5 * Math.sin(t * 2.3)) + this.draw * 1.6 + Math.sin(t * 17.3) * 0.06;
    for (var i = 0; i < this.mats.length; i++) this.mats[i].emissiveIntensity = I;
    return puffed;
  };

  function wsOf(ctx) { var w = ctx && ctx.worldScale; return w > 0.01 ? w : 0.25; }

  // generic updater: smoke from a marker, optional ember, optional rings
  function attachSmoke(root, cfg) {
    var sp = makeSpace(root), pool = new Pool(sp.space, cfg.n, cfg.kind || 'smoke', cfg.pool);
    var rings = cfg.rings ? new Rings(sp.space, cfg.rings) : null;
    var acc = 0, ringT = 1.5, p = new THREE.Vector3(), dir = new THREE.Vector3();
    root.userData.update = function (dt, t, ctx) {
      dt = Math.min(Math.max(dt || 0, 0), 0.1);
      var ws = wsOf(ctx);
      sp.sync();
      var puffed = cfg.ember ? cfg.ember.step(dt, t) : false;
      sp.toSpace(cfg.at, p);
      acc += dt * cfg.rate;
      while (acc >= 1) { acc -= 1; pool.emit(p, ws, 1); }
      if (puffed && cfg.puff) for (var i = 0; i < cfg.puff; i++) pool.emit(p, ws, 1.4);
      if (cfg.burst) {                                   // bubbles: occasional bursts
        cfg._b = (cfg._b == null ? 0.3 : cfg._b) - dt;
        if (cfg._b <= 0) { cfg._b = cfg.burst[0] + Math.random() * cfg.burst[1]; var k = 2 + (Math.random() * 3 | 0); for (var b = 0; b < k; b++) pool.emit(p, ws, 0.6 + Math.random() * 0.8); }
      }
      if (rings) {
        ringT -= dt;
        if (ringT <= 0) {
          ringT = 2.2 + Math.random() * 2.5;
          sp.toSpace(cfg.ringAt || cfg.at, p);
          dir.set(0, 0, 1).applyQuaternion(root.getWorldQuaternion(_q)); dir.y = 0;
          if (dir.lengthSq() > 1e-6) dir.normalize();
          rings.emit(p, ws, dir);
        }
        rings.step(dt);
      }
      pool.step(dt, t);
    };
    root.userData.prewarm = function (sec, ctx) { for (var x = 0; x < sec; x += 1 / 30) root.userData.update(1 / 30, x, ctx); };
    return root;
  }

  // ---------- items ----------
  W.register('smoke', 'cigarillo', function (opts) {
    var root = new THREE.Group(), m = mount(root, 0.07, 14, 12);
    var body = std(0xb89070, 0.75, { map: leafTex() });
    m.add(rod(0.021, 0.021, 0, 0.4, 12, body));
    m.add(rod(0.023, 0.023, 0.02, 0.05, 12, std(0x3a2010, 0.7)));            // darker plastic-ish tip
    m.add(rod(0.0205, 0.019, 0.4, 0.425, 12, std(0x8a8580, 1)));             // ash
    var em = emberMat(), tip = rod(0.019, 0.012, 0.425, 0.433, 12, em); m.add(tip);
    var at = marker(m, 0, 0, 0.44);
    return attachSmoke(root, { n: nq(opts, 28, 14), rate: 9, at: at, ember: new Ember([em], 0.9, 0.5), puff: 2,
      pool: { life: 2.6, rise: 0.09, spread: 0.008, jitter: 0.003, size0: 0.008, size1: 0.04, opacity: 0.4, curl: 0.012, curlF: 2.2 } });
  });

  W.register('smoke', 'cigar', function (opts) {
    var root = new THREE.Group(), m = mount(root, 0.06, 12, 10);
    var body = std(0xffe0c0, 0.7, { map: leafTex() });
    m.add(rod(0.048, 0.055, 0, 0.5, 18, body));
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.048, 16, 8, 0, TAU, Math.PI / 2, Math.PI / 2), body);
    cap.rotation.x = -Math.PI / 2; cap.scale.set(1, 1, 0.6); m.add(cap);            // rounded mouth end (points -Z)
    var band = std(0xffffff, 0.35, { map: bandTex(false), metalness: 0.1 });
    m.add(rod(0.052, 0.053, 0.1, 0.17, 18, band));
    m.add(rod(0.0555, 0.054, 0.5, 0.53, 18, std(0x8f8a84, 1)));               // ash ring
    var em = emberMat(), tip = rod(0.054, 0.04, 0.53, 0.542, 18, em); m.add(tip);
    var at = marker(m, 0, 0.005, 0.55);
    return attachSmoke(root, { n: nq(opts, 34, 18), rate: 7, at: at, ember: new Ember([em], 1.0, 0.7), puff: 4,
      pool: { life: 2.8, rise: 0.08, spread: 0.02, jitter: 0.008, size0: 0.012, size1: 0.07, opacity: 0.4, curl: 0.014, curlF: 1.6 } });
  });

  function lathe(pts, seg) { return new THREE.LatheGeometry(pts.map(function (p) { return new THREE.Vector2(p[0], p[1]); }), seg); }
  function tube(pts, r, seg, mat) {
    var c = new THREE.CatmullRomCurve3(pts.map(function (p) { return new THREE.Vector3(p[0], p[1], p[2]); }));
    return new THREE.Mesh(new THREE.TubeGeometry(c, seg, r, 10, false), mat);
  }
  // bowl with axis = local +Y of a group that stays upright w.r.t. the mount (counter the pitch)
  function bowl(m, pos, pitchDeg, profile, mat, emberY, emberR) {
    var g = new THREE.Group(); g.position.set(pos[0], pos[1], pos[2]); g.rotation.x = -pitchDeg * Math.PI / 180; m.add(g);
    var b = new THREE.Mesh(lathe(profile, 18), mat); g.add(b);
    var em = null;
    if (emberY != null) {
      em = emberMat();
      var d = new THREE.Mesh(new THREE.CircleGeometry(emberR, 16), em); d.rotation.x = -Math.PI / 2; d.position.y = emberY; g.add(d);
    }
    return { g: g, ember: em };
  }

  W.register('smoke', 'pipe', function (opts) {
    var root = new THREE.Group(), pitch = 8, m = mount(root, 0.07, 14, pitch);
    var briar = std(0x6a3418, 0.35), vulc = std(0x111111, 0.3);
    m.add(tube([[0, 0, -0.02], [0, 0, 0.06], [0, -0.003, 0.13]], 0.017, 6, vulc));            // mouthpiece
    m.add(rod(0.021, 0.021, 0.125, 0.14, 12, std(0xd8c070, 0.3, { metalness: 0.8 })));     // brass band
    m.add(tube([[0, -0.003, 0.135], [0, -0.012, 0.22], [0, -0.05, 0.29], [0, -0.1, 0.33]], 0.024, 12, briar));
    var B = bowl(m, [0, -0.13, 0.385], pitch,
      [[0, -0.09], [0.045, -0.088], [0.068, -0.065], [0.078, -0.02], [0.078, 0.04], [0.073, 0.085], [0.066, 0.092], [0.052, 0.088], [0.05, 0.02], [0.038, -0.045], [0, -0.05]],
      briar, 0.07, 0.051);
    var at = marker(B.g, 0, 0.1, 0);
    return attachSmoke(root, { n: nq(opts, 30, 16), rate: 6, at: at, ember: new Ember([B.ember], 0.8, 0.6), puff: 3,
      pool: { life: 3.0, rise: 0.07, spread: 0.012, jitter: 0.01, size0: 0.012, size1: 0.065, opacity: 0.38, curl: 0.022, curlF: 1.3 } });
  });

  W.register('smoke', 'bubble', function (opts) {
    var root = new THREE.Group(), pitch = 6, m = mount(root, 0.05, 10, pitch);
    var stem = std(0xf2c230, 0.4), bowlM = std(0xd8282e, 0.35);
    m.add(rod(0.02, 0.022, -0.02, 0.3, 12, stem));
    m.add(rod(0.024, 0.024, 0.0, 0.03, 12, std(0x2a64d0, 0.4)));
    var B = bowl(m, [0, 0.0, 0.36], pitch,
      [[0, -0.06], [0.05, -0.058], [0.075, -0.035], [0.085, 0.02], [0.095, 0.06], [0.1, 0.075], [0.088, 0.078], [0.08, 0.06], [0.07, 0.0], [0, -0.03]],
      bowlM, null);
    m.add(rod(0.022, 0.022, 0.29, 0.31, 12, bowlM));
    var film = new THREE.Mesh(new THREE.CircleGeometry(0.084, 20),
      new THREE.MeshBasicMaterial({ map: bubbleTex(), transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide }));
    film.rotation.x = -Math.PI / 2; film.position.y = 0.072; B.g.add(film);
    var at = marker(B.g, 0, 0.12, 0);
    var root2 = attachSmoke(root, { n: nq(opts, 14, 8), kind: 'bubble', rate: 0.6, at: at, burst: [1.0, 1.6],
      pool: { life: 3.2, rise: 0.05, spread: 0.07, push: { x: 0.03, z: 0.04 }, jitter: 0.02, size0: 0.055, size1: 0.055, opacity: 1, curl: 0.025, curlF: 1.8, popAt: 0.9, color: 0xffffff } });
    var up = root2.userData.update;
    root2.userData.update = function (dt, t, ctx) { film.material.rotation = t * 0.3; up(dt, t, ctx); };
    return root2;
  });

  W.register('smoke', 'churchwarden', function (opts) {
    var root = new THREE.Group(), pitch = 4, m = mount(root, 0.07, 20, pitch);
    var wood = std(0x3b2414, 0.4), dark = std(0x141010, 0.3);
    m.add(tube([[0, 0, -0.02], [0, 0, 0.08]], 0.012, 2, dark));
    m.add(tube([[0, 0, 0.07], [0, -0.04, 0.35], [0, -0.13, 0.68], [0, -0.2, 0.95], [0, -0.21, 1.08], [0, -0.17, 1.16]], 0.0135, 40, wood));
    m.add(rod(0.017, 0.017, 0.075, 0.1, 12, std(0xc9a640, 0.3, { metalness: 0.85 })));
    var B = bowl(m, [0, -0.1, 1.2], pitch,
      [[0, -0.08], [0.035, -0.078], [0.055, -0.05], [0.062, 0.0], [0.06, 0.06], [0.054, 0.075], [0.042, 0.072], [0.04, 0.0], [0.028, -0.04], [0, -0.045]],
      wood, 0.06, 0.04);
    var at = marker(B.g, 0, 0.09, 0);
    return attachSmoke(root, { n: nq(opts, 34, 18), rate: 7, at: at, ember: new Ember([B.ember], 0.8, 0.6), puff: 4,
      pool: { life: 3.4, rise: 0.065, spread: 0.01, jitter: 0.008, size0: 0.01, size1: 0.075, opacity: 0.4, curl: 0.03, curlF: 1.1 } });
  });

  W.register('smoke', 'havana', function (opts) {
    var root = new THREE.Group(), m = mount(root, 0.06, 13, 13);
    var body = std(0xf0d0b0, 0.65, { map: leafTex() });
    m.add(rod(0.072, 0.085, 0, 0.78, 22, body));
    var cap = new THREE.Mesh(new THREE.SphereGeometry(0.072, 18, 8, 0, TAU, Math.PI / 2, Math.PI / 2), body);
    cap.rotation.x = -Math.PI / 2; cap.scale.set(1, 1, 0.6); m.add(cap);
    var gold = std(0xffffff, 0.22, { map: bandTex(true), metalness: 0.75 });
    m.add(rod(0.079, 0.081, 0.12, 0.24, 22, gold));
    m.add(rod(0.081, 0.083, 0.115, 0.125, 22, std(0xe8c040, 0.2, { metalness: 0.9 })));
    m.add(rod(0.083, 0.084, 0.235, 0.245, 22, std(0xe8c040, 0.2, { metalness: 0.9 })));
    m.add(rod(0.086, 0.083, 0.78, 0.83, 22, std(0x96918a, 1)));                 // ash
    var em = emberMat(), tip = rod(0.083, 0.06, 0.83, 0.845, 22, em); m.add(tip);
    var at = marker(m, 0, 0.01, 0.86), ringAt = marker(m, 0, 0.03, 0.9);
    return attachSmoke(root, { n: nq(opts, 40, 20), rate: 8, at: at, ember: new Ember([em], 1.2, 0.8), puff: 5, rings: nq(opts, 4, 2), ringAt: ringAt,
      pool: { life: 3.0, rise: 0.08, spread: 0.025, jitter: 0.012, size0: 0.016, size1: 0.09, opacity: 0.4, curl: 0.016, curlF: 1.4 } });
  });
})();
