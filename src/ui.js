/* Skill Graph Studio - UI. Uses SGCore, SGStore, SGSample (globals). */
(function () {
  'use strict';

  const C = SGCore, STORE = SGStore;
  const W = 210, H = 84, SNAP = 10;

  /* ------------------------------------------------------------------ style tables */
  const TYPE_FB = {
    router: { color: '#7c3aed', label: 'Router', icon: 'R' },
    skill: { color: '#2563eb', label: 'Skill', icon: 'S' },
    ref: { color: '#0891b2', label: 'Reference', icon: '§' },
    meta: { color: '#c026d3', label: 'Meta', icon: 'M' },
    agent: { color: '#ea580c', label: 'Agent', icon: 'A' },
    connector: { color: '#16a34a', label: 'Connector', icon: '⚡' },
    parallel: { color: '#ca8a04', label: 'Parallel', icon: '⇉' }
  };
  const KIND_FB = {
    REQUIRED: { color: '#dc2626', dash: '', tag: 'REQ' },
    OPTIONAL: { color: '#64748b', dash: '6 4', tag: 'OPT' },
    NEXT: { color: '#2563eb', dash: '', tag: 'NEXT' },
    PARALLEL: { color: '#ca8a04', dash: '', tag: 'PAR' },
    WORKER: { color: '#ca8a04', dash: '3 3', tag: 'WORK' },
    DELEGATE: { color: '#ea580c', dash: '', tag: 'DEL' },
    FORK: { color: '#c026d3', dash: '8 3 2 3', tag: 'FORK' },
    PRELOAD: { color: '#0891b2', dash: '2 3', tag: 'PRE' },
    TOOL: { color: '#16a34a', dash: '', tag: 'TOOL' },
    CREATES: { color: '#a855f7', dash: '1 4', tag: 'NEW' }
  };
  const SHORT0 = { REQUIRED: 'REQ', OPTIONAL: 'OPT', NEXT: 'NEXT', PARALLEL: 'PAR', WORKER: 'WORK', DELEGATE: 'DEL', FORK: 'FORK', PRELOAD: 'PRE', TOOL: 'TOOL', CREATES: 'NEW' };
  const shortOf = k => KS(k).short || KS(k).tag || SHORT0[k] || k;
  // Plain words for arrow kinds (Guided mode); the technical kind stays in the tooltip and in Expert mode.
  const PLAIN_SHORT = { REQUIRED: 'always uses', OPTIONAL: 'sometimes uses', NEXT: 'then goes to', PARALLEL: 'fans out to', WORKER: 'for each item', DELEGATE: 'hands off to', FORK: 'runs as', PRELOAD: 'knows', TOOL: 'uses tool', CREATES: 'creates', GUARDS: 'guards' };
  const kindWord = k => (S.mode === 'guided' && PLAIN_SHORT[k]) || shortOf(k);
  // Same for pickers and panel headings, where Expert mode shows the full kind name (REQUIRED), not the short tag.
  const kindName = k => (S.mode === 'guided' && PLAIN_SHORT[k]) || k;
  // Tooltip: the technical kind with its meaning, so the plain word never hides it.
  const kindTip = k => k + (KIND_HELP[k] ? ': ' + KIND_HELP[k] : '');
  const TYPES = ['router', 'skill', 'ref', 'meta', 'agent', 'connector', 'parallel', 'hook'];
  const TYPE_HINT = { router: 'Entry point, tier 0', skill: 'Workflow or sub-skill', ref: 'Leaf reference material', meta: 'Skill that creates skills', agent: 'Subagent definition', connector: 'MCP server and tools', parallel: 'Fan-out lane of workers', hook: 'Command run on a Claude Code event' };
  const KINDS_ALL = Object.keys(KIND_FB);
  const KIND_HELP = {
    REQUIRED: 'Source must invoke target as part of its workflow.', OPTIONAL: 'Source may invoke target when relevant.',
    NEXT: 'Continue with target when source finishes.', PARALLEL: 'Source fans out into the parallel lane.',
    WORKER: 'Lane launches this skill or agent per item.', DELEGATE: 'Hand off to a subagent.',
    FORK: 'Run source in a forked subagent context (frontmatter).', PRELOAD: 'Agent preloads this skill (frontmatter).',
    TOOL: 'Use an MCP connector and its tools.', CREATES: 'Editorial: meta skill produces target (not compiled).'
  };
  const FOLLOW = ['REQUIRED', 'OPTIONAL', 'NEXT', 'PARALLEL', 'WORKER', 'DELEGATE', 'PRELOAD', 'TOOL', 'FORK'];
  const SKILL_LIKE = ['router', 'skill', 'ref', 'meta'];

  function TS(t) { return Object.assign({}, TYPE_FB[t] || { color: '#888', label: t, icon: '?' }, (C.TYPE_STYLE && C.TYPE_STYLE[t]) || {}); }
  function KS(k) {
    const s = Object.assign({}, KIND_FB[k] || { color: '#888', dash: '', tag: k }, (C.KIND_STYLE && C.KIND_STYLE[k]) || {});
    if (Array.isArray(s.dash)) s.dash = s.dash.join(' ');
    s.dash = s.dash || '';
    return s;
  }
  const isSkillLike = n => !!n && SKILL_LIKE.indexOf(n.type) >= 0;

  /* ------------------------------------------------------------------ state */
  const S = {
    project: null, sel: null, tab: 'meta', view: 'graph', focus: null, vis: null, fpos: null,
    tx: 40, ty: 40, k: 1, panel: null, search: '', issues: [], issueMap: new Map(), budget: null,
    connect: null, undo: [], redo: [], pending: null, fileIdx: 0, edgeIdx: new Map(), saveState: 'saved',
    mode: 'guided', attach: false, trace: null, hl: null, raw: {}, status: new Map(), yoff: new Map(), libOpen: false, dry: { text: '', start: '', optional: true }
  };
  try { const m = localStorage.getItem('sg:mode'); if (m === 'expert' || m === 'guided') S.mode = m; } catch (e) { /* ignore */ }
  try { S.attach = localStorage.getItem('sg:attach') === '1'; } catch (e) { /* ignore */ }
  const guided = () => S.mode === 'guided';
  const P = () => S.project.project;
  const node = id => S.project.nodes.find(n => n.id === id);
  const edgeOf = id => S.project.edges.find(e => e.id === id);
  const isNarrow = () => window.matchMedia('(max-width: 899px)').matches;

  /* ------------------------------------------------------------------ dom helpers */
  const $ = (s, r) => (r || document).querySelector(s);
  const PROPS = { value: 1, checked: 1, disabled: 1, selected: 1, hidden: 1, textContent: 1, className: 1 };
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (PROPS[k]) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (let i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) c.forEach(x => add(el, x));
    else el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  const SVGNS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs) {
    const el = document.createElementNS(SVGNS, tag);
    if (attrs) for (const k in attrs) if (attrs[k] != null) el.setAttribute(k, attrs[k]);
    return el;
  }
  const trunc = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + '…' : s || '');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const snap10 = v => Math.round(v / SNAP) * SNAP;
  const clone = o => JSON.parse(JSON.stringify(o));

  /* ------------------------------------------------------------------ toast / modal / menu */
  function toast(msg, o) {
    o = typeof o === 'string' ? { type: o } : (o || {});
    const t = h('div', { class: 'toast ' + (o.type || '') }, h('span', null, msg));
    if (o.action) t.append(h('button', { onclick: () => { t.remove(); o.action.fn(); } }, o.action.label));
    if (o.close) t.append(h('button', { 'aria-label': 'Dismiss', onclick: () => t.remove() }, '✕'));
    $('#toasts').append(t);
    if (o.ms !== 0) setTimeout(() => t.remove(), o.ms || (o.type === 'err' ? 5200 : 3200));
    return t;
  }
  const modalStack = [];
  function modal(o) {
    const ov = h('div', { class: 'ov' });
    const box = h('div', { class: 'modal' + (o.wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' });
    const m = { close(v) { const i = modalStack.indexOf(m); if (i >= 0) modalStack.splice(i, 1); ov.remove(); if (o.onClose) o.onClose(v); } };
    box.append(h('h3', null, o.title || ''), h('div', { class: 'mb' }, o.content));
    const foot = h('div', { class: 'mf' });
    (o.buttons || [{ label: 'Close', primary: true }]).forEach(b => {
      foot.append(h('button', {
        class: 'btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : ''),
        onclick: () => { const r = b.onClick ? b.onClick(m) : undefined; if (r !== false) m.close(b.value); }
      }, b.label));
    });
    box.append(foot);
    ov.append(box);
    ov.addEventListener('pointerdown', e => { if (e.target === ov && !o.sticky) m.close(); });
    box.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        const p = (o.buttons || []).find(b => b.primary);
        if (p) { e.preventDefault(); const r = p.onClick ? p.onClick(m) : undefined; if (r !== false) m.close(p.value); }
      }
    });
    $('#modalRoot').append(ov); modalStack.push(m); m.el = box;
    setTimeout(() => { const f = box.querySelector('input,textarea,select'); if (f) { f.focus(); if (f.select && f.tagName === 'INPUT') f.select(); } }, 20);
    return m;
  }
  function confirmDlg(title, msg, okLabel, danger) {
    return new Promise(res => {
      let done = false;
      modal({
        title, content: h('div', null, msg), onClose: () => { if (!done) res(false); },
        buttons: [{ label: 'Cancel' }, { label: okLabel || 'OK', primary: !danger, danger: !!danger, onClick: () => { done = true; res(true); } }]
      });
    });
  }
  function promptDlg(title, label, value, validate) {
    return new Promise(res => {
      let done = false;
      const inp = h('input', { class: 'inp mono', value: value || '' });
      const hint = h('div', { class: 'hintx bad' });
      modal({
        title, content: h('label', { class: 'fld' }, h('div', { class: 'lb' }, label), inp, hint),
        onClose: () => { if (!done) res(null); },
        buttons: [{ label: 'Cancel' }, {
          label: 'OK', primary: true, onClick: () => {
            const msg = validate ? validate(inp.value) : '';
            if (msg) { hint.textContent = msg; return false; }
            done = true; res(inp.value);
          }
        }]
      });
    });
  }

  let openMenuEl = null;
  function closeMenu() { if (openMenuEl) { openMenuEl.remove(); openMenuEl = null; } }
  function openMenu(anchor, items, o) {
    closeMenu();
    const m = h('div', { class: 'menu', role: 'menu' });
    items.forEach(it => {
      if (!it) return;
      if (it.sep) { m.append(h('div', { class: 'msep' })); return; }
      if (it.header) { m.append(h('div', { class: 'mlabel' }, it.header)); return; }
      m.append(h('button', {
        class: 'mi', disabled: !!it.disabled, role: 'menuitem',
        onclick: () => { closeMenu(); if (it.onClick) it.onClick(); }
      }, h('span', { class: 'ck' }, it.checked ? '✓' : ''), it.icon ? h('span', { class: 'ico', style: it.iconStyle || '' }, it.icon) : null,
        h('span', { class: 'mlab' }, it.label, it.sub ? h('small', { class: 'msub' }, it.sub) : null), it.sc ? h('span', { class: 'sc' }, it.sc) : null));
    });
    $('#menuRoot').append(m);
    const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect();
    let left = (o && o.right) ? r.right - mr.width : r.left;
    left = clamp(left, 6, window.innerWidth - mr.width - 6);
    let top = r.bottom + 4;
    if (top + mr.height > window.innerHeight - 6) top = Math.max(6, window.innerHeight - mr.height - 6);
    m.style.left = left + 'px'; m.style.top = top + 'px';
    openMenuEl = m;
  }
  document.addEventListener('pointerdown', e => { if (openMenuEl && !openMenuEl.contains(e.target) && !e.target.closest('[data-menu]')) closeMenu(); }, true);

  /* ------------------------------------------------------------------ undo / persistence */
  const snap = () => JSON.stringify(S.project);
  function pushSnap(s) { S.undo.push(s); if (S.undo.length > 100) S.undo.shift(); S.redo.length = 0; S.pending = null; updateToolbar(); }
  const pushUndo = () => pushSnap(snap());
  function beginEdit() { if (S.pending == null) S.pending = snap(); }
  function commitEdit() { if (S.pending != null) pushSnap(S.pending); }
  function afterRestore() {
    if (S.sel && !(S.sel.kind === 'node' ? node(S.sel.id) : edgeOf(S.sel.id))) { S.sel = null; if (S.panel === 'sel') S.panel = null; }
    if (S.focus && !node(S.focus)) S.focus = null;
    computeFocus(); renderAll(); scheduleSave(); refreshIssues();
  }
  function doUndo() { if (!S.undo.length) return; S.redo.push(snap()); S.project = JSON.parse(S.undo.pop()); S.pending = null; afterRestore(); }
  function doRedo() { if (!S.redo.length) return; S.undo.push(snap()); S.project = JSON.parse(S.redo.pop()); S.pending = null; afterRestore(); }

  let saveT = 0;
  function scheduleSave() {
    S.saveState = 'saving'; S.fileDirty = true; updateSaved();
    clearTimeout(saveT);
    saveT = setTimeout(() => { let ok = false; try { ok = STORE.save(S.project); } catch (e) { ok = false; } S.saveState = ok ? 'saved' : 'failed'; updateSaved(); }, 400);
    if (typeof SGCloud !== 'undefined') SGCloud.notifyChange();
  }
  let lintT = 0;
  function refreshIssues(now) {
    clearTimeout(lintT);
    const run = () => {
      try { S.issues = C.lint(S.project) || []; } catch (e) { console.error('lint failed', e); S.issues = []; }
      try { S.budget = C.budget(S.project); } catch (e) { console.error('budget failed', e); S.budget = null; }
      computeStatus();
      S.issueMap = new Map();
      S.issues.forEach(i => {
        const id = i.nodeId || (i.edgeId && (edgeOf(i.edgeId) || {}).from);
        if (!id) return;
        const m = S.issueMap.get(id) || { error: 0, warn: 0, info: 0 }; m[i.severity]++; S.issueMap.set(id, m);
      });
      updateCardDots(); updateRings(); updateToolbar(); updateTabCounts(); updateSecSummary();
      if (S.libOpen) renderLib();
      if (S.panel === 'issues') renderPanel();
    };
    if (now) run(); else lintT = setTimeout(run, 250);
  }
  function nodeIssues(id) {
    return S.issues.filter(i => i.nodeId === id || (i.edgeId && !i.nodeId && (() => { const e = edgeOf(i.edgeId); return e && (e.from === id); })()));
  }

  function spread(p) {
    const xs = Array.from(new Set(p.nodes.map(n => n.x))).sort((a, b) => a - b);
    let min = 1e9; for (let i = 1; i < xs.length; i++) min = Math.min(min, xs[i] - xs[i - 1]);
    if (xs.length > 1 && min < 340) { const f = 340 / min; p.nodes.forEach(n => { n.x = snap10(n.x * f); }); }
    return p;
  }
  function relayout(p, opts) { C.autoLayout(p, opts); return opts && opts.rootId ? spread(p) : p; } // core spaces columns itself

  /* ------------------------------------------------------------------ focus */
  function computeFocus() {
    if (!S.focus || !node(S.focus)) { S.focus = null; S.vis = null; S.fpos = null; return; }
    const ids = new Set(Array.from(C.descendants(S.project, S.focus) || [])); ids.add(S.focus);
    const copy = {
      format: S.project.format, project: S.project.project,
      nodes: S.project.nodes.filter(n => ids.has(n.id)).map(clone),
      edges: S.project.edges.filter(e => ids.has(e.from) && ids.has(e.to)).map(clone)
    };
    try { relayout(copy, { rootId: S.focus }); } catch (e) { console.error(e); }
    S.vis = ids; S.fpos = new Map(copy.nodes.map(n => [n.id, { x: n.x || 0, y: n.y || 0 }]));
  }
  const posOf = n => (S.fpos && S.fpos.get(n.id)) || n;
  const dpos = n => { const p = posOf(n), o = S.yoff.get(n.id) || 0; return o ? { x: p.x, y: p.y + o } : p; };
  const isVis = id => !S.vis || S.vis.has(id);

  /* ------------------------------------------------------------------ canvas */
  let wrap, vp, cardsLayer, edgesSvg, defsEl, outlineEl, panelEl, panelGrip;
  const cardEls = new Map(), edgeEls = new Map();

  function applyView() {
    vp.style.transform = `translate(${S.tx}px,${S.ty}px) scale(${S.k})`;
    const g = 20 * S.k;
    wrap.style.backgroundSize = g + 'px ' + g + 'px';
    wrap.style.backgroundPosition = S.tx + 'px ' + S.ty + 'px';
  }
  function toGraph(cx, cy) { const r = wrap.getBoundingClientRect(); return { x: (cx - r.left - S.tx) / S.k, y: (cy - r.top - S.ty) / S.k }; }
  function zoomAt(cx, cy, nk) {
    nk = clamp(nk, 0.1, 2.5);
    const r = wrap.getBoundingClientRect(), gx = (cx - r.left - S.tx) / S.k, gy = (cy - r.top - S.ty) / S.k;
    S.k = nk; S.tx = cx - r.left - gx * nk; S.ty = cy - r.top - gy * nk; applyView();
  }
  function zoomCenter(f) { const r = wrap.getBoundingClientRect(); zoomAt(r.left + r.width / 2, r.top + r.height / 2, S.k * f); }
  function visNodes() { return S.project.nodes.filter(n => isVis(n.id)); }
  function fit() {
    const r = wrap.getBoundingClientRect(); const ns = visNodes();
    if (!ns.length || r.width < 50) { S.k = 1; S.tx = 40; S.ty = 40; applyView(); return; }
    let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
    ns.forEach(n => { const p = dpos(n), sh = S.attach ? satHeight(n.id) : 0; x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x + W); y2 = Math.max(y2, p.y + H + sh); });
    const pad = 50, bottomPad = isNarrow() && S.panel ? r.height * 0.55 : 0;
    let k = clamp(Math.min((r.width - pad * 2) / (x2 - x1), (r.height - pad * 2 - bottomPad) / (y2 - y1)), 0.1, 1.1);
    const tooSmall = isNarrow() && k < 0.4; if (tooSmall) k = 0.4;
    S.k = k; S.tx = tooSmall ? 16 - x1 * k : (r.width - (x2 - x1) * k) / 2 - x1 * k; S.ty = pad + (r.height - pad * 2 - bottomPad - (y2 - y1) * k) / 2 - y1 * k;
    applyView();
  }
  function centerOn(id) {
    const n = node(id); if (!n || S.view !== 'graph') return;
    const r = wrap.getBoundingClientRect(), p = dpos(n);
    const vh = isNarrow() && S.panel ? r.height * 0.4 : r.height;
    S.tx = r.width / 2 - (p.x + W / 2) * S.k; S.ty = vh / 2 - (p.y + H / 2) * S.k; applyView();
  }

  function matches(n) {
    if (S.rootFilter && !(n.origin && n.origin.rootId === S.rootFilter)) return false;
    const q = S.search.trim().toLowerCase(); if (!q) return true;
    return [n.name, n.description, n.whenToUse, n.server, n.per].some(v => v && String(v).toLowerCase().indexOf(q) >= 0);
  }
  function cardDesc(n) {
    if (n.type === 'parallel') return `per ${n.per || 'item'} · max ${n.maxConcurrent || 5} · join ${n.join || 'all'}`;
    if (n.type === 'connector') return `${n.server || '(no server)'} · ${(n.tools || []).length} tool${(n.tools || []).length === 1 ? '' : 's'}`;
    if (n.type === 'hook') return `${n.event || '?'}${n.matcher ? ' · ' + n.matcher : ''} · ${n.command || '(no command)'}`;
    return n.description || (n.type === 'agent' && n.tools ? 'tools: ' + n.tools : '');
  }
  function fillCard(el, n) {
    const ts = TS(n.type);
    el.dataset.id = n.id;
    el.className = 'card t-' + n.type + ' type-' + n.type + (n.type === 'parallel' ? ' lane' : '');
    el.style.setProperty('--tc', ts.color);
    const p = dpos(n); el.style.left = p.x + 'px'; el.style.top = p.y + 'px';
    const d = cardDesc(n);
    const badges = h('div', { class: 'c-badges' }, h('span', { class: 'cb type' }, ts.label));
    if (isSkillLike(n) && !guided()) badges.append(h('span', { class: 'cb' }, 'T' + (n.tier == null ? 1 : n.tier)));
    if ((isSkillLike(n) || n.type === 'agent') && (!guided() || n.status === 'deprecated')) badges.append(h('span', { class: 'cb status-' + (n.status || 'draft') }, n.status || 'draft'));
    const ob = wsBadge(n); if (ob) badges.append(ob);
    if (isSkillLike(n)) kindChips(n).forEach(c => badges.append(c));
    const tr = S.trace && S.trace.nodes.get(n.id);
    el.replaceChildren(
      h('div', { class: 'c-head' }, h('span', { class: 'c-icon' }, ts.icon), h('span', { class: 'c-name', title: n.name }, n.name || '(unnamed)'), ringEl(n), h('span', { class: 'c-dot' })),
      h('div', { class: 'c-desc' + (d ? '' : ' empty') }, d || 'No description'),
      badges,
      h('div', { class: 'handle', title: 'Drag to connect' }),
      tr ? h('div', { class: 'trbub', style: '--cc:' + ctxColor(tr.ctx) }, tr.seqs.join(' · ')) : null
    );
    paintDot(el, n); cardState(el, n);
  }
  function paintDot(el, n) {
    const dot = el.querySelector('.c-dot'); if (!dot) return;
    const m = S.issueMap.get(n.id);
    dot.className = 'c-dot' + (m ? (m.error ? ' e' : m.warn ? ' w' : m.info ? ' i' : '') : '');
    dot.title = m ? `${m.error} error, ${m.warn} warning, ${m.info} info` : '';
    if (!m || (!m.error && !m.warn && !m.info)) dot.className = 'c-dot';
  }
  function updateCardDots() { cardEls.forEach((el, id) => { const n = node(id); if (n) paintDot(el, n); }); }
  function cardState(el, n) {
    const sel = S.sel && S.sel.kind === 'node' && S.sel.id === n.id;
    el.classList.toggle('selected', !!sel || !!(S.multi && S.multi.has(n.id)));
    el.classList.toggle('draft', isSkillLike(n) && n.status === 'draft' || n.type === 'agent' && n.status === 'draft');
    el.classList.toggle('deprecated', n.status === 'deprecated');
    el.classList.toggle('dim', !matches(n));
    el.classList.toggle('tr', !!(S.trace && S.trace.nodes.has(n.id)));
    el.classList.toggle('trdim', !!(S.trace && !S.trace.nodes.has(n.id)));
    el.classList.toggle('cfrom', !!(S.connect && S.connect.from === n.id));
    if (S.connect) {
      const src = node(S.connect.from), ok = src && n.id !== src.id && C.allowedKinds(src, n).length > 0;
      el.classList.toggle('valid', !!ok); el.classList.toggle('invalid', !ok && n.id !== S.connect.from);
    } else { el.classList.remove('valid', 'invalid'); }
  }
  function updateCardStates() { cardEls.forEach((el, id) => { const n = node(id); if (n) cardState(el, n); }); edgeEls.forEach((g, id) => edgeState(g, edgeOf(id))); }
  function renderCards() {
    const keep = new Set();
    S.project.nodes.forEach(n => {
      if (!isVis(n.id)) return;
      let el = cardEls.get(n.id);
      if (!el) { el = h('div', { class: 'card' }); cardEls.set(n.id, el); cardsLayer.append(el); }
      fillCard(el, n); keep.add(n.id);
    });
    cardEls.forEach((el, id) => { if (!keep.has(id)) { el.remove(); cardEls.delete(id); } });
  }

  /* edges */
  function buildMarkers() {
    const kinds = new Set(KINDS_ALL);
    if (C.KIND_STYLE) Object.keys(C.KIND_STYLE).forEach(k => kinds.add(k));
    defsEl.replaceChildren();
    kinds.forEach(k => {
      const m = sv('marker', { id: 'ah-' + k, viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '8', markerHeight: '8', orient: 'auto', markerUnits: 'userSpaceOnUse' });
      m.append(sv('path', { d: 'M0,0 L10,5 L0,10 z', fill: KS(k).color }));
      defsEl.append(m);
    });
  }
  function edgePts(e) {
    const a = node(e.from), b = node(e.to); if (!a || !b) return null;
    const pa = dpos(a), pb = dpos(b), ix = S.edgeIdx.get(e.id) || { i: 0, n: 1 }, off = (ix.i - (ix.n - 1) / 2) * 9;
    return { x1: pa.x + W, y1: pa.y + H / 2 + off, x2: pb.x - 3, y2: pb.y + H / 2 + off };
  }
  function edgeD(p) { const c = clamp(Math.abs(p.x2 - p.x1) / 2 + 30, 50, 190); return `M${p.x1},${p.y1} C${p.x1 + c},${p.y1} ${p.x2 - c},${p.y2} ${p.x2},${p.y2}`; }
  function edgeLabel(e) {
    const c = (e.condition || '').trim() || (e.kind === 'TOOL' && e.tool) || '';
    return { k: kindWord(e.kind), c: c ? trunc(c, 28) : '' };
  }
  function edgeState(g, e) {
    if (!g || !e) return;
    g.classList.toggle('sel', !!(S.sel && S.sel.kind === 'edge' && S.sel.id === e.id));
    const a = node(e.from), b = node(e.to);
    g.classList.toggle('dim', !!S.search.trim() && !(a && matches(a)) && !(b && matches(b)));
    g.classList.toggle('tr', !!(S.trace && S.trace.edges.has(e.id)));
    g.classList.toggle('trdim', !!(S.trace && !S.trace.edges.has(e.id)));
  }
  function buildEdge(e) {
    const ks = KS(e.kind), g = sv('g', { class: 'edge', 'data-id': e.id });
    const hit = sv('path', { class: 'hit' });
    const line = sv('path', { class: 'line', stroke: ks.color, 'marker-end': `url(#ah-${e.kind})` });
    if (ks.dash) line.setAttribute('stroke-dasharray', ks.dash);
    const lab = sv('g', { class: 'elabel' }), rect = sv('rect', { rx: 8, ry: 8, stroke: ks.color, height: 17 }), text = sv('text');
    const t1 = sv('tspan', { class: 'k' }); t1.setAttribute('fill', ks.color);
    const t2 = sv('tspan', { class: 'c' });
    text.append(t1, t2); lab.append(rect, text); g.append(hit, line, lab);
    const tip = sv('title'); tip.textContent = kindTip(e.kind); g.append(tip);
    const l = edgeLabel(e); t1.textContent = l.k; t2.textContent = l.c ? ' · ' + l.c : '';
    g._parts = { hit, line, rect, text, lab, t1, t2 };
    return g;
  }
  // Cards an arrow must not cross: every visible card except its own two ends (padded).
  function obstaclesFor(e) {
    const out = [], PAD = 10;
    for (const n of S.project.nodes) {
      if (n.id === e.from || n.id === e.to || !isVis(n.id)) continue;
      const p = dpos(n); out.push({ x0: p.x - PAD, x1: p.x + W + PAD, y0: p.y - PAD, y1: p.y + H + PAD });
    }
    return out;
  }
  const hitsBox = (x, y, obs) => obs.some(o => x > o.x0 && x < o.x1 && y > o.y0 && y < o.y1);
  const rectHits = (x0, y0, x1, y1, obs) => obs.some(o => x1 > o.x0 && x0 < o.x1 && y1 > o.y0 && y0 < o.y1);
  // A long arrow whose curve or label crosses another card runs along a free horizontal lane instead:
  // out of its source, along the lane, into its target. Returns {d, mx, my} or null (keep the plain curve).
  // An arrow that points backwards (target left of its source) leaves to the right, runs along a free lane
  // above or below the cards in between, and enters its target from the left.
  function backRoute(p, obs) {
    const xr = p.x1 + 36, xl = p.x2 - 36, lo = Math.min(xl, xr), hi = Math.max(xl, xr);
    const inX = obs.filter(o => o.x1 > lo && o.x0 < hi);
    const my0 = (p.y1 + p.y2) / 2;
    const cand = [Math.min(p.y1, p.y2) - 60, Math.max(p.y1, p.y2) + 60].concat(...inX.map(o => [o.y0 - 12, o.y1 + 12]));
    cand.sort((a, b) => Math.abs(a - my0) - Math.abs(b - my0));
    const y = cand.find(v => !inX.some(o => v > o.y0 - 4 && v < o.y1 + 4) && Math.abs(v - p.y1) > 24 && Math.abs(v - p.y2) > 24);
    if (y == null) return null;
    const r = 12, s1 = y > p.y1 ? 1 : -1, s2 = p.y2 > y ? 1 : -1;
    const d = `M${p.x1},${p.y1} L${xr - r},${p.y1} Q${xr},${p.y1} ${xr},${p.y1 + s1 * r} L${xr},${y - s1 * r} Q${xr},${y} ${xr - r},${y} ` +
      `L${xl + r},${y} Q${xl},${y} ${xl},${y + s2 * r} L${xl},${p.y2 - s2 * r} Q${xl},${p.y2} ${xl + r},${p.y2} L${p.x2},${p.y2}`;
    return { d, mx: (xl + xr) / 2, my: y };
  }
  // Point at t on the plain curve (used to slide a label to a free spot).
  function curvePt(p, t) {
    const c = clamp(Math.abs(p.x2 - p.x1) / 2 + 30, 50, 190), u = 1 - t;
    return { x: u * u * u * p.x1 + 3 * u * u * t * (p.x1 + c) + 3 * u * t * t * (p.x2 - c) + t * t * t * p.x2,
      y: u * u * u * p.y1 + 3 * u * u * t * p.y1 + 3 * u * t * t * p.y2 + t * t * t * p.y2 };
  }
  function laneRoute(p, w, obs) {
    if (p.x2 < p.x1 - 20 && obs.length) return backRoute(p, obs);
    const span = p.x2 - p.x1; if (span < 200 || !obs.length) return null;
    const c = clamp(Math.abs(span) / 2 + 30, 50, 190);
    let crosses = false;
    for (let i = 1; i < 24 && !crosses; i++) {
      const t = i / 24, u = 1 - t;
      const x = u * u * u * p.x1 + 3 * u * u * t * (p.x1 + c) + 3 * u * t * t * (p.x2 - c) + t * t * t * p.x2;
      const y = u * u * u * p.y1 + 3 * u * u * t * p.y1 + 3 * u * t * t * p.y2 + t * t * t * p.y2;
      if (hitsBox(x, y, obs)) crosses = true;
    }
    const mx0 = (p.x1 + p.x2) / 2, my0 = (p.y1 + p.y2) / 2;
    if (!crosses && !rectHits(mx0 - w / 2, my0 - 9, mx0 + w / 2, my0 + 9, obs)) return null;
    const xa = p.x1 + 80, xb = p.x2 - 80;
    const inX = obs.filter(o => o.x1 > xa && o.x0 < xb);
    const cand = [my0, p.y1, p.y2].concat(...inX.map(o => [o.y0 - 12, o.y1 + 12]));
    cand.sort((a, b) => Math.abs(a - my0) - Math.abs(b - my0));
    const free = cand.find(y => !inX.some(o => y > o.y0 - 4 && y < o.y1 + 4));
    if (free == null) return null;
    const y = free;
    const d = `M${p.x1},${p.y1} C${p.x1 + 40},${p.y1} ${p.x1 + 40},${y} ${xa},${y} L${xb},${y} C${p.x2 - 40},${y} ${p.x2 - 40},${p.y2} ${p.x2},${p.y2}`;
    return { d, mx: (xa + xb) / 2, my: y };
  }
  function placeEdge(g, e) {
    const p = edgePts(e); if (!p) { g.style.display = 'none'; return; }
    g.style.display = '';
    const l = edgeLabel(e), q = g._parts, obs = obstaclesFor(e);
    const tip = g.querySelector('title'), cond = (e.condition || '').trim();
    if (tip) tip.textContent = kindTip(e.kind) + (cond ? '\nCondition: ' + cond : '');
    let w = (l.k.length * 6.6 + (l.c ? l.c.length * 5.5 + 14 : 0)) + 14;
    q.t2.textContent = l.c ? ' · ' + l.c : '';
    const r = laneRoute(p, w, obs);
    const d = r ? r.d : edgeD(p);
    q.hit.setAttribute('d', d); q.line.setAttribute('d', d);
    let mx = r ? r.mx : (p.x1 + p.x2) / 2, my = r ? r.my : (p.y1 + p.y2) / 2;
    if (!r && rectHits(mx - w / 2, my - 9, mx + w / 2, my + 9, obs)) {
      // slide the label along the curve to a free spot; if none, show only the arrow word (condition in the tooltip)
      const spot = [0.4, 0.6, 0.3, 0.7, 0.25, 0.75].map(t => curvePt(p, t)).find(pt => !rectHits(pt.x - w / 2, pt.y - 9, pt.x + w / 2, pt.y + 9, obs));
      if (spot) { mx = spot.x; my = spot.y; }
      else if (l.c) { q.t2.textContent = ''; w = l.k.length * 6.6 + 14; }
    }
    q.rect.setAttribute('width', w); q.rect.setAttribute('x', mx - w / 2); q.rect.setAttribute('y', my - 8.5);
    q.text.setAttribute('x', mx - w / 2 + 7); q.text.setAttribute('y', my);
  }
  function refreshEdgeLabel(e) {
    const g = edgeEls.get(e.id); if (!g) return;
    const ks = KS(e.kind), l = edgeLabel(e), q = g._parts;
    q.line.setAttribute('stroke', ks.color); q.line.setAttribute('marker-end', `url(#ah-${e.kind})`);
    if (ks.dash) q.line.setAttribute('stroke-dasharray', ks.dash); else q.line.removeAttribute('stroke-dasharray');
    q.rect.setAttribute('stroke', ks.color); q.t1.setAttribute('fill', ks.color);
    q.t1.textContent = l.k; q.t2.textContent = l.c ? ' · ' + l.c : '';
    placeEdge(g, e);
  }
  function renderEdges() {
    const cnt = new Map(), idx = new Map();
    const vis = S.project.edges.filter(e => isVis(e.from) && isVis(e.to) && node(e.from) && node(e.to));
    vis.forEach(e => { const k = e.from + '>' + e.to; cnt.set(k, (cnt.get(k) || 0) + 1); });
    const seen = new Map();
    vis.forEach(e => { const k = e.from + '>' + e.to, i = seen.get(k) || 0; seen.set(k, i + 1); idx.set(e.id, { i, n: cnt.get(k) }); });
    S.edgeIdx = idx;
    const keep = new Set();
    vis.forEach(e => {
      let g = edgeEls.get(e.id);
      if (!g) { g = buildEdge(e); edgeEls.set(e.id, g); edgesSvg.append(g); }
      refreshEdgeLabel(e); edgeState(g, e); keep.add(e.id);
    });
    edgeEls.forEach((g, id) => { if (!keep.has(id)) { g.remove(); edgeEls.delete(id); } });
  }
  function updateEdgesFor(id) { S.project.edges.forEach(e => { if (e.from === id || e.to === id) { const g = edgeEls.get(e.id); if (g) placeEdge(g, e); } }); }

  /* ------------------------------------------------------------------ pointer interaction */
  const ptrs = new Map();
  let gesture = null, pinch = null, tmpEdge = null;

  function startPinch() {
    const [a, b] = Array.from(ptrs.values());
    pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: S.k, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, tx0: S.tx, ty0: S.ty };
    const r = wrap.getBoundingClientRect();
    pinch.gx = (pinch.mx - r.left - S.tx) / S.k; pinch.gy = (pinch.my - r.top - S.ty) / S.k;
    if (gesture && gesture.type === 'connect') endTmpEdge();
    gesture = null;
  }
  function endTmpEdge() { if (tmpEdge) { tmpEdge.remove(); tmpEdge = null; } if (!S.connect) clearTargetMarks(); }
  function markTargets(fromId) { cardEls.forEach((el, id) => { const n = node(id); const src = node(fromId); const ok = n && src && id !== fromId && C.allowedKinds(src, n).length > 0; el.classList.toggle('valid', !!ok); el.classList.toggle('invalid', !ok && id !== fromId); el.classList.toggle('cfrom', id === fromId); }); }
  function clearTargetMarks() { cardEls.forEach(el => el.classList.remove('valid', 'invalid', 'hover-ok', 'hover-bad', 'cfrom')); updateCardStates(); }

  function onDown(e) {
    if (e.target.closest('.zoomctl,.hint,#focusBar')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    closeMenu();
    try { wrap.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { startPinch(); return; }
    if (ptrs.size > 2) return;
    const t = e.target, card = t.closest('.card'), edge = t.closest('.edge'), sat = t.closest('.sat');
    const g = { sx: e.clientX, sy: e.clientY, moved: false, id: e.pointerId, ring: !!t.closest('.ring') };
    if (sat && !card) { g.type = 'sat'; g.sat = sat; gesture = g; return; }
    if (card && t.closest('.handle')) { g.type = 'connect'; g.nodeId = card.dataset.id; }
    else if (card) { g.type = 'card'; g.nodeId = card.dataset.id; const n = node(g.nodeId), p = posOf(n); g.ox = p.x; g.oy = p.y; }
    else if (edge) { g.type = 'edge'; g.edgeId = edge.dataset.id; }
    else if (e.shiftKey) { g.type = 'box'; }
    else { g.type = 'pan'; g.tx0 = S.tx; g.ty0 = S.ty; }
    g.add = e.shiftKey || e.ctrlKey || e.metaKey;
    gesture = g;
  }
  function onMove(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && ptrs.size >= 2) {
      const [a, b] = Array.from(ptrs.values()), d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const nk = clamp(pinch.k0 * d / pinch.d0, 0.1, 2.5), mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, r = wrap.getBoundingClientRect();
      S.k = nk; S.tx = mx - r.left - pinch.gx * nk; S.ty = my - r.top - pinch.gy * nk; applyView(); return;
    }
    const g = gesture; if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.sx, dy = e.clientY - g.sy, thr = e.pointerType === 'touch' ? 7 : 4;
    if (!g.moved && Math.hypot(dx, dy) > thr) g.moved = true;
    if (!g.moved) return;
    if (g.type === 'pan') { S.tx = g.tx0 + dx; S.ty = g.ty0 + dy; applyView(); wrap.classList.add('panning'); }
    else if (g.type === 'box') {
      const r = wrap.getBoundingClientRect();
      if (!g.el) { g.el = h('div', { class: 'selbox' }); wrap.append(g.el); }
      Object.assign(g.el.style, { left: Math.min(g.sx, e.clientX) - r.left + 'px', top: Math.min(g.sy, e.clientY) - r.top + 'px', width: Math.abs(dx) + 'px', height: Math.abs(dy) + 'px' });
    }
    else if (g.type === 'card') {
      const n = node(g.nodeId); if (!n) return;
      if (!g.started) { g.started = true; if (!S.fpos) pushUndo(); }
      const nx = snap10(g.ox + dx / S.k), ny = snap10(g.oy + dy / S.k), p = posOf(n);
      if (p.x === nx && p.y === ny) return;
      p.x = nx; p.y = ny;
      const el = cardEls.get(n.id); el.style.left = nx + 'px'; el.style.top = (ny + (S.yoff.get(n.id) || 0)) + 'px'; updateEdgesFor(n.id);
    } else if (g.type === 'connect') {
      const n = node(g.nodeId); if (!n) return;
      if (!tmpEdge) { tmpEdge = sv('path', { id: 'tmpEdge' }); edgesSvg.append(tmpEdge); markTargets(n.id); }
      const p = dpos(n), q = toGraph(e.clientX, e.clientY);
      tmpEdge.setAttribute('d', edgeD({ x1: p.x + W, y1: p.y + H / 2, x2: q.x, y2: q.y }));
      const under = document.elementFromPoint(e.clientX, e.clientY), tc = under && under.closest && under.closest('.card');
      cardEls.forEach((el, id) => { const on = tc === el && id !== n.id; const ok = on && C.allowedKinds(n, node(id)).length > 0; el.classList.toggle('hover-ok', !!(on && ok)); el.classList.toggle('hover-bad', !!(on && !ok)); });
    }
  }
  function onUp(e) {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId);
    wrap.classList.remove('panning');
    if (pinch) { if (ptrs.size < 2) pinch = null; gesture = null; return; }
    const g = gesture; gesture = null;
    if (!g || g.id !== e.pointerId) return;
    if (e.type === 'pointercancel') { endTmpEdge(); return; }
    if (g.type === 'box') {
      if (g.el) g.el.remove();
      if (g.moved) {
        const x0 = Math.min(g.sx, e.clientX), x1 = Math.max(g.sx, e.clientX), y0 = Math.min(g.sy, e.clientY), y1 = Math.max(g.sy, e.clientY);
        const ids = []; cardEls.forEach((el, id) => { const b = el.getBoundingClientRect(); if (b.right > x0 && b.left < x1 && b.bottom > y0 && b.top < y1) ids.push(id); });
        setMulti(ids, true);
      }
      return;
    }
    if (g.type === 'card') {
      if (!g.moved && g.add && !S.connect) { toggleMulti(g.nodeId); return; }
      if (!g.moved) { if (S.connect) finishConnect(g.nodeId); else if (g.ring) openSectionsFor(g.nodeId); else select({ kind: 'node', id: g.nodeId }); }
      else if (g.started && !S.fpos) { scheduleSave(); refreshIssues(); if (S.attach) { renderAll(); } }
    } else if (g.type === 'sat') {
      if (!g.moved) satClick(g.sat);
    } else if (g.type === 'edge') {
      if (!g.moved) { if (S.connect) return; select({ kind: 'edge', id: g.edgeId }); }
    } else if (g.type === 'pan') {
      if (!g.moved) { if (S.connect) cancelConnect(); else if (S.sel) select(null); }
    } else if (g.type === 'connect') {
      if (!g.moved) { startConnect(g.nodeId); return; }
      const under = document.elementFromPoint(e.clientX, e.clientY), tc = under && under.closest && under.closest('.card');
      endTmpEdge(); clearTargetMarks();
      if (tc && tc.dataset.id !== g.nodeId) tryConnect(g.nodeId, tc.dataset.id);
    }
  }
  function onWheel(e) {
    e.preventDefault();
    const f = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016));
    zoomAt(e.clientX, e.clientY, S.k * f);
  }

  /* ------------------------------------------------------------------ edits on graph */
  function uniqueName(base) {
    const names = new Set(S.project.nodes.map(n => n.name)); if (!names.has(base)) return base;
    let i = 2; while (names.has(base + '-' + i)) i++; return base + '-' + i;
  }
  function addNode(type) {
    if (S.view !== 'graph') setView('graph');
    if (S.focus) exitFocus();
    pushUndo();
    const plugin = P().pluginName || 'sg', ts = TS(type);
    const props = { type };
    const nm = type === 'parallel' ? 'per item' : type === 'connector' ? 'server' : uniqueName((type === 'meta' ? 'meta' : plugin) + '-new-' + (type === 'router' ? 'router' : type));
    props.name = type === 'router' ? uniqueName(plugin + '-router') : nm;
    if (isSkillLike(props) || type === 'agent') props.domain = type === 'meta' ? 'meta' : plugin;
    if (type === 'router') props.tier = 0;
    if (type === 'parallel') { props.per = 'item'; props.maxConcurrent = 5; props.join = 'all'; }
    if (type === 'connector') { props.server = 'server'; props.tools = []; }
    const n = C.newNode(type, props);
    Object.keys(props).forEach(k => { if (n[k] == null || k === 'name') n[k] = props[k]; });
    const r = wrap.getBoundingClientRect();
    let x = snap10((r.width / 2 - S.tx) / S.k - W / 2), y = snap10((r.height / 2 - S.ty) / S.k - H / 2);
    for (let t = 0; t < 40 && S.project.nodes.some(o => Math.abs(o.x - x) < W + 20 && Math.abs(o.y - y) < H + 20); t++) { y += H + 20; if (t % 8 === 7) { x += W + 40; y -= (H + 20) * 8; } }
    n.x = x; n.y = y; S.project.nodes.push(n);
    S.tab = 'meta'; structureChanged(); select({ kind: 'node', id: n.id });
    toast(`Added ${ts.label.toLowerCase()} "${n.name}"`);
  }
  function tryConnect(fromId, toId) {
    const a = node(fromId), b = node(toId); if (!a || !b) return false;
    if (fromId === toId) { toast('A card cannot connect to itself', 'err'); return false; }
    if (!C.allowedKinds(a, b).length) { toast(`Cannot connect ${TS(a.type).label} → ${TS(b.type).label}: no valid edge kind between these types`, 'err'); return false; }
    const before = snap();
    const r = C.addEdge(S.project, fromId, toId);
    if (!r || r.error) { toast((r && r.error) || 'Could not connect', 'err'); return false; }
    const e = r.edge;
    if (e && !S.project.edges.some(x => x.id === e.id)) S.project.edges.push(e);
    pushSnap(before); structureChanged();
    S.tab = 'meta'; select({ kind: 'edge', id: e.id }); toast(`Connected as ${kindName(e.kind)}. Adjust it in the panel.`);
    return true;
  }
  function startConnect(id) {
    if (S.view !== 'graph') setView('graph');
    S.connect = { from: id }; S.panel = S.panel === 'issues' ? 'issues' : null; renderPanel();
    markTargets(id); wrap.classList.add('connecting');
    showHint(`Tap a highlighted card to connect from ${node(id).name}`, cancelConnect);
  }
  function finishConnect(toId) {
    const from = S.connect && S.connect.from; if (!from) return;
    if (toId === from) { cancelConnect(); return; }
    const ok = tryConnect(from, toId);
    if (ok) { S.connect = null; hideHint(); wrap.classList.remove('connecting'); clearTargetMarks(); }
  }
  function cancelConnect() {
    if (!S.connect) return;
    S.connect = null; hideHint(); wrap.classList.remove('connecting'); clearTargetMarks();
    if (S.sel) S.panel = 'sel'; renderPanel();
  }
  function showHint(text, onCancel) {
    const el = $('#hint'); el.hidden = false;
    el.replaceChildren(h('span', null, text), h('button', { class: 'btn', onclick: onCancel }, 'Cancel'));
  }
  function hideHint() { $('#hint').hidden = true; }
  function deleteSel() {
    if (!S.sel) return;
    pushUndo();
    if (S.sel.kind === 'node') {
      const id = S.sel.id, n = node(id);
      S.project.nodes = S.project.nodes.filter(x => x.id !== id);
      S.project.edges = S.project.edges.filter(e => e.from !== id && e.to !== id);
      if (S.focus === id) S.focus = null;
      toast(`Deleted ${n ? n.name : 'node'}`, { action: { label: 'Undo', fn: doUndo } });
    } else {
      S.project.edges = S.project.edges.filter(e => e.id !== S.sel.id);
      toast('Deleted connection', { action: { label: 'Undo', fn: doUndo } });
    }
    S.sel = null; if (S.panel === 'sel') S.panel = null;
    structureChanged();
  }
  function structureChanged() { computeFocus(); renderAll(); scheduleSave(); refreshIssues(); }
  function touch(ids) {
    (ids || []).forEach(id => { const n = node(id), el = cardEls.get(id); if (n && el) fillCard(el, n); });
    scheduleSave(); refreshIssues(); updateToolbar();
  }
  /* Multi-select (Shift/Ctrl-click a card, Shift-drag a box) → bulk edit panel. */
  function setMulti(ids, add) {
    const m = add && S.multi ? new Set(S.multi) : new Set();
    if (add && !S.multi && S.sel && S.sel.kind === 'node') m.add(S.sel.id);
    ids.forEach(id => m.add(id));
    S.multi = m.size ? m : null;
    if (S.multi && S.multi.size >= 2) { S.sel = null; S.panel = 'multi'; updateCardStates(); renderPanel(); updateToolbar(); }
    else if (S.multi && S.multi.size === 1) { const id = [...S.multi][0]; S.multi = null; select({ kind: 'node', id }); }
    else { S.multi = null; select(null); }
  }
  function toggleMulti(id) {
    const m = S.multi ? new Set(S.multi) : new Set(S.sel && S.sel.kind === 'node' ? [S.sel.id] : []);
    if (m.has(id)) m.delete(id); else m.add(id);
    S.multi = null; setMulti([...m], false);
  }
  function multiPanel() {
    const ids = [...(S.multi || [])].filter(id => node(id)), ns = ids.map(node);
    const head = h('div', { class: 'p-head' }, h('div', { class: 'ttl', style: 'font-family:var(--sans)' }, `${ids.length} selected`), closeBtn());
    const apply = (patch, what) => { pushUndo(); const ch = C.applyToMany(S.project, ids, patch); touch(ch); renderPanel(); toast(`${what} set on ${ch.length} of ${ids.length}.`, ch.length ? 'ok' : ''); };
    const same = k => { const v = ns.map(n => n[k]); return v.every(x => x === v[0]) ? v[0] : undefined; };
    const dom = h('input', { class: 'inp', value: same('domain') || '', placeholder: 'e.g. dp, film' });
    const sel = (opts, cur) => { const s = h('select', { class: 'sel' }, ...opts.map(([v, l]) => { const o = h('option', { value: v }, l); if (v === cur) o.selected = true; return o; })); return s; };
    const tier = sel([['', '—'], ['1', '1 (core)'], ['2', '2'], ['3', '3']], same('tier') == null ? '' : String(same('tier')));
    const st = sel([['', '—'], ['draft', 'draft'], ['active', 'active'], ['deprecated', 'deprecated']], same('status') || '');
    const tg = sel([['__', '—'], ['', 'project default'], ['portable', 'portable'], ['claude-code', 'Claude Code']], same('target') === undefined ? '__' : same('target'));
    const field = (label, input, onApply) => h('div', { class: 'fld' }, h('div', { class: 'lb' }, label), h('div', { class: 'bulkrow' }, input, h('button', { class: 'btn sm', onclick: onApply }, 'Apply')));
    const others = S.project.nodes.filter(n => !S.multi.has(n.id) && n.type !== 'parallel').sort((a, b) => a.name < b.name ? -1 : 1);
    const to = sel([['', 'choose a node…']].concat(others.map(n => [n.id, n.name])), '');
    const kind = sel(['REQUIRED', 'OPTIONAL', 'NEXT'].map(k => [k, kindName(k)]), 'OPTIONAL');
    [...kind.options].forEach(o => { o.title = kindTip(o.value); });
    const addArrows = () => {
      if (!to.value) { toast('Choose the node the arrows point to.'); return; }
      pushUndo(); let n = 0; const bad = [];
      ids.forEach(id => { const r = C.addEdge(S.project, id, to.value, kind.value); if (r.edge) n++; else bad.push(r.error); });
      structureChanged(); toast(`${n} arrow(s) added` + (bad.length ? `; ${bad.length} skipped (${bad[0]})` : '') + '. Undo with Ctrl+Z.', n ? 'ok' : '');
    };
    const body = h('div', { class: 'p-body' },
      h('p', { class: 'hintx' }, 'Shift- or Ctrl-click cards to add or remove them; Shift-drag on empty canvas to select a box. One Undo reverts each Apply.'),
      h('div', { class: 'flist' }, ns.map(n => h('button', { class: 'fchip', onclick: () => toggleMulti(n.id) }, n.name, ' ×'))),
      field('Domain', dom, () => apply({ domain: dom.value.trim() }, 'Domain')),
      field('Tier', tier, () => tier.value && apply({ tier: Number(tier.value) }, 'Tier')),
      field('Status', st, () => st.value && apply({ status: st.value }, 'Status')),
      field('Target', tg, () => tg.value !== '__' && apply({ target: tg.value }, 'Target')),
      h('div', { class: 'sec-h' }, 'Add an arrow from each'),
      h('div', { class: 'bulkrow' }, kind, to, h('button', { class: 'btn sm primary', onclick: addArrows }, 'Add')),
      h('div', { class: 'ftrail' }, h('button', { class: 'btn', onclick: () => setMulti([], false) }, 'Clear selection')));
    return [head, body];
  }
  function select(sel) {
    if (sel && S.multi) S.multi = null;
    if (sel && sel.kind === 'node' && S.sel && S.sel.id !== sel.id) S.fileIdx = 0;
    if (!sel || sel.kind !== 'node' || (S.hl && S.hl.id !== sel.id)) S.hl = null;
    S.sel = sel;
    if (sel) {
      S.panel = 'sel';
      if (sel.kind === 'node') { const n = node(sel.id); if (!tabsFor(n).some(t => t[0] === S.tab)) S.tab = 'meta'; }
    } else if (S.panel === 'sel') S.panel = null;
    updateCardStates(); renderPanel(); updateToolbar();
    if (sel && sel.kind === 'node' && isNarrow() && S.view === 'graph') centerOn(sel.id);
  }
  // Template: copy a node (text, sections, attachments, settings) without its arrows, folder link or disk shape.
  function duplicateNode(id) {
    const n = node(id); if (!n) return;
    const props = JSON.parse(JSON.stringify(n));
    ['id', 'origin', 'srcFront', 'srcNoRes', 'srcNoEol'].forEach(k => delete props[k]);
    props.name = n.type === 'parallel' || n.type === 'hook' ? n.name : uniqueName(n.name + '-copy');
    props.x = (n.x || 0) + 40; props.y = (n.y || 0) + 120;
    if ('status' in props) props.status = 'draft';
    pushUndo(); const c = C.newNode(n.type, props); S.project.nodes.push(c);
    structureChanged(); select({ kind: 'node', id: c.id }); centerOn(c.id);
    toast(`Created ${c.name}. Rename it and change what differs.`, 'ok');
  }
  /* Suggest links: proposals come from SGCore.suggestLinks; nothing changes until "Add". */
  function openSuggest(opts) {
    opts = opts || {};
    const byId = id => S.project.nodes.find(n => n.id === id);
    const rows = C.suggestLinks(S.project).map(x => Object.assign({ on: x.confidence === 'high' }, x));
    if (!rows.length) { toast('No suggestions: no skill names another skill that is not already linked.'); return; }
    const list = h('div', { class: 'sglist' });
    const count = h('span', { class: 'note' });
    const upd = () => { count.textContent = rows.filter(r => r.on).length + ' of ' + rows.length + ' selected'; };
    const draw = () => {
      const nHigh = rows.filter(r => r.confidence === 'high').length;
      list.replaceChildren(...rows.flatMap((r, i) => {
        const head = i === 0 && nHigh ? [h('div', { class: 'sec-h' }, 'Clear links (' + nHigh + '), selected')]
          : i === nHigh ? [h('div', { class: 'sec-h' }, 'Less sure (' + (rows.length - nHigh) + '), not selected')] : [];
        const cb = h('input', { type: 'checkbox' }); cb.checked = r.on;
        cb.addEventListener('change', () => { r.on = cb.checked; upd(); });
        const kind = h('select', { class: 'sel sm', 'aria-label': 'Arrow type' }, ...r.allowed.map(k => { const o = h('option', { value: k, title: kindTip(k) }, kindName(k)); if (k === r.kind) o.selected = true; return o; }));
        kind.addEventListener('change', () => { r.kind = kind.value; });
        const cond = h('input', { class: 'inp sm', value: r.condition, placeholder: 'condition (optional)', 'aria-label': 'Condition' });
        cond.addEventListener('change', () => { r.condition = cond.value; });
        const flip = h('button', { class: 'btn sm', title: 'Reverse the arrow', onclick: () => {
          const a = byId(r.to), b = byId(r.from), al = C.allowedKinds(a, b);
          if (!al.length) { toast('That direction is not allowed for these node types.', 'err'); return; }
          [r.from, r.to, r.fromName, r.toName] = [r.to, r.from, r.toName, r.fromName];
          r.allowed = al; if (!al.includes(r.kind)) r.kind = al[0]; draw();
        } }, '⇄');
        return head.concat(h('div', { class: 'sgrow' + (r.confidence === 'high' ? '' : ' low') },
          h('label', { class: 'sgh' }, cb, h('span', { class: 'mono' }, r.fromName), h('span', { class: 'note' }, ' → '), h('span', { class: 'mono' }, r.toName),
            r.reason ? h('span', { class: 'chip' + (r.confidence === 'high' ? ' gen' : ' warn') }, r.reason) : null),
          h('div', { class: 'sgctl' }, kind, cond, flip),
          h('div', { class: 'sgs note' }, '“' + r.sentence + '”' + (r.count > 1 ? '  (named ' + r.count + '×)' : ''))));
      }));
      upd();
    };
    const all = (v) => { rows.forEach(r => { r.on = v; }); draw(); };
    draw();
    modal({ title: 'Suggest links', wide: true, content: h('div', null,
      h('p', { class: 'hintx' }, 'Each row is a place where one skill names another in its text. Clear links are selected; less sure ones (lists, tables, quotes) are not. Direction comes from the wording, so "Load before …" in a skill points the arrow at that skill. Change anything, then Add.'),
      h('div', { class: 'sgtop' }, h('button', { class: 'btn sm', onclick: () => all(true) }, 'Select all'), h('button', { class: 'btn sm', onclick: () => all(false) }, 'Select none'), count),
      list),
      buttons: [{ label: 'Cancel' }, { label: 'Add selected', primary: true, onClick: () => {
        const pick = rows.filter(r => r.on);
        if (!pick.length) return;
        pushUndo();
        let n = 0; const bad = [];
        for (const r of pick) {
          const res = C.addEdge(S.project, r.from, r.to, r.kind);
          if (res.edge) { res.edge.condition = r.condition || ''; n++; } else bad.push(r.fromName + ' → ' + r.toName + ': ' + res.error);
        }
        renderAll(); scheduleSave(); refreshIssues();
        toast(n + ' arrow' + (n === 1 ? '' : 's') + ' added' + (n && opts.layout ? ' and the graph laid out' : '') + (bad.length ? '; ' + bad.length + ' skipped (' + bad[0] + ')' : '') + '. Undo with Ctrl+Z.', bad.length ? '' : 'ok');
        if (n && opts.layout) autoLayoutAll('join');
      } }] });
  }
  // 'join' = part of an action that already pushed its undo step (Suggest links, then lay out): one Ctrl+Z reverts both.
  function autoLayoutAll(how) {
    if (how !== 'join') pushUndo();
    if (S.focus) { exitFocus(true); }
    relayout(S.project);
    renderAll(); fit(); scheduleSave();
  }
  function enterFocus(id) { S.focus = id; computeFocus(); renderAll(); fit(); updateToolbar(); }
  function exitFocus(silent) { S.focus = null; computeFocus(); if (!silent) { renderAll(); fit(); } updateToolbar(); }
  function setView(v) {
    S.view = v; renderAll(); if (v === 'graph') requestAnimationFrame(fit); updateToolbar();
  }
  function goTo(issue) {
    if (issue.edgeId && edgeOf(issue.edgeId)) { const e = edgeOf(issue.edgeId); if (S.focus && !isVis(e.from)) exitFocus(); S.tab = 'meta'; select({ kind: 'edge', id: issue.edgeId }); centerOn(e.from); }
    else if (issue.nodeId && node(issue.nodeId)) { if (S.focus && !isVis(issue.nodeId)) exitFocus(); S.tab = 'issues'; select({ kind: 'node', id: issue.nodeId }); centerOn(issue.nodeId); }
  }

  /* ------------------------------------------------------------------ toolbar */
  let tbEls = {};
  function buildToolbar() {
    const tb = $('#toolbar');
    const mk = (cls, txt, title, fn, extra) => h('button', { class: 'btn ' + cls, title, onclick: fn, 'data-menu': extra ? '1' : null }, txt);
    tbEls.name = h('button', { class: 'btn ghost projname' , title: 'Project settings', onclick: openSettings }, '');
    tbEls.add = h('button', { class: 'btn primary', 'data-menu': '1', title: 'Add a node', onclick: e => openMenu(e.currentTarget, addItems()) }, '+ Add ▾');
    tbEls.layout = mk('wide-only', 'Auto-layout', 'Arrange the graph left to right', autoLayoutAll);
    tbEls.suggest = mk('wide-only', 'Suggest links', 'Propose arrows from where skills name each other in their text', openSuggest);
    tbEls.undo = mk('wide-only', '↶', 'Undo (Ctrl+Z)', doUndo);
    tbEls.redo = mk('wide-only', '↷', 'Redo (Ctrl+Y)', doRedo);
    tbEls.search = h('input', { class: 'search wide-only', type: 'search', placeholder: 'Search nodes…', 'aria-label': 'Search nodes' });
    tbEls.search.addEventListener('input', () => { S.search = tbEls.search.value; applySearch(); });
    tbEls.search.addEventListener('keydown', e => {
      if (e.key === 'Enter') { const m = S.project.nodes.find(n => matches(n) && isVis(n.id)); if (m && S.search.trim()) { select({ kind: 'node', id: m.id }); centerOn(m.id); } }
      if (e.key === 'Escape') { tbEls.search.value = ''; S.search = ''; applySearch(); tbEls.search.blur(); }
    });
    tbEls.seg = h('div', { class: 'seg wide-only' },
      tbEls.segG = h('button', { onclick: () => setView('graph') }, 'Graph'),
      tbEls.segO = h('button', { onclick: () => setView('outline') }, 'Outline'));
    tbEls.mode = h('div', { class: 'seg mode wide-only', title: 'Guided hides advanced options; Expert shows everything' },
      tbEls.modeG = h('button', { onclick: () => setMode('guided') }, 'Guided'), tbEls.modeE = h('button', { onclick: () => setMode('expert') }, 'Expert'));
    tbEls.lib = mk('wide-only', 'Library', 'Shared patterns and templates', toggleLib);
    tbEls.att = mk('wide-only', 'Attachments', 'Show attachments as small cards on the graph', toggleAttach);
    tbEls.dry = mk('wide-only', 'Dry run', 'Trace what Claude would load for a request', toggleDry);
    tbEls.focus = mk('wide-only', 'Focus', 'Show only the selected node and its descendants', toggleFocus);
    tbEls.folders = wsMakeFolders(); tbEls.rootSel = wsMakeRootSel('wide-only');
    tbEls.saved = h('button', { class: 'saved filestat wide-only', type: 'button', title: 'The graph is kept in this browser automatically. Click to save it to a file.', onclick: saveToFile });
    setInterval(updateSaved, 30000);
    tbEls.cloud = h('button', { class: 'saved cloud wide-only local', type: 'button', disabled: true, onclick: () => SGCloud.retry() }, 'Local only');
    if (typeof SGCloud !== 'undefined') { const cs = SGCloud.status(); updateCloud(cs.status, cs.reason); }
    tbEls.meter = h('button', { class: 'meter wide-only', title: 'Skill listing budget', onclick: openBudget },
      h('div', { class: 'lbl' }, h('span', null, 'Listing'), tbEls.meterPct = h('span')), h('div', { class: 'bar' }, tbEls.meterBar = h('i')));
    tbEls.issues = h('button', { class: 'btn badge-issues', title: 'Issues', onclick: toggleIssues }, 'Issues ', tbEls.issuesN = h('span', { class: 'n' }, '0'));
    tbEls.file = h('button', { class: 'btn wide-only', 'data-menu': '1', onclick: e => openMenu(e.currentTarget, fileItems(), { right: true }) }, 'File ▾');
    tbEls.burger = h('button', { class: 'btn narrow-only', 'data-menu': '1', title: 'Menu', 'aria-label': 'Menu', onclick: e => openMenu(e.currentTarget, burgerItems(), { right: true }) }, '☰');
    tb.append(tbEls.name, tbEls.add, h('span', { class: 'tb-sep wide-only' }), tbEls.layout, tbEls.suggest, tbEls.undo, tbEls.redo, h('span', { class: 'tb-sep wide-only' }),
      tbEls.search, tbEls.rootSel, tbEls.seg, tbEls.focus, h('span', { class: 'tb-sep wide-only' }), tbEls.lib, tbEls.att, tbEls.dry, tbEls.folders, h('span', { class: 'tb-sp' }), tbEls.mode, tbEls.saved, tbEls.cloud, tbEls.meter, tbEls.issues, tbEls.file, tbEls.burger);
  }
  function addItems() {
    const G_HINT = { router: 'Front door that picks the right skill', skill: 'A task Claude knows how to do', ref: 'Rules and examples Claude looks up', agent: 'A helper that works on its own', connector: 'Link to an outside tool (MCP)', parallel: 'Do the same thing for many items at once' };
    const wiz = { router: 1, skill: 1, ref: 1, agent: 1, meta: 0 };
    const types = guided() ? TYPES.filter(t => t !== 'meta') : TYPES;
    const items = [{ header: guided() ? 'Add to the graph' : 'Add node' }].concat(types.map(t => ({ label: TS(t).label + ' - ' + (guided() ? G_HINT[t] : TYPE_HINT[t]), icon: TS(t).icon, iconStyle: 'color:' + TS(t).color + ';font-weight:700',
      onClick: () => (wiz[t] && guided() ? openWizard(t) : addNode(t)) })));
    if (!guided()) items.push({ sep: true }, { label: 'Skill wizard…', icon: '✎', onClick: () => openWizard('skill') });
    return items;
  }
  function fileItems() {
    const sn = S.sel && S.sel.kind === 'node' ? node(S.sel.id) : null, skillSel = isSkillLike(sn);
    return [
      { label: 'New project…', onClick: newProject }, { label: 'Load sample', onClick: loadSample }, { sep: true },
    ].concat(exampleItems(), [{ sep: true },
      { label: 'Open cloud graph…', disabled: typeof SGCloud === 'undefined' || !SGCloud.available(), onClick: openCloudDlg },
      { label: 'Import .zip / .json / .md…', onClick: () => { const f = $('#fileInput'); f.value = ''; f.click(); } }, { sep: true },
      { label: 'Export plugin .zip', onClick: exportPlugin }, { label: 'Export skillgraph.json', onClick: exportJson },
      { label: skillSel ? `Export skill "${sn.name}" .zip (claude.ai)` : 'Export selected skill .zip (claude.ai)', disabled: !skillSel, onClick: exportSkill },
      { label: 'Export .canvas (Obsidian)', onClick: exportCanvas }
    ].concat(wsFileItems(), [{ sep: true }, { label: 'Project settings…', onClick: openSettings }]));
  }
  function burgerItems() {
    const hasSel = S.sel && S.sel.kind === 'node';
    const bp = budgetPct();
    return [
      { label: 'Auto-layout', onClick: autoLayoutAll }, { label: 'Suggest links…', onClick: openSuggest }, { label: 'Undo', disabled: !S.undo.length, onClick: doUndo }, { label: 'Redo', disabled: !S.redo.length, onClick: doRedo },
      { label: 'Search…', onClick: openSearchDlg }, { sep: true },
      { label: 'Graph view', checked: S.view === 'graph', onClick: () => setView('graph') }, { label: 'Outline view', checked: S.view === 'outline', onClick: () => setView('outline') },
      S.focus ? { label: 'Exit focus', onClick: () => exitFocus() } : { label: 'Focus selected node', disabled: !hasSel, onClick: toggleFocus },
      { label: `Listing budget: ${bp}%`, onClick: openBudget }, { sep: true },
      { label: 'Dry run…', onClick: toggleDry }, { label: 'Library…', checked: S.libOpen, onClick: toggleLib }, { label: 'Show files on graph', checked: S.attach, onClick: toggleAttach },
      { label: 'Guided mode', checked: guided(), onClick: () => setMode('guided') }, { label: 'Expert mode', checked: !guided(), onClick: () => setMode('expert') }, { sep: true }
    ].concat(fileItems());
  }
  function toggleFocus() {
    if (S.focus) exitFocus(); else if (S.sel && S.sel.kind === 'node') { if (S.view !== 'graph') S.view = 'graph'; enterFocus(S.sel.id); }
  }
  function toggleIssues() { S.panel = S.panel === 'issues' ? (S.sel ? 'sel' : null) : 'issues'; renderPanel(); updateToolbar(); }
  function setMode(m) { S.mode = m; try { localStorage.setItem('sg:mode', m); } catch (e) { /* ignore */ } document.body.dataset.mode = m; renderAll(); if (S.libOpen) renderLib(); }
  function toggleAttach() { S.attach = !S.attach; try { localStorage.setItem('sg:attach', S.attach ? '1' : '0'); } catch (e) { /* ignore */ } renderAll(); requestAnimationFrame(fit); }
  function budgetPct() { return S.budget && S.budget.budgetChars ? Math.round(S.budget.listingChars / S.budget.budgetChars * 100) : 0; }
  // One save status: the browser copy (autosave) and the file copy (export or Save to disk); click = save a file.
  function markFileSaved() { S.fileAt = Date.now(); S.fileDirty = false; updateSaved(); }
  function agoText(t) { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; }
  function updateSaved() {
    if (!tbEls.saved) return;
    const b = S.saveState === 'saved' ? ' ✓' : S.saveState === 'saving' ? ' …' : ' ✗';
    const f = !S.fileAt ? 'File: not saved' : S.fileDirty ? 'File: changes not saved' : 'File: saved ' + agoText(S.fileAt);
    // 'In this browser' shortens to 'Browser' on laptop widths (ui.css) so the toolbar does not overflow.
    tbEls.saved.replaceChildren(h('span', { class: 'sv-long' }, 'In this browser'), h('span', { class: 'sv-short' }, 'Browser'), b + ' · ' + f);
    tbEls.saved.classList.toggle('pending', !S.fileAt || !!S.fileDirty);
    tbEls.saved.title = 'The graph is kept in this browser automatically. Click to ' + (saveGoesToDisk() ? 'save changes to your skill folders.' : 'export skillgraph.json.') + (S.fileAt ? ' Last file save: ' + new Date(S.fileAt).toLocaleTimeString() + '.' : '');
  }
  // The desktop app with skill folders added: the click opens Save changes to disk; anywhere else it exports skillgraph.json.
  function saveGoesToDisk() { return typeof wsUsable === 'function' && wsUsable() && !!(WS.roots && WS.roots.length) && !!(window.SGApp && SGApp.ws); }
  function saveToFile() {
    if (saveGoesToDisk()) SGApp.ws.openSaveDisk(); else exportJson();
  }
  const CLOUD_LABEL = { ok: 'Cloud ✓', syncing: 'Cloud syncing…', local: 'Local only', error: 'Cloud error' };
  function updateCloud(st, reason) {
    if (!tbEls.cloud) return;
    tbEls.cloud.textContent = CLOUD_LABEL[st] || ''; tbEls.cloud.className = 'saved cloud wide-only ' + st;
    tbEls.cloud.title = (reason || '') + (st === 'error' ? ' (click to retry)' : '');
    tbEls.cloud.disabled = st !== 'error';
  }
  function updateToolbar() {
    if (!tbEls.name) return;
    tbEls.name.replaceChildren(P().name || 'Untitled', h('span', { class: 'sub wide-only' }, ' · ' + (P().pluginName || '') + ' v' + (P().version || '')));
    tbEls.undo.disabled = !S.undo.length; tbEls.redo.disabled = !S.redo.length;
    tbEls.segG.classList.toggle('on', S.view === 'graph'); tbEls.segO.classList.toggle('on', S.view === 'outline');
    const hasSel = S.sel && S.sel.kind === 'node';
    tbEls.focus.textContent = S.focus ? 'Exit focus' : 'Focus'; tbEls.focus.classList.toggle('active', !!S.focus);
    tbEls.focus.disabled = !S.focus && !hasSel;
    tbEls.modeG.classList.toggle('on', guided()); tbEls.modeE.classList.toggle('on', !guided());
    tbEls.att.classList.toggle('active', S.attach); tbEls.lib.classList.toggle('active', S.libOpen); tbEls.dry.classList.toggle('active', S.panel === 'dry');
    const c = { error: 0, warn: 0, info: 0 }; S.issues.forEach(i => c[i.severity]++);
    const tot = c.error + c.warn + c.info;
    tbEls.issuesN.textContent = tot; tbEls.issues.className = 'btn badge-issues' + (c.error ? ' e' : c.warn ? ' w' : tot ? ' i' : '') + (S.panel === 'issues' ? ' active' : '');
    tbEls.issues.title = `${c.error} errors, ${c.warn} warnings, ${c.info} info`;
    const pct = budgetPct();
    tbEls.meterPct.textContent = pct + '%'; tbEls.meterBar.style.width = clamp(pct, 0, 100) + '%';
    tbEls.meter.className = 'meter wide-only' + (pct > 100 ? ' over' : pct > 75 ? ' warn' : '');
    tbEls.meter.title = S.budget ? `Skill listing: ${S.budget.listingChars.toLocaleString()} of ${S.budget.budgetChars.toLocaleString()} chars (1% of context). Click for details.` : 'Listing budget';
    const fb = $('#focusBar');
    fb.hidden = !S.focus && !S.trace;
    if (!S.focus && S.trace) { fb.replaceChildren(h('span', null, 'Dry run trace'), h('button', { class: 'btn sm', onclick: () => { S.trace = null; if (S.dry) S.dry.res = null; renderAll(); } }, 'Clear')); }
    else    if (S.focus) { const n = node(S.focus); fb.replaceChildren(h('span', null, 'Focus: ', h('b', { class: 'mono' }, n ? n.name : '')), h('button', { class: 'btn sm', onclick: () => exitFocus() }, 'Exit focus')); }
    updateSaved();
  }
  function applySearch() { updateCardStates(); if (S.view === 'outline') renderOutline(); }
  function openSearchDlg() {
    const inp = h('input', { class: 'inp', type: 'search', value: S.search, placeholder: 'Search by name or description' });
    inp.addEventListener('input', () => { S.search = inp.value; applySearch(); });
    const rs = wsMakeRootSel(''); rs.style.marginTop = '8px'; rs.style.width = '100%'; wsSyncSels();
    modal({ title: 'Search nodes', content: h('div', null, inp, rs), buttons: [{ label: 'Clear', onClick: () => { S.search = ''; applySearch(); } }, { label: 'Done', primary: true }] });
  }
  function openBudget() {
    const b = S.budget; if (!b) return;
    const rows = (b.perNode || []).slice().sort((x, y) => y.chars - x.chars);
    const tbl = h('table', null, h('tr', null, h('th', null, 'Node'), h('th', { class: 'num' }, 'Chars'), h('th', null, '')),
      rows.map(r => h('tr', null, h('td', { class: 'mono' }, r.name), h('td', { class: 'num' }, r.chars), h('td', null, r.truncated ? 'truncated' : ''))));
    modal({
      title: 'Skill listing budget', wide: true,
      content: h('div', null, h('p', null, `Every skill's name and description sit in the context listing. Total: ${b.listingChars.toLocaleString()} of ${b.budgetChars.toLocaleString()} chars (${budgetPct()}%), based on 1% of ${(P().contextTokens || 0).toLocaleString()} context tokens.`), tbl)
    });
  }

  /* ------------------------------------------------------------------ file menu actions */
  async function newProject() {
    if (!(await confirmDlg('New project', 'Start an empty project? The current one stays available through Undo until you reload.', 'Create'))) return;
    pushUndo(); const p = C.newProject({ name: 'Untitled project', pluginName: 'my-plugin' });
    p.project.name = p.project.name || 'Untitled project'; replaceProject(p, true);
  }
  async function loadSample() {
    if (!(await confirmDlg('Load sample', 'Replace the current project with the sample data-pipeline project? Undo can bring the current one back.', 'Load sample'))) return;
    pushUndo(); replaceProject(spread(SGSample()), true);
  }
  function replaceProject(p, doFit) {
    S.project = p; normalize(); S.sel = null; S.focus = null; S.panel = null; S.connect = null; computeFocus(); renderAll(); if (doFit) fit(); scheduleSave(); refreshIssues();
  }
  /* Ready graphs: relative to the app when served over http(s) (GitHub Pages, a local server), else
     from the public repo (file://, the claude.ai frame). Adding an example = a JSON in examples/ + a line here. */
  const EXAMPLES = [
    { name: 'Data pipeline: R, SQL Server, Power BI (26 skills)', path: 'examples/dp-pipeline/dp-pipeline.skillgraph.json' },
    { name: 'Film lab: narration, slides, clips (26 skills)', path: 'examples/film/film.skillgraph.json' },
  ];
  const RAW_BASE = 'https://raw.githubusercontent.com/jacekkotowski/apk-claude-model/main/';
  function exampleUrls(path) {
    const urls = [];
    if (/^https?:$/.test(location.protocol) && !/claude\.ai$/.test(location.hostname)) urls.push(new URL('../' + path, location.href).href, new URL(path, location.href).href);
    urls.push(RAW_BASE + path);
    return urls;
  }
  async function fetchGraph(urls) {
    let last = null;
    for (const u of urls) {
      try {
        const res = await fetch(u, { cache: 'no-store' });
        if (!res.ok) { last = new Error(res.status + ' ' + res.statusText); continue; }
        const text = await res.text();
        const name = (u.split('?')[0].split('/').pop() || 'skillgraph.json').replace(/[^A-Za-z0-9._-]/g, '') || 'skillgraph.json';
        return await STORE.importFileList([new File([text], /\.json$/i.test(name) ? name : name + '.json', { type: 'application/json' })]);
      } catch (e) { last = e; }
    }
    throw last || new Error('not found');
  }
  // Opens a graph from a link; ask = false when the user asked for it in the page address (?graph=).
  async function openGraphFrom(urls, label, ask, asCopy) {
    try {
      const r = await fetchGraph(urls);
      if (!r || !r.project) throw new Error('Nothing could be imported');
      if (ask && !(await confirmDlg('Open example', `Replace the current graph with "${label}" (${(r.project.nodes || []).length} nodes, ${(r.project.edges || []).length} arrows)? Undo brings the current one back.`, 'Open'))) return;
      if (asCopy) { const pm = r.project.project || (r.project.project = {}); pm.name = (pm.name || label) + ' (copy)'; pm.pluginName = (pm.pluginName || 'plugin') + '-copy'; }
      pushUndo(); replaceProject(r.project, true);
      if (!offerLinks(`Opened "${label}".`)) toast(`Opened "${label}". Undo restores the previous graph.`, 'ok');
    } catch (err) {
      console.error(err);
      toast('Could not open it here (' + (err && err.message || err) + '). Download the file and use File → Import.', { type: 'err', ms: 8000 });
    }
  }
  function exampleItems() {
    return [{ header: 'Open example' }].concat(...EXAMPLES.map(x => [
      { label: x.name, onClick: () => openGraphFrom(exampleUrls(x.path), x.name, true) },
      { label: '      Open as a copy (your own, named “… (copy)”)', onClick: () => openGraphFrom(exampleUrls(x.path), x.name, true, true) }]));
  }
  // A graph with skills but no arrows: offer the obvious next step (Suggest links, then Auto-layout). Returns true if shown.
  function offerLinks(prefix) {
    const units = S.project.nodes.filter(n => isSkillLike(n) || n.type === 'agent').length;
    if (units < 2 || S.project.edges.length) return false;
    toast(`${prefix} No arrows yet between the ${units} skills.`, { ms: 12000, action: { label: 'Find links and lay out', fn: () => openSuggest({ layout: true }) } });
    return true;
  }
  async function importFiles(files) {
    files = Array.from(files || []); if (!files.length) return;
    try {
      const r = await STORE.importFileList(files);
      if (!r || !r.project) throw new Error('Nothing could be imported');
      const nn = (r.project.nodes || []).length;
      const ok = await confirmDlg('Import', h('div', null, `Replace the current project with the imported "${(r.project.project || {}).name || 'project'}" (${nn} nodes, ${(r.project.edges || []).length} edges)?`,
        r.warnings && r.warnings.length ? h('div', null, h('p', null, `${r.warnings.length} warning(s):`), h('ul', { class: 'warnlist' }, r.warnings.map(w => h('li', null, w)))) : null), 'Replace');
      if (!ok) return;
      pushUndo(); replaceProject(r.project, true); if (!offerLinks('Imported.')) toast('Imported. Undo restores the previous project.');
    } catch (err) { console.error(err); toast('Import failed: ' + (err && err.message || err), 'err'); }
  }
  // Saves through the host downloads namespace (or <a download>) and maps host errors to toasts.
  async function saveOut(blobOrText, filename, mime, okMsg, okType) {
    try {
      const r = typeof blobOrText === 'string' ? await STORE.downloadText(blobOrText, filename, mime) : await STORE.downloadBlob(blobOrText, filename);
      if (r.filename !== filename) toast(`Saved ${r.filename}. Rename it to ${filename} for Obsidian`, { type: 'ok', ms: 7000 });
      else toast(okMsg, okType == null ? 'ok' : okType);
      return true;
    } catch (err) {
      const c = err && err.code;
      if (c === 'declined') toast('Save cancelled');
      else if (c === 'rate_limited') toast('Too many saves in a row. Try again in a moment', 'err');
      else if (c === 'host_unavailable') toast("Saving isn't supported in this app. Open the page in a browser", 'err');
      else { console.error(err); toast('Save failed: ' + (err && err.message || err), 'err'); }
      return false;
    }
  }
  async function exportPlugin() {
    try {
      const errs = S.issues.filter(i => i.severity === 'error').length;
      const blob = await STORE.exportPluginZip(S.project);
      if (await saveOut(blob, (P().pluginName || 'plugin') + '.zip', '', errs ? `Exported with ${errs} error(s) still open in Issues` : 'Plugin zip exported', errs ? '' : 'ok')) markFileSaved();
    } catch (err) { console.error(err); toast('Export failed: ' + (err && err.message || err), 'err'); }
  }
  async function exportJson() { const ok = await saveOut(JSON.stringify(S.project, null, 2), 'skillgraph.json', 'application/json', 'skillgraph.json exported'); if (ok) markFileSaved(); return ok; }
  async function exportSkill() {
    const n = S.sel && S.sel.kind === 'node' ? node(S.sel.id) : null; if (!isSkillLike(n)) return;
    try { const blob = await STORE.exportSkillZip(S.project, n.id); await saveOut(blob, n.name + '.zip', '', `Exported ${n.name}.zip`); }
    catch (err) { console.error(err); toast('Export failed: ' + (err && err.message || err), 'err'); }
  }
  function exportCanvas() { return saveOut(JSON.stringify(C.toJsonCanvas(S.project), null, 2), (P().pluginName || 'skillgraph') + '.canvas', 'application/json', 'Canvas exported'); }

  /* ------------------------------------------------------------------ cloud */
  async function openCloudDlg() {
    let items;
    try { items = await SGCloud.list(); } catch (e) { toast('Could not list cloud graphs: ' + (e && e.message || e), 'err'); return; }
    let m;
    const body = items.length ? h('div', { class: 'cloudlist' }, items.map(i => h('button', { class: 'btn', style: 'display:flex;justify-content:space-between;gap:16px;width:100%;margin:2px 0', onclick: () => { m.close(); SGCloud.open(i.id); } },
      h('span', { class: 'mono' }, i.pluginName), h('span', { class: 'sub' }, i.updatedAt ? new Date(i.updatedAt).toLocaleString() : '')))) : h('p', null, 'No graphs saved in the cloud yet.');
    m = modal({ title: 'Open cloud graph', content: body, buttons: [{ label: 'Close', primary: true }] });
  }
  function startCloud() {
    if (typeof SGCloud === 'undefined') return;
    SGCloud.init({
      getProject: () => S.project,
      applyProject: p => { pushUndo(); replaceProject(p, true); return S.project; },
      toast: (m, o) => toast(m, o),
      onStatus: (st, reason) => updateCloud(st, reason),
      isLocalDirty: () => S.saveState === 'saving',
      confirmDiscard: msg => confirmDlg('Unsynced changes', msg, 'Reload anyway'),
      onRemoteLoaded: () => wsCloudPending(S.project)
    }).catch(e => console.error('cloud init failed', e));
  }

  function openSettings() {
    const p = P(), d = Object.assign({ name: '', pluginName: '', version: '', description: '', namespaceRefs: false, contextTokens: 200000, defaultTarget: 'portable' }, p);
    const t = (label, key, o) => { o = o || {}; const el = h(o.multi ? 'textarea' : 'input', { class: o.multi ? 'ta' : 'inp' + (o.mono ? ' mono' : ''), value: d[key] == null ? '' : d[key], type: o.number ? 'number' : null, rows: o.multi ? 3 : null }); el.addEventListener('input', () => { d[key] = o.number ? Number(el.value) : el.value; if (key === 'pluginName') hint.textContent = /^[a-z0-9]+(-[a-z0-9]+)*$/.test(el.value) ? '' : 'Use kebab-case: lowercase letters, digits and hyphens'; }); const hint = h('div', { class: 'hintx bad' }); return h('label', { class: 'fld' }, h('div', { class: 'lb' }, label), el, o.hint ? h('div', { class: 'hintx' }, o.hint) : null, key === 'pluginName' ? hint : null); };
    const tgt = h('select', { class: 'sel' }, h('option', { value: 'portable' }, 'portable (claude.ai / any agent)'), h('option', { value: 'claude-code' }, 'claude-code (Claude Code extras)'));
    tgt.value = d.defaultTarget; tgt.addEventListener('change', () => { d.defaultTarget = tgt.value; });
    const ns = h('input', { type: 'checkbox', checked: !!d.namespaceRefs }); ns.addEventListener('change', () => { d.namespaceRefs = ns.checked; });
    modal({
      title: 'Project settings',
      content: h('div', null, t('Project name', 'name'),
        h('div', { class: 'row2' }, t('Plugin name (folder + namespace)', 'pluginName', { mono: true }), t('Version', 'version', { mono: true })),
        t('Description', 'description', { multi: true }),
        h('label', { class: 'chk' }, ns, h('span', null, 'Namespace references, e.g. ', h('code', { class: 'mono' }, 'dp:dp-qc-row-counts'))),
        h('div', { class: 'row2' }, t('Context tokens (for budget)', 'contextTokens', { number: true }), h('label', { class: 'fld' }, h('div', { class: 'lb' }, 'Default target'), tgt))),
      buttons: [{ label: 'Cancel' }, {
        label: 'Save', primary: true, onClick: () => {
          pushUndo(); const oldPn = P().pluginName; Object.assign(P(), d); if (typeof SGCloud !== 'undefined' && oldPn !== d.pluginName) SGCloud.renamed(oldPn, d.pluginName); P().contextTokens = Number(d.contextTokens) || 200000; updateToolbar(); scheduleSave(); refreshIssues(); renderPanel();
        }
      }]
    });
  }

  /* ------------------------------------------------------------------ panel */
  const tabsFor = n => {
    if (!n) return [['meta', 'Meta']];
    const out = guided() ? 'Preview' : 'Output';
    if (isSkillLike(n)) return [['meta', 'Meta'], ['body', 'Sections'], ['files', 'Files'], ['evals', 'Evals'], ['claude', 'How Claude sees it'], ['output', out], ['issues', 'Issues']];
    if (n.type === 'agent') return [['meta', 'Meta'], ['body', 'Sections'], ['claude', 'How Claude sees it'], ['output', out], ['issues', 'Issues']];
    return [['meta', 'Meta'], ['issues', 'Issues']];
  };
  function updateTabCounts() {
    if (!(S.panel === 'sel' && S.sel && S.sel.kind === 'node')) return;
    const iss = nodeIssues(S.sel.id), el = panelEl.querySelector('[data-tab="issues"] .cnt');
    if (el) { el.textContent = iss.length; el.className = 'cnt' + (iss.some(i => i.severity === 'error') ? ' e' : iss.some(i => i.severity === 'warn') ? ' w' : ''); el.hidden = !iss.length; }
  }
  function typeTag(type) { return h('span', { class: 'tag', style: '--tc:' + TS(type).color }, TS(type).label); }
  function closePanel() { if (S.panel === 'multi') { S.multi = null; S.panel = null; updateCardStates(); renderPanel(); updateToolbar(); return; } if (S.panel === 'issues' || S.panel === 'dry') S.panel = S.sel ? 'sel' : null; else { S.sel = null; S.panel = null; updateCardStates(); } renderPanel(); updateToolbar(); }
  function renderPanel() {
    if (!panelEl) return;
    const open = S.panel === 'issues' || S.panel === 'dry' || (S.panel === 'multi' && S.multi) || (S.panel === 'sel' && S.sel);
    panelEl.classList.toggle('open', !!open); document.body.classList.toggle('panel-open', !!open);
    if (!open) { panelEl.replaceChildren(panelGrip); return; }
    if (S.panel === 'issues') { panelEl.replaceChildren(panelGrip, ...issuesPanel()); return; }
    if (S.panel === 'dry') { panelEl.replaceChildren(panelGrip, ...dryPanel()); return; }
    if (S.panel === 'multi') { panelEl.replaceChildren(panelGrip, ...multiPanel()); return; }
    if (S.sel.kind === 'edge') { const e = edgeOf(S.sel.id); if (!e) { S.sel = null; S.panel = null; return renderPanel(); } panelEl.replaceChildren(panelGrip, ...edgePanel(e)); return; }
    const n = node(S.sel.id); if (!n) { S.sel = null; S.panel = null; return renderPanel(); }
    panelEl.replaceChildren(panelGrip, ...nodePanel(n));
  }
  const closeBtn = () => h('button', { class: 'btn ghost sm', title: 'Close', 'aria-label': 'Close panel', onclick: closePanel }, '✕');

  function nodePanel(n) {
    const tabs = tabsFor(n);
    const head = h('div', { class: 'p-head' }, typeTag(n.type), h('div', { class: 'ttl', title: n.name }, n.name), closeBtn());
    const actions = h('div', { class: 'p-actions' },
      h('button', { class: 'btn sm', onclick: () => startConnect(n.id) }, 'Connect…'),
      h('button', { class: 'btn sm', onclick: () => (S.focus === n.id ? exitFocus() : enterFocus(n.id)) }, S.focus === n.id ? 'Exit focus' : 'Focus'),
      h('button', { class: 'btn sm', title: 'A new node with the same text, sections and attachments, no arrows. Use it as a starting template.', onclick: () => duplicateNode(n.id) }, 'Duplicate as new ' + TS(n.type).label.toLowerCase()),
      h('button', { class: 'btn sm danger', onclick: deleteSel }, 'Delete'));
    const iss = nodeIssues(n.id);
    const tabBar = h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
      h('button', { class: 'tab' + (S.tab === id ? ' on' : ''), 'data-tab': id, role: 'tab', onclick: () => { S.tab = id; renderPanel(); } }, label,
        id === 'files' && n.files && n.files.length ? h('span', { class: 'cnt' }, n.files.length) : null,
        id === 'evals' && n.evals && n.evals.length ? h('span', { class: 'cnt' }, n.evals.length) : null,
        id === 'issues' ? h('span', { class: 'cnt' + (iss.some(i => i.severity === 'error') ? ' e' : iss.some(i => i.severity === 'warn') ? ' w' : ''), hidden: !iss.length }, iss.length) : null)));
    let body;
    try {
      body = S.tab === 'body' ? tabSections(n) : S.tab === 'files' ? tabFiles(n) : S.tab === 'evals' ? tabEvals(n) : S.tab === 'output' ? tabOutput(n) : S.tab === 'issues' ? tabIssues(n) : S.tab === 'claude' ? tabClaude(n) : tabMeta(n);
    } catch (err) { console.error(err); body = h('div', { class: 'empty-state' }, 'This tab failed to render: ' + err.message); }
    const pb = h('div', { class: 'p-body' }, body);
    pb.addEventListener('focusout', () => { S.pending = null; });
    return [head, actions, tabBar, pb];
  }

  /* field helpers */
  function fld(label, control, o) {
    o = o || {};
    return h('label', { class: 'fld' }, h('div', { class: 'lb' }, h('span', null, label), o.ctr || null), control, o.hint ? h('div', { class: 'hintx' }, o.hint) : null);
  }
  function textField(obj, key, label, ids, o) {
    o = o || {};
    const el = h(o.multi ? 'textarea' : 'input', { class: (o.multi ? 'ta' : 'inp') + (o.mono ? ' mono' : ''), type: o.multi ? null : (o.number ? 'number' : 'text'), rows: o.rows || 3, placeholder: o.ph || '', spellcheck: o.mono ? 'false' : null });
    el.value = o.get ? o.get(obj) : (obj[key] == null ? '' : obj[key]);
    const ctr = o.max ? h('span', { class: 'ctr' }, '') : null;
    const upd = () => { if (ctr) { ctr.textContent = `${el.value.length} / ${o.max}`; ctr.className = 'ctr' + (el.value.length > o.max ? ' over' : ''); } };
    upd();
    el.addEventListener('focus', beginEdit);
    el.addEventListener('input', () => {
      commitEdit(); const v = el.value;
      if (o.set) o.set(obj, v); else obj[key] = o.number ? (v === '' ? '' : Number(v)) : v;
      upd(); if (o.onInput) o.onInput(v);
      if (o.edge) { refreshEdgeLabel(o.edge); scheduleSave(); refreshIssues(); } else touch(ids);
    });
    const f = fld(label, el, { ctr, hint: o.hint });
    if (S.hl && S.hl.id === obj.id && S.hl.keys.has(o.hl || key)) f.classList.add('miss');
    return f;
  }
  function selectField(obj, key, label, options, ids, o) {
    o = o || {};
    const el = h('select', { class: 'sel' }, options.map(([v, l]) => h('option', { value: v }, l)));
    const cur = o.get ? o.get(obj) : obj[key]; el.value = cur == null ? '' : String(cur);
    el.addEventListener('change', () => {
      pushUndo(); const raw = el.value; const v = o.set ? o.set(raw) : (o.number ? Number(raw) : raw);
      obj[key] = v; if (o.edge) { refreshEdgeLabel(o.edge); scheduleSave(); refreshIssues(); } else touch(ids);
      if (o.rerender) { renderAll(); scheduleSave(); }
    });
    return fld(label, el, { hint: o.hint });
  }
  function checkField(obj, key, label, ids) {
    const el = h('input', { type: 'checkbox', checked: !!obj[key] });
    el.addEventListener('change', () => { pushUndo(); obj[key] = el.checked; touch(ids); });
    return h('label', { class: 'chk' }, el, h('span', null, label));
  }

  function tabMeta(n) {
    const ids = [n.id], box = h('div');
    const G = guided();
    box.append(nameField(n));
    { const ow = wsOriginRow(n); if (ow) box.append(ow); }
    if (n.type === 'parallel') {
      box.append(textField(n, 'description', 'Description', ids, { multi: true, rows: 2 }));
      box.append(textField(n, 'per', 'Runs once per…', ids, { ph: 'e.g. source table', hint: 'Used in the generated line: "for each …, launch one subagent".' }));
      box.append(textField(n, 'split', 'How the items are split', ids, { multi: true, rows: 2, ph: 'One item per row of the table list', hint: 'Where the list of items comes from.' }));
      box.append(textField(n, 'resultSchema', 'What each worker returns', ids, { multi: true, rows: 2, mono: true, ph: '{"table": str, "ok": bool, "note": str}', hint: 'Appended to the generated line and to every worker as "RETURN FORMAT".' }));
      box.append(h('div', { class: 'row2' },
        textField(n, 'maxConcurrent', 'Max at once', ids, { number: true, hint: '1 to 20' }),
        selectField(n, 'join', 'Join', [['all', 'all - wait for all'], ['first', 'first - first success'], ['none', 'none - fire and forget']], ids)));
      box.append(textField(n, 'joinAction', 'After joining', ids, { ph: 'e.g. report failures in one table' }));
      box.append(textField(n, 'failurePolicy', 'If a worker fails', ids, { multi: true, rows: 2, ph: 'Retry once, then report the item as failed', hl: 'failure' }));
    } else if (n.type === 'hook') {
      box.append(h('p', { class: 'hintx' }, 'A hook is a command Claude Code runs on an event (before a tool, after an edit, at session start…). Saved to hooks/hooks.json in the plugin. An arrow from the hook to a skill or agent only documents what it guards.'));
      box.append(selectField(n, 'event', 'When', C.HOOK_EVENTS.map(e => [e, e]), ids));
      box.append(textField(n, 'matcher', 'Which tools (matcher)', ids, { mono: true, ph: 'Bash   or   Edit|Write   (empty = all)', hint: 'Only for tool events (PreToolUse, PostToolUse).' }));
      box.append(textField(n, 'command', 'Command', ids, { mono: true, ph: 'python "${CLAUDE_PLUGIN_ROOT}/hooks/check.py"' }));
      box.append(textField(n, 'timeout', 'Timeout (seconds, 0 = default)', ids, { number: true }));
      box.append(textField(n, 'description', 'What it is for', ids, { multi: true, rows: 2 }));
    } else if (n.type === 'connector') {
      box.append(textField(n, 'description', 'Description', ids, { multi: true, rows: 2 }));
      box.append(textField(n, 'server', 'MCP server name', ids, { mono: true, hint: 'Referenced as server:tool in generated lines.' }));
      box.append(textField(n, 'tools', 'Tools (comma separated)', ids, { mono: true, get: o => (o.tools || []).join(', '), set: (o, v) => { o.tools = v.split(/[\s,]+/).filter(Boolean); } }));
      box.append(textField(n, 'authNotes', 'How it signs in', ids, { multi: true, rows: 2, ph: 'Uses Windows authentication', hint: 'Never paste secrets here.', hl: 'authNotes' }));
      box.append(textField(n, 'limits', 'Limits', ids, { multi: true, rows: 2, ph: 'Max 10 000 rows per query', hl: 'limits' }));
      if (!G) {
        box.append(textField(n, 'command', 'Command (stdio)', ids, { mono: true, ph: 'npx' }));
        box.append(textField(n, 'args', 'Arguments (one per line)', ids, { multi: true, mono: true, rows: 3, get: o => (o.args || []).join('\n'), set: (o, v) => { o.args = v.split('\n').map(s => s.trim()).filter(Boolean); } }));
        box.append(textField(n, 'url', 'URL (http servers)', ids, { mono: true, ph: 'https://…' }));
      } else {
        box.append(h('div', { class: 'note' }, 'Command, arguments and URL are available in Expert mode.'));
      }
    } else {
      box.append(textField(n, 'description', G ? 'Short description' : 'Description', ids, { multi: true, rows: 3, max: 1024, hint: G ? 'One or two sentences: what it does and when Claude should pick it. Claude reads only this to decide whether to open the skill.' : 'What it does and when to use it. This is what Claude reads to decide whether to load it.' }));
      if (isSkillLike(n)) {
        if (!G) box.append(textField(n, 'whenToUse', 'When to use', ids, { multi: true, rows: 2, hint: 'Portable target merges this into the description.' }));
        if (!G) box.append(h('div', { class: 'row2' },
          selectField(n, 'type', 'Type', SKILL_LIKE.map(t => [t, TS(t).label]), ids, { rerender: true }),
          selectField(n, 'tier', 'Tier', [[0, '0 - router / entry'], [1, '1 - core'], [2, '2 - sub'], [3, '3 - leaf']], ids, { number: true })));
        box.append(G ? selectField(n, 'status', 'Status', [['draft', 'draft - still being written'], ['active', 'active - ready to use'], ['deprecated', 'deprecated - do not use']], ids)
          : h('div', { class: 'row2' },
            selectField(n, 'status', 'Status', [['draft', 'draft'], ['active', 'active'], ['deprecated', 'deprecated']], ids),
            selectField(n, 'target', 'Target', [['', 'project default (' + (P().defaultTarget || 'portable') + ')'], ['portable', 'portable'], ['claude-code', 'claude-code']], ids)));
        if (!G) {
          box.append(h('div', { class: 'row2' }, textField(n, 'domain', 'Domain prefix', ids, { mono: true }), textField(n, 'license', 'License', ids)));
          if (!n.cc) n.cc = { userInvocable: true, disableModelInvocation: false, model: '', effort: '', allowedTools: '', background: null };
          const cc = n.cc;
          box.append(h('details', { class: 'grp' }, h('summary', null, 'Claude Code options'),
            h('div', { class: 'note', style: 'margin-bottom:8px' }, 'Only compiled for the claude-code target; linted on portable.'),
            checkField(cc, 'userInvocable', 'User-invocable (slash command)', ids), checkField(cc, 'disableModelInvocation', 'Disable model invocation', ids),
            h('div', { class: 'row2' }, textField(cc, 'model', 'Model', ids, { mono: true }), textField(cc, 'effort', 'Effort', ids, { mono: true })),
            textField(cc, 'allowedTools', 'Allowed tools', ids, { mono: true, ph: 'Read, Grep, Bash(git *)' }),
            selectField(cc, 'background', 'Background (with FORK)', [['', 'unset'], ['true', 'true'], ['false', 'false']], ids, { get: o => (o.background == null ? '' : String(o.background)), set: v => (v === '' ? null : v === 'true') })));
          box.append(rawFrontmatter(n));
        }
      } else {
        box.append(textField(n, 'tools', G ? 'Tools it may use' : 'Tools', ids, { mono: true, ph: 'Read, Grep, Bash', hint: G ? 'Comma separated. Leave empty to allow the default tools.' : null }));
        if (!G) box.append(h('div', { class: 'row2' }, textField(n, 'model', 'Model', ids, { mono: true }), textField(n, 'domain', 'Domain prefix', ids, { mono: true })));
        box.append(selectField(n, 'status', 'Status', [['draft', 'draft'], ['active', 'active'], ['deprecated', 'deprecated']], ids));
        if (!G) box.append(rawFrontmatter(n));
      }
    }
    box.append(textField(n, 'notes', 'Notes / comments (saved in skillgraph.json, never written into the skill)', ids, { multi: true, rows: 2 }));
    return box;
  }
  function rawFrontmatter(n) {
    const ta = h('textarea', { class: 'ta mono', rows: 4, spellcheck: 'false' }), msg = h('div', { class: 'hintx bad' });
    ta.value = JSON.stringify(n.extraFrontmatter || {}, null, 2);
    ta.addEventListener('focus', beginEdit);
    ta.addEventListener('input', () => {
      try { const v = JSON.parse(ta.value || '{}'); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Must be an object'); commitEdit(); n.extraFrontmatter = v; msg.textContent = ''; scheduleSave(); refreshIssues(); }
      catch (e) { msg.textContent = 'Not valid JSON yet: ' + e.message; }
    });
    return h('details', { class: 'grp' }, h('summary', null, 'Raw frontmatter (extra keys)'), h('div', { class: 'note', style: 'margin-bottom:8px' }, 'Keys the editor has no field for. Written into the frontmatter as-is (JSON object).'), ta, msg);
  }
  function nameField(n) {
    const el = h('input', { class: 'inp mono', value: n.name || '', spellcheck: 'false' });
    const hint = h('div', { class: 'hintx bad' });
    const validatable = isSkillLike(n) || n.type === 'agent';
    const check = () => { if (validatable) { const m = C.validateName(el.value) || []; hint.textContent = m.join(' · '); } };
    el.addEventListener('input', check); check();
    el.addEventListener('keydown', e => { if (e.key === 'Enter') el.blur(); });
    el.addEventListener('change', () => {
      const v = el.value.trim(); if (v === n.name) return;
      if (!v) { el.value = n.name; return; }
      pushUndo();
      if (validatable) { const r = C.renameNode(S.project, n.id, v); if (n.name !== v) n.name = v; toast(`Renamed to ${v}` + (r && r.replaced ? `. Updated ${r.replaced} reference${r.replaced === 1 ? '' : 's'}.` : ''), 'ok'); }
      else n.name = v;
      renderAll(); scheduleSave(); refreshIssues();
    });
    const lab = fld(n.type === 'parallel' ? 'Label' : n.type === 'connector' ? 'Name' : 'Name (lowercase-kebab)', el, { hint: validatable ? 'Renaming rewrites references in other bodies.' : null });
    lab.append(hint);
    return lab;
  }

  function tabBody(n) {
    const box = h('div');
    let block = '';
    try { block = C.generateBlock(S.project, n.id) || ''; } catch (e) { block = ''; }
    box.append(h('div', { class: 'genblock' }, h('div', { class: 'gh' }, '🔒 Generated from arrows - edit the arrows, not this text'),
      block ? h('pre', { class: 'mono' }, block) : h('pre', { class: 'empty' }, 'No outgoing handoffs yet. Connect this node to others and the lines appear here.')));
    const ta = h('textarea', { class: 'ta mono', rows: 16, spellcheck: 'false', style: 'min-height:260px' }); ta.value = n.body || '';
    const info = h('div', { class: 'note' });
    const upd = () => { const lines = ta.value ? ta.value.split('\n').length : 0; info.textContent = `${lines} lines · ${ta.value.length} chars` + (lines > 500 ? ' - over 500 lines' : '') + (/skillgraph:begin/.test(ta.value) ? ' · contains a generated block (the compiler replaces it)' : ''); };
    upd();
    ta.addEventListener('focus', beginEdit);
    ta.addEventListener('input', () => { commitEdit(); n.body = ta.value; upd(); scheduleSave(); refreshIssues(); });
    const tpl = h('button', { class: 'btn sm', onclick: () => { pushUndo(); n.body = n.type === 'agent' ? `# ${n.name}\n\nYou are a focused subagent. State the task you own and what you return.\n\n## Procedure\n\n1. Read the inputs you were given.\n2. Do the work.\n3. Return a short summary of the result.\n` : `# ${n.name}\n\nOne paragraph: what this does and when it applies.\n\n## Procedure\n\n1. First step.\n2. Second step.\n3. Third step.\n`; renderPanel(); scheduleSave(); refreshIssues(); } }, 'Insert template');
    box.append(h('div', { class: 'lb', style: 'display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;font-size:11.5px;font-weight:600;color:var(--muted)' }, h('span', null, 'Body (markdown)'), !n.body ? tpl : null), ta, info);
    return box;
  }

  function validPath(n, p, except) {
    p = (p || '').trim();
    if (!p) return 'Enter a path';
    if (/^\/|\\|\.\.|^[a-zA-Z]:/.test(p)) return 'Use a relative path with forward slashes, no ".."';
    if (/^skill\.md$/i.test(p)) return 'SKILL.md is generated from the node';
    if ((n.files || []).some((f, i) => f.path === p && i !== except)) return 'A file with that path already exists';
    return '';
  }
  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {
      const ta = h('textarea', { value: t, style: 'position:fixed;opacity:0' }); document.body.append(ta); ta.select();
      let ok = false; try { ok = document.execCommand('copy'); } catch (x) { ok = false; } ta.remove(); return ok;
    }
  }
  function tabOutput(n) {
    let out = null, err = null;
    try { out = C.compileNode(S.project, n.id); } catch (e) { err = e; console.error(e); }
    if (!out) return h('div', { class: 'empty-state' }, err ? 'Compile failed: ' + err.message : 'This node does not compile to a file.');
    const base = out.path.split('/').pop();
    return h('div', { class: 'out' },
      h('div', { class: 'oh' }, h('span', null, out.path), h('span', { class: 'sp' }),
        h('button', { class: 'btn sm', onclick: async () => toast((await copyText(out.text)) ? 'Copied to clipboard' : 'Copy failed', 'ok') }, 'Copy'),
        STORE.canDownload(base) ? h('button', { class: 'btn sm', onclick: () => saveOut(out.text, base, 'text/markdown', 'Downloaded ' + base) }, 'Download') : null),
      h('pre', null, out.text));
  }
  function applyIssueFix(i) {
    pushUndo(); try { const r = C.applyFix(S.project, i); if (r) S.project = r; } catch (e) { console.error(e); toast('Fix failed: ' + e.message, 'err'); }
    structureChanged();
  }
  function issueRow(i, o) {
    o = o || {};
    const nn = i.nodeId && node(i.nodeId), e = i.edgeId && edgeOf(i.edgeId);
    const where = nn ? nn.name : e ? `${(node(e.from) || {}).name} → ${(node(e.to) || {}).name} (${e.kind})` : '';
    return h('div', { class: 'iss ' + i.severity },
      h('div', { class: 'im', onclick: () => goTo(i) }, h('div', { class: 'ic' }, i.code), h('div', { class: 'it' }, i.message), !o.hideWhere && where ? h('div', { class: 'in' }, where) : null),
      i.fix ? h('button', { class: 'btn sm', onclick: () => applyIssueFix(i) }, i.fix.label || 'Fix') : null);
  }
  // How Claude sees it: the skill-list line Claude reads to choose, whether it reads as a clear trigger,
  // what loads with it (SGCore.dryRun), and skills it could be confused with (SGCore.health).
  function tabClaude(n) {
    const box = h('div');
    const cc = (n.target || (S.project.project || {}).defaultTarget) === 'claude-code';
    const desc = String(n.description || '').trim(), when = String(n.whenToUse || '').trim();
    const listed = cc ? desc + (when ? ' ' + when : '') : desc + (when ? ' Use when: ' + when : '');
    const cap = cc ? 1536 : 1024;
    const hidden = cc && n.cc && n.cc.disableModelInvocation === true;
    box.append(h('div', { class: 'sec-h' }, 'The line Claude reads to decide'),
      h('p', { class: 'hintx' }, n.type === 'agent' ? 'Claude reads this description to decide when to hand work to this agent.'
        : 'Every session starts with a list of skills: name and description only. Claude opens a skill\'s full text only when this line matches the request.'),
      h('div', { class: 'preview' }, hidden ? '(not listed: model invocation is turned off; only /' + n.name + ' runs it)' : n.name + ': ' + (listed.length > cap ? listed.slice(0, cap) + ' …[cut]' : listed || '(no description: Claude cannot choose it)')));
    const tips = [];
    if (!desc) tips.push(['bad', 'No description. Claude will never pick it on its own.']);
    else {
      tips.push(listed.length > cap ? ['bad', `Too long: ${listed.length} characters, Claude sees the first ${cap}.`] : ['ok', `${listed.length} of ${cap} characters.`]);
      tips.push(/\b(use (it )?when|use for|use after|use before|when (the user|he|she|they|asked|you)|load (before|when)|trigger)/i.test(listed) ? ['ok', 'Says when to use it.'] : ['bad', 'Does not say when to use it. Add "Use when …" with the words people actually type.']);
      tips.push(desc.length < 40 ? ['bad', 'Very short: say what it does and what it produces.'] : ['ok', 'Says what it does.']);
      if (/^(this skill|a skill|skill (to|for))/i.test(desc)) tips.push(['bad', 'Starts with "This skill…": start with the action instead.']);
    }
    box.append(h('div', { class: 'sec-h' }, 'Will Claude pick it?'), h('ul', { class: 'ctips' }, tips.map(([k, t]) => h('li', { class: k }, t))));
    try {
      const hl = C.health(S.project);
      const alike = hl.similar.filter(s => s.a === n.id || s.b === n.id).map(s => node(s.a === n.id ? s.b : s.a)).filter(Boolean);
      if (alike.length) box.append(h('div', { class: 'sec-h' }, 'Could be confused with'),
        h('p', { class: 'hintx' }, 'These descriptions share most of their words. Make each one say what only it does.'),
        h('div', { class: 'flist' }, alike.map(m => h('button', { class: 'fchip', onclick: () => { select({ kind: 'node', id: m.id }); centerOn(m.id); } }, m.name))));
    } catch (e) { console.error(e); }
    try {
      const dr = C.dryRun(S.project, n.id);
      const KIND = { REQUIRED: 'always uses', OPTIONAL: 'sometimes uses', NEXT: 'then goes to', DELEGATE: 'hands work to', FORK: 'runs in', PARALLEL: 'fans out to', WORKER: 'each item runs', PRELOAD: 'preloads', TOOL: 'uses tool' };
      box.append(h('div', { class: 'sec-h' }, 'When it runs'),
        h('p', { class: 'hintx' }, `About ${dr.totals.mainContext.toLocaleString()} tokens in the main conversation (skill list included), ${dr.totals.skillsLoaded} skill(s) loaded.`),
        h('ol', { class: 'csteps' }, dr.steps.slice(0, 20).map(s => { const m = node(s.nodeId); return h('li', null, h('span', { class: 'mono' }, m ? m.name : '?'),
          s.viaKind ? h('span', { class: 'hintx' }, ' · ' + (KIND[s.viaKind] || s.viaKind) + (s.condition ? ', ' + s.condition : '')) : h('span', { class: 'hintx' }, ' · start'),
          h('span', { class: 'hintx' }, ' · ~' + s.tokens.body.toLocaleString() + ' tok')); })),
        dr.warnings.length ? h('div', { class: 'dwarn' }, dr.warnings.join(' ')) : null);
    } catch (e) { console.error(e); }
    return box;
  }
  function tabIssues(n) {
    const iss = nodeIssues(n.id);
    if (!iss.length) return h('div', { class: 'empty-state' }, h('div', { class: 'big' }, '✓'), 'No issues for this node.');
    return h('div', null, iss.map(i => issueRow(i, { hideWhere: !i.edgeId })));
  }
  // Health card: the overview of a graph (SGCore.health), each line with "show me" or a fix.
  function healthCard() {
    let hl; try { hl = C.health(S.project); } catch (e) { console.error(e); return h('div'); }
    const nm = id => (node(id) || {}).name || '?';
    const show = ids => { let i = 0; return h('button', { class: 'btn sm', onclick: () => { const id = ids[i++ % ids.length]; select({ kind: 'node', id }); centerOn(id); } }, ids.length > 1 ? 'Show next' : 'Show'); };
    const row = (ok, text, sub, action) => h('div', { class: 'hrow' + (ok ? ' ok' : '') }, h('span', { class: 'hdot' }), h('div', { class: 'htx' }, h('div', null, text), sub ? h('div', { class: 'hintx' }, sub) : null), action || null);
    const rows = [
      row(true, `${hl.skills} skills and agents, ${hl.edges} arrows`, hl.entries.length ? 'Starting points: ' + hl.entries.map(nm).join(', ') : 'No starting point yet (a skill with arrows out and none in)', hl.entries.length ? show(hl.entries) : null),
      row(!hl.unlinked.length, hl.unlinked.length ? `${hl.unlinked.length} not linked to anything` : 'Every skill is linked', hl.unlinked.length ? hl.unlinked.slice(0, 6).map(nm).join(', ') + (hl.unlinked.length > 6 ? ' …' : '') : '', hl.unlinked.length ? show(hl.unlinked) : null),
      row(!hl.missingLinks, hl.missingLinks ? `${hl.missingLinks} links named in the text but not drawn` : 'All clear links are drawn', hl.unsureLinks ? `${hl.unsureLinks} more mentions are less sure (lists, tables)` : '', (hl.missingLinks || hl.unsureLinks) ? h('button', { class: 'btn sm primary', onclick: openSuggest }, 'Find links') : null),
      row(!hl.similar.length, hl.similar.length ? `${hl.similar.length} pairs look alike to Claude` : 'Descriptions are distinct', hl.similar.length ? hl.similar.slice(0, 3).map(s => nm(s.a) + ' ~ ' + nm(s.b)).join('; ') + '. Claude may pick the wrong one: sharpen one description.' : '', hl.similar.length ? show([].concat(...hl.similar.map(s => [s.a, s.b]))) : null),
      row(!hl.truncated.length, hl.truncated.length ? `${hl.truncated.length} descriptions cut off in Claude's skill list` : 'Descriptions fit Claude\'s skill list', hl.truncated.length ? hl.truncated.map(nm).join(', ') : '', hl.truncated.length ? show(hl.truncated) : null),
      row(!hl.large.length, hl.large.length ? `${hl.large.length} very large skills (over ~5,000 tokens when loaded)` : 'No oversized skills', hl.large.length ? hl.large.slice(0, 4).map(x => nm(x.id) + ' ~' + x.tokens).join(', ') + '. Move detail into attached reference files.' : '', hl.large.length ? show(hl.large.map(x => x.id)) : null),
    ];
    return h('div', { class: 'hcard' }, h('div', { class: 'sec-h' }, 'Health'), ...rows);
  }
  function issuesPanel() {
    const head = h('div', { class: 'p-head' }, h('div', { class: 'ttl', style: 'font-family:var(--sans)' }, 'Issues'), closeBtn());
    const body = h('div', { class: 'p-body' });
    body.append(healthCard());
    if (!S.issues.length) body.append(h('div', { class: 'empty-state' }, h('div', { class: 'big' }, '✓'), 'No issues. The graph looks healthy.'));
    [['error', guided() ? 'Must fix' : 'Errors'], ['warn', guided() ? 'Should fix' : 'Warnings'], ['info', guided() ? 'Tips' : 'Info']].forEach(([sev, label]) => {
      const l = S.issues.filter(i => i.severity === sev); if (!l.length) return;
      if (guided() && sev === 'info') { body.append(h('details', { class: 'grp' }, h('summary', null, `${label} (${l.length})`), l.map(i => issueRow(i)))); return; }
      body.append(h('div', { class: 'sec-h' }, `${label} (${l.length})`)); l.forEach(i => body.append(issueRow(i)));
    });
    return [head, body];
  }

  /* edge panel */
  function previewLines(e) {
    const a = node(e.from), b = node(e.to); if (!a || !b) return [];
    if (['FORK', 'PRELOAD', 'CREATES'].indexOf(e.kind) >= 0) {
      return [e.kind === 'FORK' ? `(frontmatter) context: fork, agent: ${b.name}` : e.kind === 'PRELOAD' ? `(agent frontmatter) skills: - ${b.name}` : '(editor only - not compiled into text)'];
    }
    let srcs = [a];
    if (a.type === 'parallel') srcs = S.project.edges.filter(x => x.kind === 'PARALLEL' && x.to === a.id).map(x => node(x.from)).filter(Boolean);
    if (e.kind === 'WORKER') return srcs.length ? [].concat(...srcs.map(s => { try { return (C.generateLines(S.project, s.id) || []).filter(l => l.indexOf('**PARALLEL') === 0 && l.indexOf(a.per ? 'each ' + a.per : 'each item') >= 0); } catch (x) { return []; } })) : ['(no PARALLEL edge into this lane yet)'];
    let lines = [];
    srcs.forEach(s => { try { lines = lines.concat(C.generateLines(S.project, s.id) || []); } catch (x) { /* ignore */ } });
    const tok = b.type === 'connector' ? (b.server || b.name) : b.type === 'parallel' ? null : b.name;
    const tag = '**' + e.kind;
    let out = lines.filter(l => l.indexOf(tag) === 0 && (tok ? l.indexOf(tok) >= 0 : l.indexOf(a.type === 'parallel' ? '' : (b.per ? 'each ' + b.per : 'each item')) >= 0));
    if (e.kind === 'PARALLEL') out = lines.filter(l => l.indexOf('**PARALLEL') === 0 && l.indexOf(b.per ? 'each ' + b.per : 'each item') >= 0);
    return out;
  }
  function edgePanel(e) {
    const a = node(e.from), b = node(e.to), ks = KS(e.kind);
    const head = h('div', { class: 'p-head' }, h('span', { class: 'tag', style: '--tc:' + ks.color, title: kindTip(e.kind) }, kindName(e.kind)), h('div', { class: 'ttl', style: 'font-family:var(--sans)' }, 'Connection'), closeBtn());
    const body = h('div', { class: 'p-body' });
    body.addEventListener('focusout', () => { S.pending = null; });
    body.append(h('div', { class: 'edgehead' }, typeTag(a ? a.type : 'skill'), h('span', { class: 'nm' }, a ? a.name : '?'), h('span', { class: 'ar' }, '→'), typeTag(b ? b.type : 'skill'), h('span', { class: 'nm' }, b ? b.name : '?')));
    let kinds = (a && b) ? (C.allowedKinds(a, b) || []).slice() : [];
    if (kinds.indexOf(e.kind) < 0) kinds.unshift(e.kind);
    if (guided()) kinds = kinds.filter(k => (k !== 'FORK' && k !== 'CREATES') || k === e.kind);
    const ksel = h('select', { class: 'sel' }, kinds.map(k => h('option', { value: k, title: kindTip(k) }, kindName(k) + (C.allowedKinds(a, b).indexOf(k) < 0 ? ' (invalid here)' : ''))));
    ksel.value = e.kind;
    const help = h('div', { class: 'hintx' }, KIND_HELP[e.kind] || '');
    const pre = h('div', { class: 'preview' });
    const updPre = () => { const l = previewLines(e); pre.textContent = l.length ? l.join('\n') : '(no text generated for this connection)'; };
    ksel.addEventListener('change', () => {
      pushUndo(); e.kind = ksel.value; if (e.kind !== 'TOOL') e.tool = ''; structureChanged(); renderPanel();
    });
    body.append(h('label', { class: 'fld' }, h('div', { class: 'lb' }, 'Kind'), ksel, help));
    if (e.kind === 'TOOL') {
      const tools = (b && b.tools) || [];
      const ts = h('select', { class: 'sel' }, h('option', { value: '' }, '(all tools of this connector)'), tools.map(t => h('option', { value: t }, t)));
      if (e.tool && tools.indexOf(e.tool) < 0) ts.append(h('option', { value: e.tool }, e.tool + ' (not listed)'));
      ts.value = e.tool || '';
      ts.addEventListener('change', () => { pushUndo(); e.tool = ts.value; refreshEdgeLabel(e); updPre(); scheduleSave(); });
      body.append(fld('Tool', ts));
    }
    const cond = h('textarea', { class: 'ta', rows: 3, placeholder: e.kind === 'OPTIONAL' ? (guided() ? 'When should it be used? (needed here)' : 'Required for OPTIONAL: when should it be used?') : 'Condition (optional)' }); cond.value = e.condition || '';
    cond.addEventListener('focus', beginEdit);
    cond.addEventListener('input', () => { commitEdit(); e.condition = cond.value; refreshEdgeLabel(e); updPre(); scheduleSave(); refreshIssues(); });
    body.append(fld('Condition', cond, { hint: 'Starts with when/if/after… and it is used as written; otherwise it is joined with a connective.' }));
    const ord = h('input', { class: 'inp', type: 'number', value: e.order || 0 });
    ord.addEventListener('focus', beginEdit);
    ord.addEventListener('input', () => { commitEdit(); e.order = Number(ord.value) || 0; updPre(); scheduleSave(); });
    body.append(fld('Order', ord, { hint: 'Sorts lines within a kind, and the steps of WORKER edges.' }));
    updPre();
    body.append(h('div', { class: 'sec-h' }, 'Generated line (preview)'), pre);
    const myIss = S.issues.filter(i => i.edgeId === e.id);
    if (myIss.length) { body.append(h('div', { class: 'sec-h' }, 'Issues')); myIss.forEach(i => body.append(issueRow(i, { hideWhere: true }))); }
    body.append(h('div', { class: 'ftrail' },
      h('button', { class: 'btn danger', onclick: deleteSel }, 'Delete connection'),
      h('button', { class: 'btn', onclick: () => { S.tab = 'meta'; select({ kind: 'node', id: e.from }); } }, 'Open source')));
    return [head, body];
  }

  /* ------------------------------------------------------------------ outline */
  function renderOutline() {
    const box = outlineEl, list = h('div', { class: 'ol' });
    const out = new Map(), inc = new Set();
    S.project.edges.forEach(e => { if (FOLLOW.indexOf(e.kind) < 0 || !node(e.from) || !node(e.to)) return; (out.get(e.from) || out.set(e.from, []).get(e.from)).push(e); inc.add(e.to); });
    out.forEach(l => l.sort((x, y) => FOLLOW.indexOf(x.kind) - FOLLOW.indexOf(y.kind) || (x.order || 0) - (y.order || 0) || (node(x.to).name || '').localeCompare(node(y.to).name || '')));
    const seen = new Set();
    function row(n, depth, e) {
      const shared = seen.has(n.id);
      const ks = e && KS(e.kind), cond = e ? ((e.condition || '').trim() || (e.kind === 'TOOL' && e.tool) || '') : '';
      const r = h('div', { class: 'ol-row' + (S.sel && S.sel.kind === 'node' && S.sel.id === n.id ? ' selected' : '') + (matches(n) ? '' : ' dim'), style: `margin-left:${depth * 22}px`, onclick: () => select({ kind: 'node', id: n.id }) },
        e ? h('span', { class: 'ol-kind', style: 'background:' + ks.color, title: kindTip(e.kind) }, kindWord(e.kind)) : h('span', { class: 'ol-kind', style: 'background:transparent' }),
        typeTag(n.type), h('span', { class: 'ol-name' }, n.name),
        shared ? h('span', { class: 'ol-shared' }, '↺ shared') : null,
        cond ? h('span', { class: 'ol-cond' }, trunc(cond, 40)) : null,
        h('span', { class: 'ol-desc' }, shared ? '' : cardDesc(n)));
      list.append(r);
      if (shared) return;
      seen.add(n.id);
      (out.get(n.id) || []).forEach(ce => { const t = node(ce.to); if (t) row(t, depth + 1, ce); });
    }
    const routers = S.project.nodes.filter(n => n.type === 'router');
    const roots = routers.concat(S.project.nodes.filter(n => n.type !== 'router' && !inc.has(n.id)));
    roots.forEach(n => { if (!seen.has(n.id)) { list.append(h('div', { class: 'ol-root' }, n.type === 'router' ? 'Router' : 'Standalone')); row(n, 0, null); } });
    S.project.nodes.forEach(n => { if (!seen.has(n.id)) { list.append(h('div', { class: 'ol-root' }, 'Cycle / unreachable')); row(n, 0, null); } });
    if (!S.project.nodes.length) list.append(h('div', { class: 'empty-state' }, 'The project is empty. Use + Add to create a node.'));
    box.replaceChildren(list);
  }

  /* ------------------------------------------------------------------ render all */
  function renderAll() {
    wsRefreshRoots();
    const graph = S.view === 'graph';
    wrap.hidden = !graph; outlineEl.hidden = graph;
    if (graph) { computeSatLayout(); renderCards(); renderEdges(); renderSats(); applyView(); } else renderOutline();
    updateToolbar(); renderPanel();
  }

  /* ------------------------------------------------------------------ keyboard / sheet */
  function inField(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  function onKey(e) {
    if (e.key === 'Escape') {
      if (modalStack.length) { modalStack[modalStack.length - 1].close(); return; }
      if (openMenuEl) { closeMenu(); return; }
      if (S.connect) { cancelConnect(); return; }
      if (inField(e.target)) { e.target.blur(); return; }
      if (S.sel) select(null); else if (S.focus) exitFocus();
      return;
    }
    if (modalStack.length || inField(e.target)) return;
    const mod = e.ctrlKey || e.metaKey;
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); deleteSel(); }
    else if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); }
    else if (e.key === 'f' && !mod && S.sel && S.sel.kind === 'node') { toggleFocus(); }
  }
  function wireSheet() {
    panelGrip = h('div', { class: 'grip', title: 'Drag to resize, drag down to close' });
    let drag = null;
    panelGrip.addEventListener('pointerdown', e => { drag = { id: e.pointerId }; panelGrip.setPointerCapture(e.pointerId); });
    panelGrip.addEventListener('pointermove', e => {
      if (!drag) return; const hh = clamp(window.innerHeight - e.clientY, 60, window.innerHeight * 0.92);
      document.documentElement.style.setProperty('--sheet-h', hh + 'px'); drag.h = hh;
    });
    const end = () => { if (drag && drag.h != null && drag.h < 130) { document.documentElement.style.removeProperty('--sheet-h'); closePanel(); } drag = null; };
    panelGrip.addEventListener('pointerup', end); panelGrip.addEventListener('pointercancel', end);
  }

  /*@@P2@@*/

  /*@@WS@@*/

  /* ------------------------------------------------------------------ init */
  function normalize() {
    const p = S.project;
    p.format = p.format || 'skillgraph/1'; p.project = p.project || {}; p.nodes = p.nodes || []; p.edges = p.edges || []; if (!Array.isArray(p.library)) p.library = [];
    p.nodes.forEach(n => { if (typeof n.x !== 'number') n.x = 0; if (typeof n.y !== 'number') n.y = 0; });
    if (p.nodes.length > 1 && p.nodes.every(n => n.x === 0 && n.y === 0)) { try { relayout(p); } catch (e) { console.error(e); } }
  }
  function init() {
    let proj = null;
    try { proj = STORE.load(); } catch (e) { proj = null; }
    if (!proj || !Array.isArray(proj.nodes)) proj = spread(SGSample());
    S.project = proj; normalize();
    wrap = $('#canvasWrap'); vp = $('#viewport'); cardsLayer = $('#cards'); edgesSvg = $('#edges'); defsEl = $('#defs'); outlineEl = $('#outline'); panelEl = $('#panel');
    wireSheet(); buildMarkers(); buildToolbar();
    $('#zoomctl').append(
      h('button', { class: 'btn', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => zoomCenter(1.25) }, '+'),
      h('button', { class: 'btn', title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => zoomCenter(0.8) }, '−'),
      h('button', { class: 'btn', title: 'Fit to screen', 'aria-label': 'Fit to screen', onclick: fit, style: 'font-size:13px' }, '⤢'));
    wrap.addEventListener('pointerdown', onDown); wrap.addEventListener('pointermove', onMove);
    wrap.addEventListener('pointerup', onUp); wrap.addEventListener('pointercancel', onUp);
    wrap.addEventListener('wheel', onWheel, { passive: false });
    wrap.addEventListener('contextmenu', e => e.preventDefault());
    document.addEventListener('keydown', onKey);
    $('#fileInput').addEventListener('change', e => importFiles(e.target.files));
    let dz = null;
    window.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) { e.preventDefault(); if (!dz) { dz = h('div', { class: 'dropzone' }, 'Drop to import'); document.body.append(dz); } } });
    window.addEventListener('dragleave', e => { if (!e.relatedTarget && dz) { dz.remove(); dz = null; } });
    window.addEventListener('drop', e => { e.preventDefault(); if (dz) { dz.remove(); dz = null; } if (e.dataTransfer && e.dataTransfer.files.length) importFiles(e.dataTransfer.files); });
    window.addEventListener('resize', () => { closeMenu(); updateToolbar(); });
    refreshIssues(true);
    renderAll(); fit();
    // ?graph=<url of a skillgraph.json> or ?example=dp|film opens a ready graph (Undo brings back the previous one)
    try {
      const q = new URLSearchParams(location.search), g = q.get('graph'), ex = q.get('example');
      if (g && /^https:\/\//i.test(g)) openGraphFrom([g], g.split('/').pop(), false);
      else if (ex) { const x = EXAMPLES.find(e => e.path.indexOf('/' + ex) >= 0); if (x) openGraphFrom(exampleUrls(x.path), x.name, false); }
    } catch (e) { /* no query string in this host */ }
    startCloud();
    document.body.dataset.mode = S.mode;
    window.SGApp = { state: S, openWizard, runDry, hl: hlCode, setMode, openSectionsFor, openLibItem, select, fit, setView, enterFocus, exitFocus, tryConnect, doUndo, doRedo, renderAll };
    wsStart();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
