/*
 * Skill Graph Studio — Workspaces (SGWorkspace). Disk sync through the Claude desktop app's `desktop.fs`.
 * No DOM. Every operation degrades to a no-op when `desktop` / `desktop.fs` is absent (browser, phone, artifact
 * panel): status().available === false and scan/plan/apply return { available:false, ... } without throwing.
 *
 * Decisions:
 *  - Roots: [{id, label, path}]. Persisted in localStorage ('skillgraph:workspace:v1') AND in
 *    project.project.workspace.roots (the cloud document carries the project meta but not unknown top-level keys,
 *    so `project.project.workspace` is where cloud-sync can see it). getRoots(project) = local roots + roots that only
 *    the project knows (flag `fromProject`). Paths are stored with forward slashes ('C:/R_projects'); `~/` and
 *    %USERPROFILE% are expanded at use time (desktop.os.homedir()).
 *  - Origin: node.origin = {rootId, dir, kind:'skill'|'agent', file?}; `dir` is relative to the root (no '..').
 *    SGCore keeps unknown node fields (newNode copies props), and the cloud stores nodes whole, so origins travel
 *    with the node. Origins from the cloud are untrusted: every disk path is rebuilt with safeJoin().
 *  - Virtual paths for SGCore.importFiles: skills/<name>/..., agents/<name>.md, one merged .mcp.json. name = the
 *    frontmatter name, else the folder/file name. Identical duplicate => first kept, flag 'duplicate'. Same name
 *    with different content => `name-2`, `name-3` (frontmatter name rewritten), flag 'collision'.
 *  - Line endings: disk text is read as LF; plan compares LF-normalised text; apply writes CRLF when the file being
 *    replaced used CRLF (new files: LF).
 *  - apply never deletes. Overwritten files are copied to <file>.bak-YYYYMMDD-HHMMSS first (scan ignores them).
 *    Before overwriting, the file is re-read and must still match what plan() saw (else skipped: changed-since-plan).
 *  - Connectors (.mcp.json) are scanned and merged into the graph but plan/apply do not write them back.
 */
