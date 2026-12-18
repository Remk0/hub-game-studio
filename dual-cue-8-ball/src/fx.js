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
        vel[i * 3] = Math.cos(a) * s * Math.cos(e); vel[i * 3 + 1] = up * (0.5 + Math.random() * 0.5) + Math.sin(e) * s * 0.5; vel[i * 3 + 2] = Math.sin(a) * s * Math.cos(e);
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
        if (!s || !s.hit) { main.visible = tgt.visible = defl.visible = ring.visible = false; return; }
        var h = s.hit, R = CFG.R, dx = h.x - s.x, dz = h.z - s.z, d = Math.hypot(dx, dz) || 1, k = 1.1 + 0.9 * (s.power || 0);
        place(main, s.x + dx / d * R, s.z + dz / d * R, h.x, h.z, 0.012, [1, 1, 1], k);
        main.material.map.offset.x = -time * 1.6;
        ring.visible = true; ring.position.set(h.x, y, h.z); ring.material.color.setRGB(1.3, 1.3, 1.3);
        if (h.kind === 'ball' && h.ball) {
          var gl = s.len == null ? 1 : s.len;
          place(tgt, h.ball.x, h.ball.z, h.ball.x + h.targetDirX * 0.5 * gl, h.ball.z + h.targetDirZ * 0.5 * gl, 0.014, s.color, 1.5);
          tgt.material.map.offset.x = -time * 2.2;
          place(defl, h.x, h.z, h.x + h.cueDirX * 0.24 * gl, h.z + h.cueDirZ * 0.24 * gl, 0.008, [1, 1, 1], 0.7);
        } else if (h.kind === 'cushion') {
          tgt.visible = false;
          place(defl, h.x, h.z, h.x + h.cueDirX * 0.45, h.z + h.cueDirZ * 0.45, 0.009, [1, 1, 1], 0.8);
        } else { tgt.visible = defl.visible = false; }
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

  DC.FX = { createParticles: createParticles, createGuide: createGuide, drawMinimap: drawMinimap };
})();
