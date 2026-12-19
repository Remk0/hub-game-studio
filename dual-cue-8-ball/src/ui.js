/* Dual Cue 8 Ball — DOM user interface (menus, lobby, HUD, pop-ups). No game logic here. */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  function $(id) { return document.getElementById(id); }
  function show(id, on) { $(id).classList.toggle('hidden', on === false); }
  function hide(id) { $(id).classList.add('hidden'); }

  var settings = { name: '', difficulty: 'normal', quality: 'medium', volume: 0.8, opponent: 'bitterbal', character: 'bitterbal' };
  try { var saved = JSON.parse(localStorage.getItem('dc8.settings') || '{}'); for (var k in saved) if (k in settings) settings[k] = saved[k]; } catch (e) {}
  function save() { try { localStorage.setItem('dc8.settings', JSON.stringify(settings)); } catch (e) {} }

  var UI = { $: $, show: show, hide: hide, settings: settings };

  UI.init = function (h) {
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
  UI.refreshPoints = function () { var p = DC.Meta ? DC.Meta.points : 0; $('ptsOut').textContent = p; $('ptsShop').textContent = p; };
  var shopCat = 'cue';
  UI.renderShop = function (onEquip) {
    var M = DC.Meta; UI.refreshPoints();
    [].forEach.call($('shopTabs').children, function (b) { b.classList.toggle('on', b.dataset.cat === shopCat); });
    var box = $('shopItems'); box.innerHTML = '';
    var stats = null;
    M.SHOP[shopCat].forEach(function (it) {
      var d = document.createElement('div'), own = M.owns(shopCat, it.id), eq = shopCat === 'opp' ? settings.opponent === it.id : M.equipped(shopCat) === it.id;
      d.className = 'item' + (eq ? ' eq' : '');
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
    [].forEach.call($('shopTabs').children, function (b) { b.onclick = function () { shopCat = b.dataset.cat; UI.renderShop(h.equip); }; });
    $('btnShop').onclick = function () { if (h.click) h.click(); UI.hide('menu'); UI.show('shop'); UI.renderShop(h.equip); };
    $('btnBoard').onclick = function () { if (h.click) h.click(); UI.hide('menu'); UI.show('board'); UI.renderBoard(); };
    $('btnShopBack').onclick = function () { UI.hide('shop'); UI.show('menu'); UI.refreshPoints(); };
    $('btnBoardBack').onclick = function () { UI.hide('board'); UI.show('menu'); };
    UI.refreshPoints();
  };

  DC.UI = UI;
})();
