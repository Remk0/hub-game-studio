/* Dual Cue 8 Ball — networking: a tiny two-player session over WebRTC (PeerJS) with a
 * BroadcastChannel fallback transport (?net=local) for testing two tabs on one machine.
 *
 *   var s = DC.Net.host();            // or DC.Net.join(code)
 *   s.on('ready', fn)                 // host: room is open, waiting for the guest
 *   s.on('open', fn)                  // the other player is connected
 *   s.on('close', fn)  s.on('error', function (e) { e.message })
 *   s.on('<type>', function (data) {})   s.send('<type>', data)   s.close()
 *   s.code, s.link, s.role ('host'|'guest'), s.connected, s.rtt (ms)
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var PREFIX = 'dualcue8ball-v1-';
  var transport = /[?&]net=local/.test(location.search) ? 'local' : 'peer';

  function makeCode() { var s = ''; for (var i = 0; i < 5; i++) s += ALPHA[(Math.random() * ALPHA.length) | 0]; return s; }
  function link(code) {
    return location.href.split('?')[0].split('#')[0] + '?room=' + code + (transport === 'local' ? '&net=local' : '');
  }

  function Session(role, code) {
    this.role = role; this.code = code; this.link = link(code);
    this.handlers = {}; this.connected = false; this.rtt = 0; this._send = null; this._timer = 0;
  }
  Session.prototype.on = function (t, fn) { (this.handlers[t] = this.handlers[t] || []).push(fn); return this; };
  Session.prototype.emit = function (t, d) { (this.handlers[t] || []).slice().forEach(function (fn) { fn(d); }); };
  Session.prototype.send = function (t, d) { if (this._send && this.connected) { try { this._send({ t: t, d: d }); } catch (e) {} } };
  Session.prototype._recv = function (m) {
    if (!m || typeof m.t !== 'string') return;
    if (m.t === '_ping') { try { this._send({ t: '_pong', d: m.d }); } catch (e) {} return; }
    if (m.t === '_pong') { this.rtt = performance.now() - m.d; return; }
    this.emit(m.t, m.d);
  };
  Session.prototype._up = function () {
    var s = this; s.connected = true;
    s._timer = setInterval(function () { if (s.connected && s._send) { try { s._send({ t: '_ping', d: performance.now() }); } catch (e) {} } }, 2000);
    s.emit('open');
  };
  Session.prototype._down = function () {
    if (!this.connected) return;
    this.connected = false; clearInterval(this._timer); this.emit('close');
  };

  function peerTransport(s) {
    if (typeof Peer === 'undefined') { setTimeout(function () { s.emit('error', { message: 'The networking library did not load.' }); }, 0); return; }
    var id = PREFIX + s.code;
    var peer = s.role === 'host' ? new Peer(id) : new Peer();
    function bind(conn) {
      conn.on('open', function () { s._send = function (m) { conn.send(m); }; s._up(); });
      conn.on('data', function (m) { s._recv(m); });
      conn.on('close', function () { s._down(); });
      conn.on('error', function (e) { s.emit('error', { message: String((e && e.message) || e) }); });
    }
    peer.on('open', function () {
      if (s.role === 'host') s.emit('ready');
      else bind(peer.connect(id, { reliable: true, serialization: 'json' }));
    });
    if (s.role === 'host') peer.on('connection', function (conn) { if (s.connected) { conn.close(); return; } bind(conn); });
    peer.on('error', function (e) {
      var type = e && e.type, msg = 'Connection problem (' + (type || 'unknown') + ').';
      if (type === 'peer-unavailable') msg = 'No open room with that code. Check the code and that the host still has the lobby open.';
      else if (type === 'unavailable-id') msg = 'That room code is already in use. Create a new room.';
      else if (type === 'network' || type === 'server-error' || type === 'socket-error' || type === 'socket-closed') msg = 'Could not reach the matchmaking server. Check your internet connection and try again.';
      else if (type === 'browser-incompatible') msg = 'This browser does not support WebRTC.';
      else if (type === 'webrtc') msg = 'The direct connection failed (a strict firewall or VPN can block it).';
      s.emit('error', { message: msg, type: type });
    });
    peer.on('disconnected', function () { if (!peer.destroyed) { try { peer.reconnect(); } catch (e) {} } });
    s.close = function () { s.connected = false; clearInterval(s._timer); try { peer.destroy(); } catch (e) {} };
  }

  function localTransport(s) {
    var ch = new BroadcastChannel(PREFIX + s.code), me = Math.random().toString(36).slice(2);
    s._send = function (m) { ch.postMessage({ from: me, m: m }); };
    ch.onmessage = function (e) {
      var d = e.data; if (!d || d.from === me) return;
      if (d.hello) { if (s.role === 'host' && !s.connected) { ch.postMessage({ from: me, welcome: true }); s._up(); } return; }
      if (d.welcome) { if (s.role === 'guest' && !s.connected) s._up(); return; }
      if (d.bye) { s._down(); return; }
      s._recv(d.m);
    };
    setTimeout(function () {
      if (s.role === 'host') { s.emit('ready'); return; }
      ch.postMessage({ from: me, hello: true });
      setTimeout(function () { if (!s.connected) s.emit('error', { message: 'No open room with that code.' }); }, 2000);
    }, 30);
    s.close = function () { try { ch.postMessage({ from: me, bye: true }); ch.close(); } catch (e) {} s.connected = false; clearInterval(s._timer); };
  }

  function open(role, code) {
    var s = new Session(role, code);
    s.close = function () {};
    setTimeout(function () { (transport === 'local' ? localTransport : peerTransport)(s); }, 0);
    return s;
  }

  DC.Net = {
    transport: transport,
    isLocalFile: location.protocol === 'file:',
    roomFromUrl: ((location.search.match(/[?&]room=([A-Za-z0-9]+)/) || [])[1] || '').toUpperCase() || null,
    host: function () { return open('host', makeCode()); },
    join: function (code) { return open('guest', String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')); }
  };
})();
