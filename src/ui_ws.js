  /* ================================================================== WORKSPACES UI (inlined into ui.js by build.py at the WS marker) */
  const WS = { st: null, assign: {}, roots: [], labels: new Map(), banner: null, sels: [], ready: null };
  const wsUsable = () => !!(WS.st && WS.st.available && typeof SGWorkspace !== 'undefined');
  const wsLabel = id => WS.labels.get(id) || '(unknown folder)';
  const ST_PLAIN = { changed: 'Changed', new: 'New', unchanged: 'Unchanged', 'needs-root': 'Needs a folder', 'deleted-on-disk': 'Missing on disk', unreadable: "Can't read" };
  const SKIP_PLAIN = {
    'changed-since-plan': 'The file was edited on disk after the preview. Check again.', 'appeared-since-plan': 'A file appeared on disk after the preview. Check again.',
    'outside-roots': 'Outside your folders, not written.', unreadable: "Can't read the file on disk.", 'needs-root': 'Has no folder yet.', 'deleted-on-disk': 'Folder was deleted on disk.'
  };
  const REASON_PLAIN = {
    'no-origin': 'Not linked to a folder yet.', 'root-unknown': "Linked to a folder that is not set up on this device.", 'root-unreachable': "The folder can't be opened (moved, offline or no access).",
    'unsafe-origin': 'The saved folder link looks unsafe, so it is ignored.', 'folder-missing': 'The skill folder no longer exists on disk.'
  };

  function wsRefreshRoots() {
    try { WS.roots = wsUsable() && S.project ? SGWorkspace.getRoots(S.project) : []; } catch (e) { WS.roots = []; }
    WS.labels = new Map(WS.roots.map(r => [r.id, r.label]));
  }
  function wsBadge(n) {
    if (!wsUsable() || !n.origin || !n.origin.rootId) return null;
    const l = wsLabel(n.origin.rootId);
    return h('span', { class: 'cb origin', title: l + ' / ' + (n.origin.dir || '') + (n.origin.file ? '/' + n.origin.file : '') }, l);
  }
  function wsRootsChanged() {
    scheduleSave(); wsRefreshRoots(); wsSyncSels(); renderAll();
  }

  /* ---- toolbar pieces ---- */
  function wsMakeFolders() {
    return h('button', { class: 'btn wide-only', style: 'display:none', title: 'Skill folders on this computer', onclick: () => openFolders() }, 'Folders');
  }
  function wsMakeRootSel(cls) {
    const s = h('select', { class: 'sel wsrootsel ' + (cls || ''), 'aria-label': 'Show only skills from one folder', title: 'Filter by folder' });
    s.addEventListener('change', () => { S.rootFilter = s.value; wsSyncSels(); applySearch(); });
    WS.sels.push(s); wsFillSel(s);
    return s;
  }
  function wsFillSel(s) {
    const used = new Set(S.project ? S.project.nodes.filter(n => n.origin && n.origin.rootId).map(n => n.origin.rootId) : []);
    const roots = WS.roots.filter(r => used.has(r.id));
    if (S.rootFilter && !roots.some(r => r.id === S.rootFilter)) S.rootFilter = '';
    s.replaceChildren(h('option', { value: '' }, 'All folders'), ...roots.map(r => h('option', { value: r.id }, r.label)));
    s.value = S.rootFilter || '';
    s.style.display = wsUsable() && roots.length ? '' : 'none';
  }
  function wsSyncSels() { WS.sels = WS.sels.filter(s => s.isConnected || s.dataset.keep); WS.sels.forEach(wsFillSel); }
  function wsToolbar() {
    if (tbEls.folders) tbEls.folders.style.display = wsUsable() ? '' : 'none';
    wsSyncSels();
  }
  function wsFileItems() {
    if (wsUsable()) {
      const G = guided();
      return [{ sep: true }, { header: G ? 'Your folders' : 'Workspaces' },
        { label: G ? 'Your folders…' : 'Workspace folders…', onClick: () => openFolders() },
        { label: G ? 'Find skills in my folders…' : 'Scan folders…', onClick: () => wsScanFlow() },
        { label: G ? 'Save changes to disk…' : 'Save to disk…', onClick: () => openSaveDisk() }];
    }
    const out = [{ sep: true }, { label: 'Disk folders: install as Windows app from the Claude desktop app', sub: 'Reading and saving skill folders on your computer only works in the installed desktop app.', disabled: true }];
    if (WS.st && WS.st.canInstall) out.push({ label: 'Install as app…', onClick: wsInstall });
    return out;
  }
  async function wsInstall() {
    let r = 'unavailable';
    try { r = await SGWorkspace.install(); } catch (e) { r = 'failed'; }
    toast(r === 'installed' ? 'Installed. Open it from the Claude desktop app.' : r === 'cancelled' ? 'Install cancelled.' : 'Could not install the app.', r === 'installed' ? 'ok' : '');
    try { WS.st = await SGWorkspace.status(); } catch (e) { /* ignore */ }
  }

  /* ---- shared dialog helpers ---- */
  function wsFoot(m, btns) {
    const f = m.el.querySelector('.mf');
    f.replaceChildren(...btns.filter(Boolean).map(b => h('button', { class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''), disabled: !!b.disabled, onclick: b.onClick }, b.label)));
  }
  async function wsEnsureAccess() {
    if (!WS.st) return false;
    if (WS.st.permission !== 'granted') { try { WS.st = await SGWorkspace.requestAccess(); } catch (e) { /* ignore */ } wsToolbar(); }
    return WS.st.permission === 'granted';
  }
  function wsNoAccess(title) {
    const p = WS.st && WS.st.permission;
    const box = h('div', null, h('p', null, p === 'denied' ? 'Access to files on this computer was turned off for this page.' : 'This page is not allowed to read or write files on this computer.'),
      p === 'denied' ? h('button', { class: 'btn', onclick: async () => { WS.st = await SGWorkspace.manageAccess(); wsToolbar(); } }, 'Manage access…') : h('p', { class: 'hintx' }, 'Allow it when the Claude desktop app asks, or open this graph from your own organization.'));
    modal({ title, content: box });
  }
  const wsKey = (id, rel) => id + '|' + rel;
  const wsShort = p => { p = String(p || ''); return p.length > 70 ? '…' + p.slice(-68) : p; };

  /* ---- roots dialog ---- */
  async function openFolders() {
    const G = guided();
    if (!(await wsEnsureAccess())) { wsNoAccess(G ? 'Your folders' : 'Workspace folders'); return; }
    const box = h('div', { class: 'wsbox' });
    const m = modal({ title: G ? 'Your folders' : 'Workspace folders', wide: true, content: box });
    const redraw = () => {
      wsRefreshRoots();
      const roots = WS.roots;
      const list = h('div', { class: 'wslist' }, roots.length ? roots.map(r => {
        const lab = h('input', { class: 'inp wsl', value: r.label, 'aria-label': 'Label for ' + r.path });
        lab.addEventListener('change', () => { SGWorkspace.renameRoot(S.project, r.id, lab.value); wsRootsChanged(); redraw(); });
        const nUse = S.project.nodes.filter(n => n.origin && n.origin.rootId === r.id).length;
        return h('div', { class: 'wsrow' }, lab, h('div', { class: 'wsp mono', title: r.path }, r.path),
          r.fromProject ? h('span', { class: 'chip', title: 'The path comes from the cloud copy of this graph' }, 'from cloud, not set on this device') : null,
          nUse ? h('span', { class: 'chip' }, nUse + (nUse === 1 ? ' skill' : ' skills')) : null,
          h('button', { class: 'btn sm danger', onclick: async () => {
            if (nUse && !(await confirmDlg('Remove folder', `${nUse} skill(s) are linked to "${r.label}". They stay in the graph but will need a folder before they can be saved to disk. Files on disk are not touched.`, 'Remove', true))) return;
            SGWorkspace.removeRoot(S.project, r.id); wsRootsChanged(); redraw();
          } }, 'Remove'));
      }) : h('div', { class: 'empty-state' }, G ? 'No folders yet. Add the folder where your skills live, for example your projects folder.' : 'No folders yet.'));
      const path = h('input', { class: 'inp mono', placeholder: 'C:\\Users\\you\\R_projects   or   ~/projects', 'aria-label': 'Folder path', spellcheck: 'false' });
      const label = h('input', { class: 'inp', placeholder: 'Label (optional)', 'aria-label': 'Label' });
      const doAdd = () => {
        if (!path.value.trim()) { path.focus(); return; }
        const r = SGWorkspace.addRoot(S.project, { label: label.value.trim(), path: path.value.trim() });
        if (r.error) { toast(r.error, 'err'); return; }
        if (r.existing) toast('That folder is already in the list.');
        wsRootsChanged(); redraw();
      };
      path.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
      label.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
      box.replaceChildren(
        h('p', { class: 'hintx' }, G ? 'Skill Graph Studio looks inside these folders (and their subfolders) for skills, and can save your edits back to them. Type or paste the full path.'
          : 'Paths may be typed with ~/ or %USERPROFILE%. The scan looks for SKILL.md folders, .claude/agents and .mcp.json up to 8 levels deep.'),
        list,
        h('div', { class: 'wsadd' }, path, label, h('button', { class: 'btn primary', onclick: doAdd }, 'Add folder')));
      wsFoot(m, [{ label: 'Close', onClick: () => m.close() },
        { label: G ? 'Save changes to disk…' : 'Save to disk…', disabled: !roots.length, onClick: () => { m.close(); openSaveDisk(); } },
        { label: G ? 'Find skills' : 'Scan', primary: true, disabled: !roots.length, onClick: () => { m.close(); wsScanFlow(); } }]);
    };
    redraw();
  }

  /* ---- scan ---- */
  async function wsScanFlow() {
    const G = guided();
    if (!(await wsEnsureAccess())) { wsNoAccess(G ? 'Your folders' : 'Workspace folders'); return; }
    const roots = SGWorkspace.getRoots(S.project);
    if (!roots.length) { toast('Add a folder first.'); openFolders(); return; }
    const ctrl = new AbortController();
    let closed = false;
    const l1 = h('div', { class: 'wsprog' }, 'Starting…'), l2 = h('div', { class: 'wsprog2 mono' }, '');
    const m = modal({ title: G ? 'Looking for skills…' : 'Scanning folders…', sticky: true, content: h('div', null, l1, l2), onClose: () => { closed = true; ctrl.abort(); } });
    wsFoot(m, [{ label: 'Cancel', onClick: () => m.close() }]);
    let res;
    try {
      res = await SGWorkspace.scan(roots, { signal: ctrl.signal, onProgress: p => {
        l1.textContent = `${p.root || ''} · ${p.dirs || 0} folders · ${p.skills || 0} skills · ${p.agents || 0} agents · ${p.mcp || 0} connectors`;
        l2.textContent = wsShort(p.current);
      } });
    } catch (e) { console.error(e); if (!closed) { m.close(); toast('Scan failed: ' + (e && e.message || e), 'err'); } return; }
    if (closed) { if (res && res.cancelled) toast('Scan cancelled.'); return; }
    wsScanResult(m, res, roots);
  }
  function wsScanResult(m, res, roots) {
    const G = guided();
    const items = res.items || [];
    const kindCount = k => items.filter(i => i.kind === k && i.status !== 'duplicate').length;
    const nSk = kindCount('skill'), nAg = kindCount('agent'), nMc = kindCount('mcp');
    const used = new Set(items.map(i => i.rootId));
    const dups = res.flags.filter(f => f.type === 'duplicate').length, cols = res.flags.filter(f => f.type === 'collision').length;
    const other = res.flags.filter(f => f.type !== 'duplicate' && f.type !== 'collision');
    const key = i => i.kind + ':' + i.name;
    const sel = new Set(items.filter(i => i.status !== 'duplicate').map(key));
    const existing = new Set(S.project.nodes.map(n => (n.type === 'agent' ? 'agent:' : n.type === 'connector' ? 'mcp:' : 'skill:') + (n.type === 'connector' ? n.server : n.name)));
    const sameName = items.filter(i => sel.has(key(i)) && existing.has(key(i))).length;
    m.el.querySelector('h3').textContent = res.cancelled ? 'Scan cancelled (partial result)' : (G ? 'Found in your folders' : 'Scan result');
    const sum = h('p', { class: 'wssum' }, h('b', null, `Found ${nSk} skill${nSk === 1 ? '' : 's'}`), nAg ? `, ${nAg} agent${nAg === 1 ? '' : 's'}` : '', nMc ? `, ${nMc} connector${nMc === 1 ? '' : 's'}` : '',
      ` in ${used.size} of ${roots.length} folder${roots.length === 1 ? '' : 's'} (${res.stats.dirs} folders looked at).`);
    const chips = h('div', { class: 'chips' }, dups ? h('span', { class: 'chip' }, dups + ' duplicate' + (dups === 1 ? '' : 's') + ' skipped') : null,
      cols ? h('span', { class: 'chip warn' }, cols + ' name collision' + (cols === 1 ? '' : 's') + ' renamed') : null,
      other.length ? h('span', { class: 'chip' }, other.length + ' note' + (other.length === 1 ? '' : 's')) : null);
    const flagBox = res.flags.length ? h('details', { class: 'grp' }, h('summary', null, `Details (${res.flags.length})`), h('ul', { class: 'warnlist' }, res.flags.map(f => h('li', null, h('b', null, f.type + ': '), f.message)))) : null;
    const upd = () => { const n = sel.size; wsFoot(m, [{ label: 'Cancel', onClick: () => m.close() },
      { label: G ? 'Start a new graph from these' : 'Replace graph', danger: true, disabled: !n, onClick: () => doImport(false) },
      { label: G ? 'Add to my graph' : 'Merge into graph', primary: true, disabled: !n, onClick: () => doImport(true) }]); };
    const ow = h('input', { type: 'checkbox' });
    const byRoot = new Map();
    items.forEach(i => { if (!byRoot.has(i.rootId)) byRoot.set(i.rootId, []); byRoot.get(i.rootId).push(i); });
    const list = h('div', { class: 'wsitems' }, Array.from(byRoot).map(([rid, arr]) => h('div', { class: 'wsgrp' }, h('div', { class: 'wsgh' }, (roots.find(r => r.id === rid) || {}).label || rid),
      arr.map(i => {
        const cb = h('input', { type: 'checkbox', checked: sel.has(key(i)), disabled: i.status === 'duplicate' });
        cb.addEventListener('change', () => { if (cb.checked) sel.add(key(i)); else sel.delete(key(i)); upd(); });
        return h('label', { class: 'wsit' + (i.status === 'duplicate' ? ' dim' : '') }, cb, h('span', { class: 'chip' }, i.kind === 'mcp' ? 'connector' : i.kind), h('span', { class: 'mono wsn' }, i.name),
          h('span', { class: 'wsd' }, i.relDir || '.'), i.status === 'collision' ? h('span', { class: 'chip warn', title: 'Same name, different content: renamed' }, 'was ' + i.renamedFrom) : null,
          i.status === 'duplicate' ? h('span', { class: 'chip' }, 'duplicate of ' + i.dupOf) : null);
      }))));
    const owRow = sameName ? h('label', { class: 'chk' }, ow, h('span', null, `${sameName} already in the graph with the same name: replace their text with the disk version`, h('span', { class: 'hintx' }, ' (position and notes are kept; otherwise they only get linked to the folder)'))) : null;
    m.el.querySelector('.mb').replaceChildren(h('div', null, sum, chips, list, owRow, flagBox));
    upd();
    function doImport(merge) {
      const sub = wsFilterScan(res, sel);
      if (!Object.keys(sub.files).length) { toast('Nothing selected.'); return; }
      m.close(); pushUndo();
      let msg;
      if (merge) {
        const rep = SGWorkspace.mergeIntoProject(S.project, sub, { overwrite: ow.checked });
        S.sel = null; S.panel = null; computeFocus(); renderAll(); fit(); scheduleSave(); refreshIssues();
        msg = `Added ${rep.added.length}${rep.updated.length ? ', updated ' + rep.updated.length : ''}${rep.originSet.length ? ', linked ' + rep.originSet.length + ' to folders' : ''}${rep.edges ? ', ' + rep.edges + ' links' : ''}.`;
      } else {
        const np = C.newProject(P()); SGWorkspace.mergeIntoProject(np, sub, {});
        const saved = !!sub.files['skillgraph.json'];
        if (!saved) relayout(np);
        replaceProject(np, true); msg = `New graph with ${np.nodes.length} nodes${saved ? ', arrows and layout from the saved skillgraph.json' : ''}.`;
      }
      wsRefreshRoots(); wsSyncSels();
      if (merge || !offerLinks(msg)) toast(msg + ' Undo restores the previous graph.', { type: 'ok', ms: 5000 });
    }
  }
  function wsFilterScan(res, sel) {
    const files = {};
    for (const k of Object.keys(res.files)) {
      let m;
      if (k === '.mcp.json') {
        try {
          const j = JSON.parse(res.files[k]), keep = {};
          for (const [nm, cfg] of Object.entries(j.mcpServers || {})) if (sel.has('mcp:' + nm)) keep[nm] = cfg;
          if (Object.keys(keep).length) files[k] = JSON.stringify({ mcpServers: keep }, null, 2) + '\n';
        } catch (e) { /* ignore */ }
      } else if ((m = /^skills\/([^/]+)\//.exec(k))) { if (sel.has('skill:' + m[1])) files[k] = res.files[k]; }
      else if ((m = /^agents\/(.+)\.md$/.exec(k))) { if (sel.has('agent:' + m[1])) files[k] = res.files[k]; }
    }
    // the saved graph only applies when everything it describes is imported
    const all = res.items.filter(i => i.status !== 'duplicate').every(i => sel.has((i.kind === 'mcp' ? 'mcp' : i.kind) + ':' + i.name));
    if (res.files['skillgraph.json'] && all) files['skillgraph.json'] = res.files['skillgraph.json'];
    return Object.assign({}, res, { files });
  }

  /* ---- save to disk ---- */
  function wsDiffEl(text) {
    const lines = String(text || '').split('\n');
    const max = 300, pre = h('pre', { class: 'wsdiff mono' });
    lines.slice(0, max).forEach(ln => {
      const c = /^(\+\+\+|---)/.test(ln) ? 'hd' : ln[0] === '+' ? 'ad' : ln[0] === '-' ? 'de' : ln[0] === '@' ? 'hk' : '';
      pre.append(h('div', { class: c }, ln || ' '));
    });
    if (lines.length > max) pre.append(h('div', { class: 'hk' }, `… ${lines.length - max} more lines not shown`));
    return pre;
  }
  async function openSaveDisk(pre) {
    const G = guided(), title = G ? 'Save changes to disk' : 'Save to disk';
    if (!(await wsEnsureAccess())) { wsNoAccess(title); return; }
    const box = h('div', { class: 'wsbox' });
    const m = modal({ title, wide: true, sticky: true, content: box });
    const ds = { items: [], chk: new Set(), backup: true, recreate: false };
    let preplan = pre || null;
    const defaults = () => {
      ds.chk = new Set();
      ds.items.forEach(it => { if (it.status === 'changed' || it.status === 'new' || it.status === 'deleted-on-disk') it.files.forEach(f => { if (f.status === 'changed' || f.status === 'new') ds.chk.add(wsKey(it.nodeId, f.rel)); }); });
    };
    async function load() {
      wsRefreshRoots();
      if (!WS.roots.length) { box.replaceChildren(h('p', null, G ? 'Add a folder first, so there is somewhere to save to.' : 'No workspace folders yet.')); wsFoot(m, [{ label: 'Close', onClick: () => m.close() }, { label: 'Your folders…', primary: true, onClick: () => { m.close(); openFolders(); } }]); return; }
      box.replaceChildren(h('p', { class: 'wsprog' }, 'Comparing the graph with your folders…'));
      wsFoot(m, [{ label: 'Close', onClick: () => m.close() }]);
      let items;
      try { items = preplan || await SGWorkspace.plan(S.project, { assign: WS.assign }); } catch (e) { console.error(e); box.replaceChildren(h('p', null, 'Could not compare with the disk: ' + (e && e.message || e))); return; }
      preplan = null;
      ds.items = Array.from(items); defaults(); render();
    }
    const eligible = it => it.status === 'changed' || it.status === 'new' || (it.status === 'deleted-on-disk' && ds.recreate);
    const fileOk = (it, f) => eligible(it) && ds.chk.has(wsKey(it.nodeId, f.rel)) && (f.status === 'changed' || f.status === 'new');
    const count = () => ds.items.reduce((a, it) => a + it.files.filter(f => fileOk(it, f)).length, 0);
    function render() {
      const by = s => ds.items.filter(i => i.status === s);
      const sections = [['changed', G ? 'Changed in the graph' : 'Changed'], ['new', G ? 'New on disk' : 'New'], ['needs-root', 'Needs a folder'], ['deleted-on-disk', 'Folder is missing on disk']];
      const chips = h('div', { class: 'chips' }, ['changed', 'new', 'needs-root', 'deleted-on-disk', 'unchanged'].map(s => by(s).length ? h('span', { class: 'chip ' + (s === 'changed' || s === 'new' ? 'gen' : s === 'unchanged' ? '' : 'warn') }, by(s).length + ' ' + ST_PLAIN[s].toLowerCase()) : null));
      const body = h('div', { class: 'wsplan' });
      if (!ds.items.length) body.append(h('div', { class: 'empty-state' }, 'The graph has no skills or agents to save.'));
      sections.forEach(([s, lab]) => {
        const arr = by(s); if (!arr.length) return;
        const g = h('div', { class: 'wsgrp' }, h('div', { class: 'wsgh' }, `${lab} (${arr.length})`));
        if (s === 'deleted-on-disk') {
          const rc = h('input', { type: 'checkbox', checked: ds.recreate }); rc.addEventListener('change', () => { ds.recreate = rc.checked; render(); });
          g.append(h('label', { class: 'chk' }, rc, h('span', null, 'Create these folders again')));
        }
        arr.forEach(it => g.append(itemEl(it)));
        body.append(g);
      });
      const un = by('unchanged');
      if (un.length) body.append(h('details', { class: 'grp' }, h('summary', null, `Same as on disk (${un.length})`), h('div', { class: 'wsunch mono' }, un.map(i => i.name).join(', '))));
      const metaNote = ds.items.some(it => it.files.some(f => f.status === 'changed' && /^\+\s+skillgraph-/m.test(f.diff || '')))
        ? h('p', { class: 'hintx' }, 'The first time a skill is saved, a small "metadata" block (skillgraph-id, type, tier) is added to its SKILL.md so the graph can recognise it again. Open a file to see exactly what changes.') : null;
      const bk = h('input', { type: 'checkbox', checked: ds.backup }); bk.addEventListener('change', () => { ds.backup = bk.checked; });
      box.replaceChildren(...[h('p', { class: 'hintx' }, G ? 'Nothing is written until you press the button below. Files are never deleted.' : 'Review what will be overwritten. Nothing is written until you press the button. Nothing is ever deleted.'),
        chips, metaNote, body, h('label', { class: 'chk' }, bk, h('span', null, G ? 'Keep a backup copy (.bak) of every file I replace' : 'Backup each overwritten file as <file>.bak-YYYYMMDD-HHMMSS'))].filter(Boolean));
      const n = count();
      wsFoot(m, [{ label: 'Close', onClick: () => m.close() }, { label: 'Check again', onClick: () => load() },
        { label: n ? (G ? `Save ${n} file${n === 1 ? '' : 's'}` : `Write ${n} file${n === 1 ? '' : 's'}`) : 'Nothing to write', primary: true, disabled: !n, onClick: doApply }]);
    }
    function itemEl(it) {
      const files = it.files.filter(f => f.status === 'changed' || f.status === 'new' || f.status === 'unreadable');
      const sel = files.filter(f => f.status !== 'unreadable');
      const allOn = () => sel.length && sel.every(f => ds.chk.has(wsKey(it.nodeId, f.rel)));
      const top = h('input', { type: 'checkbox', checked: !!allOn(), disabled: !eligible(it) || !sel.length, 'aria-label': 'Select ' + it.name });
      top.indeterminate = !allOn() && sel.some(f => ds.chk.has(wsKey(it.nodeId, f.rel)));
      top.addEventListener('change', () => { sel.forEach(f => { if (top.checked) ds.chk.add(wsKey(it.nodeId, f.rel)); else ds.chk.delete(wsKey(it.nodeId, f.rel)); }); render(); });
      const head = h('div', { class: 'wsih' }, top, h('span', { class: 'mono wsn' }, it.name), h('span', { class: 'chip' }, it.kind), it.rootId && WS.labels.has(it.rootId) ? h('span', { class: 'chip' }, wsLabel(it.rootId)) : null,
        h('span', { class: 'chip ' + (it.status === 'changed' || it.status === 'new' ? 'gen' : 'warn') }, ST_PLAIN[it.status] || it.status));
      const el = h('div', { class: 'wsitem' }, head, it.path ? h('div', { class: 'wsp mono', title: it.path }, it.path) : null);
      if (it.status === 'needs-root') {
        el.append(h('div', { class: 'hintx' }, REASON_PLAIN[it.reason] || it.reason || ''));
        if (it.reason === 'no-origin' || it.reason === 'root-unknown') el.append(wsRootPicker(it, () => load()));
        return el;
      }
      if (it.reason && REASON_PLAIN[it.reason]) el.append(h('div', { class: 'hintx' }, REASON_PLAIN[it.reason]));
      files.forEach(f => {
        const fk = wsKey(it.nodeId, f.rel);
        const cb = h('input', { type: 'checkbox', checked: ds.chk.has(fk), disabled: !eligible(it) || f.status === 'unreadable', 'aria-label': 'Write ' + f.rel });
        cb.addEventListener('change', () => { if (cb.checked) ds.chk.add(fk); else ds.chk.delete(fk); render(); });
        cb.addEventListener('click', e => e.stopPropagation());
        const d = h('details', { class: 'wsfile' }, h('summary', null, cb, h('span', { class: 'mono' }, f.rel), h('span', { class: 'chip' + (f.status === 'new' ? ' gen' : '') }, ST_PLAIN[f.status] || f.status), f.reason ? h('span', { class: 'chip warn' }, f.reason) : null),
          f.diff ? wsDiffEl(f.diff) : h('div', { class: 'hintx' }, 'No text diff.'));
        el.append(d);
      });
      if (it.orphans && it.orphans.length) el.append(h('div', { class: 'wsorph' }, 'On disk, not in graph (kept): ', h('span', { class: 'mono' }, it.orphans.slice(0, 8).join(', ') + (it.orphans.length > 8 ? ` … +${it.orphans.length - 8}` : ''))));
      return el;
    }
    async function doApply() {
      const sel = ds.items.map(it => Object.assign({}, it, { files: it.files.filter(f => fileOk(it, f)) })).filter(it => it.files.length);
      wsFoot(m, [{ label: 'Writing…', disabled: true }]);
      let rep;
      try { rep = await SGWorkspace.apply(sel, { backup: ds.backup, project: S.project, recreateDeleted: ds.recreate }); }
      catch (e) { console.error(e); toast('Writing failed: ' + (e && e.message || e), 'err'); render(); return; }
      if (rep.originUpdates.length) {
        pushUndo();
        rep.originUpdates.forEach(u => { const n = node(u.nodeId); if (n) { n.origin = u.origin; delete WS.assign[u.nodeId]; } });
        scheduleSave(); renderAll();
      }
      if (rep.written.length && !rep.errors.length) markFileSaved();
      wsReport(m, rep, () => load());
    }
    load();
  }
  function wsRootPicker(it, after) {
    const sel = h('select', { class: 'sel', 'aria-label': 'Folder for ' + it.name }, h('option', { value: '' }, 'Choose a folder…'), WS.roots.map(r => h('option', { value: r.id }, r.label + ' - ' + r.path)));
    sel.value = WS.assign[it.nodeId] || '';
    sel.addEventListener('change', () => {
      if (sel.value) {
        WS.assign[it.nodeId] = sel.value;
        const n = node(it.nodeId);
        if (n && n.origin) { pushUndo(); delete n.origin; scheduleSave(); renderAll(); }
      } else delete WS.assign[it.nodeId];
      after();
    });
    return h('div', { class: 'wspick' }, sel, h('div', { class: 'hintx' }, 'It will be created inside that folder, under .claude/' + (it.kind === 'agent' ? 'agents' : 'skills') + '.'));
  }
  function wsReport(m, rep, again) {
    const G = guided();
    const nodeName = id => (node(id) || {}).name || id;
    const created = rep.written.filter(w => w.action === 'created').length, updated = rep.written.length - created;
    const rel = abs => { const r = WS.roots.find(x => abs.toLowerCase().startsWith(String(x.path).toLowerCase().replace(/\\/g, '/'))); return r ? '…' + abs.slice(r.path.length) : abs; };
    m.el.querySelector('h3').textContent = G ? 'Saved' : 'Result';
    const parts = [h('p', { class: 'wssum' }, h('b', null, `${rep.written.length} file${rep.written.length === 1 ? '' : 's'} written`), ` (${created} new, ${updated} replaced, ${rep.backups.length} backup${rep.backups.length === 1 ? '' : 's'}).`)];
    if (rep.written.length) parts.push(h('ul', { class: 'wsres' }, rep.written.map(w => h('li', null, h('span', { class: 'chip ' + (w.action === 'created' ? 'gen' : '') }, w.action), ' ', h('span', { class: 'mono', title: w.abs }, wsShort(rel(w.abs))),
      w.backup ? h('div', { class: 'hintx mono' }, 'backup: ' + w.backup.split('/').pop()) : null))));
    if (rep.skipped.length) parts.push(h('div', { class: 'banner' }, h('b', null, `${rep.skipped.length} skipped`), h('ul', { class: 'wsres' }, rep.skipped.map(s => h('li', null, h('span', { class: 'mono' }, nodeName(s.nodeId)), s.abs ? ' ' + s.abs.split('/').pop() : '', ': ', SKIP_PLAIN[s.reason] || s.reason)))));
    if (rep.errors.length) parts.push(h('div', { class: 'banner err' }, h('b', null, `${rep.errors.length} failed`), h('ul', { class: 'wsres' }, rep.errors.map(s => h('li', null, h('span', { class: 'mono' }, s.abs ? s.abs.split('/').pop() : nodeName(s.nodeId)), ': ', s.code + ' ' + s.message)))));
    if (rep.originUpdates.length) parts.push(h('p', { class: 'hintx' }, `${rep.originUpdates.length} new skill${rep.originUpdates.length === 1 ? ' is' : 's are'} now linked to their folder.`));
    m.el.querySelector('.mb').replaceChildren(h('div', null, parts));
    wsFoot(m, [{ label: 'Check again', onClick: again }, { label: 'Close', primary: true, onClick: () => m.close() }]);
  }

  /* ---- inspector: where does this node live on disk ---- */
  function wsOriginRow(n) {
    if (!wsUsable() || !(isSkillLike(n) || n.type === 'agent')) return null;
    const o = n.origin;
    if (o && o.rootId) {
      return h('div', { class: 'wsorig' }, h('div', { class: 'lb' }, guided() ? 'Saved in folder' : 'Disk location'),
        h('div', { class: 'mono wsp', title: wsLabel(o.rootId) }, [wsLabel(o.rootId), o.dir, o.file].filter(Boolean).join(' / ')));
    }
    const sel = h('select', { class: 'sel', 'aria-label': 'Assign folder' }, h('option', { value: '' }, 'No disk location - assign folder…'), WS.roots.map(r => h('option', { value: r.id }, r.label)));
    sel.value = WS.assign[n.id] || '';
    const hint = h('div', { class: 'hintx' });
    const upd = () => { const r = WS.roots.find(x => x.id === sel.value); hint.textContent = r ? `Will be created in ${r.path}/.claude/${n.type === 'agent' ? 'agents' : 'skills'}/ when you save to disk.` : 'Not saved to any folder yet.'; };
    sel.addEventListener('change', () => { if (sel.value) WS.assign[n.id] = sel.value; else delete WS.assign[n.id]; upd(); });
    upd();
    return h('div', { class: 'wsorig' }, h('div', { class: 'lb' }, guided() ? 'Saved in folder' : 'Disk location'), sel, hint);
  }

  /* ---- cloud: changes from another device waiting to be written ---- */
  async function wsCloudPending(project) {
    try {
      await WS.ready;
      if (!wsUsable()) return;
      const r = await SGWorkspace.pendingFromCloud(project || S.project, true);
      wsBanner(r && r.count > 0 ? r : null);
    } catch (e) { console.warn('workspace pending check failed', e); }
  }
  function wsBanner(r) {
    if (WS.banner) { WS.banner.remove(); WS.banner = null; }
    if (!r) return;
    WS.banner = h('div', { class: 'wsbanner', role: 'status' }, h('span', null, `${r.count} skill${r.count === 1 ? '' : 's'} changed on another device — review and ${guided() ? 'save to disk' : 'apply to disk'}`),
      h('button', { class: 'btn sm primary', onclick: () => openSaveDisk(r.plan) }, 'Review…'),
      h('button', { class: 'btn sm ghost', 'aria-label': 'Dismiss', onclick: () => wsBanner(null) }, '✕'));
    $('#toolbar').after(WS.banner);
  }

  /* ---- boot ---- */
  async function wsInit() {
    if (typeof SGWorkspace === 'undefined') return;
    try { WS.st = await SGWorkspace.init(); } catch (e) { WS.st = null; }
    wsRefreshRoots(); wsToolbar();
    if (wsUsable()) renderAll();
  }
  function wsStart() {
    WS.ready = wsInit();
    window.SGApp.ws = { WS, openFolders, openSaveDisk, scan: wsScanFlow, cloudPending: wsCloudPending, ready: WS.ready };
  }
