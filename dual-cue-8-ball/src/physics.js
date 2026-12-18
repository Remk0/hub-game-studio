/* Dual Cue 8 Ball — pool physics engine (DC.Physics).
 * Plain JavaScript, no dependencies. Classic <script> (window.DC.Physics) and Node (module.exports).
 *
 * Model
 *  - Ball on cloth with full 3D angular velocity. Contact-point velocity u = v + w x (-R y):
 *    sliding (Coulomb, MU_SLIDE) -> rolling (MU_ROLL) -> rest; vertical-axis spin decays on its own
 *    (MU_SPIN). All three are integrated ANALYTICALLY inside a substep (exact 5/7 rule, exact stops).
 *  - Cue strike: standard level-cue impulse equations with tip offset (follow / draw / english).
 *  - Ball-ball: impulse with restitution + Coulomb friction at the contact point from both spins
 *    (cut/spin induced throw, spin transfer); friction coefficient falls with surface speed.
 *  - Clusters (the rack): when a ball is struck while others sit within the contact compression
 *    distance, the whole group is resolved together with Hertzian contact springs (F = k d^1.5,
 *    real ball stiffness and gaps) in a micro-simulation of the ~0.3 ms impact, so the break
 *    spreads through the pack like a real one instead of running down the edges.
 *  - Cushions: nose + pocket facing segments + rounded tips. Contact point at the nose height (above
 *    the ball centre), speed dependent restitution, Coulomb friction in the contact tangent plane
 *    (side spin changes the rebound angle, top/back spin is checked by the rail). Energy never grows.
 *  - Pockets: centre enters the drop circle -> captured, rolls over the rim and falls into the hole.
 *  - Continuous collision detection: symmetric splitting (friction h/2, sweep h, friction h/2) with
 *    exact time-of-impact ordering of ball-ball / ball-cushion / ball-pocket events inside the sweep.
 *  - Time: the simulation advances in FIXED ticks of 1/240 s (accumulator, remainder carried over), so
 *    the result does not depend on how the caller slices dt. The remainder is shown as a throw-away
 *    "preview" partial tick (rolled back before the next real tick) so motion is smooth at any frame
 *    rate. snapshot()/restore() carry the complete dynamic state for host-authoritative netcode.
 * Units: metres, kilograms, seconds, radians. Table plane is XZ, Y up (right handed).
 */
