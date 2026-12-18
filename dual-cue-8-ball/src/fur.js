/* Dual Cue 8 Ball — shell fur (the classic real-time fur technique).
 * A low-poly base mesh is drawn N extra times, each copy pushed out a little further along its normals and bent by
 * gravity. A procedural strand pattern (3D cells in object space, so no UVs are needed) cuts every shell into
 * strand cross-sections with alpha-test: strands get thinner towards the tips, darker at the roots (fake self-shadow),
 * lighter at the tips. Shells share the base geometry, use no textures, write depth, need no sorting and cast no
 * shadows, so the cost is cheap vertex work plus one discard per pixel.
 *
 *   DC.Fur.apply(object3d, { select(mesh) -> null | { length, density, ... }, layers })
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var DOWN = new THREE.Vector3(0, -1, 0), tmpM = new THREE.Matrix3(), tmpV = new THREE.Vector3();

  function shellMaterial(base, h, o) {
    var m = new THREE.MeshStandardMaterial({
      color: o.tint != null ? new THREE.Color(o.tint) : (base.color ? base.color.clone() : new THREE.Color(1, 1, 1)), map: base.map || null,
      roughness: 0.92, metalness: 0, side: THREE.FrontSide
    });
    m.name = (base.name || 'fur') + '_shell';
    var U = {
      uH: { value: h }, uLen: { value: o.length }, uDensity: { value: o.density }, uGrav: { value: new THREE.Vector3(0, -1, 0) },
      uGravK: { value: o.gravity }, uThick: { value: o.thickness }, uRoot: { value: o.rootShade }, uTip: { value: new THREE.Color(o.tipColor) },
      uTipMix: { value: o.tipMix }, uSeed: { value: o.seed }
    };
    m.userData.furU = U;
    m.onBeforeCompile = function (sh) {
      for (var k in U) sh.uniforms[k] = U[k];
      sh.vertexShader = 'uniform float uH, uLen, uGravK; uniform vec3 uGrav; attribute float _furmask; varying vec3 vFurP; varying float vFur;\n' +
        sh.vertexShader.replace('#include <begin_vertex>',
          '#include <begin_vertex>\n vFurP = position; vFur = _furmask;\n' +
          ' vec3 fd = normalize(objectNormal) + uGrav * uGravK * uH;\n' +
          ' transformed += normalize(fd) * uLen * uH * _furmask;');
      sh.fragmentShader = 'uniform float uH, uDensity, uThick, uRoot, uTipMix, uSeed; uniform vec3 uTip; varying vec3 vFurP; varying float vFur;\n' +
        'float fh(vec3 p){ p = fract(p * 0.3183099 + vec3(0.1, 0.17, 0.13) + uSeed); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }\n' +
        sh.fragmentShader
          .replace('#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\n' +
            ' vec3 q = vFurP * uDensity; vec3 c = floor(q); vec3 f = fract(q) - 0.5;\n' +
            ' float rnd = fh(c);\n if (vFur < 0.02) discard;\n' +
            ' float strandLen = 0.45 + 0.55 * rnd;\n' +
            ' if (uH > strandLen) discard;\n' +
            ' vec3 off = vec3(fh(c + 3.1), fh(c + 7.7), fh(c + 1.3)) - 0.5;\n' +
            ' float r = uThick * (1.0 - uH / strandLen);\n' +
            ' if (length(f - off * 0.45) > r) discard;')
          .replace('#include <color_fragment>',
            '#include <color_fragment>\n' +
            ' float hh = uH / 1.0;\n' +
            ' diffuseColor.rgb *= mix(uRoot, 1.0, smoothstep(0.0, 0.85, hh)) * (0.85 + 0.3 * fh(c + 5.0));\n' +
            ' diffuseColor.rgb = mix(diffuseColor.rgb, uTip, uTipMix * hh * hh);');
    };
    m.customProgramCacheKey = function () { return 'dcfur'; };
    return m;
  }

  function apply(root, opts) {
    opts = opts || {};
    var layers = opts.layers || 12, targets = [];
    root.traverse(function (o) {
      if (!o.isMesh || o.userData.furShell) return;
      var fm = o.geometry.attributes._furmask; if (!fm) return;
      var any = false; for (var i = 0; i < fm.count; i++) if (fm.getX(i) > 0.02) { any = true; break; }
      if (any) { var s = opts.select ? opts.select(o) : {}; if (s) targets.push([o, s]); }
    });
    targets.forEach(function (t) {
      var mesh = t[0], s = t[1], o = {
        length: s.length || 0.08, density: s.density || 260, gravity: s.gravity == null ? 0.9 : s.gravity, thickness: s.thickness || 0.42,
        rootShade: s.rootShade == null ? 0.35 : s.rootShade, tipColor: s.tipColor == null ? 0xb9ab8a : s.tipColor, tipMix: s.tipMix == null ? 0.35 : s.tipMix,
        seed: s.seed || 0, tint: s.tint
      };
      var n = s.layers || layers, group = new THREE.Group(); group.name = mesh.name + '_fur';
      var mats = [];
      for (var i = 1; i <= n; i++) {
        var sm = new THREE.Mesh(mesh.geometry, shellMaterial(mesh.material, i / n, o));
        sm.castShadow = false; sm.receiveShadow = true; sm.userData.furShell = true; sm.frustumCulled = false;
        group.add(sm); mats.push(sm.material);
      }
      // gravity in the mesh's local space, refreshed whenever the base mesh is drawn
      mesh.add(group);
      var first = group.children[0];
      first.onBeforeRender = function () {
        tmpM.setFromMatrix4(mesh.matrixWorld).invert();
        tmpV.copy(DOWN).applyMatrix3(tmpM).normalize();
        for (var k = 0; k < mats.length; k++) mats[k].userData.furU.uGrav.value.copy(tmpV);
      };
    });
    return targets.length;
  }

  DC.Fur = { apply: apply };
})();
