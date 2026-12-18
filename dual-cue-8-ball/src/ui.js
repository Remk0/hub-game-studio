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
    var map = { btnCpu: 'playCpu', btnOnline: 'online', btnCreate: 'create', btnStart: 'start', btnLobbyBack: 'lobbyBack',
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

  UI.setCharacters = function (list, opp, mine) {
    ['opponentSel', 'characterSel'].forEach(function (id, k) {
      $(id).innerHTML = list.map(function (c) { return '<option value="' + c.id + '">' + c.name + '</option>'; }).join('');
      $(id).value = k ? mine : opp;
    });
  };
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

  DC.UI = UI;
})();
