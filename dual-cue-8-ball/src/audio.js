/* Dual Cue 8 Ball — DC.Audio: every sound is synthesised at runtime with the Web Audio API.
 * Classic script, no external files. Public API: see CONTRACT.md. All public methods are safe no-ops
 * before init() / without WebAudio / while the context is suspended.
 *
 * Structure: create(ctx, opts) builds a complete engine on ANY BaseAudioContext (AudioContext or
 * OfflineAudioContext, used by test/audio.html). DC.Audio is a thin facade around one live engine.
 *
 * Signal flow:
 *   sfxIn -> sfxLP (slow-mo) -+-> sfxGain ---------------------------+
 *                             +-> send -> HP -> room convolver ------+ (short room, so clacks sit in a room)
 *   uiIn ----------------------> uiGain (+ small room send) ---------+-> pre -> dazeLP -> dazeTrem
 *   ambIn (+ long "far side of the room" convolver) -> ambLP -> ambOn -> ambGain -+        |
 *   tinnitus ring ---------------------------------------------------------------> master (volume/mute)
 *   master -> compressor -> trim -> soft clipper (hard ceiling < 0 dBFS) -> destination
 *
 * Impact sounds (ball clack, cue tock, cushion thump, pocket knock/thud, skull bonk) are modal-synthesis
 * buffers rendered in JS at start-up (damped partials + shaped noise), played with random variant / rate /
 * brightness, which is cheap enough for a break shot. Everything else is oscillators + filtered noise.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var TAU = Math.PI * 2;

  function clamp(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function num(x, d) { return (typeof x === 'number' && isFinite(x)) ? x : d; }
  function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
  function mulberry(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // In-place RBJ biquad on a Float32Array (used only while rendering the impact buffers).
  function biquadArr(d, type, f, q, sr) {
    var w = TAU * Math.min(f, sr * 0.45) / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q);
    var b0, b1, b2, a0 = 1 + al, a1 = -2 * c, a2 = 1 - al, i, x, y, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; }
    else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
    else { b0 = al; b1 = 0; b2 = -al; }
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    for (i = 0; i < d.length; i++) {
      x = d[i]; y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y;
    }
  }

  // Modal impact: damped (optionally gliding) partials + exponentially decaying filtered noise bursts.
  function modal(sr, spec, rnd) {
    var n = Math.ceil(spec.dur * sr), out = new Float32Array(n), atk = spec.atk || 0.0002, i, t, pk = 0, fade;
    (spec.modes || []).forEach(function (m) {
      var ph = rnd() * (spec.rph ? TAU : 0.6), f1 = m.f, f0 = m.f0 || m.f, gl = m.gl || 0.01, k, tt;
      for (k = 0; k < n; k++) {
        tt = k / sr;
        ph += TAU * (f1 + (f0 - f1) * Math.exp(-tt / gl)) / sr;
        out[k] += m.a * Math.exp(-tt / m.tau) * Math.sin(ph);
      }
    });
    (spec.noise || []).forEach(function (z) {
      var tmp = new Float32Array(n), k, rms = 0;
      for (k = 0; k < n; k++) tmp[k] = (rnd() * 2 - 1) * Math.exp(-(k / sr) / z.tau);
      if (z.hp) biquadArr(tmp, 'hp', z.hp, 0.707, sr);
      if (z.lp) biquadArr(tmp, 'lp', z.lp, 0.707, sr);
      if (z.bp) biquadArr(tmp, 'bp', z.bp, z.q || 1, sr);
      for (k = 0; k < n; k++) rms = Math.max(rms, Math.abs(tmp[k]));
      rms = rms > 1e-9 ? z.a / rms : 0;                 // z.a = peak level of this layer
      for (k = 0; k < n; k++) out[k] += tmp[k] * rms;
    });
    fade = Math.floor(n * 0.15);
    for (i = 0; i < n; i++) out[i] *= (1 - Math.exp(-(i / sr) / atk));
    if (spec.hp) biquadArr(out, 'hp', spec.hp, 0.6, sr);
    for (i = 0; i < n; i++) {
      t = i / sr;
      if (i > n - fade) out[i] *= (n - i) / fade;
      if (Math.abs(out[i]) > pk) pk = Math.abs(out[i]);
    }
    pk = (spec.peak || 1) / (pk || 1);
    for (i = 0; i < n; i++) out[i] *= pk;
    return out;
  }

  // =====================================================================================================
  function create(ctx, opts) {
    opts = opts || {};
    var sr = ctx.sampleRate, offline = !!opts.offline;
    var R = opts.seed != null ? mulberry(opts.seed) : Math.random;
    var CFG = DC.CFG || {};
    var hasPan = typeof ctx.createStereoPanner === 'function';
    var vol = { master: 0.8, sfx: 1, ambience: 0.75 }, muted = false;
    var SFX_CAL = 0.9, UI_CAL = 0.8, AMB_CAL = 1.0;
    var sm = 1;                // slow-mo pitch factor applied to new SFX
    var disposed = false;

    function now() { return ctx.currentTime; }
    function live() { return !disposed && (offline || ctx.state === 'running'); }
    function T(delay) { return ctx.currentTime + Math.max(0, num(delay, 0)); }
    function rr(a, b) { return a + (b - a) * R(); }
    function pick(arr) { return arr[Math.min(arr.length - 1, Math.floor(R() * arr.length))]; }
    function gain(v) { var g = ctx.createGain(); g.gain.value = v; return g; }
    function fq(f) { return clamp(f, 10, sr * 0.45); }
    function biq(type, f, q) {
      var b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = fq(f);
      if (q != null) b.Q.value = q; return b;
    }
    function pg(pan) { return (hasPan && num(pan, 0)) ? Math.SQRT2 : 1; }   // equal-power panner is -3 dB at centre: compensate
    function panTo(node, pan, dest) {
      pan = num(pan, 0);
      if (hasPan && pan) {
        var p = ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1) * 0.85;
        node.connect(p); p.connect(dest); return p;
      }
      node.connect(dest); return node;
    }
    function later(at, fn) { if (!offline) setTimeout(fn, Math.max(0, (at - ctx.currentTime) * 1000)); }
    function done(src, last) { src.onended = function () { try { last.disconnect(); } catch (e) { /* gone */ } }; }

    // ---------------------------------------------------------------- shared buffers
    function mkBuf(data) { var b = ctx.createBuffer(1, data.length, sr); b.getChannelData(0).set(data); return b; }
    var whiteBuf = (function () {
      var n = Math.floor(sr * 2), d = new Float32Array(n), i;
      for (i = 0; i < n; i++) d[i] = R() * 2 - 1;
      return mkBuf(d);
    })();
    var pinkBuf = (function () {          // 6 s of pink noise, loop point cross-faded so it never clicks
      var n = Math.floor(sr * 6), xf = Math.floor(sr * 0.25), raw = new Float32Array(n + xf), d = new Float32Array(n);
      var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, w, i, k;
      for (i = 0; i < n + xf; i++) {
        w = R() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        raw[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      }
      for (i = 0; i < n; i++) d[i] = raw[i];
      for (i = 0; i < xf; i++) { k = i / xf; d[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k); }
      return mkBuf(d);
    })();
    function makeIR(dur, rt60, bright) {  // decaying noise, darker with time, a few early reflections
      var n = Math.floor(sr * dur), buf = ctx.createBuffer(2, n, sr), ch, d, i, t, lp, a, e, k, idx;
      for (ch = 0; ch < 2; ch++) {
        d = buf.getChannelData(ch); lp = 0; e = 0;
        for (i = 0; i < n; i++) {
          t = i / sr;
          a = clamp(bright * (0.2 + 0.8 * Math.exp(-t / (rt60 * 0.3))), 0.02, 1);
          lp += a * ((R() * 2 - 1) - lp);
          d[i] = lp * Math.pow(10, -3 * t / rt60) * Math.min(1, t / 0.004);
        }
        for (k = 0; k < 7; k++) {
          idx = Math.floor((0.005 + R() * 0.04) * sr);
          if (idx < n) d[idx] += (R() < 0.5 ? -1 : 1) * (0.9 - k * 0.09) * 0.35;
        }
        for (i = n - Math.floor(sr * 0.03); i < n; i++) d[i] *= (n - i) / (sr * 0.03);
        for (i = 0; i < n; i++) e += d[i] * d[i];
        e = 1 / Math.sqrt(e || 1);                       // unit energy: wet level is set by the send gains
        for (i = 0; i < n; i++) d[i] *= e;
      }
      return buf;
    }
    var glottal = (function () {          // buzzy voice source for murmur / laughs
      var N = 28, re = new Float32Array(N), im = new Float32Array(N), k;
      for (k = 1; k < N; k++) im[k] = 1 / Math.pow(k, 1.25);
      return ctx.createPeriodicWave(re, im);
    })();

    // ---------------------------------------------------------------- graph
    var pre = gain(1), master = gain(vol.master);
    var dazeLP = biq('lowpass', 20000, 0.7), dazeTrem = gain(1);
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 3; comp.attack.value = 0.004; comp.release.value = 0.16;
    var trim = gain(opts.trim != null ? opts.trim : 0.75);   // cancels the node's automatic make-up gain (see test: unity at low level)
    var clip = ctx.createWaveShaper();
    (function () {                        // linear to 0.6, then tanh knee to a ceiling of ~0.9 (-0.9 dBFS)
      var n = 4097, c = new Float32Array(n), i, x, ax, y;
      for (i = 0; i < n; i++) {
        x = (i / (n - 1)) * 2 - 1; ax = Math.abs(x);
        y = ax <= 0.6 ? ax : 0.6 + 0.38 * Math.tanh((ax - 0.6) / 0.38);
        c[i] = x < 0 ? -y : y;
      }
      clip.curve = c;
    })();
    pre.connect(dazeLP); dazeLP.connect(dazeTrem); dazeTrem.connect(master);
    master.connect(comp); comp.connect(trim); trim.connect(clip); clip.connect(ctx.destination);

    var sfxIn = gain(1), sfxLP = biq('lowpass', 20000, 0.5), sfxGain = gain(vol.sfx * SFX_CAL);
    var uiIn = gain(1), uiGain = gain(vol.sfx * UI_CAL);
    var ambIn = gain(1), ambLP = biq('lowpass', 20000, 0.5), ambOn = gain(0), ambGain = gain(vol.ambience * AMB_CAL);
    var roomSend = gain(0.12), roomHP = biq('highpass', 320, 0.6), room = ctx.createConvolver(), uiSend = gain(0.22);
    room.normalize = false; room.buffer = makeIR(0.26, 0.2, 0.85);
    sfxIn.connect(sfxLP); sfxLP.connect(sfxGain); sfxGain.connect(pre);
    sfxLP.connect(roomSend); roomSend.connect(roomHP); roomHP.connect(room); room.connect(sfxGain);
    uiIn.connect(uiGain); uiGain.connect(pre); uiIn.connect(uiSend); uiSend.connect(roomHP);
    var ambRevIn = gain(1), ambRev = ctx.createConvolver();
    ambRev.normalize = false; ambRev.buffer = makeIR(1.3, 1.0, 0.45);
    ambRevIn.connect(ambRev); ambRev.connect(ambIn);
    ambIn.connect(ambLP); ambLP.connect(ambOn); ambOn.connect(ambGain); ambGain.connect(pre);

    // daze wobble (always running, depth 0 unless dazed)
    var wobLfo = ctx.createOscillator(), wobF = gain(0), wobA = gain(0);
    wobLfo.frequency.value = 1.7; wobLfo.connect(wobF); wobF.connect(dazeLP.detune); wobLfo.connect(wobA); wobA.connect(dazeTrem.gain);
    wobLfo.start();

    // ---------------------------------------------------------------- impact buffers
    function j(x, p) { return x * (1 + (R() - 0.5) * p); }
    var clacks = [], tocks = [], thumps = [], k;
    for (k = 0; k < 5; k++) clacks.push(mkBuf(modal(sr, { dur: 0.06, atk: 0.00008, rph: true, hp: 800, modes: [
      { f: j(1650, 0.12), tau: 0.0050, a: j(0.28, 0.4) },
      { f: j(2250, 0.12), tau: 0.0046, a: j(0.55, 0.4) }, { f: j(3300, 0.1), tau: 0.0038, a: j(0.8, 0.4) },
      { f: j(4750, 0.08), tau: 0.0029, a: j(1.0, 0.4) }, { f: j(6350, 0.08), tau: 0.0021, a: j(0.85, 0.4) },
      { f: j(8700, 0.08), tau: 0.0014, a: j(0.5, 0.5) }, { f: j(11800, 0.08), tau: 0.0009, a: j(0.25, 0.5) }
    ], noise: [{ hp: 1900, lp: 10000, tau: 0.0012, a: 1.1 }, { bp: 3000, q: 0.8, tau: 0.004, a: 0.35 }] }, R)));
    for (k = 0; k < 3; k++) tocks.push(mkBuf(modal(sr, { dur: 0.16, atk: 0.00045, modes: [
      { f: 165, f0: 235, gl: 0.012, tau: 0.022, a: 0.36 },
      { f: j(1120, 0.1), tau: 0.0075, a: 0.8 }, { f: j(1680, 0.1), tau: 0.0055, a: 1.0 },
      { f: j(2380, 0.1), tau: 0.0036, a: 0.5 }, { f: j(3500, 0.1), tau: 0.002, a: 0.2 }
    ], noise: [{ bp: 1500, q: 0.9, tau: 0.0035, a: 0.9 }, { hp: 2500, lp: 7000, tau: 0.0012, a: 0.25 }] }, R)));
    for (k = 0; k < 3; k++) thumps.push(mkBuf(modal(sr, { dur: 0.3, atk: 0.0022, modes: [
      { f: j(92, 0.1), f0: 150, gl: 0.02, tau: 0.05, a: 1.0 }, { f: j(168, 0.1), tau: 0.03, a: 0.55 }, { f: j(255, 0.1), tau: 0.018, a: 0.4 }, { f: j(350, 0.1), tau: 0.011, a: 0.22 }
    ], noise: [{ lp: 320, tau: 0.028, a: 0.5 }, { bp: 800, q: 1.2, tau: 0.004, a: 0.1 }] }, R)));
    var knock = mkBuf(modal(sr, { dur: 0.14, atk: 0.0007, modes: [
      { f: 215, f0: 300, gl: 0.01, tau: 0.02, a: 1 }, { f: 470, tau: 0.011, a: 0.6 }, { f: 890, tau: 0.006, a: 0.35 }, { f: 1500, tau: 0.003, a: 0.15 }
    ], noise: [{ bp: 600, q: 0.8, tau: 0.008, a: 0.5 }] }, R));
    var thud = mkBuf(modal(sr, { dur: 0.45, atk: 0.003, modes: [
      { f: 62, f0: 105, gl: 0.03, tau: 0.075, a: 1 }, { f: 121, tau: 0.045, a: 0.5 }, { f: 190, tau: 0.024, a: 0.34 }, { f: 262, tau: 0.016, a: 0.26 }, { f: 395, tau: 0.009, a: 0.15 }
    ], noise: [{ lp: 240, tau: 0.04, a: 0.4 }, { bp: 500, q: 0.7, tau: 0.01, a: 0.15 }] }, R));
    var bonk = mkBuf(modal(sr, { dur: 0.4, atk: 0.0004, modes: [
      { f: 545, f0: 650, gl: 0.018, tau: 0.05, a: 1 }, { f: 812, f0: 940, gl: 0.015, tau: 0.032, a: 0.45 },
      { f: 1420, tau: 0.016, a: 0.22 }, { f: 150, f0: 215, gl: 0.02, tau: 0.03, a: 0.5 }
    ], noise: [{ bp: 1700, q: 1, tau: 0.003, a: 0.5 }] }, R));

    // ---------------------------------------------------------------- voice helpers
    function playBuf(buf, o) {            // {t, rate, g, pan, lp, hp, bus}
      var src = ctx.createBufferSource(), node = src, f, g, last;
      src.buffer = buf; src.playbackRate.value = clamp(o.rate || 1, 0.1, 4);
      if (o.lp) { f = biq('lowpass', o.lp, 0.5); node.connect(f); node = f; }
      if (o.hp) { f = biq('highpass', o.hp, 0.5); node.connect(f); node = f; }
      g = gain(o.g * pg(o.pan)); node.connect(g); last = panTo(g, o.pan, o.bus);
      src.start(o.t); done(src, last);
    }
    function envelope(g, t, a, hold, d, peak) {
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a); g.gain.setTargetAtTime(0, t + a + hold, d);
      return t + a + hold + d * 7;
    }
    function tone(o) {  // {t,type|wave,f,f2,gt,det,a,s,d,g,pan,bus,lp,lp2,lpt,q,vib:[rate,cents]}
      var t = o.t, a = o.a || 0.003, hold = o.s || 0, d = o.d || 0.1, osc = ctx.createOscillator(), g = gain(0), node = osc, f, lfo, lg, end;
      if (o.wave) osc.setPeriodicWave(o.wave); else osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(fq(o.f), t);
      if (o.f2) osc.frequency.exponentialRampToValueAtTime(fq(o.f2), t + (o.gt || (a + hold + d)));
      if (o.det) osc.detune.value = o.det;
      end = envelope(g, t, a, hold, d, o.g * pg(o.pan));
      if (o.vib) { lfo = ctx.createOscillator(); lfo.frequency.value = o.vib[0]; lg = gain(o.vib[1]); lfo.connect(lg); lg.connect(osc.detune); lfo.start(t); lfo.stop(end); }
      if (o.lp) {
        f = biq('lowpass', o.lp, o.q || 0.7);
        if (o.lp2) { f.frequency.setValueAtTime(fq(o.lp), t); f.frequency.exponentialRampToValueAtTime(fq(o.lp2), t + (o.lpt || (a + hold + d))); }
        osc.connect(f); node = f;
      }
      node.connect(g);
      osc.start(t); osc.stop(end); done(osc, panTo(g, o.pan, o.bus));
      return end;
    }
    function noise(o) { // {t,type,f,f2,ft,q,a,s,d,g,pan,bus,pink,rate}
      var t = o.t, a = o.a || 0.002, hold = o.s || 0, d = o.d || 0.05, src = ctx.createBufferSource(), g = gain(0), f, end;
      src.buffer = o.pink ? pinkBuf : whiteBuf; src.loop = true;
      if (o.rate) src.playbackRate.value = o.rate;
      f = biq(o.type || 'bandpass', o.f, o.q != null ? o.q : 1);
      if (o.f2) { f.frequency.setValueAtTime(fq(o.f), t); f.frequency.exponentialRampToValueAtTime(fq(o.f2), t + (o.ft || (a + hold + d))); }
      end = envelope(g, t, a, hold, d, o.g * pg(o.pan));
      src.connect(f); f.connect(g);
      src.start(t, R() * (src.buffer.duration - 0.05)); src.stop(end); done(src, panTo(g, o.pan, o.bus));
      return end;
    }

    // ---------------------------------------------------------------- table SFX
    var hits = [], bumps = [], lastVar = -1;
    function ballHit(intensity, pan, delay) {
      if (!live()) return;
      var i = clamp(num(intensity, 0.5), 0, 1), t = T(delay), n, q, v, g;
      if (i < 0.004) return;
      for (q = hits.length - 1; q >= 0; q--) if (hits[q] < t - 0.06) hits.splice(q, 1);
      n = hits.length;
      // polyphony / rate limit: a break is dozens of contacts in ~100 ms -> keep the loud ones, thin the rest
      if (n >= 9 || (n >= 6 && i < 0.4) || (n >= 3 && i < 0.12)) return;
      if (n > 0) t += R() * 0.012;       // de-phase same-frame contacts: a dense crack, not one comb-filtered bang
      hits.push(t);
      v = Math.floor(R() * clacks.length) % clacks.length; if (v === lastVar) v = (v + 1) % clacks.length; lastVar = v;
      g = Math.max(0.04, 1.45 * Math.pow(i, 0.75)) / (1 + 0.3 * n);
      playBuf(clacks[v], { t: t, rate: rr(0.93, 1.07) * (0.93 + 0.11 * i) * sm, g: g, pan: pan, lp: 4200 + 15000 * i, bus: sfxIn });
    }
    function cueHit(intensity, pan, delay) {
      if (!live()) return;
      var i = clamp(num(intensity, 0.5), 0, 1), t = T(delay);
      playBuf(pick(tocks), { t: t, rate: rr(0.95, 1.05) * (0.9 + 0.18 * i) * sm, g: 0.2 + 1.1 * Math.pow(i, 0.8), pan: pan, lp: 2400 + 9000 * i, bus: sfxIn });
      if (i > 0.5) {                      // break shot: the ball itself cracks, the cue thumps
        playBuf(pick(clacks), { t: t + 0.0004, rate: 0.82 * sm, g: (i - 0.5) * 1.4, pan: pan, bus: sfxIn });
        playBuf(thud, { t: t, rate: 1.9 * sm, g: (i - 0.5) * 0.45, pan: pan, bus: sfxIn });
      }
    }
    function cushion(intensity, pan, delay) {
      if (!live()) return;
      var i = clamp(num(intensity, 0.5), 0, 1), t = T(delay), q;
      if (i < 0.01) return;
      for (q = bumps.length - 1; q >= 0; q--) if (bumps[q] < t - 0.05) bumps.splice(q, 1);
      if (bumps.length >= 4) return;
      bumps.push(t);
      playBuf(pick(thumps), { t: t, rate: rr(0.9, 1.1) * (0.95 + 0.25 * i) * sm, g: 0.95 * Math.pow(i, 0.85), pan: pan, lp: 450 + 2200 * i * i, bus: sfxIn });
    }
    function pocket(intensity, pan, delay) {
      if (!live()) return;
      var i = clamp(num(intensity, 0.5), 0, 1), t = T(delay), s = 1 / sm, p = num(pan, 0);
      var tDrop = t + (0.07 + (1 - i) * 0.03) * s, tRoll = tDrop + 0.1 * s, rollDur = rr(0.78, 0.88) * s, tEnd = tRoll + rollDur, q, src, bp, res, am, lfo, ld, g, last;
      // 1. lip / liner knock (rattles between the jaws when it comes in hard)
      playBuf(knock, { t: t, rate: rr(0.92, 1.08) * sm, g: 0.3 + 0.5 * i, pan: p, bus: sfxIn });
      if (i > 0.4) playBuf(knock, { t: t + rr(0.03, 0.045) * s, rate: rr(1.12, 1.25) * sm, g: 0.15 + 0.3 * i, pan: p, bus: sfxIn });
      // 2. the drop: deep thud into the pocket
      playBuf(thud, { t: tDrop, rate: rr(0.95, 1.05) * sm, g: 0.68 + 0.2 * i, pan: p, bus: sfxIn });
      noise({ t: tDrop, type: 'lowpass', f: 900, q: 0.5, a: 0.004, d: 0.02, g: 0.06, pan: p, bus: sfxIn });
      // 3. rumble down the ball return (accelerating wobble, hollow box resonance)
      src = ctx.createBufferSource(); src.buffer = pinkBuf; src.loop = true; src.playbackRate.value = sm;
      bp = biq('bandpass', 260 * sm, 1.3); bp.frequency.setValueAtTime(fq(240 * sm), tRoll); bp.frequency.linearRampToValueAtTime(fq(460 * sm), tEnd);
      res = biq('bandpass', 128 * sm, 4.5);
      var rat = biq('bandpass', 850 * sm, 1.6), ratG = gain(0.4);       // light rattle so the roll survives small speakers
      var rl = biq('lowpass', 1300 * sm, 0.6), rh = biq('highpass', 90, 0.7);
      am = gain(1); lfo = ctx.createOscillator(); lfo.type = 'triangle'; ld = gain(0.42);
      lfo.frequency.setValueAtTime(10 * sm, tRoll); lfo.frequency.linearRampToValueAtTime(21 * sm, tEnd); lfo.connect(ld); ld.connect(am.gain);
      g = gain(0); g.gain.setValueAtTime(0, tRoll); g.gain.linearRampToValueAtTime(1.25, tRoll + 0.12 * s);
      g.gain.setValueAtTime(1.25, tEnd - 0.2 * s); g.gain.linearRampToValueAtTime(0.5, tEnd); g.gain.setTargetAtTime(0, tEnd, 0.012);
      src.connect(bp); src.connect(res); src.connect(rat); rat.connect(ratG); ratG.connect(rl); bp.connect(rl); res.connect(rl); rl.connect(rh); rh.connect(am); am.connect(g); q = gain(pg(p * 0.7)); g.connect(q); last = panTo(q, p * 0.7, sfxIn);
      src.start(tRoll, R() * 5); src.stop(tEnd + 0.1); lfo.start(tRoll); lfo.stop(tEnd + 0.1); done(src, last);
      for (q = 0; q < 3; q++) playBuf(knock, { t: tRoll + rollDur * rr(0.15 + q * 0.25, 0.3 + q * 0.25), rate: rr(0.8, 1.3) * sm, g: rr(0.04, 0.09), pan: p * 0.7, lp: 1400, bus: sfxIn });
      // 4. arrives: clacks into the balls already in the tray, small rebound
      playBuf(pick(clacks), { t: tEnd, rate: 0.9 * sm, g: 0.36, pan: p * 0.6, lp: 4200, bus: sfxIn });
      playBuf(knock, { t: tEnd, rate: 0.85 * sm, g: 0.25, pan: p * 0.6, bus: sfxIn });
      playBuf(pick(clacks), { t: tEnd + 0.075 * s, rate: 0.95 * sm, g: 0.12, pan: p * 0.6, lp: 3600, bus: sfxIn });
      playBuf(pick(clacks), { t: tEnd + 0.125 * s, rate: 0.97 * sm, g: 0.045, pan: p * 0.6, lp: 3200, bus: sfxIn });
    }

    // continuous cloth roll
    var rollSrc = ctx.createBufferSource(), rollLP = biq('lowpass', 260, 0.6), rollHP = biq('highpass', 55, 0.7), rollAm = gain(1), rollG = gain(0);
    var rollLfo = ctx.createOscillator(), rollLd = gain(0.14), rollLevel = 0, rollT = -1;
    rollSrc.buffer = pinkBuf; rollSrc.loop = true; rollLfo.frequency.value = 9;
    rollSrc.connect(rollLP); rollLP.connect(rollHP); rollHP.connect(rollAm); rollAm.connect(rollG); rollG.connect(sfxIn);
    rollLfo.connect(rollLd); rollLd.connect(rollAm.gain);
    rollSrc.start(0, 1.3); rollLfo.start();
    function roll(level) {
      if (!live()) return;
      var l = clamp(num(level, 0), 0, 1), t = now();
      if (Math.abs(l - rollLevel) < 0.015 && !(l === 0 && rollLevel !== 0) && t - rollT < 0.25) return;
      rollLevel = l; rollT = t;
      rollG.gain.setTargetAtTime(0.3 * Math.pow(l, 1.15), t, 0.07);
      rollLP.frequency.setTargetAtTime((170 + 620 * l) * (0.5 + 0.5 * sm), t, 0.08);
      rollLfo.frequency.setTargetAtTime((5 + 15 * l) * sm, t, 0.1);
    }

    // power-charge riser
    var chg = null;
    function stopCharge() {
      var c = chg, t = now(); if (!c) return; chg = null;
      c.out.gain.cancelScheduledValues(t); c.out.gain.setTargetAtTime(0, t, 0.004);
      c.src.forEach(function (s) { try { s.stop(t + 0.04); } catch (e) { /* already stopped */ } });
      done(c.src[0], c.out);
    }
    function setCharge(ratio) {
      if (ratio === null || ratio === undefined || ratio === false || ratio !== ratio) { stopCharge(); return; }
      if (!live()) return;
      var r = clamp(num(ratio, 0), 0, 1), t = now(), c = chg, f = 82 * Math.pow(2, r * 2.3);
      if (!c) {
        c = chg = { o1: ctx.createOscillator(), o2: ctx.createOscillator(), o3: ctx.createOscillator(), lfo: ctx.createOscillator(),
          nz: ctx.createBufferSource(), lp: biq('lowpass', 300, 5), bp: biq('bandpass', 500, 9), ng: gain(0.02), vca: gain(0.7), ld: gain(0.2), out: gain(0), last: -1, lastT: -1 };
        c.o1.type = 'sawtooth'; c.o2.type = 'sawtooth'; c.o3.type = 'triangle'; c.lfo.type = 'triangle';
        c.o1.frequency.value = f; c.o2.frequency.value = f * 1.008; c.o3.frequency.value = f * 1.995; c.lfo.frequency.value = 5;
        c.nz.buffer = whiteBuf; c.nz.loop = true;
        c.o1.connect(c.lp); c.o2.connect(c.lp); c.o3.connect(c.lp); c.lp.connect(c.vca);
        c.nz.connect(c.bp); c.bp.connect(c.ng); c.ng.connect(c.vca);
        c.lfo.connect(c.ld); c.ld.connect(c.vca.gain); c.vca.connect(c.out); c.out.connect(uiGain);
        c.src = [c.o1, c.o2, c.o3, c.lfo, c.nz];
        c.src.forEach(function (s) { s.start(t); });
      }
      if (Math.abs(r - c.last) < 0.004 && t - c.lastT < 0.2) return;
      c.last = r; c.lastT = t;
      c.o1.frequency.setTargetAtTime(f, t, 0.025); c.o2.frequency.setTargetAtTime(f * 1.008, t, 0.025); c.o3.frequency.setTargetAtTime(f * 1.995, t, 0.025);
      c.lp.frequency.setTargetAtTime(280 + 2300 * r * r, t, 0.03);
      c.bp.frequency.setTargetAtTime(fq(f * 6), t, 0.03); c.ng.gain.setTargetAtTime(0.05 + 0.3 * r, t, 0.03);
      c.lfo.frequency.setTargetAtTime(5 + 19 * r, t, 0.03); c.ld.gain.setTargetAtTime(0.15 + 0.2 * r, t, 0.03);
      c.out.gain.setTargetAtTime(0.032 + 0.055 * r, t, 0.02);
    }

    // comic cue-on-skull whack. lead = seconds of whoosh before the impact (default 0.12; 0 = impact now).
    // style: shop whack effect id; anything but 'thud' swaps the impact for that effect's own sound (the whoosh stays).
    function whack(pan, lead, delay, style) {
      if (!live()) return;
      var t = T(delay), L = clamp(num(lead, 0.12), 0, 1.5), tb = t + L, p = num(pan, 0), q, tk, f, pp;
      if (L > 0.03) {
        noise({ t: t, type: 'bandpass', f: 450, f2: 2800, ft: L, q: 1.4, a: L * 0.92, d: 0.022, g: 0.5, pan: p, bus: sfxIn });
        noise({ t: t, type: 'highpass', f: 3000, q: 0.5, a: L * 0.95, d: 0.015, g: 0.07, pan: p, bus: sfxIn });
      }
      if (style && WHACK_HIT[style]) { FX[WHACK_HIT[style]](tb, clamp(p, -1, 1)); return; }
      playBuf(bonk, { t: tb, rate: rr(0.96, 1.04) * sm, g: 0.95, pan: p, bus: sfxIn });                 // hollow coconut
      playBuf(thumps[1], { t: tb, rate: 1.25 * sm, g: 0.4, pan: p, bus: sfxIn });                        // weight
      playBuf(pick(tocks), { t: tb, rate: 0.8 * sm, g: 0.3, pan: p, bus: sfxIn });                       // wood on bone
      tone({ t: tb + 0.01, f: 300 * sm, f2: 205 * sm, gt: 0.3, a: 0.004, d: 0.1, g: 0.07, vib: [27, 160], pan: p, bus: sfxIn });   // cartoon wobble
      for (q = 0; q < 7; q++) {                                                                        // little birds / stars circling
        tk = tb + 0.17 + q * 0.11 + rr(-0.012, 0.012); pp = clamp(p + 0.55 * Math.sin(q * 1.9), -1, 1);
        f = pick([2349, 2794, 3136, 3520, 4186]) * rr(0.98, 1.02);
        if (q % 2 === 0) {
          tone({ t: tk, f: f * 0.78, f2: f * 1.22, gt: 0.045, a: 0.004, d: 0.016, s: 0.03, g: 0.045 * (1 - q / 10), pan: pp, bus: sfxIn });
          tone({ t: tk + 0.062, f: f * 0.86, f2: f * 1.3, gt: 0.04, a: 0.004, d: 0.014, s: 0.025, g: 0.035 * (1 - q / 10), pan: pp, bus: sfxIn });
        } else {
          tone({ t: tk, f: f, a: 0.002, d: 0.09, g: 0.04 * (1 - q / 10), pan: pp, bus: sfxIn });
          tone({ t: tk, f: f * 2.01, a: 0.002, d: 0.04, g: 0.014 * (1 - q / 10), pan: pp, bus: sfxIn });
        }
      }
    }

    // ---------------------------------------------------------------- states
    var dazed = false, slowmo = false, ring = null;
    function setDazed(on) {
      on = !!on; if (on === dazed || disposed) return; dazed = on;
      var t = now(), secs = num(CFG.DAZE_SECONDS, 2), g, o1, o2, o3;
      dazeLP.frequency.cancelScheduledValues(t); wobF.gain.cancelScheduledValues(t); wobA.gain.cancelScheduledValues(t);
      if (ring) { ring.g.gain.cancelScheduledValues(t); ring.g.gain.setTargetAtTime(0, t, 0.08); ring.o.forEach(function (o) { try { o.stop(t + 0.6); } catch (e) { /* stopped */ } }); ring = null; }
      if (on) {
        dazeLP.frequency.setTargetAtTime(620, t, 0.035); wobF.gain.setTargetAtTime(700, t, 0.1); wobA.gain.setTargetAtTime(0.14, t, 0.1);
        g = gain(0); o1 = ctx.createOscillator(); o2 = ctx.createOscillator(); o3 = ctx.createOscillator();     // tinnitus, fades over the daze
        o1.frequency.value = 3140; o2.frequency.value = 3171; o3.frequency.value = 6420;
        var g3 = gain(0.2); o1.connect(g); o2.connect(g); o3.connect(g3); g3.connect(g); g.connect(master);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.05, t + 0.03); g.gain.setTargetAtTime(0, t + 0.15, secs * 0.42);
        [o1, o2, o3].forEach(function (o) { o.start(t); o.stop(t + secs * 3 + 1); });
        done(o1, g); ring = { g: g, o: [o1, o2, o3] };
      } else {
        dazeLP.frequency.setTargetAtTime(20000, t, 0.12); wobF.gain.setTargetAtTime(0, t, 0.08); wobA.gain.setTargetAtTime(0, t, 0.08);
      }
    }
    function setSlowmo(on) {
      on = !!on; if (on === slowmo || disposed) return; slowmo = on;
      var t = now();
      sm = on ? 0.6 : 1;
      sfxLP.frequency.cancelScheduledValues(t); ambLP.frequency.cancelScheduledValues(t);
      sfxLP.frequency.setTargetAtTime(on ? 1500 : 20000, t, on ? 0.07 : 0.1);
      ambLP.frequency.setTargetAtTime(on ? 700 : 20000, t, on ? 0.1 : 0.15);
      rollSrc.playbackRate.setTargetAtTime(sm, t, 0.08);
      if (!live()) return;
      if (on) {                                                                 // time-stretch "whoomp" down
        tone({ t: t, f: 190, f2: 52, gt: 0.36, a: 0.01, s: 0.18, d: 0.08, g: 0.2, bus: uiIn });
        noise({ t: t, type: 'lowpass', f: 5000, f2: 250, ft: 0.4, q: 2, a: 0.01, s: 0.2, d: 0.08, g: 0.07, bus: uiIn });
      } else {
        tone({ t: t, f: 70, f2: 240, gt: 0.2, a: 0.01, s: 0.1, d: 0.05, g: 0.14, bus: uiIn });
        noise({ t: t, type: 'lowpass', f: 300, f2: 6000, ft: 0.2, q: 2, a: 0.02, s: 0.1, d: 0.04, g: 0.05, bus: uiIn });
      }
    }

    // ---------------------------------------------------------------- UI cues
    function chime(t, m, g, d, pan) {
      var f = mtof(m);
      tone({ t: t, f: f, a: 0.003, d: d, g: g, pan: pan, bus: uiIn });
      tone({ t: t, f: f * 2, a: 0.002, d: d * 0.5, g: g * 0.32, pan: pan, bus: uiIn });
      tone({ t: t, f: f * 3.01, a: 0.002, d: d * 0.25, g: g * 0.14, pan: pan, bus: uiIn });
      tone({ t: t, type: 'triangle', f: f * 0.5, a: 0.004, d: d * 0.6, g: g * 0.25, pan: pan, bus: uiIn });
    }
    function brass(t, m, dur, g, pan) {
      var f = mtof(m);
      tone({ t: t, type: 'sawtooth', f: f, det: -7, a: 0.022, s: dur, d: 0.05, g: g, lp: 700, lp2: 3400, lpt: 0.07, q: 1.2, pan: pan, bus: uiIn });
      tone({ t: t, type: 'sawtooth', f: f, det: 8, a: 0.03, s: dur, d: 0.05, g: g * 0.8, lp: 600, lp2: 2600, lpt: 0.09, q: 1, pan: pan, bus: uiIn });
    }
    function boom(t, g) {
      tone({ t: t, f: 120, f2: 46, gt: 0.09, a: 0.003, d: 0.14, g: g, bus: uiIn });
      noise({ t: t, type: 'lowpass', f: 700, q: 0.5, a: 0.002, d: 0.03, g: g * 0.25, bus: uiIn });
    }
    var UI = {
      click: function (t) {
        noise({ t: t, f: 3000, q: 1.2, a: 0.0006, d: 0.003, g: 0.6, bus: uiIn });
        tone({ t: t, f: 1500, f2: 900, gt: 0.02, a: 0.001, d: 0.008, g: 0.3, bus: uiIn });
      },
      hover: function (t) { tone({ t: t, f: 2200, a: 0.002, d: 0.012, g: 0.1, bus: uiIn }); },
      ready: function (t) {
        tone({ t: t, type: 'triangle', f: mtof(76), a: 0.004, d: 0.045, g: 0.09, bus: uiIn });
        tone({ t: t + 0.07, type: 'triangle', f: mtof(81), a: 0.004, d: 0.07, g: 0.1, bus: uiIn });
      },
      countdown: function (t) {
        tone({ t: t, type: 'triangle', f: 660, a: 0.004, s: 0.07, d: 0.03, g: 0.2, bus: uiIn });
        tone({ t: t, f: 1320, a: 0.004, s: 0.05, d: 0.02, g: 0.05, bus: uiIn });
      },
      score: function (t) {                // bright rising fifth
        chime(t, 88, 0.2, 0.13, -0.15); chime(t + 0.095, 95, 0.22, 0.24, 0.15);
        tone({ t: t + 0.095, f: mtof(107), a: 0.002, d: 0.1, g: 0.03, bus: uiIn });
      },
      scoreOpp: function (t) {             // lower, duller, falling
        tone({ t: t, type: 'triangle', f: mtof(67), a: 0.006, d: 0.1, g: 0.16, lp: 1300, bus: uiIn });
        tone({ t: t + 0.12, type: 'triangle', f: mtof(63), a: 0.006, d: 0.2, g: 0.17, lp: 1100, bus: uiIn });
      },
      combo: function (t) {
        [84, 88, 91, 95, 96, 100].forEach(function (m, q) { chime(t + q * 0.055, m, 0.13 + q * 0.012, 0.12 + q * 0.03, (q % 2 ? 0.4 : -0.4)); });
        noise({ t: t, type: 'highpass', f: 6000, q: 0.5, a: 0.3, d: 0.12, g: 0.022, bus: uiIn });
      },
      mark: function (t) {                 // 8-ball pocket marked: dramatic minor sting
        boom(t, 0.5);
        [38, 50, 57, 62, 65].forEach(function (m, q) {
          tone({ t: t, type: 'sawtooth', f: mtof(m), det: (q % 2 ? 9 : -9), a: 0.006, s: 0.12, d: 0.28, g: 0.085, lp: 4200, lp2: 420, lpt: 0.7, q: 1.5, pan: (q - 2) * 0.25, bus: uiIn });
        });
        tone({ t: t + 0.02, f: mtof(86), a: 0.05, s: 0.5, d: 0.25, g: 0.03, vib: [11, 40], bus: uiIn });
        noise({ t: t, f: 7000, f2: 2500, ft: 0.5, q: 3, a: 0.004, d: 0.16, g: 0.07, bus: uiIn });
      },
      foul: function (t) {                 // buzzer-ish thud
        tone({ t: t, type: 'square', f: 98, a: 0.004, s: 0.17, d: 0.025, g: 0.2, lp: 750, bus: uiIn });
        tone({ t: t, type: 'square', f: 104.5, a: 0.004, s: 0.17, d: 0.025, g: 0.17, lp: 750, bus: uiIn });
        tone({ t: t, f: 95, f2: 50, gt: 0.1, a: 0.003, d: 0.09, g: 0.4, bus: uiIn });
      },
      start: function (t) {                // game-start flourish
        [72, 76, 79, 84, 88].forEach(function (m, q) { chime(t + q * 0.07, m, 0.13, 0.1, -0.4 + q * 0.2); });
        [84, 88, 91].forEach(function (m) { chime(t + 0.37, m, 0.13, 0.34, 0); });
        noise({ t: t, f: 800, f2: 7000, ft: 0.36, q: 1.2, a: 0.34, d: 0.05, g: 0.06, bus: uiIn });
        boom(t + 0.37, 0.28);
      },
      eight: function (t) {                // tension riser (~1 s) while the 8 ball heads for a pocket
        var D = 1.0, o1 = ctx.createOscillator(), o2 = ctx.createOscillator(), lp = biq('lowpass', 500, 4), vca = gain(0.6), lfo = ctx.createOscillator(), ld = gain(0.4), g = gain(0);
        o1.type = 'sawtooth'; o2.type = 'sawtooth';
        o1.frequency.setValueAtTime(196, t); o1.frequency.exponentialRampToValueAtTime(740, t + D);
        o2.frequency.setValueAtTime(197.5, t); o2.frequency.exponentialRampToValueAtTime(1112, t + D);
        lp.frequency.setValueAtTime(500, t); lp.frequency.exponentialRampToValueAtTime(5200, t + D);
        lfo.type = 'triangle'; lfo.frequency.setValueAtTime(7, t); lfo.frequency.exponentialRampToValueAtTime(26, t + D);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.03, t + 0.05); g.gain.linearRampToValueAtTime(0.11, t + D); g.gain.setTargetAtTime(0, t + D, 0.012);
        o1.connect(lp); o2.connect(lp); lp.connect(vca); lfo.connect(ld); ld.connect(vca.gain); vca.connect(g); g.connect(uiIn);
        [o1, o2, lfo].forEach(function (o) { o.start(t); o.stop(t + D + 0.1); }); done(o1, g);
        noise({ t: t, type: 'highpass', f: 1500, f2: 7000, ft: D, q: 1, a: D, d: 0.012, g: 0.05, bus: uiIn });
      },
      win: function (t) {                  // triumphant fanfare, ~2 s
        brass(t, 67, 0.09, 0.13, -0.2); brass(t + 0.13, 72, 0.09, 0.13, 0); brass(t + 0.26, 76, 0.09, 0.14, 0.2);
        brass(t + 0.4, 79, 0.24, 0.15, 0); boom(t + 0.4, 0.4);
        brass(t + 0.72, 76, 0.08, 0.12, 0); brass(t + 0.86, 79, 0.08, 0.13, 0);
        [72, 76, 79, 84].forEach(function (m, q) { brass(t + 1.0, m, 0.75, q === 3 ? 0.14 : 0.085, (q - 1.5) * 0.3); });
        boom(t + 1.0, 0.5);
        noise({ t: t + 1.0, type: 'highpass', f: 5500, q: 0.5, a: 0.004, d: 0.3, g: 0.05, bus: uiIn });
        [96, 100, 103, 108, 103, 108].forEach(function (m, q) { chime(t + 1.08 + q * 0.085, m, 0.07, 0.12, q % 2 ? 0.5 : -0.5); });
      },
      lose: function (t) {                 // sad trombone
        [[70, 0, 0.26], [69, 0.36, 0.26], [68, 0.72, 0.26], [67, 1.08, 0.75]].forEach(function (n, q) {
          var f = mtof(n[0]), last = q === 3;
          tone({ t: t + n[1], type: 'sawtooth', f: f, f2: f * (last ? 0.955 : 0.985), gt: n[2] + 0.1, a: 0.03, s: n[2], d: 0.06, g: 0.17,
            lp: 350, lp2: last ? 700 : 1300, lpt: 0.12, q: 2.5, vib: last ? [5.5, 28] : null, bus: uiIn });
        });
      }
    };
    var UI_GAP = { eight: 1.0, win: 1.5, lose: 1.5, mark: 0.5, start: 0.5, combo: 0.15 }, uiLast = {};
    function ui(name, delay) {
      if (!live() || !Object.prototype.hasOwnProperty.call(UI, name)) return;
      var t = T(delay);
      if (uiLast[name] != null && t - uiLast[name] < (UI_GAP[name] || 0.03) && t >= uiLast[name]) return;   // ignore per-frame re-triggers
      uiLast[name] = t;
      UI[name](t);
    }


    // ---------------------------------------------------------------- shop cosmetics: whack impacts + victory extras
    function crowdVoice(t, f0, dur, pan, g) {     // one "yeah!/woo!" voice: glottal source through two formants
      var o = ctx.createOscillator(), f1 = biq('bandpass', rr(500, 800), 5), f2 = biq('bandpass', rr(1000, 1700), 6), v = gain(0), m = gain(1), end;
      o.setPeriodicWave(glottal);
      o.frequency.setValueAtTime(f0 * 0.85, t); o.frequency.exponentialRampToValueAtTime(f0 * rr(1.15, 1.45), t + dur * 0.35); o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + dur);
      f1.frequency.setValueAtTime(fq(rr(380, 520)), t); f1.frequency.linearRampToValueAtTime(fq(rr(650, 850)), t + dur * 0.4);
      o.connect(f1); o.connect(f2); f1.connect(m); f2.connect(m); m.connect(v);
      end = envelope(v, t, dur * 0.18, dur * 0.45, dur * 0.18, g * pg(pan));
      o.start(t); o.stop(end); done(o, panTo(v, pan, uiIn));
    }
    function clap(t, pan, g) {
      noise({ t: t, type: 'bandpass', f: rr(1000, 2200), q: 1.4, a: 0.0008, d: 0.012, g: g, pan: pan, bus: uiIn });
      noise({ t: t + 0.004, type: 'highpass', f: 3500, q: 0.5, a: 0.0006, d: 0.006, g: g * 0.3, pan: pan, bus: uiIn });
    }
    var FX = {
      // --- whack impacts (sfx bus, panned to the hit) ---
      starsBonk: function (t, p) {                          // the normal bonk + a long flock of tweeting birds
        playBuf(bonk, { t: t, rate: 1.05 * sm, g: 0.9, pan: p, bus: sfxIn });
        playBuf(thumps[1], { t: t, rate: 1.25 * sm, g: 0.35, pan: p, bus: sfxIn });
        for (var q = 0; q < 14; q++) {
          var tk = t + 0.15 + q * 0.13 + rr(-0.02, 0.02), pp = clamp(p + 0.6 * Math.sin(q * 1.3), -1, 1), f = pick([2637, 2960, 3322, 3520]) * rr(0.97, 1.03);
          tone({ t: tk, f: f * 0.8, f2: f * 1.25, gt: 0.04, a: 0.003, s: 0.025, d: 0.015, g: 0.04, pan: pp, bus: sfxIn });
          tone({ t: tk + 0.055, f: f * 0.9, f2: f * 1.3, gt: 0.035, a: 0.003, s: 0.02, d: 0.012, g: 0.03, pan: pp, bus: sfxIn });
        }
      },
      chicken: function (t, p) {                            // rubber chicken: squeezed reed squeal, then the wheezy refill
        playBuf(thumps[1], { t: t, rate: 1.4 * sm, g: 0.35, pan: p, bus: sfxIn });
        [[0, 0.32, 1.0], [0.36, 0.2, 0.75]].forEach(function (n) {
          var tt = t + n[0], d = n[1], f = 880 * sm;
          tone({ t: tt, type: 'sawtooth', f: f * 1.15, f2: f * 1.55, gt: d * 0.3, a: 0.012, s: d * 0.7, d: 0.04, g: 0.13 * n[2], lp: 1800, lp2: 3800, lpt: d * 0.3, q: 6, vib: [24, 55], pan: p, bus: sfxIn });
          tone({ t: tt, type: 'square', f: f * 2.3, f2: f * 2.0, gt: d, a: 0.015, s: d * 0.6, d: 0.04, g: 0.035 * n[2], lp: 4200, q: 3, pan: p, bus: sfxIn });
          noise({ t: tt, type: 'bandpass', f: 2600, q: 3, a: 0.01, s: d * 0.6, d: 0.04, g: 0.07 * n[2], pan: p, bus: sfxIn });
        });
        noise({ t: t + 0.62, type: 'bandpass', f: 1200, f2: 600, ft: 0.25, q: 2, a: 0.05, s: 0.12, d: 0.06, g: 0.06, pan: p, bus: sfxIn });     // wheeze back in
        for (var q = 0; q < 6; q++) noise({ t: t + 0.02 + q * 0.05, type: 'bandpass', f: rr(500, 900), q: 1.2, a: 0.004, d: 0.03, g: 0.08, pan: p, bus: sfxIn });   // feather flaps
      },
      comicBonk: function (t, p) {                          // woodblock "bonk" + a springy boing
        playBuf(bonk, { t: t, rate: 0.78 * sm, g: 1.0, pan: p, bus: sfxIn });
        playBuf(pick(tocks), { t: t, rate: 0.55 * sm, g: 0.5, pan: p, bus: sfxIn });
        tone({ t: t + 0.03, type: 'triangle', f: 150 * sm, f2: 420 * sm, gt: 0.5, a: 0.005, s: 0.25, d: 0.15, g: 0.16, vib: [17, 260], pan: p, bus: sfxIn });
        tone({ t: t + 0.03, f: 300 * sm, f2: 840 * sm, gt: 0.5, a: 0.005, s: 0.2, d: 0.12, g: 0.05, vib: [17, 260], pan: p, bus: sfxIn });
        noise({ t: t, type: 'highpass', f: 5000, q: 0.5, a: 0.002, d: 0.06, g: 0.08, pan: p, bus: sfxIn });
      },
      gong: function (t, p) {                               // deep tam-tam: inharmonic partials, beating pairs, mallet thump
        var f0 = 82 * sm;
        [[1, 1.0, 1.3], [1.505, 0.55, 1.0], [2.0, 0.45, 0.9], [2.43, 0.38, 0.75], [2.98, 0.3, 0.6], [3.6, 0.22, 0.5], [4.4, 0.15, 0.38], [5.9, 0.08, 0.25]].forEach(function (m, q) {
          var f = f0 * m[0];
          tone({ t: t, f: f * 0.985, f2: f, gt: 0.6, a: 0.004 + q * 0.004, d: m[2], g: 0.16 * m[1], pan: p * 0.6, bus: sfxIn });
          tone({ t: t, f: f * 1.006, a: 0.006 + q * 0.004, d: m[2] * 0.9, g: 0.1 * m[1], pan: -p * 0.3, bus: sfxIn });
        });
        playBuf(thud, { t: t, rate: 0.8 * sm, g: 0.7, pan: p, bus: sfxIn });
        noise({ t: t, type: 'bandpass', f: 1400, f2: 600, ft: 1.2, q: 1.5, a: 0.08, s: 0.2, d: 0.5, g: 0.05, pan: p, bus: sfxIn });   // shimmer swell
      },
      thunder: function (t, p) {                            // crack + electric buzz + rolling rumble
        noise({ t: t, type: 'highpass', f: 1500, q: 0.5, a: 0.0008, d: 0.025, g: 1.0, pan: p, bus: sfxIn });
        noise({ t: t, type: 'bandpass', f: 3000, f2: 600, ft: 0.15, q: 0.7, a: 0.001, d: 0.05, g: 0.6, pan: p, bus: sfxIn });
        playBuf(thud, { t: t, rate: 0.7 * sm, g: 0.8, pan: p, bus: sfxIn });
        tone({ t: t, type: 'sawtooth', f: 120, a: 0.004, s: 0.5, d: 0.08, g: 0.06, lp: 2500, q: 2, vib: [31, 90], pan: p, bus: sfxIn });
        tone({ t: t, type: 'square', f: 60, a: 0.004, s: 0.45, d: 0.08, g: 0.04, lp: 900, pan: p, bus: sfxIn });
        for (var q = 0; q < 10; q++) noise({ t: t + rr(0.02, 0.6), type: 'highpass', f: 4000, q: 0.6, a: 0.0005, d: 0.004, g: rr(0.1, 0.3), pan: p, bus: sfxIn });   // sparks
        noise({ t: t + 0.03, type: 'lowpass', f: 400, f2: 90, ft: 1.4, q: 0.7, a: 0.05, s: 0.3, d: 0.5, g: 0.5, pink: true, pan: p * 0.5, bus: sfxIn });
        for (q = 0; q < 4; q++) noise({ t: t + 0.25 + q * rr(0.2, 0.35), type: 'lowpass', f: 300, q: 0.7, a: 0.03, d: 0.15, g: rr(0.15, 0.3), pink: true, pan: rr(-0.5, 0.5), bus: sfxIn });
      },
      // --- victory extras (ui bus) ---
      confettiPop: function (t, p) {
        tone({ t: t, f: 180, f2: 55, gt: 0.08, a: 0.002, d: 0.06, g: 0.3, pan: p, bus: uiIn });
        noise({ t: t, type: 'lowpass', f: 2500, q: 0.6, a: 0.001, d: 0.03, g: 0.55, pan: p, bus: uiIn });
        noise({ t: t + 0.03, type: 'highpass', f: 4500, q: 0.5, a: 0.1, s: 0.3, d: 0.4, g: 0.035, pan: p, bus: uiIn });   // paper rustle
      },
      cheer: function (t) {
        noise({ t: t, type: 'bandpass', f: 900, q: 0.6, a: 0.5, s: 1.8, d: 0.8, g: 0.22, pink: true, bus: uiIn });           // the roar
        noise({ t: t, type: 'bandpass', f: 2200, q: 0.8, a: 0.4, s: 1.6, d: 0.7, g: 0.06, pink: true, bus: uiIn });
        for (var q = 0; q < 16; q++) crowdVoice(t + rr(0, 0.5) + (q > 10 ? rr(0.8, 1.6) : 0), pick([140, 165, 190, 220, 260, 300, 340]), rr(0.5, 0.9), rr(-0.9, 0.9), rr(0.03, 0.06));
        for (q = 0; q < 2; q++) tone({ t: t + 0.3 + q * 0.9, f: 1900, f2: 2900, gt: 0.25, a: 0.02, s: 0.15, d: 0.08, g: 0.06, pan: q ? 0.6 : -0.6, bus: uiIn });   // whistles
        for (q = 0; q < 110; q++) { var u = q / 110, tc = t + 0.2 + u * 3.6 + rr(-0.03, 0.03); clap(tc, rr(-0.9, 0.9), 0.22 * (1 - u * 0.75)); }
      },
      sulk: function (t) {                                  // a long deflating sigh, then a muted "wah... wahhh"
        noise({ t: t, type: 'bandpass', f: 900, f2: 380, ft: 1.1, q: 2.5, a: 0.25, s: 0.5, d: 0.3, g: 0.14, pink: true, bus: uiIn });
        noise({ t: t, type: 'bandpass', f: 2200, f2: 1100, ft: 1.1, q: 3, a: 0.25, s: 0.4, d: 0.25, g: 0.04, pink: true, bus: uiIn });
        [[55, 1.3, 0.35], [54, 1.75, 0.8]].forEach(function (n, q) {
          var f = mtof(n[0]);
          tone({ t: t + n[1], type: 'sawtooth', f: f, f2: f * (q ? 0.94 : 0.99), gt: n[2] + 0.1, a: 0.04, s: n[2], d: 0.08, g: 0.13, lp: 300, lp2: q ? 600 : 900, lpt: 0.15, q: 3, vib: q ? [5, 30] : null, bus: uiIn });
        });
      },
      fwLaunch: function (t, p) {
        tone({ t: t, f: 700, f2: 2400, gt: 0.75, a: 0.05, s: 0.6, d: 0.05, g: 0.035, pan: p, bus: uiIn });
        noise({ t: t, type: 'bandpass', f: 1500, f2: 4000, ft: 0.75, q: 1.5, a: 0.05, s: 0.6, d: 0.05, g: 0.05, pan: p, bus: uiIn });
      },
      fwBurst: function (t, p) {
        tone({ t: t, f: 95, f2: 38, gt: 0.25, a: 0.003, d: 0.2, g: 0.5, pan: p, bus: uiIn });
        noise({ t: t, type: 'lowpass', f: 1200, f2: 200, ft: 0.6, q: 0.6, a: 0.002, d: 0.25, g: 0.45, pink: true, pan: p, bus: uiIn });
        for (var q = 0; q < 22; q++) noise({ t: t + 0.25 + rr(0, 0.9), type: 'highpass', f: rr(3000, 6000), q: 0.7, a: 0.0005, d: 0.005, g: rr(0.05, 0.16), pan: clamp(p + rr(-0.4, 0.4), -1, 1), bus: uiIn });   // crackle
      },
      spotlight: function (t) {                             // big light switch clunk, hum, then a triumphant sting
        playBuf(thumps[0], { t: t, rate: 0.7, g: 0.8, bus: uiIn }); playBuf(pick(tocks), { t: t, rate: 0.5, g: 0.5, bus: uiIn });
        tone({ t: t, type: 'sawtooth', f: 100, a: 0.05, s: 2.5, d: 0.5, g: 0.012, lp: 400, bus: uiIn });
        var s = t + 0.35;
        brass(s, 67, 0.1, 0.13, -0.2); brass(s + 0.14, 67, 0.1, 0.13, 0.2); brass(s + 0.28, 72, 0.9, 0.12, 0);
        [60, 64, 67, 72, 76].forEach(function (m, q) { brass(s + 0.28, m, 1.0, q === 4 ? 0.11 : 0.07, (q - 2) * 0.3); });
        boom(s + 0.28, 0.55);
        [84, 88, 91, 96, 100, 103].forEach(function (m, q) { chime(s + 0.3 + q * 0.07, m, 0.06, 0.4, q % 2 ? 0.5 : -0.5); });
        noise({ t: s + 0.28, type: 'highpass', f: 6000, q: 0.5, a: 0.3, s: 0.6, d: 0.5, g: 0.04, bus: uiIn });   // shimmer
      }
    };
    function fx(name, pan, delay) {
      if (!live() || !Object.prototype.hasOwnProperty.call(FX, name)) return;
      FX[name](T(delay), clamp(num(pan, 0), -1, 1));
    }
    var WHACK_HIT = { stars: 'starsBonk', chicken: 'chicken', comic: 'comicBonk', gong: 'gong', lightning: 'thunder' };

    // ---------------------------------------------------------------- ambience
    var amb = { on: false, timer: null, set: null };
    var VOWELS = [[730, 1150], [560, 1750], [320, 2150], [520, 920], [360, 820], [500, 1450], [640, 1350], [420, 1900]];
    var KICKS = [[1, 0, 0, 0, 0, 0, 0, 0.7, 0, 0, 1, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0.8, 0, 0, 0, 1, 0, 0, 0.6, 0, 0], [1, 0, 0, 0.6, 0, 0, 0, 0, 1, 0, 0.7, 0, 0, 0, 0, 0]];
    var COMPS = [[[0, 5], [6, 2]], [[2, 2], [6, 2], [10, 4]], [[4, 1.5], [7, 1.5], [12, 1.5], [15, 1]], [[0, 2], [3, 3], [10, 2]]];
    var LICKS = [   // [step, semitones above the key, length in 16ths] — minor pentatonic / blues
      [[0, 12, 2], [2, 15, 1], [3, 12, 2], [6, 10, 2], [8, 7, 4]],
      [[2, 7, 1], [3, 10, 1], [4, 12, 3], [8, 15, 2], [10, 12, 1], [11, 10, 3]],
      [[0, 19, 3], [4, 17, 1], [5, 15, 2], [8, 12, 4]],
      [[6, 10, 1], [7, 12, 1], [8, 15, 2], [10, 17, 2], [12, 15, 1], [13, 12, 3]],
      [[0, 15, 1], [1, 17, 1], [2, 18, 1], [3, 19, 3], [8, 15, 2], [10, 12, 4]],
      [[4, 12, 2], [6, 12, 1], [8, 10, 2], [10, 7, 2], [12, 10, 1], [13, 12, 3]]
    ];

    function buildAmbience(t0) {
      var S = { src: [], voices: [], jb: null, nextClink: t0 + rr(2.5, 7), nextLaugh: t0 + rr(9, 20), nextBed: t0 };
      // -- crowd bus: distant, band-limited, mostly reverberant
      var crowdIn = gain(1), cHP = biq('highpass', 170, 0.6), cLP = biq('lowpass', 2300, 0.6), crowdG = gain(0.27), q;
      crowdIn.connect(cHP); cHP.connect(cLP); cLP.connect(crowdG);
      var cDry = gain(0.15), cWet = gain(1.0); crowdG.connect(cDry); cDry.connect(ambIn); crowdG.connect(cWet); cWet.connect(ambRevIn);
      S.crowdIn = crowdIn; S.crowdG = crowdG; S.out = [cDry, cWet];
      var pitches = [104, 196, 126, 218, 0, 0, 0];
      for (q = 0; q < pitches.length; q++) (function (f0, q) {
        var v = { base: f0, next: t0 + rr(0, 1.8), left: 0, decl: 1.1, level: rr(0.55, 1) * (f0 ? 1 : 0.8) };
        var nz = ctx.createBufferSource(), ng = gain(f0 ? 0.5 : 2.2), mix = gain(1), g2 = gain(0.45);
        nz.buffer = pinkBuf; nz.loop = true; nz.playbackRate.value = rr(0.75, 1.3);
        v.f1 = biq('bandpass', 500, 3.5); v.f2 = biq('bandpass', 1500, 5); v.amp = gain(0);
        nz.connect(ng); ng.connect(mix);
        if (f0) {
          v.osc = ctx.createOscillator(); v.osc.setPeriodicWave(glottal); v.osc.frequency.value = f0;
          var fm = gain(60); nz.connect(fm); fm.connect(v.osc.detune);        // breathy jitter
          var og = gain(0.3); v.osc.connect(og); og.connect(mix); v.osc.start(t0); S.src.push(v.osc);
        }
        mix.connect(v.f1); mix.connect(v.f2); v.f1.connect(v.amp); v.f2.connect(g2); g2.connect(v.amp);
        panTo(v.amp, rr(-0.9, 0.9), crowdIn);
        nz.start(t0, R() * 5); S.src.push(nz); S.voices.push(v);
      })(pitches[q], q);
      // -- far-off babble bed + air
      var bed = ctx.createBufferSource(), bedF = biq('bandpass', 430, 0.5), bedG = gain(0.06);
      bed.buffer = pinkBuf; bed.loop = true; bed.playbackRate.value = 0.9;
      bed.connect(bedF); bedF.connect(bedG); bedG.connect(crowdIn); bed.start(t0, 2.2); S.src.push(bed); S.bedG = bedG;
      // -- mains / neon hum
      var h1 = ctx.createOscillator(), h2 = ctx.createOscillator(), hLP = biq('lowpass', 480, 0.7), hG = gain(0.0035), h1G = gain(0.006);
      h1.frequency.value = 50; h2.type = 'sawtooth'; h2.frequency.value = 100;
      h1.connect(h1G); h1G.connect(ambIn); h2.connect(hLP); hLP.connect(hG); hG.connect(ambIn);
      h1.start(t0); h2.start(t0); S.src.push(h1, h2); S.out.push(h1G, hG); S.humG = hG;
      // -- clinks bus
      var clG = gain(1), clDry = gain(0.5), clWet = gain(0.9);
      clG.connect(clDry); clDry.connect(ambIn); clG.connect(clWet); clWet.connect(ambRevIn); S.clink = clG; S.out.push(clDry, clWet);
      // -- jukebox bus: heard through the room -> band-limited and mostly reverb
      var jbIn = gain(1), jHP = biq('highpass', 62, 0.7), jLP1 = biq('lowpass', 1300, 0.9), jLP2 = biq('lowpass', 2100, 0.5), jOut = gain(0.085), jDry = gain(0.4), jWet = gain(0.85);
      jbIn.connect(jHP); jHP.connect(jLP1); jLP1.connect(jLP2); jLP2.connect(jOut); jOut.connect(jDry); jDry.connect(ambIn); jOut.connect(jWet); jWet.connect(ambRevIn);
      var hatHP = biq('highpass', 6500, 0.7); hatHP.connect(jbIn);
      var epBus = gain(1), epLfo = ctx.createOscillator(), epLd = gain(0.18); epLfo.frequency.value = 4.6; epLfo.connect(epLd); epLd.connect(epBus.gain); epBus.connect(jbIn); epLfo.start(t0); S.src.push(epLfo);
      S.jbIn = jbIn; S.hatHP = hatHP; S.epBus = epBus; S.out.push(jDry, jWet);
      S.jb = { song: null, startAt: t0 + (opts.jukeDelay != null ? opts.jukeDelay : rr(1.5, 3)) };
      return S;
    }

    function pumpVoice(v, t0, until) {
      var t, dur, vow, stress, guard = 0, lim = 200 + (until - t0) * 40;
      if (v.next < t0) v.next = t0 + 0.02;
      while (v.next < until && guard++ < lim) {
        t = v.next;
        if (v.left <= 0) {                // listening / breathing pause between phrases
          v.amp.gain.setTargetAtTime(0, t, 0.07);
          v.next = t + rr(0.35, 2.6); v.left = 3 + Math.floor(R() * 12); v.decl = rr(1.06, 1.16);
          continue;
        }
        dur = rr(0.13, 0.29); vow = pick(VOWELS); stress = R() < 0.28 ? 1 : rr(0.45, 0.8);
        v.f1.frequency.setTargetAtTime(vow[0] * rr(0.9, 1.1), t, 0.03);
        v.f2.frequency.setTargetAtTime(vow[1] * rr(0.9, 1.1), t, 0.03);
        v.amp.gain.setTargetAtTime(v.level * stress, t, 0.022);
        v.amp.gain.setTargetAtTime(v.level * stress * rr(0.04, 0.4), t + dur * rr(0.55, 0.75), 0.03);
        if (v.osc) v.osc.frequency.setTargetAtTime(v.base * v.decl * rr(0.93, 1.09) * (stress === 1 ? 1.07 : 1), t, 0.04);
        v.decl = Math.max(0.86, v.decl - 0.022);
        v.left--; v.next = t + dur;
      }
    }
    function glass(S, t, f, g, pan) {
      var grp = gain(pg(pan)), last = panTo(grp, pan, S.clink), end;
      end = tone({ t: t, f: f, a: 0.001, d: rr(0.16, 0.36), g: g, bus: grp });
      tone({ t: t, f: f * 2.32, a: 0.001, d: 0.13, g: g * 0.55, bus: grp });
      tone({ t: t, f: f * 3.86, a: 0.001, d: 0.08, g: g * 0.3, bus: grp });
      tone({ t: t, f: f * 5.2, a: 0.001, d: 0.045, g: g * 0.16, bus: grp });
      noise({ t: t, type: 'highpass', f: 5000, q: 0.5, a: 0.0005, d: 0.003, g: g * 0.7, bus: grp });
      later(end + 0.2, function () { try { last.disconnect(); } catch (e) { /* gone */ } });
    }
    function clinkEvent(S, t) {
      var kind = R(), f = rr(1900, 3300), g = rr(0.012, 0.028), pan = rr(-0.9, 0.9);
      if (kind > 0.82) { playBuf(knock, { t: t, rate: rr(0.7, 1.0), g: rr(0.03, 0.06), pan: pan, lp: 1200, bus: S.clink }); return; }  // bottle put down
      glass(S, t, f, g, pan);
      if (kind < 0.4) glass(S, t + rr(0.07, 0.16), f * rr(1.07, 1.3), g * 0.85, pan + rr(-0.1, 0.1));                                // cheers
      if (kind < 0.12) glass(S, t + rr(0.25, 0.4), f * rr(0.8, 0.95), g * 0.6, pan);
    }
    function laughEvent(S, t) {
      var n = 2 + Math.floor(R() * 3), q;
      for (q = 0; q < n; q++) (function () {
        var st = t + rr(0, 0.4), f0 = pick([118, 145, 205, 245, 285]) * rr(0.92, 1.08), rate = rr(4.6, 6.3), bursts = 4 + Math.floor(R() * 6), len = bursts / rate, b, tb, lvl;
        var osc = ctx.createOscillator(), nz = ctx.createBufferSource(), ng = gain(0.9), og = gain(0.3), mix = gain(1), f1 = biq('bandpass', rr(640, 800), 3.5), f2 = biq('bandpass', rr(1150, 1450), 5), g2 = gain(0.5), ampG = gain(0), level = rr(0.5, 0.9);
        osc.setPeriodicWave(glottal); osc.frequency.setValueAtTime(f0 * 1.3, st); osc.frequency.exponentialRampToValueAtTime(f0 * 0.82, st + len);
        nz.buffer = pinkBuf; nz.loop = true;
        osc.connect(og); og.connect(mix); nz.connect(ng); ng.connect(mix); mix.connect(f1); mix.connect(f2); f1.connect(ampG); f2.connect(g2); g2.connect(ampG);
        ampG.gain.setValueAtTime(0, st);
        for (b = 0; b < bursts; b++) {
          tb = st + b / rate; lvl = level * Math.pow(0.86, b) * (b === 0 ? 0.75 : 1);
          ampG.gain.setTargetAtTime(lvl, tb, 0.014); ampG.gain.setTargetAtTime(lvl * 0.07, tb + 0.5 / rate, 0.024);
        }
        ampG.gain.setTargetAtTime(0, st + len, 0.05);
        osc.start(st); osc.stop(st + len + 0.4); nz.start(st, R() * 5); nz.stop(st + len + 0.4);
        done(osc, panTo(ampG, rr(-0.8, 0.8), S.crowdIn));
      })();
      S.crowdG.gain.setTargetAtTime(0.4, t, 0.3); S.crowdG.gain.setTargetAtTime(0.27, t + 1.5, 0.7);     // the room swells with it
    }

    // -- jukebox instruments (all into S.jbIn, which is band-limited + reverberant)
    function jbKick(S, t, v) { tone({ t: t, f: 125, f2: 47, gt: 0.07, a: 0.002, d: 0.085, g: v, bus: S.jbIn }); }
    function jbSnare(S, t, v) {
      noise({ t: t, f: 1700, q: 0.7, a: 0.001, d: 0.055, g: v * 0.9, bus: S.jbIn });
      tone({ t: t, f: 215, f2: 175, gt: 0.05, a: 0.001, d: 0.04, g: v * 0.45, bus: S.jbIn });
    }
    function jbHat(S, t, v, open) {
      var src = ctx.createBufferSource(), g = gain(0), d = open ? 0.07 : 0.016;
      src.buffer = whiteBuf; g.gain.setValueAtTime(v, t); g.gain.setTargetAtTime(0, t, d);
      src.connect(g); g.connect(S.hatHP); src.start(t, R() * 1.5, d * 7); done(src, g);
    }
    function jbBass(S, t, m, len) {
      var f = mtof(m);
      tone({ t: t, type: 'sawtooth', f: f, a: 0.006, s: len * 0.65, d: 0.06, g: 0.22, lp: 900, lp2: 300, lpt: 0.16, q: 2, bus: S.jbIn });
      tone({ t: t, f: f, a: 0.006, s: len * 0.65, d: 0.07, g: 0.14, bus: S.jbIn });
    }
    function jbKeys(S, t, notes, len, v) {
      notes.forEach(function (m) {
        var f = mtof(m), osc = ctx.createOscillator(), o2 = ctx.createOscillator(), g2 = gain(0.3), g = gain(0);
        osc.type = 'triangle'; osc.frequency.value = f; o2.frequency.value = f * 2;
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + 0.005); g.gain.setTargetAtTime(v * 0.35, t + 0.005, 0.18); g.gain.setTargetAtTime(0, t + len, 0.06);
        osc.connect(g); o2.connect(g2); g2.connect(g); g.connect(S.epBus);
        osc.start(t); o2.start(t); osc.stop(t + len + 0.45); o2.stop(t + len + 0.45); done(osc, g);
      });
    }
    function jbLead(S, t, m, len) {
      tone({ t: t, type: 'sawtooth', f: mtof(m), a: 0.012, s: len * 0.8, d: 0.07, g: 0.17, lp: 2400, lp2: 1000, lpt: 0.2, q: 1.5, vib: len > 0.3 ? [5.4, 22] : null, bus: S.jbIn });
    }
    function jbNewSong(t) {
      var minor = R() < 0.35;
      return { key: pick([40, 41, 43, 45, 46, 48]), d16: 60 / rr(88, 100) / 4, swing: rr(0.55, 0.63), minor: minor,
        prog: minor ? [0, 0, 0, 0, 5, 5, 0, 0, 8, 7, 0, 7] : (R() < 0.5 ? [0, 5, 0, 0, 5, 5, 0, 0, 7, 5, 0, 7] : [0, 0, 0, 0, 5, 5, 0, 0, 7, 5, 0, 7]),
        kick: pick(KICKS), bassPat: Math.floor(R() * 3) % 3, compPat: Math.floor(R() * COMPS.length) % COMPS.length,
        choruses: 3 + Math.floor(R() * 3), chorus: 0, bar: 0, step: 0, barT: t, cur: null, lastLead: -9 };
    }
    function fold(m, lo) { while (m < lo) m += 12; while (m >= lo + 12) m -= 12; return m; }
    function jbGenBar(song) {
      var off = song.prog[song.bar], lastBar = song.chorus === song.choruses - 1 && song.bar === 11;
      if (lastBar) off = 0;
      var nextOff = song.prog[(song.bar + 1) % 12], root = fold(song.key + off, 36), nextRoot = fold(song.key + nextOff, 36);
      var min = song.minor && (off === 0 || off === 5), third = min ? 3 : 4, b = { bass: [], comp: [], lead: [], ghost: {}, hat16: {}, fill: false, chord: null }, q, pat, lick;
      var appr = nextRoot + (R() < 0.6 ? -1 : 2);
      if (song.bassPat === 1) {
        pat = min ? [0, 3, 7, 10, 12, 10, 7, 3] : [0, third, 7, 9, 10, 9, 7, third];
        for (q = 0; q < 8; q++) b.bass.push([q * 2, root + pat[q], 1.7]);
        if (R() < 0.5) b.bass[7][1] = appr;
      } else if (song.bassPat === 0) {
        b.bass.push([0, root, 3]); if (R() < 0.5) b.bass.push([3, root, 0.8]);
        b.bass.push([6, root + 7, 2], [8, root + 10, 2], [10, root + 12, 1.5]);
        b.bass.push([12, root + (R() < 0.5 ? 10 : 7), 2]); b.bass.push([14, R() < 0.7 ? appr : root + 5, 1.5]);
      } else {
        b.bass.push([0, root, 5], [6, root + 12, 1], [8, root, 3]);
        if (R() < 0.6) b.bass.push([11, root + 7, 1]);
        b.bass.push([12, root + 10, 2], [14, appr, 1.5]);
      }
      b.chord = [fold(root + third, 55), fold(root + 10, 55), fold(root + (min ? 7 : 14), 55)];
      pat = COMPS[R() < 0.75 ? song.compPat : Math.floor(R() * COMPS.length) % COMPS.length];
      for (q = 0; q < pat.length; q++) if (R() < 0.85) b.comp.push(pat[q]);
      for (q = 0; q < 16; q++) { if (q % 4 !== 0 && R() < 0.1) b.ghost[q] = 1; if ((q & 1) && R() < 0.3) b.hat16[q] = 1; }
      if (song.chorus > 0 && !lastBar && song.bar - song.lastLead > 1 && song.bar !== 11 && R() < 0.42) {
        lick = pick(LICKS); song.lastLead = song.bar;
        for (q = 0; q < lick.length; q++) b.lead.push([lick[q][0], song.key + (song.key >= 45 ? 12 : 24) + lick[q][1], lick[q][2]]);
      }
      if (song.bar === 0) song.lastLead = -9;
      b.fill = song.bar === 11 && R() < 0.7;
      song.cur = b;
    }
    function jbStepTime(song) { var s = song.step, d = song.d16; return song.barT + (s >> 1) * 2 * d + ((s & 1) ? 2 * d * song.swing : 0); }
    function jbStep(S, song) {
      var s = song.step, d = song.d16, t = jbStepTime(song) + rr(0, 0.005), b, q, hv;
      if (s === 0) jbGenBar(song);
      b = song.cur;
      if (song.kick[s]) jbKick(S, t, 0.36 * song.kick[s]);
      if (s === 4 || s === 12) jbSnare(S, t + 0.009, 0.5);
      else if (b.fill && s >= 12) jbSnare(S, t, 0.2 + (s - 12) * 0.08);
      else if (b.ghost[s]) jbSnare(S, t, 0.1);
      hv = (s & 1) ? (b.hat16[s] ? 0.1 : 0) : (s % 4 === 2 ? 0.22 : 0.14);
      if (hv) jbHat(S, t, hv, s === 14 && R() < 0.2);
      for (q = 0; q < b.bass.length; q++) if (b.bass[q][0] === s) jbBass(S, t, b.bass[q][1], b.bass[q][2] * d);
      for (q = 0; q < b.comp.length; q++) if (b.comp[q][0] === s) jbKeys(S, t + rr(0, 0.008), b.chord, b.comp[q][1] * d, rr(0.15, 0.2));
      for (q = 0; q < b.lead.length; q++) if (b.lead[q][0] === s) jbLead(S, t, b.lead[q][1], b.lead[q][2] * d);
      song.step++;
      if (song.step === 16) {
        song.step = 0; song.barT += 16 * d; song.bar++;
        if (song.bar === 12) { song.bar = 0; song.chorus++; }
      }
    }
    function pumpJukebox(S, t0, until) {
      var jb = S.jb, song, guard = 0, root, lim = 100 + (until - t0) * 12;
      while (guard++ < lim) {
        if (!jb.song) {
          if (jb.startAt < t0) jb.startAt = t0 + 0.05;
          if (jb.startAt >= until) return;
          jb.song = jbNewSong(jb.startAt);
        }
        song = jb.song;
        if (jbStepTime(song) < t0 - 0.05) song.barT += (t0 + 0.05 - jbStepTime(song));     // fell behind (throttled tab): skip ahead
        if (song.chorus >= song.choruses) {                                               // final hit, then the record changes
          if (song.barT >= until) return;
          root = fold(song.key, 36);
          jbKick(S, song.barT, 0.45); jbBass(S, song.barT, root, 8 * song.d16);
          jbKeys(S, song.barT, [fold(root + (song.minor ? 3 : 4), 55), fold(root + 10, 55), fold(root + 14, 55)], 8 * song.d16, 0.14);
          jb.startAt = song.barT + 16 * song.d16 + rr(2.5, 4.5); jb.song = null;
          continue;
        }
        if (jbStepTime(song) >= until) return;
        jbStep(S, song);
      }
    }
    function pump(until) {
      var S = amb.set, t0 = now(), q, guard = 0;
      if (!S || !amb.on || !live()) return;
      until = num(until, t0 + num(opts.horizon, 1.6));
      for (q = 0; q < S.voices.length; q++) pumpVoice(S.voices[q], t0, until);
      if (S.nextBed < t0) S.nextBed = t0;
      while (S.nextBed < until && guard++ < 1e4) {
        S.bedG.gain.setTargetAtTime(0.06 * rr(0.6, 1.4), S.nextBed, 1.2);
        S.humG.gain.setTargetAtTime(0.0035 * rr(0.7, 1.3), S.nextBed, 0.4);
        S.nextBed += rr(2, 5);
      }
      if (S.nextClink < t0) S.nextClink = t0 + rr(1, 4);
      while (S.nextClink < until && guard++ < 2e4) { clinkEvent(S, S.nextClink); S.nextClink += rr(4, 15); }
      if (S.nextLaugh < t0) S.nextLaugh = t0 + rr(5, 15);
      while (S.nextLaugh < until && guard++ < 3e4) { laughEvent(S, S.nextLaugh); S.nextLaugh += rr(16, 40); }
      pumpJukebox(S, t0, until);
    }
    function startAmbience() {
      if (amb.on || disposed) return;
      amb.on = true;
      var t = now();
      if (amb.set) killSet(amb.set, t + 0.05);
      amb.set = buildAmbience(t + 0.02);
      ambOn.gain.cancelScheduledValues(t); ambOn.gain.setTargetAtTime(1, t, offline ? 0.15 : 0.7);
      pump();
      if (!offline) amb.timer = setInterval(function () { pump(); }, 300);
    }
    function killSet(S, at) {
      S.src.forEach(function (s) { try { s.stop(at); } catch (e) { /* stopped */ } });
      setTimeout(function () { S.out.forEach(function (n) { try { n.disconnect(); } catch (e) { /* gone */ } }); }, Math.max(0, (at - now()) * 1000 + 3000));
    }
    function stopAmbience() {
      if (!amb.on) return;
      amb.on = false;
      var t = now();
      if (amb.timer) { clearInterval(amb.timer); amb.timer = null; }
      ambOn.gain.cancelScheduledValues(t); ambOn.gain.setTargetAtTime(0, t, 0.25);
      if (amb.set) { killSet(amb.set, t + 2); amb.set = null; }
    }

    // ---------------------------------------------------------------- mix controls
    function applyVolume() {
      var t = now();
      master.gain.setTargetAtTime(muted ? 0 : vol.master, t, 0.02);
      sfxGain.gain.setTargetAtTime(vol.sfx * SFX_CAL, t, 0.02);
      uiGain.gain.setTargetAtTime(vol.sfx * UI_CAL, t, 0.02);
      ambGain.gain.setTargetAtTime(vol.ambience * AMB_CAL, t, 0.05);
    }
    function setVolume(v) {
      if (!v) return;
      if (v.master != null) vol.master = clamp(num(v.master, vol.master), 0, 1);
      if (v.sfx != null) vol.sfx = clamp(num(v.sfx, vol.sfx), 0, 1);
      if (v.ambience != null) vol.ambience = clamp(num(v.ambience, vol.ambience), 0, 1);
      applyVolume();
    }
    function setMuted(m) { muted = !!m; applyVolume(); }
    function dispose() {
      stopAmbience(); stopCharge(); disposed = true;
      try { clip.disconnect(); rollSrc.stop(); rollLfo.stop(); wobLfo.stop(); } catch (e) { /* already gone */ }
    }

    return {
      ctx: ctx, out: clip, pre: pre,
      setVolume: setVolume, setMuted: setMuted,
      ballHit: ballHit, cueHit: cueHit, cushion: cushion, pocket: pocket, roll: roll, setCharge: setCharge,
      whack: whack, setDazed: setDazed, setSlowmo: setSlowmo, ui: ui, fx: fx,
      startAmbience: startAmbience, stopAmbience: stopAmbience, dispose: dispose, _pump: pump, _amb: function () { return amb.set; }
    };
  }

  // =====================================================================================================
  // Public facade: one live engine, created lazily by init() from a user gesture.
  var eng = null, failed = false, warned = false;
  var pend = { vol: null, muted: false, amb: false };
  function unlock() { if (eng && eng.ctx.state !== 'running' && eng.ctx.resume) { try { var p = eng.ctx.resume(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* not allowed yet */ } } }
  function call(name, args) {
    if (!eng) return;
    try { return eng[name].apply(eng, args); }
    catch (e) { if (!warned) { warned = true; if (window.console && console.warn) console.warn('DC.Audio.' + name + ' failed: ' + (e && e.message)); } }
  }
  /* ---- music: one looping track per venue, lazily loaded from music/<id>.js (base64 OGG, so it works from file:// too),
   * decoded with WebAudio for a gapless loop, routed through the daze filter like everything else. */
  var MUSIC_GAIN = 0.34;
  var mus = { want: null, level: 1, id: null, src: null, g: null, buf: {}, loading: {} };
  function loadTrack(id, cb) {
    if (mus.buf[id]) return cb(mus.buf[id]);
    if (mus.loading[id]) { mus.loading[id].push(cb); return; }
    mus.loading[id] = [cb];
    function done(b) { var l = mus.loading[id]; mus.loading[id] = null; if (b) mus.buf[id] = b; if (b) l.forEach(function (f) { f(b); }); }
    function dec() {
      var b64 = DC.MusicData && DC.MusicData[id]; if (!b64 || !eng) return done(null);
      var bin = atob(b64), u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      DC.MusicData[id] = null;
      try { eng.ctx.decodeAudioData(u.buffer, function (b) { done(b); }, function () { done(null); }); } catch (e) { done(null); }
    }
    if (DC.MusicData && DC.MusicData[id]) return dec();
    var sc = document.createElement('script'); sc.src = 'music/' + id + '.js'; sc.onload = dec; sc.onerror = function () { done(null); };
    document.head.appendChild(sc);
  }
  function musicApply() {
    if (!eng) return;
    var ctx = eng.ctx, t = ctx.currentTime;
    if (mus.id === mus.want) { if (mus.g) mus.g.gain.setTargetAtTime(mus.level * MUSIC_GAIN, t, 0.4); return; }
    if (mus.src) { var old = mus.src, og = mus.g; og.gain.setTargetAtTime(0, t, 0.35); setTimeout(function () { try { old.stop(); og.disconnect(); } catch (e) {} }, 1800); }
    mus.src = mus.g = null; mus.id = mus.want;
    if (!mus.want) return;
    var id = mus.want;
    loadTrack(id, function (buf) {
      if (mus.want !== id || mus.src || !eng) return;
      var c = eng.ctx, src = c.createBufferSource(), g = c.createGain();
      src.buffer = buf; src.loop = true; g.gain.value = 0; src.connect(g); g.connect(eng.pre);
      src.start(); g.gain.setTargetAtTime(mus.level * MUSIC_GAIN, c.currentTime, 0.6);
      mus.src = src; mus.g = g;
    });
  }
  var Audio = {
    ready: false,
    init: function () {
      if (eng) { unlock(); return true; }
      if (failed) return false;
      var AC = window.AudioContext || window.webkitAudioContext, ctx;
      if (!AC) { failed = true; return false; }
      try {
        try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e1) { ctx = new AC(); }
        eng = create(ctx, {});
      } catch (e) {
        eng = null; failed = true;
        if (window.console && console.warn) console.warn('DC.Audio: WebAudio unavailable (' + (e && e.message) + ')');
        return false;
      }
      Audio.ready = true;
      if (pend.vol) eng.setVolume(pend.vol);
      if (pend.muted) eng.setMuted(true);
      ['pointerdown', 'keydown', 'touchend'].forEach(function (ev) { window.addEventListener(ev, unlock, true); });
      document.addEventListener('visibilitychange', function () { if (!document.hidden) unlock(); });
      unlock();
      if (pend.amb) eng.startAmbience();
      musicApply();
      return true;
    },
    setVolume: function (v) {
      if (v) { pend.vol = pend.vol || {}; if (v.master != null) pend.vol.master = v.master; if (v.sfx != null) pend.vol.sfx = v.sfx; if (v.ambience != null) pend.vol.ambience = v.ambience; }
      call('setVolume', arguments);
    },
    setMuted: function (m) { pend.muted = !!m; call('setMuted', arguments); },
    startAmbience: function () { pend.amb = true; call('startAmbience', arguments); },
    stopAmbience: function () { pend.amb = false; call('stopAmbience', arguments); },
    /* music(id, level): play track id (null = silence) at level 0..1; same id only changes the level */
    music: function (id, level) { mus.want = id || null; if (level != null) mus.level = level; musicApply(); },
    musicLevel: function (level) { mus.level = level; musicApply(); },
    _create: create,
    _engine: function () { return eng; }
  };
  ['ballHit', 'cueHit', 'cushion', 'pocket', 'roll', 'setCharge', 'whack', 'setDazed', 'setSlowmo', 'ui', 'fx'].forEach(function (name) {
    Audio[name] = function () { return call(name, arguments); };
  });
  DC.Audio = Audio;
})();
