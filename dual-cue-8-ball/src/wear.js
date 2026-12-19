/* Dual Cue 8 Ball — wearables registry (hats, eyewear, smokables).
 *
 * UNIT HEAD SPACE (every item is built in it):
 *   origin = centre of the head, +Y up, +Z = the way the face looks, +X = the character's left.
 *   The head is treated as a sphere of radius 0.5 (1 unit tall).
 *   - top of the head:   (0, 0.5, 0)           -> hats sit here
 *   - eyes:              (±0.18, 0.08, 0.47)    -> eyewear bridge at (0, 0.08, 0.5)
 *   - mouth:             (0, -0.2, 0.47)        -> smokables stick out of here along +Z
 * Each character maps unit head space onto its own head (per-character anchors, ANCHORS below).
 *
 * DC.Wear.register(slot, id, build)   slot: 'hat' | 'eyes' | 'smoke'
 *   build(opts) -> THREE.Object3D in unit head space. opts.quality = 'low'|'medium'|'high'.
 *   Optional obj.userData.update(dt, t, ctx) is called every frame while worn (spin a propeller, puff smoke...).
 *   ctx = { worldScale } (metres per head unit) so particle effects can size themselves.
 */
(function () {
  'use strict';
  var DC = (window.DC = window.DC || {});
  var items = { hat: {}, eyes: {}, smoke: {} };
  DC.Wear = DC.Wear || {};
  DC.Wear.items = items;
  DC.Wear.register = function (slot, id, build) { items[slot][id] = build; };
  DC.Wear.build = function (slot, id, opts) {
    var f = items[slot] && items[slot][id];
    if (!f || id === 'none') return null;
    try { var o = f(opts || {}); if (o) o.name = 'wear_' + slot + '_' + id; return o; } catch (e) { console.error('wear ' + slot + '/' + id, e); return null; }
  };

  // ---------------------------------------------------------------------------------------------------------------
  // ATTACH: put a wear set on a character built by DC.Characters.buildOpponent.
  //   DC.Wear.attach(api, charId, { hat, eyes, smoke }, { quality })   (replaces whatever it wore)
  //   DC.Wear.detach(api)
  //   DC.Wear.update(api, dt, t)          every frame (animated items)
  //   DC.Wear.without(api, fn)            runs fn with the items taken off (bounding boxes that must ignore them)
  //   DC.Wear.clean(wear)                 -> a { hat, eyes, smoke } of registered ids only (for data from the network)
  // Each worn item sits in a holder parented to one of the character's joints (the head, or for the meatball the
  // chest, which IS its head), so it follows every head motion. ANCHORS[charId][slot] maps unit head space onto it:
  //   j: joint name (default 'head')
  //   p: [x, y, z]  where the slot's reference point REF[slot] lands, in metres relative to that joint in the
  //                 character's REST frame (+Y up, +Z the way it faces, +X its own left)   (or c: where the unit origin lands)
  //   s: metres per head unit,  r: [rx, ry, rz] extra rotation of unit space (XYZ euler, rad) about the reference point
  //   hide: names of the character's own meshes to hide while that slot is worn (e.g. the goose's own fedora)
  // Missing characters fall back to an automatic fit to the head joint's bounding box.
  // Every object of a worn item gets userData.wearable = true (collision / bounds code skips those).
  // ---------------------------------------------------------------------------------------------------------------
  var SLOTS = ['hat', 'eyes', 'smoke'];
  var REF = { hat: [0, 0.5, 0], eyes: [0, 0.08, 0.5], smoke: [0.06, -0.2, 0.43] };
  var ANCHORS = {
    // a giant meatball: the ball (chest) is the head; the mustard dollop + flag (head joint) come off for a hat
    bitterbal: { hat: { j: 'chest', p: [0, 0.76, -0.02], s: 0.72, hide: ['head'] },
                 eyes: { j: 'chest', p: [0, 0.4235, 0.43], s: 0.62 },
                 smoke: { j: 'chest', p: [0.06, 0.2, 0.395], s: 0.6 } },
    // goose: small head on a long neck, eyes on the sides, long beak; its own fedora comes off for a hat
    geese: { hat: { p: [0, 0.14, -0.005], s: 0.19, hide: ['hat'] },
             eyes: { p: [0, 0.0635, 0.075], s: 0.178 },
             smoke: { p: [0.024, 0.03, 0.13], s: 0.17, r: [0, 0.55, 0] } },
    // shark: no separate head; the top of the body is the head, eyes on the sides of the snout
    shark: { hat: { p: [0, 0.425, 0.06], s: 0.42 },
             eyes: { p: [0, 0.3375, 0.39], s: 0.52 },
             smoke: { p: [0.13, 0.235, 0.42], s: 0.45, r: [0, 0.35, 0] } },
    // Dubbeltje: brass dome head with goggle eyes and a big moustache
    automaton: { hat: { p: [0, 0.2, 0.0], s: 0.28 },
                 eyes: { p: [0, 0.0905, 0.135], s: 0.286 },
                 smoke: { p: [0.02, 0.012, 0.13], s: 0.28 } },
    sloth: { hat: { p: [0, 0.165, 0.02], s: 0.19 },
             eyes: { p: [0, 0.08, 0.11], s: 0.22 },
             smoke: { p: [0.015, 0.035, 0.1], s: 0.19 } },
    mannequin: { hat: { p: [0, 0.122, 0], s: 0.17 },
                 eyes: { p: [0, 0.025, 0.1], s: 0.17 },
                 smoke: { p: [0.01, -0.055, 0.085], s: 0.17 } }
  };
  DC.Wear.ANCHORS = ANCHORS;
  DC.Wear.REF = REF;

  // automatic fit: the head joint's own meshes, bounding box in the rest frame
  function autoFit(box, slot) {
    var cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
    var w = box.max.x - box.min.x, d = box.max.z - box.min.z, h = box.max.y - box.min.y, s = Math.max(w, d, h * 0.8);
    if (slot === 'hat') return { p: [cx, box.max.y, (box.min.z + box.max.z) / 2], s: Math.max(w, d) };
    if (slot === 'eyes') return { p: [cx, cy + 0.08 * w, box.max.z], s: w };
    return { p: [cx, cy - 0.2 * s, box.max.z], s: s };
  }
  function headBox(node, restM) {
    var box = new THREE.Box3(), b2 = new THREE.Box3(), inv = new THREE.Matrix4().copy(node.matrixWorld).invert(), m = new THREE.Matrix4();
    node.traverse(function (o) {
      if (!o.geometry || o.userData.wearable || (o.material && /haircards/.test(o.material.name || ''))) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      m.multiplyMatrices(inv, o.matrixWorld).premultiply(restM);
      b2.copy(o.geometry.boundingBox).applyMatrix4(m); box.union(b2);
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-0.1, 0, -0.1), new THREE.Vector3(0.1, 0.22, 0.1));
    return box;
  }
  DC.Wear.anchorFor = function (api, charId, slot) {
    var A = ANCHORS[charId] && ANCHORS[charId][slot];
    if (A && (A.p || A.c) && A.s) return A;
    var H = api.rig.nodes.head, ws = new THREE.Vector3();
    api.model.updateMatrixWorld(true); H.node.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), ws);
    var o = autoFit(headBox(H.node, new THREE.Matrix4().compose(new THREE.Vector3(), H.rq, ws)), slot);
    if (A) for (var k in A) o[k] = A[k];
    return o;
  };
  DC.Wear.detach = function (api) {
    if (!api || !api.wear) return;
    api.wear.holders.forEach(function (h) { if (h.parent) h.parent.remove(h); });
    api.wear.hidden.forEach(function (o) { o.visible = true; });
    api.wear = null;
  };
  DC.Wear.attach = function (api, charId, wear, opts) {
    if (!api || !api.rig || !api.rig.nodes.head) return null;
    DC.Wear.detach(api);
    wear = wear || {}; opts = opts || {};
    var W = { holders: [], items: [], ctx: [], hidden: [] }, tp = new THREE.Vector3(), tq = new THREE.Quaternion();
    api.model.updateMatrixWorld(true);
    SLOTS.forEach(function (slot) {
      var id = wear[slot];
      if (!id || id === 'none') return;
      var obj = DC.Wear.build(slot, id, { quality: opts.quality || 'medium' });
      if (!obj) return;
      var A = DC.Wear.anchorFor(api, charId, slot), J = api.rig.nodes[A.j || 'head'] || api.rig.nodes.head;
      var ws = new THREE.Vector3(); J.node.matrixWorld.decompose(tp, tq, ws);
      var q = new THREE.Quaternion().setFromEuler(new THREE.Euler((A.r || [])[0] || 0, (A.r || [])[1] || 0, (A.r || [])[2] || 0));
      var c = new THREE.Vector3();
      if (A.c) c.fromArray(A.c);
      else c.fromArray(A.p).sub(new THREE.Vector3().fromArray(REF[slot]).multiplyScalar(A.s).applyQuaternion(q));
      // item matrix in the joint's rest frame, then into the joint's local frame (rest world rotation rq, world scale ws)
      var m = new THREE.Matrix4().compose(c, q, new THREE.Vector3(A.s, A.s, A.s))
        .premultiply(new THREE.Matrix4().compose(new THREE.Vector3(), J.rq, ws).invert());
      var holder = new THREE.Group(); holder.name = 'wearHolder_' + slot;
      m.decompose(holder.position, holder.quaternion, holder.scale);
      holder.add(obj); J.node.add(holder);
      holder.traverse(function (o) { o.userData.wearable = true; if (o.isMesh && o.material && !o.material.transparent && o.castShadow !== false) o.castShadow = true; });
      (A.hide || []).forEach(function (nm) {
        api.model.traverse(function (o) { if (o.name === nm && !o.userData.wearable && o.visible) { o.visible = false; W.hidden.push(o); } });
      });
      var ctx = { worldScale: A.s * ws.x, slot: slot, charId: charId, holder: holder };
      W.holders.push(holder); W.items.push(obj); W.ctx.push(ctx);
      if (obj.userData.prewarm) { try { obj.userData.prewarm(2.5, ctx); } catch (e) { console.error('wear prewarm', e); } }
    });
    api.wear = W;
    return W;
  };
  DC.Wear.update = function (api, dt, t) {
    var W = api && api.wear; if (!W) return;
    for (var i = 0; i < W.items.length; i++) {
      var u = W.items[i].userData.update;
      if (u) { try { u(dt, t, W.ctx[i]); } catch (e) { console.error('wear update', e); W.items[i].userData.update = null; } }
    }
  };
  DC.Wear.without = function (api, fn) {
    var W = api && api.wear, par = [];
    if (W) W.holders.forEach(function (h, i) { par[i] = h.parent; if (h.parent) h.parent.remove(h); });
    try { return fn(); } finally { if (W) W.holders.forEach(function (h, i) { if (par[i]) par[i].add(h); }); }
  };
  DC.Wear.clean = function (w) {
    var o = {};
    SLOTS.forEach(function (s) { var id = w && typeof w[s] === 'string' ? w[s] : 'none'; o[s] = /^[a-z0-9_]{1,24}$/.test(id) && items[s][id] ? id : 'none'; });
    return o;
  };
})();
