/* Dual Cue 8 Ball — game: rules, input, camera, opponent, effects, online sync.
 * Modes: 'cpu' (local vs computer), 'host' and 'guest' (online, host-authoritative).
 * Player 0 = reds / cue1 (host), player 1 = yellows / cue2 (guest or computer).
 */
(function () {
  'use strict';
  var DC = window.DC, CFG = DC.CFG, UI = DC.UI, Net = DC.Net, FX = DC.FX;
  var AU = DC.Audio || {};
  var VENUE_MUSIC = { bar: 'corner_pocket' };   // venue -> track in music/ (other rooms: tracks still to come)
  function track() { return VENUE_MUSIC[(DC.SKIN && DC.SKIN.venue) || 'bar'] || null; }
  function au(name) { var f = AU[name]; if (f) { try { return f.apply(AU, Array.prototype.slice.call(arguments, 1)); } catch (e) {} } }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  var V3 = THREE.Vector3, QS = /[?&]test=1/.test(location.search);
  var PCOL = [CFG.COLORS.p1, CFG.COLORS.p2], PCSS = ['#ff3b47', '#ffc928'], PRGB = [[1.6, 0.25, 0.3], [1.6, 1.15, 0.2]];
  var TYPE_OF = ['red', 'yellow'], CUE_OF = ['cue1', 'cue2'], TAGS = ['Reds', 'Yellows'];
  var OPP_NAME = 'Computer';
  var CHARS = [
    { id: 'bitterbal', name: 'Bitterbal Bob' }, { id: 'geese', name: 'Meneer G. Ans' }, { id: 'shark', name: 'The Pool Shark' },
    { id: 'automaton', name: 'Dubbeltje' }, { id: 'sloth', name: 'Slome Sjaak' }
  ];   // models load on demand from models/<id>.js (only the opponent you face is downloaded)
  CHARS.push({ id: 'mannequin', name: 'Mannequin' });
  function charName(id) { for (var i = 0; i < CHARS.length; i++) if (CHARS[i].id === id) return CHARS[i].name; return 'Mannequin'; }
  function ownChar(id) {   // one of the player's own (bought) characters
    id = validChar(id); if (!DC.Meta || DC.Meta.owns('opp', id)) return id;
    for (var i = 0; i < CHARS.length; i++) if (DC.Meta.owns('opp', CHARS[i].id)) return CHARS[i].id; return 'mannequin';
  }
  function validChar(id) { for (var i = 0; i < CHARS.length; i++) if (CHARS[i].id === id) return id; return CHARS[0].id; }
  var modelCache = {}, oppChar = null, oppToken = 0;
  // shell fur for furry characters (grown on the exported low-poly skin)
  // shell fur for furry characters, grown where the model's _furmask attribute says (length factor 0..1)
  var FUR = {

  };
  function addFur(id, model) {
    if (!FUR[id] || !DC.Fur) return;
    DC.Fur.apply(model, { select: function () { return FUR[id]; }, layers: settings.quality === 'low' ? 8 : settings.quality === 'high' ? 20 : 14 });
  }
  var BUILD = (function () { var t = document.querySelector('script[src*="src/game.js"]'); var m = t && /[?&]v=([^&]+)/.exec(t.src); return m ? m[1] : ''; })();
  var modelWait = {};
  /* fetch models/<id>.js only when that character is needed (a script tag also works from file://) */
  function fetchModel(id, cb) {
    DC.Models = DC.Models || {};
    if (DC.Models[id]) return cb(true);
    if (modelWait[id]) { modelWait[id].push(cb); return; }
    modelWait[id] = [cb];
    var sc = document.createElement('script'); sc.src = 'models/' + id + '.js' + (BUILD ? '?v=' + BUILD : '');
    function fin(ok) { var l = modelWait[id]; modelWait[id] = null; l.forEach(function (f) { f(ok); }); }
    sc.onload = function () { fin(!!DC.Models[id]); }; sc.onerror = function () { console.error('model ' + id + ' failed to download'); fin(false); };
    document.head.appendChild(sc);
  }
  function loadModel(id, cb) {
    if (id === 'mannequin' || !THREE.GLTFLoader) return cb(null);
    var done = cb; cb = function (m) { if (m) addFur(id, m); done(m); };
    if (modelCache[id]) return cb(modelCache[id].clone(true));
    if (!DC.Models || !DC.Models[id]) return fetchModel(id, function (ok) { if (!ok) return done(null); loadModel(id, done); });
    try {
      var bin = atob(DC.Models[id]), buf = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      DC.Models[id] = 'parsed';   // free the text copy
      var ld = new THREE.GLTFLoader(); if (window.MeshoptDecoder) ld.setMeshoptDecoder(window.MeshoptDecoder);
      ld.parse(buf.buffer, '', function (g) {
        g.scene.traverse(function (o) {
          if (!o.isMesh) return;
          var cards = o.material && /haircards/.test(o.material.name || '');      // hair cards (alpha-tested strips): no shadow casting
          o.castShadow = !cards; o.receiveShadow = true; if (o.material) o.material.envMapIntensity = 1.0;
          if (cards) { o.userData.hairCards = true; o.material.alphaTest = o.material.alphaTest || 0.4; o.material.side = THREE.DoubleSide; }
        });
        modelCache[id] = g.scene; cb(g.scene.clone(true));
      }, function (e) { console.error('model ' + id, e); cb(null); });
    } catch (e) { console.error('model ' + id, e); cb(null); }
  }

  var canvas = UI.$('view'), settings = UI.settings;
  var R, scene, camera, bar, table, world, opp = null, cues = [null, null], guide, particles, fxLight, cos = null, celebrating = null, flashTint = [0.5, 0.42, 0.2];
  var balls = {}, G = null, ai = null, session = null, net = { offset: null, simTime: 0, sendT: 0, aimT: 0, wasMoving: 0 };
  var mode = 'menu', paused = false, view = 'chase', muted = false;
  var timeNow = 0, lastFrame = 0, timeScale = 1, shake = 0, dazeFx = 0, introT = 0, slowT = 0;
  var input = { aim: 0, pitch: 0, held: false, consumed: false, keys: {}, locked: false };
  /* phones and tablets: touch controls instead of mouse + keyboard */
  var TOUCH = !!((window.matchMedia && matchMedia('(pointer: coarse)').matches) || (navigator.maxTouchPoints > 0 && 'ontouchstart' in window));
  if (TOUCH) document.documentElement.classList.add('touch');
  var camPos = new V3(3.2, 1.8, 2.6), camLook = new V3(0, CFG.SURFACE_Y, 0), camDist = 1.05, camH = 0.42, anchor = new V3();
  var tA = new V3(), tB = new V3(), tC = new V3(), tQ = new THREE.Quaternion(), tQ2 = new THREE.Quaternion();
  var lim = { halfX: 3, halfZ: 3, maxY: 2.6 };
  var autoAi = null;
  function cueStats() { return DC.Meta ? DC.Meta.cueStats() : { power: 1, spin: 1, jitter: 0.005, guide: 1, chargeMul: 1, rollShoot: 0 }; }
  /* handling: against the computer you may shoot again while your ball is still rolling slowly */
  function settled(p, cb) {
    if (!world.isMoving(cb)) return true;
    if (cb.state === 'fall' || !G || G.kind !== 'cpu' || p !== G.local) return false;
    return Math.hypot(cb.vx || 0, cb.vz || 0) < cueStats().rollShoot;
  }
  var oppState = '', oppStroke = 0, localStrokeHide = 0, whack = null, countShown = 9, flash = 0, fxLightT = 0, hudT = 0;

  // ================================================================== boot
  function boot() {
    UI.init(handlers);
    UI.initMeta({ click: function () { au('init'); au('ui', 'click'); if (!G) au('music', track(), 0.6); }, equip: function () { UI.loading('Setting up your table…'); setTimeout(function () { location.reload(); }, 60); } });
    settings.opponent = ownChar(settings.opponent); settings.character = ownChar(settings.character);
    UI.setCharacters(CHARS, settings.opponent, settings.character);
    R = DC.Render.create(canvas, { quality: settings.quality });
    scene = new THREE.Scene(); scene.background = new THREE.Color(0x050403);
    camera = new THREE.PerspectiveCamera(40, 1, 0.03, 60);
    try { bar = DC.Bar.build({ quality: settings.quality }); scene.add(bar.group); if (bar.cameraLimits) lim = bar.cameraLimits; }
    catch (e) { console.error('bar failed', e); bar = null; fallbackLights(); }
    table = DC.Table.build({ quality: settings.quality }); scene.add(table.group);
    world = DC.Physics.createWorld(CFG);
    guide = FX.createGuide(scene); particles = FX.createParticles(scene);
    fxLight = new THREE.PointLight(0xffffff, 0, 2.2, 2); fxLight.position.set(0, CFG.SURFACE_Y + 0.25, 0); scene.add(fxLight);
    if (FX.createCosmetics) cos = FX.createCosmetics(scene, camera, cosHooks);
    cues[0] = DC.Cue.build({ player: 0, quality: settings.quality }); cues[1] = DC.Cue.build({ player: 1, quality: settings.quality });
    scene.add(cues[0].group); cues[0].group.visible = false; cues[1].group.visible = false;
    buildOpponent(1);
    rack();
    bakeEnv();
    au('setVolume', { master: settings.volume });
    bindInput(); resize(); window.addEventListener('resize', resize);
    UI.loading(false);
    if (Net.roomFromUrl) { openLobby(); UI.$('codeInput').value = Net.roomFromUrl; lobbyState.msg = 'Enter your name, then press Join to enter room ' + Net.roomFromUrl + '.'; UI.lobby(lobbyState); }
    if (!QS) requestAnimationFrame(frame); else { lastFrame = 0; frameStep(1 / 60); }
  }
  function fallbackLights() {
    scene.add(new THREE.HemisphereLight(0x8899aa, 0x221a12, 0.6));
    var s = new THREE.SpotLight(0xffe2b8, 9, 6, 0.9, 0.6, 2); s.position.set(0, 2, 0); s.castShadow = true; scene.add(s, s.target); s.target.position.set(0, 0.8, 0);
  }
  function buildOpponent(idx, charId) {
    charId = validChar(charId || oppChar || settings.opponent);
    var token = ++oppToken;
    loadModel(charId, function (model) {
      if (token !== oppToken) return;
      makeOpponent(idx, model, charId); oppChar = charId;
      if (G) UI.setNames(G.names[0], G.names[1]);
    });
  }
  // what the visible character wears: online it is the other player's own set (sent in 'hello'); against the
  // computer (normal games, tournament, menu) the opponent wears the player's equipped set
  function oppWear() { return G && G.kind !== 'cpu' ? (net.otherWear || {}) : ((DC.SKIN && DC.SKIN.wear) || {}); }
  function makeOpponent(idx, model, charId) {
    if (opp && opp.group.parent) opp.group.parent.remove(opp.group);
    opp = null; oppState = '';
    if (!DC.Characters) return;
    try {
      opp = DC.Characters.buildOpponent({ quality: settings.quality, cue: cues[idx], model: model || undefined });
      scene.add(opp.group);
      if (DC.Wear && DC.Wear.attach) { try { DC.Wear.attach(opp, model ? charId : 'mannequin', oppWear(), { quality: settings.quality }); } catch (e) { console.error('wear failed', e); } }
      if (!cues[idx].group.parent) scene.add(cues[idx].group);
      cues[idx].group.visible = true;
    } catch (e) { console.error('opponent failed', e); opp = null; }
  }
  function bakeEnv() {
    var hide = [guide.group, particles.points, cues[0].group, cues[1].group];
    if (opp) hide.push(opp.group);
    for (var id in balls) hide.push(balls[id].mesh);
    try { DC.Render.bakeEnvironment(R.renderer, scene, new V3(0, CFG.BALL_Y + 0.22, 0), { size: R.q.envSize, hide: hide }); }
    catch (e) { console.warn('env bake failed', e); }
  }
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    R.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    particles.setScale(R.renderer.domElement.height, camera.fov);
    if (cos) cos.setScale(R.renderer.domElement.height, camera.fov);
  }

  // ---------------------------------------------------------------- shop cosmetics (local only: nothing goes over the network)
  function skin(k, d) { return (DC.SKIN && DC.SKIN[k]) || d; }
  var cosHooks = {
    head: function (v) { if (!opp) return false; return opp.getHeadPosition(v); },
    headR: function () { return opp && opp.rig && opp.rig.dims ? opp.rig.dims.headR : 0.12; },
    body: function (v) { var N = opp && opp.rig && opp.rig.nodes; if (!N || !N.pelvis) return false; N.pelvis.node.getWorldPosition(v); return v; },
    sound: function (name, x, z) { au('fx', name, panAt(x, z)); },
    flash: function (k, tint) { flash = Math.max(flash, k); flashTint = tint; },
    shake: function (k) { shake += k; },
    light: function (rgb, x, y, z, k) { fxLight.color.setRGB(rgb[0], rgb[1], rgb[2]); fxLight.position.set(x, y, z); fxLightT = Math.max(fxLightT, k); },
    dim: function (k) { if (bar) bar.setDim(k); }
  };
  function stopCosmetics() { celebrating = null; if (cos) cos.clear(); }

  // ================================================================== table setup
  function rack() {
    for (var id in balls) scene.remove(balls[id].mesh);
    balls = {}; world.clear();
    CFG.rackLayout().forEach(function (s, i) { addBall('b' + i, s.type, s.number, s.x, s.z); });
    addBall('cue1', 'cue1', 0, CFG.CUE1_SPAWN.x, CFG.CUE1_SPAWN.z);
    addBall('cue2', 'cue2', 0, CFG.CUE2_SPAWN.x, CFG.CUE2_SPAWN.z);
    world.drainEvents(); syncMeshes();
  }
  function addBall(id, type, number, x, z) {
    var b = world.addBall({ id: id, type: type, number: number, x: x, z: z });
    b.mesh = DC.Balls.create({ type: type, number: number, quality: settings.quality });
    b.lastShooter = null; scene.add(b.mesh); balls[id] = b;
  }
  function cueBallOf(p) { return balls[CUE_OF[p]]; }
  function syncMeshes() {
    for (var id in balls) {
      var b = balls[id], m = b.mesh;
      m.visible = !!b.active || b.state === 'fall';
      if (!m.visible) continue;
      m.position.set(b.x, CFG.BALL_Y + (b.y || 0), b.z);
      if (b.q) m.quaternion.set(b.q[0], b.q[1], b.q[2], b.q[3]);
    }
  }

  // ================================================================== match
  function beginMatch(kind, names, opts) {
    opts = opts || {};
    G = {
      mode: opts.mode || 'vs', level: opts.level || settings.difficulty, ch: opts.ch || settings.opponent, penalty: 0,
      kind: kind, auth: kind !== 'guest', local: kind === 'guest' ? 1 : 0, names: names,
      potted: [0, 0], finalPocket: [null, null], dazeFrom: [1e9, 1e9], dazedUntil: [0, 0],
      whackReadyAt: [CFG.WHACK_COOLDOWN, CFG.WHACK_COOLDOWN], winner: null, time: -3.2,
      aim: [Math.atan2(-CFG.CUE1_SPAWN.z, CFG.RACK_APEX_X - CFG.CUE1_SPAWN.x), Math.atan2(-CFG.CUE2_SPAWN.z, CFG.RACK_APEX_X - CFG.CUE2_SPAWN.x)],   // start aimed at the front ball
      charge: [0, 0], charging: false, chargeT: 0, tip: { x: 0, y: 0 }, stroke: null,
      respawns: [], lastPotAt: [-99, -99], combo: [0, 0], lastStriker: null,
      stats: { shots: [0, 0], pots: [0, 0], whacks: [0, 0] }, overAt: 0, shownWin: false,
      chars: kind === 'cpu' ? null : net.chars
    };
    mode = 'play'; document.documentElement.classList.add('playing'); paused = false; view = 'chase'; timeScale = 1; shake = 0; whack = null; countShown = 9; introT = 0;
    stopCosmetics();
    net.offset = null; net.simTime = G.time; net.sendT = 0;
    table.setPocketMarker(0, null); table.setPocketMarker(1, null);
    rack();
    var o = 1 - G.local;
    cues[0].group.visible = cues[1].group.visible = false;
    if (cues[G.local].group.parent !== scene) scene.add(cues[G.local].group);
    ai = null;
    if (G.mode === 'ta') {   // time attack: alone at the table, no rival cue ball, no opponent
      oppToken++; if (opp && opp.group.parent) opp.group.parent.remove(opp.group); opp = null; oppState = '';
      cues[1 - G.local].group.visible = false;
      for (var bid in balls) { var bx = balls[bid]; if (bx.type === 'cue2' || bx.type === 'yellow') { bx.active = false; bx.state = 'potted'; } }   // solo: one colour only
      syncMeshes(); UI.setRack(1, 0, false);
    } else buildOpponent(o, kind === 'cpu' ? G.ch : (G.chars ? G.chars[o] : null));
    if (kind === 'cpu' && G.mode !== 'ta' && DC.AI) ai = DC.AI.create({ level: G.level, player: o, world: world, info: aiInfo, act: aiAct });
    UI.setNames(names[0], names[1], TAGS[0] + (G.local === 0 ? ' · you' : ''), TAGS[1] + (G.local === 1 ? ' · you' : ''));
    UI.setRack(0, 0, false); UI.setRack(1, 0, false); UI.setStatus(0, '7 to go'); UI.setStatus(1, '7 to go');
    if (G.mode === 'ta') { var best = DC.Meta && DC.Meta.taBest(); UI.setStatus(1, best != null ? 'Best ' + fmtT(best) : 'No best time yet'); }
    UI.setDaze(false); UI.setDazedPanel(0, false); UI.setDazedPanel(1, false); UI.setNet('');
    ['menu', 'lobby', 'win', 'pause', 'setup'].forEach(UI.hide); UI.show('hud');
    UI.hint(G.mode === 'ta' ? 'Solo: clear your 7 reds, then the 8 in your marked pocket. <b>Scratch +10 s</b>'
      : TOUCH ? '<b>Drag</b> to aim · <b>◀ ▶</b> fine aim · hold <b>SHOOT</b> · tap the <b>spin ball</b> · pinch to zoom'
      : '<b>Mouse</b> aim · hold <b>Space</b> to charge · <b>WASD</b> spin · <b>F</b> whack · <b>V</b> view', 9000);
    if (G.mode === 'tour' && DC.Meta && DC.Meta.tour()) { var tr = DC.Meta.tour(); setTimeout(function () { if (G && G.time < 0) UI.popup('Round ' + (tr.round + 1) + ' of ' + tr.total + ' · game ' + (tr.w + tr.l + 1), { color: '#ffc928' }); }, 400); }
    if (bar) bar.setDim(1);
    au('init'); au('startAmbience'); au('setDazed', false); au('setSlowmo', false); au('music', track(), 1);
    if (TOUCH) {   // phone: go full screen and sideways where the browser allows it
      var de = document.documentElement;
      try { if (!document.fullscreenElement && de.requestFullscreen) de.requestFullscreen().then(function () { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(function () {}); }).catch(function () {}); } catch (e) {}
    } else if (!QS && canvas.requestPointerLock && document.pointerLockElement !== canvas) { try { canvas.requestPointerLock(); } catch (e) {} }
  }
  function startTourGame() {
    var t = DC.Meta && DC.Meta.tour(); if (!t) return;
    au('startAmbience');
    beginMatch('cpu', [myName('You'), t.opp.name], { mode: 'tour', level: t.opp.level, ch: t.opp.ch });
  }
  function toMenu() {
    if (session) { session.close(); session = null; }
    G = null; ai = null; mode = 'menu'; document.documentElement.classList.remove('playing'); paused = false; timeScale = 1;
    stopCosmetics();
    ['hud', 'lobby', 'win', 'pause'].forEach(UI.hide); UI.show('menu');
    if (document.exitPointerLock) document.exitPointerLock();
    au('setDazed', false); au('setSlowmo', false); au('setCharge', null); au('music', track(), 0.6);
    if (bar) bar.setDim(1);
  }

  function fmtT(t) { t = Math.max(0, Math.round(t)); return ((t / 60) | 0) + ':' + ('0' + (t % 60)).slice(-2); }
  function isDazed(p) { return G.time >= G.dazeFrom[p] && G.time < G.dazedUntil[p]; }
  function whackAllowed() { return G.potted[0] < 7 && G.potted[1] < 7; }
  function canShoot(p) {
    if (!G || G.winner != null || G.time < 0) return false;
    var cb = cueBallOf(p);
    if (!cb || !cb.active || cb.state === 'fall' || !settled(p, cb) || isDazed(p)) return false;
    if (p === G.local && whack) return false;
    return true;
  }
  function canWhack(p) {
    return G && G.mode !== 'ta' && G.winner == null && G.time >= G.whackReadyAt[p] && whackAllowed() && !isDazed(p) && G.time >= G.dazedUntil[1 - p] && G.dazeFrom[1 - p] > 1e8;
  }

  // ---------------------------------------------------------------- authoritative actions
  function emit(ev) { applyEvent(ev); if (G.kind === 'host' && session) session.send('ev', ev); }

  function doStrike(p, s) {
    if (!canShoot(p)) return;
    var cb = cueBallOf(p), m = CFG.MAX_TIP_OFFSET;
    m *= 1.2;   // the best cues give up to 20 % more english
    var tx = clamp(s.tipX || 0, -m, m), ty = clamp(s.tipY || 0, -m, m), n = Math.hypot(s.dirX, s.dirZ) || 1;
    cb.lastShooter = p; G.lastStriker = p; G.stats.shots[p]++;
    // physics caps the tip offset at CFG.MAX_TIP_OFFSET; lift that cap for this strike so better cues really give more english
    var baseTip = CFG.MAX_TIP_OFFSET; CFG.MAX_TIP_OFFSET = m;
    try { world.strike(cb, { dirX: s.dirX / n, dirZ: s.dirZ / n, speed: clamp(s.speed, CFG.MIN_SHOT_SPEED, CFG.MAX_SHOT_SPEED * 1.1), tipX: tx, tipY: ty }); }
    finally { CFG.MAX_TIP_OFFSET = baseTip; }
    emit({ k: 'strike', p: p, v: s.speed });
    net.sendT = 0; net.wasMoving = 0.4;
  }
  function requestWhack(p) {
    if (!canWhack(p)) return;
    var at = G.time + 0.42;
    G.whackReadyAt[p] = G.time + CFG.WHACK_COOLDOWN; G.dazeFrom[1 - p] = at; G.dazedUntil[1 - p] = at + CFG.DAZE_SECONDS; G.stats.whacks[p]++;
    emit({ k: 'whack', f: p, at: at });
  }
  function onPocketAuth(e) {
    var b = e.ball, t = b.type;
    if (G.mode === 'ta' && t === 'yellow') { G.penalty += 5; emit({ k: 'pen', s: 5, pk: e.pocket }); return; }
    if (t === 'cue1' || t === 'cue2') {
      var p = t === 'cue1' ? 0 : 1;
      if (G.mode === 'ta') G.penalty += 10;
      G.respawns.push({ ball: b, at: G.time + 1.4 }); emit({ k: 'scratch', p: p, pk: e.pocket }); return;
    }
    if (t === 'eight') {
      var s = b.lastShooter != null ? b.lastShooter : (G.lastStriker != null ? G.lastStriker : 0);
      if (G.mode === 'ta') s = 0;
      var ok = G.potted[s] >= 7 && G.finalPocket[s] != null && e.pocket === G.finalPocket[s];
      emit({ k: 'win', w: ok ? s : 1 - s, by: s, ok: ok, early: G.potted[s] < 7, pk: e.pocket }); return;
    }
    var o = t === 'red' ? 0 : 1;
    G.potted[o]++; G.stats.pots[o]++;
    var mark = G.potted[o] >= 7 && G.finalPocket[o] == null;
    if (mark) G.finalPocket[o] = e.pocket;
    emit({ k: 'pot', o: o, by: b.lastShooter, pk: e.pocket, n: G.potted[o], mark: mark });
  }
  function attribute(e) {
    var a = e.a, b = e.b;
    if ((e.speedA || 0) >= (e.speedB || 0)) { if (a.lastShooter != null) b.lastShooter = a.lastShooter; }
    else if (b.lastShooter != null) a.lastShooter = b.lastShooter;
  }

  // ---------------------------------------------------------------- events shared by host / guest / cpu
  function pocketPos(i, out) { var p = CFG.geometry.pockets[i]; return out.set(p.x, CFG.SURFACE_Y + 0.05, p.z); }
  function screenOf(v) {
    tC.copy(v).project(camera);
    if (tC.z > 1 || Math.abs(tC.x) > 1.1 || Math.abs(tC.y) > 1.1) return {};
    return { x: (tC.x * 0.5 + 0.5) * window.innerWidth, y: (-tC.y * 0.5 + 0.5) * window.innerHeight - 30 };
  }
  function applyEvent(ev) {
    if (!G) return;
    var me = G.local, s;
    if (ev.k === 'strike') {
      if (ev.p !== me) { oppStroke = 0.3; G.charge[ev.p] = 0; }
    } else if (ev.k === 'pot') {
      G.potted[ev.o] = ev.n;
      if (ev.mark) { G.finalPocket[ev.o] = ev.pk; table.setPocketMarker(ev.o, ev.pk); }
      UI.setRack(ev.o, ev.n, ev.n >= 7); UI.pulsePanel(ev.o);
      UI.setStatus(ev.o, ev.n >= 7 ? 'On the 8 · marked pocket' : (7 - ev.n) + ' to go');
      G.combo[ev.o] = (G.time - G.lastPotAt[ev.o] < 4.5) ? G.combo[ev.o] + 1 : 1; G.lastPotAt[ev.o] = G.time;
      s = screenOf(pocketPos(ev.pk, tA));
      var c = G.combo[ev.o], mine = ev.o === me, gift = ev.by != null && ev.by !== ev.o;
      var text = gift ? (mine ? 'Gift!' : 'Oops!') : c >= 4 ? 'On fire!' : c === 3 ? 'Triple!' : c === 2 ? 'Double!' : (mine ? 'Nice pot!' : 'Rival pots');
      UI.popup(text, { x: s.x, y: s.y, color: PCSS[ev.o], size: mine ? '' : 'small' });
      au('ui', mine ? (c >= 2 ? 'combo' : 'score') : 'scoreOpp');
      if (bar) bar.pulse(PCOL[ev.o]);
      burst(ev.pk, PRGB[ev.o], 34);
      if (ev.mark) {
        setTimeout(function () { UI.popup(mine ? '8 ball time!' : 'Rival is on the 8', { color: mine ? '#fff' : PCSS[ev.o], size: mine ? 'big' : '' }); au('ui', 'mark'); }, 650);
        UI.hint(whackAllowed() ? '' : 'Whacks are off: someone is on the 8 ball.', 5000);
      }
    } else if (ev.k === 'scratch') {
      s = screenOf(pocketPos(ev.pk, tA));
      UI.popup(G.mode === 'ta' ? 'Scratch! +10 s' : 'Scratch!', { x: s.x, y: s.y, color: '#ff8a8f', size: ev.p === me ? '' : 'small' });
      if (ev.p === me) au('ui', 'foul');
    } else if (ev.k === 'pen') {
      s = screenOf(pocketPos(ev.pk, tA));
      UI.popup('+' + ev.s + ' s', { x: s.x, y: s.y, color: '#ff8a8f' }); au('ui', 'foul');
      UI.setStatus(0, (7 - G.potted[0]) + ' to go · +' + G.penalty + ' s');
    } else if (ev.k === 'whack') {
      G.dazeFrom[1 - ev.f] = ev.at; G.dazedUntil[1 - ev.f] = ev.at + CFG.DAZE_SECONDS;
      if (!G.auth) G.whackReadyAt[ev.f] = ev.at - 0.42 + CFG.WHACK_COOLDOWN;
      startWhackFx(ev.f);
    } else if (ev.k === 'win') {
      G.winner = ev.w; G.winEv = ev; G.overAt = timeNow + 2.2; G.charging = false; au('setCharge', null);
      var won = ev.w === me;
      UI.popup(G.mode === 'ta' ? (won ? 'Cleared!' : 'Failed') : won ? 'You win!' : 'You lose', { color: won ? '#ffc928' : '#9aa', size: 'big' });
      celebrating = won ? skin('win', 'nod') : null;
      if (celebrating === 'spotlight') au('fx', 'spotlight', 0, 0.75); else au('ui', won ? 'win' : 'lose');
      if (celebrating === 'cheer') au('fx', 'cheer', 0, 0.15);
      if (celebrating === 'sulk') au('fx', 'sulk', 0, 1.1);
      if (won && cos && celebrating !== 'nod') { var mcb = cueBallOf(me); cos.win(celebrating, mcb && mcb.active ? tA.set(mcb.x, CFG.SURFACE_Y, mcb.z) : (ev.pk != null ? pocketPos(ev.pk, tA) : tA.set(0, CFG.SURFACE_Y, 0))); }
      if (won) for (var i = 0; i < 5; i++) particles.emit({ x: (Math.random() - 0.5) * 1.6, y: CFG.SURFACE_Y + 1.0, z: (Math.random() - 0.5) * 0.8, n: 40, color: PRGB[me], speed: 1.6, up: 1.2, life: 2.2, size: 0.02, gravity: 1.2 });
    }
  }
  function burst(pk, rgb, n) {
    var p = CFG.geometry.pockets[pk];
    particles.emit({ x: p.x, y: CFG.SURFACE_Y + 0.03, z: p.z, n: n, color: rgb, speed: 0.7, up: 1.7, life: 0.9, size: 0.016, gravity: 3.2, spread: 0.6 });
    fxLight.color.setRGB(rgb[0], rgb[1], rgb[2]); fxLight.position.set(p.x * 0.93, CFG.SURFACE_Y + 0.22, p.z * 0.9); fxLightT = 1;
  }

  function onPhysicsEvents(evs) {
    for (var i = 0; i < evs.length; i++) {
      var e = evs[i];
      if (e.type === 'strike') {
        au('cueHit', clamp(e.speed / 8, 0.06, 1), panAt(e.ball.x, e.ball.z));
        particles.emit({ x: e.ball.x, y: CFG.BALL_Y, z: e.ball.z, n: 10, color: [0.5, 0.75, 1.5], speed: 0.35, up: 0.25, life: 0.45, size: 0.009, gravity: 0.6 });
        if (e.speed > 5.5) shake += (e.speed - 5) * 0.12;
      } else if (e.type === 'ball') {
        au('ballHit', clamp(e.impact / 6, 0, 1), panAt(e.x, e.z));
        if (e.impact > 2.2) particles.emit({ x: e.x, y: CFG.BALL_Y, z: e.z, n: Math.min(14, 3 + e.impact * 1.5 | 0), color: [1.7, 1.5, 1.1], speed: 0.5 + e.impact * 0.12, up: 0.2, life: 0.22, size: 0.007, gravity: 1 });
        if (e.impact > 3.5) shake += e.impact * 0.02;
        if (G && G.auth) attribute(e);
      } else if (e.type === 'cushion') {
        au('cushion', clamp(e.impact / 5, 0, 1), panAt(e.x, e.z));
      } else if (e.type === 'pocket') {
        var p = CFG.geometry.pockets[e.pocket];
        au('pocket', clamp(0.4 + (e.speed || 0) / 5, 0, 1), panAt(p.x, p.z));
        if (G && G.auth && G.winner == null) onPocketAuth(e);
      }
    }
  }
  function panAt(x, z) {
    tC.set(1, 0, 0).applyQuaternion(camera.quaternion);
    return clamp(((x - camera.position.x) * tC.x + (z - camera.position.z) * tC.z) / 1.1, -1, 1);
  }

  // ---------------------------------------------------------------- whack visuals
  function startWhackFx(from) {
    var me = G.local;
    if (from === me) {
      var c = cues[me], head = new V3(0, 1.6, 0);
      if (opp) opp.getHeadPosition(head);
      c.group.visible = true;
      whack = { t: 0, dur: 0.42, back: 0.36, from: c.group.getWorldPosition(new V3()), fromQ: c.group.quaternion.clone(), target: head, hit: false };
      whack.from.add(tA.set(0, 0, c.length / 2).applyQuaternion(whack.fromQ));
      whack.style = skin('whack', 'thud');
      au('whack', panAt(head.x, head.z), whack.dur, 0, whack.style);
      G.charging = false; au('setCharge', null);
    } else if (opp) {
      opp.whack(camera.position.clone().add(tA.set(0, -0.08, 0)), function () { shake += 1.6; flash = 1; UI.popup('Bonk!', { color: '#ffe14a', size: 'big' }); });
      au('whack', 0, 0.3);
    } else { setTimeout(function () { shake += 1.6; flash = 1; }, 400); au('whack', 0, 0.4); }
  }
  function updateWhack(dt) {
    if (!whack) return;
    var c = cues[G.local], w = whack, half = c.length / 2;
    w.t += dt;
    var out = w.t < w.dur, u = out ? w.t / w.dur : clamp((w.t - w.dur) / w.back, 0, 1), e = u * u * (3 - 2 * u);
    if (out) tA.copy(w.from).lerp(w.target, e);
    else { poseLocalCue(0.05); c.group.getWorldPosition(tB).add(tC.set(0, 0, half).applyQuaternion(c.group.quaternion)); tA.copy(w.target).lerp(tB, e); }
    tA.y += Math.sin(Math.PI * u) * (out ? 0.35 : 0.5);
    tB.copy(w.target).sub(w.from).setY(0).normalize(); tC.set(-tB.z, 0, tB.x);           // spin axis: horizontal, across the flight
    tQ.setFromAxisAngle(tC, (out ? e : 1 - e) * Math.PI * (out ? 5 : 4));
    tQ2.copy(out ? w.fromQ : c.group.quaternion).premultiply(tQ);
    if (!out && u >= 1) { whack = null; return; }
    c.group.quaternion.copy(tQ2); c.group.position.copy(tA).sub(tB.set(0, 0, half).applyQuaternion(tQ2));
    if (!out && !w.hit) {
      w.hit = true; shake += 0.7;
      var s = screenOf(w.target), WORD = { chicken: ['Squawk!', '#ffffff'], gong: ['GONG!', '#ffb340'], lightning: ['Zap!', '#9fd6ff'] }[w.style] || ['Bonk!', '#ffe14a'];
      if (w.style !== 'comic') UI.popup(WORD[0], { x: s.x, y: s.y, color: WORD[1], size: 'big' });
      if (w.style === 'thud' || !cos) particles.emit({ x: w.target.x, y: w.target.y, z: w.target.z, n: 26, color: [1.8, 1.4, 0.3], speed: 1.4, up: 0.6, life: 0.6, size: 0.018, gravity: 2.5 });
      else cos.whack(w.style, w.target, Math.max(0.3, G.dazedUntil[1 - G.local] - G.time));
      if (opp) { tB.copy(w.target).sub(w.from).setY(0).normalize(); opp.hitReact(tB.x, tB.z); }
    }
  }

  // ================================================================== local input
  function bindInput() {
    canvas.addEventListener('click', function () { if (!TOUCH && mode === 'play' && !input.locked && canvas.requestPointerLock) canvas.requestPointerLock(); });
    if (TOUCH) bindTouch();
    document.addEventListener('pointerlockchange', function () {
      input.locked = document.pointerLockElement === canvas;
      if (!input.locked) { input.held = false; if (mode === 'play' && G && G.winner == null && !QS) setPaused(true); }
    });
    window.addEventListener('mousemove', function (e) {
      if (!input.locked || mode !== 'play') return;
      var k = (e.shiftKey ? 0.00045 : 0.0022);
      input.aim += (e.movementX || 0) * k; input.pitch += (e.movementY || 0) * 0.0016;
    });
    canvas.addEventListener('mousedown', function (e) {
      if (!input.locked) return;
      if (e.button === 0) input.held = true;
      if (e.button === 2) tryWhack();
    });
    window.addEventListener('mouseup', function (e) { if (e.button === 0) input.held = false; });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    canvas.addEventListener('wheel', function (e) { camDist = clamp(camDist + (e.deltaY > 0 ? 0.08 : -0.08), 0.7, 1.9); e.preventDefault(); }, { passive: false });
    window.addEventListener('keydown', function (e) {
      if (e.target && /INPUT|SELECT/.test(e.target.tagName)) return;
      input.keys[e.code] = true;
      if (e.code === 'Space') { input.held = true; e.preventDefault(); }
      if (e.repeat) return;
      if (e.code === 'KeyF') tryWhack();
      if (e.code === 'KeyV') view = view === 'chase' ? 'wide' : 'chase';
      if (e.code === 'KeyR' && G) { G.tip.x = G.tip.y = 0; }
      if (e.code === 'KeyM') { muted = !muted; au('setMuted', muted); UI.hint(muted ? 'Sound off' : 'Sound on', 1200); }
      if (e.code === 'Escape' && mode === 'play') setPaused(!paused);
    });
    window.addEventListener('keyup', function (e) { input.keys[e.code] = false; if (e.code === 'Space') input.held = false; });
    window.addEventListener('blur', function () { input.keys = {}; input.held = false; });
  }
  /* touch: drag the table to aim (slow drags are finer), pinch to zoom, on-screen SHOOT / fine-aim / view / pause, drag the spin ball */
  function bindTouch() {
    var pts = {}, pinch = null;
    function list() { return Object.keys(pts).map(function (k) { return pts[k]; }); }
    canvas.addEventListener('touchstart', function (e) {
      [].forEach.call(e.changedTouches, function (t) { pts[t.identifier] = { x: t.clientX, y: t.clientY }; });
      var l = list(); if (l.length === 2) pinch = { d: Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y), c: camDist };
      e.preventDefault();
    }, { passive: false });
    canvas.addEventListener('touchmove', function (e) {
      [].forEach.call(e.changedTouches, function (t) {
        var o = pts[t.identifier]; if (!o) return;
        var dx = t.clientX - o.x, dy = t.clientY - o.y; o.x = t.clientX; o.y = t.clientY;
        if (Object.keys(pts).length === 1 && mode === 'play') {
          var k = 0.0009 + Math.min(0.0035, Math.abs(dx) * 0.00025);   // slow drag = fine, fast swipe = big turn
          input.aim += dx * k; input.pitch += dy * 0.0025;
        }
      });
      var l = list(); if (l.length === 2 && pinch) camDist = clamp(pinch.c * pinch.d / Math.max(20, Math.hypot(l[0].x - l[1].x, l[0].y - l[1].y)), 0.7, 1.9);
      e.preventDefault();
    }, { passive: false });
    function end(e) { [].forEach.call(e.changedTouches, function (t) { delete pts[t.identifier]; }); if (list().length < 2) pinch = null; }
    canvas.addEventListener('touchend', end); canvas.addEventListener('touchcancel', end);
    function hold(id, on, off) {
      var el = document.getElementById(id); if (!el) return;
      el.addEventListener('pointerdown', function (e) { e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch (x) {} el.classList.add('down'); on(); });
      ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (n) { el.addEventListener(n, function () { el.classList.remove('down'); if (off) off(); }); });
    }
    hold('tShoot', function () { input.held = true; }, function () { input.held = false; });
    hold('tLeft', function () { input.keys.TouchL = true; }, function () { input.keys.TouchL = false; });
    hold('tRight', function () { input.keys.TouchR = true; }, function () { input.keys.TouchR = false; });
    hold('tView', function () { view = view === 'chase' ? 'wide' : 'chase'; });
    hold('tPause', function () { if (mode === 'play') setPaused(true); });
    hold('whack', function () { tryWhack(); });
    var sb = document.getElementById('spinBall'), spinOn = false;
    function spinAt(e) {
      if (!G) return; var r = sb.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * 2 - 1, y = 1 - ((e.clientY - r.top) / r.height) * 2, n = Math.hypot(x, y);
      if (n > 1) { x /= n; y /= n; } G.tip.x = x; G.tip.y = y;
    }
    sb.addEventListener('pointerdown', function (e) { spinOn = true; try { sb.setPointerCapture(e.pointerId); } catch (x) {} spinAt(e); e.preventDefault(); });
    sb.addEventListener('pointermove', function (e) { if (spinOn) spinAt(e); });
    ['pointerup', 'pointercancel'].forEach(function (n) { sb.addEventListener(n, function () { spinOn = false; }); });
    sb.addEventListener('dblclick', function () { if (G) G.tip.x = G.tip.y = 0; });
  }
  function setPaused(on) {
    if (!G || G.winner != null) return;
    paused = on; UI.show('pause', on);
    if (TOUCH) return;
    if (!on && canvas.requestPointerLock && !QS) { try { canvas.requestPointerLock(); } catch (e) {} }
    else if (on && document.exitPointerLock) document.exitPointerLock();
  }
  function tryWhack() {
    if (!G || paused || mode !== 'play') return;
    var p = G.local;
    if (!canWhack(p)) { if (!whackAllowed()) UI.hint('No whacking once someone is on the 8 ball.', 1800); return; }
    if (G.auth) requestWhack(p); else if (session) session.send('in', { k: 'whack' });
  }

  function updateLocal(dt) {
    var p = G.local, can = canShoot(p) && !paused, dazed = isDazed(p), k = input.keys;
    if (!dazed) {
      G.aim[p] += input.aim + ((k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0)) * dt * (k.ShiftLeft || k.ShiftRight ? 0.12 : 0.9) + ((k.TouchR ? 1 : 0) - (k.TouchL ? 1 : 0)) * dt * 0.14;
      camH = clamp(camH + input.pitch, 0.2, 0.8);
    } else G.aim[p] += Math.sin(timeNow * 9) * dt * 0.9;                 // you can't hold a line while seeing stars
    input.aim = 0; input.pitch = 0;
    var sp = 1.6 * dt, t = G.tip;
    if (k.KeyW) t.y += sp; if (k.KeyS) t.y -= sp; if (k.KeyD) t.x += sp; if (k.KeyA) t.x -= sp;
    var n = Math.hypot(t.x, t.y); if (n > 1) { t.x /= n; t.y /= n; }

    if (G.stroke) {
      G.stroke.t += dt;
      if (G.stroke.t >= G.stroke.dur) {
        var s = G.stroke; G.stroke = null; localStrokeHide = 0.35; G.charge[p] = 0;
        if (G.auth) doStrike(p, s);
      }
    } else if (G.charging) {
      if (!can) { G.charging = false; G.charge[p] = 0; au('setCharge', null); }
      else {
        G.chargeT += dt; var r = Math.min(1, G.chargeT / (CFG.CHARGE_SECONDS * cueStats().chargeMul)); G.charge[p] = r; au('setCharge', r);
        if (!input.held) {
          G.charging = false; input.consumed = true; au('setCharge', null);
          var CS = cueStats(), a = G.aim[p] + (Math.random() + Math.random() + Math.random() - 1.5) * CS.jitter * (0.4 + r), m = CFG.MAX_TIP_OFFSET * CS.spin;
          var shot = { t: 0, dur: 0.085, dirX: Math.cos(a), dirZ: Math.sin(a), tipX: t.x * m, tipY: t.y * m,
                       speed: lerp(CFG.MIN_SHOT_SPEED, CFG.MAX_SHOT_SPEED * CS.power, Math.pow(r, 1.5)), from: r };
          G.stroke = shot;
          if (!G.auth && session) session.send('in', { k: 'strike', a: a, v: shot.speed, tx: shot.tipX, ty: shot.tipY });
        }
      }
    } else if (input.held && can && !input.consumed) { G.charging = true; G.chargeT = 0; }
    if (!input.held) input.consumed = false;
  }

  function poseLocalCue(extraGap) {
    var p = G.local, cb = cueBallOf(p), a = G.aim[p], m = CFG.MAX_TIP_OFFSET;
    var pull = G.stroke ? lerp(G.stroke.from * 0.24, -0.012, clamp(G.stroke.t / G.stroke.dur, 0, 1)) : G.charge[p] * 0.24;
    cues[p].setPose({ ballX: cb.x, ballZ: cb.z, dirX: Math.cos(a), dirZ: Math.sin(a), gap: 0.014 + pull + (extraGap || 0) + (G.charging ? Math.sin(timeNow * 40) * 0.0015 * G.charge[p] : 0),
                      elevation: 0.085, tipX: G.tip.x * m, tipY: G.tip.y * m });
  }
  function updateLocalCue(dt) {
    var p = G.local, c = cues[p], cb = cueBallOf(p);
    if (whack) return;
    if (localStrokeHide > 0) localStrokeHide -= dt;
    var showIt = G.winner == null && cb && cb.active && cb.state !== 'fall' && (G.stroke || localStrokeHide > 0 || settled(G.local, cb)) && G.time > -1.2;
    c.group.visible = !!showIt;
    if (showIt && (G.stroke || settled(G.local, cb))) poseLocalCue(0);
  }
  function updateGuide() {
    var p = G.local;
    if (!canShoot(p) || G.stroke || paused) { guide.set(null); return; }
    var cb = cueBallOf(p), a = G.aim[p];
    /* the guide only reaches a short way: 0.40 m with a 1-accuracy cue, 0.90 m with a 10 */
    var CS = cueStats(), reach = 0.25 + 0.65 * CS.guide, acc = CS.raw ? CS.raw.acc : 5;
    var hit = world.raycast(cb.x, cb.z, Math.cos(a), Math.sin(a), { ignore: cb, maxDist: reach });
    if (!hit || hit.kind === 'none') { guide.set({ x: cb.x, z: cb.z, stub: { x: cb.x + Math.cos(a) * reach, z: cb.z + Math.sin(a) * reach }, power: G.charge[p] }, timeNow); return; }
    var col = [1, 1, 1];
    if (hit.kind === 'ball' && hit.ball) {
      var t = hit.ball.type, on8 = G.potted[p] >= 7;
      var legal = on8 ? t === 'eight' : t === TYPE_OF[p];
      col = legal ? [0.35, 1.5, 0.6] : (t === 'eight' || t === TYPE_OF[1 - p] ? [1.6, 0.3, 0.25] : [1, 1, 1]);
    }
    guide.set({ x: cb.x, z: cb.z, hit: hit, color: col, power: G.charge[p], acc: acc }, timeNow);
  }

  // ================================================================== computer opponent glue
  function aiInfo() {
    var o = 1 - G.local;
    return { potted: G.potted, finalPocket: G.finalPocket, canShoot: canShoot(o), canWhack: canWhack(o),
             rivalCharging: G.charging, addressing: opp ? opp.isAddressing() : true };
  }
  var aiAct = {
    aim: function (dx, dz) { G.aim[1 - G.local] = Math.atan2(dz, dx); },
    charge: function (r) { G.charge[1 - G.local] = r; },
    strike: function (dx, dz, speed, tx, ty) { var o = 1 - G.local; G.charge[o] = 0; doStrike(o, { dirX: dx, dirZ: dz, speed: speed, tipX: tx * CFG.MAX_TIP_OFFSET, tipY: ty * CFG.MAX_TIP_OFFSET }); },
    whack: function () { requestWhack(1 - G.local); },
    idle: function () { G.charge[1 - G.local] = 0; }
  };
  function driveOpponent(dt) {
    if (!opp) return;
    if (!G) { if (oppState !== 'idle') { opp.setState('idle'); oppState = 'idle'; } opp.update(dt, timeNow); return; }
    var o = 1 - G.local, cb = cueBallOf(o), st;
    if (oppStroke > 0) oppStroke -= dt;
    if (G.winner != null) st = G.winner === o ? 'win' : (celebrating === 'sulk' ? 'sulk' : 'lose');
    else if (isDazed(o)) st = 'dazed';
    else if (oppStroke > 0) st = 'shoot';
    else if (G.charge[o] > 0.02) st = 'charge';
    else if (canShoot(o)) st = 'aim';
    else st = 'idle';
    if (cb && cb.active) opp.setShot({ ballX: cb.x, ballZ: cb.z, dirX: Math.cos(G.aim[o]), dirZ: Math.sin(G.aim[o]) });
    if (st !== oppState) { opp.setState(st); oppState = st; }
    opp.setCharge(G.charge[o]);
    opp.update(dt, timeNow);
  }

  // ================================================================== online
  var lobbyState = { stage: 'choose' };
  function openLobby() {
    ['menu', 'hud', 'win', 'pause'].forEach(UI.hide); UI.show('lobby');
    lobbyState = { stage: 'choose', title: 'Play a friend', msg: Net.isLocalFile
      ? 'You are running the game from a file on this computer. Room codes still work if your friend has the game too; for a link anyone can open, the game folder has to be hosted online.' : '' };
    UI.lobby(lobbyState);
  }
  function myName(fallback) { return settings.name || fallback; }
  function wireSession(s) {
    session = s;
    s.on('error', function (e) { lobbyState.msg = e.message; lobbyState.err = true; if (!s.connected && lobbyState.stage === 'room' && s.role === 'guest') lobbyState.stage = 'choose'; UI.lobby(lobbyState); });
    s.on('open', function () { s.send('hello', { name: myName(s.role === 'host' ? 'Host' : 'Guest'), ch: ownChar(settings.character), wear: (DC.SKIN && DC.SKIN.wear) || null }); });
    s.on('hello', function (d) {
      var nm = String((d && d.name) || 'Player').slice(0, 14);
      net.otherChar = validChar(d && d.ch);
      net.otherWear = DC.Wear && DC.Wear.clean ? DC.Wear.clean(d && d.wear) : null;   // the friend's hat / eyewear / smokable
      if (s.role === 'host') { lobbyState.seat1 = nm; lobbyState.canStart = true; lobbyState.msg = nm + ' joined. Start when you are both ready.'; }
      else { lobbyState.seat0 = nm; lobbyState.msg = 'Connected. Waiting for ' + nm + ' to start the match.'; }
      lobbyState.err = false; UI.lobby(lobbyState); au('ui', 'ready');
    });
    s.on('close', function () {
      if (mode === 'play') { UI.popup('Opponent left', { color: '#ff8a8f' }); setTimeout(function () { toMenu(); }, 1800); }
      else { lobbyState.seat1 = s.role === 'host' ? '' : lobbyState.seat1; lobbyState.canStart = false; lobbyState.msg = 'The other player disconnected.'; lobbyState.err = true; UI.lobby(lobbyState); }
    });
    s.on('start', function (d) { if (s.role === 'guest') { net.chars = d.chars; beginMatch('guest', d.names); } });
    s.on('again', function () { if (s.role === 'host' && G && G.winner != null) startOnline(); });
    s.on('ev', function (ev) { if (G && !G.auth) applyEvent(ev); });
    s.on('in', function (m) {
      if (!G || G.kind !== 'host' || !m) return;
      if (m.k === 'aim') { G.aim[1] = +m.a || 0; G.charge[1] = clamp(+m.c || 0, 0, 1); }
      else if (m.k === 'strike') { G.aim[1] = +m.a || 0; G.charge[1] = 0; doStrike(1, { dirX: Math.cos(G.aim[1]), dirZ: Math.sin(G.aim[1]), speed: +m.v || 1, tipX: +m.tx || 0, tipY: +m.ty || 0 }); }
      else if (m.k === 'whack') requestWhack(1);
    });
    s.on('snap', function (m) {
      if (!G || G.auth) return;
      var off = m.t - performance.now() / 1000;
      // follow the least-delayed packets at once, drift down slowly (so a stalled host is not out-run)
      net.offset = net.offset == null || off > net.offset ? off : net.offset + (off - net.offset) * 0.15;
      var prev = net.simTime, before = null, id;
      if (net.debug) { before = {}; for (id in balls) before[id] = [balls[id].x, balls[id].z]; }
      world.restore(m.s); net.simTime = m.t;
      var back = prev - m.t;
      if (back > 0 && back < 0.3) { world.step(back); net.simTime = prev; onPhysicsEvents(world.drainEvents()); }   // never show an older state than last frame
      if (before) { var pop = 0; for (id in balls) if (balls[id].active) pop = Math.max(pop, Math.hypot(balls[id].x - before[id][0], balls[id].z - before[id][1]));
        net.snaps = (net.snaps || 0) + 1; net.popSum = (net.popSum || 0) + pop; net.popMax = Math.max(net.popMax || 0, pop); if (pop > 0.005) net.popBig = (net.popBig || 0) + 1; }
      G.aim[0] = m.a; G.charge[0] = m.c;
      var r = m.r;
      for (var p = 0; p < 2; p++) {
        if (G.finalPocket[p] !== r.f[p]) table.setPocketMarker(p, r.f[p]);
        if (G.potted[p] !== r.p[p]) { UI.setRack(p, r.p[p], r.p[p] >= 7); }
      }
      G.potted = r.p; G.finalPocket = r.f; G.dazeFrom = r.d0.map(function (v) { return v == null ? 1e9 : v; }); G.dazedUntil = r.d1; G.whackReadyAt = r.w;
    });
  }
  function startOnline() {
    var names = [myName('Host'), lobbyState.seat1 || 'Guest'];
    net.chars = [ownChar(settings.character), net.otherChar || CHARS[0].id];
    session.send('start', { names: names, chars: net.chars });
    beginMatch('host', names);
  }
  function hostNet(dt) {
    if (!session || !session.connected) return;
    var moving = world.anyMoving(); if (moving) net.wasMoving = 0.4; else net.wasMoving -= dt;
    net.sendT -= dt;
    if (net.sendT > 0) return;
    net.sendT = net.wasMoving > 0 ? 0.05 : 0.1;
    session.send('snap', { t: G.time, s: world.snapshot(), a: G.aim[0], c: G.charge[0],
      r: { p: G.potted, f: G.finalPocket, d0: G.dazeFrom.map(function (v) { return v > 1e8 ? null : v; }), d1: G.dazedUntil, w: G.whackReadyAt } });
  }
  function guestNet(dt) {
    net.aimT -= dt;
    if (net.aimT <= 0 && session && session.connected) { net.aimT = 0.08; session.send('in', { k: 'aim', a: G.aim[1], c: G.charge[1] }); }
    if (net.offset == null) return;
    var d = performance.now() / 1000 + net.offset - net.simTime;
    if (d > 0) { d = Math.min(d, 0.12); world.step(d); net.simTime += d; }
    G.time = net.simTime;
    onPhysicsEvents(world.drainEvents());
  }

  // ================================================================== frame
  function frame(now) { requestAnimationFrame(frame); var dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.05) : 0.016; lastFrame = now; frameStep(dt); }
  function frameStep(dtReal) {
    timeNow += dtReal;
    if (G && mode === 'play') updateMatch(dtReal);
    else { world.step(dtReal); world.drainEvents(); }
    syncMeshes();
    var oppDt = G && paused && G.kind === 'cpu' ? 0 : dtReal * timeScale;
    driveOpponent(oppDt);
    if (opp && opp.wear) DC.Wear.update(opp, oppDt, timeNow);   // animated wearables (propeller, smoke...)
    if (table.update) table.update(dtReal, timeNow);
    if (bar) bar.update(dtReal, timeNow);
    particles.update(dtReal);
    updateCamera(dtReal);
    // post effects
    shake *= Math.exp(-7 * dtReal); flash *= Math.exp(-6 * dtReal);
    var dz = G && mode === 'play' && isDazed(G.local) ? 1 : 0; dazeFx += (dz - dazeFx) * Math.min(1, dtReal * 8);
    if (cos) cos.update(dtReal);
    if (flash < 0.02) flashTint = [0.5, 0.42, 0.2];
    R.fx.daze = dazeFx; R.fx.flash.set(flash * flashTint[0], flash * flashTint[1], flash * flashTint[2]);
    R.fx.saturation = lerp(1.06, 0.7, clamp(1 - timeScale, 0, 1));
    if (fxLightT > 0) { fxLightT -= dtReal * 2.2; fxLight.intensity = Math.max(0, fxLightT) * 5; }
    R.render(scene, camera, timeNow);
  }

  function updateMatch(dtReal) {
    var p = G.local, frozen = paused && G.kind === 'cpu';
    // slow motion when the 8 ball creeps towards a pocket (solo play only)
    var wantSlow = false;
    if (G.kind === 'cpu' && G.winner == null) {
      for (var id in balls) { var b = balls[id]; if (b.type === 'eight' && b.active && world.isMoving(b)) {
        var sp = Math.hypot(b.vx, b.vz);
        CFG.geometry.pockets.forEach(function (pk) { var dx = pk.x - b.x, dz = pk.z - b.z, d = Math.hypot(dx, dz); if (d < 0.26 && sp < 2.6 && sp > 0.05 && (dx * b.vx + dz * b.vz) / (d * sp) > 0.75) wantSlow = true; });
      } }
    }
    slowT = wantSlow ? Math.min(slowT + dtReal, 9) : 0;
    var ts = wantSlow && slowT < 1.6 ? 0.28 : 1; timeScale += (ts - timeScale) * Math.min(1, dtReal * 10);
    au('setSlowmo', timeScale < 0.7); if (timeScale < 0.7) au('ui', 'eight');
    var dt = frozen ? 0 : dtReal * timeScale;

    if (!frozen) updateLocal(dtReal);
    if (autoAi && !frozen && G.winner == null) autoAi.update(dt);
    if (G.auth) {
      if (!frozen) {
        G.time += dt;
        if (ai && G.winner == null) ai.update(dt);
        world.step(dt);
        onPhysicsEvents(world.drainEvents());
        for (var i = G.respawns.length - 1; i >= 0; i--) {
          var rs = G.respawns[i];
          if (G.time >= rs.at) { var spn = rs.ball.type === 'cue1' ? CFG.CUE1_SPAWN : CFG.CUE2_SPAWN; world.placeBall(rs.ball, spn.x, spn.z); rs.ball.lastShooter = null; net.sendT = 0; G.respawns.splice(i, 1); }
        }
        for (var q = 0; q < 2; q++) if (G.time >= G.dazedUntil[q]) G.dazeFrom[q] = 1e9;
        if (G.kind === 'host') hostNet(dtReal);
      }
    } else guestNet(dtReal);

    // countdown
    if (G.time < 0) {
      var c = Math.ceil(-G.time);
      if (c !== countShown && c <= 3) { countShown = c; UI.popup(String(c), { size: 'big' }); au('ui', 'countdown'); }
      UI.setBanner('Get ready');
    } else if (countShown !== 0) { countShown = 0; UI.popup('Break!', { size: 'big', color: '#ffc928' }); au('ui', 'start'); UI.setBanner(''); }

    updateWhack(dtReal);
    updateLocalCue(dtReal);
    updateGuide();

    // audio + HUD
    var roll = 0; for (var k in balls) { var bb = balls[k]; if (bb.active && bb.state !== 'fall') roll += Math.hypot(bb.vx || 0, bb.vz || 0); }
    au('roll', clamp(roll / 7, 0, 1)); au('setDazed', isDazed(p));
    UI.setDaze(isDazed(p)); UI.setDazedPanel(0, isDazed(0)); UI.setDazedPanel(1, isDazed(1));
    UI.setClock(G.time + (G.mode === 'ta' && G.time > 0 ? G.penalty : 0)); UI.setPower(G.stroke ? G.stroke.from : G.charge[p]); UI.setSpin(G.tip.x, G.tip.y);
    var left = G.whackReadyAt[p] - G.time;
    UI.setWhack({ ready: canWhack(p), off: !whackAllowed() || G.mode === 'ta', ratio: 1 - clamp(left / CFG.WHACK_COOLDOWN, 0, 1), left: Math.max(0, left) });
    if ((hudT -= dtReal) <= 0) {
      hudT = 0.05;
      var cb = cueBallOf(p), a = G.aim[p], arr = []; for (var m in balls) arr.push(balls[m]);
      FX.drawMinimap(UI.minimapCtx(), { balls: arr, finalPocket: G.finalPocket,
        aim: canShoot(p) ? { x: cb.x, z: cb.z, x2: cb.x + Math.cos(a) * 0.45, z2: cb.z + Math.sin(a) * 0.45 } : null });
      if (session) UI.setNet(session.connected ? 'Online · ' + Math.round(session.rtt) + ' ms' : 'Connection lost');
    }
    if (G.winner != null && !G.shownWin && timeNow >= G.overAt) showWin();
  }

  function showWin() {
    G.shownWin = true;
    var ev = G.winEv, me = G.local, won = ev.w === me, mineShot = ev.by === me, detail;
    if (ev.ok) detail = won ? 'The 8 ball dropped into your marked pocket.' : 'Your rival sank the 8 ball in their marked pocket.';
    else if (ev.early) detail = mineShot ? 'You potted the 8 ball before clearing your colour.' : 'Your rival potted the 8 ball too early, so the match is yours.';
    else detail = mineShot ? 'You sank the 8 ball in the wrong pocket.' : 'Your rival sank the 8 ball in the wrong pocket, so the match is yours.';
    if (G.mode === 'ta') return showWinTA(won, ev);
    var t = Math.max(0, G.time | 0), res = DC.Meta ? DC.Meta.finish({ won: won, time: t, shots: G.stats.shots[me] || 0, level: G.level, online: G.kind !== 'cpu', name: G.names[me] }) : null;
    var tourKicker = null;
    if (G.mode === 'tour' && DC.Meta && DC.Meta.tour()) {
      var tb = DC.Meta.tour(), tr = DC.Meta.tourResult(won), L = DC.Meta.TOUR;
      tourKicker = 'Tournament · round ' + (tb.round + 1) + ' of ' + tb.total + ' · ' + L[tb.round].name;
      G.tourState = tr.state;
      if (tr.state === 'next') detail += ' Games ' + tr.w + '–' + tr.l + ' in this best of 3.';
      else if (tr.state === 'nextRound') detail += ' You beat ' + L[tb.round].name + ' ' + tr.w + '–' + tr.l + '! +' + tr.bonus + ' bonus points. Next up: ' + L[tb.round + 1].name + ' (' + DC.Meta.level(L[tb.round + 1].level).name + ').';
      else if (tr.state === 'champion') detail += ' TOURNAMENT CHAMPION! +' + tr.bonus + ' bonus points. Trophies: ' + DC.Meta.trophies + '.';
      else detail += ' Knocked out ' + tr.w + '–' + tr.l + ' by ' + L[tb.round].name + ' in round ' + (tb.round + 1) + '.';
    }
    if (res) { detail += ' +' + res.earned + ' points (' + res.parts.map(function (p) { return p[0] + ' ' + p[1]; }).join(', ') + ').' + (res.rank ? ' Leaderboard: #' + res.rank + '.' : ''); UI.refreshPoints(); }
    UI.showWin({ won: won, title: won ? 'You win' : G.names[ev.w] + ' wins', detail: detail,
      stats: [{ v: ((t / 60) | 0) + ':' + ('0' + (t % 60)).slice(-2), l: 'Time' }, { v: G.stats.shots[me] || '–', l: 'Shots' }, { v: res ? '+' + res.earned : '–', l: 'Points' }],
      againLabel: G.kind === 'guest' ? 'Ask for a rematch' : G.mode === 'tour' ? ({ next: 'Next game', nextRound: 'Next round', champion: 'New tournament', out: 'New tournament' }[G.tourState] || 'Play again') : 'Play again', kicker: tourKicker });
    if (document.exitPointerLock) document.exitPointerLock();
    if (bar) bar.setDim(cos && cos.dimLevel() != null ? cos.dimLevel() : 0.75);
  }

  function showWinTA(won, ev) {
    var me = G.local, t = G.time + G.penalty, shots = G.stats.shots[me] || 0;
    var res = DC.Meta ? DC.Meta.finishTA({ won: won, time: t, shots: shots, name: G.names[me] }) : null;
    var detail = won ? 'Table cleared in ' + fmtT(t) + (G.penalty ? ' (' + G.penalty + ' s of penalties)' : '') + '.' + (res && res.medal ? ' ' + res.medal + ' medal!' : '')
      : (ev.early ? 'The 8 ball dropped before your reds were cleared.' : 'The 8 ball dropped in the wrong pocket.');
    if (res) { detail += ' +' + res.earned + ' points.' + (res.rank ? ' Time attack leaderboard: #' + res.rank + '.' : ''); UI.refreshPoints(); }
    var m = DC.Meta ? DC.Meta.MEDALS : [];
    detail += ' Medals: ' + m.map(function (x) { return x[0] + ' ' + fmtT(x[1]); }).join(' · ') + '.';
    UI.showWin({ won: won, title: won ? fmtT(t) : 'Run failed', detail: detail, kicker: 'Time attack',
      stats: [{ v: fmtT(t), l: 'Time' }, { v: shots || '–', l: 'Shots' }, { v: res ? '+' + res.earned : '–', l: 'Points' }], againLabel: 'Try again' });
    if (document.exitPointerLock) document.exitPointerLock();
    if (bar) bar.setDim(0.75);
  }

  // ================================================================== camera
  // The camera may never enter a character: the opponent's body is the polyline pelvis -> chest -> head (it follows the
  // torso when they bend over the table), each sample a vertical capsule down to the floor with a radius from the
  // model width. The camera is pushed out horizontally from every sample it is below the top of.
  var oppTop = 0.23, bodyBox = new THREE.Box3(), headP = new V3(), pelP = new V3(), chestP = new V3(), sP = new V3(), oppRad = 0, oppRadFor = null;
  function pushOut(p, c, r, top) {
    if (p.y > top) return;
    var dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz);
    if (d >= r) return;
    if (d < 1e-4) { dx = camLook.x - c.x; dz = camLook.z - c.z; d = Math.hypot(dx, dz); if (d < 1e-4) { dx = 1; dz = 0; d = 1; } dx = -dx; dz = -dz; }
    p.x = c.x + dx / d * r; p.z = c.z + dz / d * r;
  }
  function keepOutOfBodies(p) {
    if (!opp || !opp.group.visible) return;
    if (oppRadFor !== opp) {
      if (DC.Wear && DC.Wear.without) DC.Wear.without(opp, function () { bodyBox.setFromObject(opp.group); }); else bodyBox.setFromObject(opp.group);   // hats don't count
      var sz = bodyBox.getSize(tC);
      oppRad = clamp(Math.min(sz.x, sz.z) * 0.5 + 0.12, 0.32, 0.6); oppRadFor = opp;
      opp.getHeadPosition(headP); oppTop = clamp(bodyBox.max.y - headP.y + 0.08, 0.23, 0.9);   // real body top above the head point (round Bitterbal reaches far above it)
    }
    var N = opp.rig && opp.rig.nodes;
    opp.getHeadPosition(headP);
    if (N && N.pelvis && N.chest) { N.pelvis.node.getWorldPosition(pelP); N.chest.node.getWorldPosition(chestP); }
    else { pelP.copy(headP); chestP.copy(headP); }
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i <= 8; i++) {
        if (i <= 4) sP.lerpVectors(pelP, chestP, i / 4); else sP.lerpVectors(chestP, headP, (i - 4) / 4);
        pushOut(p, sP, oppRad, sP.y + (i === 8 ? oppTop : Math.max(0.25, oppTop * i / 8)));
      }
    }
  }
  function updateCamera(dt) {
    var lam = 2.2, tp = tA, tl = tB;
    if (G && mode === 'play' && view === 'free') return;   // test hook camera
    if (!G || mode !== 'play') {
      var an = timeNow * 0.06 + 0.6; tp.set(Math.cos(an) * 3.1, 1.72, Math.sin(an) * 2.7); tl.set(0, CFG.SURFACE_Y + 0.05, 0);
    } else if (G.winner != null) {
      var aw = timeNow * 0.22; tp.set(Math.cos(aw) * 3.0, 1.75, Math.sin(aw) * 2.6); tl.set(0, CFG.SURFACE_Y, 0); lam = 1.6;
    } else if (view === 'free') {
      return;
    } else if (view === 'wide') {
      tp.set(0, 2.35, 2.7); tl.set(0, CFG.SURFACE_Y, 0.08); lam = 5;
    } else {
      var p = G.local, cb = cueBallOf(p), a = G.aim[p], dx = Math.cos(a), dz = Math.sin(a);
      var moving = cb && cb.active && world.isMoving(cb);
      if (cb && cb.active && cb.state !== 'fall') anchor.lerp(tC.set(cb.x, 0, cb.z), moving ? Math.min(1, dt * 6) : 1);
      var dist = camDist + (moving ? 0.28 : 0), h = camH + (moving ? 0.14 : 0);
      tp.set(anchor.x - dx * dist, CFG.SURFACE_Y + h, anchor.z - dz * dist);
      tl.set(anchor.x + dx * 0.55, CFG.SURFACE_Y + 0.02, anchor.z + dz * 0.55);
      introT += dt; lam = moving ? 5 : lerp(2.5, 22, clamp((introT - 0.6) / 1.4, 0, 1));
    }
    tp.x = clamp(tp.x, -lim.halfX, lim.halfX); tp.z = clamp(tp.z, -lim.halfZ, lim.halfZ); tp.y = Math.min(tp.y, lim.maxY);
    var k = 1 - Math.exp(-lam * dt);
    camPos.lerp(tp, k); camLook.lerp(tl, k);
    keepOutOfBodies(camPos);
    camera.position.copy(camPos);
    if (shake > 0.002) camera.position.add(tC.set((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(shake * 0.035));
    camera.lookAt(camLook);
    if (dazeFx > 0.01) camera.rotateZ(Math.sin(timeNow * 5.2) * 0.07 * dazeFx);
    if (shake > 0.002) camera.rotateZ((Math.random() - 0.5) * shake * 0.02);
  }

  // ================================================================== UI handlers
  var handlers = {
    click: function () { au('init'); au('ui', 'click'); if (!G) au('music', track(), 0.6); },
    settingsChanged: function (s) {
      au('setVolume', { master: s.volume });
      if (R && s.quality !== R.quality) { UI.loading('Changing graphics…'); setTimeout(function () { location.reload(); }, 60); }
    },
    timeAttack: function () { au('startAmbience'); beginMatch('cpu', [myName('You'), 'The clock'], { mode: 'ta' }); },
    tourContinue: function () { startTourGame(); },
    tournament: function () { if (DC.Meta) DC.Meta.tourStart(); startTourGame(); },
    playCpu: function () { au('startAmbience'); beginMatch('cpu', [myName('You'), charName(ownChar(settings.opponent))]); },
    online: function () { au('startAmbience'); openLobby(); },
    create: function () {
      lobbyState = { stage: 'room', title: 'Your room', isHost: true, seat0: myName('Host'), msg: 'Opening the room…' };
      wireSession(Net.host()); lobbyState.code = session.code; lobbyState.link = session.link; UI.lobby(lobbyState);
      session.on('ready', function () { lobbyState.msg = 'Room is open. Send the link or the code to your friend.'; UI.lobby(lobbyState); });
    },
    join: function (code) {
      lobbyState = { stage: 'room', title: 'Joining room', isHost: false, seat1: myName('Guest'), code: code, msg: 'Connecting…' };
      wireSession(Net.join(code)); lobbyState.code = session.code; lobbyState.link = session.link; UI.lobby(lobbyState);
    },
    start: function () { if (session && session.connected) startOnline(); },
    lobbyBack: function () { toMenu(); },
    resume: function () { setPaused(false); },
    restart: function () { if (!G) return; if (G.kind === 'cpu') beginMatch('cpu', G.names, { mode: G.mode, level: G.level, ch: G.ch }); else if (G.kind === 'host') startOnline(); UI.hide('pause'); },
    quit: function () { toMenu(); },
    again: function () {
      if (!G) return toMenu();
      if (G.mode === 'tour') { if (!DC.Meta.tour()) DC.Meta.tourStart(); startTourGame(); }
      else if (G.kind === 'cpu') beginMatch('cpu', G.names, { mode: G.mode, level: G.level, ch: G.ch });
      else if (G.kind === 'host') startOnline();
      else if (session) { session.send('again', {}); UI.$('btnAgain').textContent = 'Asked…'; }
    }
  };

  // test hooks (used by the headless checks; harmless in normal play)
  window.__dc = {
    get G() { return G; }, get world() { return world; }, get opp() { return opp; }, get camera() { return camera; }, get session() { return session; },
    start: function (kind, ch) { if (ch) settings.opponent = ch; beginMatch(kind || 'cpu', ['You', charName(validChar(settings.opponent))]); }, chars: function () { return CHARS; }, oppChar: function () { return oppChar; }, handlers: handlers, input: input,
    tick: function (n, dt) { for (var i = 0; i < (n || 1); i++) frameStep(dt || 1 / 60); },
    sim: function (seconds, dt) { dt = dt || 1 / 60; var save = R.render; R.render = function () {}; for (var t = 0; t < seconds; t += dt) frameStep(dt); R.render = save; frameStep(dt); },
    strike: function (p, a, v, tx, ty) { G.aim[p] = a; doStrike(p, { dirX: Math.cos(a), dirZ: Math.sin(a), speed: v, tipX: tx || 0, tipY: ty || 0 }); },
    whack: function (p) { requestWhack(p); }, forceWin: function (p) { if (G && G.winner == null) emit({ k: 'win', w: p, by: p, ok: true, early: false, pk: 0 }); }, view: function (v) { view = v; }, look: function (px, py, pz, lx, ly, lz) { view = 'free'; camera.position.set(px, py, pz); camera.lookAt(lx, ly, lz); frameStep(1 / 60); }, cam: function (d, h) { camDist = d; camH = h; },
    canShoot: function (p) { return canShoot(p); },
    camInfo: function () { if (!opp) return null; var bx = new THREE.Box3(); if (DC.Wear && DC.Wear.without) DC.Wear.without(opp, function () { bx.setFromObject(opp.group); }); else bx.setFromObject(opp.group); var hp = new V3(); opp.getHeadPosition(hp); return { cam: camera.position.toArray().map(function (v) { return +v.toFixed(3); }), min: bx.min.toArray().map(function (v) { return +v.toFixed(2); }), max: bx.max.toArray().map(function (v) { return +v.toFixed(2); }), head: hp.toArray().map(function (v) { return +v.toFixed(2); }), inside: bx.containsPoint(camera.position), rad: +oppRad.toFixed(2) }; }, canWhack: function (p) { return canWhack(p); },
    headless: function (on) { if (on === false) { if (R._render) R.render = R._render; return; } if (!R._render) R._render = R.render; R.render = function () {}; }, loop: function (fps) { var last = performance.now(); setInterval(function () { var n = performance.now(); frameStep(Math.min((n - last) / 1000, 0.05)); last = n; }, 1000 / fps); },
    lobby: function () { return lobbyState; }, net: net, balls: function () { return balls; },
    // let a computer player take over the local seat (testing / demo)
    auto: function (level) {
      var p = G.local;
      autoAi = level ? DC.AI.create({ level: level, player: p, world: world,
        info: function () { return { potted: G.potted, finalPocket: G.finalPocket, canShoot: canShoot(p), canWhack: canWhack(p), rivalCharging: false, addressing: true }; },
        act: { aim: function (dx, dz) { G.aim[p] = Math.atan2(dz, dx); }, charge: function (r) { G.charge[p] = r; }, idle: function () { G.charge[p] = 0; },
               whack: function () { if (G.auth) requestWhack(p); else if (session) session.send('in', { k: 'whack' }); },
               strike: function (dx, dz, speed, tx, ty) { G.charge[p] = 0; var m = CFG.MAX_TIP_OFFSET;
                 if (G.auth) doStrike(p, { dirX: dx, dirZ: dz, speed: speed, tipX: tx * m, tipY: ty * m });
                 else if (session) session.send('in', { k: 'strike', a: Math.atan2(dz, dx), v: speed, tx: tx * m, ty: ty * m }); } } }) : null;
    },
    info: function () { return R.renderer.info.render; }
  };

  try { boot(); window.__ready = true; }
  catch (e) { console.error(e); UI.loading('Could not start: ' + e.message); window.__ready = true; }
})();