(function (root) {
  'use strict';
  var DC = (root.DC = root.DC || {});

  var H_MAX = 1 / 240;        // the fixed tick (s)
  var FAST_TICKS = 8;         // runUntilRest({fast:true}): ticks per step once every moving ball is rolling
  var MAX_EVENTS = 600;       // max resolved impacts per substep (safety valve)
  var FALL_DEPTH = 0.12;      // a captured ball is 'potted' after dropping this far (m)
  var V_DEAD_CUSHION = 0.012; // below this normal speed a cushion contact is perfectly inelastic
  var V_DEAD_BALL = 0.006;    // same for ball-ball
  var EPS_U2 = 1e-14;         // (contact slip speed)^2 below which the ball is rolling
  var V_SILENT = 0.004;       // cushion grazes softer than this emit no event
  var V_RETIME = 0.03;        // impacts harder than this are resolved with velocities re-timed to the impact
  var ECHO_MIN = 0.04;        // the same contact never reports twice within this time (s)
  var REWIND_KEEP = 0.25;     // restore() keeps the event bookkeeping for time jumps smaller than this
  var STATES = ['rest', 'slide', 'roll', 'spin', 'fall', 'potted'];
  var STATE_CODE = { rest: 0, slide: 1, roll: 2, spin: 3, fall: 4, potted: 5 };
  var SNAP_VERSION = 1, SNAP_HEAD = 5, TS = 20;   // TS = stride of the tick-state buffer
  function r6(v) { return Math.round(v * 1e6) / 1e6; }
  function r4(v) { return Math.round(v * 1e4) / 1e4; }
  var ECHO_T = 0.10;          // event de-duplication window (s) ...
  var ECHO_V = 0.20;          // ... for impacts softer than this (m/s)

  function World(CFG) {
    this.CFG = CFG;
    this.balls = [];
    this.time = 0;              // simulated seconds (ticks * H + remainder)
    this.tick = H_MAX;
    this._ticks = 0;            // whole ticks done
    this._acc = 0;              // remainder of the accumulator (s), < tick
    this._pv = false;           // a preview partial tick is being shown
    this._buf = new Float64Array(TS * 24);
    this._sum = new Float64Array(24);
    this._events = [];
    this._tb = [];
    this._nt = 0;
    this._pairT = new Map();
    this._cl = [];              // scratch: members of the cluster being resolved
    this._stamp = 0;
    this._cs = { n: 0, f: new Float64Array(4 * 24), ci: new Int32Array(96), cj: new Int32Array(96), c: new Float64Array(4 * 96) };
    this._key = 1;
    this._capHit = false;
    this.refresh();
  }

  /* (Re)read constants and static geometry from CFG. Call again after changing CFG at runtime. */
  World.prototype.refresh = function () {
    var CFG = this.CFG, P = CFG.PHYS, R = CFG.R, geo = CFG.geometry, i, k;
    this.R = R;
    this.g = CFG.G;
    this.hx = CFG.L / 2;
    this.hz = CFG.W / 2;
    this.muS = P.MU_SLIDE; this.muR = P.MU_ROLL; this.muSp = P.MU_SPIN;
    this.eB = P.E_BALL; this.muB = P.MU_BALL;
    this.eC = P.E_CUSHION; this.muC = P.MU_CUSHION;
    this.eCK = P.E_CUSHION_SLOPE != null ? P.E_CUSHION_SLOPE : 0.03;   // restitution loss per m/s
    this.eCMin = P.E_CUSHION_MIN != null ? P.E_CUSHION_MIN : 0.5;
    this.massRatio = CFG.M / P.CUE_MASS;
    this.mass = CFG.M;
    this.kHz = P.BALL_STIFFNESS > 0 ? P.BALL_STIFFNESS : 4.9e8;   // Hertz contact stiffness, N / m^1.5
    // cushion contact height: the nose touches the ball above its centre
    var sT = (CFG.CUSHION_NOSE_H - R) / R;
    if (!(sT > -0.6)) sT = 0; if (sT > 0.6) sT = 0.6;
    this.sT = sT; this.cT = Math.sqrt(1 - sT * sT);

    // --- collision segments (one sided: n points away from the cushion body)
    var segs = [], cush = geo.cushions;
    for (i = 0; i < geo.segments.length; i++) {
      var s = geo.segments[i], c = cush[s.cushion];
      var mx = (c.a.x + c.b.x + c.backA.x + c.backB.x) / 4, mz = (c.a.z + c.b.z + c.backA.z + c.backB.z) / 4;
      var dx = s.bx - s.ax, dz = s.bz - s.az, len = Math.sqrt(dx * dx + dz * dz);
      var tx = dx / len, tz = dz / len, nx = -tz, nz = tx;
      if ((mx - s.ax) * nx + (mz - s.az) * nz > 0) { nx = -nx; nz = -nz; }
      segs.push({ ax: s.ax, az: s.az, bx: s.bx, bz: s.bz, tx: tx, tz: tz, nx: nx, nz: nz,
                  len: len, u0: 0, u1: len, jaw: s.kind === 'jaw', id: i });
    }
    // --- rounded tips: fillet circle of TIP_RADIUS tangent to the nose and the facing
    var tips = [], rt = CFG.TIP_RADIUS || 0;
    for (i = 0; i < geo.tips.length; i++) {
      var tp = geo.tips[i], adj = [];
      for (k = 0; k < segs.length; k++) {
        var sg = segs[k];
        if (Math.abs(sg.ax - tp.x) + Math.abs(sg.az - tp.z) < 1e-9) adj.push({ s: sg, end: 0, dx: sg.tx, dz: sg.tz });
        else if (Math.abs(sg.bx - tp.x) + Math.abs(sg.bz - tp.z) < 1e-9) adj.push({ s: sg, end: 1, dx: -sg.tx, dz: -sg.tz });
      }
      var done = false;
      if (adj.length === 2 && rt > 0) {
        var cosA = adj[0].dx * adj[1].dx + adj[0].dz * adj[1].dz;
        if (cosA > -0.9999 && cosA < 0.9999) {
          var half = Math.acos(cosA) / 2;
          var bx = adj[0].dx + adj[1].dx, bz = adj[0].dz + adj[1].dz, bl = Math.sqrt(bx * bx + bz * bz);
          var dist = rt / Math.sin(half), trim = rt / Math.tan(half);
          tips.push({ x: tp.x + bx / bl * dist, z: tp.z + bz / bl * dist, r: rt, id: 100 + i });
          for (k = 0; k < 2; k++) {
            if (adj[k].end === 0) adj[k].s.u0 = Math.max(adj[k].s.u0, trim);
            else adj[k].s.u1 = Math.min(adj[k].s.u1, adj[k].s.len - trim);
          }
          done = true;
        }
      }
      if (!done) tips.push({ x: tp.x, z: tp.z, r: 0, id: 100 + i });
    }
    this._seg = segs; this._tip = tips;
    // --- pockets
    var pk = [], margin = R;
    for (i = 0; i < geo.pockets.length; i++) {
      var p = geo.pockets[i];
      var ox = Math.max(0, Math.abs(p.x) - this.hx), oz = Math.max(0, Math.abs(p.z) - this.hz);
      var ol = Math.sqrt(ox * ox + oz * oz);
      var ix = ol > 1e-9 ? -ox / ol * (p.x < 0 ? -1 : 1) : 0, iz = ol > 1e-9 ? -oz / ol * (p.z < 0 ? -1 : 1) : 0;
      pk.push({ x: p.x, z: p.z, r: p.r, r2: p.r * p.r, ix: ix, iz: iz, index: i });
      if (p.r - ol > margin) margin = p.r - ol;
    }
    this._pk = pk;
    this._margin = margin + 1e-4;   // a ball nearer than this to the nose lines may touch rail/pocket
  };

  // ---------------------------------------------------------------- balls
  World.prototype.addBall = function (o) {
    if (this._pv) this._rollback();
    var b = {
      id: o.id, type: o.type, number: o.number,
      x: +o.x || 0, z: +o.z || 0, y: 0,
      vx: 0, vz: 0, vy: 0, wx: 0, wy: 0, wz: 0,
      q: [0, 0, 0, 1],
      state: 'rest', active: true, pocket: -1, speed: 0,
      _k: this._key++, _ft: 0, _cm: 0, _cT: -1e9, _cS: -1, _pkT: -1e9, _ptT: -1e9, _gx: +o.x || 0, _gz: +o.z || 0
    };
    this.balls.push(b);
    return b;
  };

  World.prototype.clear = function () {
    this.balls.length = 0;
    this._pv = false;
    this._events.length = 0;
    this._pairT.clear();
    this._tb.length = 0;
    this._nt = 0;
  };

  World.prototype.drainEvents = function () {
    var e = this._events;
    this._events = [];
    return e;
  };

  World.prototype.isMoving = function (b) {
    var s = b.state;
    return b.active && (s === 'slide' || s === 'roll' || s === 'fall');
  };

  World.prototype.anyMoving = function () {
    var balls = this.balls;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i], s = b.state;
      if (b.active && (s === 'slide' || s === 'roll' || s === 'fall')) return true;
    }
    return false;
  };

  /* Cue strike. speed = launch speed of a centre hit; tip offset as a fraction of R. */
  World.prototype.strike = function (ball, o) {
    if (!ball) return false;
    var hadPv = this._pv;
    if (hadPv) this._rollback();
    if (!ball.active || ball.state === 'fall' || ball.state === 'potted') { if (hadPv) this._preview(); return false; }
    var dx = +o.dirX, dz = +o.dirZ, l = Math.sqrt(dx * dx + dz * dz), speed = +o.speed;
    if (!(l > 1e-9) || !(speed > 0) || !isFinite(speed) || !isFinite(l)) { if (hadPv) this._preview(); return false; }
    dx /= l; dz /= l;
    var tx = +o.tipX || 0, ty = +o.tipY || 0, tl = Math.sqrt(tx * tx + ty * ty);
    var maxT = Math.min(this.CFG.MAX_TIP_OFFSET || 0.55, 0.9);
    if (tl > maxT) { tx *= maxT / tl; ty *= maxT / tl; }
    // F = 2 M V0 / (1 + m/M + 5/2 (a^2+b^2)/R^2) ; a centre hit gives `speed`
    var mr = this.massRatio;
    var v = speed * (1 + mr) / (1 + mr + 2.5 * (tx * tx + ty * ty));
    var k = 2.5 * v / this.R;                 // R F / I
    ball.vx = dx * v; ball.vz = dz * v; ball.vy = 0;
    ball.wx = k * ty * dz;                     // follow (+) / draw (-) about the horizontal axis
    ball.wz = -k * ty * dx;
    ball.wy = k * tx;                          // right english = counter-clockwise seen from above
    ball.state = 'slide';
    ball.speed = v;
    this._events.push({ type: 'strike', ball: ball, speed: speed, launch: v, t: this.time });
    this._preview();
    return true;
  };

  World.prototype._free = function (x, z, self) {
    var R = this.R, lim = (2 * R + 0.0005), lim2 = lim * lim, balls = this.balls;
    if (Math.abs(x) > this.hx - R - 0.001 || Math.abs(z) > this.hz - R - 0.001) return false;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (b === self || !b.active || b.state === 'fall') continue;
      var dx = b.x - x, dz = b.z - z;
      if (dx * dx + dz * dz < lim2) return false;
    }
    return true;
  };

  /* Respot at the free position nearest to (x,z). */
  World.prototype.placeBall = function (ball, x, z) {
    var R = this.R, mx = this.hx - R - 0.001, mz = this.hz - R - 0.001;
    if (this._pv) this._rollback();
    x = +x; z = +z;
    if (!isFinite(x)) x = 0; if (!isFinite(z)) z = 0;
    x = x > mx ? mx : (x < -mx ? -mx : x);
    z = z > mz ? mz : (z < -mz ? -mz : z);
    var px = x, pz = z, found = this._free(x, z, ball);
    for (var ring = 1; ring < 400 && !found; ring++) {
      var rad = ring * R * 0.25, n = 8 + ring * 2;
      for (var a = 0; a < n; a++) {
        var ang = a * 2 * Math.PI / n;
        var cx = x + Math.cos(ang) * rad, cz = z + Math.sin(ang) * rad;
        if (this._free(cx, cz, ball)) { px = cx; pz = cz; found = true; break; }
      }
    }
    ball.x = px; ball.z = pz; ball.y = 0;
    ball.vx = ball.vz = ball.vy = ball.wx = ball.wy = ball.wz = 0;
    ball.state = 'rest'; ball.active = true; ball.pocket = -1; ball.speed = 0;
    ball._gx = px; ball._gz = pz; ball._cT = -1e9; ball._cS = -1; ball._pkT = -1e9; ball._ptT = -1e9;
    this._preview();
    return ball;
  };

  // ---------------------------------------------------------------- cloth friction (analytic)
  World.prototype._friction = function (b, dt) {
    var R = this.R, g = this.g;
    var vx = b.vx, vz = b.vz, wx = b.wx, wz = b.wz, wy = b.wy;
    var ux = vx + R * wz, uz = vz - R * wx;          // contact point velocity on the cloth
    var um2 = ux * ux + uz * uz, rem = dt, sliding = false;
    if (um2 > EPS_U2) {
      var um = Math.sqrt(um2), a = this.muS * g;
      var ts = um / (3.5 * a);                       // slip dies at 7/2 mu g
      var t1 = ts < dt ? ts : dt;
      var k = a * t1 / um;
      vx -= k * ux; vz -= k * uz;
      var kw = 2.5 * k / R;
      wx += kw * uz; wz -= kw * ux;
      if (ts <= dt) { wx = vz / R; wz = -vx / R; rem = dt - ts; }
      else { rem = 0; sliding = true; }
    }
    if (rem > 0) {
      var vm2 = vx * vx + vz * vz;
      if (vm2 > 0) {
        var vm = Math.sqrt(vm2), dv = this.muR * g * rem;
        if (dv >= vm) { vx = 0; vz = 0; wx = 0; wz = 0; }
        else { var s = 1 - dv / vm; vx *= s; vz *= s; wx = vz / R; wz = -vx / R; }
      } else { wx = 0; wz = 0; }
    }
    if (wy !== 0) {
      var dw = 2.5 * this.muSp * g / R * dt;
      if (wy > dw) wy -= dw; else if (wy < -dw) wy += dw; else wy = 0;
    }
    b.vx = vx; b.vz = vz; b.wx = wx; b.wz = wz; b.wy = wy;
    b.state = sliding ? 'slide' : ((vx !== 0 || vz !== 0) ? 'roll' : (wy !== 0 ? 'spin' : 'rest'));
  };

  /* Exact inverse of _friction for a ball that kept its regime (used to re-time a ball to the instant
     of an impact: friction is applied half a tick ahead by the splitting). */
  World.prototype._unfriction = function (b, dt) {
    var R = this.R, g = this.g;
    var ux = b.vx + R * b.wz, uz = b.vz - R * b.wx, um2 = ux * ux + uz * uz;
    if (um2 > EPS_U2) {
      var um = Math.sqrt(um2), k = this.muS * g * dt / um, kw = 2.5 * k / R;
      b.vx += k * ux; b.vz += k * uz; b.wx -= kw * uz; b.wz += kw * ux;
    } else {
      var vm2 = b.vx * b.vx + b.vz * b.vz;
      if (vm2 > 0) {
        var s = 1 + this.muR * g * dt / Math.sqrt(vm2);
        b.vx *= s; b.vz *= s; b.wx = b.vz / R; b.wz = -b.vx / R;
      }
    }
    if (b.wy !== 0) { var dw = 2.5 * this.muSp * g / R * dt; b.wy += b.wy > 0 ? dw : -dw; }
  };

  World.prototype._toTime = function (b, el) {
    var d = el - b._ft;
    if (d > 1e-12) this._friction(b, d);
    else if (d < -1e-12) this._unfriction(b, -d);
    b._ft = el;
  };

  World.prototype._spinQ = function (b, dt) {
    var wx = b.wx, wy = b.wy, wz = b.wz, w2 = wx * wx + wy * wy + wz * wz;
    if (w2 < 1e-12) return;
    var w = Math.sqrt(w2), ha = 0.5 * w * dt, s = Math.sin(ha) / w, c = Math.cos(ha);
    var dx = wx * s, dy = wy * s, dz = wz * s, q = b.q, qx = q[0], qy = q[1], qz = q[2], qw = q[3];
    var nx = c * qx + dx * qw + dy * qz - dz * qy;
    var ny = c * qy - dx * qz + dy * qw + dz * qx;
    var nz = c * qz + dx * qy - dy * qx + dz * qw;
    var nw = c * qw - dx * qx - dy * qy - dz * qz;
    var il = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    q[0] = nx * il; q[1] = ny * il; q[2] = nz * il; q[3] = nw * il;
  };

  // ---------------------------------------------------------------- impacts
  World.prototype._hitBalls = function (a, b, t) {
    var dx = b.x - a.x, dz = b.z - a.z, d = Math.sqrt(dx * dx + dz * dz);
    if (!(d > 1e-9)) { dx = 1; dz = 0; d = 1; }
    var nx = dx / d, nz = dz / d;
    var vn = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;   // closing speed along the line of centres
    if (!(vn > 0)) return;
    var sA = Math.sqrt(a.vx * a.vx + a.vz * a.vz), sB = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    var e = vn < V_DEAD_BALL ? 0 : this.eB;
    var jn = 0.5 * (1 + e) * vn;                        // normal impulse per unit mass
    a.vx -= jn * nx; a.vz -= jn * nz;
    b.vx += jn * nx; b.vz += jn * nz;
    this._pairFriction(a, b, nx, nz, jn);
    this._ballEvent(a, b, vn, nx, nz, sA, sB, t);
  };

  /* Coulomb friction at the contact of two balls for a normal impulse jn (per unit mass): throw and
     spin transfer. Uses the relative surface velocity dv + R (wa + wb) x n. */
  World.prototype._pairFriction = function (a, b, nx, nz, jn) {
    var R = this.R;
    var dvx = a.vx - b.vx, dvz = a.vz - b.vz, vn = dvx * nx + dvz * nz;
    var Wx = a.wx + b.wx, Wy = a.wy + b.wy, Wz = a.wz + b.wz;
    var rx = dvx - vn * nx + R * (Wy * nz);
    var ry = R * (Wz * nx - Wx * nz);
    var rz = dvz - vn * nz - R * (Wy * nx);
    var st = Math.sqrt(rx * rx + ry * ry + rz * rz);
    if (!(st > 1e-9)) return;
    var mu = this.muB * (0.181 + 1.964 * Math.exp(-1.088 * st));   // friction falls with slip speed
    var jt = mu * jn, cap = st / 7;                                 // never reverse the slip
    if (jt > cap) jt = cap;
    var s = -jt / st, px = s * rx, py = s * ry, pz = s * rz;
    a.vx += px; a.vz += pz;
    b.vx -= px; b.vz -= pz;
    var k = 2.5 / R;                                  // both balls get (R n x P) / I
    var ox = -k * nz * py, oy = k * (nz * px - nx * pz), oz = k * nx * py;
    a.wx += ox; a.wy += oy; a.wz += oz;
    b.wx += ox; b.wy += oy; b.wz += oz;
  };

  World.prototype._ballEvent = function (a, b, vn, nx, nz, sA, sB, t) {
    var key = a._k < b._k ? a._k * 65536 + b._k : b._k * 65536 + a._k;
    var last = this._pairT.get(key), dtl = last === undefined ? 1e9 : t - last;
    if (dtl > 0) this._pairT.set(key, t);
    // dtl <= 0 is a re-simulated contact (preview, or a small rewind by restore): already reported
    if (dtl > ECHO_T || (vn > ECHO_V && dtl > ECHO_MIN)) {
      this._events.push({ type: 'ball', a: a, b: b, impact: vn, x: a.x + nx * this.R, z: a.z + nz * this.R,
                          speedA: sA, speedB: sB, t: t });
    }
  };

  /* Collect the balls that take part in an impact of a on b with closing speed vn: everything linked
     through gaps smaller than the Hertz compression such a hit produces. Returns the member count. */
  World.prototype._gather = function (a, b, vn) {
    var g0 = 2.0e-4 * Math.pow(vn, 0.8);
    if (g0 < 2e-5) g0 = 2e-5; else if (g0 > 1.5e-3) g0 = 1.5e-3;
    var lim = 2 * this.R + g0, lim2 = lim * lim, cl = this._cl, tb = this._tb, n = this._nt;
    var stamp = ++this._stamp, qi, i;
    cl.length = 0; cl.push(a, b);
    a._cm = stamp; b._cm = stamp;
    for (qi = 0; qi < cl.length; qi++) {
      var m = cl[qi], mx = m.x, mz = m.z;
      for (i = 0; i < n; i++) {
        var o = tb[i];
        if (o._cm === stamp || o.state === 'fall') continue;
        var dx = o.x - mx, dz = o.z - mz;
        if (dx > lim || dx < -lim || dz > lim || dz < -lim || dx * dx + dz * dz >= lim2) continue;
        o._cm = stamp; cl.push(o);
      }
    }
    this._g0 = g0;
    return cl.length;
  };

  /* Simultaneous impact of a group of (nearly) touching balls: integrate Hertz contact springs with the
     real gaps over the few hundred microseconds of the impact. Only velocities change. */
  World.prototype._hitCluster = function (vn0, t) {
    var cl = this._cl, n = cl.length, R = this.R, D = 2 * R, g0 = this._g0, S = this._cs, i, j, c;
    if (S.n < n) {
      S.n = n * 2; S.f = new Float64Array(4 * S.n);
      S.ci = new Int32Array(6 * S.n); S.cj = new Int32Array(6 * S.n); S.c = new Float64Array(24 * S.n);
    }
    var f = S.f, ci = S.ci, cj = S.cj, cc = S.c, maxC = ci.length, nc = 0, a, b;
    var UX = 0, UZ = n, VX = 2 * n, VZ = 3 * n, ke0 = 0;
    for (i = 0; i < n; i++) {
      a = cl[i];
      f[UX + i] = 0; f[UZ + i] = 0; f[VX + i] = a.vx; f[VZ + i] = a.vz;
      ke0 += a.vx * a.vx + a.vz * a.vz;
      a._s0 = Math.sqrt(a.vx * a.vx + a.vz * a.vz);
      for (j = i + 1; j < n && nc < maxC; j++) {
        b = cl[j];
        var dx = b.x - a.x, dz = b.z - a.z, d = Math.sqrt(dx * dx + dz * dz), gap = d - D;
        if (gap >= g0 || !(d > 1e-9)) continue;
        ci[nc] = i; cj[nc] = j;
        cc[4 * nc] = dx / d; cc[4 * nc + 1] = dz / d; cc[4 * nc + 2] = gap > 0 ? gap : 0; cc[4 * nc + 3] = 0;
        nc++;
      }
    }
    var m = this.mass, k = this.kHz, e2 = this.eB * this.eB, ms = 0.5 * m;
    var tau = 2.94 * Math.pow(ms * ms / (k * k * vn0), 0.2);       // duration of a two-ball Hertz impact
    var dt = tau / 60, im = dt / m, tMax = 30 * tau, steps = Math.ceil(tMax / dt), step;
    for (step = 0; step < steps; step++) {
      var engaged = false, pending = false, left = tMax - step * dt;
      for (c = 0; c < nc; c++) {
        i = ci[c]; j = cj[c];
        var nx = cc[4 * c], nz = cc[4 * c + 1];
        var dl = (f[UX + i] - f[UX + j]) * nx + (f[UZ + i] - f[UZ + j]) * nz - cc[4 * c + 2];
        var rv = (f[VX + i] - f[VX + j]) * nx + (f[VZ + i] - f[VZ + j]) * nz;
        if (dl > 0) {
          engaged = true;
          var F = k * dl * Math.sqrt(dl);
          if (rv < 0) F *= e2;                          // restitution: weaker spring while it unloads
          var dv = F * im;
          f[VX + i] -= dv * nx; f[VZ + i] -= dv * nz;
          f[VX + j] += dv * nx; f[VZ + j] += dv * nz;
          cc[4 * c + 3] += dv;
        } else if (rv > 1e-4 && -dl < rv * left) pending = true;
      }
      if (!engaged && !pending) break;
      for (i = 0; i < n; i++) { f[UX + i] += f[VX + i] * dt; f[UZ + i] += f[VZ + i] * dt; }
    }
    var ke1 = 0;
    for (i = 0; i < n; i++) ke1 += f[VX + i] * f[VX + i] + f[VZ + i] * f[VZ + i];
    var sc = ke1 > ke0 && ke1 > 0 ? Math.sqrt(ke0 / ke1) : 1;    // integrator safety: never gain energy
    for (i = 0; i < n; i++) { a = cl[i]; a.vx = f[VX + i] * sc; a.vz = f[VZ + i] * sc; }
    var eq = 2 / (1 + this.eB);
    for (c = 0; c < nc; c++) {
      var jn = cc[4 * c + 3];
      if (!(jn > 0)) continue;
      a = cl[ci[c]]; b = cl[cj[c]];
      this._pairFriction(a, b, cc[4 * c], cc[4 * c + 1], jn);
      this._ballEvent(a, b, jn * eq, cc[4 * c], cc[4 * c + 1], a._s0, b._s0, t);
    }
  };

  World.prototype._hitCushion = function (b, nx, nz, id, jaw, t) {
    var R = this.R, sT = this.sT, cT = this.cT;
    var vx = b.vx, vz = b.vz, vn = vx * nx + vz * nz;
    if (!(vn < 0)) return;
    var imp = -vn, tx = -nz, tz = nx, vt = vx * tx + vz * tz;
    var e = 0;
    if (imp >= V_DEAD_CUSHION) { e = this.eC * (1 - this.eCK * imp); if (e < this.eCMin) e = this.eCMin; }
    var jn = (1 + e) * imp;
    // contact point direction (unit) and the two tangent directions t (horizontal) and q
    var rx = -nx * cT, ry = sT, rz = -nz * cT;
    var qx = nx * sT, qy = cT, qz = nz * sT;
    var wx = b.wx, wy = b.wy, wz = b.wz;
    var ux = vx + R * (wy * rz - wz * ry), uy = R * (wz * rx - wx * rz), uz = vz + R * (wx * ry - wy * rx);
    var st = ux * tx + uz * tz, sq = ux * qx + uy * qy + uz * qz;
    var sm = Math.sqrt(st * st + sq * sq);
    if (sm > 1e-9) {
      var ht = st / sm, hq = sq / sm;
      var p = this.muC * jn, cap = sm / (3.5 * ht * ht + 2.5 * hq * hq);
      if (p > cap) p = cap;
      var Pt = -p * ht, Pq = -p * hq;
      var Px = Pt * tx + Pq * qx, Py = Pq * qy, Pz = Pt * tz + Pq * qz;
      vt += Pt;
      var k = 2.5 / R;
      b.wx = wx + k * (ry * Pz - rz * Py);
      b.wy = wy + k * (rz * Px - rx * Pz);
      b.wz = wz + k * (rx * Py - ry * Px);
    }
    var vo = e * imp;
    b.vx = vo * nx + vt * tx;
    b.vz = vo * nz + vt * tz;
    if (imp < V_SILENT) return;
    var dtl = t - b._cT, same = b._cS === id;
    if (dtl > 0) { b._cS = id; b._cT = t; }
    if ((!same && dtl > 0) || dtl > ECHO_T || (imp > ECHO_V && dtl > ECHO_MIN)) {
      this._events.push({ type: 'cushion', ball: b, impact: imp, x: b.x - nx * R, z: b.z - nz * R,
                          nx: nx, nz: nz, jaw: jaw, t: t });
    }
  };

  World.prototype._capture = function (b, k, t) {
    b.state = 'fall';
    b.pocket = k;
    b.vy = 0;
    b.speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
    if (t - b._pkT > REWIND_KEEP) this._events.push({ type: 'pocket', ball: b, pocket: k, speed: b.speed, t: t });
    if (t > b._pkT) b._pkT = t;
  };

  /* Captured ball: tips over the slate rim, is swallowed by the hole and drops. */
  World.prototype._fall = function (b, dt) {
    var R = this.R, pk = this._pk[b.pocket];
    if (!pk) { b.state = 'potted'; b.active = false; return; }
    b.vy -= this.g * dt;
    b.y += b.vy * dt;
    var damp = 1 - 5 * dt; if (damp < 0) damp = 0;
    b.vx *= damp; b.vz *= damp;
    b.x += b.vx * dt; b.z += b.vz * dt;
    var dx = b.x - pk.x, dz = b.z - pk.z, d = Math.sqrt(dx * dx + dz * dz);
    var wall = pk.r - R;                               // ball fully inside the hole
    var kk = b.y < -R ? 0 : R + b.y;                   // rolling over the rim: centre on an arc of radius R
    var rim = pk.r - Math.sqrt(R * R - kk * kk);
    if (d > 1e-9) {
      var nx = dx / d, nz = dz / d;
      var w = (nx * pk.ix + nz * pk.iz - 0.2) / 0.3;   // 1 on the table side, 0 against the pocket back
      w = w < 0 ? 0 : (w > 1 ? 1 : w);
      var lim = wall + (rim - wall) * w;
      if (lim < 0) lim = 0;
      if (d > lim) {
        b.x = pk.x + nx * lim; b.z = pk.z + nz * lim;
        var vr = b.vx * nx + b.vz * nz;
        if (vr > 0) { b.vx -= 1.3 * vr * nx; b.vz -= 1.3 * vr * nz; }
      }
    }
    this._spinQ(b, dt);
    if (b.y <= -FALL_DEPTH) {
      b.y = -FALL_DEPTH;
      b.vx = b.vz = b.vy = b.wx = b.wy = b.wz = 0;
      b.state = 'potted'; b.active = false; b.speed = 0;
      var tp = this._ticks * this.tick + dt;
      if (tp - b._ptT > REWIND_KEEP) this._events.push({ type: 'potted', ball: b, pocket: b.pocket, t: tp });
      if (tp > b._ptT) b._ptT = tp;
    }
  };

  // ---------------------------------------------------------------- continuous sweep
  /* Sweep the tick [0,h] up to `stop` (stop < h only for the preview) resolving impacts in time order. */
  World.prototype._sweep = function (h, stop) {
    var tb = this._tb, n = this._nt;
    var R = this.R, D = 2 * R, D2 = D * D, hx = this.hx, hz = this.hz, margin = this._margin;
    var SG = this._seg, nS = SG.length, TP = this._tip, nT = TP.length, PK = this._pk, nP = PK.length;
    var rem = stop, iter = 0, t0 = this._ticks * this.tick;
    var i, j, k, a, b, t, dx, dz, aq, bq, c, disc, s, p;
    while (rem > 1e-13) {
      var tMin = rem, kind = 0, e1 = null, e2 = null, eK = -1;
      for (i = 0; i < n; i++) {
        a = tb[i];
        if (a.state === 'fall') continue;
        var avx = a.vx, avz = a.vz;
        if (avx === 0 && avz === 0) continue;
        var ax = a.x, az = a.z;
        var aSp = (avx < 0 ? -avx : avx) + (avz < 0 ? -avz : avz);
        {
          var reach = aSp * tMin + margin;
          if (ax > hx - reach || ax < reach - hx || az > hz - reach || az < reach - hz) {
            var a2 = avx * avx + avz * avz;
            // pockets: centre enters the drop circle
            for (k = 0; k < nP; k++) {
              p = PK[k];
              dx = ax - p.x; dz = az - p.z;
              c = dx * dx + dz * dz - p.r2;
              if (c <= 0) t = 0;
              else {
                bq = dx * avx + dz * avz;
                if (bq >= 0) continue;
                disc = bq * bq - a2 * c;
                if (disc < 0) continue;
                t = (-bq - Math.sqrt(disc)) / a2;
              }
              if (t < tMin || (t === 0 && kind !== 3)) { tMin = t; kind = 3; e1 = a; eK = k; }
            }
            if (!(kind === 3 && e1 === a && tMin === 0)) {
              // cushion noses and pocket facings
              for (k = 0; k < nS; k++) {
                s = SG[k];
                var vn = avx * s.nx + avz * s.nz;
                if (vn > -1e-9) continue;
                var sd = (ax - s.ax) * s.nx + (az - s.az) * s.nz;
                if (sd > R) { t = (sd - R) / -vn; if (t >= tMin) continue; }
                else if (sd < -R) continue;
                else t = 0;
                var u = (ax + avx * t - s.ax) * s.tx + (az + avz * t - s.az) * s.tz;
                if (u < s.u0 || u > s.u1) continue;
                if (t < tMin) { tMin = t; kind = 1; e1 = a; eK = k; }
              }
              // rounded cushion tips
              for (k = 0; k < nT; k++) {
                p = TP[k];
                dx = ax - p.x; dz = az - p.z;
                bq = dx * avx + dz * avz;
                if (bq > -1e-11) continue;
                var rr = R + p.r;
                c = dx * dx + dz * dz - rr * rr;
                if (c <= 0) t = 0;
                else {
                  disc = bq * bq - a2 * c;
                  if (disc < 0) continue;
                  t = (-bq - Math.sqrt(disc)) / a2;
                }
                if (t < tMin) { tMin = t; kind = 2; e1 = a; eK = k; }
              }
            }
          }
        }
        // other balls
        for (j = 0; j < n; j++) {
          b = tb[j];
          var bvx = b.vx, bvz = b.vz;
          if (j <= i && (j === i || bvx !== 0 || bvz !== 0)) continue;   // moving pairs are tested once
          dx = b.x - ax; dz = b.z - az;
          var lim = D + (aSp + (bvx < 0 ? -bvx : bvx) + (bvz < 0 ? -bvz : bvz)) * tMin;
          if (dx > lim || dx < -lim || dz > lim || dz < -lim) continue;
          if (b.state === 'fall') continue;
          var rvx = bvx - avx, rvz = bvz - avz;
          bq = dx * rvx + dz * rvz;
          if (bq > -1e-10) continue;
          c = dx * dx + dz * dz - D2;
          if (c <= 0) t = 0;
          else {
            aq = rvx * rvx + rvz * rvz;
            disc = bq * bq - aq * c;
            if (disc < 0) continue;
            t = (-bq - Math.sqrt(disc)) / aq;
          }
          if (t < tMin) { tMin = t; kind = 4; e1 = a; e2 = b; }
        }
      }
      if (tMin > 0) {
        for (i = 0; i < n; i++) {
          a = tb[i];
          if (a.state === 'fall') continue;
          if (a.vx !== 0 || a.vz !== 0) { a.x += a.vx * tMin; a.z += a.vz * tMin; }
        }
        rem -= tMin;
      }
      if (kind === 0) break;
      var el = stop - rem, now = t0 + el, hr = 0.5 * (h - el), cnx, cnz, big;
      if (kind === 4) {
        dx = e2.x - e1.x; dz = e2.z - e1.z;
        var cv = ((e1.vx - e2.vx) * dx + (e1.vz - e2.vz) * dz) / D;
        big = cv > V_RETIME;
        if (big && this._gather(e1, e2, cv) > 2) {
          var cl = this._cl, ncl = cl.length;
          for (k = 0; k < ncl; k++) this._toTime(cl[k], el);
          this._hitCluster(cv, now);
          for (k = 0; k < ncl; k++) { this._friction(cl[k], hr); cl[k]._ft = el + hr; }
        } else {
          if (big) { this._toTime(e1, el); this._toTime(e2, el); }
          this._hitBalls(e1, e2, now);
          if (big) { this._friction(e1, hr); this._friction(e2, hr); e1._ft = e2._ft = el + hr; }
        }
      } else if (kind === 3) this._capture(e1, eK, now);
      else {
        var cid, cjaw;
        if (kind === 1) { s = SG[eK]; cnx = s.nx; cnz = s.nz; cid = s.id; cjaw = s.jaw; }
        else {
          p = TP[eK];
          dx = e1.x - p.x; dz = e1.z - p.z;
          var dl = Math.sqrt(dx * dx + dz * dz);
          if (!(dl > 1e-9)) { dx = 1; dz = 0; dl = 1; }
          cnx = dx / dl; cnz = dz / dl; cid = p.id; cjaw = true;
        }
        big = e1.vx * cnx + e1.vz * cnz < -V_RETIME;
        if (big) this._toTime(e1, el);
        this._hitCushion(e1, cnx, cnz, cid, cjaw, now);
        if (big) { this._friction(e1, hr); e1._ft = el + hr; }
      }
      if (++iter >= MAX_EVENTS) { this._capHit = true; break; }
    }
  };

  /* Position clean-up, only needed after the safety valve tripped or a manual placement. */
  World.prototype._separate = function () {
    var tb = this._tb, n = this._nt, R = this.R, D = 2 * R, SG = this._seg, i, j, k, a, b;
    for (var pass = 0; pass < 4; pass++) {
      var moved = false;
      for (i = 0; i < n; i++) {
        a = tb[i];
        if (a.state === 'fall') continue;
        for (j = i + 1; j < n; j++) {
          b = tb[j];
          if (b.state === 'fall') continue;
          var dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
          if (d2 >= D * D - 1e-12) continue;
          var d = Math.sqrt(d2), ov = (D - d) * 0.5;
          if (!(d > 1e-9)) { dx = 1; dz = 0; d = 1; }
          a.x -= dx / d * ov; a.z -= dz / d * ov;
          b.x += dx / d * ov; b.z += dz / d * ov;
          moved = true;
        }
        if (Math.abs(a.x) > this.hx - this._margin || Math.abs(a.z) > this.hz - this._margin) {
          for (k = 0; k < SG.length; k++) {
            var s = SG[k];
            var sd = (a.x - s.ax) * s.nx + (a.z - s.az) * s.nz;
            if (sd >= R - 1e-9 || sd < -R) continue;
            var u = (a.x - s.ax) * s.tx + (a.z - s.az) * s.tz;
            if (u < s.u0 || u > s.u1) continue;
            a.x += s.nx * (R - sd); a.z += s.nz * (R - sd);
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
  };

  /* One tick of length h. With `part` (< h) only the first `part` seconds of the tick are produced: this
     is the preview, an exact prefix of what the full tick will do. */
  World.prototype._substep = function (h, part) {
    var balls = this.balls, tb = this._tb, n = 0, i, b, nb = balls.length, falling = false, alive = false;
    for (i = 0; i < nb; i++) {
      b = balls[i];
      if (!b.active) continue;
      if (b.state === 'fall') { falling = true; continue; }
      tb[n++] = b;
    }
    this._nt = n;
    var half = 0.5 * h, hx = this.hx, hz = this.hz, esc = this.R;
    var full = part === undefined, span = full ? h : part;
    for (i = 0; i < n; i++) {
      b = tb[i];
      b._ft = half;
      if (b.vx !== 0 || b.vz !== 0 || b.wx !== 0 || b.wz !== 0 || b.wy !== 0) this._friction(b, half);
    }
    this._sweep(h, span);
    if (this._capHit) { this._separate(); this._capHit = false; }
    for (i = 0; i < n; i++) {
      b = tb[i];
      if (b.state === 'fall') { falling = true; continue; }
      if (b.vx !== 0 || b.vz !== 0 || b.wx !== 0 || b.wz !== 0 || b.wy !== 0) {
        if (full) this._friction(b, h - b._ft);
        else if (b.state === 'rest') b.state = 'slide';
        this._spinQ(b, span);
        // guards: never NaN, never outside the cushions
        var sum = b.x + b.z + b.vx + b.vz + b.wx + b.wy + b.wz;
        if (sum !== sum || sum === Infinity || sum === -Infinity) {
          b.x = b._gx; b.z = b._gz;
          b.vx = b.vz = b.wx = b.wy = b.wz = 0; b.state = 'rest';
          if (b.q[0] !== b.q[0] || b.q[3] !== b.q[3]) { b.q[0] = 0; b.q[1] = 0; b.q[2] = 0; b.q[3] = 1; }
        } else {
          if (b.x > hx + esc || b.x < -hx - esc || b.z > hz + esc || b.z < -hz - esc) {
            this._capture(b, this._nearestPocket(b.x, b.z), this._ticks * this.tick + span);
            falling = true;
          }
          b._gx = b.x; b._gz = b.z;
        }
        alive = true;
      } else if (b.state !== 'rest') b.state = 'rest';
    }
    if (falling) {
      for (i = 0; i < nb; i++) { b = balls[i]; if (b.active && b.state === 'fall') { this._fall(b, span); alive = true; } }
    }
    return alive;
  };

  World.prototype._nearestPocket = function (x, z) {
    var PK = this._pk, best = 0, bd = Infinity;
    for (var k = 0; k < PK.length; k++) {
      var dx = x - PK[k].x, dz = z - PK[k].z, d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  };

  World.prototype._busy = function () {
    var balls = this.balls;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (!b.active) continue;
      if (b.state === 'fall' || b.vx !== 0 || b.vz !== 0 || b.wx !== 0 || b.wy !== 0 || b.wz !== 0) return true;
    }
    return false;
  };

  // ---- preview: the accumulator remainder is shown as the first part of the next tick and rolled back
  // before that tick is done for real. Events seen in the preview are reported at once; the real tick
  // re-creates the same contact at the same time and the replay rule (dtl <= 0) keeps it silent.
  function ballSum(b) {
    return b.x + 2 * b.z + 3 * b.y + 5 * b.vx + 7 * b.vz + 11 * b.wx + 13 * b.wy + 17 * b.wz +
           (b.active ? 19 : 0) + 23 * STATE_CODE[b.state] + 29 * b.pocket;
  }
  function saveBall(buf, o, b) {
    var q = b.q;
    buf[o] = b.x; buf[o + 1] = b.z; buf[o + 2] = b.y; buf[o + 3] = b.vx; buf[o + 4] = b.vz; buf[o + 5] = b.vy;
    buf[o + 6] = b.wx; buf[o + 7] = b.wy; buf[o + 8] = b.wz;
    buf[o + 9] = q[0]; buf[o + 10] = q[1]; buf[o + 11] = q[2]; buf[o + 12] = q[3];
    buf[o + 13] = STATE_CODE[b.state]; buf[o + 14] = b.active ? 1 : 0; buf[o + 15] = b.pocket;
    buf[o + 16] = b._gx; buf[o + 17] = b._gz;
  }
  function loadBall(buf, o, b) {
    var q = b.q;
    b.x = buf[o]; b.z = buf[o + 1]; b.y = buf[o + 2]; b.vx = buf[o + 3]; b.vz = buf[o + 4]; b.vy = buf[o + 5];
    b.wx = buf[o + 6]; b.wy = buf[o + 7]; b.wz = buf[o + 8];
    q[0] = buf[o + 9]; q[1] = buf[o + 10]; q[2] = buf[o + 11]; q[3] = buf[o + 12];
    b.state = STATES[buf[o + 13]]; b.active = buf[o + 14] === 1; b.pocket = buf[o + 15];
    b._gx = buf[o + 16]; b._gz = buf[o + 17];
  }

  World.prototype._preview = function () {
    var acc = this._acc, balls = this.balls, n = balls.length, i;
    if (this._pv || !(acc > 1e-7) || !(acc < this.tick) || !this._busy()) return;
    if (this._buf.length < n * TS) { this._buf = new Float64Array(n * TS * 2); this._sum = new Float64Array(n * 2); }
    var buf = this._buf, sum = this._sum;
    for (i = 0; i < n; i++) saveBall(buf, i * TS, balls[i]);
    this._substep(this.tick, acc);
    for (i = 0; i < n; i++) sum[i] = ballSum(balls[i]);
    this._pv = true;
  };

  /* Back to the last real tick. A ball the game wrote to while the preview was shown keeps the
     game's values (so direct writes to ball fields are never lost). */
  World.prototype._rollback = function () {
    var balls = this.balls, buf = this._buf, sum = this._sum;
    for (var i = 0; i < balls.length; i++) if (ballSum(balls[i]) === sum[i]) loadBall(buf, i * TS, balls[i]);
    this._pv = false;
  };

  /* Advance by dt seconds: whole fixed ticks, the remainder is carried over (and previewed). */
  World.prototype.step = function (dt) {
    dt = +dt;
    if (!(dt > 0) || !isFinite(dt)) return;
    if (dt > 0.25) dt = 0.25;
    if (this._pv) this._rollback();
    var H = this.tick, acc = this._acc + dt, alive = this._busy();
    while (acc >= H - 1e-12) {
      if (alive) alive = this._substep(H, undefined);
      this._ticks++;
      acc -= H;
    }
    this._acc = acc > 0 ? acc : 0;
    this.time = this._ticks * H + this._acc;
    if (alive) this._preview();
    var balls = this.balls;
    for (var i = 0; i < balls.length; i++) { var b = balls[i]; b.speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz); }
  };

  /* Run whole ticks until nothing translates or falls (no preview). opts.fast: once every moving ball is
     in pure roll take 8-tick steps (about 3x quicker; end positions within ~0.2 mm of the exact run). */
  World.prototype.runUntilRest = function (maxSeconds, opts) {
    var limit = maxSeconds > 0 ? maxSeconds : 30, H = this.tick, t = 0, fast = !!(opts && opts.fast);
    var balls = this.balls, R = this.R, i, b;
    if (this._pv) this._rollback();
    while (t < limit && this.anyMoving()) {
      var k = 1;
      if (fast) {
        k = FAST_TICKS;
        for (i = 0; i < balls.length; i++) {
          b = balls[i];
          if (!b.active) continue;
          if (b.state === 'fall') { k = 1; break; }
          var ux = b.vx + R * b.wz, uz = b.vz - R * b.wx;
          if (ux * ux + uz * uz > 1e-10) { k = 1; break; }
        }
      }
      this._substep(H * k, undefined);
      this._ticks += k;
      t += H * k;
    }
    this.time = this._ticks * H + this._acc;
    for (i = 0; i < balls.length; i++) { b = balls[i]; b.speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz); }
    return this.drainEvents();
  };

  // ---------------------------------------------------------------- snapshot / restore (netcode)
  /* Complete dynamic state as a flat JSON-able array of numbers:
       [version, nBalls, hasQ, ticks, acc,  then per ball: x, z, y, vx, vz, vy, wx, wy, wz, state, active, pocket (, qx, qy, qz, qw)]
     Values are rounded (positions/velocities 1e-6, spins 1e-4) AND the world itself is snapped to the
     same grid (a change of at most 0.5 um), so a world restored from the snapshot continues bit-identical
     to this one. opts.exact: full doubles, world untouched. opts.q: include the orientation. */
  World.prototype.snapshot = function (opts) {
    var exact = !!(opts && opts.exact), withQ = !!(opts && opts.q);
    var hadPv = this._pv;
    if (hadPv) this._rollback();
    var balls = this.balls, n = balls.length, out = new Array(SNAP_HEAD + n * (withQ ? 16 : 12)), o = SNAP_HEAD, i, b;
    if (!exact) this._acc = Math.round(this._acc * 1e7) / 1e7;
    out[0] = SNAP_VERSION; out[1] = n; out[2] = withQ ? 1 : 0; out[3] = this._ticks; out[4] = this._acc;
    for (i = 0; i < n; i++) {
      b = balls[i];
      if (!exact) {
        b.x = r6(b.x); b.z = r6(b.z); b.y = r6(b.y); b.vx = r6(b.vx); b.vz = r6(b.vz); b.vy = r6(b.vy);
        b.wx = r4(b.wx); b.wy = r4(b.wy); b.wz = r4(b.wz);
      }
      out[o] = b.x; out[o + 1] = b.z; out[o + 2] = b.y; out[o + 3] = b.vx; out[o + 4] = b.vz; out[o + 5] = b.vy;
      out[o + 6] = b.wx; out[o + 7] = b.wy; out[o + 8] = b.wz;
      out[o + 9] = STATE_CODE[b.state]; out[o + 10] = b.active ? 1 : 0; out[o + 11] = b.pocket;
      o += 12;
      if (withQ) {
        var q = b.q;
        if (!exact) {
          q[0] = r4(q[0]); q[1] = r4(q[1]); q[2] = r4(q[2]); q[3] = r4(q[3]);
          var ql = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]);
          if (!(ql > 0.5)) { q[0] = 0; q[1] = 0; q[2] = 0; q[3] = 1; }
        }
        out[o] = q[0]; out[o + 1] = q[1]; out[o + 2] = q[2]; out[o + 3] = q[3];
        o += 4;
      }
    }
    this.time = this._ticks * this.tick + this._acc;
    if (hadPv) this._preview();
    return out;
  };

  /* Overwrite the dynamic state of the existing balls (same balls, same order). No events; extra fields
     on the balls are untouched; event bookkeeping survives small time jumps so that contacts which are
     re-simulated after a rewind are not reported twice. Returns false for an unusable snapshot. */
  World.prototype.restore = function (s) {
    if (!s || s[0] !== SNAP_VERSION || !(s.length >= SNAP_HEAD)) return false;
    var balls = this.balls, withQ = s[2] === 1, stride = withQ ? 16 : 12;
    var n = Math.min(balls.length, s[1] | 0, Math.floor((s.length - SNAP_HEAD) / stride)), o = SNAP_HEAD, i, b, k;
    for (i = SNAP_HEAD; i < SNAP_HEAD + n * stride; i++) if (typeof s[i] !== 'number' || s[i] !== s[i]) return false;
    if (!isFinite(s[3]) || !isFinite(s[4])) return false;
    this._pv = false;                      // the shown preview is simply overwritten
    var tOld = this.time, H = this.tick;
    this._ticks = Math.round(s[3]);
    this._acc = s[4] > 0 ? (s[4] < H ? s[4] : H) : 0;
    this.time = this._ticks * H + this._acc;
    var jump = Math.abs(this.time - tOld) > REWIND_KEEP;
    if (jump) this._pairT.clear();
    for (i = 0; i < n; i++) {
      b = balls[i];
      b.x = s[o]; b.z = s[o + 1]; b.y = s[o + 2]; b.vx = s[o + 3]; b.vz = s[o + 4]; b.vy = s[o + 5];
      b.wx = s[o + 6]; b.wy = s[o + 7]; b.wz = s[o + 8];
      k = s[o + 9] | 0;
      b.state = STATES[k] || 'rest'; b.active = s[o + 10] === 1; b.pocket = s[o + 11] | 0;
      o += 12;
      if (withQ) { b.q[0] = s[o]; b.q[1] = s[o + 1]; b.q[2] = s[o + 2]; b.q[3] = s[o + 3]; o += 4; }
      b._gx = b.x; b._gz = b.z;
      b.speed = Math.sqrt(b.vx * b.vx + b.vz * b.vz);
      if (jump) { b._cT = -1e9; b._cS = -1; b._pkT = -1e9; b._ptT = -1e9; }
    }
    this._preview();
    return true;
  };

  /* Kinetic energy (translation + rotation) of the balls on the table, in joules. */
  World.prototype.kineticEnergy = function () {
    var balls = this.balls, m = this.CFG.M, I = 0.4 * m * this.R * this.R, e = 0;
    for (var i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (!b.active || b.state === 'fall') continue;
      e += 0.5 * m * (b.vx * b.vx + b.vz * b.vz) + 0.5 * I * (b.wx * b.wx + b.wy * b.wy + b.wz * b.wz);
    }
    return e;
  };

  // ---------------------------------------------------------------- queries
  World.prototype.raycast = function (x, z, dirX, dirZ, opts) {
    opts = opts || {};
    var R = this.R, D = 2 * R, ignore = opts.ignore || null;
    var maxDist = opts.maxDist > 0 ? opts.maxDist : 10;
    var l = Math.sqrt(dirX * dirX + dirZ * dirZ);
    var res = { kind: 'none', dist: maxDist, x: x, z: z, ball: null, pocket: -1, nx: 0, nz: 0,
                targetDirX: 0, targetDirZ: 0, cueDirX: 0, cueDirZ: 0 };
    if (!(l > 1e-9)) { res.dist = 0; return res; }
    var dx = dirX / l, dz = dirZ / l, best = maxDist, kind = 0, hit = null, hnx = 0, hnz = 0, hk = -1;
    var balls = this.balls, i, k, t, rx, rz, pr, pp, c, bq, disc;
    for (i = 0; i < balls.length; i++) {
      var b = balls[i];
      if (b === ignore || !b.active || b.state === 'fall') continue;
      rx = b.x - x; rz = b.z - z;
      pr = rx * dx + rz * dz;
      if (pr <= 0) continue;
      pp = rx * rx + rz * rz - pr * pr;
      if (pp >= D * D) continue;
      t = pr - Math.sqrt(D * D - pp);
      if (t < 0) t = 0;
      if (t < best) { best = t; kind = 4; hit = b; }
    }
    var SG = this._seg, TP = this._tip, PK = this._pk;
    for (k = 0; k < SG.length; k++) {
      var s = SG[k], vn = dx * s.nx + dz * s.nz;
      if (vn > -1e-9) continue;
      var sd = (x - s.ax) * s.nx + (z - s.az) * s.nz;
      if (sd > R) t = (sd - R) / -vn; else if (sd < -R) continue; else t = 0;
      if (t >= best) continue;
      var u = (x + dx * t - s.ax) * s.tx + (z + dz * t - s.az) * s.tz;
      if (u < s.u0 || u > s.u1) continue;
      best = t; kind = 1; hnx = s.nx; hnz = s.nz;
    }
    for (k = 0; k < TP.length; k++) {
      var tp = TP[k];
      rx = x - tp.x; rz = z - tp.z;
      bq = rx * dx + rz * dz;
      if (bq >= 0) continue;
      var rr = R + tp.r;
      c = rx * rx + rz * rz - rr * rr;
      if (c <= 0) t = 0; else { disc = bq * bq - c; if (disc < 0) continue; t = -bq - Math.sqrt(disc); }
      if (t >= best) continue;
      best = t; kind = 2; hk = k;
    }
    for (k = 0; k < PK.length; k++) {
      var p = PK[k];
      rx = x - p.x; rz = z - p.z;
      c = rx * rx + rz * rz - p.r2;
      if (c <= 0) t = 0;
      else { bq = rx * dx + rz * dz; if (bq >= 0) continue; disc = bq * bq - c; if (disc < 0) continue; t = -bq - Math.sqrt(disc); }
      if (t > best) continue;
      best = t; kind = 3; hk = k;
    }
    res.dist = best;
    res.x = x + dx * best; res.z = z + dz * best;
    if (kind === 4) {
      var ox = hit.x - res.x, oz = hit.z - res.z, ol = Math.sqrt(ox * ox + oz * oz) || 1;
      ox /= ol; oz /= ol;
      res.kind = 'ball'; res.ball = hit;
      res.nx = -ox; res.nz = -oz;
      res.targetDirX = ox; res.targetDirZ = oz;
      var dn = dx * ox + dz * oz, cx = dx - dn * ox, cz = dz - dn * oz, cl = Math.sqrt(cx * cx + cz * cz);
      if (cl > 1e-6) { res.cueDirX = cx / cl; res.cueDirZ = cz / cl; }
    } else if (kind === 1 || kind === 2) {
      if (kind === 2) {
        hnx = res.x - TP[hk].x; hnz = res.z - TP[hk].z;
        var hl = Math.sqrt(hnx * hnx + hnz * hnz) || 1;
        hnx /= hl; hnz /= hl;
      }
      res.kind = 'cushion'; res.nx = hnx; res.nz = hnz;
      var d2 = 2 * (dx * hnx + dz * hnz);
      res.cueDirX = dx - d2 * hnx; res.cueDirZ = dz - d2 * hnz;
    } else if (kind === 3) {
      res.kind = 'pocket'; res.pocket = hk;
    }
    return res;
  };

  /* Deep copy for look-ahead (own event queue). Extra fields on the balls are shallow-copied. */
  World.prototype.clone = function () {
    var w = Object.create(World.prototype), k, i, n = this.balls.length;
    for (k in this) if (Object.prototype.hasOwnProperty.call(this, k)) w[k] = this[k];
    w._events = [];
    w._tb = [];
    w._nt = 0;
    w._pv = false;
    w._buf = new Float64Array(Math.max(n, 1) * TS);
    w._sum = new Float64Array(Math.max(n, 1));
    w._pairT = new Map(this._pairT);
    w._cl = [];
    w._cs = { n: 0, f: new Float64Array(0), ci: new Int32Array(0), cj: new Int32Array(0), c: new Float64Array(0) };
    w.balls = new Array(n);
    for (i = 0; i < n; i++) {
      var b = this.balls[i], c = {};
      for (k in b) c[k] = b[k];
      c.q = [b.q[0], b.q[1], b.q[2], b.q[3]];
      // copy the real tick state, not the previewed one (unless the game wrote to the ball meanwhile)
      if (this._pv && ballSum(b) === this._sum[i]) loadBall(this._buf, i * TS, c);
      w.balls[i] = c;
    }
    return w;
  };

  var Physics = {
    createWorld: function (CFG) { return new World(CFG || DC.CFG); },
    World: World,
    FALL_DEPTH: FALL_DEPTH,
    TICK: H_MAX
  };

  DC.Physics = Physics;
  if (typeof module !== 'undefined' && module.exports) module.exports = Physics;
})(typeof window !== 'undefined' ? window : globalThis);
