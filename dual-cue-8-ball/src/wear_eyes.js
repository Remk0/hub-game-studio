/* Dual Cue 8 Ball — wearables: EYEWEAR.
 * Built in UNIT HEAD SPACE (see src/wear.js): head = sphere r 0.5 at origin, +Z = face, eyes at (±0.18, 0.08, 0.47).
 * Frames sit just in front of the eyes (lens plane z ≈ 0.53); arms run back along the head sides to z ≈ 0, x ≈ ±0.5.
 * Lenses: MeshStandardMaterial, transparent + env reflections (no transmission — too costly).
 * Ids: round, aviator, star, threed, monocle, shades, visor.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  if (!DC.Wear) { console.error('wear_eyes.js: load src/wear.js first'); return; }
  var V3 = THREE.Vector3, DS = THREE.DoubleSide;
  var EY = 0.08, LZ = 0.53;   // eye height, lens plane

  // Hex colours below are authored as sRGB. r147 runs in legacy colour mode (hex taken as linear), which washes
  // them out under sRGB output, so convert each item's material colours once after building.
  var LEGACY = !THREE.ColorManagement || THREE.ColorManagement.legacyMode !== false;
  function reg(id, build) {
    DC.Wear.register('eyes', id, function (opts) {
      var o = build(opts || {});
      if (LEGACY) {
        var seen = [];
        o.traverse(function (m) {
          var mt = m.material; if (!mt || seen.indexOf(mt) >= 0) return; seen.push(mt);
          if (mt.color) mt.color.convertSRGBToLinear();
          if (mt.emissive) mt.emissive.convertSRGBToLinear();
        });
      }
      return o;
    });
  }

  // ---------- helpers ----------
  function metal(color, rough, extra) {
    var m = new THREE.MeshStandardMaterial({ color: color, metalness: 1, roughness: rough == null ? 0.3 : rough, envMapIntensity: 1.2 });
    if (extra) for (var k in extra) m[k] = extra[k];
    return m;
  }
  function plastic(color, rough) { return new THREE.MeshStandardMaterial({ color: color, metalness: 0, roughness: rough == null ? 0.35 : rough }); }
  function glass(color, opacity, metalness, rough) {
    return new THREE.MeshStandardMaterial({ color: color, transparent: true, opacity: opacity, metalness: metalness == null ? 0.3 : metalness,
      roughness: rough == null ? 0.04 : rough, envMapIntensity: 1.6, side: DS, depthWrite: false });
  }
  function mesh(g, m, x, y, z) { var o = new THREE.Mesh(g, m); if (x != null) o.position.set(x, y, z); return o; }
  function tube(points, r, segs, radial, closed) {
    var c = new THREE.CatmullRomCurve3(points, !!closed, 'centripetal');
    return new THREE.TubeGeometry(c, segs || 24, r, radial || 6, !!closed);
  }
  // Pair of temple arms from hinge (±hx, hy, hz) back over the ears to z ≈ -0.06.
  function arms(mat, hx, hy, hz, r, flat) {
    var g = new THREE.Group();
    [1, -1].forEach(function (s) {
      var pts = [new V3(s * hx, hy, hz), new V3(s * (hx + 0.07), hy - 0.005, hz - 0.12),
                 new V3(s * 0.505, EY, 0.2), new V3(s * 0.52, EY - 0.01, 0.02), new V3(s * 0.51, EY - 0.08, -0.07)];
      g.add(mesh(tube(pts, r || 0.009, 20, flat ? 4 : 6), mat));
    });
    return g;
  }
  function wrapZ(x) { return LZ - 0.16 * x * x; }   // gentle face curvature of the lens plane
  // Bend a flat geometry (built at z=0) onto the curved lens plane.
  function bend(geo, cx, cy) {
    var p = geo.attributes.position;
    for (var i = 0; i < p.count; i++) { var x = p.getX(i) + cx, y = p.getY(i) + cy; p.setXYZ(i, x, y, p.getZ(i) + wrapZ(x)); }
    p.needsUpdate = true; geo.computeVertexNormals(); return geo;
  }
  function bridge(mat, w, y, r, sag) {
    return mesh(tube([new V3(-w, y, wrapZ(w)), new V3(0, y + (sag || 0.025), LZ + 0.005), new V3(w, y, wrapZ(w))], r || 0.008, 12, 6), mat);
  }

  // ---------- round: thin wire round glasses ----------
  reg('round', function () {
    var g = new THREE.Group();
    var wire = metal(0xb89a5e, 0.25), lens = glass(0xdde8f0, 0.16, 0.6, 0.02);
    var R = 0.125;
    [1, -1].forEach(function (s) {
      var cx = s * 0.19;
      var pts = []; for (var i = 0; i < 28; i++) { var a = i / 28 * Math.PI * 2, x = cx + Math.cos(a) * R; pts.push(new V3(x, EY + Math.sin(a) * R, wrapZ(x))); }
      g.add(mesh(tube(pts, 0.0065, 56, 5, true), wire));
      g.add(mesh(bend(new THREE.CircleGeometry(R, 32), cx, EY), lens));
    });
    g.add(bridge(wire, 0.19 - R, EY + 0.02, 0.006, 0.03));
    g.add(arms(wire, 0.19 + R, EY + 0.01, wrapZ(0.315), 0.006));
    return g;
  });

  // ---------- aviator: gold aviators, gradient tinted lenses ----------
  function teardrop(s) {   // aviator lens outline (local, character side sign s)
    return function (u) {
      var a = u * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      var inner = c * s < 0 ? -c * s : 0;                       // 0 outer .. 1 toward the nose
      var x = 0.135 * c;
      var y = sn > 0 ? 0.085 * Math.pow(sn, 0.6) : -0.13 * Math.pow(-sn, 0.85) * (1 + 0.18 * inner);
      return { x: x, y: y + 0.01 };
    };
  }
  reg('aviator', function () {
    var g = new THREE.Group();
    var gold = metal(0xe0b450, 0.18);
    var lensMat = glass(0xffffff, 1, 0.5, 0.03); lensMat.vertexColors = true;
    [1, -1].forEach(function (s) {
      var cx = s * 0.19, fn = teardrop(s), N = 40, pts = [], shape = new THREE.Shape();
      for (var i = 0; i < N; i++) {
        var p = fn(i / N), x = cx + p.x;
        pts.push(new V3(x, EY + p.y, wrapZ(x)));
        if (i === 0) shape.moveTo(p.x, p.y); else shape.lineTo(p.x, p.y);
      }
      g.add(mesh(tube(pts, 0.0075, 80, 5, true), gold));
      var lg = new THREE.ShapeGeometry(shape, 1), pos = lg.attributes.position, col = [];
      for (var k = 0; k < pos.count; k++) {   // vertical gradient: dark amber-brown on top -> pale rose at the bottom
        var t = THREE.MathUtils.clamp((pos.getY(k) + 0.14) / 0.25, 0, 1);
        col.push(0.1 + 0.75 * (1 - t), 0.05 + 0.4 * (1 - t), 0.02 + 0.28 * (1 - t), 0.18 + 0.76 * t * t);
      }
      lg.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
      g.add(mesh(bend(lg, cx, EY), lensMat));
    });
    g.add(bridge(gold, 0.06, EY + 0.1, 0.008, 0.012));     // brow bar
    g.add(bridge(gold, 0.06, EY + 0.06, 0.007, 0.02));     // nose bridge
    g.add(arms(gold, 0.33, EY + 0.08, wrapZ(0.33), 0.007));
    return g;
  });

  // ---------- star: pink star-shaped party glasses ----------
  function starShape(ro, ri, cx, cy) {
    var s = new THREE.Shape();
    for (var i = 0; i < 10; i++) {
      var a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? ri : ro, x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
    }
    s.closePath(); return s;
  }
  reg('star', function () {
    var g = new THREE.Group();
    var pink = new THREE.MeshStandardMaterial({ color: 0xff4fb0, roughness: 0.28, metalness: 0.05, emissive: 0x501030, emissiveIntensity: 0.4 });
    var lens = glass(0xff7ad0, 0.38, 0.4, 0.03);
    [1, -1].forEach(function (s) {
      var cx = s * 0.2, frame = starShape(0.19, 0.085, 0, 0), hole = new THREE.Path();
      var inner = starShape(0.135, 0.058, 0, 0).getPoints(); inner.reverse(); hole.setFromPoints(inner); frame.holes.push(hole);
      var fg = new THREE.ExtrudeGeometry(frame, { depth: 0.025, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 1, curveSegments: 1 });
      fg.translate(0, 0, -0.02); fg.rotateZ(-s * 0.08); g.add(mesh(bend(fg, cx, EY + 0.01), pink));
      var lg = new THREE.ShapeGeometry(starShape(0.14, 0.06, 0, 0)); lg.rotateZ(-s * 0.08); g.add(mesh(bend(lg, cx, EY + 0.01), lens));
    });
    g.add(bridge(pink, 0.08, EY + 0.03, 0.014, 0.015));
    g.add(arms(pink, 0.34, EY + 0.03, wrapZ(0.34) - 0.01, 0.012));
    return g;
  });

  // ---------- threed: red/blue cinema 3D glasses, white card frame ----------
  reg('threed', function () {
    var g = new THREE.Group();
    var card = new THREE.MeshStandardMaterial({ color: 0xf4f2ec, roughness: 0.85, side: DS });
    var fr = new THREE.Shape();
    fr.moveTo(-0.36, 0.1); fr.lineTo(0.36, 0.1); fr.lineTo(0.37, -0.03); fr.quadraticCurveTo(0.34, -0.12, 0.24, -0.12);
    fr.lineTo(0.1, -0.12); fr.quadraticCurveTo(0.04, -0.12, 0.035, -0.06); fr.quadraticCurveTo(0, -0.03, -0.035, -0.06);
    fr.quadraticCurveTo(-0.04, -0.12, -0.1, -0.12); fr.lineTo(-0.24, -0.12); fr.quadraticCurveTo(-0.34, -0.12, -0.37, -0.03); fr.closePath();
    function hole(cx) { var h = new THREE.Path(); h.moveTo(cx - 0.12, 0.065); h.lineTo(cx + 0.12, 0.065); h.lineTo(cx + 0.12, -0.075); h.lineTo(cx - 0.12, -0.075); h.closePath(); return h; }
    fr.holes.push(hole(0.19), hole(-0.19));
    var fg = new THREE.ExtrudeGeometry(fr, { depth: 0.008, bevelEnabled: false, curveSegments: 4 });
    g.add(mesh(bend(fg, 0, EY), card));
    // red on the character's left (+X), cyan-blue on the right
    [[0.19, 0xff2030], [-0.19, 0x1a6cff]].forEach(function (d) {
      var lg = new THREE.PlaneGeometry(0.25, 0.15, 6, 1);
      var m = glass(d[1], 0.78, 0.1, 0.08); m.emissive = new THREE.Color(d[1]); m.emissiveIntensity = 0.18;
      g.add(mesh(bend(lg, d[0], EY - 0.005), m));
    });
    // flat card temples
    [1, -1].forEach(function (s) {
      var tg = new THREE.PlaneGeometry(0.5, 0.06, 8, 1), p = tg.attributes.position;
      for (var i = 0; i < p.count; i++) {
        var u = (p.getX(i) + 0.25) / 0.5, z = wrapZ(0.37) - 0.01 - u * 0.48, x = s * (0.37 + 0.14 * Math.sin(u * Math.PI / 2));
        p.setXYZ(i, x, EY + 0.03 + p.getY(i) - (u > 0.85 ? (u - 0.85) * 0.5 : 0), z);
      }
      tg.computeVertexNormals(); g.add(mesh(tg, card));
    });
    return g;
  });

  // ---------- monocle: gold monocle on the left eye + dangling chain ----------
  reg('monocle', function () {
    var g = new THREE.Group();
    var gold = metal(0xe8b84a, 0.16), lens = glass(0xe8f2ff, 0.14, 0.7, 0.01);
    var cx = 0.18, cy = EY + 0.005, z = LZ - 0.01, R = 0.115;
    var ring = mesh(new THREE.TorusGeometry(R, 0.014, 8, 40), gold, cx, cy, z); g.add(ring);
    var ring2 = mesh(new THREE.TorusGeometry(R - 0.012, 0.005, 6, 40), gold, cx, cy, z + 0.006); g.add(ring2);
    g.add(mesh(new THREE.CircleGeometry(R - 0.01, 32), lens, cx, cy, z));
    // eyelet at the outer-lower edge
    var ea = -0.75, ex = cx + Math.cos(ea) * (R + 0.02), ey = cy + Math.sin(ea) * (R + 0.02);
    var eye = mesh(new THREE.TorusGeometry(0.013, 0.004, 5, 10), gold, ex, ey, z); eye.rotation.y = Math.PI / 2; g.add(eye);
    // chain: pivot at eyelet, links hang along a lazy curve down and back toward the collar
    var pivot = new THREE.Group(); pivot.position.set(ex, ey, z); g.add(pivot);
    var curve = new THREE.QuadraticBezierCurve3(new V3(0, 0, 0), new V3(0.07, -0.26, 0.03), new V3(0.17, -0.33, -0.12));
    var linkG = new THREE.TorusGeometry(0.011, 0.0032, 4, 8), n = 18, prev = curve.getPoint(0);
    for (var i = 1; i <= n; i++) {
      var p = curve.getPoint(i / n), l = mesh(linkG, gold, p.x, p.y, p.z);
      l.lookAt(new V3().copy(p).add(new V3().subVectors(p, prev))); l.rotateZ(i % 2 ? 0 : Math.PI / 2);
      pivot.add(l); prev = p;
    }
    g.userData.update = function (dt, t) {
      pivot.rotation.z = Math.sin(t * 1.7) * 0.09;
      pivot.rotation.x = Math.sin(t * 1.1 + 0.7) * 0.07;
    };
    return g;
  });

  // ---------- shades: wraparound mirror sunglasses ----------
  reg('shades', function () {
    var g = new THREE.Group();
    var RAD = 0.56, T0 = -1.18, TL = 2.36, H = 0.19;
    var lg = new THREE.CylinderGeometry(RAD, RAD, H, 40, 6, true, T0, TL), p = lg.attributes.position;
    for (var i = 0; i < p.count; i++) {
      var x = p.getX(i), y = p.getY(i), z = p.getZ(i), th = Math.atan2(x, z), side = Math.abs(th) / (TL / 2);
      var v = y / H + 0.5;                                    // 0 bottom .. 1 top
      var bot = -0.075 + 0.05 * side * side;                  // sides taper up
      var nose = Math.exp(-Math.pow(th / 0.16, 2)) * 0.075;   // notch for the nose
      bot += nose;
      var top = 0.085 - 0.02 * side * side;
      p.setY(i, EY + bot + v * (top - bot));
    }
    lg.computeVertexNormals();
    var mirror = new THREE.MeshStandardMaterial({ color: 0x4d7fe0, metalness: 1, roughness: 0.05, envMapIntensity: 1.8,
      transparent: true, opacity: 0.93, side: DS, emissive: 0x0a1a40, emissiveIntensity: 0.5 });
    g.add(mesh(lg, mirror));
    var black = plastic(0x111215, 0.3);
    var top = []; for (var k = 0; k <= 24; k++) { var th = T0 + TL * k / 24, sd = Math.abs(th) / (TL / 2); top.push(new V3(Math.sin(th) * (RAD + 0.004), EY + 0.085 - 0.02 * sd * sd + 0.006, Math.cos(th) * (RAD + 0.004))); }
    g.add(mesh(tube(top, 0.012, 48, 6), black));
    var hx = Math.sin(TL / 2) * RAD, hz = Math.cos(TL / 2) * RAD;
    [1, -1].forEach(function (s) {
      var pts = [new V3(s * hx, EY + 0.06, hz), new V3(s * 0.535, EY + 0.06, 0.14), new V3(s * 0.53, EY + 0.05, 0.0), new V3(s * 0.515, EY - 0.03, -0.08)];
      g.add(mesh(tube(pts, 0.013, 14, 6), black));
    });
    return g;
  });

  // ---------- visor: glowing cyber VR visor with scan-line ----------
  reg('visor', function () {
    var g = new THREE.Group();
    var RAD = 0.555, T0 = -1.2, TL = 2.4;
    var shellG = new THREE.CylinderGeometry(RAD, RAD, 0.2, 40, 1, true, T0, TL);
    var shell = new THREE.MeshStandardMaterial({ color: 0x15171d, metalness: 0.6, roughness: 0.28, side: DS, envMapIntensity: 1.4 });
    var sm = mesh(shellG, shell, 0, EY + 0.01, 0); g.add(sm);
    // top & bottom rims
    var rimMat = metal(0x6d7585, 0.3);
    [0.11, -0.09].forEach(function (dy) {
      var pts = []; for (var k = 0; k <= 20; k++) { var th = T0 + TL * k / 20; pts.push(new V3(Math.sin(th) * (RAD + 0.004), EY + dy, Math.cos(th) * (RAD + 0.004))); }
      g.add(mesh(tube(pts, 0.009, 40, 5), rimMat));
    });
    // emissive strip with scrolling scan lines (tiny canvas texture)
    var cv = document.createElement('canvas'); cv.width = 4; cv.height = 32; var c2 = cv.getContext('2d');
    for (var i = 0; i < 32; i++) { var b = (i % 8 < 2) ? 255 : (i % 8 === 2 ? 120 : 40); c2.fillStyle = 'rgb(' + (b * 0.25 | 0) + ',' + b + ',' + b + ')'; c2.fillRect(0, i, 4, 1); }
    var tex = new THREE.CanvasTexture(cv); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(1, 1); tex.magFilter = THREE.LinearFilter;
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    var glow = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0x2cf6ff, emissiveIntensity: 2.2, emissiveMap: tex,
      roughness: 0.2, metalness: 0, side: DS, transparent: true, opacity: 0.95 });
    var strip = mesh(new THREE.CylinderGeometry(RAD + 0.006, RAD + 0.006, 0.075, 40, 1, true, T0 + 0.15, TL - 0.3), glow, 0, EY + 0.015, 0);
    g.add(strip);
    // bright sweeping scanner bar
    var barMat = new THREE.MeshBasicMaterial({ color: 0xc8ffff, transparent: true, opacity: 0.9, side: DS, blending: THREE.AdditiveBlending, depthWrite: false });
    var bar = mesh(new THREE.PlaneGeometry(0.02, 0.085), barMat); var barPivot = new THREE.Group(); barPivot.position.y = EY + 0.015;
    bar.position.z = RAD + 0.012; barPivot.add(bar); g.add(barPivot);
    // side pods + arms
    var dark = plastic(0x1c1f27, 0.35);
    var hx = Math.sin(TL / 2) * RAD, hz = Math.cos(TL / 2) * RAD;
    [1, -1].forEach(function (s) {
      var pod = mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), dark, s * 0.515, EY, 0.12); pod.rotation.z = Math.PI / 2; g.add(pod);
      var led = mesh(new THREE.CircleGeometry(0.018, 12), glow, s * 0.532, EY, 0.12); led.rotation.y = s * Math.PI / 2; g.add(led);
      g.add(mesh(tube([new V3(s * hx, EY + 0.01, hz), new V3(s * 0.53, EY + 0.01, 0.15), new V3(s * 0.52, EY + 0.0, 0.0), new V3(s * 0.505, EY - 0.04, -0.07)], 0.014, 14, 6), dark));
    });
    var span = (TL - 0.4) / 2;
    g.userData.update = function (dt, t) {
      tex.offset.y = (t * 0.9) % 1;
      glow.emissiveIntensity = 2.0 + 0.35 * Math.sin(t * 6.0) + 0.15 * Math.sin(t * 17.0);
      barPivot.rotation.y = Math.sin(t * 1.6) * span;
    };
    g.userData.update(0, 0.6);
    return g;
  });
})();
