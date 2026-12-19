/* Dual Cue 8 Ball — shared configuration and table geometry.
 * SINGLE SOURCE OF TRUTH for dimensions. Every module reads these at runtime; never hardcode copies.
 * Units: metres, kilograms, seconds, radians. World: Y up, floor at y = 0.
 * The table's playing surface is centred on the world origin in X/Z; the LONG axis is X.
 * Works as a classic <script> (window.DC.CFG) and in Node (module.exports).
 */
(function (root) {
  'use strict';
  var DC = (root.DC = root.DC || {});

  var L = 2.24;        // playfield length, cushion nose to cushion nose (8 ft table)
  var W = 1.12;        // playfield width
  var R = 0.028575;    // ball radius (57.15 mm balls)

  var CFG = {
    L: L, W: W, R: R,
    M: 0.17,                 // ball mass
    G: 9.81,
    SURFACE_Y: 0.80,         // world Y of the cloth surface. Ball centre rests at SURFACE_Y + R.

    // ---- rails & cushions (visual + physics) ----
    CUSHION_DEPTH: 0.05,     // horizontal depth of the rubber cushion: nose line -> wooden rail edge
    CUSHION_NOSE_H: 0.0363,  // height of the cushion nose above the cloth (~0.635 * ball diameter)
    RAIL_WIDTH: 0.125,       // width of the wooden rail top, beyond the cushion
    RAIL_TOP_H: 0.040,       // height of the rail top above the cloth

    // ---- pockets ----
    CORNER_MOUTH: 0.125,     // straight distance between the two cushion tips of a corner pocket
    SIDE_MOUTH: 0.140,       // distance between the two cushion tips of a side pocket
    CORNER_JAW_ANGLE: 142,   // degrees between the nose line and the pocket facing (corner)
    SIDE_JAW_ANGLE: 104,     // same for side pockets
    CORNER_HOLE: { offset: 0.020, r: 0.068 }, // drop circle: centre is `offset` beyond the nose-line corner on both axes
    SIDE_HOLE: { offset: 0.060, r: 0.062 },   // centre is `offset` beyond the nose line
    TIP_RADIUS: 0.004,       // rounding radius of the cushion tips at the pocket mouths

    // ---- physics material parameters (owned/tuned by physics.js) ----
    PHYS: {
      MU_SLIDE: 0.2,         // ball-cloth sliding friction
      MU_ROLL: 0.010,        // ball-cloth rolling resistance
      MU_SPIN: 0.015,        // ball-cloth spinning (vertical axis) friction: english lingers a few seconds
      E_BALL: 0.97,          // ball-ball restitution (new phenolic balls; keeps the break lively)
      MU_BALL: 0.055,        // ball-ball friction (throw); nominal value, falls with surface speed
      BALL_STIFFNESS: 4.9e8, // Hertz contact stiffness of phenolic balls (N/m^1.5): multi-ball impacts (the break)
      E_CUSHION: 0.89,       // cushion restitution at low speed ...
      E_CUSHION_SLOPE: 0.023, // ... minus this fraction per m/s of normal impact speed ...
      E_CUSHION_MIN: 0.5,    // ... but never below this
      MU_CUSHION: 0.18,      // ball-cushion friction
      CUE_MASS: 0.54,
      E_TIP: 0.75            // cue tip restitution (informative: `speed` is defined after the hit)
    },

    // ---- gameplay ----
    MIN_SHOT_SPEED: 0.45,    // cue-ball launch speed at zero charge (m/s)
    MAX_SHOT_SPEED: 9.5,     // at full charge (break speed)
    CHARGE_SECONDS: 1.5,
    MAX_TIP_OFFSET: 0.55,    // max cue-tip offset from ball centre as a fraction of R (spin)
    WHACK_COOLDOWN: 10,
    DAZE_SECONDS: 2,

    // ---- layout ----
    RACK_APEX_X: L * 0.25,   // foot spot (apex ball)
    CUE1_SPAWN: { x: -L * 0.30, z: -W * 0.36 },   // player 1 (human) cue ball: near the side cushion, so both can break without colliding
    CUE2_SPAWN: { x: -L * 0.30, z: W * 0.36 },    // player 2 (computer) cue ball

    // ---- room envelope the bar must respect ----
    ROOM: { halfX: 5.0, halfZ: 3.8, height: 3.1, clearRadius: 1.75 },
    // clearRadius: nothing taller than the floor may stand within this distance of the table's
    // OUTER edge (camera and the opponent character move there).

    COLORS: {
      red: 0xb3121f, yellow: 0xf0b90a, eight: 0x0b0b0d, cue: 0xf4f0e2,
      p1: 0xff3b47,      // player 1 accent (reds)
      p2: 0xffc928,      // player 2 accent (yellows)
      felt: 0x0f6b4a
    }
  };

  // Outer footprint helpers
  CFG.OUTER_HALF_X = L / 2 + CFG.CUSHION_DEPTH + CFG.RAIL_WIDTH;
  CFG.OUTER_HALF_Z = W / 2 + CFG.CUSHION_DEPTH + CFG.RAIL_WIDTH;
  CFG.BALL_Y = CFG.SURFACE_Y + R;

  /* Pocket index order (same as the original game):
   *   0: corner (-x,-z)   1: side (0,-z)   2: corner (+x,-z)
   *   3: corner (-x,+z)   4: side (0,+z)   5: corner (+x,+z)
   */
  function buildGeometry() {
    var hx = L / 2, hz = W / 2;
    var co = CFG.CORNER_HOLE, so = CFG.SIDE_HOLE;
    var pockets = [
      { index: 0, kind: 'corner', x: -hx - co.offset, z: -hz - co.offset, r: co.r },
      { index: 1, kind: 'side',   x: 0,               z: -hz - so.offset, r: so.r },
      { index: 2, kind: 'corner', x: hx + co.offset,  z: -hz - co.offset, r: co.r },
      { index: 3, kind: 'corner', x: -hx - co.offset, z: hz + co.offset,  r: co.r },
      { index: 4, kind: 'side',   x: 0,               z: hz + so.offset,  r: so.r },
      { index: 5, kind: 'corner', x: hx + co.offset,  z: hz + co.offset,  r: co.r }
    ];

    var a = CFG.CORNER_MOUTH / Math.SQRT2;     // tip distance from the nose-line corner
    var s = CFG.SIDE_MOUTH / 2;                // tip distance from the table centre line
    var thC = (180 - CFG.CORNER_JAW_ANGLE) * Math.PI / 180;
    var thS = (180 - CFG.SIDE_JAW_ANGLE) * Math.PI / 180;
    var D = CFG.CUSHION_DEPTH;

    // A cushion is described by its nose segment A->B, the inward normal n (pointing at the
    // playfield) and the jaw type at each end. Its plan-view outline is the quad
    //   backA -> A -> B -> backB   where backA/backB lie on the wooden rail line.
    function cushion(ax, az, bx, bz, nx, nz, jawA, jawB) {
      var len = Math.hypot(bx - ax, bz - az);
      var tx = (bx - ax) / len, tz = (bz - az) / len;       // tangent A->B
      function back(px, pz, dirSign, jaw) {
        var th = jaw === 'corner' ? thC : thS;
        var jl = D / Math.sin(th);
        // facing direction: towards the pocket (away from the cushion body) and outwards (-n)
        var dx = Math.cos(th) * (dirSign * tx) + Math.sin(th) * (-nx);
        var dz = Math.cos(th) * (dirSign * tz) + Math.sin(th) * (-nz);
        return { x: px + dx * jl, z: pz + dz * jl };
      }
      var bA = back(ax, az, -1, jawA), bB = back(bx, bz, +1, jawB);
      return {
        a: { x: ax, z: az }, b: { x: bx, z: bz },
        backA: bA, backB: bB,
        n: { x: nx, z: nz }, t: { x: tx, z: tz },
        jawA: jawA, jawB: jawB
      };
    }

    var cushions = [
      // long rail z = -hz (inward normal +z)
      cushion(-hx + a, -hz, -s, -hz, 0, 1, 'corner', 'side'),
      cushion(s, -hz, hx - a, -hz, 0, 1, 'side', 'corner'),
      // long rail z = +hz (inward normal -z)
      cushion(-hx + a, hz, -s, hz, 0, -1, 'corner', 'side'),
      cushion(s, hz, hx - a, hz, 0, -1, 'side', 'corner'),
      // short rail x = -hx (inward normal +x)
      cushion(-hx, -hz + a, -hx, hz - a, 1, 0, 'corner', 'corner'),
      // short rail x = +hx (inward normal -x)
      cushion(hx, -hz + a, hx, hz - a, -1, 0, 'corner', 'corner')
    ];

    // Collision segments: nose + both pocket facings of every cushion (18 total),
    // plus the 12 rounded tip points.
    var segments = [], tips = [];
    cushions.forEach(function (c, i) {
      segments.push({ ax: c.a.x, az: c.a.z, bx: c.b.x, bz: c.b.z, kind: 'nose', cushion: i });
      segments.push({ ax: c.backA.x, az: c.backA.z, bx: c.a.x, bz: c.a.z, kind: 'jaw', cushion: i });
      segments.push({ ax: c.b.x, az: c.b.z, bx: c.backB.x, bz: c.backB.z, kind: 'jaw', cushion: i });
      tips.push({ x: c.a.x, z: c.a.z, cushion: i }, { x: c.b.x, z: c.b.z, cushion: i });
    });

    return { pockets: pockets, cushions: cushions, segments: segments, tips: tips };
  }

  // Rack: 15 balls, apex at the foot spot pointing at the head (-x) end. Same order as the original.
  function rackLayout() {
    var types = ['red', 'yellow', 'red', 'yellow', 'eight', 'red', 'yellow', 'red', 'yellow', 'red',
                 'yellow', 'red', 'yellow', 'red', 'yellow'];
    var gap = 2 * R + 0.0004, out = [], k = 0, nr = 0, ny = 0;
    for (var row = 0; row < 5; row++) {
      for (var col = 0; col <= row; col++) {
        var type = types[k++];
        var number = type === 'eight' ? 8 : (type === 'red' ? ++nr : ++ny);
        out.push({
          type: type, number: number,
          x: CFG.RACK_APEX_X + row * gap * Math.sqrt(3) / 2,
          z: (col - row / 2) * gap
        });
      }
    }
    return out;
  }

  CFG.buildGeometry = buildGeometry;   // recompute after tuning numbers
  CFG.rackLayout = rackLayout;
  CFG.geometry = buildGeometry();

  DC.CFG = CFG;
  if (typeof module !== 'undefined' && module.exports) module.exports = CFG;
})(typeof window !== 'undefined' ? window : globalThis);
