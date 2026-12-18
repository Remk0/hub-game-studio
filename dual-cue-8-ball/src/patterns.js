/* Dual Cue 8 Ball — table cloth patterns, drawn on a 2D canvas in metres.
 * DC.Patterns.draw(ctx, w, h, ppm, item): paints item.pattern over a canvas of w x h pixels at ppm pixels per metre,
 * centred on the table centre. Used for the cloth texture (table.js) and the shop swatches (ui.js).
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {}), TAU = Math.PI * 2;
  function rng(s) { return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
  function col(n, a) { return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function range(h, step, off) { var a = [], v = Math.floor(-h / step) * step - step + (off || 0); for (; v <= h + step; v += step) a.push(v); return a; }

  var P = {
    pinstripe: function (c, hw, hh, it) {
      range(hh, 0.04).forEach(function (z) { c.fillStyle = col(it.alt, 0.5); c.fillRect(-hw, z - 0.0008, 2 * hw, 0.0016); });
      range(hh, 0.04, 0.02).forEach(function (z) { c.fillStyle = col(it.alt, 0.16); c.fillRect(-hw, z - 0.0004, 2 * hw, 0.0008); });
    },
    check: function (c, hw, hh, it) {
      var S = 0.1;
      range(hw, S).forEach(function (x) { range(hh, S).forEach(function (z) {
        if ((Math.round(x / S) + Math.round(z / S)) & 1) { c.fillStyle = col(it.alt, 0.28); c.fillRect(x, z, S, S); }
      }); });
      c.fillStyle = col(it.alt2, 0.35);
      range(hw, S).forEach(function (x) { c.fillRect(x - 0.001, -hh, 0.002, 2 * hh); });
      range(hh, S).forEach(function (z) { c.fillRect(-hw, z - 0.001, 2 * hw, 0.002); });
    },
    argyle: function (c, hw, hh, it) {
      var W = 0.16, H = 0.24, i;
      range(hw, W).forEach(function (x) { range(hh, H).forEach(function (z) {
        c.fillStyle = col(it.alt, 0.45); c.beginPath(); c.moveTo(x, z - H / 2); c.lineTo(x + W / 2, z); c.lineTo(x, z + H / 2); c.lineTo(x - W / 2, z); c.closePath(); c.fill();
      }); });
      c.strokeStyle = col(it.alt2, 0.6); c.lineWidth = 0.0022; c.setLineDash([0.011, 0.007]);
      var t = hh / H + 2, n = Math.ceil(hw / W + t) + 2;
      for (i = -n; i <= n; i++) [1, -1].forEach(function (s) {
        var x0 = (i + 0.5) * W; c.beginPath(); c.moveTo(x0 - t * W, -s * t * H); c.lineTo(x0 + t * W, s * t * H); c.stroke();
      });
      c.setLineDash([]);
    },
    hex: function (c, hw, hh, it) {
      var R = 0.034, dx = 1.5 * R, dz = Math.sqrt(3) * R, i, j;
      for (i = Math.floor(-hw / dx) - 1; i * dx < hw + dx; i++) for (j = Math.floor(-hh / dz) - 1; j * dz < hh + dz; j++) {
        var x = i * dx, z = j * dz + ((i & 1) ? dz / 2 : 0);
        c.beginPath(); for (var k = 0; k < 6; k++) c[k ? 'lineTo' : 'moveTo'](x + R * 0.94 * Math.cos(k * TAU / 6), z + R * 0.94 * Math.sin(k * TAU / 6)); c.closePath();
        var g = c.createRadialGradient(x, z - R * 0.3, 0, x, z, R);
        g.addColorStop(0, col(it.alt, 0.32)); g.addColorStop(1, col(it.alt, 0.08));
        c.fillStyle = g; c.fill(); c.strokeStyle = col(it.alt2, 0.55); c.lineWidth = 0.003; c.stroke();
      }
    },
    tartan: function (c, hw, hh, it) {
      var set = [[0, 0.06, it.alt, 0.42], [0.075, 0.012, it.alt3, 0.5], [0.1, 0.035, it.alt2, 0.4], [0.15, 0.004, it.alt3, 0.6], [0.19, 0.06, it.alt, 0.3], [0.265, 0.008, 0xffffff, 0.25]];
      var Pd = 0.3;
      range(hh, Pd).forEach(function (z0) { set.forEach(function (s) { c.fillStyle = col(s[2], s[3] * 0.8); c.fillRect(-hw, z0 + s[0], 2 * hw, s[1]); }); });
      range(hw, Pd).forEach(function (x0) { set.forEach(function (s) { c.fillStyle = col(s[2], s[3] * 0.8); c.fillRect(x0 + s[0], -hh, s[1], 2 * hh); }); });
      c.strokeStyle = 'rgba(0,0,0,0.08)'; c.lineWidth = 0.001;   // twill
      for (var x = -hw - hh; x < hw + hh; x += 0.004) { c.beginPath(); c.moveTo(x, -hh); c.lineTo(x + 2 * hh, hh); c.stroke(); }
    },
    delft: function (c, hw, hh, it) {
      var S = 0.13;
      range(hw, S).forEach(function (x0) { range(hh, S).forEach(function (z0) {
        var x = x0 + S / 2, z = z0 + S / 2, k;
        c.fillStyle = col(it.alt, 0.07); c.fillRect(x0 + 0.002, z0 + 0.002, S - 0.004, S - 0.004);
        c.fillStyle = col(it.alt, 0.5); c.strokeStyle = col(it.alt, 0.55); c.lineWidth = 0.0018;
        for (k = 0; k < 8; k++) {   // rosette
          c.save(); c.translate(x, z); c.rotate(k * TAU / 8);
          c.beginPath(); c.ellipse(0, -0.019, 0.006, 0.016, 0, 0, TAU); c.globalAlpha = k & 1 ? 0.55 : 1; c.fill(); c.restore();
        }
        c.beginPath(); c.arc(x, z, 0.032, 0, TAU); c.stroke();
        c.fillStyle = col(it.alt2, 0.6); c.beginPath(); c.arc(x, z, 0.005, 0, TAU); c.fill();
        for (k = 0; k < 4; k++) {   // ox-head corner ornaments
          var cx = x0 + (k & 1 ? S : 0), cz = z0 + (k & 2 ? S : 0), a0 = Math.atan2(z - cz, x - cx);
          c.save(); c.translate(cx, cz); c.rotate(a0);
          c.beginPath(); c.moveTo(0.004, 0); c.quadraticCurveTo(0.018, -0.012, 0.024, 0); c.quadraticCurveTo(0.018, 0.012, 0.004, 0); c.fillStyle = col(it.alt, 0.55); c.fill();
          c.beginPath(); c.arc(0.013, -0.009, 0.004, 0.5, 4.2); c.stroke(); c.beginPath(); c.arc(0.013, 0.009, 0.004, -4.2, -0.5); c.stroke();
          c.restore();
        }
        c.fillStyle = col(it.alt2, 0.5); c.fillRect(x0 - 0.0012, z0, 0.0024, S); c.fillRect(x0, z0 - 0.0012, S, 0.0024);   // grout
      }); });
    },
    flames: function (c, hw, hh, it, r) {
      [-1, 1].forEach(function (side) {
        [[it.alt, 0.62, 0.9, 1], [0xff7a10, 0.55, 0.62, 0.75], [it.alt2, 0.6, 0.38, 0.5]].forEach(function (L, li) {
          var end = side * hw, n = Math.ceil(2 * hh / 0.09);
          for (var i = 0; i <= n; i++) {
            var z = -hh + i * (2 * hh / n) + (r() - 0.5) * 0.03, w = 0.05 * L[3] + r() * 0.02, len = (0.35 + r() * 0.45) * L[2], tipZ = z + (r() - 0.5) * 0.12;
            var tx = end - side * len, g = c.createLinearGradient(end, 0, tx, 0);
            g.addColorStop(0, col(L[0], L[1])); g.addColorStop(0.7, col(L[0], L[1] * 0.8)); g.addColorStop(1, col(L[0], 0));
            c.beginPath(); c.moveTo(end, z - w);
            c.bezierCurveTo(end - side * len * 0.4, z - w * 1.3, end - side * len * 0.7, tipZ - w * 0.2, tx, tipZ);
            c.bezierCurveTo(end - side * len * 0.6, tipZ + w * 0.5, end - side * len * 0.3, z + w * 1.4, end, z + w);
            c.closePath(); c.fillStyle = g; c.fill();
            if (li === 0) { c.strokeStyle = col(it.alt2, 0.35); c.lineWidth = 0.0025; c.stroke(); }
          }
        });
      });
    },
    stars: function (c, hw, hh, it, r) {
      var i, g;
      for (i = 0; i < 9; i++) {   // nebulae
        var x = (r() * 2 - 1) * hw, z = (r() * 2 - 1) * hh, rad = 0.2 + r() * 0.5;
        g = c.createRadialGradient(x, z, 0, x, z, rad); g.addColorStop(0, col(i & 1 ? it.alt : it.alt2, 0.28)); g.addColorStop(1, col(i & 1 ? it.alt : it.alt2, 0));
        c.fillStyle = g; c.fillRect(x - rad, z - rad, 2 * rad, 2 * rad);
      }
      var pts = [];
      for (i = 0; i < 1100; i++) {
        var sx = (r() * 2 - 1) * hw, sz = (r() * 2 - 1) * hh, sr = 0.0005 + r() * r() * 0.0025;
        c.fillStyle = 'rgba(255,250,235,' + (0.35 + r() * 0.6) + ')'; c.beginPath(); c.arc(sx, sz, sr, 0, TAU); c.fill();
        if (sr > 0.0019) {
          pts.push([sx, sz]); c.strokeStyle = 'rgba(255,250,235,0.5)'; c.lineWidth = 0.0006;
          c.beginPath(); c.moveTo(sx - sr * 5, sz); c.lineTo(sx + sr * 5, sz); c.moveTo(sx, sz - sr * 5); c.lineTo(sx, sz + sr * 5); c.stroke();
        }
      }
      c.strokeStyle = 'rgba(200,220,255,0.22)'; c.lineWidth = 0.001;   // constellations
      pts.forEach(function (p) { var b = null, bd = 0.3; pts.forEach(function (q) { var d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (q !== p && d < bd) { bd = d; b = q; } }); if (b) { c.beginPath(); c.moveTo(p[0], p[1]); c.lineTo(b[0], b[1]); c.stroke(); } });
    },
    damask: function (c, hw, hh, it) {
      var W = 0.22, H = 0.3;
      function motif(x, z) {
        c.save(); c.translate(x, z); c.fillStyle = col(it.alt, 0.42); c.strokeStyle = col(it.alt, 0.5); c.lineWidth = 0.004; c.lineCap = 'round';
        c.beginPath(); c.moveTo(0, -0.11); c.lineTo(0, 0.1); c.stroke();
        c.beginPath(); c.ellipse(0, -0.12, 0.012, 0.022, 0, 0, TAU); c.fill();
        c.beginPath(); c.moveTo(0, 0.09); c.lineTo(0.02, 0.12); c.lineTo(0, 0.14); c.lineTo(-0.02, 0.12); c.closePath(); c.fill();
        [1, -1].forEach(function (s) {
          c.beginPath(); c.moveTo(0, 0.08); c.bezierCurveTo(s * 0.09, 0.1, s * 0.11, -0.02, s * 0.055, -0.04); c.stroke();
          c.beginPath(); c.arc(s * 0.066, -0.028, 0.014, 0, TAU); c.stroke();
          c.beginPath(); c.moveTo(0, -0.03); c.bezierCurveTo(s * 0.05, -0.05, s * 0.065, -0.1, s * 0.025, -0.115); c.stroke();
          c.save(); c.translate(s * 0.06, 0.045); c.rotate(s * 0.7); c.beginPath(); c.ellipse(0, 0, 0.03, 0.011, 0, 0, TAU); c.fill(); c.restore();
          c.save(); c.translate(s * 0.035, -0.075); c.rotate(-s * 0.9); c.beginPath(); c.ellipse(0, 0, 0.02, 0.008, 0, 0, TAU); c.fill(); c.restore();
          c.beginPath(); c.arc(s * 0.1, 0.06, 0.005, 0, TAU); c.fill();
        });
        c.beginPath(); c.moveTo(0, -0.01); c.lineTo(0.018, 0.015); c.lineTo(0, 0.04); c.lineTo(-0.018, 0.015); c.closePath(); c.fill();
        c.restore();
      }
      range(hw, W).forEach(function (x, i) { range(hh, H).forEach(function (z) { motif(x, z + ((Math.round(x / W) & 1) ? H / 2 : 0)); }); });
    },
    scales: function (c, hw, hh, it) {
      var R = 0.032, dz = R * 0.62;
      for (var z = -hh - R; z < hh + R; z += dz) {
        var row = Math.round(z / dz);
        for (var x = -hw - R + ((row & 1) ? R : 0); x < hw + R; x += 2 * R) {
          var g = c.createLinearGradient(x, z - R, x, z + R);
          g.addColorStop(0, col(it.alt2, 0.55)); g.addColorStop(0.55, col(it.alt, 0.22)); g.addColorStop(1, col(it.alt, 0.42));
          c.beginPath(); c.arc(x, z, R * 0.98, 0, Math.PI); c.closePath(); c.fillStyle = g; c.fill();
          c.strokeStyle = col(it.alt, 0.5); c.lineWidth = 0.0016; c.beginPath(); c.arc(x, z, R * 0.98, 0.1, Math.PI - 0.1); c.stroke();
        }
      }
    },
    marble: function (c, hw, hh, it, r, ppm) {
      var i, g;
      for (i = 0; i < 14; i++) {   // cloudy patches
        var x = (r() * 2 - 1) * hw, z = (r() * 2 - 1) * hh, rad = 0.15 + r() * 0.4;
        g = c.createRadialGradient(x, z, 0, x, z, rad); g.addColorStop(0, col(it.alt2, 0.12)); g.addColorStop(1, col(it.alt2, 0));
        c.fillStyle = g; c.fillRect(x - rad, z - rad, 2 * rad, 2 * rad);
      }
      function vein(x, z, a, len, w, depth) {
        var pts = [[x, z]];
        for (var s = 0; s < len; s += 0.012) { a += (r() - 0.5) * 0.45; x += Math.cos(a) * 0.012; z += Math.sin(a) * 0.012; pts.push([x, z]);
          if (depth < 2 && r() < 0.012) vein(x, z, a + (r() < 0.5 ? 1 : -1) * (0.5 + r()), len * (0.2 + r() * 0.3), w * 0.55, depth + 1); }
        [[w * 5, 0.1, 0.004], [w, 0.75, 0]].forEach(function (L) {
          c.save(); if (L[2]) c.filter = 'blur(' + Math.max(1, L[2] * ppm) + 'px)';
          c.strokeStyle = col(it.alt, L[1]); c.lineWidth = L[0]; c.lineJoin = 'round'; c.beginPath();
          pts.forEach(function (p, k) { c[k ? 'lineTo' : 'moveTo'](p[0], p[1]); }); c.stroke(); c.restore();
        });
      }
      for (i = 0; i < 9; i++) vein((r() * 2 - 1) * hw, (r() * 2 - 1) * hh, r() * TAU, 1 + r() * 2, 0.0025 + r() * 0.002, 0);
    }
  };

  DC.Patterns = {
    list: Object.keys(P),
    draw: function (ctx, w, h, ppm, it) {
      var f = it && P[it.pattern]; if (!f) return;
      ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(ppm, ppm);
      f(ctx, w / 2 / ppm, h / 2 / ppm, it, rng(it.seed || 1234), ppm);
      ctx.restore();
    }
  };
})();
