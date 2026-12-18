/* Dual Cue 8 Ball — progression: points, leaderboard, shop and cosmetics.
 * Saved in localStorage. Loaded BEFORE the table/balls/cue are built, so equipped items apply at startup
 * (equipping in the shop reloads the page).
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {}), CFG = DC.CFG;
  var KEY = 'dc8.meta.v1';

  var LEVELS = [
    { id: 'beginner', name: 'Beginner', mult: 0.5 }, { id: 'easy', name: 'Easy', mult: 0.75 }, { id: 'normal', name: 'Normal', mult: 1 },
    { id: 'hard', name: 'Hard', mult: 1.5 }, { id: 'expert', name: 'Expert', mult: 2.2 }, { id: 'master', name: 'Master', mult: 3.2 },
    { id: 'legend', name: 'Legend', mult: 4.5 }
  ];

  var SHOP = {
    cue: [   // stats 1-10: power (max shot speed), accuracy (steadier aim, longer guide), spin (more english); wins = needed to unlock
      { id: 'classic', name: 'House classic', price: 0, wins: 0, power: 5, acc: 5, spin: 5, skin: {} },
      { id: 'ebony', name: 'Ebony & silver', price: 300, wins: 1, power: 6, acc: 5, spin: 5, skin: { butt: '#0a0a0c', wrap: '#2a2a2e', shaft: '#e3cfa6', acc: '#cfd3da', ring: '#e8e8ee' } },
      { id: 'cherry', name: 'Cherry burst', price: 600, wins: 3, power: 6, acc: 6, spin: 6, skin: { butt: '#5a0c10', wrap: '#120708', shaft: '#e6c38c', acc: '#ff3b47' } },
      { id: 'ocean', name: 'Deep ocean', price: 1000, wins: 5, power: 7, acc: 7, spin: 6, skin: { butt: '#06223f', wrap: '#0c1622', shaft: '#d9c7a4', acc: '#2fa6ff', ring: '#9fd6ff' } },
      { id: 'carbon', name: 'Carbon pro', price: 1800, wins: 10, power: 8, acc: 7, spin: 8, skin: { butt: '#151618', wrap: '#2c2d30', shaft: '#1c1d20', acc: '#ff8a00', ring: '#ff8a00', grain: false } },
      { id: 'gold', name: 'Gold rush', price: 3000, wins: 15, power: 8, acc: 9, spin: 8, skin: { butt: '#2a1a05', wrap: '#3a2a10', shaft: '#f0d9a0', acc: '#ffcc33', ring: '#ffd75e' } },
      { id: 'obsidian', name: 'Obsidian', price: 5000, wins: 25, power: 9, acc: 9, spin: 9, skin: { butt: '#050507', wrap: '#101014', shaft: '#2a2630', acc: '#b06cff', ring: '#d9b8ff', grain: false } },
      { id: 'legend', name: 'Legend', price: 8000, wins: 40, power: 10, acc: 10, spin: 10, skin: { butt: '#f2efe8', wrap: '#7a0c14', shaft: '#f7ecd6', acc: '#d4141f', ring: '#ffd75e' } }
    ],
    cloth: [
      { id: 'green', name: 'Tournament green', price: 0, color: 0x0f6b4a },
      { id: 'blue', name: 'Tour blue', price: 300, color: 0x0d4f8a },
      { id: 'red', name: 'Casino red', price: 500, color: 0x7a1219 },
      { id: 'grey', name: 'Steel grey', price: 600, color: 0x4a5058 },
      { id: 'purple', name: 'Royal purple', price: 900, color: 0x4b2470 },
      { id: 'black', name: 'Midnight', price: 1500, color: 0x17181c }
    ],
    balls: [
      { id: 'classic', name: 'Reds & yellows', price: 0, red: 0xb3121f, yellow: 0xf0b90a, style: 'solid' },
      { id: 'stripes', name: 'Pub stripes', price: 400, red: 0xb3121f, yellow: 0xf0b90a, style: 'stripe' },
      { id: 'royal', name: 'Royal blue & gold', price: 700, red: 0x1d3f9e, yellow: 0xd9a514, style: 'solid' },
      { id: 'neon', name: 'Neon night', price: 1000, red: 0xff1e8c, yellow: 0x19e6d2, style: 'solid' },
      { id: 'jade', name: 'Jade & amber', price: 1300, red: 0x0e8a5f, yellow: 0xe07a12, style: 'stripe' },
      { id: 'ivory', name: 'Ivory & onyx', price: 2000, red: 0x2a2a30, yellow: 0xe9e2cc, style: 'stripe' }
    ]
  };

  var st = { points: 0, owned: { cue: ['classic'], cloth: ['green'], balls: ['classic'] }, equip: { cue: 'classic', cloth: 'green', balls: 'classic' }, board: [], games: 0, wins: 0 };
  try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) for (var k in s) st[k] = s[k]; } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
  function find(cat, id) { var l = SHOP[cat]; for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return l[0]; }
  function level(id) { for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return LEVELS[i]; return LEVELS[2]; }

  // ---- apply equipped cosmetics (before anything is built)
  var cloth = find('cloth', st.equip.cloth), balls = find('balls', st.equip.balls), cue = find('cue', st.equip.cue);
  CFG.COLORS.felt = cloth.color; CFG.COLORS.red = balls.red; CFG.COLORS.yellow = balls.yellow;
  DC.SKIN = { cue: cue.skin, ballStyle: balls.style };

  /* Points for a finished game.
   * Win: 100 x level multiplier, + speed bonus (faster than 4 min) + accuracy bonus (fewer than 30 shots).
   * Loss: 10 for playing. Online win counts as Normal. */
  function score(o) {
    var L = level(o.level), m = o.online ? 1 : L.mult;
    if (!o.won) return { total: 10, parts: [['Played', 10]] };
    var base = Math.round(100 * m), speed = Math.round(Math.max(0, 240 - o.time) * 0.8 * m), acc = Math.round(Math.max(0, 30 - o.shots) * 8 * m);
    return { total: base + speed + acc, parts: [['Win', base], ['Speed', speed], ['Accuracy', acc]] };
  }

  DC.Meta = {
    LEVELS: LEVELS, SHOP: SHOP, level: level,
    get points() { return st.points; },
    state: function () { return st; },
    /* o: { won, time (s), shots, level, online, name } -> { earned, parts, rank } */
    finish: function (o) {
      var sc = score(o); st.points += sc.total; st.games++; if (o.won) st.wins++;
      var rank = null;
      if (o.won) {
        var e = { name: o.name || 'You', time: Math.round(o.time), shots: o.shots, level: o.online ? 'online' : o.level, points: sc.total, date: Date.now() };
        st.board.push(e); st.board.sort(function (a, b) { return a.time - b.time || a.shots - b.shots; });
        if (st.board.length > 200) st.board.length = 200;
        var same = st.board.filter(function (x) { return x.level === e.level; }); rank = same.indexOf(e) + 1;
      }
      save();
      return { earned: sc.total, parts: sc.parts, rank: rank };
    },
    /* rows for one level ('all' for every level), sorted by 'time' or 'shots' */
    board: function (lvl, by) {
      var rows = st.board.filter(function (x) { return lvl === 'all' || x.level === lvl; }).slice();
      rows.sort(by === 'shots' ? function (a, b) { return a.shots - b.shots || a.time - b.time; } : function (a, b) { return a.time - b.time || a.shots - b.shots; });
      return rows.slice(0, 10);
    },
    owns: function (cat, id) { return st.owned[cat].indexOf(id) >= 0; },
    equipped: function (cat) { return st.equip[cat]; },
    buy: function (cat, id) {
      var it = find(cat, id); if (this.owns(cat, id)) return true;
      if (st.points < it.price || (it.wins && st.wins < it.wins)) return false;
      st.points -= it.price; st.owned[cat].push(id); save(); return true;
    },
    equip: function (cat, id) { if (!this.owns(cat, id)) return false; st.equip[cat] = id; save(); return true; },
    find: find,
    get wins() { return st.wins; },
    /* gameplay effect of the equipped cue */
    cueStats: function () {
      var c = find('cue', st.equip.cue);
      return { name: c.name, power: 0.9 + 0.02 * c.power, spin: 0.8 + 0.04 * c.spin, jitter: (10 - c.acc) * 0.0011, guide: 0.55 + 0.09 * c.acc, raw: c };
    }
  };
})();