(function (root, factory) {
  const m = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGWorkspace = m;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const KEY = 'skillgraph:workspace:v1';
  const MAX_TEXT = 1024 * 1024;
  const MAX_DEPTH = 8;
  const SLICE_MS = 12;
  const SKIP_DIRS = new Set(['node_modules', '.git', 'renv', '.rproj.user', 'packrat', 'build', 'dist', 'out', 'target', '__pycache__',
    '.venv', 'venv', '.tox', '.idea', '.vscode', '.next', '.cache', '$recycle.bin', 'system volume information']);
  const BAK_RE = /\.bak-\d{8}-\d{6}(-\d+)?$/;
  const GRAPH_REL = '.claude/skillgraph.json'; // the graph file, saved next to the project's skills

  let injected = null;      // {desktop, storage} for tests / explicit wiring
  let desk = undefined;     // cached desktop namespace (null = absent)

  function core() {
    if (typeof SGCore !== 'undefined') return SGCore;
    if (root && root.SGCore) return root.SGCore;
    return require('./core.js');
  }

  // ───────────────────────────── desktop access ─────────────────────────────
  // init({desktop, storage}) lets tests / the host inject the namespace; with no argument it asks window.claude.
  async function init(opts) {
    if (opts && ('desktop' in opts || 'storage' in opts)) { injected = { desktop: opts.desktop, storage: opts.storage }; desk = undefined; }
    return status();
  }
  async function getDesktop() {
    if (injected && injected.desktop !== undefined) return injected.desktop || null;
    if (desk !== undefined) return desk;
    try { desk = (root && root.claude && root.claude.use) ? ((await root.claude.use('desktop')) || null) : null; } catch (e) { desk = null; }
    return desk;
  }
  async function getFs() { const d = await getDesktop(); return d && d.fs ? d.fs : null; }
  function storage() {
    if (injected && injected.storage !== undefined) return injected.storage;
    try { return root && root.localStorage ? root.localStorage : null; } catch (e) { return null; }
  }

  // {available, reason, permission, platform, canInstall}
  async function status() {
    const d = await getDesktop();
    const out = { available: false, reason: '', permission: 'unavailable', platform: '', canInstall: false };
    if (!d) { out.reason = 'no-desktop'; return out; }
    try { if (d.install && (await d.install.state()) === 'available') out.canInstall = true; } catch (e) { /* ignore */ }
    if (!d.fs) { out.reason = 'no-fs'; return out; }
    out.available = true;
    try { if (d.permissions) out.permission = await d.permissions.state('full-access'); else out.permission = 'granted'; } catch (e) { /* ignore */ }
    try { if (d.os && d.os.platform) out.platform = await d.os.platform(); } catch (e) { /* ignore */ }
    if (out.permission === 'denied') out.reason = 'permission-denied';
    else if (out.permission === 'unavailable') out.reason = 'permission-unavailable';
    return out;
  }
  // Call from a click handler. Resolves the new status.
  async function requestAccess() {
    const d = await getDesktop();
    if (d && d.permissions) { try { await d.permissions.request(['full-access']); } catch (e) { /* ENOTSUP while hidden */ } }
    return status();
  }
  async function manageAccess() { const d = await getDesktop(); if (d && d.permissions) { try { await d.permissions.manage(); } catch (e) { /* ignore */ } } return status(); }
  async function install() { const d = await getDesktop(); return d && d.install ? d.install.request() : 'unavailable'; }

  // ───────────────────────────── paths ─────────────────────────────
  const isWin = (p) => /^[A-Za-z]:/.test(p) || p.startsWith('//');
  const normPath = (p) => {
    let s = String(p == null ? '' : p).replace(/\\/g, '/');
    const unc = s.startsWith('//');
    s = s.replace(/\/{2,}/g, '/');
    if (unc) s = '/' + s;
    if (s.length > 1 && !/^[A-Za-z]:\/$/.test(s)) s = s.replace(/\/+$/, '');
    return s;
  };
  const base = (p) => normPath(p).split('/').filter(Boolean).pop() || '';
  const dirname = (p) => { const s = normPath(p); const i = s.lastIndexOf('/'); const d = i <= 0 ? s.slice(0, i + 1) : s.slice(0, i); return /^[A-Za-z]:$/.test(d) ? d + '/' : d; };
  const join = (a, b) => (b ? normPath(a).replace(/\/+$/, '') + '/' + String(b).replace(/^\/+/, '') : normPath(a));
  const keyOf = (p) => (isWin(p) ? p.toLowerCase() : p);

  // Lexical normalisation: collapses '.' segments; returns null when a '..' remains (never allowed).
  function cleanAbs(p) {
    const s = normPath(p);
    if (!s || s.includes('\0')) return null;
    const parts = s.split('/');
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (seg === '..') return null;
      if (seg === '.' || (seg === '' && i > 0)) continue;
      out.push(seg);
    }
    return out.join('/') || '/';
  }
  // rel must be a clean relative path: no '..', no absolute, no drive letter.
  function cleanRel(rel) {
    const s = String(rel == null ? '' : rel).replace(/\\/g, '/').replace(/^\.\//, '');
    if (!s || s.includes('\0') || s.startsWith('/') || /^[A-Za-z]:/.test(s)) return null;
    const segs = s.split('/').filter((x) => x !== '' && x !== '.');
    if (!segs.length || segs.some((x) => x === '..')) return null;
    return segs.join('/');
  }
  function safeJoin(rootAbs, rel) {
    const r = cleanAbs(rootAbs), c = cleanRel(rel);
    if (!r || !c) return null;
    return r.replace(/\/+$/, '') + '/' + c;
  }
  // true when `target` lies strictly inside one of `rootPaths` (absolute, already expanded) — lexical check.
  function isInside(rootAbs, target) {
    const r = cleanAbs(rootAbs), t = cleanAbs(target);
    if (!r || !t) return false;
    const rk = keyOf(r).replace(/\/+$/, ''), tk = keyOf(t);
    return tk.length > rk.length && tk.startsWith(rk + '/');
  }
  function isSafeTarget(target, rootPaths) { return (rootPaths || []).some((r) => isInside(r, target)); }

  async function homedir() {
    const d = await getDesktop();
    try { return d && d.os && d.os.homedir ? normPath(await d.os.homedir()) : ''; } catch (e) { return ''; }
  }
  async function expandPath(p) {
    let s = normPath(p);
    if (/^~(\/|$)/.test(s) || /^%(USERPROFILE|HOME)%/i.test(s)) {
      const h = await homedir();
      if (h) s = h + s.replace(/^~|^%(USERPROFILE|HOME)%/i, '');
    }
    return s;
  }

  // ───────────────────────────── roots ─────────────────────────────
  function rid() { return 'r_' + Math.random().toString(36).slice(2, 8).padEnd(6, '0'); }
  function cleanRoot(r) {
    const path = normPath(r && r.path);
    return { id: String((r && r.id) || rid()), label: String((r && r.label) || base(path) || path), path };
  }
  function readLocal() {
    try { const s = storage() && storage().getItem(KEY); const j = s ? JSON.parse(s) : null; return j && Array.isArray(j.roots) ? j.roots.map(cleanRoot).filter((r) => r.path) : []; } catch (e) { return []; }
  }
  function writeLocal(roots) { try { const s = storage(); if (s) s.setItem(KEY, JSON.stringify({ roots: roots.map(({ id, label, path }) => ({ id, label, path })) })); return !!s; } catch (e) { return false; } }
  function projectRoots(project) {
    const w = project && project.project && project.project.workspace;
    return w && Array.isArray(w.roots) ? w.roots.map(cleanRoot).filter((r) => r.path) : [];
  }
  // Local roots first (they are this device's truth), then roots only the project knows (marked fromProject).
  function getRoots(project) {
    const local = readLocal(), seen = new Set(local.map((r) => r.id));
    const out = local.slice();
    for (const r of projectRoots(project)) if (!seen.has(r.id)) { seen.add(r.id); out.push(Object.assign({}, r, { fromProject: true })); }
    return out;
  }
  function setRoots(project, roots) {
    const list = roots.map(cleanRoot);
    writeLocal(list);
    if (project) {
      project.project = project.project || {};
      project.project.workspace = Object.assign({}, project.project.workspace, { roots: list });
    }
    return list;
  }
  // Same path (case-insensitive on drive paths) returns the existing root.
  function addRoot(project, { label, path }) {
    const p = normPath(path);
    if (!p) return { error: 'Empty path' };
    const all = getRoots(project);
    const dup = all.find((r) => keyOf(r.path) === keyOf(p));
    if (dup) return { root: dup, existing: true };
    const root0 = cleanRoot({ label, path: p });
    setRoots(project, all.map(({ id, label: l, path: pa }) => ({ id, label: l, path: pa })).concat(root0));
    return { root: root0 };
  }
  function removeRoot(project, id) {
    const all = getRoots(project);
    if (!all.some((r) => r.id === id)) return { error: 'Unknown root' };
    setRoots(project, all.filter((r) => r.id !== id));
    return { removed: id };
  }
  function renameRoot(project, id, label) {
    const all = getRoots(project);
    const r = all.find((x) => x.id === id);
    if (!r) return { error: 'Unknown root' };
    r.label = String(label || '').trim() || r.label;
    setRoots(project, all);
    return { root: r };
  }
  async function resolveRoots(roots) {
    const out = [];
    for (const r of roots || []) out.push(Object.assign({}, r, { abs: cleanAbs(await expandPath(r.path)) || '' }));
    return out;
  }

  // ───────────────────────────── helpers: yielding, text, hashing ─────────────────────────────
  function Ticker(opts, init) {
    let last = Date.now(), lastProg = 0;
    const t = {
      stats: init || {},
      cancelled: () => !!(opts && (opts.signal && opts.signal.aborted)),
      async tick(extra) {
        const now = Date.now();
        if (opts && opts.onProgress && now - lastProg > 100) { lastProg = now; try { opts.onProgress(Object.assign({}, t.stats, extra)); } catch (e) { /* ignore */ } }
        if (now - last > SLICE_MS) { await new Promise((r) => setTimeout(r, 0)); last = Date.now(); }
      },
      done(extra) { if (opts && opts.onProgress) { try { opts.onProgress(Object.assign({}, t.stats, extra, { done: true })); } catch (e) { /* ignore */ } } },
    };
    return t;
  }
  const hash = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16) + ':' + s.length; };
  const lf = (s) => String(s).replace(/\r\n/g, '\n');
  const errCode = (e) => { const m = String((e && e.message) || e || ''); const x = /^([A-Z]{3,}[A-Z0-9_]*)\b/.exec(m); return x ? x[1] : 'EUNKNOWN'; };

  // → {text} | {skipped: 'too-large'|'binary'|'unreadable', detail}
  async function readText(fs, path) {
    try {
      const st = await fs.stat(path);
      if (st.size > MAX_TEXT) return { skipped: 'too-large', size: st.size };
      const bytes = await fs.readFile(path);
      const u8 = typeof bytes === 'string' ? null : bytes;
      if (u8) {
        const n = Math.min(u8.length, 8000);
        for (let i = 0; i < n; i++) if (u8[i] === 0) return { skipped: 'binary' };
        let t;
        try { t = new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { return { skipped: 'binary' }; }
        return { text: lf(t.replace(/^\uFEFF/, '')), crlf: t.includes('\r\n') };
      }
      return { text: lf(bytes) };
    } catch (e) { return { skipped: 'unreadable', detail: errCode(e) }; }
  }
  async function readDir(fs, path) { try { return await fs.readdir(path); } catch (e) { return null; } }

  // All regular files under dir (relative paths), skipping SKIP_DIRS, symlinks and backups.
  async function listFiles(fs, dir, tk, depth) {
    const out = [];
    const walk = async (d, rel, lvl) => {
      const ents = await readDir(fs, d);
      if (!ents) return;
      for (const e of ents.slice().sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (tk && tk.cancelled()) return;
        if (e.isSymbolicLink) continue;
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory) { if (!SKIP_DIRS.has(e.name.toLowerCase()) && lvl < (depth || MAX_DEPTH)) await walk(join(d, e.name), r, lvl + 1); }
        else if (e.isFile && !BAK_RE.test(e.name)) out.push(r);
        if (tk) await tk.tick();
      }
    };
    await walk(dir, '', 0);
    return out;
  }

  // ───────────────────────────── scan ─────────────────────────────
  function fmName(text) {
    try { const d = core().parseFrontmatter(text).data; return d && d.name ? String(d.name).trim() : ''; } catch (e) { return ''; }
  }
  const safeName = (s) => String(s || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  // Rewrites `name:` inside the leading frontmatter block (adds one when missing).
  function setFmName(text, name) {
    const m = /^(---[ \t]*\n)([\s\S]*?)(\n---[ \t]*(?:\n|$))/.exec(text);
    if (!m) return text;
    const body = /^name[ \t]*:.*$/m.test(m[2]) ? m[2].replace(/^name[ \t]*:.*$/m, 'name: ' + name) : 'name: ' + name + '\n' + m[2];
    return m[1] + body + m[3] + text.slice(m[0].length);
  }

  /*
   * scan(roots, {onProgress, signal}) → {
   *   available, files:{virtualPath: text}, origins:{name: {rootId, absDir, relDir, kind, file?}},
   *   items:[{kind, name, diskName, rootId, rootLabel, absDir, relDir, absFile, status:'ok'|'duplicate'|'collision', ...}],
   *   flags:[{type:'duplicate'|'collision'|'skipped-file'|'root-error'|'depth-limit'|'mcp-conflict', ...}],
   *   stats:{dirs, skills, agents, mcp, files, ms}, cancelled }
   * Progress callback gets {root, dirs, skills, agents, mcp, current, done?} about every 100 ms.
   */
  async function scan(roots, opts) {
    opts = opts || {};
    const res = { available: false, files: {}, origins: {}, items: [], flags: [], stats: { dirs: 0, skills: 0, agents: 0, mcp: 0, files: 0, ms: 0 }, cancelled: false };
    const fs = await getFs();
    if (!fs) return res;
    res.available = true;
    const t0 = Date.now();
    const tk = Ticker(opts, res.stats);
    const rs = await resolveRoots(roots || []);
    const seenDirs = new Set();
    const found = []; // raw units in discovery order
    const mcpRaw = [];

    for (const r of rs) {
      if (!r.abs) { res.flags.push({ type: 'root-error', rootId: r.id, message: `Unusable root path "${r.path}"` }); continue; }
      const top = await readDir(fs, r.abs);
      if (!top) { res.flags.push({ type: 'root-error', rootId: r.id, message: `Cannot read ${r.path}` }); continue; }
      let depthCut = 0;
      const stack = [{ abs: r.abs, rel: '', depth: 0, ents: top }];
      while (stack.length) {
        if (tk.cancelled()) { res.cancelled = true; break; }
        const cur = stack.pop();
        const dk = keyOf(cur.abs);
        if (seenDirs.has(dk)) continue;
        seenDirs.add(dk);
        const ents = cur.ents || await readDir(fs, cur.abs);
        if (!ents) continue;
        res.stats.dirs++;
        await tk.tick({ root: r.label, current: cur.abs });
        const names = new Map(ents.map((e) => [e.name.toLowerCase(), e]));
        const skillMd = ents.find((e) => e.isFile && /^skill\.md$/i.test(e.name));
        if (skillMd) {
          found.push({ kind: 'skill', root: r, abs: cur.abs, rel: cur.rel, mdName: skillMd.name });
          res.stats.skills++;
          continue; // a skill folder is a leaf for discovery
        }
        // agents
        const agentsDir = names.get('agents');
        if (agentsDir && agentsDir.isDirectory) {
          const isClaude = base(cur.abs).toLowerCase() === '.claude';
          let isPlugin = false;
          const cp = names.get('.claude-plugin');
          if (cp && cp.isDirectory) { const ce = await readDir(fs, join(cur.abs, cp.name)); isPlugin = !!(ce && ce.some((e) => e.isFile && e.name.toLowerCase() === 'plugin.json')); }
          if (isClaude || isPlugin) {
            const ae = (await readDir(fs, join(cur.abs, agentsDir.name))) || [];
            for (const a of ae.filter((e) => e.isFile && /\.md$/i.test(e.name) && !BAK_RE.test(e.name))) {
              found.push({ kind: 'agent', root: r, abs: join(cur.abs, agentsDir.name), rel: cur.rel ? cur.rel + '/' + agentsDir.name : agentsDir.name, file: a.name });
              res.stats.agents++;
            }
          }
        }
        const mcp = names.get('.mcp.json');
        if (mcp && mcp.isFile) { mcpRaw.push({ root: r, abs: join(cur.abs, mcp.name), rel: cur.rel }); res.stats.mcp++; }
        for (const e of ents) {
          if (!e.isDirectory || e.isSymbolicLink || SKIP_DIRS.has(e.name.toLowerCase())) continue;
          if (cur.depth >= MAX_DEPTH) { depthCut++; continue; }
          stack.push({ abs: join(cur.abs, e.name), rel: cur.rel ? cur.rel + '/' + e.name : e.name, depth: cur.depth + 1 });
        }
      }
      if (depthCut) res.flags.push({ type: 'depth-limit', rootId: r.id, message: `${depthCut} folder(s) deeper than ${MAX_DEPTH} levels were not scanned in ${r.label}` });
      if (res.cancelled) break;
    }

    // read the units
    const byName = { skill: new Map(), agent: new Map() }; // name → [{sig, finalName}]
    const taken = new Set();
    const uniqueName = (kind, want) => {
      let n = want, i = 2;
      while (taken.has(kind + ':' + n)) n = want + '-' + i++;
      return n;
    };
    for (const u of found) {
      if (tk.cancelled()) { res.cancelled = true; break; }
      if (u.kind === 'skill') {
        const rel = await listFiles(fs, u.abs, tk);
        const content = {};
        for (const f of rel) {
          const isMain = f.toLowerCase() === u.mdName.toLowerCase();
          const rd = await readText(fs, join(u.abs, f));
          if (rd.skipped) { res.flags.push({ type: 'skipped-file', rootId: u.root.id, path: join(u.abs, f), reason: rd.skipped, message: `${f}: ${rd.skipped}` }); if (!isMain) continue; }
          if (rd.text != null) { content[isMain ? 'SKILL.md' : f] = rd.text; res.stats.files++; }
          await tk.tick({ current: join(u.abs, f) });
        }
        if (content['SKILL.md'] == null) continue;
        addUnit(u, 'skill', content, fmName(content['SKILL.md']) || base(u.abs));
      } else {
        const abs = join(u.abs, u.file);
        const rd = await readText(fs, abs);
        if (rd.skipped) { res.flags.push({ type: 'skipped-file', rootId: u.root.id, path: abs, reason: rd.skipped, message: `${u.file}: ${rd.skipped}` }); continue; }
        res.stats.files++;
        addUnit(u, 'agent', { [u.file]: rd.text }, fmName(rd.text) || u.file.replace(/\.md$/i, ''));
      }
    }

    function addUnit(u, kind, content, rawName) {
      const diskName = safeName(rawName) || 'unnamed';
      const sig = JSON.stringify(Object.keys(content).sort().map((k) => [k, content[k]]));
      const list = byName[kind].get(diskName) || [];
      const where = { rootId: u.root.id, rootLabel: u.root.label, absDir: u.abs, relDir: u.rel };
      const dup = list.find((x) => x.sig === sig);
      const item = Object.assign({ kind, name: diskName, diskName, status: 'ok' }, where, kind === 'agent' ? { file: u.file, absFile: join(u.abs, u.file) } : { absFile: join(u.abs, u.mdName) });
      if (dup) {
        item.status = 'duplicate'; item.dupOf = dup.finalName;
        const first = res.items.find((x) => x.kind === kind && x.name === dup.finalName);
        res.flags.push({ type: 'duplicate', kind, name: dup.finalName, message: `${kind} "${dup.finalName}" exists identically in ${first ? first.absDir : '?'} and ${u.abs}; kept the first`, locations: [first && first.absDir, u.abs].filter(Boolean) });
        res.items.push(item);
        return;
      }
      let finalName = diskName;
      if (taken.has(kind + ':' + diskName)) {
        finalName = uniqueName(kind, diskName);
        item.status = 'collision'; item.name = finalName; item.renamedFrom = diskName;
        res.flags.push({ type: 'collision', kind, name: diskName, renamedTo: finalName, message: `${kind} "${diskName}" differs between locations; ${u.abs} imported as "${finalName}"`, locations: [u.abs] });
      }
      taken.add(kind + ':' + finalName);
      list.push({ sig, finalName }); byName[kind].set(diskName, list);
      if (kind === 'skill') {
        for (const k of Object.keys(content)) {
          const text = k === 'SKILL.md' && finalName !== rawName ? setFmName(content[k], finalName) : content[k];
          res.files[`skills/${finalName}/${k}`] = text;
        }
        res.origins[finalName] = { rootId: u.root.id, absDir: u.abs, relDir: u.rel, kind: 'skill' };
      } else {
        const text = finalName !== rawName ? setFmName(content[u.file], finalName) : content[u.file];
        res.files[`agents/${finalName}.md`] = text;
        res.origins[finalName] = { rootId: u.root.id, absDir: u.abs, relDir: u.rel, kind: 'agent', file: u.file };
      }
      res.items.push(item);
    }

    // .mcp.json files → one merged virtual file
    const servers = {};
    for (const m of mcpRaw) {
      if (tk.cancelled()) { res.cancelled = true; break; }
      const rd = await readText(fs, m.abs);
      if (rd.skipped) { res.flags.push({ type: 'skipped-file', rootId: m.root.id, path: m.abs, reason: rd.skipped, message: `.mcp.json: ${rd.skipped}` }); continue; }
      let j = null;
      try { j = JSON.parse(rd.text); } catch (e) { res.flags.push({ type: 'skipped-file', rootId: m.root.id, path: m.abs, reason: 'invalid-json', message: '.mcp.json: invalid JSON' }); continue; }
      for (const [name, cfg] of Object.entries((j && j.mcpServers) || {})) {
        if (!(name in servers)) { servers[name] = cfg; res.origins['mcp:' + name] = { rootId: m.root.id, absDir: m.abs.replace(/\/[^/]*$/, ''), relDir: m.rel, kind: 'mcp', file: '.mcp.json' }; res.items.push({ kind: 'mcp', name, status: 'ok', rootId: m.root.id, rootLabel: m.root.label, absDir: dirname(m.abs), relDir: m.rel, absFile: m.abs }); }
        else if (JSON.stringify(servers[name]) !== JSON.stringify(cfg)) res.flags.push({ type: 'mcp-conflict', name, message: `MCP server "${name}" is configured differently in ${m.abs}; kept the first`, locations: [m.abs] });
      }
    }
    if (Object.keys(servers).length) res.files['.mcp.json'] = JSON.stringify({ mcpServers: servers }, null, 2) + '\n';

    // the saved graph (arrows, positions, notes) of the first root that has one
    for (const r of rs) {
      if (!r.abs || res.graphFile) continue;
      const abs = safeJoin(r.abs, GRAPH_REL);
      if (!abs || !(await fs.exists(abs))) continue;
      const rd = await readText(fs, abs);
      if (rd.text == null) continue;
      try { JSON.parse(rd.text); res.files['skillgraph.json'] = rd.text; res.graphFile = { rootId: r.id, abs }; } catch (e) { res.flags.push({ type: 'skipped-file', rootId: r.id, path: abs, reason: 'invalid-json', message: 'skillgraph.json: invalid JSON' }); }
    }

    res.stats.ms = Date.now() - t0;
    tk.done({ finished: true });
    return res;
  }

  // ───────────────────────────── merge into project ─────────────────────────────
  /*
   * mergeIntoProject(project, scanResult, {overwrite:false}) mutates `project`.
   * New names are added with node.origin; existing same-name nodes only receive an origin when they have none
   * (overwrite:true also replaces their content from disk, keeping id/x/y/notes).
   * Returns {added:[names], updated:[names], originSet:[names], kept:[names], edges:n, warnings:[...]}.
   */
  function mergeIntoProject(project, scanRes, opts) {
    opts = opts || {};
    const C = core();
    const rep = { added: [], updated: [], originSet: [], kept: [], edges: 0, warnings: [] };
    if (!scanRes || !scanRes.files || !Object.keys(scanRes.files).length) return rep;
    const imp = C.importFiles(scanRes.files);
    rep.warnings = (imp.warnings || []).slice();
    project.nodes = project.nodes || []; project.edges = project.edges || [];
    const isUnit = (n) => n.type !== 'connector' && n.type !== 'parallel';
    const byKey = new Map(project.nodes.map((n) => [n.type === 'agent' ? 'agent:' + n.name : n.type === 'connector' ? 'mcp:' + n.server : 'skill:' + n.name, n]));
    const ids = new Set(project.nodes.map((n) => n.id));
    const map = new Map(); // imported id → project node
    const maxY = project.nodes.reduce((m, n) => Math.max(m, n.y || 0), 0);
    const keepPos = !project.nodes.length && !!scanRes.files['skillgraph.json']; // a saved graph restores its layout
    let placed = 0;
    for (const n of imp.project.nodes) {
      if (n.type === 'parallel') continue;
      const k = n.type === 'agent' ? 'agent:' + n.name : n.type === 'connector' ? 'mcp:' + n.server : 'skill:' + n.name;
      const o = n.type === 'connector' ? scanRes.origins['mcp:' + n.server] : scanRes.origins[n.name];
      const origin = o ? (o.kind === 'agent' ? { rootId: o.rootId, dir: o.relDir, kind: 'agent', file: o.file } : o.kind === 'mcp' ? { rootId: o.rootId, dir: o.relDir, kind: 'mcp', file: '.mcp.json' } : { rootId: o.rootId, dir: o.relDir, kind: 'skill' }) : null;
      const ex = byKey.get(k);
      if (ex) {
        map.set(n.id, ex);
        if (opts.overwrite && isUnit(n)) {
          const keep = { id: ex.id, x: ex.x, y: ex.y, notes: ex.notes, origin: origin || ex.origin };
          for (const key of Object.keys(ex)) delete ex[key];
          Object.assign(ex, C.newNode(n.type, Object.assign({}, n, keep)));
          rep.updated.push(n.name);
        } else if (origin && isUnit(n) && !ex.origin) { ex.origin = origin; rep.originSet.push(n.name); }
        else rep.kept.push(n.name || n.server);
        // A kept node still learns how its file looks on disk now, so saving does not reformat untouched files.
        if (isUnit(n) && !opts.overwrite) for (const f of ['srcFront', 'srcNoRes', 'srcNoEol']) { if (n[f] === undefined) delete ex[f]; else ex[f] = n[f]; }
        continue;
      }
      const node = C.newNode(n.type, n);
      if (ids.has(node.id)) node.id = C.uid('n');
      ids.add(node.id);
      if (origin) node.origin = origin;
      if (!keepPos) { node.x = (placed % 4) * 340; node.y = maxY + 220 + 110 * Math.floor(placed / 4); }
      placed++;
      project.nodes.push(node);
      map.set(n.id, node);
      rep.added.push(n.name || n.server);
    }
    for (const e of imp.project.edges) {
      const a = map.get(e.from), b = map.get(e.to);
      if (!a || !b) continue;
      if (project.edges.some((x) => x.from === a.id && x.to === b.id && x.kind === e.kind)) continue;
      project.edges.push(C.newEdge(a.id, b.id, e.kind, { condition: e.condition, tool: e.tool, order: e.order })); rep.edges++;
    }
    return rep;
  }

  // ───────────────────────────── diff ─────────────────────────────
  // Simple unified diff (context 3). Falls back to a full replace for very large inputs.
  function diffLines(a, b, label) {
    a = lf(a); b = lf(b);
    if (a === b) return '';
    const sp = (x) => (x === '' ? [] : x.replace(/\n$/, '').split('\n'));
    const A = sp(a), B = sp(b);
    let s = 0;
    while (s < A.length && s < B.length && A[s] === B[s]) s++;
    let ea = A.length, eb = B.length;
    while (ea > s && eb > s && A[ea - 1] === B[eb - 1]) { ea--; eb--; }
    const ma = A.slice(s, ea), mb = B.slice(s, eb);
    const ops = []; // {t:' '|'-'|'+', s}
    for (let i = 0; i < s; i++) ops.push({ t: ' ', s: A[i] });
    if (ma.length * mb.length > 4e6) { for (const x of ma) ops.push({ t: '-', s: x }); for (const x of mb) ops.push({ t: '+', s: x }); }
    else {
      const n = ma.length, m = mb.length, W = m + 1;
      const L = new Uint32Array((n + 1) * W);
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i * W + j] = ma[i] === mb[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (ma[i] === mb[j]) { ops.push({ t: ' ', s: ma[i] }); i++; j++; }
        else if (L[(i + 1) * W + j] >= L[i * W + j + 1]) ops.push({ t: '-', s: ma[i++] });
        else ops.push({ t: '+', s: mb[j++] });
      }
      while (i < n) ops.push({ t: '-', s: ma[i++] });
      while (j < m) ops.push({ t: '+', s: mb[j++] });
    }
    for (let i = ea; i < A.length; i++) ops.push({ t: ' ', s: A[i] });
    const CTX = 3, out = [`--- ${label ? 'a/' + label : 'a'}`, `+++ ${label ? 'b/' + label : 'b'}`];
    const idx = [];
    ops.forEach((o, i) => { if (o.t !== ' ') idx.push(i); });
    if (!idx.length) return out.join('\n') + '\n\\ only the final newline differs\n';
    let k = 0;
    while (k < idx.length) {
      let lo = Math.max(0, idx[k] - CTX), hi = Math.min(ops.length - 1, idx[k] + CTX);
      while (k + 1 < idx.length && idx[k + 1] - CTX <= hi + 1) { k++; hi = Math.min(ops.length - 1, idx[k] + CTX); }
      k++;
      let oa = 1, ob = 1;
      for (let i = 0; i < lo; i++) { if (ops[i].t !== '+') oa++; if (ops[i].t !== '-') ob++; }
      let ca = 0, cb = 0;
      const body = [];
      for (let i = lo; i <= hi; i++) { const o = ops[i]; if (o.t !== '+') ca++; if (o.t !== '-') cb++; body.push(o.t + o.s); }
      out.push(`@@ -${ca ? oa : oa - 1},${ca} +${cb ? ob : ob - 1},${cb} @@`, ...body);
    }
    return out.join('\n') + '\n';
  }

  // ───────────────────────────── plan ─────────────────────────────
  const skillLike = (n) => n && ['skill', 'router', 'ref', 'meta'].includes(n.type);

  /*
   * plan(project, {roots, assign:{nodeId: rootId}, onProgress, signal}) → async [{
   *   nodeId, name, kind, path (absolute main file), rootId, status:'new'|'changed'|'unchanged'|'deleted-on-disk'|'needs-root',
   *   reason?, diff (all changed files, unified), files:[{rel, abs, status, diff, text, diskHash}], orphans:[rel] }]
   * Returns [] with `available:false` semantics via planInfo() when desktop is absent: plan() itself returns [] then.
   * `assign` gives origin-less nodes a target root (new skills go to <root>/.claude/skills/<name>, agents to
   * <root>/.claude/agents/<name>.md); without it they are 'needs-root'.
   */
  async function plan(project, opts) {
    opts = opts || {};
    const fs = await getFs();
    const out = [];
    out.available = !!fs;
    if (!fs) return out;
    const C = core();
    const norm = C.normalizeProject(project);
    const compiled = C.compileProject(norm);
    const roots = await resolveRoots(opts.roots || getRoots(project));
    const byId = new Map(roots.map((r) => [r.id, r]));
    const tk = Ticker(opts, { planned: 0 });
    for (const n of norm.nodes) {
      if (!skillLike(n) && n.type !== 'agent') continue;
      if (tk.cancelled()) break;
      const isAgent = n.type === 'agent';
      const rawNode = (project.nodes || []).find((x) => x.id === n.id) || n;
      let origin = rawNode.origin, assigned = false;
      const item = { nodeId: n.id, name: n.name, kind: isAgent ? 'agent' : 'skill', path: '', rootId: '', status: 'needs-root', diff: '', files: [], orphans: [] };
      if (!origin && opts.assign && opts.assign[n.id]) {
        const nm = safeName(n.name);
        origin = isAgent ? { rootId: opts.assign[n.id], dir: '.claude/agents', kind: 'agent', file: nm + '.md' } : { rootId: opts.assign[n.id], dir: '.claude/skills/' + nm, kind: 'skill' };
        assigned = true;
      }
      if (!origin || typeof origin !== 'object') { item.reason = 'no-origin'; out.push(item); continue; }
      item.rootId = String(origin.rootId || '');
      const r = byId.get(item.rootId);
      if (!r || !r.abs) { item.reason = 'root-unknown'; out.push(item); continue; }
      const absDir = origin.dir ? safeJoin(r.abs, origin.dir) : r.abs;
      if (!absDir || (origin.dir && !isInside(r.abs, absDir))) { item.reason = 'unsafe-origin'; out.push(item); continue; }
      const rootEnts = await readDir(fs, r.abs);
      if (!rootEnts) { item.reason = 'root-unreachable'; out.push(item); continue; }
      item.originPatch = assigned ? origin : undefined;

      // compiled files for this node, keyed by path relative to the unit on disk
      const unit = [];
      if (isAgent) {
        const c = compiled[`agents/${n.name}.md`];
        const fileName = cleanRel(origin.file) || safeName(n.name) + '.md';
        if (c != null && !fileName.includes('/')) unit.push({ rel: fileName, text: c });
      } else {
        const pre = `skills/${n.name}/`;
        const omitted = new Set((n.files || []).filter((f) => f && f.cloudOmitted).map((f) => String(f.path)));
        for (const k of Object.keys(compiled)) if (k.startsWith(pre) && !omitted.has(k.slice(pre.length))) unit.push({ rel: k.slice(pre.length), text: compiled[k] });
      }
      const dirExists = origin.dir ? await fs.exists(absDir) : true;
      if (!dirExists && !assigned && !isAgent) { item.status = 'deleted-on-disk'; item.reason = 'folder-missing'; }
      for (const f of unit) {
        const abs = safeJoin(absDir, f.rel);
        if (!abs || !isInside(r.abs, abs)) continue;
        const entry = { rel: f.rel, abs, status: 'new', diff: '', text: f.text, diskHash: '' };
        let diskText = null;
        if (dirExists && await fs.exists(abs)) { const rd = await readText(fs, abs); if (rd.text != null) diskText = rd.text; else { entry.status = 'unreadable'; entry.reason = rd.skipped; } }
        if (diskText != null) {
          entry.diskHash = hash(diskText);
          entry.status = diskText === lf(f.text) ? 'unchanged' : 'changed';
          if (entry.status === 'changed') entry.diff = diffLines(diskText, f.text, f.rel);
        } else if (entry.status === 'new') entry.diff = diffLines('', f.text, f.rel);
        item.files.push(entry);
        await tk.tick();
      }
      if (!isAgent && dirExists && origin.dir) {
        const have = new Set(unit.map((u) => u.rel.toLowerCase()));
        item.orphans = (await listFiles(fs, absDir, tk)).filter((x) => !have.has(x.toLowerCase()) && !(x.toLowerCase() === 'skill.md'));
      }
      const main = item.files.find((f) => f.rel === 'SKILL.md') || item.files[0];
      item.path = main ? main.abs : absDir;
      if (item.status !== 'deleted-on-disk') {
        const mainExists = main && main.status !== 'new';
        if (!mainExists) item.status = 'new';
        else item.status = item.files.some((f) => f.status === 'changed' || f.status === 'new') ? 'changed' : 'unchanged';
      }
      item.diff = item.files.filter((f) => f.diff).map((f) => f.diff).join('\n');
      out.push(item);
      tk.stats.planned++;
    }
    // The graph itself goes to <home root>/.claude/skillgraph.json, home = the root holding most of its skills.
    const g = await graphItem(fs, project, compiled, byId);
    if (g) out.push(g);
    tk.done({ finished: true });
    return out;
  }
  function graphText(compiled) {
    const j = JSON.parse(compiled['skillgraph.json']);
    if (j.project) delete j.project.workspace; // folder paths are per device
    return JSON.stringify(j, null, 2) + '\n';
  }
  async function graphItem(fs, project, compiled, byId) {
    const count = new Map();
    for (const n of project.nodes || []) if (n.origin && byId.has(String(n.origin.rootId))) count.set(String(n.origin.rootId), (count.get(String(n.origin.rootId)) || 0) + 1);
    if (!count.size) return null;
    const homeId = Array.from(count).sort((a, b) => b[1] - a[1])[0][0];
    const r = byId.get(homeId);
    const abs = r && r.abs ? safeJoin(r.abs, GRAPH_REL) : null;
    if (!abs) return null;
    const text = graphText(compiled);
    const entry = { rel: 'skillgraph.json', abs, status: 'new', diff: '', text, diskHash: '' };
    if (await fs.exists(abs)) {
      const rd = await readText(fs, abs);
      if (rd.text == null) entry.status = 'unreadable';
      else { entry.diskHash = hash(rd.text); entry.status = rd.text === lf(text) ? 'unchanged' : 'changed'; if (entry.status === 'changed') entry.diff = diffLines(rd.text, text, 'skillgraph.json'); }
    } else entry.diff = diffLines('', text, 'skillgraph.json');
    return { nodeId: '__graph__', name: 'skillgraph.json (arrows, positions)', kind: 'graph', path: abs, rootId: homeId,
      status: entry.status === 'unreadable' ? 'unchanged' : entry.status, diff: entry.diff, files: [entry], orphans: [] };
  }

  // ───────────────────────────── apply ─────────────────────────────
  function stamp(d) {
    const p = (x, n) => String(x).padStart(n || 2, '0');
    d = d || new Date();
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  /*
   * apply(plan, {backup:true, roots, only:[nodeIds], recreateDeleted:false, now:Date}) → report
   * {available, written:[{nodeId, abs, action:'created'|'updated', backup?}], skipped:[{nodeId, abs?, reason}],
   *  errors:[{nodeId, abs, code, message}], backups:[abs], originUpdates:[{nodeId, origin}]}
   * Never deletes. Writes only inside known roots (lexical check + realpath check of the nearest existing parent).
   */
  async function apply(planItems, opts) {
    opts = opts || {};
    const rep = { available: false, written: [], skipped: [], errors: [], backups: [], originUpdates: [] };
    const fs = await getFs();
    if (!fs) return rep;
    rep.available = true;
    const backup = opts.backup !== false;
    const roots = await resolveRoots(opts.roots || getRoots(opts.project));
    const rootAbs = roots.filter((r) => r.abs).map((r) => r.abs);
    const rootById = new Map(roots.map((r) => [r.id, r]));
    const only = opts.only ? new Set(opts.only) : null;
    const suffix = '.bak-' + stamp(opts.now);
    for (const item of planItems || []) {
      if (only && !only.has(item.nodeId)) continue;
      if (item.status === 'unchanged') continue;
      if (item.status === 'needs-root') { rep.skipped.push({ nodeId: item.nodeId, reason: 'needs-root' }); continue; }
      if (item.status === 'deleted-on-disk' && !opts.recreateDeleted) { rep.skipped.push({ nodeId: item.nodeId, reason: 'deleted-on-disk' }); continue; }
      const r = rootById.get(item.rootId);
      let wroteAny = false;
      for (const f of item.files || []) {
        if (f.status === 'unchanged' || f.status === 'unreadable') continue;
        const abs = f.abs;
        if (!r || !r.abs || !isInside(r.abs, abs) || !isSafeTarget(abs, rootAbs)) { rep.skipped.push({ nodeId: item.nodeId, abs, reason: 'outside-roots' }); continue; }
        try {
          if (!(await realSafe(fs, r.abs, abs))) { rep.skipped.push({ nodeId: item.nodeId, abs, reason: 'outside-roots' }); continue; }
          const exists = await fs.exists(abs);
          let text = f.text, crlf = false, bak = '';
          if (exists) {
            const rd = await readText(fs, abs);
            if (rd.text == null) { rep.skipped.push({ nodeId: item.nodeId, abs, reason: 'unreadable' }); continue; }
            if (f.status === 'new') { rep.skipped.push({ nodeId: item.nodeId, abs, reason: 'appeared-since-plan' }); continue; }
            if (hash(rd.text) !== f.diskHash) { rep.skipped.push({ nodeId: item.nodeId, abs, reason: 'changed-since-plan' }); continue; }
            crlf = !!rd.crlf;
            if (backup) {
              bak = abs + suffix;
              for (let i = 2; await fs.exists(bak); i++) bak = abs + suffix + '-' + i;
              await fs.copyFile(abs, bak);
              rep.backups.push(bak);
            }
          } else await fs.mkdir(dirname(abs), { recursive: true });
          if (crlf) text = lf(text).replace(/\n/g, '\r\n');
          await fs.writeFile(abs, text, 'utf8');
          rep.written.push({ nodeId: item.nodeId, abs, action: exists ? 'updated' : 'created', backup: bak || undefined });
          wroteAny = true;
        } catch (e) { rep.errors.push({ nodeId: item.nodeId, abs, code: errCode(e), message: String((e && e.message) || e) }); }
      }
      if (wroteAny && item.originPatch) rep.originUpdates.push({ nodeId: item.nodeId, origin: item.originPatch });
    }
    return rep;
  }

  // The nearest existing ancestor of `target` must resolve (symlinks, junctions) to somewhere inside the root.
  async function realSafe(fs, rootAbs, target) {
    if (!fs.realpath) return true;
    try {
      let rr; try { rr = normPath(await fs.realpath(rootAbs)); } catch (e) { return true; }
      let p = dirname(target);
      while (p && p !== '/' && !(await fs.exists(p))) p = dirname(p);
      if (!p) return false;
      const rp = normPath(await fs.realpath(p));
      return keyOf(rp + '/').startsWith(keyOf(rr.replace(/\/+$/, '')) + '/');
    } catch (e) { return false; }
  }

  // ───────────────────────────── cloud ─────────────────────────────
  /*
   * pendingFromCloud(cloudProject, changedRemotely) — `changedRemotely` is true when the cloud snapshot just arrived
   * from another device (SGCloud remote change); false/undefined → nothing is read and {count:0, skipped:true}.
   * → {available, count, items:[plan items that are new|changed], plan, roots}. Uses local roots plus the roots
   * stored in the cloud project. Never writes.
   */
  async function pendingFromCloud(cloudProject, changedRemotely) {
    const res = { available: false, count: 0, items: [], plan: [], skipped: false };
    if (!changedRemotely || !cloudProject) { res.skipped = true; res.available = !!(await getFs()); return res; }
    const pl = await plan(cloudProject, { roots: getRoots(cloudProject) });
    res.available = !!pl.available;
    res.plan = pl;
    res.items = pl.filter((i) => i.kind !== 'graph' && (i.status === 'new' || i.status === 'changed'));
    res.count = res.items.length;
    return res;
  }

  return {
    init, status, requestAccess, manageAccess, install,
    getRoots, setRoots, addRoot, removeRoot, renameRoot, resolveRoots,
    scan, mergeIntoProject, plan, apply, pendingFromCloud,
    diffLines, isInside, isSafeTarget, safeJoin, normPath,
    _KEY: KEY, _MAX_DEPTH: MAX_DEPTH,
  };
});
