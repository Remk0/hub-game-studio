/* Dual Cue 8 Ball — computer opponent.
 * Ghost-ball shot selection with line-of-sight checks; the harder levels verify candidates by running
 * the real physics on a cloned world. A small state machine paces it like a person:
 * think -> walk to the ball -> charge -> strike -> recover.
 *
 *   var ai = DC.AI.create({ level, player, world, info, act });
 *   info(): { potted:[n0,n1], finalPocket:[p0|null,p1|null], canShoot:bool, canWhack:bool,
 *             rivalCharging:bool, addressing:bool }
 *   act:    { aim(dirX, dirZ), charge(ratio), strike(dirX, dirZ, speed, tipX, tipY), whack(), idle() }
 *   ai.update(dt)   ai.reset()
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {}), CFG = DC.CFG;

  var LEVELS = {
    beginner: { aimErr: 0.070, powErr: 0.35, think: [2.0, 3.2], charge: [0.6, 1.1], sims: 0,  pick: 6, whack: 0.05, rest: [1.4, 2.6] },
    easy:   { aimErr: 0.040, powErr: 0.25, think: [1.5, 2.6], charge: [0.55, 1.0], sims: 0,  pick: 4, whack: 0.12, rest: [1.0, 2.0] },
    normal: { aimErr: 0.020, powErr: 0.16, think: [0.9, 1.7], charge: [0.45, 0.9], sims: 0,  pick: 2, whack: 0.30, rest: [0.6, 1.3] },
    hard:   { aimErr: 0.009, powErr: 0.10, think: [0.6, 1.1], charge: [0.40, 0.8], sims: 10, pick: 1, whack: 0.55, rest: [0.4, 0.9] },
    expert: { aimErr: 0.0035, powErr: 0.05, think: [0.35, 0.7], charge: [0.35, 0.7], sims: 24, pick: 1, whack: 0.80, rest: [0.25, 0.6] },
    master: { aimErr: 0.0018, powErr: 0.035, think: [0.25, 0.5], charge: [0.3, 0.6], sims: 36, pick: 1, whack: 0.90, rest: [0.18, 0.45] },
    legend: { aimErr: 0.0008, powErr: 0.02, think: [0.15, 0.35], charge: [0.25, 0.5], sims: 52, pick: 1, whack: 1.0, rest: [0.1, 0.3] }
  };
  function rnd(a, b) { return a + Math.random() * (b - a); }
  function gauss() { return (Math.random() + Math.random() + Math.random() + Math.random() - 2) * 0.866; }   // ~N(0,1)

  function create(o) {
    var L = LEVELS[o.level] || LEVELS.normal, world = o.world, me = o.player, act = o.act;
    var myType = me === 0 ? 'red' : 'yellow', myCueId = me === 0 ? 'cue1' : 'cue2';
    var state = 'rest', timer = rnd(1.2, 2.0), shot = null, queue = null, best = null, chargeT = 0, chargeDur = 0.6, addressT = 0;
    var whackTimer = -1, wasCharging = false, idleFor = 0;
    var RMU = CFG.PHYS.MU_ROLL * CFG.G;

    function cueBall() { for (var i = 0; i < world.balls.length; i++) if (world.balls[i].id === myCueId) return world.balls[i]; return null; }

    function rackIntact() {
      var layout = CFG.rackLayout(), n = 0;
      for (var i = 0; i < world.balls.length; i++) {
        var b = world.balls[i]; if (b.type === 'cue1' || b.type === 'cue2') continue;
        if (!b.active || world.isMoving(b)) return false;
        var s = layout[n++]; if (!s || Math.hypot(b.x - s.x, b.z - s.z) > 0.004) return false;
      }
      return n === 15;
    }

    function speedFor(d1, d2, cosCut) {
      var vPocket = 1.1;                                              // arrive firm
      var vObj = Math.sqrt(vPocket * vPocket + 2 * RMU * d2);
      var vHit = vObj / Math.max(cosCut, 0.3);
      var v0 = Math.sqrt(vHit * vHit + 2 * RMU * d1) * 1.22;          // sliding losses on the way
      return Math.max(0.9, Math.min(CFG.MAX_SHOT_SPEED * 0.8, v0));
    }

    // Enumerate direct pots: for every legal target ball and pocket, the ghost-ball aim point.
    function candidates(info) {
      var c = cueBall(); if (!c) return [];
      var onEight = info.potted[me] >= 7, need = info.finalPocket[me];
      var R = CFG.R, out = [], pockets = CFG.geometry.pockets;
      world.balls.forEach(function (t) {
        if (!t.active || t.state === 'fall') return;
        if (onEight ? t.type !== 'eight' : t.type !== myType) return;
        pockets.forEach(function (p) {
          if (onEight && need != null && p.index !== need) return;
          var ux = p.x - t.x, uz = p.z - t.z, d2 = Math.hypot(ux, uz); ux /= d2; uz /= d2;
          if (p.kind === 'side' && Math.abs(uz) < 0.45) return;                 // too shallow into a side pocket
          var gx = t.x - ux * 2 * R, gz = t.z - uz * 2 * R;
          var vx = gx - c.x, vz = gz - c.z, d1 = Math.hypot(vx, vz); if (d1 < 1e-4) return; vx /= d1; vz /= d1;
          var cosCut = vx * ux + vz * uz; if (cosCut < 0.22) return;            // thinner than ~77 degrees
          var r1 = world.raycast(c.x, c.z, vx, vz, { ignore: c, maxDist: d1 + 0.2 });
          if (!r1 || r1.kind !== 'ball' || r1.ball !== t) return;               // something is in the way
          var r2 = world.raycast(t.x, t.z, ux, uz, { ignore: t, maxDist: d2 });
          if (r2 && r2.kind === 'ball' && r2.dist < d2 - 2 * R) return;
          if (r2 && r2.kind === 'cushion' && r2.dist < d2 - 0.14) return;
          var score = cosCut * cosCut / (1 + 0.8 * d1 + 1.1 * d2) * (p.kind === 'side' ? 0.9 : 1);
          out.push({ dirX: vx, dirZ: vz, speed: speedFor(d1, d2, cosCut), target: t, pocket: p.index, score: score, tipX: 0, tipY: 0 });
        });
      });
      out.sort(function (a, b) { return b.score - a.score; });
      return out;
    }

    function fallback(info) {
      var c = cueBall(); if (!c) return null;
      var onEight = info.potted[me] >= 7, bestB = null, bestD = 1e9;
      world.balls.forEach(function (t) {
        if (!t.active || t.state === 'fall') return;
        if (onEight ? t.type !== 'eight' : t.type !== myType) return;
        var d = Math.hypot(t.x - c.x, t.z - c.z); if (d < bestD) { bestD = d; bestB = t; }
      });
      if (!bestB) return null;
      var dx = bestB.x - c.x, dz = bestB.z - c.z, d = Math.hypot(dx, dz);
      // On the 8 with no clean pot: just nudge it, never smash (smashing risks the wrong pocket).
      return { dirX: dx / d, dirZ: dz / d, speed: onEight ? 0.9 + d * 0.5 : 1.6 + d * 1.2, target: bestB, pocket: -1, score: 0, tipX: 0, tipY: 0 };
    }

    // Run the candidate on a cloned table and grade what actually happens.
    function simulate(s, info) {
      var w = world.clone(), c = null, i;
      for (i = 0; i < w.balls.length; i++) if (w.balls[i].id === myCueId) c = w.balls[i];
      if (!c) return -1;
      w.strike(c, { dirX: s.dirX, dirZ: s.dirZ, speed: s.speed, tipX: s.tipX, tipY: s.tipY });
      var ev = w.runUntilRest(6, { fast: true }) || [], val = 0, onEight = info.potted[me] >= 7;
      for (i = 0; i < ev.length; i++) {
        var e = ev[i]; if (e.type !== 'pocket') continue;
        var b = e.ball;
        if (b.id === myCueId) val -= 2;
        else if (b.type === 'eight') val += (onEight && (info.finalPocket[me] == null || info.finalPocket[me] === e.pocket)) ? 20 : -50;
        else if (b.type === myType) val += 3;
        else if (b.type === 'red' || b.type === 'yellow') val -= 1;
      }
      return val;
    }

    function plan(info) {
      if (rackIntact()) {
        var c = cueBall(), ax = CFG.RACK_APEX_X - c.x, az = 0 - c.z, d = Math.hypot(ax, az);
        best = { dirX: ax / d, dirZ: az / d, speed: CFG.MAX_SHOT_SPEED * rnd(0.82, 0.97), tipX: 0, tipY: 0.15, score: 1, isBreak: true };
        queue = [];
        return;
      }
      var list = candidates(info);
      if (!list.length) { best = fallback(info); queue = []; return; }
      var k = Math.min(L.pick, list.length);
      best = list[(Math.random() * k) | 0];
      queue = [];
      if (L.sims > 0 && typeof world.clone === 'function') {
        // candidate x small aim/power variations, tested a couple per frame
        var top = list.slice(0, 4), vars = [[0, 1], [0, 0.8], [0.006, 1], [-0.006, 1], [0, 1.25], [0.012, 0.9], [-0.012, 0.9]];
        for (var v = 0; v < vars.length && queue.length < L.sims; v++)
          for (var i = 0; i < top.length && queue.length < L.sims; i++) {
            var s = top[i], a = vars[v][0], cs = Math.cos(a), sn = Math.sin(a);
            queue.push({ dirX: s.dirX * cs - s.dirZ * sn, dirZ: s.dirX * sn + s.dirZ * cs, speed: s.speed * vars[v][1],
                         tipX: 0, tipY: 0, score: s.score, target: s.target, pocket: s.pocket });
          }
        best.val = -99;
      }
    }

    function finalize() {
      var a = gauss() * L.aimErr, cs = Math.cos(a), sn = Math.sin(a);
      var sp = best.speed * (1 + gauss() * L.powErr);
      shot = { dirX: best.dirX * cs - best.dirZ * sn, dirZ: best.dirX * sn + best.dirZ * cs,
               speed: Math.max(CFG.MIN_SHOT_SPEED, Math.min(CFG.MAX_SHOT_SPEED, sp)), tipX: best.tipX || 0, tipY: best.tipY || 0 };
      shot.ratio = Math.pow((shot.speed - CFG.MIN_SHOT_SPEED) / (CFG.MAX_SHOT_SPEED - CFG.MIN_SHOT_SPEED), 1 / 1.5);
      act.aim(shot.dirX, shot.dirZ);
    }

    function updateWhack(dt, info) {
      if (!info.canWhack) { whackTimer = -1; wasCharging = info.rivalCharging; return; }
      if (info.rivalCharging && !wasCharging && whackTimer < 0 && Math.random() < L.whack) whackTimer = rnd(0.12, 0.6);
      wasCharging = info.rivalCharging;
      idleFor += dt;
      if (whackTimer < 0 && idleFor > 4 && Math.random() < L.whack * 0.1 * dt) whackTimer = rnd(0.1, 0.4);
      if (whackTimer >= 0) { whackTimer -= dt; if (whackTimer < 0) { act.whack(); idleFor = 0; whackTimer = -1; } }
    }

    function update(dt) {
      var info = o.info();
      updateWhack(dt, info);
      if (!info.canShoot) {
        if (state === 'charge' || state === 'address' || state === 'think') { state = 'rest'; timer = rnd(L.rest[0], L.rest[1]); act.idle(); }
        return;
      }
      if (state === 'rest') {
        timer -= dt;
        if (timer <= 0) { plan(info); state = 'think'; timer = rnd(L.think[0], L.think[1]); if (best) act.aim(best.dirX, best.dirZ); }
      } else if (state === 'think') {
        timer -= dt;
        for (var n = 0; n < 2 && queue && queue.length; n++) {
          var s = queue.shift(), val = simulate(s, info) + s.score;
          if (val > (best.val == null ? -99 : best.val)) { best = s; best.val = val; act.aim(best.dirX, best.dirZ); }
        }
        if (timer <= 0 && (!queue || !queue.length)) {
          if (!best) { state = 'rest'; timer = 1; return; }
          finalize(); state = 'address'; addressT = 0;
        }
      } else if (state === 'address') {
        addressT += dt;
        if (info.addressing || addressT > 3.2) { state = 'charge'; chargeT = 0; chargeDur = rnd(L.charge[0], L.charge[1]) * (0.5 + shot.ratio); }
      } else if (state === 'charge') {
        chargeT += dt;
        act.charge(Math.min(1, chargeT / chargeDur) * shot.ratio);
        if (chargeT >= chargeDur) {
          act.strike(shot.dirX, shot.dirZ, shot.speed, shot.tipX, shot.tipY);
          state = 'rest'; timer = rnd(L.rest[0], L.rest[1]); shot = null; best = null;
        }
      }
    }

    return { update: update, reset: function () { state = 'rest'; timer = rnd(1.4, 2.2); shot = best = queue = null; whackTimer = -1; idleFor = 0; }, level: L };
  }

  DC.AI = { create: create, LEVELS: LEVELS };
})();
