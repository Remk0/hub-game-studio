/* Dual Cue 8 Ball — DC.Characters: the computer opponent (rig only; the look is an external model).
 *
 *   var opp = DC.Characters.buildOpponent({ quality, cue, model, profile, start });
 *
 * DATA-DRIVEN RIG. `model` is a THREE.Object3D (e.g. gltf.scene) whose descendants are found by name:
 *   root > pelvis > spine > chest > neck > head
 *   chest > upperarm_L > forearm_L > hand_L   (and _R)
 *   pelvis > thigh_L > shin_L > foot_L        (and _R)       [optional: grip_R = where the cue sits in the right hand]
 * Rest pose: upright, arms hanging straight down, legs straight, facing +Z, Y up, own left = +X, rest rotations
 * identity, every node's origin at its joint pivot. Segment lengths, shoulder/hip offsets, heights and body girth are
 * READ FROM THE REST POSE. Animation is applied as rotations relative to rest; only root / pelvis are translated
 * (plus feet that have no thigh/shin chain). Missing chains are skipped, reaches are clamped.
 * When `model` is omitted a plain grey placeholder hierarchy with exactly these names is built in code and driven
 * through the same path (DC.Characters.placeholderModel).
 *
 * profile (opts.profile, else model.userData.profile), all optional:
 *   legs: 'biped' | 'hidden' | 'tail'   walk cycle / waddle (legs under a coat) / hop (no legs). Auto-detected.
 *   maxLean: rad    how far the torso may pitch over the table (default 1.4 biped, 1.0 hidden, 1.1 tail)
 *   clearance: m    pelvis centre to table edge (default from the torso's rest bounding box)
 *   lat: m          how far left of the cue line the pelvis stands (default from hip / body width)
 *   extras: { nodeName: { kind: 'sway'|'spin'|'jaw'|'lag', axis: 'x'|'y'|'z', amp, speed } }   secondary motion
 *
 * opp.group must stay UNTRANSFORMED in the scene (the rig poses in world space). The cue's group is re-parented
 * into opp.group and posed every frame (tip at its origin, cue along +Z).
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var V3 = THREE.Vector3, Quat = THREE.Quaternion, PI = Math.PI, TAU = PI * 2;
  var UP = new V3(0, 1, 0), ZAX = new V3(0, 0, 1), IDENT = new Quat();

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function sm(t) { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }
  function wrapPi(a) { a = (a + PI) % TAU; if (a < 0) a += TAU; return a - PI; }
  function frac(x) { return x - Math.floor(x); }
  function norm(s) { return (s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  // critically damped spring, exact integration (stable for any dt). s = { x, v }
  function spring(s, target, omega, dt) {
    var e = Math.exp(-omega * dt), c1 = s.x - target, c2 = s.v + omega * c1;
    s.x = target + (c1 + c2 * dt) * e;
    s.v = (c2 - omega * (c1 + c2 * dt)) * e;
    return s.x;
  }

  // =====================================================================================
  // Geometry helpers (placeholder + stand-in cue; exported as DC.Characters.geo)
  // =====================================================================================
  /* loft(rings, radial): skin along +Y. ring = { y, rx, rz, n? } (n: superellipse exponent, 2 = ellipse) */
  function loft(rings, radial) {
    var nr = rings.length, cols = radial + 1, n = nr * cols;
    var pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), idx = [];
    var y0 = rings[0].y, y1 = rings[nr - 1].y, i, j, k = 0, q = 0;
    for (i = 0; i < nr; i++) {
      var r = rings[i], ex = 2 / (r.n || 2);
      for (j = 0; j < cols; j++) {
        var u = j / radial, a = (j === radial ? 0 : u) * TAU, sx = -Math.sin(a), sz = -Math.cos(a);
        pos[k++] = (sx < 0 ? -1 : 1) * Math.pow(Math.abs(sx), ex) * r.rx;
        pos[k++] = r.y;
        pos[k++] = (sz < 0 ? -1 : 1) * Math.pow(Math.abs(sz), ex) * r.rz;
        uv[q++] = u; uv[q++] = (r.y - y0) / ((y1 - y0) || 1);
      }
    }
    for (i = 0; i < nr - 1; i++) for (j = 0; j < radial; j++) {
      var A = i * cols + j, B = A + 1, C = A + cols, Dd = C + 1;
      idx.push(A, B, Dd, A, Dd, C);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    var nrm = g.attributes.normal.array;
    for (i = 0; i < nr; i++) {                       // weld the seam
      var a0 = i * cols * 3, b0 = (i * cols + cols - 1) * 3;
      var x = nrm[a0] + nrm[b0], y = nrm[a0 + 1] + nrm[b0 + 1], z = nrm[a0 + 2] + nrm[b0 + 2], l = Math.hypot(x, y, z) || 1;
      nrm[a0] = nrm[b0] = x / l; nrm[a0 + 1] = nrm[b0 + 1] = y / l; nrm[a0 + 2] = nrm[b0 + 2] = z / l;
    }
    [0, nr - 1].forEach(function (ri) {              // poles
      if (rings[ri].rx > 2e-3) return;
      for (j = 0; j < cols; j++) { var o = (ri * cols + j) * 3; nrm[o] = 0; nrm[o + 1] = ri === 0 ? -1 : 1; nrm[o + 2] = 0; }
    });
    return g;
  }
  /* limbGeo: tapered capsule along +Y from y = 0 to y = len, radius r0 -> r1, rounded caps past both ends. */
  function limbGeo(len, r0, r1, radial) {
    var rings = [], nc = 4, i, th;
    for (i = 0; i < nc; i++) { th = i / nc * PI / 2; rings.push({ y: -r0 * Math.cos(th), rx: Math.max(1e-4, r0 * Math.sin(th)), rz: Math.max(1e-4, r0 * Math.sin(th)) }); }
    for (i = 0; i <= 4; i++) { var t = i / 4, rr = lerp(r0, r1, t); rings.push({ y: t * len, rx: rr, rz: rr }); }
    for (i = 1; i <= nc; i++) { th = i / nc * PI / 2; rings.push({ y: len + r1 * Math.sin(th) + i * 1e-5, rx: Math.max(1e-4, r1 * Math.cos(th)), rz: Math.max(1e-4, r1 * Math.cos(th)) }); }
    return loft(rings, radial);
  }
  /* blockGeo: rounded block w x h x d centred on the origin. */
  function blockGeo(w, h, d, radial, n) {
    var rings = [], m = 8; n = n || 3;
    for (var i = 0; i <= m; i++) {
      var a = -PI / 2 + PI * i / m, c = Math.pow(Math.max(0, Math.cos(a)), 2 / n), s = Math.sin(a);
      rings.push({ y: (s < 0 ? -1 : 1) * Math.pow(Math.abs(s), 2 / n) * h / 2, rx: Math.max(1e-4, c * w / 2), rz: Math.max(1e-4, c * d / 2), n: n });
    }
    return loft(rings, radial);
  }

  // =====================================================================================
  // Placeholder model: neutral grey segments in the same node convention as the Blender GLB.
  //   o: { quality, dims (overrides of DIMS), legs: 'biped'|'hidden'|'tail', ball: radius of a ball body (0 = torso),
  //        limb: limb thickness factor }
  // =====================================================================================
  var DIMS = {
    spineA: 0.12, spineB: 0.19, spineC: 0.26,      // pelvis->spine, spine->chest, chest->neck base
    neck: 0.115, headR: 0.118,
    shoulderX: 0.186, shoulderY: 0.058,             // shoulder joint: sideways from / below the neck base
    hipX: 0.092, hipY: 0.03,
    upperArm: 0.30, lowerArm: 0.27, hand: 0.068,    // hand: wrist -> grip centre
    upperLeg: 0.445, lowerLeg: 0.43, ankle: 0.088
  };
  function placeholderModel(o) {
    o = o || {};
    var D = {}, k; for (k in DIMS) D[k] = DIMS[k];
    if (o.dims) for (k in o.dims) D[k] = o.dims[k];
    var legs = o.legs || 'biped', rad = o.quality === 'low' ? 10 : o.quality === 'high' ? 20 : 14, lt = o.limb || 1;
    var pelvisY = D.pelvisY || (D.hipY + D.upperLeg + D.lowerLeg + D.ankle);
    var body = new THREE.MeshStandardMaterial({ color: 0x777c86, roughness: 0.78, metalness: 0 });
    var dark = new THREE.MeshStandardMaterial({ color: 0x3f434b, roughness: 0.7, metalness: 0 });
    function node(name, parent, x, y, z) { var g = new THREE.Group(); g.name = name; g.position.set(x, y, z); parent.add(g); return g; }
    function mesh(parent, geo, mat) { var m = new THREE.Mesh(geo, mat || body); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; }
    function tube(keys) { return loft(keys.map(function (q) { return { y: q[0], rx: Math.max(1e-3, q[1]), rz: Math.max(1e-3, q[2]), n: 2.5 }; }), rad); }
    function down(g) { g.rotateX(PI); return g; }
    var model = new THREE.Group(); model.name = 'placeholderModel';
    var root = node('root', model, 0, 0, 0);
    var pelvis = node('pelvis', root, 0, pelvisY, 0);
    var spine = node('spine', pelvis, 0, D.spineA, 0);
    var chest = node('chest', spine, 0, D.spineB, 0);
    var neck = node('neck', chest, 0, D.spineC, 0);
    var head = node('head', neck, 0, D.neck, 0);
    if (o.ball) {
      var ball = new THREE.SphereGeometry(o.ball, rad * 2, rad + 4); ball.translate(0, D.spineB * 0.4, 0);
      mesh(spine, ball);
    } else {
      mesh(pelvis, tube([[-0.13, 0, 0], [-0.115, 0.08, 0.06], [-0.07, 0.160, 0.105], [-0.01, 0.172, 0.112], [D.spineA * 0.6, 0.160, 0.105], [D.spineA + 0.02, 0.07, 0.05], [D.spineA + 0.025, 0, 0]]));
      mesh(spine, tube([[-0.05, 0, 0], [-0.04, 0.10, 0.07], [0.02, 0.152, 0.100], [D.spineB * 0.6, 0.148, 0.098], [D.spineB, 0.158, 0.104], [D.spineB + 0.05, 0.08, 0.06], [D.spineB + 0.055, 0, 0]]));
      var sy = D.spineC - D.shoulderY, sw = D.shoulderX - 0.018;
      mesh(chest, tube([[-0.07, 0, 0], [-0.06, 0.10, 0.07], [0.0, 0.162, 0.108], [sy * 0.45, sw + 0.008, 0.118], [sy * 0.8, sw + 0.012, 0.112], [sy + 0.01, sw, 0.095], [D.spineC - 0.012, 0.11, 0.075], [D.spineC + 0.02, 0.06, 0.058], [D.spineC + 0.03, 0, 0]]));
    }
    mesh(neck, limbGeo(Math.max(0.01, D.neck), 0.052 * lt, 0.048 * lt, rad));
    var hd = new THREE.SphereGeometry(1, rad * 2, rad + 2); hd.scale(D.headR * 0.66, D.headR, D.headR * 0.82); mesh(head, hd);
    var nose = new THREE.ConeGeometry(D.headR * 0.15, D.headR * 0.4, 8); nose.rotateX(PI / 2); nose.translate(0, -D.headR * 0.17, D.headR * 0.9); mesh(head, nose, dark);
    [['L', 1], ['R', -1]].forEach(function (sd) {
      var s = sd[0], x = sd[1];
      var ua = node('upperarm_' + s, chest, x * D.shoulderX, D.spineC - D.shoulderY, 0);
      mesh(ua, down(limbGeo(D.upperArm, 0.056 * lt, 0.041 * lt, rad)));
      var fa = node('forearm_' + s, ua, 0, -D.upperArm, 0);
      mesh(fa, down(limbGeo(D.lowerArm, 0.042 * lt, 0.030 * lt, rad)));
      var hand = node('hand_' + s, fa, 0, -D.lowerArm, 0);
      if (s === 'L') {
        var palm = blockGeo(0.03, 0.185, 0.088, rad, 3); palm.translate(0, -0.088, 0); mesh(hand, palm, dark);
        var thumb = limbGeo(0.055, 0.012, 0.010, 8); thumb.rotateX(2.3); thumb.translate(0, -0.03, 0.036); mesh(hand, thumb, dark);
      } else {
        var fist = blockGeo(0.066, 0.105, 0.092, rad, 3); fist.translate(0, -D.hand + 0.012, 0); mesh(hand, fist, dark);
        node('grip_R', hand, 0, -D.hand, 0);
      }
      function footMesh(parent) { var f = blockGeo(0.096, 0.075, 0.275, rad, 3.2); f.translate(0, -D.ankle + 0.0375, 0.065); mesh(parent, f, dark); }
      if (legs === 'biped') {
        var th = node('thigh_' + s, pelvis, x * D.hipX, -D.hipY, 0);
        mesh(th, down(limbGeo(D.upperLeg, 0.088 * lt, 0.058 * lt, rad)));
        var sh = node('shin_' + s, th, 0, -D.upperLeg, 0);
        mesh(sh, down(limbGeo(D.lowerLeg, 0.060 * lt, 0.044 * lt, rad)));
        footMesh(node('foot_' + s, sh, 0, -D.lowerLeg, 0));
      } else if (legs === 'hidden') {
        footMesh(node('foot_' + s, pelvis, x * D.hipX, -(pelvisY - D.ankle), 0));
      }
    });
    if (legs === 'hidden') {
      var coat = new THREE.CylinderGeometry(0.17, 0.26, pelvisY - 0.12, rad * 2, 1, true); coat.translate(0, -(pelvisY - 0.12) / 2 + 0.02, 0);
      var cm = mesh(pelvis, coat); cm.material = body.clone(); cm.material.side = THREE.DoubleSide;
    } else if (legs === 'tail') {
      var t1 = node('tail1', pelvis, 0, -0.08, 0), h1 = (pelvisY - 0.08) * 0.55, h2 = (pelvisY - 0.08) - h1;
      mesh(t1, down(limbGeo(h1, 0.15, 0.10, rad)));
      var t2 = node('tail2', t1, 0, -h1, 0);
      mesh(t2, down(limbGeo(h2 - 0.03, 0.10, 0.03, rad)));
    }
    model.userData.profile = { legs: legs };
    return model;
  }

  // Simple cue with the DC.Cue frame (tip at the origin, cue along +Z), used when none is passed in.
  function standInCue() {
    var len = 1.47, keys = [[-0.001, 1e-4], [0, 0.0062], [0.02, 0.0064], [0.7, 0.0098], [1.2, 0.0138], [len, 0.0148], [len + 0.004, 1e-4]];
    var g = loft(keys.map(function (q) { return { y: q[0], rx: q[1], rz: q[1] }; }), 10); g.rotateX(PI / 2);
    var col = new Float32Array(g.attributes.position.count * 3), p = g.attributes.position.array;
    for (var i = 0; i < col.length / 3; i++) {
      var z = p[i * 3 + 2], c = z < 0.012 ? [0.12, 0.25, 0.5] : z < 0.03 ? [0.85, 0.83, 0.75] : z < 0.75 ? [0.72, 0.55, 0.32] : [0.10, 0.06, 0.04];
      col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2];
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    var m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35 }));
    m.castShadow = true;
    var group = new THREE.Group(); group.add(m);
    return { group: group, length: len };
  }

  // =====================================================================================
  // Walking path: rounded rectangle at distance d outside the table's outer footprint
  // =====================================================================================
  function makePath(hx, hz, d) {
    var a = 2 * hx, b = 2 * hz, q = PI * d / 2;
    var S = [0, a, a + q, a + q + b, a + 2 * q + b, 2 * a + 2 * q + b, 2 * a + 3 * q + b, 2 * a + 3 * q + 2 * b, 2 * a + 4 * q + 2 * b];
    var P = S[8];
    function wrap(s) { s %= P; return s < 0 ? s + P : s; }
    function arc(o, cx, cz, al) { o.nx = Math.cos(al); o.nz = Math.sin(al); o.x = cx + d * o.nx; o.z = cz + d * o.nz; }
    function point(s, o) {
      s = wrap(s);
      if (s < S[1]) { o.x = -hx + s; o.z = -hz - d; o.nx = 0; o.nz = -1; }
      else if (s < S[2]) arc(o, hx, -hz, -PI / 2 + (s - S[1]) / d);
      else if (s < S[3]) { o.x = hx + d; o.z = -hz + (s - S[2]); o.nx = 1; o.nz = 0; }
      else if (s < S[4]) arc(o, hx, hz, (s - S[3]) / d);
      else if (s < S[5]) { o.x = hx - (s - S[4]); o.z = hz + d; o.nx = 0; o.nz = 1; }
      else if (s < S[6]) arc(o, -hx, hz, PI / 2 + (s - S[5]) / d);
      else if (s < S[7]) { o.x = -hx - d; o.z = hz - (s - S[6]); o.nx = -1; o.nz = 0; }
      else arc(o, -hx, -hz, PI + (s - S[7]) / d);
      o.tx = -o.nz; o.tz = o.nx;      // direction of increasing s
      return o;
    }
    // nearest path parameter of a world point; o.out = signed distance outside the path (negative = table side)
    function param(x, z, o) {
      var qx = clamp(x, -hx, hx), qz = clamp(z, -hz, hz), dx = x - qx, dz = z - qz, dist = Math.hypot(dx, dz), s;
      if (dist < 1e-6) {
        var px = hx - Math.abs(x), pz = hz - Math.abs(z);
        if (px < pz) { dx = x < 0 ? -1 : 1; dz = 0; dist = -px; } else { dz = z < 0 ? -1 : 1; dx = 0; dist = -pz; }
      } else { dx /= dist; dz /= dist; }
      if (Math.abs(dx) < 1e-6) s = dz < 0 ? (qx + hx) : S[4] + (hx - qx);
      else if (Math.abs(dz) < 1e-6) s = dx > 0 ? S[2] + (qz + hz) : S[6] + (hz - qz);
      else {
        var al = Math.atan2(dz, dx);
        if (dx > 0 && dz < 0) s = S[1] + (al + PI / 2) * d;
        else if (dx > 0) s = S[3] + al * d;
        else if (dz > 0) s = S[5] + (al - PI / 2) * d;
        else s = S[7] + (al + PI) * d;
      }
      o.s = wrap(s); o.out = dist - d; return o;
    }
    function delta(from, to) { var x = wrap(to - from); return x > P / 2 ? x - P : x; }
    return { length: P, wrap: wrap, point: point, param: param, delta: delta };
  }
  // distance along a ray to where it finally leaves the box |x|<hx, |z|<hz (0 if it never enters)
  function rayExit(ox, oz, dx, dz, hx, hz) {
    var t0 = -1e9, t1 = 1e9, a, b;
    if (Math.abs(dx) < 1e-9) { if (Math.abs(ox) > hx) return 0; }
    else { a = (-hx - ox) / dx; b = (hx - ox) / dx; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    if (Math.abs(dz) < 1e-9) { if (Math.abs(oz) > hz) return 0; }
    else { a = (-hz - oz) / dz; b = (hz - oz) / dz; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
    return (t1 < t0 || t1 < 0) ? 0 : t1;
  }

  var ORDER = ['root', 'pelvis', 'spine', 'chest', 'neck', 'head',
    'upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R',
    'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
  var POSE_KEYS = ['pel', 'mid', 'chest', 'pelL', 'chL', 'neck', 'look', 'headUp', 'handL', 'hLd', 'hLn', 'elL',
    'grip', 'cueDir', 'elR', 'footL', 'footR', 'fLd', 'fRd', 'knL', 'knR'];
  function makePose() { var p = { cueG: 0 }; POSE_KEYS.forEach(function (k) { p[k] = new V3(); }); return p; }
  function poseClear(p) { for (var i = 0; i < POSE_KEYS.length; i++) p[POSE_KEYS[i]].set(0, 0, 0); p.cueG = 0; }
  function poseAdd(acc, p, w) { for (var i = 0; i < POSE_KEYS.length; i++) acc[POSE_KEYS[i]].addScaledVector(p[POSE_KEYS[i]], w); acc.cueG += p.cueG * w; }

  // =====================================================================================
  // buildOpponent
  // =====================================================================================
  function buildOpponent(opts) {
    opts = opts || {};
    var CFG = DC.CFG, R = CFG.R, quality = opts.quality || 'medium', key, i;
    var group = new THREE.Group(); group.name = 'opponent';
    var model = opts.model || placeholderModel({ quality: quality });
    group.add(model);
    var PROF = {}, up = (model.userData && model.userData.profile) || {};
    for (key in up) PROF[key] = up[key];
    if (opts.profile) for (key in opts.profile) PROF[key] = opts.profile[key];

    // ---- temps ----
    var tv = new V3(), tv2 = new V3(), tv3 = new V3(), tx = new V3(), ty = new V3(), tz = new V3(), m4 = new THREE.Matrix4();
    var qA = new Quat(), qB = new Quat(), qC = new Quat(), box = new THREE.Box3(), box2 = new THREE.Box3();

    // -------------------------------------------------------------------------------
    // Bind: find the joints, record the rest pose, derive every dimension from it
    // -------------------------------------------------------------------------------
    function isCards(o) { return !!(o.userData.wearable || (o.material && /haircards/.test(o.material.name || ''))); }   // hair cards and worn items (hats...) never count as body
    function skinBox(out, root) {        // like Box3.setFromObject, but ignores hair-card meshes (they would inflate girth/grip/height)
      out.makeEmpty();
      root.traverse(function (o) {
        if (!o.geometry || isCards(o)) return;
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        box2.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); out.union(box2);
      });
      return out;
    }
    group.updateMatrixWorld(true);
    var byName = {};
    model.traverse(function (o) { var n = norm(o.name); if (n && !byName[n]) byName[n] = o; });
    var N = {}, bound = [];
    ORDER.forEach(function (name) {
      var o = byName[norm(name)];
      if (!o) return;
      var b = { name: name, node: o, rest: new V3(), rq: new Quat(), prq: new Quat(), pInv: new THREE.Matrix4(), drv: null,
        p: new V3(), q: new Quat(), fInv: new Quat(), len: 0, translate: false };
      o.getWorldPosition(b.rest); o.getWorldQuaternion(b.rq);
      if (o.parent) { o.parent.getWorldQuaternion(b.prq); b.pInv.copy(o.parent.matrixWorld).invert(); }
      N[name] = b; bound.push(b);
    });
    bound.forEach(function (b) {      // nearest driven ancestor
      for (var o = b.node.parent; o && o !== group; o = o.parent) {
        for (var j = 0; j < bound.length; j++) if (bound[j].node === o) { b.drv = bound[j]; break; }
        if (b.drv) break;
      }
    });
    if (!N.pelvis || !N.chest || !N.head) throw new Error('DC.Characters: model needs at least pelvis, chest and head nodes');
    ['L', 'R'].forEach(function (s) { if (!N['upperarm_' + s] || !N['forearm_' + s] || !N['hand_' + s]) throw new Error('DC.Characters: model needs upperarm/forearm/hand _' + s); });

    function frameQ(out, y, zh) {      // quaternion of the frame with local +Y = y and local +Z as close to zh as possible
      tz.copy(zh).addScaledVector(y, -zh.dot(y));
      if (tz.lengthSq() < 1e-8) { tz.set(1, 0, 0).addScaledVector(y, -y.x); if (tz.lengthSq() < 1e-8) tz.set(0, 0, 1); }
      tz.normalize(); tx.crossVectors(y, tz);
      m4.makeBasis(tx, y, tz); return out.setFromRotationMatrix(m4);
    }
    function lookQ(out, z, yh) {       // quaternion with local +Z = z and local +Y as close to yh as possible
      ty.copy(yh).addScaledVector(z, -yh.dot(z));
      if (ty.lengthSq() < 1e-8) { ty.set(1, 0, 0).addScaledVector(z, -z.x); if (ty.lengthSq() < 1e-8) ty.set(0, 1, 0); }
      ty.normalize(); tx.crossVectors(ty, z);
      m4.makeBasis(tx, ty, z); return out.setFromRotationMatrix(m4);
    }
    // a bone that points at a child joint: remember the rest direction + length
    function link(b, childRest, fallbackDir) {
      if (!b) return 0;
      tv.subVectors(childRest, b.rest); b.len = tv.length();
      if (b.len < 1e-5) tv.copy(fallbackDir); else tv.multiplyScalar(1 / b.len);
      b.dir = tv.clone();
      frameQ(b.fInv, b.dir, ZAX).invert();
      return b.len;
    }
    var DOWN = new V3(0, -1, 0);
    var ground = N.root ? N.root.rest.y : skinBox(box, model).min.y;
    var neckBase = (N.neck || N.head).rest;
    var D = {};
    D.pelvisY = N.pelvis.rest.y - ground;
    D.a = N.spine ? N.spine.rest.distanceTo(N.pelvis.rest) : 0;
    D.b = link(N.spine, N.chest.rest, UP);
    D.c = link(N.chest, neckBase, UP);
    D.spine = N.spine ? D.a + D.b + D.c : N.pelvis.rest.distanceTo(N.chest.rest) + D.c;
    D.neck = link(N.neck, N.head.rest, UP);
    D.shoulderX = (Math.abs(N.upperarm_L.rest.x - neckBase.x) + Math.abs(N.upperarm_R.rest.x - neckBase.x)) / 2;
    D.shoulderY = neckBase.y - (N.upperarm_L.rest.y + N.upperarm_R.rest.y) / 2;
    var UA = { L: link(N.upperarm_L, N.forearm_L.rest, DOWN), R: link(N.upperarm_R, N.forearm_R.rest, DOWN) };
    var FA = { L: link(N.forearm_L, N.hand_L.rest, DOWN), R: link(N.forearm_R, N.hand_R.rest, DOWN) };
    skinBox(box, model); D.height = box.max.y - ground;
    var kH = D.height / 1.795;
    // grip centre in the right hand: grip_R node, else the middle of the hand's rest bounding box
    var gripOff = new V3(0, -0.068 * kH, 0), gn = byName[norm('grip_R')];
    if (gn) { gn.getWorldPosition(gripOff).sub(N.hand_R.rest); }
    else { skinBox(box, N.hand_R.node); if (!box.isEmpty()) gripOff.set(0, -clamp(N.hand_R.rest.y - (box.min.y + box.max.y) / 2, 0.02, 0.14), 0); }
    D.hand = gripOff.length() || 0.05;
    N.hand_R.dir = gripOff.clone().normalize(); frameQ(N.hand_R.fInv, N.hand_R.dir, ZAX).invert();
    N.hand_L.dir = DOWN.clone(); frameQ(N.hand_L.fInv, DOWN, ZAX).invert();
    skinBox(box, N.head.node);
    D.headR = box.isEmpty() ? 0.118 * kH : clamp(box.max.y - N.head.rest.y, 0.04, 0.6);
    // legs
    var hasLeg = { L: !!(N.thigh_L && N.shin_L && N.foot_L), R: !!(N.thigh_R && N.shin_R && N.foot_R) };
    var hasFoot = { L: !!N.foot_L, R: !!N.foot_R };
    var LEGS = PROF.legs || ((hasLeg.L && hasLeg.R) ? 'biped' : (hasFoot.L || hasFoot.R) ? 'hidden' : 'tail');
    var UL = { L: 0, R: 0 }, LL = { L: 0, R: 0 };
    ['L', 'R'].forEach(function (s) {
      if (hasLeg[s]) { UL[s] = link(N['thigh_' + s], N['shin_' + s].rest, DOWN); LL[s] = link(N['shin_' + s], N['foot_' + s].rest, DOWN); }
      else if (hasFoot[s]) N['foot_' + s].translate = true;       // foot without a leg chain: placed directly
    });
    var fref = N.foot_L || N.foot_R, tref = N.thigh_L || N.thigh_R;
    D.ankle = fref ? Math.max(0.01, fref.rest.y - ground) : 0.05 * kH;
    D.hipX = tref ? Math.abs(tref.rest.x - N.pelvis.rest.x) : fref ? Math.abs(fref.rest.x - N.pelvis.rest.x) : 0.092 * kH;
    var LEG = (hasLeg.L ? UL.L + LL.L : hasLeg.R ? UL.R + LL.R : D.pelvisY - D.ankle);
    if (N.root) N.root.translate = true;
    N.pelvis.translate = true;
    // torso girth (pelvis/spine/chest meshes only) for table clearance
    var stop = [];
    ['neck', 'head', 'upperarm_L', 'upperarm_R', 'thigh_L', 'thigh_R', 'foot_L', 'foot_R'].forEach(function (n) { if (N[n]) stop.push(N[n].node); });
    box.makeEmpty();
    (function walk(o) {
      if (stop.indexOf(o) >= 0) return;
      if (o.geometry && !isCards(o)) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box2.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); box.union(box2); }
      for (var c = 0; c < o.children.length; c++) walk(o.children[c]);
    })(N.pelvis.node);
    var px0 = N.pelvis.rest.x, pz0 = N.pelvis.rest.z;
    D.bodyHalfW = box.isEmpty() ? 0.17 * kH : Math.max(box.max.x - px0, px0 - box.min.x);
    D.bodyHalfD = box.isEmpty() ? 0.115 * kH : Math.max(box.max.z - pz0, pz0 - box.min.z);
    // torso collision spheres (node-local), so the cue can be kept out of the body
    var bodySpheres = [];
    ['pelvis', 'spine', 'chest'].forEach(function (nm) {
      var J = N[nm]; if (!J) return;
      var stopN = []; for (var k in N) if (N[k] && N[k].node && N[k] !== J) stopN.push(N[k].node);
      box.makeEmpty();
      (function walk(o) {
        if (o !== J.node && stopN.indexOf(o) >= 0) return;
        if (o.geometry && !isCards(o)) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box2.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); box.union(box2); }
        for (var c = 0; c < o.children.length; c++) walk(o.children[c]);
      })(J.node);
      if (box.isEmpty()) return;
      var rp = J.node.getWorldPosition(new V3());
      var hx = (box.max.x - box.min.x) / 2, hz = (box.max.z - box.min.z) / 2, r = Math.max(0.03, 0.5 * (hx + hz) * 0.9);
      var cx = (box.max.x + box.min.x) / 2 - rp.x, cz = (box.max.z + box.min.z) / 2 - rp.z, y0 = box.min.y - rp.y + r * 0.8, y1 = box.max.y - rp.y - r * 0.8;
      var n = y1 > y0 ? Math.min(6, 1 + Math.ceil((y1 - y0) / r)) : 1;
      for (var i = 0; i < n; i++) bodySpheres.push({ node: J.node, c: new V3(cx, n > 1 ? lerp(y0, y1, i / (n - 1)) : (y0 + y1) / 2, cz), r: r });
    });
    var latExtra = 0, latGoal = 0, lastPen = 0, sphW = new V3(), segP = new V3();

    // derived
    var ARM = UA.L + FA.L, ARMG = UA.R + FA.R + D.hand, H = D.spine / 2;
    var kA = ARM / 0.57, kG = ARMG / 0.638, kL = LEG / 0.875;
    var MAXLEAN = PROF.maxLean != null ? PROF.maxLean : (LEGS === 'biped' ? 1.4 : LEGS === 'hidden' ? 1.0 : 1.1);
    var STAND = D.pelvisY - (LEGS === 'biped' ? 0.03 * kL : 0);
    var CP = PROF.clearance != null ? PROF.clearance : Math.max(0.19 * kH, D.bodyHalfD + 0.07);      // pelvis centre to table edge
    var CF = 0.17 * Math.max(0.7, kH);                                                               // ankles to table edge
    var LAT = PROF.lat != null ? PROF.lat : Math.max(D.hipX + 0.13 * kH, D.bodyHalfW + 0.05);        // pelvis left of the cue
    var LEAN0 = Math.min(1.1, MAXLEAN);
    var RB = 1.105 * ARM, RT = 0.9 * D.spine * Math.sin(LEAN0), RT2 = 0.9 * D.spine * (Math.sin(Math.min(1.45, MAXLEAN)) - Math.sin(LEAN0));

    // ---- cue ----
    var cue = opts.cue || standInCue(), cueLen = cue.length;
    group.add(cue.group);

    // ---- daze stars (one instanced draw call) ----
    var starShape = new THREE.Shape();
    for (i = 0; i < 10; i++) {
      var sa0 = i / 10 * TAU + PI / 2, sr0 = i % 2 ? 0.017 : 0.04;
      if (i) starShape.lineTo(Math.cos(sa0) * sr0, Math.sin(sa0) * sr0); else starShape.moveTo(Math.cos(sa0) * sr0, Math.sin(sa0) * sr0);
    }
    var starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.012, bevelEnabled: false }); starGeo.translate(0, 0, -0.006);
    var starMat = new THREE.MeshStandardMaterial({ color: 0x241800, emissive: 0xffc22e, emissiveIntensity: 3.2, roughness: 0.5 });
    var stars = new THREE.InstancedMesh(starGeo, starMat, 5);
    stars.frustumCulled = false; stars.visible = false; stars.name = 'dazeStars';
    group.add(stars);
    var dummy = new THREE.Object3D();

    // ---- secondary motion for extra nodes (jaw, hat, tail1.., key, or anything listed in profile.extras) ----
    var extras = [];
    (function () {
      var cfg = PROF.extras || {}, seen = {};
      model.traverse(function (o) {
        var n = norm(o.name), c = null, k2;
        if (!n || seen[n]) return;
        for (k2 in cfg) if (norm(k2) === n) c = cfg[k2];
        if (!c) {
          var m = /^tail(\d*)$/.exec(n);
          if (m) c = { kind: 'sway', axis: 'z', amp: 0.07, speed: 2.2, phase: (+m[1] || 1) * 0.9 };
          else if (n === 'jaw') c = { kind: 'jaw', axis: 'x', amp: 0.35 };
          else if (n === 'key') c = { kind: 'spin', axis: 'z', speed: 2.5 };
          else if (n === 'hat') c = { kind: 'lag', amp: 1.2 };
        }
        if (!c || c.kind === 'none') return;
        seen[n] = 1;
        extras.push({ node: o, rest: o.quaternion.clone(), kind: c.kind, axis: new V3(c.axis === 'x' ? 1 : 0, c.axis === 'y' ? 1 : 0, (c.axis === 'z' || !c.axis) ? 1 : 0),
          amp: c.amp == null ? 0.1 : c.amp, speed: c.speed == null ? 2 : c.speed, phase: c.phase || 0, ang: 0 });
      });
    })();

    // ---- constants ----
    var OHX = CFG.OUTER_HALF_X, OHZ = CFG.OUTER_HALF_Z;
    var PATH_D = Math.max(0.5, CP + 0.12);   // walking line: distance outside the table's outer edge
    var VMAX = 2.4, ST = 0.5;                // walk speed, stance fraction of the gait cycle
    var WIND = 0.15, FLY = 0.30, BACK = 0.40, STROKE = 0.12, SHOOT_HOLD = 0.5, FOLLOW = 0.15, PULL = 0.22;
    var path = makePath(OHX, OHZ, PATH_D);
    function strideLen(v) { return LEGS === 'biped' ? (0.55 + 0.44 * v) * Math.min(1.15, Math.max(0.6, kL)) : LEGS === 'hidden' ? 0.34 + 0.16 * v : 0.5 + 0.25 * v; }

    // ---- state ----
    var state = 'idle', resumeState = 'idle', charge = 0, animT = 0;
    var tgt = null, cur = null;                 // shots { bx, bz, ang }
    var stT = makeStance(), stC = makeStance(), tgtDirty = false;
    var pp = {}, prm = {};
    var startPos = opts.start || { x: -OHX - PATH_D, z: 0.45 };
    var s = path.param(startPos.x, startPos.z, prm).s, vS = 0, walking = false;
    var rootOut = { x: 0, v: 0 }, yaw = { x: 0, v: 0 }, gait = { x: 0, v: 0 }, phase = 0;
    var W = { loco: { x: 1, v: 0 }, aim: { x: 0, v: 0 }, dazed: { x: 0, v: 0 }, win: { x: 0, v: 0 }, lose: { x: 0, v: 0 }, sulk: { x: 0, v: 0 } };
    var WK = { loco: 10, aim: 9, dazed: 15, win: 10, lose: 8, sulk: 4 };
    var pull = { x: 0, v: 0 }, shootT = -1, pull0 = 0;
    var rec = { x: 0, z: 0, vx: 0, vz: 0 };
    var starW = { x: 0, v: 0 }, wkW = { x: 0, v: 0 };
    var wk = { phase: 0, t: 0, arm: 0, target: new V3(), cb: null, p0: new V3(), q0: new Quat(), ax: new V3(), th: new V3() };
    var root = new V3(), F = new V3(0, 0, 1), Lf = new V3(1, 0, 0), lookAt = new V3(0, CFG.SURFACE_Y, 0);
    var addressing = false;
    path.point(s, pp); yaw.x = Math.atan2(-pp.nx, -pp.nz);

    var poses = { loco: makePose(), aim: makePose(), dazed: makePose(), win: makePose(), lose: makePose(), sulk: makePose() };
    var P = makePose();
    var GRIPY = STAND + D.spine - D.shoulderY - 0.457 * kG;                   // idle grip height
    var GN = Math.sqrt(1 + 0.045 * 0.045 + 0.02 * 0.02);
    var GIDLE = clamp(cueLen - (GRIPY - 0.012) * GN, 0.15, cueLen - 0.15);    // idle: the butt rests on the floor

    var T0 = new V3(), pelLo = new V3(), chLo = new V3(), chF = new V3(), spL = new V3(), P1 = new V3(), P2 = new V3(), Cc = new V3();
    var hip = new V3(), knee = new V3(), ank = new V3(), sh = new V3(), elb = new V3(), wr = new V3(), gripJ = new V3(), headJ = new V3();
    var cueTip = new V3(), cueD = new V3(0, -1, 0), cueC = new V3(), ikN = new V3(), ikB = new V3(), zh = new V3();
    var sfx = 0, sfz = 1, slx = 1, slz = 0;     // stance frame scratch

    function makeStance() {
      return { f: new V3(), l: new V3(), tip: new V3(), cueDir: new V3(), g: 1, wristL: new V3(), hLd: new V3(), hLn: new V3(), neck: new V3(),
        chest: new V3(), mid: new V3(), pel: new V3(), pelL: new V3(), chL: new V3(), elL: new V3(), elR: new V3(), look: new V3(),
        footL: new V3(), footR: new V3(), fLd: new V3(), fRd: new V3(), s: 0, out: 0, ex: 0 };
    }
    function fl(v, a, b, c) { return v.set(sfx * a + slx * b, c, sfz * a + slz * b); }
    function surfaceAt(x, z) { return CFG.SURFACE_Y + ((Math.abs(x) < CFG.L / 2 - 0.005 && Math.abs(z) < CFG.W / 2 - 0.005) ? 0 : CFG.RAIL_TOP_H); }
    function pushOut(v, c) {
      var px = OHX + c - Math.abs(v.x), pz = OHZ + c - Math.abs(v.z);
      if (px <= 0 || pz <= 0) return;
      if (px < pz) v.x = (v.x < 0 ? -1 : 1) * (OHX + c); else v.z = (v.z < 0 ? -1 : 1) * (OHZ + c);
    }

    /* Pool stance for a shot. Everything is laid out along the shot line: t = distance behind the ball. */
    function computeStance(shot, st) {
      var bx = shot.bx, bz = shot.bz;
      sfx = Math.sin(shot.ang); sfz = Math.cos(shot.ang); slx = sfz; slz = -sfx;       // left = up x forward
      var fx = sfx, fz = sfz, lx = slx, lz = slz;
      st.f.set(fx, 0, fz); st.l.set(lx, 0, lz);
      var tipT = R + 0.012;
      // cue elevation: enough to clear the rail behind the ball
      var tNose = rayExit(bx, bz, -fx, -fz, CFG.L / 2, CFG.W / 2);
      var tanE = clamp((CFG.RAIL_TOP_H + 0.022 - R) / Math.max(0.04, tNose - tipT), 0.07, 0.55);
      var cosE = 1 / Math.sqrt(1 + tanE * tanE), sinE = tanE * cosE;
      var tExit = rayExit(bx, bz, -fx, -fz, OHX, OHZ);
      var tb = clamp(tipT + 0.22, tipT + 0.09, Math.max(tipT + 0.09, tExit - 0.05));   // bridge point
      var LT = LAT + latExtra;
      var tOut = rayExit(bx + lx * LT, bz + lz * LT, -fx, -fz, OHX + CP, OHZ + CP);
      var tpI = tb + RB + RT, tp = Math.max(tpI, tOut), ex = tp - tpI;                  // ex > 0: must lean over the rail
      var e1 = Math.min(ex, RT2), e2 = Math.min(ex - e1, 0.07 * ARM);
      var tC = tp - RT - e1; tb = tC - RB - e2;
      var far = sm(ex / (RT2 + 0.07 * ARM + 1e-3));
      st.ex = ex;
      st.tip.set(bx - fx * tipT, CFG.BALL_Y, bz - fz * tipT);
      st.cueDir.set(-fx * cosE, sinE, -fz * cosE);
      var g = clamp((tC + 0.74 * ARM - tipT) / cosE, 0.3, cueLen - 0.12);
      // bridge hand (left): on the cloth or the rail, cue resting on the knuckles
      var bpx = bx - fx * tb, bpz = bz - fz * tb;
      var wx = bpx - fx * 0.10 + lx * 0.048, wz = bpz - fz * 0.10 + lz * 0.048;
      var sB = surfaceAt(bpx, bpz), sW = surfaceAt(wx, wz);
      var ky = Math.max(sB + 0.016, CFG.BALL_Y + (tb - tipT) * tanE - 0.024);
      var wy = Math.max(sW + 0.02, ky - 0.03);
      st.wristL.set(wx, wy, wz);
      st.hLd.set(fx * 0.1 - lx * 0.015, ky - wy, fz * 0.1 - lz * 0.015).normalize(); st.hLn.copy(UP);
      // feet + pelvis
      var ppx = bx - fx * tp + lx * LT, ppz = bz - fz * tp + lz * LT;
      st.footL.set(ppx + (fx * 0.26 + lx * 0.15) * kL, D.ankle, ppz + (fz * 0.26 + lz * 0.15) * kL); pushOut(st.footL, CF);
      st.footR.set(ppx - (fx * 0.30 + lx * 0.15) * kL, D.ankle, ppz - (fz * 0.30 + lz * 0.15) * kL); pushOut(st.footR, CF);
      fl(st.fLd, 0.92, 0.38, 0).normalize(); fl(st.fRd, 0.5, -0.87, 0).normalize();
      fl(st.pelL, 0.5, 0.86, 0).normalize();
      var py = lerp(0.89, 0.953, far) * D.pelvisY, dx, dz, hh;
      if (LEGS === 'biped') {
        var reach = LEG * 0.985, hy0 = N.pelvis.rest.y - (N.thigh_L || N.thigh_R).rest.y;
        dx = st.footL.x - (ppx + st.pelL.x * D.hipX); dz = st.footL.z - (ppz + st.pelL.z * D.hipX); hh = reach * reach - dx * dx - dz * dz;
        py = Math.min(py, D.ankle + Math.sqrt(Math.max(0.01, hh)) + hy0 * 0.85);
        dx = st.footR.x - (ppx - st.pelL.x * D.hipX); dz = st.footR.z - (ppz - st.pelL.z * D.hipX); hh = reach * reach - dx * dx - dz * dz;
        py = Math.min(py, D.ankle + Math.sqrt(Math.max(0.01, hh)) + hy0 * 0.85);
      }
      st.pel.set(ppx, py, ppz);
      // neck base: low over the cue, a little left of the line; limited by spine length and lean
      fl(st.neck, 0.62, -0.36, 0.70).normalize();
      var hy = CFG.BALL_Y + (tC - 0.07 - tipT) * tanE + lerp(2.55, 2.1, far) * D.headR;
      st.chest.set(bx - fx * tC + lx * LT * 0.32, hy - st.neck.y * D.neck, bz - fz * tC + lz * LT * 0.32);
      fl(st.chL, 0.35, 0.50, -0.79).normalize();
      var pass, drop = 0;
      for (pass = 0; pass < 2; pass++) {
        tv.subVectors(st.chest, st.pel);
        var d = tv.length(), dl = clamp(d, D.spine * 0.72, D.spine * 0.995);
        var hl = Math.hypot(tv.x, tv.z) || 1e-6, an = Math.atan2(hl, tv.y);
        if (an > MAXLEAN) { var nh = Math.sin(MAXLEAN) * d, ny = Math.cos(MAXLEAN) * d; tv.x *= nh / hl; tv.z *= nh / hl; tv.y = ny; }
        tv.multiplyScalar(dl / (tv.length() || 1));
        st.chest.copy(st.pel).add(tv);
        // crouch if the right shoulder ends up out of reach of the cue line
        if (pass === 0) {
          tv.normalize();
          tv2.copy(st.chL).addScaledVector(tv, -st.chL.dot(tv)).normalize();
          tv3.copy(st.chest).addScaledVector(tv2, -D.shoulderX).addScaledVector(tv, -D.shoulderY).sub(st.tip);
          var tq = tv3.dot(st.cueDir), hq = Math.sqrt(Math.max(0, tv3.lengthSq() - tq * tq));
          drop = clamp(hq - ARMG * 0.9, 0, 0.45 * D.pelvisY);
          if (drop < 1e-4) break;
          st.pel.y -= drop; st.chest.y -= drop;
        }
      }
      // spine control point: arched upward when the chord is shorter than the spine
      tv.subVectors(st.chest, st.pel);
      var dd = tv.length(); tv.multiplyScalar(1 / dd);
      tv2.copy(UP).addScaledVector(tv, -tv.y); if (tv2.lengthSq() < 1e-6) fl(tv2, -1, 0, 0); tv2.normalize();
      st.mid.addVectors(st.pel, st.chest).multiplyScalar(0.5).addScaledVector(tv2, Math.sqrt(Math.max(0, H * H - dd * dd / 4)));
      fl(st.elL, 0.1, 0.9, -0.35); fl(st.elR, -0.55, -0.1, 0.85);
      st.look.set(bx + fx * 0.55 - (st.chest.x + st.neck.x * D.neck), CFG.BALL_Y - (st.chest.y + st.neck.y * D.neck), bz + fz * 0.55 - (st.chest.z + st.neck.z * D.neck)).normalize();
      // approximate shoulders
      tv.subVectors(st.chest, st.mid).normalize();                                     // chest up
      tv2.copy(st.chL).addScaledVector(tv, -st.chL.dot(tv)).normalize();               // shoulders' left
      // right arm reach: if the grip is out of reach hold the cue further back; as a last resort slide the cue back
      tv3.copy(st.chest).addScaledVector(tv2, -D.shoulderX).addScaledVector(tv, -D.shoulderY);
      var rch = ARMG * 0.97;
      tx.subVectors(tv3, st.tip);
      var tPerp = tx.dot(st.cueDir), h2 = tx.lengthSq() - tPerp * tPerp;
      if (h2 < rch * rch) {
        var half = Math.sqrt(rch * rch - h2), tMin = tPerp - half, tMax = tPerp + half, gMax = cueLen - 0.07;
        if (g > tMax) g = Math.max(0.3, tMax);
        if (g < tMin) { if (tMin <= gMax) g = tMin; else { st.tip.addScaledVector(st.cueDir, tMin - gMax); g = gMax; } }
      } else g = clamp(tPerp, 0.3, cueLen - 0.07);
      st.g = g;
      // left arm: if the bridge is out of reach, support the cue with the left hand instead (two-handed hold)
      tv3.copy(st.chest).addScaledVector(tv2, D.shoulderX).addScaledVector(tv, -D.shoulderY);
      if (tv3.distanceTo(st.wristL) > ARM * 0.985) {
        tx.subVectors(tv3, st.tip);
        var ul = clamp(tx.dot(st.cueDir) - 0.25 * ARM, 0.12, Math.max(0.12, g - 0.22));
        st.wristL.copy(st.tip).addScaledVector(st.cueDir, ul); st.wristL.y -= 0.03;
        st.hLd.copy(st.cueDir).multiplyScalar(-1); st.hLn.set(0, -1, 0); fl(st.elL, -0.2, 0.6, -0.7);
      }
      path.param(ppx, ppz, prm); st.s = prm.s; st.out = prm.out;
    }

    // ---------------- pose generators (world space) ----------------
    function poseAim(p, st) {
      p.pel.copy(st.pel); p.mid.copy(st.mid); p.chest.copy(st.chest); p.pelL.copy(st.pelL); p.chL.copy(st.chL);
      p.neck.copy(st.neck); p.look.copy(st.look); p.headUp.copy(UP);
      p.handL.copy(st.wristL); p.hLd.copy(st.hLd); p.hLn.copy(st.hLn); p.elL.copy(st.elL);
      p.grip.copy(st.tip).addScaledVector(st.cueDir, st.g + pull.x); p.cueDir.copy(st.cueDir); p.cueG = st.g; p.elR.copy(st.elR);
      p.footL.copy(st.footL); p.footR.copy(st.footR); p.fLd.copy(st.fLd); p.fRd.copy(st.fRd); p.knL.copy(st.fLd); p.knR.copy(st.fRd);
    }
    function footLoco(pos, dir, kn, side, p, a) {
      var half = strideLen(Math.abs(vS)) * ST / 2, z, y, pitch, u, hgt = LEGS === 'biped' ? 1 : 0.45;
      if (p < ST) { u = p / ST; z = half * (1 - 2 * u); var lift = sm((u - 0.7) / 0.3); y = 0.07 * lift; pitch = u < 0.15 ? 0.3 * (1 - u / 0.15) : -0.6 * lift; }
      else { u = (p - ST) / (1 - ST); z = -half * Math.cos(PI * u); y = 0.07 * (1 - u) * (1 - u) + 0.08 * Math.sin(PI * u); pitch = lerp(-0.6, 0.3, sm(u)); }
      z *= a; y *= a * hgt * kL; pitch *= a * hgt;
      var w = side * D.hipX * (1.14 - 0.2 * a), toe = side * 0.16 * (1 - 0.6 * a), c = Math.cos(pitch);
      pos.set(root.x + F.x * z + Lf.x * w, D.ankle + y, root.z + F.z * z + Lf.z * w);
      dir.set((F.x + Lf.x * toe) * c, Math.sin(pitch), (F.z + Lf.z * toe) * c);
      kn.copy(F).addScaledVector(Lf, side * 0.1);
    }
    function standFeet(p, spread, toe) {
      spread *= D.hipX / 0.092;
      p.footL.set(root.x + Lf.x * spread, D.ankle, root.z + Lf.z * spread);
      p.footR.set(root.x - Lf.x * spread, D.ankle, root.z - Lf.z * spread);
      p.fLd.copy(F).addScaledVector(Lf, toe); p.fRd.copy(F).addScaledVector(Lf, -toe);
      p.knL.copy(F).addScaledVector(Lf, 0.1); p.knR.copy(F).addScaledVector(Lf, -0.1);
    }
    function shoulderApprox(out, p, side) { return out.copy(p.chest).addScaledVector(Lf, side * D.shoulderX).addScaledVector(UP, -D.shoulderY); }

    function poseLoco(p) {
      var a = gait.x, ph = phase * TAU, cs = Math.cos(ph), sn = Math.sin(ph), idle = 1 - a, t = animT;
      var sway = Math.sin(t * 0.6) * 0.02 * idle * kH, br = Math.sin(t * 1.8) * 0.004;
      var bob, lat, roll = 0, lean = 0.13;
      if (LEGS === 'biped') { bob = a * (-0.03 + 0.018 * Math.cos(2 * ph + 0.5)) * kL; lat = sway + a * 0.02 * Math.sin(ph - 0.25); }
      else if (LEGS === 'hidden') { bob = a * 0.012 * Math.cos(2 * ph); lat = sway + a * 0.035 * sn; roll = a * 0.11 * sn; lean = 0.06; }
      else { var hp = Math.abs(sn); bob = a * (0.11 * hp * hp - 0.02) * kH; lat = sway; lean = 0.10 + 0.12 * (hp - 0.5); }
      p.pel.set(root.x + Lf.x * lat, STAND - 0.006 * kH + bob, root.z + Lf.z * lat);
      p.pelL.copy(Lf).addScaledVector(F, (LEGS === 'biped' ? 0.16 : 0.05) * a * cs); p.pelL.y = sway * 1.5 / kH - roll;
      tv.copy(UP).addScaledVector(F, 0.05 * a).addScaledVector(Lf, -sway * 1.2 / kH + roll).normalize(); p.mid.copy(p.pel).addScaledVector(tv, H);
      tv.copy(UP).addScaledVector(F, lean * a + 0.015).addScaledVector(Lf, roll * 1.3).normalize(); p.chest.copy(p.mid).addScaledVector(tv, H); p.chest.y += br;
      p.chL.copy(Lf).addScaledVector(F, -0.2 * a * cs); p.chL.y = -roll * 0.6;
      p.neck.copy(UP).addScaledVector(F, 0.1).addScaledVector(Lf, -roll * 0.8);
      tv.set(lookAt.x - root.x, lookAt.y - (STAND + D.spine + D.neck), lookAt.z - root.z).normalize();
      p.look.copy(tv).multiplyScalar(lerp(1, 0.4, a)).addScaledVector(F, lerp(0.35, 1, a)); p.look.y -= 0.05 * a;
      p.headUp.copy(UP);
      var swing = -cs * a;
      shoulderApprox(tv2, p, 1);
      p.handL.copy(tv2).addScaledVector(Lf, (0.07 + 0.02 * a) * kA).addScaledVector(F, (0.03 + 0.24 * swing + 0.04 * a) * kA);
      p.handL.y += (-0.947 + 0.105 * a + 0.12 * a * Math.max(0, swing)) * ARM;
      p.hLd.set(0, -1, 0).addScaledVector(F, 0.25 + 0.5 * swing); p.hLn.copy(Lf); p.elL.copy(F).multiplyScalar(-1).addScaledVector(Lf, 0.4);
      shoulderApprox(tv2, p, -1);
      p.grip.copy(tv2).addScaledVector(Lf, -0.10 * kG).addScaledVector(F, (0.16 + 0.03 * a * cs) * kG); p.grip.y += (-0.457 + 0.10 * a) * kG;
      p.cueDir.set(0, -1, 0).addScaledVector(F, 0.045 + 0.16 * a).addScaledVector(Lf, 0.02);
      p.cueG = GIDLE;
      p.elR.copy(F).multiplyScalar(-1).addScaledVector(Lf, -0.6);
      footLoco(p.footL, p.fLd, p.knL, 1, frac(phase), a);
      footLoco(p.footR, p.fRd, p.knR, -1, frac(phase + 0.5), a);
    }
    function poseDazed(p) {
      var t = animT, w = t * 5.2, w1 = Math.sin(w), w2 = Math.cos(w), w3 = Math.sin(t * 3.1 + 1);
      p.pel.set(root.x, STAND - (LEGS === 'biped' ? 0.08 * kL : 0.03 * kH) + 0.018 * kH * Math.sin(w * 2), root.z).addScaledVector(F, 0.05 * kH * w1).addScaledVector(Lf, 0.06 * kH * w2);
      p.pelL.copy(Lf); p.pelL.y = 0.1 * w2;
      tv.copy(UP).addScaledVector(F, -0.12 * w1 + 0.05).addScaledVector(Lf, -0.14 * w2).normalize(); p.mid.copy(p.pel).addScaledVector(tv, H);
      tv.copy(UP).addScaledVector(F, 0.12 * Math.sin(w - 1.2) + 0.1).addScaledVector(Lf, 0.15 * Math.cos(w - 1.2)).normalize(); p.chest.copy(p.mid).addScaledVector(tv, H);
      p.chL.copy(Lf); p.chL.y = 0.16 * Math.cos(w - 1.2);
      p.neck.copy(UP).addScaledVector(F, 0.28 * Math.sin(w - 2.2)).addScaledVector(Lf, 0.32 * Math.cos(w - 2.2));
      p.look.copy(F).addScaledVector(Lf, 0.5 * Math.cos(w - 2.6)); p.look.y = 0.12 + 0.3 * Math.sin(w - 2.6);
      p.headUp.copy(UP).addScaledVector(Lf, 0.5 * Math.cos(w - 2.4)).addScaledVector(F, 0.2 * Math.sin(w - 2.4));
      shoulderApprox(tv2, p, 1);
      p.handL.copy(tv2).addScaledVector(Lf, 0.30 * kA).addScaledVector(F, 0.12 * kA); p.handL.y += (-0.30 + 0.09 * w1) * kA;
      p.hLd.copy(Lf).addScaledVector(UP, -0.6); p.hLn.copy(UP); p.elL.copy(Lf).addScaledVector(UP, -0.6).addScaledVector(F, -0.3);
      shoulderApprox(tv2, p, -1);
      p.grip.copy(tv2).addScaledVector(Lf, (-0.125 + 0.03 * w2) * kG).addScaledVector(F, (0.10 + 0.03 * w1) * kG); p.grip.y += (-0.60 + 0.03 * w2) * kG;
      p.cueDir.set(0, -0.75, 0).addScaledVector(F, 0.5 + 0.08 * w3).addScaledVector(Lf, -0.3 + 0.1 * w1);
      p.cueG = GIDLE;
      p.elR.copy(F).multiplyScalar(-1).addScaledVector(Lf, -0.8);
      standFeet(p, 0.17, 0.25);
      p.footL.addScaledVector(F, 0.04 * w3 * kL); p.footL.y += 0.03 * kL * Math.max(0, Math.sin(w + 0.5));
      p.footR.addScaledVector(F, -0.05 * w3 * kL); p.footR.y += 0.03 * kL * Math.max(0, -Math.sin(w + 0.5));
      p.knL.copy(F).addScaledVector(Lf, -0.45 * w1 - 0.1); p.knR.copy(F).addScaledVector(Lf, 0.45 * w1 + 0.1);
    }
    function poseWin(p) {
      var t = animT, bn = Math.abs(Math.sin(t * PI * 1.5)), hop = Math.max(0, bn - 0.3) * 0.11 * kH, pump = Math.sin(t * PI * 3);
      p.pel.set(root.x, STAND - (LEGS === 'biped' ? 0.04 * kL : 0) + bn * 0.035 * kH + hop, root.z);
      p.pelL.copy(Lf);
      tv.copy(UP).addScaledVector(F, -0.03).normalize(); p.mid.copy(p.pel).addScaledVector(tv, H);
      tv.copy(UP).addScaledVector(F, -0.10).normalize(); p.chest.copy(p.mid).addScaledVector(tv, H);
      p.chL.copy(Lf);
      p.neck.copy(UP).addScaledVector(F, -0.05);
      p.look.copy(F); p.look.y = 0.4; p.headUp.copy(UP);
      shoulderApprox(tv2, p, 1);
      p.handL.copy(tv2).addScaledVector(Lf, 0.10 * kA).addScaledVector(F, 0.14 * kA); p.handL.y += (0.26 + 0.10 * pump) * kA;
      p.hLd.copy(UP).addScaledVector(F, 0.1); p.hLn.copy(F).multiplyScalar(-1); p.elL.set(0, -1, 0).addScaledVector(Lf, 0.6).addScaledVector(F, 0.2);
      shoulderApprox(tv2, p, -1);
      p.grip.copy(tv2).addScaledVector(Lf, -0.08 * kG).addScaledVector(F, 0.04 * kG); p.grip.y += (0.50 + 0.05 * pump) * kG;
      p.cueDir.copy(Lf).addScaledVector(UP, 0.12 + 0.06 * pump); p.cueG = cueLen * 0.5;
      p.elR.copy(Lf).multiplyScalar(-1).addScaledVector(F, -0.3).addScaledVector(UP, -0.3);
      standFeet(p, 0.13, 0.22); p.footL.y += hop; p.footR.y += hop;
    }
    function poseLose(p) {
      var t = animT, shake = Math.sin(t * 4.2);
      p.pel.set(root.x, STAND - (LEGS === 'biped' ? 0.04 * kL : 0.01), root.z).addScaledVector(Lf, 0.01 * Math.sin(t * 0.8));
      p.pelL.copy(Lf);
      tv.copy(UP).addScaledVector(F, 0.10).normalize(); p.mid.copy(p.pel).addScaledVector(tv, H);
      tv.copy(UP).addScaledVector(F, 0.45).normalize(); p.chest.copy(p.mid).addScaledVector(tv, H); p.chest.y += Math.sin(t * 1.3) * 0.004;
      p.chL.copy(Lf);
      p.neck.set(0, 0.6, 0).addScaledVector(F, 0.75);
      p.look.copy(F).multiplyScalar(0.55).addScaledVector(Lf, 0.4 * shake); p.look.y = -0.8;
      p.headUp.copy(UP).addScaledVector(F, 0.6);
      shoulderApprox(tv2, p, 1);
      p.handL.copy(tv2).addScaledVector(Lf, 0.04 * kA).addScaledVector(F, 0.07 * kA); p.handL.y -= ARM * 0.96;
      p.hLd.set(0, -1, 0).addScaledVector(F, 0.1); p.hLn.copy(Lf); p.elL.copy(F).multiplyScalar(-1).addScaledVector(Lf, 0.3);
      shoulderApprox(tv2, p, -1);
      p.grip.copy(tv2).addScaledVector(Lf, -0.085 * kG).addScaledVector(F, 0.20 * kG); p.grip.y -= 0.47 * kG;
      p.cueDir.set(0, -1, 0).addScaledVector(F, 0.07); p.cueG = clamp(cueLen - (p.grip.y - 0.012) * Math.sqrt(1 + 0.07 * 0.07), 0.15, cueLen - 0.15);
      p.elR.copy(F).multiplyScalar(-1).addScaledVector(Lf, -0.5);
      standFeet(p, 0.11, 0.18);
    }

    // sulk (a shop victory celebration): heavier than 'lose' - slumped, chin on the chest, shoulders dropped, arms limp,
    // the cue dragging on the floor; a slow deep sigh every ~3.4 s and a sullen scuff of the right foot.
    function poseSulk(p) {
      var t = animT, cyc = (t % 3.4) / 3.4, sigh = cyc < 0.35 ? Math.sin(cyc / 0.35 * PI) : 0, slump = 1 - 0.35 * sigh;
      var scuffP = ((t + 1.7) % 3.4) / 3.4, scuff = scuffP < 0.22 ? Math.sin(scuffP / 0.22 * PI) : 0;
      p.pel.set(root.x, STAND - (LEGS === 'biped' ? 0.07 * kL : 0.025 * kH) + 0.01 * sigh * kH, root.z).addScaledVector(F, -0.03 * kH);
      p.pelL.copy(Lf); p.pelL.y = 0.04;
      tv.copy(UP).addScaledVector(F, 0.22 * slump).addScaledVector(Lf, 0.05).normalize(); p.mid.copy(p.pel).addScaledVector(tv, H);
      tv.copy(UP).addScaledVector(F, 0.75 * slump).addScaledVector(Lf, 0.06).normalize(); p.chest.copy(p.mid).addScaledVector(tv, H);
      p.chest.y += (-0.045 + 0.03 * sigh) * kH;                                          // the whole shoulder line sags
      p.chL.copy(Lf); p.chL.y = 0.07;                                                     // a sulky tilt
      p.neck.set(0, 0.35 + 0.25 * sigh, 0).addScaledVector(F, 0.95).addScaledVector(Lf, 0.12);
      p.look.copy(F).multiplyScalar(0.3).addScaledVector(Lf, 0.15 + 0.1 * Math.sin(t * 0.5)); p.look.y = -1;
      p.headUp.copy(UP).addScaledVector(F, 0.9).addScaledVector(Lf, 0.15);
      shoulderApprox(tv2, p, 1); tv2.y -= 0.03 * kH;
      p.handL.copy(tv2).addScaledVector(Lf, 0.02 * kA).addScaledVector(F, (0.12 + 0.02 * Math.sin(t * 1.1)) * kA); p.handL.y -= ARM * 0.99;
      p.hLd.set(0, -1, 0).addScaledVector(F, 0.15); p.hLn.copy(Lf); p.elL.copy(F).multiplyScalar(-1).addScaledVector(Lf, 0.25);
      shoulderApprox(tv2, p, -1); tv2.y -= 0.03 * kH;
      p.grip.copy(tv2).addScaledVector(Lf, -0.06 * kG).addScaledVector(F, 0.16 * kG); p.grip.y -= 0.53 * kG;
      p.cueDir.set(0, -1, 0).addScaledVector(F, 0.08).addScaledVector(Lf, 0.2);        // limp: butt on the floor, the tip drooping away
      p.cueG = clamp(cueLen - (p.grip.y - 0.012) * 1.0236, 0.15, cueLen - 0.15);
      p.elR.copy(F).multiplyScalar(-1).addScaledVector(Lf, -0.4);
      standFeet(p, 0.09, 0.1);
      p.footR.addScaledVector(F, 0.07 * scuff * kL).addScaledVector(Lf, -0.02 * scuff * kL); p.footR.y += 0.025 * scuff * kL;
      p.knL.copy(F).addScaledVector(Lf, 0.25); p.knR.copy(F).addScaledVector(Lf, -0.25);   // knees turned in
    }

    // ---------------- solver: pose -> joint world positions + rotations relative to rest ----------------
    function ik2(a, target, l1, l2, pole, mid, end) {
      ikN.subVectors(target, a);
      var d = ikN.length();
      if (d < 1e-5) { ikN.set(0, -1, 0); d = 1e-5; } else ikN.multiplyScalar(1 / d);
      var dc = clamp(d, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
      var x = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
      ikB.copy(pole).addScaledVector(ikN, -pole.dot(ikN));
      if (ikB.lengthSq() < 1e-8) { ikB.set(ikN.y, -ikN.x, 0); if (ikB.lengthSq() < 1e-8) ikB.set(1, 0, 0); }
      ikB.normalize();
      mid.copy(a).addScaledVector(ikN, x).addScaledVector(ikB, h);
      end.copy(a).addScaledVector(ikN, dc);
    }
    // point bone b (at world position `at`) along unit `dir`, with its rest-front towards zHint
    function aim(b, at, dir, zHint) { b.p.copy(at); frameQ(b.q, dir, zHint).multiply(b.fInv); }
    function childPos(out, b, child) { return out.subVectors(child.rest, b.rest).applyQuaternion(b.q).add(b.p); }

    function solve(p) {
      if (N.root) { N.root.p.set(root.x, 0, root.z); N.root.q.setFromAxisAngle(UP, yaw.x); }
      // pelvis
      T0.subVectors(p.mid, p.pel).normalize();
      pelLo.copy(p.pelL).addScaledVector(T0, -p.pelL.dot(T0)).normalize();
      tz.crossVectors(pelLo, T0); m4.makeBasis(pelLo, T0, tz);
      N.pelvis.p.copy(p.pel); N.pelvis.q.setFromRotationMatrix(m4);
      // spine chain up to the neck base
      tv.subVectors(p.chest, p.mid).normalize();
      chLo.copy(p.chL).addScaledVector(tv, -p.chL.dot(tv)).normalize();
      if (N.spine) {
        childPos(P1, N.pelvis, N.spine);
        tv2.addVectors(P1, p.chest).multiplyScalar(0.5); tv3.subVectors(p.mid, tv2);
        if (tv3.lengthSq() < 1e-6) tv3.crossVectors(T0, pelLo);
        ik2(P1, p.chest, D.b, D.c, tv3, P2, Cc);
        spL.addVectors(pelLo, chLo);
        tv.subVectors(P2, P1).normalize(); zh.crossVectors(spL, tv); aim(N.spine, P1, tv, zh);
      } else { childPos(P2, N.pelvis, N.chest); tv.subVectors(p.chest, P2).normalize(); Cc.copy(P2).addScaledVector(tv, D.c); }
      tv.subVectors(Cc, P2).normalize();
      chLo.copy(p.chL).addScaledVector(tv, -p.chL.dot(tv)).normalize();
      chF.crossVectors(chLo, tv); aim(N.chest, P2, tv, chF);
      // neck + head
      if (N.neck) { tv2.copy(p.neck).normalize(); aim(N.neck, Cc, tv2, chF); headJ.copy(Cc).addScaledVector(tv2, D.neck); }
      else childPos(headJ, N.chest, N.head);
      tv2.copy(p.look).normalize(); N.head.p.copy(headJ); lookQ(N.head.q, tv2, p.headUp);
      // legs
      solveLeg('L', p.footL, p.fLd, p.knL); solveLeg('R', p.footR, p.fRd, p.knR);
      // left arm (free / bridge hand)
      childPos(sh, N.chest, N.upperarm_L);
      ik2(sh, p.handL, UA.L, FA.L, p.elL, elb, wr);
      zh.copy(ikB).multiplyScalar(-1);
      tv.subVectors(elb, sh).normalize(); aim(N.upperarm_L, sh, tv, zh);
      tv.subVectors(wr, elb).normalize(); aim(N.forearm_L, elb, tv, zh);
      tv.copy(p.hLd).normalize(); zh.crossVectors(tv, p.hLn); aim(N.hand_L, wr, tv, zh);
      // right arm: the grip centre is the end effector (rigid wrist), so the cue stays in the hand
      childPos(sh, N.chest, N.upperarm_R);
      ik2(sh, p.grip, UA.R, FA.R + D.hand, p.elR, elb, gripJ);
      zh.copy(ikB).multiplyScalar(-1);
      tv.subVectors(elb, sh).normalize(); aim(N.upperarm_R, sh, tv, zh);
      tv.subVectors(gripJ, elb).normalize(); aim(N.forearm_R, elb, tv, zh);
      cueD.copy(p.cueDir).normalize();
      wr.copy(elb).addScaledVector(tv, FA.R);
      zh.copy(cueD).multiplyScalar(-1); aim(N.hand_R, wr, tv, zh);
      cueTip.copy(gripJ).addScaledVector(cueD, -p.cueG);
    }
    function solveLeg(s, foot, fdir, kn) {
      var fb = N['foot_' + s];
      if (hasLeg[s]) {
        var th = N['thigh_' + s], sn = N['shin_' + s];
        childPos(hip, N.pelvis, th);
        ik2(hip, foot, UL[s], LL[s], kn, knee, ank);
        zh.copy(ikB);
        tv.subVectors(knee, hip).normalize(); aim(th, hip, tv, zh);
        tv.subVectors(ank, knee).normalize(); aim(sn, knee, tv, zh);
        fb.p.copy(ank);
      } else if (fb) fb.p.copy(foot);
      if (fb) { tv2.copy(fdir).normalize(); lookQ(fb.q, tv2, UP); }
    }
    // write the solved world pose into the node hierarchy as local transforms
    function writeNodes() {
      for (var j = 0; j < bound.length; j++) {
        var b = bound[j], A = b.drv;
        qA.copy(A ? A.q : IDENT).multiply(b.prq).invert();
        b.node.quaternion.copy(qA).multiply(qB.copy(b.q).multiply(b.rq));
        if (b.translate) {
          if (A) tv.subVectors(b.p, A.p).applyQuaternion(qC.copy(A.q).invert()).add(A.rest); else tv.copy(b.p);
          b.node.position.copy(tv.applyMatrix4(b.pInv));
        }
      }
    }
    function placeCue(tip, dir) { cue.group.position.copy(tip); lookQ(cue.group.quaternion, dir, Math.abs(dir.y) > 0.9 ? F : UP); }

    // ---------------- per-frame update ----------------
    function isAimState() { return state === 'aim' || state === 'charge' || state === 'shoot'; }

    function update(dt, time) {
      dt = +dt || 0; if (dt < 0) dt = 0; if (dt > 0.05) dt = 0.05;
      animT += dt;
      var j, k2;

      // -- state timers --
      if (state === 'shoot') { shootT += dt; if (shootT > SHOOT_HOLD) { state = 'idle'; shootT = -1; } }
      if (tgt && tgtDirty) { computeStance(tgt, stT); tgtDirty = false; }

      // -- locomotion along the path --
      var canWalk = !!tgt && wk.phase === 0 && (state === 'idle' || state === 'aim' || state === 'charge');
      var ds = tgt ? path.delta(s, stT.s) : 0, ads = Math.abs(ds), vDes = 0;
      if (canWalk && !walking && ads > 0.35) walking = true;
      if (walking && canWalk) {
        if (ads < 0.04) walking = false;
        else if (W.aim.x < 0.12) vDes = (ds < 0 ? -1 : 1) * Math.min(VMAX, Math.sqrt(2 * 5.5 * ads) + 0.1);
      }
      vS += clamp(vDes - vS, -9 * dt, 9 * dt);
      s += vS * dt;
      if (!walking && canWalk) s += path.delta(s, stT.s) * (1 - Math.exp(-5 * dt));
      s = path.wrap(s);
      ds = tgt ? path.delta(s, stT.s) : 0; ads = Math.abs(ds);
      spring(gait, sm(Math.abs(vS) / 0.8), 10, dt);
      phase = frac(phase + Math.abs(vS) * dt / strideLen(Math.abs(vS)));
      path.point(s, pp);
      spring(rootOut, tgt ? stT.out * (walking ? 1 - sm((ads - 0.1) / 0.7) : 1) : 0, 7, dt);
      root.set(pp.x + pp.nx * rootOut.x, 0, pp.z + pp.nz * rootOut.x);

      // -- facing --
      if (tgt) lookAt.set(tgt.bx, CFG.SURFACE_Y, tgt.bz); else lookAt.set(0, CFG.SURFACE_Y, 0);
      var fx = -pp.nx * 0.6, fz = -pp.nz * 0.6, bxr = lookAt.x - root.x, bzr = lookAt.z - root.z, bl = Math.hypot(bxr, bzr) || 1;
      fx += bxr / bl * 0.7; fz += bzr / bl * 0.7;
      if (wk.phase > 0 || state === 'whack') { fx = wk.target.x - root.x; fz = wk.target.z - root.z; }
      else if (walking) {
        var kT = sm((ads - 0.15) / 0.55) * sm(Math.abs(vS) / 0.6), sg = (Math.abs(vS) > 0.05 ? vS : ds) < 0 ? -1 : 1;
        var fl2 = Math.hypot(fx, fz) || 1;
        fx = lerp(fx / fl2, pp.tx * sg, kT); fz = lerp(fz / fl2, pp.tz * sg, kT);
      }
      if (fx * fx + fz * fz > 1e-6) spring(yaw, yaw.x + wrapPi(Math.atan2(fx, fz) - yaw.x), 9, dt);
      F.set(Math.sin(yaw.x), 0, Math.cos(yaw.x)); Lf.set(F.z, 0, -F.x);

      // -- which shot the stance follows --
      var aimOK = !!tgt && !walking && isAimState() && wk.phase === 0;
      if (tgt) {
        if (!cur) cur = { bx: tgt.bx, bz: tgt.bz, ang: tgt.ang };
        else if (W.aim.x < 0.04) { cur.bx = tgt.bx; cur.bz = tgt.bz; cur.ang = tgt.ang; }
        else if (!walking && state !== 'shoot') {
          var kk = 1 - Math.exp(-9 * dt);
          cur.bx += (tgt.bx - cur.bx) * kk; cur.bz += (tgt.bz - cur.bz) * kk; cur.ang += wrapPi(tgt.ang - cur.ang) * kk;
        }
      }

      // -- stroke --
      if (state === 'shoot' && shootT >= 0) {
        var u = shootT / STROKE;
        pull.x = u < 1 ? lerp(pull0, -FOLLOW, u * u * (3 - 2 * u) * 0.35 + u * u * 0.65) : -FOLLOW + 0.02 * (1 - Math.exp(-(shootT - STROKE) * 9));
        pull.v = 0;
      } else {
        var pt = 0;
        if (state === 'charge') pt = 0.02 + PULL * charge + charge * (0.004 * Math.sin(animT * 41) + 0.003 * Math.sin(animT * 27.3));
        else if (state === 'aim' && W.aim.x > 0.9) pt = 0.03 * (0.5 - 0.5 * Math.cos(animT * 5.6));
        spring(pull, pt, 28, dt);
      }

      // -- blend weights --
      var base = state === 'dazed' ? 'dazed' : state === 'win' ? 'win' : state === 'lose' ? 'lose' : state === 'sulk' ? 'sulk' : aimOK ? 'aim' : 'loco';
      var sum = 0;
      for (k2 in W) { spring(W[k2], k2 === base ? 1 : 0, WK[base] > WK[k2] ? WK[base] : WK[k2], dt); if (W[k2].x < 0) W[k2].x = 0; sum += W[k2].x; }
      poseClear(P);
      for (k2 in W) {
        var w = W[k2].x / sum;
        if (w < 1e-4) continue;
        var pz = poses[k2];
        if (k2 === 'loco') poseLoco(pz);
        else if (k2 === 'aim') { computeStance(cur, stC); poseAim(pz, stC); }
        else if (k2 === 'dazed') poseDazed(pz);
        else if (k2 === 'win') poseWin(pz);
        else if (k2 === 'sulk') poseSulk(pz);
        else poseLose(pz);
        poseAdd(P, pz, w);
      }
      addressing = aimOK && state !== 'shoot' && W.aim.x > 0.93 &&
        Math.abs(wrapPi(tgt.ang - cur.ang)) < 0.03 && Math.abs(tgt.bx - cur.bx) + Math.abs(tgt.bz - cur.bz) < 0.012;

      // -- hit recoil (under-damped spring, sub-stepped) --
      var rl = 0;
      if (rec.x || rec.z || rec.vx || rec.vz) {
        var n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
        for (j = 0; j < n; j++) {
          rec.vx += (-170 * rec.x - 8.5 * rec.vx) * h; rec.vz += (-170 * rec.z - 8.5 * rec.vz) * h;
          rec.x += rec.vx * h; rec.z += rec.vz * h;
        }
        if (Math.abs(rec.x) + Math.abs(rec.z) + (Math.abs(rec.vx) + Math.abs(rec.vz)) * 0.1 < 1e-4) rec.x = rec.z = rec.vx = rec.vz = 0;
        rl = Math.hypot(rec.x, rec.z);
        P.pel.x += rec.x * 0.25; P.pel.z += rec.z * 0.25; P.pel.y -= rl * 0.3;
        P.mid.x += rec.x * 0.45; P.mid.z += rec.z * 0.45; P.mid.y -= rl * 0.3;
        P.chest.x += rec.x * 0.9; P.chest.z += rec.z * 0.9; P.chest.y -= rl * 0.4;
        P.neck.x += rec.x * 5; P.neck.z += rec.z * 5;
        P.headUp.x += rec.x * 5; P.headUp.z += rec.z * 5;
        P.look.y += rl * 2;
        P.handL.x += rec.x * 0.8; P.handL.z += rec.z * 0.8; P.grip.x += rec.x * 0.6; P.grip.z += rec.z * 0.6;
      }

      // -- whack: throwing arm overlay --
      spring(wkW, (wk.phase > 0 && state === 'whack') ? 1 : 0, wk.phase > 0 ? 30 : 12, dt);
      if (wk.phase > 0) wk.t += dt;
      if (wkW.x > 1e-3) {
        var ww = clamp(wkW.x, 0, 1);
        wk.th.set(wk.target.x - root.x, 0, wk.target.z - root.z);
        if (wk.th.lengthSq() < 1e-6) wk.th.copy(F); wk.th.normalize();
        if (wk.phase > 1) wk.arm = Math.min(1, wk.arm + dt / 0.09);
        var ar = sm(wk.arm);
        tv.copy(P.chest).addScaledVector(Lf, -D.shoulderX).addScaledVector(UP, -D.shoulderY);
        tv2.copy(tv).addScaledVector(wk.th, lerp(-0.22, 0.50, ar) * kG).addScaledVector(Lf, -0.06 * kG); tv2.y += lerp(0.30, 0.06, ar) * kG;
        P.grip.lerp(tv2, ww);
        tv2.copy(wk.th).multiplyScalar(lerp(0.85, 0.25, ar)); tv2.y = lerp(-0.5, -0.95, ar);
        P.cueDir.normalize().lerp(tv2, ww);
        tv2.copy(UP).addScaledVector(Lf, -0.7).addScaledVector(wk.th, -0.3); P.elR.lerp(tv2, ww);
        P.chL.addScaledVector(wk.th, ww * lerp(0.55, -0.45, ar));
        P.chest.addScaledVector(wk.th, ww * lerp(-0.06, 0.12, ar) * kH); P.mid.addScaledVector(wk.th, ww * lerp(-0.02, 0.05, ar) * kH);
        P.look.lerp(tv2.subVectors(wk.target, P.chest).normalize(), ww * 0.8);
      }

      // -- solve the skeleton and write it into the model --
      solve(P);
      writeNodes();
      // -- keep the cue out of the torso: measure, then widen the stance (grows fast, relaxes slowly) --
      if (bodySpheres.length && wk.phase < 2) {
        model.updateMatrixWorld(true);
        var pen = 0;
        for (var si = 0; si < bodySpheres.length; si++) {
          var bs = bodySpheres[si];
          sphW.copy(bs.c).applyMatrix4(bs.node.matrixWorld);
          var tt = clamp(segP.subVectors(sphW, cueTip).dot(cueD), 0, cueLen);
          segP.copy(cueTip).addScaledVector(cueD, tt);
          pen = Math.max(pen, bs.r + 0.025 - sphW.distanceTo(segP));
        }
        lastPen = pen;
        if (pen > 0) latGoal = Math.min(0.45, latExtra + pen + 0.01);
        else latGoal = Math.max(0, latGoal - dt * 0.004);
        latExtra = latGoal > latExtra ? latGoal : latExtra + (latGoal - latExtra) * Math.min(1, dt * 1.5);
      }

      // -- cue: in the hand, or flying --
      if (wk.phase === 1 && wk.t >= WIND) {            // release
        wk.phase = 2; wk.t -= WIND; wk.arm = 0;
        wk.p0.copy(cueTip).addScaledVector(cueD, cueLen / 2);
        lookQ(wk.q0, cueD, UP);
        wk.ax.crossVectors(UP, tv.subVectors(wk.target, wk.p0).setY(0).normalize()).normalize();
      }
      if (wk.phase === 2 && wk.t >= FLY) {             // impact
        wk.phase = 3; wk.t -= FLY;
        var cb = wk.cb; wk.cb = null; if (cb) cb();
      }
      if (wk.phase === 3 && wk.t >= BACK) {            // caught
        wk.phase = 0; wk.t = 0;
        if (state === 'whack') setStateInternal(resumeState);
      }
      if (wk.phase >= 2) {
        var tau;
        if (wk.phase === 2) {
          tau = wk.t / FLY;
          cueC.lerpVectors(wk.p0, wk.target, tau); cueC.y += 0.10 * 4 * tau * (1 - tau);
          qA.setFromAxisAngle(wk.ax, 5 * PI * tau).multiply(wk.q0);
        } else {
          tau = wk.t / BACK;
          tv.copy(cueTip).addScaledVector(cueD, cueLen / 2);                      // where the cue belongs in the hand
          tv2.addVectors(wk.target, tv).multiplyScalar(0.5); tv2.y += 0.55; tv2.addScaledVector(wk.ax, 0.45);
          var a0 = (1 - tau) * (1 - tau), a1 = 2 * tau * (1 - tau), a2 = tau * tau;
          cueC.set(0, 0, 0).addScaledVector(wk.target, a0).addScaledVector(tv2, a1).addScaledVector(tv, a2);
          qA.setFromAxisAngle(wk.ax, 5 * PI + 4 * PI * tau).multiply(wk.q0);
          lookQ(qB, cueD, Math.abs(cueD.y) > 0.9 ? F : UP);
          qA.slerp(qB, sm((tau - 0.6) / 0.4));
        }
        cue.group.quaternion.copy(qA);
        tv.set(0, 0, 1).applyQuaternion(qA);
        cue.group.position.copy(cueC).addScaledVector(tv, -cueLen / 2);
      } else placeCue(cueTip, cueD);

      // -- stars: orbit above the head --
      spring(starW, state === 'dazed' ? 1 : 0, 14, dt);
      if (starW.x > 0.02) {
        stars.visible = true;
        var orb = Math.max(0.17, D.headR * 1.25);
        for (j = 0; j < 5; j++) {
          var sa = animT * 4.4 + j * TAU / 5;
          dummy.position.set(headJ.x + Math.cos(sa) * orb, headJ.y + D.headR + 0.10 + 0.025 * Math.sin(animT * 6 + j * 1.7), headJ.z + Math.sin(sa) * orb);
          dummy.rotation.set(0.25 * Math.sin(animT * 5 + j), animT * 7 + j * 1.3, 0.2 * Math.cos(animT * 4 + j));
          dummy.scale.setScalar(Math.max(0.001, starW.x) * (0.85 + 0.2 * Math.sin(animT * 9 + j * 2.1)));
          dummy.updateMatrix(); stars.setMatrixAt(j, dummy.matrix);
        }
        stars.instanceMatrix.needsUpdate = true;
      } else stars.visible = false;

      // -- secondary motion on extra nodes --
      for (j = 0; j < extras.length; j++) {
        var e = extras[j], ang = 0;
        if (e.kind === 'spin') { e.ang += dt * e.speed * (1 + 2 * (state === 'charge' ? charge : 0) + gait.x); ang = e.ang; }
        else if (e.kind === 'sway') ang = e.amp * (Math.sin(animT * e.speed + e.phase) * (0.5 + 0.8 * gait.x + starW.x) + rl * 3);
        else if (e.kind === 'jaw') ang = e.amp * (starW.x * (0.7 + 0.3 * Math.sin(animT * 9)) + W.win.x * (0.5 + 0.5 * Math.sin(animT * 9.4)));
        else if (e.kind === 'lag') ang = e.amp * (rl * 2 + starW.x * 0.12 * Math.sin(animT * 5.2));
        e.node.quaternion.copy(e.rest).multiply(qA.setFromAxisAngle(e.axis, ang));
      }
    }

    // ---------------- API ----------------
    function setStateInternal(st) {
      if (st === state) return;
      if (st === 'shoot') { shootT = 0; pull0 = pull.x; } else shootT = -1;
      state = st;
    }
    function setState(st) {
      if (['idle', 'aim', 'charge', 'shoot', 'dazed', 'whack', 'win', 'lose', 'sulk'].indexOf(st) < 0) return;
      if (st === 'whack') { if (state !== 'whack') whack(null, null); return; }
      if (state === 'whack') {
        if (st === 'dazed' || st === 'win' || st === 'lose' || st === 'sulk') { if (wk.phase === 1) { wk.phase = 0; wk.cb = null; } setStateInternal(st); }
        else resumeState = st;       // applied when the cue is back in the hand
        return;
      }
      setStateInternal(st);
    }
    function whack(target, onImpact) {
      if (wk.phase > 0) { if (onImpact && !wk.cb && wk.phase < 3) wk.cb = onImpact; return; }
      if (state !== 'whack') resumeState = state;
      if (target) wk.target.copy(target); else wk.target.set(root.x + F.x * 2, D.height * 0.8, root.z + F.z * 2);
      wk.cb = onImpact || null; wk.phase = 1; wk.t = 0; wk.arm = 0;
      shootT = -1; state = 'whack';
    }

    var api = {
      group: group, model: model, cue: cue,
      rig: { nodes: N, dims: D, legs: LEGS, profile: PROF, extras: extras },
      setShot: function (o) {
        var l = Math.hypot(o.dirX, o.dirZ);
        var ang = l > 1e-6 ? Math.atan2(o.dirX, o.dirZ) : (tgt ? tgt.ang : 0);
        if (!tgt) tgt = { bx: 0, bz: 0, ang: 0 };
        tgt.bx = o.ballX; tgt.bz = o.ballZ; tgt.ang = ang; tgtDirty = true;
      },
      setState: setState,
      getState: function () { return state; },
      setCharge: function (r) { charge = clamp(+r || 0, 0, 1); },
      isAddressing: function () { return addressing; },
      isWalking: function () { return walking; },
      update: update,
      getHeadPosition: function (v) { return (v || new V3()).copy(headJ); },
      whack: whack,
      hitReact: function (dx, dz) {     // (dx, dz): direction the blow CAME FROM (towards the attacker); recoil goes the other way
        var l = Math.hypot(dx, dz);
        if (l < 1e-6) { dx = F.x; dz = F.z; l = 1; }
        rec.vx -= dx / l * 3.4; rec.vz -= dz / l * 3.4;
      },
      debug: function () {
        var meshes = 0, tris = 0;
        group.traverse(function (o) { if (o.isMesh && o.visible !== false) { meshes++; var g = o.geometry; tris += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); } });
        function r3(v) { return [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)]; }
        return { state: state, walking: walking, addressing: addressing, legs: LEGS, s: +s.toFixed(3), root: [+root.x.toFixed(3), +root.z.toFixed(3)], aimW: +W.aim.x.toFixed(3),
          meshes: meshes, tris: Math.round(tris), head: r3(headJ), cueTip: r3(cue.group.position), grip: r3(gripJ), ex: +stC.ex.toFixed(3), g: +stC.g.toFixed(3),
          dims: { height: +D.height.toFixed(3), pelvisY: +D.pelvisY.toFixed(3), spine: +D.spine.toFixed(3), arm: +ARM.toFixed(3), leg: +LEG.toFixed(3), CP: +CP.toFixed(3), LAT: +LAT.toFixed(3), latExtra: +latExtra.toFixed(3), pen: +lastPen.toFixed(3), spheres: bodySpheres.length, headR: +D.headR.toFixed(3) } };
      }
    };
    update(0, 0);
    return api;
  }

  DC.Characters = {
    buildOpponent: buildOpponent,
    placeholderModel: placeholderModel,
    DIMS: DIMS, JOINTS: ORDER,
    geo: { loft: loft, limbGeo: limbGeo, blockGeo: blockGeo }
  };
})();
