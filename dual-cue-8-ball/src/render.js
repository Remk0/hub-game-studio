/* Dual Cue 8 Ball — renderer, post-processing and environment baking.
 * Everyone (game and every test page) creates the renderer through DC.Render.create so that
 * lighting and materials are always judged under the same pipeline:
 *   physically correct lights, linear HDR, bloom, ACES filmic tone mapping, sRGB output.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});

  var FinalShader = {
    uniforms: {
      tDiffuse: { value: null },
      uExposure: { value: 1.0 },
      uTime: { value: 0 },
      uVignette: { value: 0.55 },
      uGrain: { value: 0.018 },
      uDaze: { value: 0 },
      uSaturation: { value: 1.06 },
      uAberration: { value: 0.006 },
      uFlash: { value: new THREE.Vector3(0, 0, 0) }
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: [
      'uniform sampler2D tDiffuse; uniform float uExposure,uTime,uVignette,uGrain,uDaze,uSaturation,uAberration; uniform vec3 uFlash; varying vec2 vUv;',
      'vec3 RRTAndODTFit(vec3 v){ vec3 a = v*(v+0.0245786)-0.000090537; vec3 b = v*(0.983729*v+0.4329510)+0.238081; return a/b; }',
      'vec3 aces(vec3 c){',
      '  const mat3 inM = mat3(vec3(0.59719,0.07600,0.02840), vec3(0.35458,0.90834,0.13383), vec3(0.04823,0.01566,0.83777));',
      '  const mat3 outM = mat3(vec3(1.60475,-0.10208,-0.00327), vec3(-0.53108,1.10813,-0.07276), vec3(-0.07367,-0.00605,1.07602));',
      '  c *= uExposure / 0.6; c = inM * c; c = RRTAndODTFit(c); c = outM * c; return clamp(c, 0.0, 1.0); }',
      'vec3 toSRGB(vec3 c){ return mix(c*12.92, 1.055*pow(max(c,vec3(0.0)), vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }',
      'float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }',
      'void main(){',
      '  vec2 c = vUv - 0.5;',
      '  float d = uDaze;',
      '  vec2 wob = d * 0.010 * vec2(sin(uTime*7.0 + vUv.y*9.0), cos(uTime*5.3 + vUv.x*8.0));',
      '  vec2 uv = vUv + wob;',
      '  float ab = uAberration * dot(c,c) + d * 0.004;',
      '  vec3 col = vec3(texture2D(tDiffuse, uv + c*ab).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c*ab).b);',
      '  if (d > 0.001) {',
      '    vec2 off = d * 0.022 * vec2(cos(uTime*3.1), sin(uTime*2.3));',
      '    vec3 g = (texture2D(tDiffuse, uv + off).rgb + texture2D(tDiffuse, uv - off).rgb) * 0.5;',
      '    col = mix(col, g, 0.55 * min(1.0, d));',
      '  }',
      '  col = aces(col);',
      '  float l = dot(col, vec3(0.2126,0.7152,0.0722)); col = mix(vec3(l), col, uSaturation);',
      '  float v = smoothstep(0.95, 0.25, length(c));',
      '  col *= mix(1.0, v, uVignette);',
      '  col = toSRGB(col);',
      '  col += (hash(vUv*vec2(1731.0, 977.0) + fract(uTime)*37.0) - 0.5) * uGrain;',
      '  col += uFlash;',
      '  gl_FragColor = vec4(col, 1.0);',
      '}'
    ].join('\n')
  };

  var QUALITY = {
    low:    { pixelRatio: 1.0,  composer: false, msaa: 0, shadowSize: 1024, bloom: false, envSize: 128 },
    medium: { pixelRatio: 1.25, composer: true,  msaa: 4, shadowSize: 2048, bloom: true,  envSize: 256 },
    high:   { pixelRatio: 2.0,  composer: true,  msaa: 4, shadowSize: 2048, bloom: true,  envSize: 512 }
  };

  /* DC.Render.create(canvas, { quality: 'low'|'medium'|'high' })
   * returns { renderer, quality, q, fx, render(scene, camera, timeSeconds), setSize(w, h), setQuality(name) }
   * fx: { exposure, daze, saturation, vignette, grain, aberration, flash:Vector3, bloomStrength }
   */
  function create(canvas, opts) {
    opts = opts || {};
    var qualityName = opts.quality || 'medium';
    var q = QUALITY[qualityName];
    var renderer = new THREE.WebGLRenderer({
      canvas: canvas, antialias: !q.composer, powerPreference: 'high-performance', alpha: false, stencil: false
    });
    renderer.physicallyCorrectLights = true;
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x050403, 1);

    var api = {
      renderer: renderer, quality: qualityName, q: q, composer: null, bloom: null, finalPass: null,
      fx: { exposure: 1.0, daze: 0, saturation: 1.06, vignette: 0.55, grain: 0.018, aberration: 0.006,
            flash: new THREE.Vector3(), bloomStrength: 0.42 }
    };
    var width = 2, height = 2;

    function build() {
      q = api.q = QUALITY[api.quality];
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
      if (api.composer) { api.composer.renderTarget1.dispose(); api.composer.renderTarget2.dispose(); }
      api.composer = api.bloom = api.finalPass = null;
      if (q.composer && THREE.EffectComposer) {
        renderer.toneMapping = THREE.NoToneMapping;   // tone mapping happens in the final pass
        var rt = new THREE.WebGLRenderTarget(4, 4, {
          type: THREE.HalfFloatType, samples: renderer.capabilities.isWebGL2 ? q.msaa : 0
        });
        var composer = new THREE.EffectComposer(renderer, rt);
        composer.addPass(new THREE.RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera()));
        if (q.bloom && THREE.UnrealBloomPass) {
          api.bloom = new THREE.UnrealBloomPass(new THREE.Vector2(256, 256), api.fx.bloomStrength, 0.55, 1.0);
          composer.addPass(api.bloom);
        }
        api.finalPass = new THREE.ShaderPass(FinalShader);
        composer.addPass(api.finalPass);
        api.composer = composer;
      } else {
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
      }
      api.setSize(width, height);
    }

    api.setSize = function (w, h) {
      width = Math.max(2, w | 0); height = Math.max(2, h | 0);
      renderer.setSize(width, height, false);
      if (api.composer) {
        api.composer.setPixelRatio(renderer.getPixelRatio());
        api.composer.setSize(width, height);
      }
    };

    api.setQuality = function (name) {
      if (!QUALITY[name]) return;
      api.quality = name; build();
    };

    api.render = function (scene, camera, time) {
      var fx = api.fx;
      if (api.composer) {
        var rp = api.composer.passes[0];
        rp.scene = scene; rp.camera = camera;
        if (api.bloom) api.bloom.strength = fx.bloomStrength;
        var u = api.finalPass.uniforms;
        u.uExposure.value = fx.exposure; u.uTime.value = time || 0; u.uDaze.value = fx.daze;
        u.uSaturation.value = fx.saturation; u.uVignette.value = fx.vignette; u.uGrain.value = fx.grain;
        u.uAberration.value = fx.aberration; u.uFlash.value.copy(fx.flash);
        api.composer.render();
      } else {
        renderer.toneMappingExposure = fx.exposure;
        renderer.render(scene, camera);
      }
    };

    build();
    return api;
  }

  /* Bake the scene itself into a prefiltered environment map (image-based lighting + reflections).
   * Call once everything static has been added. `hide` = objects to hide during the capture (balls, cues...).
   * Runs two passes so the second capture includes one bounce of image-based light.
   */
  function bakeEnvironment(renderer, scene, position, opts) {
    opts = opts || {};
    var size = opts.size || 256;
    var hide = (opts.hide || []).filter(function (o) { return o && o.visible; });
    hide.forEach(function (o) { o.visible = false; });
    var prevTM = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    var rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType });
    var cam = new THREE.CubeCamera(0.03, 60, rt);
    cam.position.copy(position);
    scene.add(cam);
    var pmrem = new THREE.PMREMGenerator(renderer);
    var env = null;
    for (var pass = 0; pass < (opts.passes || 2); pass++) {
      cam.update(renderer, scene);
      var next = pmrem.fromCubemap(rt.texture).texture;
      if (env) env.dispose();
      env = next;
      scene.environment = env;
    }
    scene.remove(cam);
    rt.dispose(); pmrem.dispose();
    renderer.toneMapping = prevTM;
    hide.forEach(function (o) { o.visible = true; });
    return env;
  }

  DC.Render = { create: create, bakeEnvironment: bakeEnvironment, QUALITY: QUALITY };
})();
