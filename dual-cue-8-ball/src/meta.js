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

  /* Wood figures for cue butts (drawn by table.js): straight, ray (oak flecks), birdseye, zebra, wavy, curly (flame), burl, snake.
   * Every item can need: wins (total wins), beat (a win on that difficulty or harder), price (points). */
  function W(type, dark, light) { return { type: type, dark: dark, light: light }; }
  var SHOP = {
    cue: [   // stats 1-10: power (max shot speed), accuracy (steadier aim, longer guide), handling (faster charge, shoot sooner while your ball still rolls), spin (more english)
      { id: 'classic', name: 'House maple', price: 0, wins: 0, power: 1, acc: 1, handling: 1, spin: 1, skin: {} },
      { id: 'ash', name: 'Pub ash', price: 400, wins: 1, power: 2, acc: 1, handling: 2, spin: 1, skin: { butt: '#c9a874', wrap: '#2b2118', acc: '#3a6b35', wood: W('straight', 'rgba(90,60,25,.6)', 'rgba(255,240,200,.25)') } },
      { id: 'oak', name: 'Dutch oak', price: 750, wins: 2, power: 2, acc: 2, handling: 1, spin: 2, skin: { butt: '#a7814f', wrap: '#1e2a44', acc: '#ff7a00', ring: '#d9dadc', wood: W('ray', 'rgba(70,45,20,.55)', 'rgba(255,235,190,.45)') } },
      { id: 'walnut', name: 'Black walnut', price: 1200, wins: 4, power: 3, acc: 2, handling: 2, spin: 3, skin: { butt: '#4a2f1d', wrap: '#14110e', acc: '#d8b26a', wood: W('wavy', 'rgba(20,10,4,.6)', 'rgba(160,110,60,.3)') } },
      { id: 'ebony', name: 'Ebony & silver', price: 1800, wins: 6, power: 3, acc: 3, handling: 3, spin: 3, skin: { butt: '#0a0a0c', wrap: '#2a2a2e', shaft: '#e3cfa6', acc: '#cfd3da', ring: '#e8e8ee', wood: W('straight', 'rgba(0,0,0,.7)', 'rgba(90,80,70,.25)') } },
      { id: 'cherry', name: 'Cherry burst', price: 2500, wins: 8, power: 3, acc: 4, handling: 4, spin: 4, skin: { butt: '#6a1a12', wrap: '#120708', shaft: '#e6c38c', acc: '#ff3b47', wood: W('curly', 'rgba(40,5,5,.5)', 'rgba(255,140,110,.25)') } },
      { id: 'birdseye', name: 'Birdseye maple', price: 3500, wins: 10, power: 4, acc: 5, handling: 4, spin: 3, skin: { butt: '#e0bf86', wrap: '#3a1e12', acc: '#7a2a14', wood: W('birdseye', 'rgba(110,70,30,.75)', 'rgba(255,245,215,.4)') } },
      { id: 'zebra', name: 'Zebrawood', price: 5000, wins: 13, power: 5, acc: 3, handling: 5, spin: 4, skin: { butt: '#d8bf8c', wrap: '#101010', acc: '#f2f2f2', wood: W('zebra', 'rgba(45,28,12,.85)', 'rgba(255,240,200,.2)') } },
      { id: 'padauk', name: 'Padauk', price: 6500, wins: 16, power: 5, acc: 4, handling: 4, spin: 5, skin: { butt: '#b4401a', wrap: '#1a0c06', acc: '#ffd27a', wood: W('straight', 'rgba(80,15,5,.6)', 'rgba(255,170,110,.3)') } },
      { id: 'wenge', name: 'Wenge', price: 8500, wins: 20, beat: 'hard', power: 6, acc: 4, handling: 5, spin: 5, skin: { butt: '#3b2a20', wrap: '#0b0908', acc: '#c9a25b', ring: '#c9a25b', wood: W('straight', 'rgba(5,3,2,.8)', 'rgba(190,160,120,.4)') } },
      { id: 'bocote', name: 'Bocote', price: 11000, wins: 25, power: 5, acc: 6, handling: 6, spin: 5, skin: { butt: '#b98a4a', wrap: '#1c140c', acc: '#2fb5a0', wood: W('wavy', 'rgba(30,18,8,.85)', 'rgba(255,220,160,.25)') } },
      { id: 'ocean', name: 'Deep ocean flame', price: 14000, wins: 30, power: 6, acc: 7, handling: 6, spin: 6, skin: { butt: '#0b3a6a', wrap: '#0c1622', shaft: '#d9c7a4', acc: '#2fa6ff', ring: '#9fd6ff', wood: W('curly', 'rgba(0,10,30,.55)', 'rgba(120,200,255,.35)') } },
      { id: 'cocobolo', name: 'Cocobolo', price: 18000, wins: 36, beat: 'expert', power: 7, acc: 6, handling: 7, spin: 8, skin: { butt: '#8a3a1c', wrap: '#140806', acc: '#ffb347', ring: '#e7c27a', wood: W('wavy', 'rgba(25,6,2,.8)', 'rgba(255,170,90,.3)') } },
      { id: 'carbon', name: 'Carbon pro', price: 23000, wins: 42, power: 8, acc: 6, handling: 8, spin: 7, skin: { butt: '#151618', wrap: '#2c2d30', shaft: '#1c1d20', acc: '#ff8a00', ring: '#ff8a00', grain: false } },
      { id: 'amboyna', name: 'Amboyna burl', price: 29000, wins: 50, power: 7, acc: 8, handling: 7, spin: 8, skin: { butt: '#a5552a', wrap: '#1a0a05', acc: '#ffd75e', ring: '#ffd75e', wood: W('burl', 'rgba(40,10,2,.75)', 'rgba(255,190,120,.35)') } },
      { id: 'snakewood', name: 'Snakewood', price: 36000, wins: 60, beat: 'master', power: 9, acc: 7, handling: 8, spin: 8, skin: { butt: '#9a5a2c', wrap: '#0e0805', acc: '#e8d3a0', ring: '#e8d3a0', wood: W('snake', 'rgba(25,10,3,.9)', 'rgba(230,180,120,.35)') } },
      { id: 'gold', name: 'Gold rush', price: 45000, wins: 70, power: 8, acc: 9, handling: 8, spin: 8, skin: { butt: '#2a1a05', wrap: '#3a2a10', shaft: '#f0d9a0', acc: '#ffcc33', ring: '#ffd75e', wood: W('burl', 'rgba(0,0,0,.6)', 'rgba(255,210,90,.3)') } },
      { id: 'obsidian', name: 'Obsidian', price: 56000, wins: 85, power: 9, acc: 9, handling: 9, spin: 8, skin: { butt: '#050507', wrap: '#101014', shaft: '#2a2630', acc: '#b06cff', ring: '#d9b8ff', grain: false } },
      { id: 'legend', name: 'Legend', price: 75000, wins: 100, beat: 'legend', power: 10, acc: 10, handling: 10, spin: 10, skin: { butt: '#f2efe8', wrap: '#7a0c14', shaft: '#f7ecd6', acc: '#d4141f', ring: '#ffd75e', wood: W('curly', 'rgba(150,120,80,.3)', 'rgba(255,255,255,.4)') } }
    ],
    cloth: [   // plain colours first, then patterns: the more detailed the pattern, the higher the price
      { id: 'green', name: 'Tournament green', price: 0, color: 0x0f6b4a },
      { id: 'blue', name: 'Tour blue', price: 500, wins: 1, color: 0x0d4f8a },
      { id: 'red', name: 'Casino red', price: 800, wins: 2, color: 0x7a1219 },
      { id: 'grey', name: 'Steel grey', price: 1000, wins: 3, color: 0x4a5058 },
      { id: 'purple', name: 'Royal purple', price: 1300, wins: 4, color: 0x4b2470 },
      { id: 'black', name: 'Midnight', price: 2000, wins: 6, color: 0x17181c },
      { id: 'pinstripe', name: 'Gangster pinstripe', price: 3000, wins: 8, color: 0x23262c, pattern: 'pinstripe', alt: 0xd8d8d0 },
      { id: 'check', name: 'Pub check', price: 4000, wins: 10, color: 0x135c3c, pattern: 'check', alt: 0x04190f, alt2: 0xd9c27a },
      { id: 'argyle', name: 'Argyle', price: 5500, wins: 13, color: 0x2a3d6b, pattern: 'argyle', alt: 0x152342, alt2: 0xe9dcc0 },
      { id: 'hex', name: 'Honeycomb', price: 7500, wins: 16, color: 0x6b4a0e, pattern: 'hex', alt: 0xf0b434, alt2: 0x2b1c04 },
      { id: 'tartan', name: 'Highland tartan', price: 10000, wins: 20, color: 0x6e1018, pattern: 'tartan', alt: 0x0c2a18, alt2: 0x10204a, alt3: 0xe6c45a },
      { id: 'delft', name: 'Delft blue tiles', price: 13000, wins: 25, beat: 'hard', color: 0x1d4a92, pattern: 'delft', alt: 0xe9eff8, alt2: 0x0b2350 },
      { id: 'flames', name: 'Hot rod flames', price: 17000, wins: 30, color: 0x141416, pattern: 'flames', alt: 0xd42a0c, alt2: 0xffc21a },
      { id: 'stars', name: 'Starry night', price: 22000, wins: 36, color: 0x0b1030, pattern: 'stars', alt: 0x6a3bd0, alt2: 0x1a8ad6 },
      { id: 'damask', name: 'Royal damask', price: 28000, wins: 45, beat: 'expert', color: 0x4a0f1e, pattern: 'damask', alt: 0xc79a3c, alt2: 0x2a0710 },
      { id: 'scales', name: 'Dragon scales', price: 35000, wins: 55, color: 0x0d3b2e, pattern: 'scales', alt: 0x3fd19a, alt2: 0x02140e },
      { id: 'marble', name: 'Black gold marble', price: 48000, wins: 70, beat: 'master', color: 0x101614, pattern: 'marble', alt: 0xe0b85a, alt2: 0xcfd6d2 }
    ],
    balls: [
      { id: 'classic', name: 'Reds & yellows', price: 0, red: 0xb3121f, yellow: 0xf0b90a, style: 'solid' },
      { id: 'stripes', name: 'Pub stripes', price: 600, wins: 2, red: 0xb3121f, yellow: 0xf0b90a, style: 'stripe' },
      { id: 'royal', name: 'Royal blue & gold', price: 1200, wins: 4, red: 0x1d3f9e, yellow: 0xd9a514, style: 'solid' },
      { id: 'neon', name: 'Neon night', price: 2500, wins: 7, red: 0xff1e8c, yellow: 0x19e6d2, style: 'solid' },
      { id: 'oranje', name: 'Oranje vs blauw', price: 3500, wins: 9, red: 0x1c3f94, yellow: 0xff6a00, style: 'stripe' },
      { id: 'jade', name: 'Jade & amber', price: 5000, wins: 12, red: 0x0e8a5f, yellow: 0xe07a12, style: 'stripe' },
      { id: 'ivory', name: 'Ivory & onyx', price: 9000, wins: 20, beat: 'hard', red: 0x2a2a30, yellow: 0xe9e2cc, style: 'stripe' },
      { id: 'metal', name: 'Gold & silver', price: 20000, wins: 35, beat: 'expert', red: 0xb9bec6, yellow: 0xd4a017, style: 'solid' }
    ],
    hat: [   // wearables: shown on the character you play against, and on your own character online
      { id: 'none', name: 'No hat', price: 0, desc: 'Bare head.' },
      { id: 'flatcap', name: 'Flat cap', price: 600, wins: 1, desc: 'Tweed flat cap.' },
      { id: 'party', name: 'Party hat', price: 900, wins: 2, desc: 'Striped cone with a pompom.' },
      { id: 'bowler', name: 'Bowler', price: 1500, wins: 4, desc: 'Black bowler hat.' },
      { id: 'cowboy', name: 'Cowboy hat', price: 2500, wins: 6, desc: 'Wide-brim leather Stetson.' },
      { id: 'propeller', name: 'Propeller cap', price: 4000, wins: 9, desc: 'Beanie with a spinning propeller.' },
      { id: 'viking', name: 'Viking helmet', price: 7000, wins: 14, desc: 'Horned iron helmet.' },
      { id: 'tophat', name: 'Top hat', price: 12000, wins: 22, beat: 'hard', desc: 'Silk top hat with a band.' },
      { id: 'crown', name: "King's Day crown", price: 25000, wins: 35, beat: 'expert', desc: 'Orange crown, gold trim.' }
    ],
    eyes: [
      { id: 'none', name: 'No eyewear', price: 0, desc: 'Nothing on the nose.' },
      { id: 'round', name: 'Round specs', price: 500, wins: 1, desc: 'Thin wire round glasses.' },
      { id: 'aviator', name: 'Aviators', price: 1200, wins: 3, desc: 'Gold aviators, gradient lenses.' },
      { id: 'star', name: 'Star party glasses', price: 2200, wins: 5, desc: 'Pink star-shaped frames.' },
      { id: 'threed', name: '3D glasses', price: 3500, wins: 8, desc: 'Red and blue cinema glasses.' },
      { id: 'monocle', name: 'Monocle', price: 6000, wins: 12, desc: 'Gold monocle on a chain.' },
      { id: 'shades', name: 'Mirror shades', price: 10000, wins: 20, beat: 'hard', desc: 'Wraparound mirror sunglasses.' },
      { id: 'visor', name: 'VR visor', price: 20000, wins: 32, beat: 'expert', desc: 'Glowing cyber visor.' }
    ],
    smoke: [
      { id: 'none', name: 'Nothing', price: 0, desc: 'Clean mouth.' },
      { id: 'cigarillo', name: 'Cigarillo', price: 800, wins: 2, desc: 'Thin cigarillo, faint smoke.' },
      { id: 'cigar', name: 'Cigar', price: 2000, wins: 5, desc: 'Fat cigar with a glowing tip.' },
      { id: 'pipe', name: 'Tobacco pipe', price: 3500, wins: 8, desc: 'Bent briar pipe, smoke wisps.' },
      { id: 'bubble', name: 'Bubble pipe', price: 6000, wins: 12, desc: 'Blows soap bubbles.' },
      { id: 'churchwarden', name: 'Long wizard pipe', price: 11000, wins: 20, beat: 'hard', desc: 'Very long churchwarden pipe.' },
      { id: 'havana', name: 'Golden Havana', price: 22000, wins: 32, beat: 'expert', desc: 'Huge cigar, gold band, smoke rings.' }
    ],
    venue: [   // the room you play in (bar.js)
      { id: 'bar', name: 'The Corner Pocket', price: 0, desc: 'The original bar.', img: 'img/venue_bar.jpg' },
      { id: 'bruin', name: 'Brown café', price: 3000, wins: 4, desc: 'Dutch bruin café: dark panelling, rugs, warm lamps.', img: 'img/venue_bruin.jpg' },
      { id: 'arcade', name: 'Neon arcade', price: 9000, wins: 10, desc: 'Dark room, neon tubes, glowing cabinets.', img: 'img/venue_arcade.jpg' },
      { id: 'casino', name: 'High-roller casino', price: 20000, wins: 20, beat: 'hard', desc: 'Red and gold, chandeliers, velvet.', img: 'img/venue_casino.jpg' },
      { id: 'rooftop', name: 'Rooftop at night', price: 40000, wins: 35, beat: 'expert', desc: 'Open sky, city skyline, string lights.', img: 'img/venue_rooftop.jpg' }
    ],
    cueball: [   // your own cue ball (keeps your colour marker)
      { id: 'classic', name: 'Classic white', price: 0, desc: 'Ivory white with your colour dot.' },
      { id: 'marble', name: 'Marble', price: 1000, wins: 2, desc: 'Polished white marble.' },
      { id: 'smiley', name: 'Smiley', price: 2500, wins: 5, desc: 'A grin that rolls.' },
      { id: 'pixel', name: '8-bit', price: 5000, wins: 9, desc: 'Retro pixel pattern.' },
      { id: 'planet', name: 'Tiny planet', price: 9000, wins: 14, desc: 'Oceans, continents and clouds.' },
      { id: 'chrome', name: 'Chrome', price: 18000, wins: 24, beat: 'hard', desc: 'Mirror chrome.' },
      { id: 'galaxy', name: 'Galaxy', price: 35000, wins: 40, beat: 'expert', desc: 'Swirling stars and nebula.' }
    ],
    frame: [   // table rails, legs and trim
      { id: 'classic', name: 'Mahogany', price: 0, desc: 'The original wood.', sw: 'linear-gradient(90deg,#5a2312,#8a3b1d,#5a2312)' },
      { id: 'oak', name: 'Light oak', price: 1500, wins: 3, desc: 'Pale oak, brass trim.', sw: 'linear-gradient(90deg,#a7814f,#c9a26a,#a7814f)' },
      { id: 'ebony', name: 'Ebony', price: 4000, wins: 7, desc: 'Near-black ebony, silver trim.', sw: 'linear-gradient(90deg,#0d0b0a,#2a2320,#0d0b0a)' },
      { id: 'ivory', name: 'Ivory lacquer', price: 8000, wins: 12, desc: 'Glossy white lacquer, chrome trim.', sw: 'linear-gradient(90deg,#d9d3c4,#f3efe6,#d9d3c4)' },
      { id: 'steel', name: 'Brushed steel', price: 14000, wins: 18, desc: 'Industrial steel, black legs.', sw: 'linear-gradient(90deg,#6b7076,#b9bec4,#6b7076)' },
      { id: 'gold', name: 'Ebony & gold', price: 30000, wins: 30, beat: 'expert', desc: 'Black wood, gold inlay and pocket trim.', sw: 'linear-gradient(90deg,#0d0b0a,#d4a017 48%,#f3d36b 50%,#d4a017 52%,#0d0b0a)' }
    ],
    whack: [   // what happens when your cue dazes the opponent
      { id: 'thud', name: 'Thud', price: 0, desc: 'The standard knock.', icon: 'THUD' },
      { id: 'stars', name: 'Cartoon stars', price: 1500, wins: 3, desc: 'Stars and birdies circle their head.', icon: '★ ★ ★' },
      { id: 'chicken', name: 'Rubber chicken', price: 3500, wins: 6, desc: 'A squeak and a burst of feathers.', icon: 'SQUEAK' },
      { id: 'comic', name: 'BONK! burst', price: 6000, wins: 10, desc: 'Comic-book BONK! with speed lines.', icon: 'BONK!' },
      { id: 'gong', name: 'Gong', price: 11000, wins: 16, desc: 'A deep gong and a shock ring.', icon: 'GONG' },
      { id: 'lightning', name: 'Lightning', price: 25000, wins: 28, beat: 'hard', desc: 'Thunderclap and electric sparks.', icon: 'ZAP' }
    ],
    win: [   // what plays when you win
      { id: 'nod', name: 'Polite nod', price: 0, desc: 'The standard win.', icon: 'GG' },
      { id: 'confetti', name: 'Confetti', price: 1200, wins: 2, desc: 'Confetti cannons over the table.', icon: 'CONFETTI' },
      { id: 'cheer', name: 'Crowd cheer', price: 3000, wins: 5, desc: 'The whole bar cheers and claps.', icon: 'CHEER' },
      { id: 'sulk', name: 'Opponent sulks', price: 6000, wins: 8, desc: 'Your opponent slumps and sulks.', icon: 'SULK' },
      { id: 'fireworks', name: 'Fireworks', price: 9000, wins: 12, desc: 'Fireworks burst above the table.', icon: 'BOOM' },
      { id: 'spotlight', name: 'Golden spotlight', price: 22000, wins: 25, beat: 'hard', desc: 'Lights dim, gold spotlight, trophy shine.', icon: 'GOLD' }
    ],
    opp: [   // opponents to play against (and to appear as online)
      { id: 'bitterbal', name: 'Bitterbal Bob', price: 0, img: 'img/opp_bitterbal.jpg' },
      { id: 'geese', name: 'Meneer G. Ans', price: 800, wins: 2, img: 'img/opp_geese.jpg' },
      { id: 'shark', name: 'The Pool Shark', price: 2000, wins: 6, img: 'img/opp_shark.jpg' },
      { id: 'automaton', name: 'Dubbeltje', price: 4500, wins: 12, beat: 'hard', img: 'img/opp_automaton.jpg' },
      { id: 'sloth', name: 'Slome Sjaak', price: 8000, wins: 20, beat: 'expert', img: 'img/opp_sloth.jpg' }
    ]
  };

  var st = { points: 0, owned: { cue: ['classic'], cloth: ['green'], balls: ['classic'], opp: ['bitterbal'] }, equip: { cue: 'classic', cloth: 'green', balls: 'classic' }, board: [], games: 0, wins: 0, best: -1 };
  try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s) for (var k in s) st[k] = s[k]; } catch (e) {}
  if (!st.owned.opp) st.owned.opp = ['bitterbal'];
  ['venue', 'cueball', 'frame', 'whack', 'win', 'hat', 'eyes', 'smoke'].forEach(function (c) { if (!st.owned[c]) st.owned[c] = [SHOP[c][0].id]; if (!st.equip[c]) st.equip[c] = SHOP[c][0].id; });
  function lvlIdx(id) { for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return i; return -1; }
  if (st.best == null || st.best < 0) st.best = st.board.reduce(function (m, e) { return Math.max(m, lvlIdx(e.level)); }, -1);
  var DEV = /[?&]unlockall\b/.test(location.search);   // testing: everything unlocked and owned (not saved)
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
  function find(cat, id) { var l = SHOP[cat]; for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return l[0]; }
  function level(id) { for (var i = 0; i < LEVELS.length; i++) if (LEVELS[i].id === id) return LEVELS[i]; return LEVELS[2]; }

  // ---- apply equipped cosmetics (before anything is built)
  var cloth = find('cloth', st.equip.cloth), balls = find('balls', st.equip.balls), cue = find('cue', st.equip.cue);
  CFG.CLOTH = cloth; CFG.COLORS.felt = cloth.color; CFG.COLORS.red = balls.red; CFG.COLORS.yellow = balls.yellow;
  DC.SKIN = { cue: cue.skin, ballStyle: balls.style, venue: find('venue', st.equip.venue).id, cueBall: find('cueball', st.equip.cueball).id,
    frame: find('frame', st.equip.frame).id, whack: find('whack', st.equip.whack).id, win: find('win', st.equip.win).id,
    wear: { hat: find('hat', st.equip.hat).id, eyes: find('eyes', st.equip.eyes).id, smoke: find('smoke', st.equip.smoke).id } };
  if (DEV) { var q = location.search.match(/[?&](venue|cueBall|frame|whack|win|hat|eyes|smoke)=([a-z]+)/g); (q || []).forEach(function (m) { var kv = m.slice(1).split('='); if (/^(hat|eyes|smoke)$/.test(kv[0])) DC.SKIN.wear[kv[0]] = kv[1]; else DC.SKIN[kv[0]] = kv[1]; }); }   // test: ?unlockall&venue=arcade

  /* Points for a finished game.
   * Win: 100 x level multiplier, + speed bonus (faster than 4 min) + accuracy bonus (fewer than 30 shots).
   * Loss: 10 for playing. Online win counts as Normal. */
  function score(o) {
    var L = level(o.level), m = o.online ? 1 : L.mult;
    if (!o.won) return { total: 10, parts: [['Played', 10]] };
    var base = Math.round(100 * m), speed = Math.round(Math.max(0, 240 - o.time) * 0.8 * m), acc = Math.round(Math.max(0, 30 - o.shots) * 8 * m);
    return { total: base + speed + acc, parts: [['Win', base], ['Speed', speed], ['Accuracy', acc]] };
  }

  /* Tournament: best of 3 against every character, getting harder up to a Legend boss. */
  var TOUR = [
    { ch: 'bitterbal', name: 'Bitterbal Bob', level: 'easy' },
    { ch: 'geese', name: 'Meneer G. Ans', level: 'normal' },
    { ch: 'shark', name: 'The Pool Shark', level: 'hard' },
    { ch: 'automaton', name: 'Dubbeltje', level: 'expert' },
    { ch: 'sloth', name: 'Slome Sjaak', level: 'legend' }
  ];
  /* Time attack medals (seconds, penalties included) */
  var MEDALS = [['Gold', 90], ['Silver', 150], ['Bronze', 240]];
  function addBoard(e) {
    st.board.push(e); st.board.sort(function (a, b) { return a.time - b.time || a.shots - b.shots; });
    if (st.board.length > 300) st.board.length = 300;
    return st.board.filter(function (x) { return x.level === e.level; }).indexOf(e) + 1;
  }

  DC.Meta = {
    TOUR: TOUR, MEDALS: MEDALS,
    get trophies() { return st.trophies || 0; },
    tour: function () { return st.tour ? { round: st.tour.round, w: st.tour.w, l: st.tour.l, opp: TOUR[st.tour.round], total: TOUR.length } : null; },
    tourStart: function () { st.tour = { round: 0, w: 0, l: 0 }; save(); return this.tour(); },
    /* after a tournament game: -> { state: 'next' | 'nextRound' | 'champion' | 'out', bonus, round, w, l } */
    tourResult: function (won) {
      var t = st.tour; if (!t) return null;
      if (won) t.w++; else t.l++;
      var r = { round: t.round, w: t.w, l: t.l, bonus: 0, state: 'next' };
      if (t.w >= 2) {
        r.bonus = 300 * (t.round + 1);
        if (t.round + 1 >= TOUR.length) { r.state = 'champion'; r.bonus += 5000; st.trophies = (st.trophies || 0) + 1; st.tour = null; }
        else { r.state = 'nextRound'; t.round++; t.w = 0; t.l = 0; }
      } else if (t.l >= 2) { r.state = 'out'; st.tour = null; }
      st.points += r.bonus; save(); return r;
    },
    /* time attack finished: o = { won, time (incl. penalties), shots, name } */
    finishTA: function (o) {
      st.games++;
      if (!o.won) { st.points += 10; save(); return { earned: 10, parts: [['Played', 10]], rank: null, medal: null }; }
      var base = 150, speed = Math.round(Math.max(0, 300 - o.time) * 1.5), medal = null;
      for (var i = 0; i < MEDALS.length; i++) if (o.time <= MEDALS[i][1]) { medal = MEDALS[i][0]; break; }
      var mb = medal === 'Gold' ? 400 : medal === 'Silver' ? 200 : medal === 'Bronze' ? 100 : 0;
      var rank = addBoard({ name: o.name || 'You', time: Math.round(o.time), shots: o.shots, level: 'ta', points: base + speed + mb, date: Date.now() });
      st.points += base + speed + mb; save();
      return { earned: base + speed + mb, parts: [['Cleared', base], ['Speed', speed]].concat(mb ? [[medal, mb]] : []), rank: rank, medal: medal };
    },
    taBest: function () { var b = st.board.filter(function (x) { return x.level === 'ta'; }); return b.length ? b[0].time : null; },
    LEVELS: LEVELS, SHOP: SHOP, level: level,
    get points() { return st.points; },
    state: function () { return st; },
    /* o: { won, time (s), shots, level, online, name } -> { earned, parts, rank } */
    finish: function (o) {
      var sc = score(o); st.points += sc.total; st.games++; if (o.won) st.wins++;
      var rank = null;
      if (o.won) {
        if (!o.online) st.best = Math.max(st.best, lvlIdx(o.level));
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
      var rows = st.board.filter(function (x) { return lvl === 'all' ? x.level !== 'ta' : x.level === lvl; }).slice();
      rows.sort(by === 'shots' ? function (a, b) { return a.shots - b.shots || a.time - b.time; } : function (a, b) { return a.time - b.time || a.shots - b.shots; });
      return rows.slice(0, 10);
    },
    /* "new" = can be bought right now (wins/level met and enough points) and not yet seen in the shop */
    available: function (cat, it) { return !this.owns(cat, it.id) && !this.lockReason(cat, it) && st.points >= it.price; },
    newItems: function (cat) {
      var seen = (st.seen && st.seen[cat]) || [], self = this;
      return SHOP[cat].filter(function (it) { return self.available(cat, it) && seen.indexOf(it.id) < 0; }).map(function (it) { return it.id; });
    },
    newCount: function () { var n = 0; for (var c in SHOP) n += this.newItems(c).length; return n; },
    markSeen: function (cat) {
      st.seen = st.seen || {}; var l = st.seen[cat] = st.seen[cat] || [], self = this;
      SHOP[cat].forEach(function (it) { if (self.available(cat, it) && l.indexOf(it.id) < 0) l.push(it.id); }); save();
    },
    owns: function (cat, id) { return DEV || (cat === 'opp' && id === 'mannequin') || (st.owned[cat] || []).indexOf(id) >= 0; },
    /* '' when the item can be bought, else what is still needed */
    lockReason: function (cat, it) {
      if (this.owns(cat, it.id)) return '';
      var need = [];
      if (it.wins && st.wins < it.wins) need.push(it.wins + (it.wins === 1 ? ' win' : ' wins') + ' (' + st.wins + ' so far)');
      if (it.beat && st.best < lvlIdx(it.beat)) need.push('a win on ' + level(it.beat).name + ' or harder');
      return need.length ? 'Needs ' + need.join(' and ') : '';
    },
    equipped: function (cat) { return st.equip[cat]; },
    buy: function (cat, id) {
      var it = find(cat, id); if (this.owns(cat, id)) return true;
      if (st.points < it.price || this.lockReason(cat, it)) return false;
      st.points -= it.price; st.owned[cat].push(id); save(); return true;
    },
    equip: function (cat, id) { if (!this.owns(cat, id)) return false; st.equip[cat] = id; save(); return true; },
    find: find,
    get wins() { return st.wins; },
    patterns: null,
    /* gameplay effect of the equipped cue */
    cueStats: function () {
      var c = find('cue', st.equip.cue);
      var H = c.handling || 1;
      /* stat 1 = clearly bad, 10 = best:
       *   power    max shot speed  64 % .. 105 % (a 1-power cue barely breaks the rack)
       *   accuracy aim wobble ~±1.5° .. none, aim guide 1.7 m .. 3.1 m long
       *   handling full charge in 2.3 s .. 1.05 s; shoot again while rolling (vs computer) only from handling 2 up
       *   spin     english 38 % .. 110 % */
      return { name: c.name, power: 0.6 + 0.045 * c.power, spin: 0.3 + 0.08 * c.spin, jitter: (10 - c.acc) * 0.0014, guide: 0.15 + 0.085 * c.acc,
        chargeMul: 1.6 - 0.09 * H, rollShoot: H > 1 ? 0.025 * H : 0, raw: c };
    }
  };
})();
