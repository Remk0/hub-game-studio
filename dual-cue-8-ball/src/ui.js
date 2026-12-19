/* Dual Cue 8 Ball — DOM user interface (menus, lobby, HUD, pop-ups). No game logic here. */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  function $(id) { return document.getElementById(id); }
  function show(id, on) { $(id).classList.toggle('hidden', on === false); if (id === 'menu' && on !== false && UI.refreshMenu) UI.refreshMenu(); }
  function hide(id) { $(id).classList.add('hidden'); }

  var settings = { name: '', difficulty: 'normal', quality: (window.matchMedia && matchMedia('(pointer: coarse)').matches) ? 'low' : 'medium', volume: 0.8, opponent: 'bitterbal', character: 'bitterbal' };
  try { var saved = JSON.parse(localStorage.getItem('dc8.settings') || '{}'); for (var k in saved) if (k in settings) settings[k] = saved[k]; } catch (e) {}
  function save() { try { localStorage.setItem('dc8.settings', JSON.stringify(settings)); } catch (e) {} }

  var UI = { $: $, show: show, hide: hide, settings: settings };

  var H = {};
  UI.init = function (h) {
    H = h;
    $('nameInput').value = settings.name; $('difficulty').value = settings.difficulty;
    $('quality').value = settings.quality; $('volume').value = settings.volume;
    function sync() {
      settings.name = $('nameInput').value.trim().slice(0, 14);
      settings.difficulty = $('difficulty').value; settings.opponent = $('opponentSel').value || settings.opponent; settings.character = $('characterSel').value || settings.character; settings.quality = $('quality').value; settings.volume = +$('volume').value;
      save(); if (h.settingsChanged) h.settingsChanged(settings);
    }
    ['nameInput', 'difficulty', 'quality', 'volume', 'opponentSel', 'characterSel'].forEach(function (id) { $(id).addEventListener('change', sync); });
    $('volume').addEventListener('input', sync);
    var map = { btnCpu: 'playCpu', btnOnline: 'online', btnTA: 'timeAttack', btnTour: 'tournament', btnCreate: 'create', btnStart: 'start', btnLobbyBack: 'lobbyBack',
                btnResume: 'resume', btnRestart: 'restart', btnQuit: 'quit', btnAgain: 'again', btnMenu: 'quit' };
    Object.keys(map).forEach(function (id) {
      $(id).addEventListener('click', function () { sync(); if (h.click) h.click(); if (h[map[id]]) h[map[id]](); });
    });
    $('btnJoin').addEventListener('click', function () { sync(); var c = $('codeInput').value.trim().toUpperCase(); if (c && h.join) h.join(c); });
    $('codeInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('btnJoin').click(); e.stopPropagation(); });
    $('nameInput').addEventListener('keydown', function (e) { e.stopPropagation(); });
    $('btnCopy').addEventListener('click', function () {
      var inp = $('linkOut'); inp.select();
      var done = function () { $('btnCopy').textContent = 'Copied'; setTimeout(function () { $('btnCopy').textContent = 'Copy link'; }, 1400); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(inp.value).then(done, function () { document.execCommand('copy'); done(); });
      else { document.execCommand('copy'); done(); }
    });
    // racks: 7 colour slots + the 8
    [0, 1].forEach(function (p) {
      var r = $('rack' + p), html = '';
      for (var i = 0; i < 7; i++) html += '<div class="slot"></div>';
      r.innerHTML = html + '<div class="slot eight">8</div>';
    });
  };

  var charList = [];
  UI.setCharacters = function (list, opp, mine) {
    charList = list;
    ['opponentSel', 'characterSel'].forEach(function (id, k) {
      $(id).innerHTML = list.map(function (c) {
        var own = !DC.Meta || DC.Meta.owns('opp', c.id);
        return '<option value="' + c.id + '"' + (own ? '' : ' disabled') + '>' + c.name + (own ? '' : ' (locked, see shop)') + '</option>';
      }).join('');
      $(id).value = k ? mine : opp;
    });
  };
  UI.refreshChars = function () { UI.setCharacters(charList, $('opponentSel').value, $('characterSel').value); };
  UI.setNames = function (n0, n1, tag0, tag1) {
    $('name0').textContent = n0; $('name1').textContent = n1;
    if (tag0) $('panel0').querySelector('.tag').textContent = tag0;
    if (tag1) $('panel1').querySelector('.tag').textContent = tag1;
  };
  UI.setRack = function (p, count, eightLive) {
    var slots = $('rack' + p).children;
    for (var i = 0; i < 7; i++) slots[i].classList.toggle('on', i < count);
    slots[7].classList.toggle('live', !!eightLive);
  };
  UI.setStatus = function (p, text) { var e = $('status' + p); if (e.textContent !== text) e.textContent = text; };
  UI.pulsePanel = function (p) { var e = $('panel' + p); e.classList.add('pulse'); setTimeout(function () { e.classList.remove('pulse'); }, 260); };
  UI.setDazedPanel = function (p, on) { $('panel' + p).classList.toggle('dazed', !!on); };
  var lastClock = -1;
  UI.setClock = function (sec) {
    sec = Math.max(0, sec | 0); if (sec === lastClock) return; lastClock = sec;
    $('clock').textContent = ((sec / 60) | 0) + ':' + ('0' + (sec % 60)).slice(-2);
  };
  UI.setBanner = function (t) { var e = $('banner'); if (e.textContent !== t) e.textContent = t; };
  UI.setPower = function (r) { $('powerFill').style.height = Math.round(r * 100) + '%'; $('power').classList.toggle('max', r >= 0.999); };
  UI.setSpin = function (x, y) { var d = $('spinDot'); d.style.left = (50 + x * 42) + '%'; d.style.top = (50 - y * 42) + '%'; };
  UI.setWhack = function (s) {
    var w = $('whack'); w.classList.toggle('ready', !!s.ready); w.classList.toggle('off', !!s.off);
    $('whackRing').style.setProperty('--p', Math.max(0, Math.min(1, s.ratio)).toFixed(3));
    var lbl = s.off ? '8 ball: off' : (s.ready ? 'Whack' : Math.ceil(s.left) + ' s');
    if ($('whackLbl').textContent !== lbl) $('whackLbl').textContent = lbl;
  };
  UI.setDaze = function (on) { $('daze').classList.toggle('on', !!on); };
  UI.setNet = function (t) { var e = $('net'); if (e.textContent !== t) e.textContent = t; };
  var hintTimer = 0;
  UI.hint = function (text, ms) {
    var e = $('hints'); e.innerHTML = text; e.style.opacity = text ? 1 : 0;
    clearTimeout(hintTimer); if (ms) hintTimer = setTimeout(function () { e.style.opacity = 0; }, ms);
  };
  UI.popup = function (text, o) {
    o = o || {};
    var e = document.createElement('div'); e.className = 'pop' + (o.size ? ' ' + o.size : ''); e.textContent = text;
    e.style.color = o.color || '#fff';
    e.style.left = (o.x == null ? window.innerWidth / 2 : o.x) + 'px';
    e.style.top = (o.y == null ? window.innerHeight * 0.36 : o.y) + 'px';
    $('popups').appendChild(e);
    setTimeout(function () { e.remove(); }, 1550);
  };
  UI.minimapCtx = function () { return $('minimap').getContext('2d'); };

  UI.lobby = function (s) {
    show('lobbyChoose', s.stage === 'choose'); show('lobbyRoom', s.stage === 'room');
    $('lobbyTitle').textContent = s.title || 'Lobby';
    if (s.stage === 'room') {
      $('linkOut').value = s.link || ''; $('codeOut').textContent = s.code || '';
      $('seat0').textContent = s.seat0 || 'Waiting…'; $('seat1').textContent = s.seat1 || 'Waiting…';
      document.querySelector('.seat.p0').classList.toggle('on', !!s.seat0);
      document.querySelector('.seat.p1').classList.toggle('on', !!s.seat1);
      show('btnStart', !!s.isHost); $('btnStart').disabled = !s.canStart;
    }
    var m = $('lobbyMsg'); m.innerHTML = s.msg || ''; m.classList.toggle('err', !!s.err);
  };
  UI.showWin = function (o) {
    var w = $('win'); w.classList.toggle('won', !!o.won); w.classList.toggle('lost', !o.won);
    $('winKicker').textContent = o.kicker || 'Match complete'; $('winTitle').textContent = o.title; $('winDetail').textContent = o.detail || '';
    $('winStats').innerHTML = (o.stats || []).map(function (s) { return '<div><b>' + s.v + '</b>' + s.l + '</div>'; }).join('');
    $('btnAgain').textContent = o.againLabel || 'Play again'; $('btnAgain').disabled = !!o.againDisabled;
    show('win');
  };
  UI.loading = function (msg) {
    if (msg === false) { $('loading').classList.add('done'); return; }
    $('loading').classList.remove('done'); $('loadingMsg').textContent = msg;
  };

  // ---- points, shop and leaderboard
  function hex(n) { return '#' + ('00000' + n.toString(16)).slice(-6); }
  UI.refreshPoints = function () { var p = DC.Meta ? DC.Meta.points : 0; $('ptsOut').textContent = p; $('ptsShop').textContent = p; if (UI.refreshMenu) UI.refreshMenu(); };
  var shopCat = 'cue';
  /* shop groups -> categories */
  var GROUPS = [
    { name: 'Cues', cats: [['cue', 'Cues']] },
    { name: 'Table', cats: [['cloth', 'Cloth'], ['frame', 'Frame']] },
    { name: 'Balls', cats: [['balls', 'Ball sets'], ['cueball', 'Your cue ball']] },
    { name: 'Theme', cats: [['venue', 'Venues'], ['whack', 'Whack effect'], ['win', 'Victory']] },
    { name: 'Wearables', cats: [['hat', 'Hats'], ['eyes', 'Eyewear'], ['smoke', 'Smokables']] },
    { name: 'Opponents', cats: [['opp', 'Opponents']] }
  ];
  function groupOf(cat) { for (var i = 0; i < GROUPS.length; i++) for (var j = 0; j < GROUPS[i].cats.length; j++) if (GROUPS[i].cats[j][0] === cat) return GROUPS[i]; return GROUPS[0]; }
  function badge(b, n) { var bd = b.querySelector('.bdg'); if (n && !bd) { bd = document.createElement('span'); bd.className = 'bdg'; b.appendChild(bd); } if (bd) { if (n) bd.textContent = n; else bd.remove(); } }
  function renderTabs(onEquip) {
    var M = DC.Meta, cur = groupOf(shopCat), gbox = $('shopGroups'), sbox = $('shopTabs');
    gbox.innerHTML = ''; sbox.innerHTML = '';
    GROUPS.forEach(function (g) {
      var b = document.createElement('button'); b.textContent = g.name; b.className = g === cur ? 'on' : '';
      badge(b, g.cats.reduce(function (n, c) { return n + (c[0] === shopCat ? 0 : M.newItems(c[0]).length); }, 0));
      b.onclick = function () {
        var pick = g.cats[0][0]; for (var i = 0; i < g.cats.length; i++) if (M.newItems(g.cats[i][0]).length) { pick = g.cats[i][0]; break; }
        shopCat = pick; UI.renderShop(onEquip);
      };
      gbox.appendChild(b);
    });
    sbox.classList.toggle('hidden', cur.cats.length < 2);
    cur.cats.forEach(function (c) {
      var b = document.createElement('button'); b.textContent = c[1]; b.className = c[0] === shopCat ? 'on' : '';
      badge(b, c[0] === shopCat ? 0 : M.newItems(c[0]).length);
      b.onclick = function () { shopCat = c[0]; UI.renderShop(onEquip); };
      sbox.appendChild(b);
    });
  }
  UI.renderShop = function (onEquip) {
    var M = DC.Meta; UI.refreshPoints();
    var fresh = M.newItems(shopCat);
    M.markSeen(shopCat);
    renderTabs(onEquip);
    var box = $('shopItems'); box.innerHTML = '';
    var stats = null;
    M.SHOP[shopCat].forEach(function (it) {
      var d = document.createElement('div'), own = M.owns(shopCat, it.id), eq = shopCat === 'opp' ? settings.opponent === it.id : M.equipped(shopCat) === it.id;
      d.className = 'item' + (eq ? ' eq' : '') + (fresh.indexOf(it.id) >= 0 ? ' new' : '');
      var sw = document.createElement('div'); sw.className = 'sw';
      if (shopCat === 'cloth') {
        var cv = document.createElement('canvas'); cv.width = 240; cv.height = 92; var cx = cv.getContext('2d');
        cx.fillStyle = hex(it.color); cx.fillRect(0, 0, 240, 92); if (DC.Patterns) DC.Patterns.draw(cx, 240, 92, 300, it); sw.appendChild(cv);
      } else if (shopCat === 'balls') sw.style.background = it.style === 'stripe'
        ? 'linear-gradient(90deg,' + hex(it.red) + ' 0 50%,' + hex(it.yellow) + ' 50%), linear-gradient(#f3efe2,#f3efe2)'
        : 'linear-gradient(90deg,' + hex(it.red) + ' 0 50%,' + hex(it.yellow) + ' 50%)';
      else if (it.img && shopCat === 'venue') { sw.className = 'sw opp'; var vi = document.createElement('img'); vi.src = it.img; vi.alt = ''; vi.onerror = function () { vi.remove(); sw.textContent = it.desc; sw.className = 'sw txt'; }; sw.appendChild(vi); }
      else if (shopCat === 'cueball') { if (DC.Balls && DC.Balls.cueBallPreview) { sw.className = 'sw ball'; sw.appendChild(DC.Balls.cueBallPreview(it.id, 92)); } else { sw.className = 'sw txt'; sw.textContent = it.desc; } }
      else if (shopCat === 'hat' || shopCat === 'eyes' || shopCat === 'smoke') { sw.className = 'sw opp'; var wi = document.createElement('img'); wi.src = 'img/wear_' + shopCat + '_' + it.id + '.jpg'; wi.alt = ''; wi.onerror = function () { wi.remove(); sw.textContent = it.desc; sw.className = 'sw txt'; }; sw.appendChild(wi); }
      else if (shopCat === 'frame') sw.style.background = it.sw;
      else if (shopCat === 'whack' || shopCat === 'win') { sw.className = 'sw txt icon'; sw.textContent = it.icon; }
      else if (shopCat === 'opp') { sw.className = 'sw opp'; var im = document.createElement('img'); im.src = it.img; im.alt = it.name; sw.appendChild(im); }
      else if (DC.Cue && DC.Cue.preview) sw.appendChild(DC.Cue.preview(it.skin, 360, 46));
      if (shopCat === 'balls' && it.style === 'stripe') sw.style.backgroundSize = '100% 40%, 100% 100%', sw.style.backgroundRepeat = 'no-repeat', sw.style.backgroundPosition = 'center, center';
      var t = document.createElement('b'); t.textContent = it.name;
      var why = M.lockReason(shopCat, it), locked = !!why;
      var p = document.createElement('i'); p.textContent = eq ? (shopCat === 'opp' ? 'Your opponent' : 'Equipped') : own ? 'Owned' : locked ? (why + ' · ' + it.price + ' points') : (it.price + ' points');
      if (shopCat === 'cue') {
        var stats = document.createElement('div'); stats.className = 'stats3';
        [['Power', it.power], ['Accuracy', it.acc], ['Handling', it.handling || 3], ['Spin', it.spin]].forEach(function (s) {
          var r = document.createElement('div'); r.className = 'srow';
          var l = document.createElement('span'); l.textContent = s[0]; var bar = document.createElement('span'); bar.className = 'bar';
          var f = document.createElement('span'); f.style.width = (s[1] * 10) + '%'; bar.appendChild(f); r.appendChild(l); r.appendChild(bar); stats.appendChild(r);
        });
      }
      var btn = document.createElement('button');
      btn.textContent = eq ? 'In use' : own ? 'Equip' : locked ? 'Locked' : 'Buy'; btn.disabled = eq || locked || (!own && M.points < it.price);
      btn.onclick = function () {
        if (!own) { if (!M.buy(shopCat, it.id)) { $('shopMsg').textContent = 'Not enough points yet.'; return; } }
        if (shopCat === 'opp') { UI.refreshChars(); $('opponentSel').value = it.id; $('opponentSel').dispatchEvent(new Event('change')); UI.renderShop(onEquip); return; }
        M.equip(shopCat, it.id); if (onEquip) onEquip();
      };
      d.appendChild(sw); d.appendChild(t); if (it.desc && shopCat !== 'cue') { var ds = document.createElement('i'); ds.className = 'desc'; ds.textContent = it.desc; d.appendChild(ds); } if (stats) d.appendChild(stats); d.appendChild(p); d.appendChild(btn); box.appendChild(d); stats = null;
    });
  };
  var boardLvl = 'all', boardBy = 'time';
  UI.renderBoard = function () {
    var M = DC.Meta, lv = $('boardLevels');
    if (!lv.children.length) {
      [{ id: 'all', name: 'All' }].concat(M.LEVELS, [{ id: 'online', name: 'Online' }, { id: 'ta', name: 'Time attack' }]).forEach(function (L) {
        var b = document.createElement('button'); b.textContent = L.name; b.dataset.lvl = L.id;
        b.onclick = function () { boardLvl = L.id; UI.renderBoard(); }; lv.appendChild(b);
      });
      [].forEach.call($('boardSort').children, function (b) { b.onclick = function () { boardBy = b.dataset.by; UI.renderBoard(); }; });
    }
    [].forEach.call(lv.children, function (b) { b.classList.toggle('on', b.dataset.lvl === boardLvl); });
    [].forEach.call($('boardSort').children, function (b) { b.classList.toggle('on', b.dataset.by === boardBy); });
    var rows = M.board(boardLvl, boardBy), tb = $('boardRows'); tb.innerHTML = '';
    if (!rows.length) { var tr = document.createElement('tr'); var td = document.createElement('td'); td.colSpan = 6; td.textContent = 'No wins yet. Beat the computer to get on the board.'; tr.appendChild(td); tb.appendChild(tr); return; }
    rows.forEach(function (r, i) {
      var tr = document.createElement('tr'), lvl = r.level === 'online' ? 'Online' : r.level === 'ta' ? 'Time attack' : M.level(r.level).name;
      [i + 1, r.name, ((r.time / 60) | 0) + ':' + ('0' + (r.time % 60)).slice(-2), r.shots, lvl, r.points].forEach(function (v) { var td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
      tb.appendChild(tr);
    });
  };
  UI.initMeta = function (h) {
    $('btnShop').onclick = function () { if (h.click) h.click(); for (var c in DC.Meta.SHOP) if (DC.Meta.newItems(c).length) { shopCat = c; break; } UI.hide('menu'); UI.show('shop'); UI.renderShop(h.equip); };
    buildMenu(h);
    $('btnBoard').onclick = function () { if (h.click) h.click(); UI.hide('menu'); UI.show('board'); UI.renderBoard(); };
    $('btnShopBack').onclick = function () { UI.hide('shop'); UI.show('menu'); UI.refreshPoints(); };
    $('btnBoardBack').onclick = function () { UI.hide('board'); UI.show('menu'); };
    UI.refreshPoints();
  };

  DC.UI = UI;

  // ---------------------------------------------------------------- main menu: tile carousel
  var ICONS = {
    ta: '<svg viewBox="0 0 64 64"><circle cx="32" cy="36" r="20" fill="none" stroke="currentColor" stroke-width="4"/><path d="M32 36V24M26 8h12M32 8v8M48 18l4-4" stroke="currentColor" stroke-width="4" stroke-linecap="round" fill="none"/></svg>',
    tour: '<svg viewBox="0 0 64 64"><path d="M20 10h24v12a12 12 0 0 1-24 0zM20 14H10v4a10 10 0 0 0 10 10M44 14h10v4a10 10 0 0 1-10 10M32 34v10M22 54h20M26 44h12v10H26z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg>',
    online: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="4"/><path d="M10 32h44M32 10c-8 8-8 36 0 44M32 10c8 8 8 36 0 44" fill="none" stroke="currentColor" stroke-width="3.5"/></svg>',
    shop: '<svg viewBox="0 0 64 64"><path d="M12 22h40l-4 32H16zM24 22v-6a8 8 0 0 1 16 0v6" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg>',
    board: '<svg viewBox="0 0 64 64"><path d="M8 54h48M14 54V34h12v20M26 54V22h12v32M38 54V40h12v14" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/></svg>'
  };
  var tiles = [], cur = 0;
  function fmt(t) { t = Math.round(t); return ((t / 60) | 0) + ':' + ('0' + (t % 60)).slice(-2); }
  function charName(id) { for (var i = 0; i < charList.length; i++) if (charList[i].id === id) return charList[i].name; return id; }
  function tileDefs() {
    var M = DC.Meta, tr = M && M.tour(), best = M && M.taBest();
    return [
      { id: 'cpu', title: '1v1 vs bot', sub: 'vs ' + charName(settings.opponent) + ' · ' + (M ? M.level(settings.difficulty).name : ''), img: 'img/opp_' + settings.opponent + '.jpg', hue: '#c0392b', go: function () { openSetup('cpu'); } },
      { id: 'ta', title: 'Time attack', sub: best != null ? 'Best ' + fmt(best) : 'Solo · beat the clock', icon: ICONS.ta, hue: '#1f8a70', go: function () { H.timeAttack && H.timeAttack(); } },
      { id: 'tour', title: 'Tournament', sub: tr ? 'Continue · round ' + (tr.round + 1) + ' of ' + tr.total : (M && M.trophies ? M.trophies + ' trophies won' : '5 rounds · best of 3'), icon: ICONS.tour, hue: '#c9971c', go: function () { if (tr && H.tourContinue) H.tourContinue(); else if (H.tournament) H.tournament(); } },
      { id: 'online', title: 'Online', sub: 'Send a link to a friend', icon: ICONS.online, hue: '#2563eb', go: function () { openSetup('online'); } },
      { id: 'board', title: 'Leaderboard', sub: (M ? M.wins : 0) + ' wins', icon: ICONS.board, hue: '#d35400', go: function () { $('btnBoard').click(); } },
      { id: 'shop', title: 'Shop', sub: (M ? M.points : 0) + ' points', icon: ICONS.shop, hue: '#8e44ad', badge: M ? M.newCount() : 0, go: function () { $('btnShop').click(); } }
    ];
  }
  /* looping carousel: every tile sits at its circular offset from the current one (-n/2 .. n/2) */
  var lastOff = [];
  function mod(a, n) { return ((a % n) + n) % n; }
  function layout() {
    var tr = $('carTrack'), els = tr.children, n = els.length; if (!n) return;
    var w = els[0].offsetWidth || 300, gap = 22, c = mod(cur, n);
    [].forEach.call(els, function (e, i) {
      var off = mod(i - c + Math.floor(n / 2), n) - Math.floor(n / 2), d = Math.abs(off);
      var jump = lastOff[i] != null && Math.abs(off - lastOff[i]) > 1;   // wrapped round the back: no slide across the screen
      e.style.transition = jump ? 'none' : '';
      e.style.transform = 'translate(-50%, -50%) translateX(' + off * (w + gap) + 'px) scale(' + (1 - Math.min(d, 3) * 0.1) + ')';
      e.style.zIndex = 10 - d;
      e.classList.toggle('on', off === 0); e.style.setProperty('--d', d);
      lastOff[i] = off;
    });
    [].forEach.call($('carDots').children, function (e, i) { e.classList.toggle('on', i === c); });
  }
  function go(i) { cur = i; layout(); }
  UI.refreshMenu = function () {
    if (!$('carTrack')) return;
    tiles = tileDefs(); var tr = $('carTrack'), dots = $('carDots');
    if (tr.children.length !== tiles.length) {
      tr.innerHTML = ''; dots.innerHTML = '';
      tiles.forEach(function (t, i) {
        var d = document.createElement('div'); d.className = 'tile t-' + t.id; d.tabIndex = -1;
        d.onclick = function () { var n = tiles.length, c = mod(cur, n); if (i === c) { if (H.click) H.click(); tiles[i].go(); } else { var off = mod(i - c + Math.floor(n / 2), n) - Math.floor(n / 2); go(cur + off); } };
        tr.appendChild(d);
        var dot = document.createElement('button'); dot.onclick = function () { var n = tiles.length; go(cur + mod(i - mod(cur, n) + Math.floor(n / 2), n) - Math.floor(n / 2)); }; dots.appendChild(dot);
      });
    }
    tiles.forEach(function (t, i) {
      var d = tr.children[i];
      d.style.setProperty('--hue', t.hue);
      d.innerHTML = '<div class="art">' + (t.img ? '<img src="' + t.img + '" alt="">' : '<div class="ico">' + t.icon + '</div>') + '</div>' +
        '<div class="tt"><b>' + t.title + '</b><i>' + t.sub + '</i></div>' + (t.badge ? '<span class="bang" title="New items unlocked">!</span>' : '');
    });
    var M = DC.Meta; if (M) { $('winsOut').textContent = M.wins; $('trophOut').textContent = M.trophies; }
    requestAnimationFrame(layout);
  };
  function buildMenu() {
    $('carPrev').onclick = function () { go(cur - 1); };
    $('carNext').onclick = function () { go(cur + 1); };
    document.addEventListener('keydown', function (e) {
      if ($('menu').classList.contains('hidden') || document.activeElement === $('nameInput')) return;
      if (e.key === 'ArrowLeft') { go(cur - 1); e.preventDefault(); }
      else if (e.key === 'ArrowRight') { go(cur + 1); e.preventDefault(); }
      else if (e.key === 'Enter') { if (H.click) H.click(); tiles[mod(cur, tiles.length)].go(); e.preventDefault(); }
    });
    var wheelT = 0;
    $('carTrack').parentNode.addEventListener('wheel', function (e) {
      var d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; if (Math.abs(d) < 8 || Date.now() - wheelT < 260) return;
      wheelT = Date.now(); go(cur + (d > 0 ? 1 : -1)); e.preventDefault();
    }, { passive: false });
    var sx = null;
    $('carTrack').addEventListener('pointerdown', function (e) { sx = e.clientX; });
    window.addEventListener('pointerup', function (e) { if (sx != null && Math.abs(e.clientX - sx) > 50) go(cur + (e.clientX < sx ? 1 : -1)); sx = null; });
    window.addEventListener('resize', layout);
    $('btnSetupBack').onclick = function () { if (H.click) H.click(); UI.hide('setup'); UI.show('menu'); };
    UI.refreshMenu();
  }
  // opponent / online-character picker with picture tiles
  var setupMode = 'cpu';
  function openSetup(mode) {
    setupMode = mode; var M = DC.Meta;
    $('setupKicker').textContent = mode === 'cpu' ? '1v1 vs bot' : 'Online match';
    $('setupTitle').textContent = mode === 'cpu' ? 'Pick a difficulty, then tap your opponent' : 'Tap how you appear to your friend';
    $('btnSetupGo').textContent = mode === 'cpu' ? 'Play' : 'Continue to lobby';
    var key = mode === 'cpu' ? 'opponentSel' : 'characterSel', box = $('setupTiles'); box.innerHTML = '';
    charList.forEach(function (c) {
      var own = !M || M.owns('opp', c.id), d = document.createElement('div');
      d.className = 'ptile' + ($(key).value === c.id ? ' on' : '') + (own ? '' : ' locked');
      d.innerHTML = (c.id === 'mannequin' ? '<div class="ph">?</div>' : '<img src="img/opp_' + c.id + '.jpg" alt="">') + '<b>' + c.name + '</b>' + (own ? '' : '<i>Locked · see shop</i>');
      if (own) d.onclick = function () { $(key).value = c.id; $(key).dispatchEvent(new Event('change')); [].forEach.call(box.children, function (x) { x.classList.remove('on'); }); d.classList.add('on'); $('btnSetupGo').onclick(); };   // tapping a character starts right away
      box.appendChild(d);
    });
    var seg = $('setupDiff'); seg.innerHTML = ''; seg.classList.toggle('hidden', mode !== 'cpu');
    if (mode === 'cpu' && M) M.LEVELS.forEach(function (L) {
      var b = document.createElement('button'); b.textContent = L.name; b.className = $('difficulty').value === L.id ? 'on' : '';
      b.onclick = function () { $('difficulty').value = L.id; $('difficulty').dispatchEvent(new Event('change')); [].forEach.call(seg.children, function (x) { x.classList.remove('on'); }); b.classList.add('on'); if (H.click) H.click(); };
      seg.appendChild(b);
    });
    $('btnSetupGo').onclick = function () { if (H.click) H.click(); UI.hide('setup'); if (mode === 'cpu') H.playCpu && H.playCpu(); else H.online && H.online(); };
    UI.hide('menu'); UI.show('setup');
  }
})();
