/* Dual Cue 8 Ball — visual effects: particle bursts, the glowing aim guide and the minimap. */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {}), CFG = DC.CFG;

  // ------------------------------------------------------------------ particles (one draw call)
  function createParticles(scene, max) {
    max = max || 600;
    var pos = new Float32Array(max * 3), col = new Float32Array(max * 4), size = new Float32Array(max);
    var vel = new Float32Array(max * 3), life = new Float32Array(max), ttl = new Float32Array(max), grav = new Float32Array(max), base = new Float32Array(max * 4);
    var geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(col, 4));
    geo.setAttribute('psize', new THREE.BufferAttribute(size, 1));
    var mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uScale: { value: 600 } },
      vertexShader: 'attribute vec4 pcolor; attribute float psize; uniform float uScale; varying vec4 vC;' +
        'void main(){ vC = pcolor; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = psize * uScale / max(0.05, -mv.z); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'varying vec4 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float a = smoothstep(0.5, 0.05, length(d)); gl_FragColor = vec4(vC.rgb * a * vC.a, 1.0); }'
    });
    var points = new THREE.Points(geo, mat); points.frustumCulled = false; points.renderOrder = 20; scene.add(points);
    var cursor = 0, alive = 0;
    function emit(o) {
      var n = o.n || 10, c = o.color || [1, 1, 1], sp = o.speed || 1, up = o.up || 0;
      for (var k = 0; k < n; k++) {
        var i = cursor; cursor = (cursor + 1) % max;
        var a = Math.random() * 6.2832, e = (Math.random() - 0.5) * (o.spread == null ? 1 : o.spread), s = sp * (0.35 + Math.random() * 0.65);
        pos[i * 3] = o.x + (Math.random() - 0.5) * (o.jitter || 0); pos[i * 3 + 1] = o.y; pos[i * 3 + 2] = o.z + (Math.random() - 0.5) * (o.jitter || 0);
        if (o.sphere) { e = Math.asin(Math.random() * 2 - 1); s = sp * (o.shell ? 0.85 + Math.random() * 0.15 : 0.35 + Math.random() * 0.65); }
        vel[i * 3] = Math.cos(a) * s * Math.cos(e) + (o.vx || 0); vel[i * 3 + 1] = up * (0.5 + Math.random() * 0.5) + Math.sin(e) * s * (o.sphere ? 1 : 0.5) + (o.vy || 0); vel[i * 3 + 2] = Math.sin(a) * s * Math.cos(e) + (o.vz || 0);
        ttl[i] = life[i] = (o.life || 0.5) * (0.6 + Math.random() * 0.4); grav[i] = o.gravity == null ? 2 : o.gravity;
        size[i] = (o.size || 0.012) * (0.6 + Math.random() * 0.8);
        var v = 0.75 + Math.random() * 0.5;
        base[i * 4] = c[0] * v; base[i * 4 + 1] = c[1] * v; base[i * 4 + 2] = c[2] * v; base[i * 4 + 3] = o.alpha == null ? 1 : o.alpha;
      }
      alive = max;
    }
    function update(dt) {
      if (!alive) return;
      var any = 0;
      for (var i = 0; i < max; i++) {
        if (life[i] <= 0) { col[i * 4 + 3] = 0; continue; }
        life[i] -= dt; any++;
        vel[i * 3 + 1] -= grav[i] * dt;
        var dr = Math.exp(-1.5 * dt); vel[i * 3] *= dr; vel[i * 3 + 2] *= dr;
        pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
        var f = Math.max(0, life[i] / ttl[i]);
        col[i * 4] = base[i * 4]; col[i * 4 + 1] = base[i * 4 + 1]; col[i * 4 + 2] = base[i * 4 + 2]; col[i * 4 + 3] = base[i * 4 + 3] * f * f;
      }
      alive = any;
      geo.attributes.position.needsUpdate = true; geo.attributes.pcolor.needsUpdate = true; geo.attributes.psize.needsUpdate = true;
    }
    return { emit: emit, update: update, points: points, setScale: function (h, fovDeg) { mat.uniforms.uScale.value = h / (2 * Math.tan(fovDeg * Math.PI / 360)); } };
  }

  // ------------------------------------------------------------------ aim guide
  function dashTexture() {
    var c = document.createElement('canvas'); c.width = 64; c.height = 16;
    var g = c.getContext('2d'); var gr = g.createLinearGradient(0, 0, 0, 16);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(6, 0, 40, 16);
    var t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
    return t;
  }
  function createGuide(scene) {
    var group = new THREE.Group(); group.renderOrder = 10; scene.add(group);
    var plane = new THREE.PlaneGeometry(1, 1); plane.rotateX(-Math.PI / 2);
    var y = CFG.SURFACE_Y + 0.0015, baseTex = dashTexture();
    function ribbon() {
      var tex = baseTex.clone(); tex.needsUpdate = true;
      var m = new THREE.Mesh(plane, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
      m.visible = false; group.add(m); return m;
    }
    var main = ribbon(), tgt = ribbon(), defl = ribbon();
    var ring = new THREE.Mesh(new THREE.RingGeometry(CFG.R * 0.80, CFG.R, 48).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    ring.visible = false; group.add(ring);
    function place(m, x0, z0, x1, z1, w, c, k) {
      var dx = x1 - x0, dz = z1 - z0, len = Math.hypot(dx, dz);
      if (len < 0.01) { m.visible = false; return; }
      m.visible = true; m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2); m.scale.set(len, 1, w); m.rotation.y = -Math.atan2(dz, dx);
      m.material.map.repeat.x = len / 0.055; m.material.color.setRGB(c[0] * k, c[1] * k, c[2] * k);
    }
    return {
      group: group,
      /* s = null to hide, or { x, z (cue ball), hit: raycast result, color:[r,g,b] for the target line, power 0..1 } */
      set: function (s, time) {
        if (!s || (!s.hit && !s.stub)) { main.visible = tgt.visible = defl.visible = ring.visible = false; return; }
        var R = CFG.R, k = 1.0 + 0.7 * (s.power || 0), h = s.hit || s.stub, dx = h.x - s.x, dz = h.z - s.z, d = Math.hypot(dx, dz) || 1;
        place(main, s.x + dx / d * R, s.z + dz / d * R, h.x, h.z, 0.008, [1, 1, 1], s.stub ? k * 0.7 : k);
        main.material.map.offset.x = -time * 1.6;
        if (s.stub) { tgt.visible = defl.visible = ring.visible = false; return; }   // nothing within reach: just a short stub
        ring.visible = true; ring.position.set(h.x, y, h.z); ring.material.color.setRGB(1.1, 1.1, 1.1);
        var acc = s.acc == null ? 5 : s.acc;
        tgt.visible = defl.visible = false;
        if (h.kind === 'ball' && h.ball) {
          if (acc >= 4) {   // object-ball direction: only from accuracy 4, short (0.15 .. 0.30 m)
            var tl = 0.05 + 0.025 * acc;
            place(tgt, h.ball.x, h.ball.z, h.ball.x + h.targetDirX * tl, h.ball.z + h.targetDirZ * tl, 0.01, s.color, 1.3);
            tgt.material.map.offset.x = -time * 2.2;
          } else ring.material.color.setRGB(s.color[0] * 0.8, s.color[1] * 0.8, s.color[2] * 0.8);   // low accuracy: only the ring shows legal/illegal
          if (acc >= 7) place(defl, h.x, h.z, h.x + h.cueDirX * 0.12, h.z + h.cueDirZ * 0.12, 0.006, [1, 1, 1], 0.6);   // cue-ball path after contact
        } else if (h.kind === 'cushion' && acc >= 7) place(defl, h.x, h.z, h.x + h.cueDirX * 0.15, h.z + h.cueDirZ * 0.15, 0.006, [1, 1, 1], 0.6);
      }
    };
  }

  // ------------------------------------------------------------------ minimap
  var COL = { red: '#' + ('00000' + CFG.COLORS.red.toString(16)).slice(-6), yellow: '#' + ('00000' + CFG.COLORS.yellow.toString(16)).slice(-6), eight: '#111', cue1: '#fff', cue2: '#fff' };
  function drawMinimap(ctx, s) {
    var W = ctx.canvas.width, H = ctx.canvas.height, hx = CFG.OUTER_HALF_X, hz = CFG.OUTER_HALF_Z;
    var k = Math.min((W - 12) / (2 * hx), (H - 12) / (2 * hz));
    function X(x) { return W / 2 + x * k; } function Z(z) { return H / 2 + z * k; }
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#3a2416'; rr(ctx, X(-hx), Z(-hz), 2 * hx * k, 2 * hz * k, 7); ctx.fill();
    ctx.fillStyle = '#' + ('00000' + CFG.COLORS.felt.toString(16)).slice(-6); ctx.fillRect(X(-CFG.L / 2), Z(-CFG.W / 2), CFG.L * k, CFG.W * k);
    CFG.geometry.pockets.forEach(function (p) {
      ctx.beginPath(); ctx.arc(X(p.x), Z(p.z), p.r * k * 0.9, 0, 6.2832); ctx.fillStyle = '#050505'; ctx.fill();
      for (var pl = 0; pl < 2; pl++) if (s.finalPocket[pl] === p.index) {
        ctx.lineWidth = 3; ctx.strokeStyle = pl === 0 ? '#ff3b47' : '#ffc928';
        ctx.beginPath(); ctx.arc(X(p.x), Z(p.z), p.r * k * 0.9 + 3 + pl * 3.5, 0, 6.2832); ctx.stroke();
      }
    });
    if (s.aim) {
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.moveTo(X(s.aim.x), Z(s.aim.z)); ctx.lineTo(X(s.aim.x2), Z(s.aim.z2)); ctx.stroke(); ctx.setLineDash([]);
    }
    var r = Math.max(2.6, CFG.R * k);
    s.balls.forEach(function (b) {
      if (!b.active) return;
      ctx.beginPath(); ctx.arc(X(b.x), Z(b.z), r, 0, 6.2832); ctx.fillStyle = COL[b.type]; ctx.fill();
      if (b.type === 'eight') { ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(X(b.x), Z(b.z), r * 0.45, 0, 6.2832); ctx.fill(); }
      if (b.type === 'cue1' || b.type === 'cue2') {
        ctx.lineWidth = 2; ctx.strokeStyle = b.type === 'cue1' ? '#ff3b47' : '#ffc928';
        ctx.beginPath(); ctx.arc(X(b.x), Z(b.z), r + 2, 0, 6.2832); ctx.stroke();
      }
    });
  }
  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }


  // ------------------------------------------------------------------ shop cosmetics: whack effects + victory celebrations
  /* Local-only eye candy (never sent over the network). Everything is pooled and built once; nothing casts shadows.
   * hooks: { head(v), body(v): opponent head / pelvis world position (false if none), sound(name, x, z),
   *          flash(k, [r,g,b]), shake(k), light([r,g,b], x, y, z, k), dim(k) }
   * api: whack(id, hitPoint, dur) · win(id, spotPoint) · update(dt) · clear() · dimLevel() */
  function createCosmetics(scene, camera, hooks) {
    var V3 = THREE.Vector3, PI = Math.PI, TAU = PI * 2, SY = CFG.SURFACE_Y;
    var root = new THREE.Group(); root.name = 'cosmetics'; scene.add(root);
    var sparks = createParticles(root, 900);
    var tA = new V3(), tB = new V3(), tC = new V3(), dummy = new THREE.Object3D();
    function rnd(a, b) { return a + (b - a) * Math.random(); }
    function canvasTex(w, h, draw) {
      var c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
      var t = new THREE.CanvasTexture(c); t.encoding = THREE.sRGBEncoding; return t;
    }

    // ---- textures (drawn once) ----
    var texFeather = canvasTex(64, 128, function (g, w, h) {
      g.translate(w / 2, h / 2); g.fillStyle = '#fff';
      g.beginPath(); g.moveTo(0, -60); g.bezierCurveTo(30, -40, 26, 30, 2, 58); g.lineTo(-2, 58); g.bezierCurveTo(-26, 30, -30, -40, 0, -60); g.fill();
      g.strokeStyle = 'rgba(190,190,200,1)'; g.lineWidth = 3; g.beginPath(); g.moveTo(0, -54); g.lineTo(0, 62); g.stroke();
      g.strokeStyle = 'rgba(215,215,225,1)'; g.lineWidth = 1.5;
      for (var i = -40; i < 45; i += 9) { g.beginPath(); g.moveTo(0, i); g.lineTo(-18, i - 10); g.moveTo(0, i + 4); g.lineTo(18, i - 6); g.stroke(); }
    });
    var texConfetti = canvasTex(8, 8, function (g) { g.fillStyle = '#fff'; g.fillRect(0, 0, 8, 8); });
    var texStar = canvasTex(128, 128, function (g) {
      g.translate(64, 66); g.beginPath();
      for (var i = 0; i < 10; i++) { var a = -PI / 2 + i * PI / 5, r = i % 2 ? 23 : 54; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      g.closePath(); g.lineJoin = 'round'; g.fillStyle = '#fff'; g.fill(); g.lineWidth = 7; g.strokeStyle = '#222'; g.stroke();
      g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.ellipse(-10, -14, 6, 10, -0.5, 0, TAU); g.fill();
    });
    function birdTex(flip) {
      return canvasTex(128, 128, function (g) {
        g.translate(64, 64); if (flip) g.scale(-1, 1); g.lineWidth = 5; g.strokeStyle = '#1b2a44'; g.lineJoin = 'round';
        g.fillStyle = '#ffb020'; g.beginPath(); g.moveTo(28, -10); g.lineTo(54, -2); g.lineTo(28, 6); g.closePath(); g.fill(); g.stroke();           // beak
        g.fillStyle = '#3f9cff'; g.beginPath(); g.moveTo(-30, 0); g.lineTo(-58, -18); g.lineTo(-52, 10); g.closePath(); g.fill(); g.stroke();        // tail
        g.beginPath(); g.ellipse(0, 0, 36, 30, 0, 0, TAU); g.fill(); g.stroke();                                                                      // body
        g.fillStyle = '#bfe2ff'; g.beginPath(); g.ellipse(4, 12, 20, 13, 0, 0, TAU); g.fill();                                                         // belly
        g.fillStyle = '#2a78d6'; g.beginPath(); g.moveTo(-14, -4); g.quadraticCurveTo(-6, -44, 12, -30); g.quadraticCurveTo(4, -8, -14, -4); g.fill(); g.stroke();  // wing
        g.fillStyle = '#fff'; g.beginPath(); g.arc(16, -10, 9, 0, TAU); g.fill(); g.stroke();
        g.fillStyle = '#111'; g.beginPath(); g.arc(18, -10, 4, 0, TAU); g.fill();
      });
    }
    var texBirdR = birdTex(false), texBirdL = birdTex(true);
    var texBonk = canvasTex(512, 512, function (g) {
      g.translate(256, 256); g.lineCap = 'round';
      for (var i = 0; i < 26; i++) {                     // speed lines
        var a = i / 26 * TAU + rnd(-0.06, 0.06), r0 = rnd(178, 200), r1 = rnd(225, 250);
        g.strokeStyle = '#111'; g.lineWidth = rnd(4, 9); g.beginPath(); g.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); g.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); g.stroke();
      }
      function burst(rA, rB, n, fill, stroke, lw) {
        g.beginPath();
        for (var i = 0; i < n * 2; i++) { var a = i * PI / n + 0.1, r = (i % 2 ? rB : rA) * (0.92 + 0.08 * Math.sin(i * 2.7)); g.lineTo(Math.cos(a) * r, Math.sin(a) * r * 0.82); }
        g.closePath(); g.lineJoin = 'miter'; g.fillStyle = fill; g.fill(); if (stroke) { g.lineWidth = lw; g.strokeStyle = stroke; g.stroke(); }
      }
      burst(205, 140, 13, '#ff3b2f', '#111', 10);
      burst(165, 118, 13, '#ffe14a', null, 0);
      g.rotate(-0.14); g.font = 'italic 900 112px Impact, "Arial Black", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineJoin = 'round'; g.lineWidth = 22; g.strokeStyle = '#111'; g.strokeText('BONK!', 0, 6);
      g.fillStyle = '#fff'; g.fillText('BONK!', 0, 6); g.fillStyle = '#ff3b2f'; g.fillText('BONK!', -4, 2);
    });
    var texCloud = canvasTex(256, 128, function (g) {
      g.fillStyle = '#5b6170'; g.strokeStyle = '#2b2e36'; g.lineWidth = 6;
      g.beginPath(); [[70, 78, 38], [118, 56, 48], [170, 70, 40], [200, 86, 28], [44, 92, 24]].forEach(function (c) { g.moveTo(c[0] + c[2], c[1]); g.arc(c[0], c[1], c[2], 0, TAU); });
      g.fill(); g.fillStyle = '#6e7586'; g.beginPath(); g.ellipse(112, 48, 30, 16, 0, 0, TAU); g.fill();
    });
    var texGlow = canvasTex(128, 128, function (g) {
      var gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
    });

    // ---- cards: tumbling textured quads, one instanced draw call per kind ----
    function cards(tex, max) {
      var mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide }), max);
      mesh.frustumCulled = false; mesh.visible = false; root.add(mesh);
      var col = new THREE.Color(1, 1, 1), i;
      for (i = 0; i < max; i++) mesh.setColorAt(i, col);
      var P = new Float32Array(max * 3), V = new Float32Array(max * 3), R = new Float32Array(max * 3), S = new Float32Array(max * 3);
      var W = new Float32Array(max * 2), life = new Float32Array(max), ttl = new Float32Array(max), K = new Float32Array(max * 4), rest = new Uint8Array(max);
      var cur = 0, alive = 0, t = 0;
      function emit(o) {
        var i = cur; cur = (cur + 1) % max;
        P[i * 3] = o.x; P[i * 3 + 1] = o.y; P[i * 3 + 2] = o.z; V[i * 3] = o.vx; V[i * 3 + 1] = o.vy; V[i * 3 + 2] = o.vz;
        R[i * 3] = rnd(0, TAU); R[i * 3 + 1] = rnd(0, TAU); R[i * 3 + 2] = rnd(0, TAU);
        S[i * 3] = rnd(-1, 1) * o.spin; S[i * 3 + 1] = rnd(-1, 1) * o.spin; S[i * 3 + 2] = rnd(-1, 1) * o.spin;
        W[i * 2] = o.w; W[i * 2 + 1] = o.h; life[i] = ttl[i] = o.life; rest[i] = 0;
        K[i * 4] = o.grav; K[i * 4 + 1] = o.drag; K[i * 4 + 2] = o.flutter || 0; K[i * 4 + 3] = rnd(0, TAU);
        mesh.setColorAt(i, o.color || col); mesh.instanceColor.needsUpdate = true;
        alive = max; mesh.visible = true;
      }
      function update(dt) {
        if (!alive) return;
        t += dt; var any = 0, i, j;
        for (i = 0; i < max; i++) {
          if (life[i] <= 0) { dummy.scale.set(0, 0, 0); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix); continue; }
          life[i] -= dt; any++; j = i * 3;
          if (!rest[i]) {
            var dr = Math.exp(-K[i * 4 + 1] * dt), fl = K[i * 4 + 2], ph = K[i * 4 + 3];
            V[j + 1] -= K[i * 4] * dt; V[j] *= dr; V[j + 1] *= dr; V[j + 2] *= dr;
            P[j] += (V[j] + fl * Math.cos(t * 3.1 + ph)) * dt; P[j + 1] += V[j + 1] * dt; P[j + 2] += (V[j + 2] + fl * Math.sin(t * 2.3 + ph)) * dt;
            R[j] += S[j] * dt; R[j + 1] += S[j + 1] * dt; R[j + 2] += S[j + 2] * dt;
            var onTable = Math.abs(P[j]) < CFG.L / 2 && Math.abs(P[j + 2]) < CFG.W / 2, ground = onTable ? SY + 0.0015 : (Math.abs(P[j]) < CFG.OUTER_HALF_X && Math.abs(P[j + 2]) < CFG.OUTER_HALF_Z ? -9 : 0.003);
            if (V[j + 1] < 0 && P[j + 1] < ground) { P[j + 1] = ground; rest[i] = 1; R[j] = -PI / 2; R[j + 1] = 0; }
          }
          var k = Math.min(1, life[i] / 0.5);
          dummy.position.set(P[j], P[j + 1], P[j + 2]); dummy.rotation.set(R[j], R[j + 1], R[j + 2]); dummy.scale.set(W[i * 2] * k, W[i * 2 + 1] * k, 1);
          dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
        }
        mesh.instanceMatrix.needsUpdate = true;
        alive = any; if (!any) mesh.visible = false;
      }
      function clear() { life.fill(0); alive = 0; mesh.visible = false; }
      return { emit: emit, update: update, clear: clear };
    }
    var feathers = cards(texFeather, 70), confetti = cards(texConfetti, 520);

    // ---- sprites ----
    function sprite(tex, color, opts) {
      opts = opts || {};
      var s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, color: color || 0xffffff, transparent: true, depthWrite: false, depthTest: opts.depthTest !== false, toneMapped: false,
        blending: opts.add ? THREE.AdditiveBlending : THREE.NormalBlending }));
      s.visible = false; s.renderOrder = opts.order || 16; root.add(s); return s;
    }
    var STAR_COLS = [0xffe14a, 0xff5bd0, 0x5be1ff, 0x9dff5b, 0xff8a2a, 0xffffff];
    var orbStars = STAR_COLS.map(function (c) { return sprite(texStar, c); });
    var birdMatL = new THREE.SpriteMaterial({ map: texBirdL, transparent: true, depthWrite: false, toneMapped: false });
    var birds = [0, 1, 2].map(function () { return sprite(texBirdR); }), birdMatR = birds[0].material;
    birds.forEach(function (b) { b.material = birdMatR; });
    var bonk = sprite(texBonk, 0xffffff, { depthTest: false, order: 30 });
    var cloud = sprite(texCloud, 0xffffff);
    var pool = new THREE.Mesh(new THREE.CircleGeometry(1, 40).rotateX(-PI / 2), new THREE.MeshBasicMaterial({ map: texGlow, color: 0xffc95a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    pool.visible = false; pool.renderOrder = 12; root.add(pool);

    // ---- shock rings (gong) ----
    var ringMat = new THREE.MeshBasicMaterial({ color: 0xffb340, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
    var rings = [0, 1, 2, 3].map(function () { var m = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), ringMat.clone()); m.visible = false; m.renderOrder = 17; root.add(m); return m; });

    // ---- lightning arcs (one line-segments draw call) ----
    var ARC_SEG = 9, ARCS = 8, arcPos = new Float32Array(ARCS * ARC_SEG * 6), arcGeo = new THREE.BufferGeometry();
    arcGeo.setAttribute('position', new THREE.BufferAttribute(arcPos, 3)); arcGeo.setDrawRange(0, 0);
    var arcLines = new THREE.LineSegments(arcGeo, new THREE.LineBasicMaterial({ color: 0xcfe6ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    arcLines.frustumCulled = false; arcLines.visible = false; arcLines.renderOrder = 18; root.add(arcLines);

    // ---- spotlight beam ----
    var beamMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color(1.0, 0.78, 0.35) }, uK: { value: 0 } },
      vertexShader: 'varying float vH; varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vH = uv.y; vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform vec3 uColor; uniform float uK; varying float vH; varying vec3 vN; varying vec3 vV; void main(){ float edge = pow(abs(dot(vN, vV)), 1.6); float a = uK * edge * (0.12 + 0.30 * (1.0 - vH)) * smoothstep(1.0, 0.85, vH); gl_FragColor = vec4(uColor * a, a); }'
    });
    var beam = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.5, 1, 40, 1, true), beamMat); beam.visible = false; beam.renderOrder = 13; root.add(beam);

    // ---- state ----
    var W = null, C = null;               // running whack effect / celebration
    var dimK = null;
    function head(v) { return hooks.head && hooks.head(v); }
    function body(v) { return hooks.body && hooks.body(v); }
    function snd(name, x, z) { if (hooks.sound) hooks.sound(name, x || 0, z || 0); }

    function whackFx(id, hit, dur) {
      W = { id: id, t: 0, dur: dur || CFG.DAZE_SECONDS, hit: hit.clone(), arcT: 0, ph: rnd(0, TAU) };
      var x = hit.x, y = hit.y, z = hit.z, i;
      if (id === 'chicken') {
        for (i = 0; i < 44; i++) {
          var a = rnd(0, TAU), e = rnd(-0.4, 1.2), s = rnd(1.0, 2.6);
          feathers.emit({ x: x + rnd(-0.05, 0.05), y: y + rnd(-0.05, 0.05), z: z + rnd(-0.05, 0.05), vx: Math.cos(a) * Math.cos(e) * s, vy: Math.sin(e) * s + 0.4, vz: Math.sin(a) * Math.cos(e) * s,
            w: rnd(0.035, 0.05), h: rnd(0.07, 0.1), life: rnd(2.2, 3.4), grav: 1.1, drag: 3.2, flutter: rnd(0.12, 0.3), spin: 4 });
        }
        sparks.emit({ x: x, y: y, z: z, n: 30, color: [0.7, 0.7, 0.7], speed: 0.9, up: 0.2, life: 0.35, size: 0.03, gravity: 0, sphere: true });
      } else if (id === 'comic') {
        bonk.visible = true;
        sparks.emit({ x: x, y: y, z: z, n: 24, color: [1.6, 1.3, 0.3], speed: 1.6, life: 0.4, size: 0.016, gravity: 1, sphere: true });
      } else if (id === 'gong') {
        hooks.shake && hooks.shake(1.2);
        sparks.emit({ x: x, y: y, z: z, n: 36, color: [1.6, 0.9, 0.25], speed: 1.8, life: 0.5, size: 0.014, gravity: 0.6, sphere: true, shell: true });
      } else if (id === 'lightning') {
        hooks.flash && hooks.flash(0.9, [0.4, 0.5, 0.85]); hooks.shake && hooks.shake(1.0);
        hooks.light && hooks.light([0.55, 0.7, 1.0], x, y + 0.2, z, 0.9);
        sparks.emit({ x: x, y: y, z: z, n: 60, color: [0.9, 1.2, 2.0], speed: 2.2, up: 0.4, life: 0.5, size: 0.012, gravity: 3, sphere: true });
      } else if (id === 'stars') {
        sparks.emit({ x: x, y: y, z: z, n: 30, color: [1.8, 1.5, 0.4], speed: 1.3, life: 0.5, size: 0.016, gravity: 0, sphere: true });
      }
    }

    function zigzag(o, a, b, n, amp) {     // jagged polyline a -> b into arcPos, returns new offset
      var px = a.x, py = a.y, pz = a.z;
      for (var i = 1; i <= n; i++) {
        var u = i / n, j = i === n ? 0 : amp * Math.sin(u * PI);
        var x = a.x + (b.x - a.x) * u + rnd(-j, j), y = a.y + (b.y - a.y) * u + rnd(-j, j), z = a.z + (b.z - a.z) * u + rnd(-j, j);
        arcPos[o++] = px; arcPos[o++] = py; arcPos[o++] = pz; arcPos[o++] = x; arcPos[o++] = y; arcPos[o++] = z;
        for (var q = 0; q < 3; q++) { var f = q / 3; sparks.emit({ x: px + (x - px) * f, y: py + (y - py) * f, z: pz + (z - pz) * f, n: 1, color: [0.45, 0.7, 1.8], speed: 0.03, life: 0.09, size: 0.028, gravity: 0 }); }
        px = x; py = y; pz = z;
      }
      return o;
    }
    function updateWhackFx(dt) {
      var w = W; if (!w) return;
      w.t += dt;
      var t = w.t, i, hp = head(tA) ? tA : tA.copy(w.hit);
      if (w.id === 'stars') {
        var k = Math.min(1, t / 0.15) * Math.min(1, (w.dur - t) / 0.3), hr = (hooks.headR && hooks.headR()) || 0.12, orb = Math.max(0.2, hr * 1.35), cr = tC.setFromMatrixColumn(camera.matrixWorld, 0);
        for (i = 0; i < orbStars.length; i++) {
          var a = t * 3.6 + i * TAU / orbStars.length, s = orbStars[i];
          s.visible = k > 0; s.position.set(hp.x + Math.cos(a) * orb, hp.y + hr + 0.1 + 0.03 * Math.sin(t * 7 + i), hp.z + Math.sin(a) * orb);
          s.scale.setScalar(Math.max(0.001, k) * (0.08 + 0.015 * Math.sin(t * 10 + i * 2)));
          s.material.rotation = t * 4 + i;
        }
        for (i = 0; i < birds.length; i++) {
          var b = birds[i], ab = -t * 2.6 + i * TAU / 3 + 0.5, hop = Math.abs(Math.sin(t * 9 + i * 1.3));
          b.visible = k > 0; b.position.set(hp.x + Math.cos(ab) * orb * 1.3, hp.y + hr + 0.17 + 0.03 * hop, hp.z + Math.sin(ab) * orb * 1.3);
          b.scale.set(0.13 * Math.max(0.001, k), 0.13 * Math.max(0.001, k) * (0.92 + 0.08 * hop), 1);
          b.material = (Math.sin(ab) * cr.x - Math.cos(ab) * cr.z) > 0 ? birdMatR : birdMatL;   // face the way it flies on screen
        }
        if (t >= w.dur) { orbStars.forEach(hide); birds.forEach(hide); W = null; }
      } else if (w.id === 'comic') {
        var u = t / 0.9, pop = t < 0.14 ? (t / 0.14) * 1.25 : 1.25 - 0.25 * Math.min(1, (t - 0.14) / 0.1), fade = 1 - Math.max(0, (u - 0.7) / 0.3);
        tB.copy(camera.position).sub(w.hit).normalize();
        bonk.position.copy(w.hit).addScaledVector(tB, 0.25); bonk.position.y += 0.06 + t * 0.08;
        bonk.scale.setScalar(0.46 * pop * (1 + 0.03 * Math.sin(t * 40) * (1 - u)));
        bonk.material.rotation = 0.08 * Math.sin(t * 22) * (1 - u); bonk.material.opacity = Math.max(0, fade);
        if (u >= 1) { hide(bonk); W = null; }
      } else if (w.id === 'gong') {
        for (i = 0; i < rings.length; i++) {
          var r = rings[i], tt = t - i * 0.14, uu = tt / 0.9;
          if (tt < 0 || uu >= 1) { r.visible = false; continue; }
          r.visible = true; var e = 1 - Math.pow(1 - uu, 3);
          if (i < 3) { r.position.copy(w.hit); r.quaternion.copy(camera.quaternion); r.scale.setScalar(0.08 + e * (0.9 + i * 0.25)); }
          else { if (!body(r.position)) r.position.copy(w.hit); r.position.y = 0.02; r.rotation.set(-PI / 2, 0, 0); r.scale.setScalar(0.15 + e * 1.6); }
          r.material.color.setRGB(1.6, 0.95, 0.35).multiplyScalar((1 - uu) * (1 - uu));
        }
        if (t >= 1.3) { rings.forEach(hide); W = null; }
      } else if (w.id === 'lightning') {
        w.arcT -= dt;
        var on = t < 1.1;
        if (on && w.arcT <= 0) {
          w.arcT = t < 0.2 ? 0.035 : 0.06;
          var o = 0, pv = body(tB) ? tB : tB.copy(hp).setY(hp.y - 0.5), n = t < 0.15 ? ARCS : 3 + (Math.random() * 4 | 0);
          for (i = 0; i < n; i++) {
            if (i === 0 && t < 0.15) { o = zigzag(o, tC.set(hp.x + rnd(-0.3, 0.3), Math.min(2.9, hp.y + 1.6), hp.z + rnd(-0.3, 0.3)), hp, ARC_SEG, 0.12); continue; }   // the bolt from above
            var ua = Math.random(), ub = Math.random(), A = new V3().lerpVectors(pv, hp, ua), B = new V3().lerpVectors(pv, hp, ub);
            A.x += rnd(-0.22, 0.22); A.z += rnd(-0.22, 0.22); B.x += rnd(-0.22, 0.22); B.z += rnd(-0.22, 0.22); B.y += rnd(-0.1, 0.2);
            o = zigzag(o, A, B, ARC_SEG, 0.05);
          }
          arcGeo.setDrawRange(0, o / 3); arcGeo.attributes.position.needsUpdate = true; arcLines.visible = true;
          if (Math.random() < 0.35) hooks.light && hooks.light([0.55, 0.7, 1.0], hp.x, hp.y, hp.z, 0.5);
        }
        arcLines.material.color.setRGB(0.8, 0.9, 1.0).multiplyScalar(on ? 1.5 + Math.random() : 0);
        if (!on) { arcLines.visible = false; W = null; }
      } else W = null;
    }

    // ---- celebrations ----
    var PAL = [[1, 0.23, 0.28], [1, 0.79, 0.16], [0.2, 0.75, 1], [0.45, 1, 0.35], [1, 0.4, 0.9], [1, 1, 1], [1, 0.55, 0.1]];
    var colTmp = new THREE.Color();
    function cannon(cx, cz) {
      var x = cx * (CFG.OUTER_HALF_X - 0.05), z = cz * (CFG.OUTER_HALF_Z - 0.05), y = SY + 0.06;
      for (var i = 0; i < 64; i++) {
        var c = PAL[(Math.random() * PAL.length) | 0], s = rnd(3.2, 5.6);
        tA.set(-cx * rnd(0.15, 0.55), 1, -cz * rnd(0.15, 0.6)).normalize();
        tA.x += rnd(-0.18, 0.18); tA.z += rnd(-0.18, 0.18);
        confetti.emit({ x: x, y: y, z: z, vx: tA.x * s, vy: tA.y * s, vz: tA.z * s, w: rnd(0.014, 0.022), h: rnd(0.022, 0.036), life: rnd(5, 7.5),
          grav: 2.2, drag: 2.4, flutter: rnd(0.15, 0.4), spin: 9, color: colTmp.setRGB(c[0], c[1], c[2]) });
      }
      sparks.emit({ x: x, y: y + 0.05, z: z, n: 26, color: [1.8, 1.5, 0.8], speed: 0.8, up: 2.2, life: 0.35, size: 0.02, gravity: 1 });
      snd('confettiPop', x, z);
    }
    function rocket(c) {
      var x = rnd(-1.1, 1.1), z = rnd(-0.6, 0.6);
      c.rockets.push({ x: x * 1.15, y: SY + 0.05, z: z, tx: x, ty: rnd(1.55, 1.95), tz: z, t: 0, col: PAL[(Math.random() * PAL.length) | 0] });
      snd('fwLaunch', x, z);
    }
    function win(id, spot) {
      clearWin();
      C = { id: id, t: 0, rockets: [], next: 0, spot: spot ? spot.clone() : new V3(0, SY, 0), step: 0, sp: 0 };
      if (id === 'spotlight') { beam.visible = true; pool.visible = true; beamMat.uniforms.uK.value = 0; pool.material.opacity = 0; }
    }
    function updateWin(dt) {
      var c = C; if (!c) return;
      var t = (c.t += dt), i;
      if (c.id === 'confetti') {
        var volleys = [[0, -1, -1], [0.08, 1, 1], [0.3, 1, -1], [0.38, -1, 1], [1.5, -1, -1], [1.55, 1, -1], [1.62, 1, 1], [1.7, -1, 1]];
        while (c.step < volleys.length && t >= volleys[c.step][0]) { cannon(volleys[c.step][1], volleys[c.step][2]); c.step++; }
        if (t > 9) C = null;
      } else if (c.id === 'fireworks') {
        if (t >= c.next && t < 6) { rocket(c); c.next = t + rnd(0.35, 0.8); }
        for (i = c.rockets.length - 1; i >= 0; i--) {
          var r = c.rockets[i]; r.t += dt;
          var u = Math.min(1, r.t / 0.75), e = 1 - (1 - u) * (1 - u);
          r.px = r.x + (r.tx - r.x) * e; r.py = r.y + (r.ty - r.y) * e; r.pz = r.z + (r.tz - r.z) * e;
          sparks.emit({ x: r.px, y: r.py, z: r.pz, n: 2, color: [1.8, 1.2, 0.5], speed: 0.12, life: 0.4, size: 0.02, gravity: 0.5 });
          if (u >= 1) {
            var cl = r.col, big = Math.random() < 0.5;
            sparks.emit({ x: r.px, y: r.py, z: r.pz, n: big ? 140 : 100, color: [cl[0] * 2.4, cl[1] * 2.4, cl[2] * 2.4], speed: big ? 1.6 : 1.2, life: 1.6, size: 0.045, gravity: 0.55, sphere: true, shell: true });
            sparks.emit({ x: r.px, y: r.py, z: r.pz, n: 36, color: [2.2, 2, 1.7], speed: 0.6, life: 1.9, size: 0.022, gravity: 0.35, sphere: true });
            hooks.light && hooks.light(cl, r.px, Math.min(r.py, SY + 0.9), r.pz, 1.0);
            hooks.flash && hooks.flash(0.25, [cl[0] * 0.5, cl[1] * 0.5, cl[2] * 0.5]);
            snd('fwBurst', r.px, r.pz);
            c.rockets.splice(i, 1);
          }
        }
        if (t > 8.5) C = null;
      } else if (c.id === 'spotlight') {
        var dimNow = 1 - 0.78 * Math.min(1, Math.max(0, (t - 0.1) / 0.5));
        if (dimNow !== dimK) { dimK = dimNow; if (hooks.dim) hooks.dim(dimNow); }
        var on = t < 0.75 ? 0 : (t < 0.95 ? (Math.random() < 0.5 ? 1 : 0.3) : 1);   // flicker on with the clunk
        var top = 2.75, hgt = top - SY, sp = c.spot, br = 0.5;
        beam.position.set(sp.x, SY + hgt / 2, sp.z); beam.scale.set(1, hgt, 1); beamMat.uniforms.uK.value = on * 0.85;
        pool.position.set(sp.x, SY + 0.003, sp.z); pool.scale.setScalar(br * 1.15); pool.material.opacity = on * 0.9;
        if (on) {
          hooks.light && hooks.light([1.0, 0.75, 0.32], sp.x, SY + 0.6, sp.z, 0.95);
          c.sp -= dt;
          if (c.sp <= 0) {
            c.sp = 0.05;
            var ra = rnd(0, TAU), rr = Math.sqrt(Math.random()) * 0.38;
            sparks.emit({ x: sp.x + Math.cos(ra) * rr, y: SY + rnd(0.05, 1.3), z: sp.z + Math.sin(ra) * rr, n: 2, color: [2.6, 2.0, 0.8], speed: 0.06, life: rnd(0.5, 1.0), size: rnd(0.014, 0.03), gravity: -0.08 });
          }
        }
      } else if (c.id === 'sulk') {
        var hp = head(tA);
        if (hp && t > 0.8) {
          var k = Math.min(1, (t - 0.8) / 0.6);
          cloud.visible = true; cloud.position.set(hp.x + 0.02 * Math.sin(t * 0.9), hp.y + 0.42 + 0.015 * Math.sin(t * 1.7), hp.z);
          cloud.scale.set(0.42 * k, 0.21 * k, 1);
          c.sp -= dt;
          if (c.sp <= 0 && k > 0.6) {
            c.sp = 0.03;
            sparks.emit({ x: cloud.position.x + rnd(-0.14, 0.14), y: cloud.position.y - 0.06, z: cloud.position.z + rnd(-0.05, 0.05), n: 1, color: [0.35, 0.5, 0.8], speed: 0.01, up: 0, life: 0.45, size: 0.008, gravity: 6 });
          }
        }
      } else C = null;
    }
    function hide(o) { o.visible = false; }
    function clearWin() {
      C = null; beam.visible = false; pool.visible = false; cloud.visible = false;
      if (dimK != null) { dimK = null; }
    }

    return {
      whack: function (id, hit, dur) { if (W) this.clearWhack(); whackFx(id, hit, dur); },
      win: win,
      update: function (dt) { updateWhackFx(dt); updateWin(dt); feathers.update(dt); confetti.update(dt); sparks.update(dt); },
      dimLevel: function () { return dimK; },
      clearWhack: function () { W = null; orbStars.forEach(hide); birds.forEach(hide); hide(bonk); rings.forEach(hide); arcLines.visible = false; },
      clear: function () { this.clearWhack(); clearWin(); feathers.clear(); confetti.clear(); },
      setScale: sparks.setScale
    };
  }

  DC.FX = { createParticles: createParticles, createGuide: createGuide, drawMinimap: drawMinimap, createCosmetics: createCosmetics };
})();
