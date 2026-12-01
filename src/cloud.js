/* SGCloud: optional hosted-artifact integration (window.claude.use("db" | "user" | "downloads")).
 * Everything degrades to "local only" when window.claude is missing or use() resolves null.
 *
 * Cloud layout (readable by Claude with its own tools):
 *   graphs/<pluginName>                 = { format, project, edges, nodeIds[], updatedAt, updatedBy, rev }
 *   graphs/<pluginName>/nodes/<nodeId>  = the node object
 * Size decision: a node whose JSON exceeds 240 KB is NOT split into files/<i> docs; the whole sync is refused
 * (no partial writes) and the status becomes "Cloud error" with a toast naming the node. Local copy is unaffected.
 * Doc/segment ids are sanitised to letters digits _ - . ~ : @ + (other chars become "_").
 */
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGCloud = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const DEBOUNCE = 1500, MAX_NODE = 240 * 1024, DL_EXT = ['zip', 'json', 'md', 'txt', 'csv', 'html'];
  const tabId = Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const store = () => root.SGStore || null;

  /* ---------------------------------------------------------------- downloads */
  let dlP = null, dlNs = null;
  function downloads() {
    if (!dlP) {
      dlP = (async () => {
        try {
          if (!root.claude || typeof root.claude.use !== 'function') return null;
          const ns = await Promise.race([root.claude.use('downloads'), sleep(10500).then(() => null)]);
          dlNs = ns && typeof ns.save === 'function' ? ns : null;
        } catch (e) { dlNs = null; }
        return dlNs;
      })();
    }
    return dlP;
  }
  const downloadsSync = () => dlNs;
  const extOf = f => ((/\.([^.\/]+)$/.exec(f || '') || [])[1] || '').toLowerCase();
  const allowedExt = f => DL_EXT.indexOf(extOf(f)) >= 0;

  /* ---------------------------------------------------------------- helpers */
  const safeId = s => { s = String(s == null ? '' : s).replace(/[^A-Za-z0-9_\-.~:@+]/g, '_'); return !s || /^\.+$/.test(s) ? '_' : s; };
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    const j = JSON.stringify(v); return j === undefined ? 'null' : j;
  }
  function hash(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16) + ':' + s.length; }
  const clone = o => JSON.parse(JSON.stringify(o));
  const byteLen = s => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : s.length);

  /* ---------------------------------------------------------------- state */
  let H = null;               // hooks from ui
  let db = null, userName = '', revoked = false, started = false;
  let status = 'local', reason = 'Connecting to cloud…';
  let st = { key: null, hashes: new Map(), projHash: '', rev: 0, stale: [] };
  let timer = 0, busy = 0, q = Promise.resolve(), unsub = null, subKey = null;
  let pendingRename = null, blockedKey = null, remoteToast = null, lastErrMsg = '';

  function setStatus(s, r) { status = s; reason = r || ''; if (H && H.onStatus) H.onStatus(s, reason, userName); }
  function statusNow() { return { status, reason, user: userName }; }
  const settle = () => { if (!revoked && db && status !== 'error') setStatus(timer || busy > 1 ? 'syncing' : 'ok', userName ? 'Synced to your account (' + userName + ')' : 'Synced to your account'); };

  async function op(fn) {
    try { return await fn(); }
    catch (e) { if (e && e.code === 'unavailable') { await sleep(300 + Math.random() * 700); return await fn(); } throw e; }
  }
  function fail(e) {
    const code = e && e.code, msg = (e && (e.message || e.code)) || String(e);
    if (code === 'revoked') { revoked = true; stopSub(); clearTimeout(timer); timer = 0; setStatus('local', 'Cloud access was revoked for this session; changes stay on this device'); return; }
    setStatus('error', msg + (code ? ' (' + code + ')' : ''));
    if (msg !== lastErrMsg) { lastErrMsg = msg; if (H) H.toast('Cloud sync failed: ' + msg, 'err'); }
    console.warn('cloud sync', e);
  }
  function enqueue(fn) {
    busy++;
    const p = q.then(fn).catch(fail).then(() => { busy--; });
    q = p; return p;
  }

  const keyOf = () => safeId(((H.getProject().project || {}).pluginName) || 'untitled');
  const docPath = k => 'graphs/' + k;
  const nodesPath = k => 'graphs/' + k + '/nodes';
  const docBody = p => ({ format: p.format || 'skillgraph/1', project: p.project || {}, edges: p.edges || [] });

  /* ---------------------------------------------------------------- read */
  async function loadCloud(key) {
    const d = await op(() => db.doc(docPath(key)).get());
    if (!d || !d.exists) return null;
    const data = d.data() || {};
    const col = await op(() => db.collection(nodesPath(key)).get());
    const map = new Map();
    ((col && col.docs) || []).forEach(x => map.set(x.id, x.data()));
    const ids = Array.isArray(data.nodeIds) ? data.nodeIds : [];
    const nodes = ids.map(id => map.get(id));
    if (nodes.some(n => !n)) throw new Error('Cloud copy of "' + key + '" is incomplete');
    const hashes = new Map(); ids.forEach((id, i) => hashes.set(id, hash(canon(nodes[i]))));
    const stale = []; map.forEach((_, id) => { if (ids.indexOf(id) < 0) stale.push(id); });
    const project = { format: data.format || 'skillgraph/1', project: data.project || {}, nodes: nodes, edges: data.edges || [] };
    return { key, project, doc: data, hashes, stale, rev: Number(data.rev) || 0 };
  }
  function seed(l) {
    st = { key: l.key, hashes: l.hashes, projHash: hash(canon({ f: l.project.format, p: l.project.project, e: l.project.edges, n: l.project.nodes.map(n => safeId(n.id)) })), rev: l.rev, stale: l.stale.slice() };
  }
  const projCanon = p => canon({ project: p.project, nodes: p.nodes, edges: p.edges });

  // Too large for one cloud document: leave out the biggest attachment contents (largest first) until it fits.
  // Those files keep their path and are marked cloudOmitted, so a device that loads the cloud copy never
  // writes them to disk (the files on disk stay as they are).
  function trimNode(n) {
    const files = (n.obj.files || []).filter(f => f && f.content).sort((a, b) => byteLen(b.content) - byteLen(a.content));
    for (const f of files) {
      if (byteLen(n.json) <= MAX_NODE) break;
      f.content = ''; f.cloudOmitted = true;
      n.json = JSON.stringify(n.obj);
    }
  }

  /* ---------------------------------------------------------------- write */
  async function flush() {
    if (!db || revoked) return;
    if (status === 'error') status = 'syncing';
    const proj = H.getProject(), key = keyOf();
    if (blockedKey === key) return;
    blockedKey = null;
    const nodes = (proj.nodes || []).map(n => ({ id: safeId(n.id), obj: clone(n) }));
    for (const n of nodes) {
      n.json = JSON.stringify(n.obj);
      if (byteLen(n.json) > MAX_NODE) trimNode(n);
      if (byteLen(n.json) > MAX_NODE) throw Object.assign(new Error('Node "' + (n.obj.name || n.id) + '" is too large for cloud sync (over 240 KB); nothing was synced'), { code: 'node_too_large' });
    }
    let renameFrom = null;
    if (st.key !== key) {
      if (pendingRename && pendingRename.from === st.key && pendingRename.to === key) {
        const ex = await op(() => db.doc(docPath(key)).get());
        if (ex && ex.exists) {
          pendingRename = null; blockedKey = key;
          throw Object.assign(new Error('A cloud graph named "' + key + '" already exists; choose another plugin name'), { code: 'name_taken' });
        }
        renameFrom = st.key; pendingRename = null;
        st = { key, hashes: new Map(), projHash: '', rev: st.rev, stale: [] };
      } else {
        const l = await loadCloud(key).catch(() => null);
        if (l) { st = { key, hashes: new Map(), projHash: '', rev: l.rev, stale: l.stale }; }
        else st = { key, hashes: new Map(), projHash: '', rev: 0, stale: [] };
      }
    }
    const ids = new Set(nodes.map(n => n.id));
    const body = docBody(proj); body.nodeIds = nodes.map(n => n.id);
    const projHash = hash(canon({ f: body.format, p: body.project, e: body.edges, n: body.nodeIds }));
    const changed = nodes.filter(n => st.hashes.get(n.id) !== hash(canon(n.obj)));
    const removed = Array.from(st.hashes.keys()).concat(st.stale).filter((id, i, a) => !ids.has(id) && a.indexOf(id) === i);
    if (!changed.length && !removed.length && projHash === st.projHash && !renameFrom) { settle(); return; }
    for (const n of changed) { await op(() => db.doc(nodesPath(key) + '/' + n.id).set(n.obj)); st.hashes.set(n.id, hash(canon(n.obj))); }
    for (const id of removed) { await op(() => db.doc(nodesPath(key) + '/' + id).delete()); st.hashes.delete(id); }
    st.stale = [];
    const rev = st.rev + 1, updatedAt = new Date().toISOString();
    await op(() => db.doc(docPath(key)).set(Object.assign({}, body, { updatedAt, updatedBy: tabId, rev })));
    st.rev = rev; st.projHash = projHash; lastErrMsg = '';
    if (!timer) { const S = store(); if (S && S.setSavedAt) S.setSavedAt(updatedAt); }
    if (renameFrom) await deleteGraph(renameFrom);
    subscribe(key);
    settle();
  }
  async function deleteGraph(key) {
    const col = await op(() => db.collection(nodesPath(key)).get());
    for (const d of ((col && col.docs) || [])) await op(() => db.doc(nodesPath(key) + '/' + d.id).delete());
    await op(() => db.doc(docPath(key)).delete());
  }

  function notifyChange() {
    if (!db || revoked) return;
    setStatus('syncing', 'Changes waiting to sync');
    clearTimeout(timer);
    timer = setTimeout(() => { timer = 0; enqueue(flush).then(settle); }, DEBOUNCE);
  }
  function retry() { if (!db || revoked) return; if (status === 'error') { status = 'syncing'; lastErrMsg = ''; } clearTimeout(timer); timer = 0; setStatus('syncing', 'Retrying'); enqueue(flush).then(settle); }
  function flushNow() { clearTimeout(timer); timer = 0; return enqueue(flush); }
  function renamed(from, to) { const a = safeId(from), b = safeId(to); if (a !== b && st.key === a) pendingRename = { from: a, to: b }; }

  /* ---------------------------------------------------------------- live */
  function stopSub() { if (unsub) { try { unsub(); } catch (e) { /* ignore */ } } unsub = null; subKey = null; }
  function subscribe(key) {
    if (subKey === key || !db) return;
    stopSub(); subKey = key;
    try {
      unsub = db.doc(docPath(key)).onSnapshot(snap => {
        if (!snap || !snap.exists || (snap.metadata && snap.metadata.hasPendingWrites)) return;
        const d = snap.data() || {};
        if (st.key !== key || d.updatedBy === tabId || d.rev === st.rev) return;
        if (typeof d.rev === 'number' && d.rev < st.rev) return;
        st.rev = Number(d.rev) || st.rev;
        remoteChanged();
      }, e => { if (e && e.code === 'revoked') fail(e); else console.warn('cloud snapshot', e); });
    } catch (e) { console.warn('cloud subscribe', e); }
  }
  function remoteChanged() {
    if (remoteToast) { try { remoteToast.remove(); } catch (e) { /* ignore */ } }
    remoteToast = H.toast('Changed on another device', { ms: 0, close: true, action: { label: 'Reload', fn: async () => {
      remoteToast = null;
      if (hasUnsaved() && !(await H.confirmDiscard('This device has changes that are not yet synced. Reloading from the cloud discards them.'))) { remoteChanged(); return; }
      await reload();
    } } });
  }
  function remoteApplied() { try { if (H && H.onRemoteLoaded) H.onRemoteLoaded(); } catch (e) { console.warn('onRemoteLoaded', e); } }
  const hasUnsaved = () => !!timer || busy > 0 || status === 'error' || (H && H.isLocalDirty && H.isLocalDirty());
  async function reload() {
    return enqueue(async () => {
      const key = keyOf(), l = await loadCloud(key);
      if (!l) { H.toast('No cloud copy found for this project', 'err'); return; }
      clearTimeout(timer); timer = 0;
      H.applyProject(l.project); seed(l); subscribe(key); H.toast('Loaded from cloud', 'ok'); settle(); remoteApplied();
    });
  }

  /* ---------------------------------------------------------------- open other graph */
  async function list() {
    if (!db) return [];
    const c = await op(() => db.collection('graphs').get());
    return ((c && c.docs) || []).map(d => { const x = d.data() || {}; return { id: d.id, pluginName: (x.project && x.project.pluginName) || d.id, name: (x.project && x.project.name) || '', updatedAt: x.updatedAt || '' }; })
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }
  function open(id) {
    return enqueue(async () => {
      if (timer || st.key) { clearTimeout(timer); timer = 0; await flush(); }
      const l = await loadCloud(id);
      if (!l) { H.toast('Cloud graph not found', 'err'); return; }
      H.applyProject(l.project); seed(l); subscribe(l.key); H.toast('Opened cloud graph "' + id + '"', 'ok'); settle();
    });
  }

  /* ---------------------------------------------------------------- start */
  async function connect() {
    const S = store();
    const key = keyOf(), l = await loadCloud(key);
    if (!l) { st = { key, hashes: new Map(), projHash: '', rev: 0, stale: [] }; await flush(); subscribe(key); return; }
    seed(l);
    const cloudAt = Date.parse(l.doc.updatedAt) || 0;
    const localAt = H.isLocalDirty && H.isLocalDirty() ? Infinity : ((S && S.savedAt && S.savedAt()) || 0);
    if (projCanon(l.project) === projCanon(H.getProject())) { if (S && S.setSavedAt && localAt < cloudAt) S.setSavedAt(l.doc.updatedAt); }
    else if (cloudAt > localAt) { H.applyProject(l.project); seed(l); H.toast('Loaded from cloud', 'ok'); remoteApplied(); }
    else await flush();
    subscribe(key);
  }
  async function init(hooks) {
    if (started) return; started = true; H = hooks;
    if (!root.claude || typeof root.claude.use !== 'function') { setStatus('local', 'Not running inside claude.ai; changes are saved in this browser only'); return; }
    downloads();
    let d = null, u = null;
    try {
      [d, u] = await Promise.all([
        Promise.race([root.claude.use('db'), sleep(10500).then(() => null)]).catch(() => null),
        Promise.race([root.claude.use('user'), sleep(10500).then(() => null)]).catch(() => null)]);
    } catch (e) { d = null; }
    if (u && typeof u === 'object') userName = String(u.name || u.displayName || '').slice(0, 60);
    if (!d || typeof d.doc !== 'function') { setStatus('local', 'Cloud storage is not available in this app; changes are saved in this browser only'); return; }
    db = d; setStatus('syncing', 'Connecting to cloud');
    await enqueue(connect); settle();
  }

  return { init, notifyChange, retry, renamed, list, open, reload, flushNow, hasUnsaved, status: statusNow, available: () => !!db && !revoked,
    downloads, downloadsSync, allowedExt, tabId, _safeId: safeId };
});
