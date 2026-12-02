  /* ================================================================== PHASE 2 (inlined into ui.js by build.py) */
  const KIND_ICON = { script: '</>', pattern: '#', template: '{ }', reference: '¶', example: 'ex', asset: '◫', test: '✓' };
  const KIND_COLOR = { script: '#0d9488', pattern: '#7c3aed', template: '#ea580c', reference: '#2563eb', example: '#ca8a04', asset: '#64748b', test: '#16a34a' };
  const KIND_PLAIN = {
    script: 'A program Claude runs (R, Python, SQL...)', pattern: 'A how-to with code Claude copies the style of', template: 'A document with {{blanks}} Claude fills in',
    reference: 'Background notes Claude reads when needed', example: 'A sample input and the expected output', asset: 'Any other file the skill uses', test: 'A check for you; Claude never loads it'
  };
  const KIND_WHEN = { script: 'a table has to be queried or checked', pattern: 'writing a query of this kind', template: 'the report has to be produced', reference: 'the rules are unclear', example: 'unsure about the expected format', asset: 'it is needed', test: '' };
  const kindLabel = k => (C.FILE_KIND_INFO[k] || {}).label || k;
  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const baseName = p => String(p || '').split('/').pop();
  const escH = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const CTX_PAL = ['#ea580c', '#0d9488', '#db2777', '#7c3aed', '#ca8a04', '#16a34a'];
  const ctxMap = new Map();
  function ctxColor(owner) {
    if (!owner || owner === 'main') return 'var(--accent)';
    if (!ctxMap.has(owner)) ctxMap.set(owner, CTX_PAL[ctxMap.size % CTX_PAL.length]);
    return ctxMap.get(owner);
  }
  function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(window.innerHeight * 0.55)) + 'px'; }

  /* ---------------------------------------------------------------- completeness ring */
  function computeStatus() {
    S.status = new Map();
    S.project.nodes.forEach(n => { try { S.status.set(n.id, C.sectionStatus(S.project, n.id)); } catch (e) { /* ignore */ } });
  }
  function ringEl(n) {
    const st = S.status.get(n.id), sc = st ? st.score : 0;
    const col = !st ? 'var(--muted)' : sc >= 1 ? 'var(--ok)' : sc >= 0.5 ? 'var(--warn)' : 'var(--err)';
    const r = 8, c = 2 * Math.PI * r;
    const svg = sv('svg', { class: 'ring', viewBox: '0 0 22 22', width: 22, height: 22, 'data-score': sc.toFixed(2) });
    svg.append(sv('circle', { cx: 11, cy: 11, r, fill: 'none', 'stroke-width': 3, class: 'rbg' }),
      sv('circle', { cx: 11, cy: 11, r, fill: 'none', 'stroke-width': 3, stroke: col, 'stroke-linecap': 'round', 'stroke-dasharray': `${(c * sc).toFixed(1)} ${c.toFixed(1)}`, transform: 'rotate(-90 11 11)' }));
    if (st && sc >= 1) svg.append(sv('path', { d: 'M7.5 11.3l2.4 2.4 4.6-4.9', fill: 'none', stroke: col, 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    const sch = C.SECTION_SCHEMAS[n.type] || [], req = sch.filter(x => x.required);
    const miss = st ? sch.filter(x => st.missing.indexOf(x.key) >= 0 && x.required).map(x => x.title) : [];
    const t = sv('title'); t.textContent = st ? `Complete: ${req.filter(x => st.filled.indexOf(x.key) >= 0).length}/${req.length} required sections` + (miss.length ? '. Missing: ' + miss.join(', ') : '') + '. Tap to fill in.' : '';
    svg.append(t);
    return svg;
  }
  function updateRings() { cardEls.forEach((el, id) => { const n = node(id); if (n) fillCard(el, n); }); }
  function updateSecSummary() {
    if (!(S.panel === 'sel' && S.sel && S.sel.kind === 'node')) return;
    const n = node(S.sel.id), st = n && S.status.get(n.id); if (!n || !st) return;
    const sch = C.SECTION_SCHEMAS[n.type] || [], req = sch.filter(x => x.required);
    panelEl.querySelectorAll('.sec-sum').forEach(el => { el.textContent = `${req.filter(x => st.filled.indexOf(x.key) >= 0).length} of ${req.length} required sections filled`; });
    const fi = panelEl.querySelector('.file-issues');
    if (fi && S.tab === 'files') {
      fi.replaceChildren(...S.issues.filter(i => i.nodeId === n.id && i.fileIndex === S.fileIdx).map(i => issueRow(i, { hideWhere: true })));
    }
  }
  function openSectionsFor(id) {
    const n = node(id); if (!n) return;
    const st = S.status.get(id) || { missing: [], empty: [] }, sch = C.SECTION_SCHEMAS[n.type] || [];
    const keys = new Set(st.missing.concat(st.empty).filter(k => { const x = sch.find(y => y.key === k); return x && (x.required || st.empty.indexOf(k) >= 0); }));
    S.hl = { id, keys };
    S.tab = (n.type === 'parallel' || n.type === 'connector') ? 'meta' : 'body';
    select({ kind: 'node', id });
    setTimeout(() => { const m = panelEl.querySelector('.miss'); if (m) m.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 60);
  }

  /* ---------------------------------------------------------------- attachment chips + satellites */
  function kindChips(n) {
    const by = new Map(), bad = new Set();
    (n.files || []).forEach((f, i) => { const v = C.fileView(S.project, f); by.set(v.kind, (by.get(v.kind) || 0) + 1); });
    S.issues.forEach(i => { if (i.nodeId === n.id && i.fileIndex != null && (i.severity === 'error' || i.severity === 'warn')) { const f = (n.files || [])[i.fileIndex]; if (f) bad.add(C.fileView(S.project, f).kind); } });
    return C.FILE_KINDS.filter(k => by.has(k)).map(k => h('span', { class: 'kc' + (bad.has(k) ? ' bad' : ''), style: '--kc:' + KIND_COLOR[k], title: `${by.get(k)} ${kindLabel(k).toLowerCase()} file(s)` + (bad.has(k) ? ' - has issues' : '') }, h('b', null, KIND_ICON[k]), by.get(k)));
  }
  const SATH = 26;
  S.sats = []; S.satCount = new Map(); let satEls = [];
  const satHeight = id => (S.satCount.get(id) || 0) * SATH + (S.satCount.get(id) ? 8 : 0);
  function computeSatLayout() {
    S.yoff = new Map(); S.sats = []; S.satCount = new Map();
    if (!S.attach || S.view !== 'graph') return;
    const ns = visNodes().filter(isSkillLike).sort((a, b) => posOf(a).y - posOf(b).y || (a.id < b.id ? -1 : 1)), libSeen = new Map();
    ns.forEach(n => {
      let c = 0;
      (n.files || []).forEach((f, i) => {
        const v = C.fileView(S.project, f);
        if (f.libraryId && v.lib) {
          if (libSeen.has(f.libraryId)) { libSeen.get(f.libraryId).users.push(n.id); return; }
          const s = { lib: true, libId: f.libraryId, kind: v.kind, label: v.lib.name || baseName(v.path), host: n.id, idx: c++, users: [n.id] };
          libSeen.set(f.libraryId, s); S.sats.push(s);
        } else S.sats.push({ kind: v.kind, label: baseName(v.path) || '(no path)', host: n.id, fileIdx: i, idx: c++, users: [n.id] });
      });
      if (c) S.satCount.set(n.id, c);
    });
    const all = visNodes();
    all.forEach(n => {
      const a = posOf(n); let off = 0;
      all.forEach(m => { if (m === n || !S.satCount.get(m.id)) return; const b = posOf(m); if (Math.abs(b.x - a.x) < W && (b.y < a.y || (b.y === a.y && m.id < n.id))) off += satHeight(m.id); });
      if (off) S.yoff.set(n.id, off);
    });
  }
  function renderSats() {
    satEls.forEach(e => e.remove()); satEls = [];
    if (!S.attach || S.view !== 'graph') return;
    S.sats.forEach(s => {
      const hn = node(s.host); if (!hn) return;
      const hp = dpos(hn), x = hp.x + 26, y = hp.y + H + 8 + s.idx * SATH, mid = y + 11;
      const pill = h('div', { class: 'sat' + (s.lib ? ' lib' : ''), style: `left:${x}px;top:${y}px;--kc:${KIND_COLOR[s.kind]}`, 'data-node': s.host, 'data-idx': s.fileIdx == null ? '' : s.fileIdx, 'data-lib': s.libId || '', title: s.label + (s.lib ? ` (shared by ${s.users.length})` : '') },
        h('b', null, KIND_ICON[s.kind]), h('span', null, s.label), s.lib ? h('i', null, '×' + s.users.length) : null);
      cardsLayer.append(pill); satEls.push(pill);
      const line = (x1, y1, x2, y2, cls) => { const p = sv('path', { class: 'satline ' + cls, d: `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x1 + 4},${y2} ${x2},${y2}` }); edgesSvg.append(p); satEls.push(p); };
      const prevMid = s.idx === 0 ? hp.y + H : hp.y + H + 8 + (s.idx - 1) * SATH + 11;
      line(hp.x + 14, prevMid, x, mid, '');
      s.users.slice(1).forEach(uid => { const un = node(uid); if (!un) return; const up = dpos(un); line(up.x + 14, up.y + H, x, mid, 'shared'); });
    });
  }
  function satClick(el) {
    const id = el.dataset.node;
    if (el.dataset.lib) { openLibItem(el.dataset.lib); return; }
    S.tab = 'files'; S.fileIdx = +el.dataset.idx || 0; select({ kind: 'node', id });
  }

  /* ---------------------------------------------------------------- syntax highlighting */
  const ID = '[A-Za-z_][\\w.-]*';
  const PH = ['\\{\\{\\s*' + ID + '\\s*\\}\\}', 'ph'];
  const NUM = ['\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?L?\\b', 'num'];
  const wordRe = w => '\\b(?:' + w + ')\\b';
  const HL_RULES = {
    r: { flags: 'g', rules: [PH, ['#[^\\n]*', 'com'], ['"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'', 'str'], NUM,
      [wordRe('function|if|else|for|while|repeat|return|library|require|in|next|break|TRUE|FALSE|NULL|NA|stopifnot|quit'), 'kw'], ['%[^%\\n]*%|\\|>|<-|->', 'op']] },
    py: { flags: 'g', rules: [PH, ['#[^\\n]*', 'com'], ['"""[\\s\\S]*?(?:"""|$)|\'\'\'[\\s\\S]*?(?:\'\'\'|$)|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'', 'str'], NUM,
      [wordRe('def|class|import|from|as|if|elif|else|for|while|return|with|try|except|finally|raise|in|not|and|or|is|None|True|False|lambda|pass|yield'), 'kw'], ['@\\w+', 'op']] },
    sql: { flags: 'gi', rules: [PH, ['--[^\\n]*|/\\*[\\s\\S]*?(?:\\*/|$)', 'com'], ["'(?:''|[^'])*'", 'str'], NUM,
      [wordRe('select|from|where|join|left|right|inner|outer|on|group|by|order|having|insert|into|values|update|set|delete|create|table|view|alter|drop|declare|as|and|or|not|null|is|in|case|when|then|else|end|union|all|distinct|with|top|limit|exists|like|between'), 'kw']] },
    json: { flags: 'g', rules: [PH, ['"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)', 'key'], ['"(?:\\\\.|[^"\\\\\\n])*"', 'str'], NUM, [wordRe('true|false|null'), 'kw']] },
    sh: { flags: 'g', rules: [PH, ['#[^\\n]*', 'com'], ['"(?:\\\\.|[^"\\\\])*"|\'[^\']*\'', 'str'], [wordRe('if|then|else|fi|for|do|done|while|case|esac|function|echo|exit|export'), 'kw'], ['\\$\\{?\\w+\\}?', 'op']] },
    mdinline: { flags: 'g', rules: [PH, ['`[^`\\n]+`', 'str'], ['\\*\\*[^*\\n]+\\*\\*', 'kw'], ['\\[[^\\]\\n]*\\]\\([^)\\n]*\\)', 'op']] },
    plain: { flags: 'g', rules: [PH] }
  };
  Object.keys(HL_RULES).forEach(k => { const d = HL_RULES[k]; d.re = new RegExp(d.rules.map(r => '(' + r[0] + ')').join('|'), d.flags); });
  function langOf(path) {
    const m = /\.([A-Za-z0-9]+)$/.exec(path || ''); const e = m ? m[1].toLowerCase() : '';
    return e === 'r' ? 'r' : e === 'py' ? 'py' : e === 'sql' ? 'sql' : (e === 'md' || e === 'qmd' || e === 'markdown' || e === 'rmd') ? 'md' : e === 'json' ? 'json' : (e === 'sh' || e === 'ps1') ? 'sh' : 'plain';
  }
  function hlRun(text, lang) {
    const d = HL_RULES[lang] || HL_RULES.plain; let out = '', last = 0, m; d.re.lastIndex = 0;
    while ((m = d.re.exec(text))) {
      if (m[0] === '') { d.re.lastIndex++; continue; }
      let gi = 1; while (gi < m.length && m[gi] === undefined) gi++;
      out += escH(text.slice(last, m.index)) + '<span class="t-' + d.rules[gi - 1][1] + '">' + escH(m[0]) + '</span>'; last = m.index + m[0].length;
    }
    return out + escH(text.slice(last));
  }
  function hlCode(text, lang) {
    text = String(text || '');
    if (text.length > 80000) return escH(text);
    if (lang !== 'md') return hlRun(text, lang);
    let fence = false;
    return text.split('\n').map(line => {
      if (/^\s*```/.test(line)) { fence = !fence; return '<span class="t-fence">' + escH(line) + '</span>'; }
      if (fence) return '<span class="t-code">' + escH(line) + '</span>';
      if (/^#{1,6}\s/.test(line)) return '<span class="t-head">' + escH(line) + '</span>';
      const lm = /^(\s*(?:[-*+]|\d+[.)])\s)(.*)$/.exec(line);
      if (lm) return '<span class="t-op">' + escH(lm[1]) + '</span>' + hlRun(lm[2], 'mdinline');
      if (/^---\s*$/.test(line)) return '<span class="t-com">' + escH(line) + '</span>';
      return hlRun(line, 'mdinline');
    }).join('\n');
  }
  // textarea over a highlighted <pre>
  function codeEditor(value, path, onChange, o) {
    o = o || {};
    const gut = h('div', { class: 'gut' }), pre = h('pre', { class: 'hl', 'aria-hidden': 'true' }), ta = h('textarea', { spellcheck: 'false', wrap: 'off', 'aria-label': 'File content', autocapitalize: 'off', autocorrect: 'off' });
    let lang = langOf(path);
    ta.value = value || '';
    const paint = () => {
      pre.innerHTML = hlCode(ta.value, lang) + '\n ';
      const c = ta.value.split('\n').length; let s = ''; for (let i = 1; i <= c; i++) s += i + '\n'; gut.textContent = s;
      pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gut.scrollTop = ta.scrollTop;
    };
    paint();
    ta.addEventListener('focus', beginEdit);
    ta.addEventListener('input', () => { commitEdit(); paint(); onChange(ta.value); });
    ta.addEventListener('scroll', () => { gut.scrollTop = ta.scrollTop; pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; });
    ta.addEventListener('keydown', e => {
      if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
    });
    const el = h('div', { class: 'code-ed' + (o.tall ? ' tall' : '') }, gut, h('div', { class: 'stack' }, pre, ta));
    el.setPath = p => { lang = langOf(p); paint(); };
    return el;
  }

  /* ---------------------------------------------------------------- sections editor */
  const REST_KEY = { skill: 'procedure', meta: 'procedure', ref: 'conventions', agent: 'workflow', router: 'scope' };
  function convertBodyText(n) {
    let b = String(n.body || '').replace(/\r\n?/g, '\n');
    if (/skillgraph:begin/.test(b)) b = C.stripBlock(b);
    b = b.replace(/<!-- skillgraph:resources v1[\s\S]*?<!-- skillgraph:resources-end -->\n?/, '');
    let lines = b.split('\n'), name = n.name;
    while (lines.length && !lines[0].trim()) lines.shift();
    if (lines.length && /^#\s+\S/.test(lines[0])) { name = lines[0].replace(/^#\s+/, '').trim(); lines.shift(); }
    while (lines.length && !lines[0].trim()) lines.shift();
    let purpose = '';
    if (lines.length && !/^(#|[-*+]\s|\d+[.)]\s|```|\||>)/.test(lines[0])) {
      const para = []; while (lines.length && lines[0].trim()) para.push(lines.shift());
      purpose = para.join('\n');
    }
    let fence = false;
    const rest = lines.map(l => { if (/^\s*```/.test(l)) { fence = !fence; return l; } return !fence && /^#{2,5}\s/.test(l) ? '#' + l : l; }).join('\n').trim();
    const vals = { purpose }; vals[REST_KEY[n.type] || 'procedure'] = rest;
    return C.bodyFromSections(n.type, vals, name);
  }
  function convertToSections(n) {
    pushUndo(); n.body = convertBodyText(n);
    S.raw[n.id] = false; renderPanel(); scheduleSave(); refreshIssues();
    toast('Converted. Your text is now under "' + ((C.SECTION_SCHEMAS[n.type].find(x => x.key === REST_KEY[n.type]) || {}).title || 'Procedure') + '" - move parts into the other boxes.', { type: 'ok', ms: 6000 });
  }
  function genLines(n, key) { try { return key === 'resources' ? C.resourceLines(S.project, n.id) : C.generateLines(S.project, n.id); } catch (e) { return []; } }
  function tabSections(n) {
    const sch = C.SECTION_SCHEMAS[n.type]; if (!sch) return tabBody(n);
    const box = h('div', { class: 'secs' }), body = n.body || '', structured = C.isStructured(body, n.type), st = S.status.get(n.id) || { filled: [], missing: [], empty: [] };
    const rawOn = !guided() && S.raw[n.id];
    const top = h('div', { class: 'sec-top' }, h('span', { class: 'sec-sum note' }, ''),
      !guided() ? h('button', { class: 'btn sm' + (rawOn ? ' active' : ''), onclick: () => { S.raw[n.id] = !rawOn; renderPanel(); } }, rawOn ? '← Sections' : 'Raw markdown') : null);
    box.append(top);
    if (rawOn) { box.append(tabBody(n)); setTimeout(updateSecSummary, 0); return box; }
    if (body.trim() && !structured) {
      box.append(h('div', { class: 'banner' }, h('b', null, 'This text is free-form.'),
        h('p', null, 'Sections give Claude a clear structure (purpose, when to use, steps, checks) and let the editor tell you what is missing. Converting keeps every word of your text.'),
        h('button', { class: 'btn primary', onclick: () => convertToSections(n) }, 'Convert to sections')));
      box.append(tabBody(n)); setTimeout(updateSecSummary, 0); return box;
    }
    if (guided()) box.append(h('div', { class: 'note', style: 'margin-bottom:10px' }, 'Fill each box in plain words. Required boxes are marked; the ring on the card shows your progress.'));
    const tas = [];
    sch.forEach(x => {
      if (x.field) return;
      const miss = S.hl && S.hl.id === n.id && S.hl.keys.has(x.key);
      if (x.generated) {
        const isRes = x.key === 'resources', lines = genLines(n, x.key);
        const g = h('div', { class: 'secg' + (miss ? ' miss' : '') }, h('div', { class: 'sl' }, h('span', null, x.title), h('span', { class: 'chip gen' }, 'generated'), x.required ? h('span', { class: 'chip req' }, 'required') : null),
          lines.length ? h('pre', { class: 'mono' }, lines.join('\n')) : h('div', { class: 'note' }, isRes ? 'No attached files yet.' : 'No arrows yet.'),
          h('div', { class: 'note' }, isRes ? 'Generated from the attached files. Edit them in the Files tab.' : 'Generated from the arrows. Edit the arrows, not this text.'),
          isRes ? h('button', { class: 'btn sm', onclick: () => { S.tab = 'files'; renderPanel(); } }, 'Open Files') : h('button', { class: 'btn sm', onclick: () => startConnect(n.id) }, 'Connect…'));
        box.append(g); return;
      }
      const ta = h('textarea', { class: 'ta sec-ta', rows: 2, placeholder: x.placeholder || '', 'aria-label': x.title });
      const cur = C.getSection(body, x.key, n.type) || ''; ta.value = cur;
      const chip = h('span', { class: 'chip' });
      const setChip = () => { const f = ta.value.trim() !== ''; chip.className = 'chip ' + (f ? 'ok' : x.required ? 'req' : 'opt'); chip.textContent = f ? 'done' : x.required ? 'required' : 'optional'; if (f) fieldEl.classList.remove('miss'); };
      ta.addEventListener('focus', beginEdit);
      ta.addEventListener('input', () => {
        commitEdit(); const v = ta.value;
        if (!(n.body || '').trim()) n.body = '# ' + n.name + '\n\n';
        if (!(v.trim() === '' && C.getSection(n.body, x.key, n.type) === null)) n.body = C.setSection(n.body, x.key, n.type, v);
        autoGrow(ta); setChip(); scheduleSave(); refreshIssues();
      });
      const fieldEl = h('div', { class: 'secf' + (miss ? ' miss' : '') }, h('label', null, h('div', { class: 'sl' }, h('span', { title: x.hint }, x.title), chip), guided() || miss ? h('div', { class: 'hintx' }, x.hint) : null, ta));
      setChip(); tas.push(ta); box.append(fieldEl);
    });
    requestAnimationFrame(() => tas.forEach(autoGrow));
    setTimeout(updateSecSummary, 0);
    return box;
  }

  /* ---------------------------------------------------------------- files tab */
  const TPL = [
    { kind: 'script', label: 'R script (dbplyr query)', file: 'query_table.R', when: 'a table has to be summarised from the warehouse', content: '# Summarise one table through dbplyr (lazy: the work happens in the database).\n# Usage: Rscript query_table.R <table>\nsuppressPackageStartupMessages({\n  library(DBI)\n  library(dplyr)\n  library(dbplyr)\n})\n\nargs <- commandArgs(trailingOnly = TRUE)\ncon <- dbConnect(duckdb::duckdb(), dbdir = "warehouse.duckdb", read_only = TRUE)\non.exit(dbDisconnect(con, shutdown = TRUE), add = TRUE)\n\ntbl(con, args[[1]]) %>%\n  summarise(rows = n()) %>%\n  collect() %>%\n  print()\n' },
    { kind: 'script', label: 'Python script', file: 'process.py', when: 'the data has to be processed', content: '#!/usr/bin/env python3\n"""Describe what this script does."""\nimport sys\n\n\ndef main(path):\n    print("processing", path)\n\n\nif __name__ == "__main__":\n    main(sys.argv[1])\n' },
    { kind: 'script', label: 'SQL script', file: 'query.sql', when: 'the table has to be queried', content: '-- Purpose: describe the query\nSELECT COUNT(*) AS n\nFROM stg.my_table;\n' },
    { kind: 'pattern', label: 'Pattern (markdown with code)', file: 'lazy-query.md', when: 'writing a database query with dbplyr', content: '# Pattern: lazy dbplyr query\n\nBuild the query lazily and `collect()` only at the end.\n\n```r\ntbl(con, "orders") %>%\n  filter(order_date >= as.Date("2024-01-01")) %>%\n  group_by(customer_id) %>%\n  summarise(total = sum(amount, na.rm = TRUE)) %>%\n  collect()\n```\n\nAvoid pulling the whole table into memory before filtering.\n' },
    { kind: 'template', label: 'Quarto report template', file: 'report.qmd', when: 'the result has to be written up as a report', vars: { title: 'Report title', table: 'Source table name', run_date: 'Date of the run (YYYY-MM-DD)' }, content: '---\ntitle: "{{title}}"\ndate: "{{run_date}}"\nformat: html\n---\n\n## Summary\n\nChecked table `{{table}}` on {{run_date}}.\n\n```{r}\n# results go here\n```\n' },
    { kind: 'reference', label: 'Reference notes', file: 'notes.md', when: 'the rules are unclear', content: '# Title\n\nShort reference text.\n' },
    { kind: 'example', label: 'Example input / output', file: 'example-1.md', when: 'unsure what the result should look like', content: '## Input\n\n```\nsource_table = stg.customer\n```\n\n## Expected output\n\n| table | rows | status |\n|---|---|---|\n| stg.customer | 1200 | OK |\n' },
    { kind: 'test', label: 'Eval case (not loaded by Claude)', file: 'case-1.md', when: '', content: '# Case 1\n\nPrompt: check the row counts of stg.customer\n\nExpect: a table with one row and status OK.\n' },
    { kind: 'asset', label: 'Empty asset', file: 'file.txt', when: 'it is needed', content: '' }
  ];
  function uniquePath(taken, want) {
    if (taken.indexOf(want) < 0) return want;
    const m = /^(.*?)(\.[^./]*)?$/.exec(want); let i = 2; while (taken.indexOf(m[1] + '-' + i + (m[2] || '')) >= 0) i++; return m[1] + '-' + i + (m[2] || '');
  }
  function fileDlg(o) {
    const st = { kind: o.kind || 'script', tpl: null, pathEdited: false };
    const kinds = h('div', { class: 'kindgrid' }), tplSel = h('select', { class: 'sel' }), path = h('input', { class: 'inp mono' }), when = h('input', { class: 'inp' }), hint = h('div', { class: 'hintx bad' });
    const kdesc = h('div', { class: 'hintx' });
    const fill = () => {
      const list = TPL.filter(t => t.kind === st.kind);
      tplSel.replaceChildren(...list.map((t, i) => h('option', { value: i }, t.label)), h('option', { value: 'blank' }, 'Blank file'));
      kdesc.textContent = KIND_PLAIN[st.kind];
      kinds.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.k === st.kind));
      pick();
    };
    const pick = () => {
      const list = TPL.filter(t => t.kind === st.kind); st.tpl = tplSel.value === 'blank' || !list.length ? null : list[+tplSel.value];
      const folder = C.FILE_KIND_INFO[st.kind].folder;
      if (!st.pathEdited) path.value = uniquePath(o.taken(), folder + (st.tpl ? st.tpl.file : 'new-file' + (st.kind === 'script' ? '.R' : st.kind === 'asset' ? '.txt' : '.md')));
      when.value = st.tpl ? st.tpl.when : KIND_WHEN[st.kind]; when.disabled = st.kind === 'test';
    };
    C.FILE_KINDS.forEach(k => kinds.append(h('button', { class: 'kbtn', 'data-k': k, style: '--kc:' + KIND_COLOR[k], onclick: () => { st.kind = k; st.pathEdited = false; fill(); } }, h('b', null, KIND_ICON[k]), kindLabel(k).replace(' (not loaded)', ''))));
    tplSel.addEventListener('change', () => { st.pathEdited = false; pick(); });
    path.addEventListener('input', () => { st.pathEdited = true; });
    fill();
    modal({
      title: o.title, content: h('div', null, h('div', { class: 'lb2' }, 'What kind of file?'), kinds, kdesc, fld('Start from', tplSel), fld('Path (relative to the skill folder)', path), fld('Claude loads this when…', when, { hint: 'Finish the sentence. Leave empty if unsure.' }), hint),
      buttons: [{ label: 'Cancel' }, {
        label: 'Add', primary: true, onClick: () => {
          const msg = o.validate(path.value); if (msg) { hint.textContent = msg; return false; }
          o.onAdd({ path: path.value.trim(), content: st.tpl ? st.tpl.content : '', kind: st.kind, whenToLoad: st.kind === 'test' ? '' : when.value.trim(), vars: Object.assign({}, st.tpl && st.tpl.vars || {}) });
        }
      }]
    });
  }
  function addFileDlg(n) {
    fileDlg({ title: 'Add file to ' + n.name, taken: () => (n.files || []).map(f => C.fileView(S.project, f).path), validate: p => validPath(n, p),
      onAdd: f => { pushUndo(); n.files = n.files || []; n.files.push(f); S.fileIdx = n.files.length - 1; afterFiles(n); } });
  }
  function afterFiles(n) { if (S.attach) renderAll(); else { renderPanel(); touch([n.id]); } scheduleSave(); refreshIssues(); }
  function varsTable(content, getVars, setVar) {
    const names = C.templateVars(content), box = h('div', { class: 'vars' });
    if (!names.length) { box.append(h('div', { class: 'note' }, 'No {{placeholders}} found. Write {{name}} in the text and describe each one here.')); return box; }
    const vs = getVars();
    box.append(h('table', null, h('tr', null, h('th', null, 'Placeholder'), h('th', null, 'What Claude puts there')),
      names.map(nm => { const inp = h('input', { class: 'inp', value: vs[nm] || '', placeholder: 'describe ' + nm, 'aria-label': 'Description of ' + nm }); inp.addEventListener('focus', beginEdit); inp.addEventListener('input', () => { commitEdit(); setVar(nm, inp.value); scheduleSave(); refreshIssues(); }); return h('tr', null, h('td', { class: 'mono' }, '{{' + nm + '}}'), h('td', null, inp)); })));
    return box;
  }
  function tabFiles(n) {
    n.files = n.files || [];
    if (S.fileIdx >= n.files.length) S.fileIdx = Math.max(0, n.files.length - 1);
    const box = h('div', { class: 'files' }), views = n.files.map(f => C.fileView(S.project, f));
    const badIdx = new Set(S.issues.filter(i => i.nodeId === n.id && i.fileIndex != null && (i.severity === 'error' || i.severity === 'warn')).map(i => i.fileIndex));
    box.append(h('div', { class: 'p-actions', style: 'padding:0 0 8px' }, h('button', { class: 'btn sm primary', onclick: () => addFileDlg(n) }, '+ Add file'),
      h('button', { class: 'btn sm', onclick: () => { if (!S.libOpen) toggleLib(); } }, 'From library…')));
    if (!n.files.length) { box.append(h('div', { class: 'empty-state' }, guided() ? 'No files yet. Add a script, a how-to pattern, a template or reference notes that sit next to this skill.' : 'No bundled files. Add scripts, references or assets that live next to SKILL.md.')); return box; }
    const list = h('div', { class: 'flgroups' });
    C.FILE_KINDS.forEach(k => {
      const idxs = views.map((v, i) => i).filter(i => views[i].kind === k); if (!idxs.length) return;
      list.append(h('div', { class: 'fg-h', style: '--kc:' + KIND_COLOR[k] }, h('b', null, KIND_ICON[k]), kindLabel(k), h('span', { class: 'cnt' }, idxs.length)));
      idxs.forEach(i => list.append(h('button', { class: 'frow' + (i === S.fileIdx ? ' on' : '') + (badIdx.has(i) ? ' bad' : ''), onclick: () => { S.fileIdx = i; renderPanel(); } },
        h('span', { class: 'mono fp' }, views[i].path || '(no path)'), n.files[i].libraryId ? h('span', { class: 'chip gen' }, 'shared') : null, badIdx.has(i) ? h('span', { class: 'bdot' }) : null)));
    });
    box.append(list);
    const i = S.fileIdx, f = n.files[i], v = views[i], lib = f.libraryId && v.lib, d = h('div', { class: 'fdetail' });
    if (lib) {
      const users = C.libraryUsage(S.project, lib.id);
      d.append(h('div', { class: 'banner' }, h('b', null, 'Shared library item: ' + lib.name), h('p', null, `Used by ${users.length} skill(s). Editing the text changes all of them.`),
        h('div', { class: 'p-actions', style: 'padding:0' }, h('button', { class: 'btn sm', onclick: () => openLibItem(lib.id) }, 'Edit in library'),
          h('button', { class: 'btn sm', onclick: () => { pushUndo(); const r = C.detachLibrary(S.project, n.id, i); if (r && r.error) toast(r.error, 'err'); else toast('Detached: this skill now has its own copy', 'ok'); afterFiles(n); } }, 'Detach copy'))));
    }
    const kindSel = h('select', { class: 'sel', disabled: !!lib }, C.FILE_KINDS.map(k => h('option', { value: k }, kindLabel(k)))); kindSel.value = v.kind;
    kindSel.addEventListener('change', () => { pushUndo(); f.kind = kindSel.value; afterFiles(n); });
    const pathInp = h('input', { class: 'inp mono', value: v.path, disabled: !!lib, spellcheck: 'false' });
    pathInp.addEventListener('change', () => { const msg = validPath(n, pathInp.value, i); if (msg) { toast(msg, 'err'); pathInp.value = v.path; return; } pushUndo(); f.path = pathInp.value.trim(); afterFiles(n); });
    d.append(h('div', { class: 'row2' }, fld('Kind', kindSel), fld('Path', pathInp)));
    if (v.kind !== 'test') {
      const w = h('input', { class: 'inp', value: f.whenToLoad || (lib ? lib.whenToLoad : ''), placeholder: KIND_WHEN[v.kind] || 'the skill needs it' });
      w.addEventListener('focus', beginEdit); w.addEventListener('input', () => { commitEdit(); f.whenToLoad = w.value; scheduleSave(); refreshIssues(); });
      d.append(fld('Claude loads this when…', w, { hint: guided() ? 'Finish the sentence, e.g. "' + (KIND_WHEN[v.kind] || 'the skill needs it') + '".' : 'Becomes the condition in the generated Resources line.' }));
    } else d.append(h('div', { class: 'note' }, 'Test files are for you: Claude never loads them.'));
    d.append(codeEditor(v.content, v.path, val => { if (lib) lib.content = val; else f.content = val; scheduleSave(); refreshIssues(); if (S.attach) { /* satellites unaffected */ } }));
    const hasVars = v.kind === 'template' || C.templateVars(v.content).length;
    if (hasVars) {
      const vt = h('div'); const mk = () => varsTable((lib ? lib.content : f.content), () => (lib ? lib.vars : f.vars) || {}, (nm, val) => { const t = lib || f; t.vars = t.vars || {}; t.vars[nm] = val; });
      d.append(h('div', { class: 'sec-h' }, 'Template variables'), vt); vt.append(mk());
      const codeTa = d.querySelector('.code-ed textarea'); codeTa.addEventListener('change', () => vt.replaceChildren(mk()));
    }
    d.append(h('div', { class: 'file-issues' }, S.issues.filter(x => x.nodeId === n.id && x.fileIndex === i).map(x => issueRow(x, { hideWhere: true }))));
    d.append(h('div', { class: 'ftrail' },
      !lib ? h('button', { class: 'btn', title: 'Share this file between skills', onclick: () => { pushUndo(); const r = C.addToLibrary(S.project, n.id, i); if (r && r.error) toast(r.error, 'err'); else toast('Moved to the library. Attach it to other skills from the Library.', { type: 'ok' }); afterFiles(n); } }, 'Move to library') : null,
      h('button', { class: 'btn danger', onclick: async () => { if (await confirmDlg('Remove file', `Remove ${v.path || 'this file'} from ${n.name}?`, 'Remove', true)) { pushUndo(); n.files.splice(i, 1); afterFiles(n); } } }, 'Remove')));
    box.append(d);
    return box;
  }

  /* ---------------------------------------------------------------- evals */
  function tabEvals(n) {
    n.evals = n.evals || [];
    const box = h('div', { class: 'evals' });
    box.append(h('div', { class: 'note', style: 'margin-bottom:8px' }, guided() ? 'Write sample requests. Mark each one: should Claude pick this skill for it, or not? Use "Check" to see what the matcher thinks.' : 'Trigger evals compiled to evals/evals.json. Check runs matchRequest over each prompt.'));
    const rows = h('div');
    const draw = () => {
      rows.replaceChildren(...n.evals.map((ev, i) => {
        const ta = h('textarea', { class: 'ta', rows: 2, placeholder: 'e.g. "Check that the row counts match after the load"', 'aria-label': 'Eval prompt' }); ta.value = ev.prompt || '';
        ta.addEventListener('focus', beginEdit); ta.addEventListener('input', () => { commitEdit(); ev.prompt = ta.value; autoGrow(ta); scheduleSave(); });
        const seg = h('div', { class: 'seg' }, h('button', { class: ev.shouldTrigger !== false ? 'on' : '', onclick: () => { pushUndo(); ev.shouldTrigger = true; draw(); scheduleSave(); } }, 'Should trigger'),
          h('button', { class: ev.shouldTrigger === false ? 'on neg' : '', onclick: () => { pushUndo(); ev.shouldTrigger = false; draw(); scheduleSave(); } }, "Shouldn't"));
        const res = h('span', { class: 'evres' });
        const row = h('div', { class: 'evrow' }, ta, h('div', { class: 'evctl' }, seg, res, h('button', { class: 'btn sm ghost', title: 'Remove', 'aria-label': 'Remove eval', onclick: () => { pushUndo(); n.evals.splice(i, 1); draw(); scheduleSave(); touch([n.id]); } }, '✕')));
        if (!guided()) { const note = h('input', { class: 'inp', placeholder: 'note (optional)', value: ev.note || '' }); note.addEventListener('focus', beginEdit); note.addEventListener('input', () => { commitEdit(); ev.note = note.value; scheduleSave(); }); row.append(note); }
        row._check = () => { const m = C.matchRequest(S.project, ev.prompt || ''); const top = m[0], hit = top && top.nodeId === n.id; const ok = (ev.shouldTrigger !== false) === !!hit; res.className = 'evres ' + (ok ? 'ok' : 'bad'); res.textContent = (ok ? '✓ ' : '✗ ') + (hit ? 'best match' : top ? 'best: ' + ((node(top.nodeId) || {}).name || '?') : 'no match'); };
        requestAnimationFrame(() => autoGrow(ta));
        return row;
      }));
      if (!n.evals.length) rows.append(h('div', { class: 'empty-state' }, 'No eval prompts yet.'));
    };
    draw(); box.append(rows);
    const add = should => { pushUndo(); n.evals.push({ prompt: '', shouldTrigger: should, note: '' }); draw(); scheduleSave(); touch([n.id]); const t = rows.querySelector('.evrow:last-child textarea'); if (t) t.focus(); };
    box.append(h('div', { class: 'p-actions', style: 'padding:8px 0' }, h('button', { class: 'btn sm primary', onclick: () => add(true) }, '+ Should trigger'), h('button', { class: 'btn sm', onclick: () => add(false) }, "+ Shouldn't trigger"),
      h('button', { class: 'btn sm', disabled: !n.evals.length, onclick: () => Array.from(rows.children).forEach(r => r._check && r._check()) }, 'Check'),
      STORE.canDownload('evals.json') ? h('button', { class: 'btn sm', disabled: !n.evals.length, onclick: () => saveOut(C.evalsJson(n), 'evals.json', 'application/json', 'Exported evals.json') }, 'Export evals.json') : h('button', { class: 'btn sm', disabled: !n.evals.length, onclick: async () => toast((await copyText(C.evalsJson(n))) ? 'evals.json copied' : 'Copy failed', 'ok') }, 'Copy evals.json')));
    return box;
  }

  /* ---------------------------------------------------------------- library drawer */
  let libEl = null, dndWired = false;
  function toggleLib() {
    S.libOpen = !S.libOpen;
    if (!libEl) { libEl = h('aside', { id: 'libDrawer', class: 'libdrawer' }); $('#main').append(libEl); }
    document.body.classList.toggle('lib-open', S.libOpen); libEl.hidden = !S.libOpen;
    if (S.libOpen) wireDnd();
    renderLib(); updateToolbar();
  }
  function wireDnd() {
    if (dndWired) return; dndWired = true;
    const cardAt = e => { const c = e.target.closest && e.target.closest('.card'); return c && node(c.dataset.id); };
    wrap.addEventListener('dragover', e => { if (Array.from(e.dataTransfer.types || []).indexOf('text/sg-lib') < 0) return; e.preventDefault(); const n = cardAt(e); cardEls.forEach((el, id) => el.classList.toggle('hover-ok', !!n && n.id === id && isSkillLike(n))); });
    wrap.addEventListener('dragleave', e => { if (!e.relatedTarget || !wrap.contains(e.relatedTarget)) cardEls.forEach(el => el.classList.remove('hover-ok')); });
    wrap.addEventListener('drop', e => { const id = e.dataTransfer.getData('text/sg-lib'); if (!id) return; e.preventDefault(); cardEls.forEach(el => el.classList.remove('hover-ok')); const n = cardAt(e); if (!n || !isSkillLike(n)) { toast('Drop it on a skill card', 'err'); return; } attachLib(id, n.id); });
  }
  function attachLib(libId, nodeId) {
    pushUndo(); const r = C.attachLibrary(S.project, nodeId, libId);
    if (r && r.error) { S.undo.pop(); toast(r.error, 'err'); updateToolbar(); return; }
    toast(`Attached to ${node(nodeId).name}`, 'ok'); S.fileIdx = node(nodeId).files.length - 1;
    if (S.attach) renderAll(); else { touch([nodeId]); if (S.sel && S.sel.id === nodeId) renderPanel(); }
    scheduleSave(); refreshIssues(); renderLib();
  }
  function renderLib() {
    if (!libEl || !S.libOpen) return;
    const lib = S.project.library || [], sel = S.sel && S.sel.kind === 'node' ? node(S.sel.id) : null, can = isSkillLike(sel);
    const head = h('div', { class: 'p-head' }, h('div', { class: 'ttl', style: 'font-family:var(--sans)' }, 'Library'), h('button', { class: 'btn sm', onclick: newLibItem }, '+ New'), h('button', { class: 'btn ghost sm', 'aria-label': 'Close library', onclick: toggleLib }, '✕'));
    const body = h('div', { class: 'p-body' });
    body.append(h('div', { class: 'note', style: 'margin-bottom:8px' }, guided() ? 'Shared patterns and templates. Attach one to several skills; change it once and every skill gets the update.' : 'Shared attachments. Linked files export a copy into each skill folder.'));
    body.append(h('div', { class: 'libsel' }, can ? ['Selected: ', h('b', { class: 'mono' }, sel.name)] : 'Select a skill card to attach items to it, or drag an item onto a card.'));
    if (!lib.length) body.append(h('div', { class: 'empty-state' }, 'The library is empty. Use "Move to library" on a file, or + New.'));
    C.FILE_KINDS.forEach(k => {
      const items = lib.filter(l => l.kind === k); if (!items.length) return;
      body.append(h('div', { class: 'fg-h', style: '--kc:' + KIND_COLOR[k] }, h('b', null, KIND_ICON[k]), kindLabel(k), h('span', { class: 'cnt' }, items.length)));
      items.forEach(l => {
        const users = C.libraryUsage(S.project, l.id), already = can && (sel.files || []).some(f => f.libraryId === l.id);
        const row = h('div', { class: 'libitem', draggable: 'true' }, h('div', { class: 'li-h' }, h('span', { class: 'li-n' }, l.name), h('span', { class: 'chip ' + (users.length ? 'ok' : 'opt'), title: users.map(u => (node(u) || {}).name).join(', ') }, 'used by ' + users.length)),
          h('div', { class: 'mono note' }, l.path), l.whenToLoad ? h('div', { class: 'note' }, 'Loads when ' + l.whenToLoad) : null,
          h('div', { class: 'p-actions', style: 'padding:6px 0 0' }, h('button', { class: 'btn sm primary', disabled: !can || already, onclick: () => attachLib(l.id, sel.id) }, already ? 'Attached' : 'Attach to selected'), h('button', { class: 'btn sm', onclick: () => openLibItem(l.id) }, 'Edit')));
        row.addEventListener('dragstart', e => { e.dataTransfer.setData('text/sg-lib', l.id); e.dataTransfer.effectAllowed = 'copy'; });
        body.append(row);
      });
    });
    libEl.replaceChildren(head, body);
  }
  function newLibItem() {
    fileDlg({ title: 'New library item', kind: 'pattern', taken: () => (S.project.library || []).map(l => l.path), validate: p => validPath({ files: [] }, p),
      onAdd: f => { pushUndo(); const it = { id: C.uid('l'), kind: f.kind, name: baseName(f.path), path: f.path, content: f.content, whenToLoad: f.whenToLoad, vars: f.vars }; S.project.library.push(it); scheduleSave(); refreshIssues(); renderLib(); setTimeout(() => openLibItem(it.id), 30); } });
  }
  function openLibItem(id) {
    const it = (S.project.library || []).find(l => l.id === id); if (!it) return;
    const users = C.libraryUsage(S.project, id);
    const kindSel = h('select', { class: 'sel' }, C.FILE_KINDS.map(k => h('option', { value: k }, kindLabel(k)))); kindSel.value = it.kind;
    const nameI = h('input', { class: 'inp', value: it.name }), pathI = h('input', { class: 'inp mono', value: it.path }), whenI = h('input', { class: 'inp', value: it.whenToLoad || '', placeholder: KIND_WHEN[it.kind] });
    const live = (el, fn) => { el.addEventListener('focus', beginEdit); el.addEventListener('input', () => { commitEdit(); fn(el.value); scheduleSave(); refreshIssues(); }); };
    live(nameI, v => { it.name = v; }); live(pathI, v => { it.path = v.trim(); ed.setPath(it.path); }); live(whenI, v => { it.whenToLoad = v; });
    kindSel.addEventListener('change', () => { pushUndo(); it.kind = kindSel.value; scheduleSave(); refreshIssues(); });
    const ed = codeEditor(it.content, it.path, v => { it.content = v; scheduleSave(); refreshIssues(); });
    const vt = h('div'), mk = () => varsTable(it.content, () => it.vars || {}, (nm, v) => { it.vars = it.vars || {}; it.vars[nm] = v; });
    vt.append(mk()); ed.querySelector('textarea').addEventListener('change', () => vt.replaceChildren(mk()));
    modal({
      title: 'Library item', wide: true, onClose: () => { renderAll(); renderLib(); },
      content: h('div', null, h('div', { class: 'row2' }, fld('Name', nameI), fld('Kind', kindSel)), fld('Path inside each skill', pathI), fld('Claude loads this when…', whenI),
        h('div', { class: 'note', style: 'margin-bottom:6px' }, users.length ? 'Used by: ' + users.map(u => (node(u) || {}).name).join(', ') + '. Edits apply to all of them.' : 'Not attached to any skill yet.'), ed, h('div', { class: 'sec-h' }, 'Template variables'), vt),
      buttons: [{ label: 'Delete item', danger: true, onClick: () => { (async () => { if (!(await confirmDlg('Delete library item', users.length ? `Each of the ${users.length} skill(s) keeps its own copy.` : 'Delete this item?', 'Delete', true))) return; pushUndo(); S.project.nodes.forEach(n => { for (let i = (n.files || []).length - 1; i >= 0; i--) if (n.files[i].libraryId === id) C.detachLibrary(S.project, n.id, i); }); S.project.library = S.project.library.filter(l => l.id !== id); scheduleSave(); refreshIssues(); renderAll(); renderLib(); })(); } }, { label: 'Done', primary: true }]
    });
  }

  /* ---------------------------------------------------------------- wizard */
  function wizardSteps(type) {
    const isSk = type === 'skill' || type === 'meta';
    const common = [{ id: 'name' }, { id: 'purpose', q: type === 'agent' ? 'What is this helper\'s job?' : type === 'router' ? 'What kinds of requests does this router cover?' : type === 'ref' ? 'What knowledge does it hold?' : 'What does it do?', hint: 'One or two plain sentences. The first sentence becomes the short description Claude sees.', ph: type === 'agent' ? 'You check one table end to end and report problems.' : 'Compares row counts between source and target tables and reports mismatches.' },
      { id: 'when', q: 'When should Claude use it?', hint: 'Finish: "Use it when…". Think of phrases a user would type. Optionally add what it should NOT be used for.', ph: 'a table has just been loaded and the counts need checking', extra: { id: 'notwhen', label: 'When not (optional)', ph: 'schema changes: use dp-schema-diff instead' } }];
    if (isSk) return common.concat([{ id: 'inputs', q: 'What does it need before it starts?', hint: 'Information or files that must exist. Skip if nothing.', ph: 'Connection name; list of tables' },
      { id: 'steps', list: true, q: 'What are the steps?', hint: 'One short, imperative step per line, in order.', ph: 'Run the script' },
      { id: 'output', q: 'What does it produce, and when is it done?', hint: 'Then add checks Claude should do before saying "done".', ph: 'A table with one row per source table; done when every table has a status.', extra: { id: 'quality', list: true, label: 'Quality checks', ph: 'Totals add up' } }]);
    if (type === 'router') return common.concat([{ id: 'scope', q: 'What is in scope, and what is not?', hint: 'Which skills it chooses between.', ph: 'Loading, QC and reporting. Not: dashboard design.' }, { id: 'fallback', q: 'What if nothing matches?', hint: 'What should Claude do then?', ph: 'Ask the user which pipeline step they mean.' }]);
    if (type === 'ref') return common.concat([{ id: 'conv', list: true, q: 'What are the rules?', hint: 'One rule per line.', ph: 'Use CTEs instead of subqueries' }, { id: 'examples', q: 'Show an example', hint: 'A good example (code is fine).', ph: 'WITH src AS (...) SELECT ...' }]);
    return common.slice(0, 2).concat([{ id: 'boundaries', q: 'What must it never do?', hint: 'Limits and permissions.', ph: 'Never modify data' }, { id: 'steps', list: true, q: 'How does it work?', hint: 'One step per line.', ph: 'Read the input' },
      { id: 'returns', q: 'What does it hand back, and when does it stop?', hint: 'The exact shape of its answer.', ph: 'One JSON object: {"table": str, "ok": bool}', extra: { id: 'stop', label: 'Stop conditions', ph: 'Stop after one table or on the first error' } }]);
  }
  function suggestDomains() {
    const c = new Map(); S.project.nodes.forEach(n => { if (n.domain) c.set(n.domain, (c.get(n.domain) || 0) + 1); });
    const out = Array.from(c.entries()).sort((a, b) => b[1] - a[1]).map(e => e[0]); const pn = slug(P().pluginName); if (pn && out.indexOf(pn) < 0) out.push(pn);
    const sel = S.sel && S.sel.kind === 'node' && node(S.sel.id); if (sel && sel.domain) { const i = out.indexOf(sel.domain); if (i > 0) out.splice(i, 1); out.unshift(sel.domain); }
    return out.slice(0, 4);
  }
  function openWizard(type) {
    const steps = wizardSteps(type), A = { type, name: '', domain: suggestDomains()[0] || '', lists: {} };
    const sel = S.sel && S.sel.kind === 'node' ? node(S.sel.id) : null;
    let i = 0, m; const stepBox = h('div'), nav = h('div', { class: 'mf wiz-nav' }), dots = h('div', { class: 'wiz-dots' });
    const finalName = () => { const s = slug(A.name), d = slug(A.domain); return !s ? '' : d && !s.startsWith(d + '-') && s !== d ? d + '-' + s : s; };
    const nameProblem = () => { const f = finalName(); if (!f) return 'Give it a name'; const v = (C.validateName(f) || []); if (v.length) return v.join(' · '); if (S.project.nodes.some(n => n.name === f)) return 'A card named ' + f + ' already exists'; return ''; };
    const listEd = (key, ph) => {
      const arr = A.lists[key] = A.lists[key] || [''], wrapL = h('div', { class: 'listed' });
      const draw = () => { wrapL.replaceChildren(...arr.map((v, k) => { const inp = h('input', { class: 'inp', value: v, placeholder: (k + 1) + '. ' + ph }); inp.addEventListener('input', () => { arr[k] = inp.value; }); inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); arr.splice(k + 1, 0, ''); draw(); const ins = wrapL.querySelectorAll('input'); ins[k + 1].focus(); } }); return h('div', { class: 'lrow' }, h('span', { class: 'ln' }, k + 1), inp, h('button', { class: 'btn ghost sm', 'aria-label': 'Remove', onclick: () => { arr.splice(k, 1); if (!arr.length) arr.push(''); draw(); } }, '✕')); }), h('button', { class: 'btn sm', onclick: () => { arr.push(''); draw(); wrapL.querySelectorAll('input')[arr.length - 1].focus(); } }, '+ Add')); };
      draw(); return wrapL;
    };
    const ta = (key, ph, rows) => { const t = h('textarea', { class: 'ta', rows: rows || 3, placeholder: ph }); t.value = A[key] || ''; t.addEventListener('input', () => { A[key] = t.value; }); return t; };
    const render = () => {
      const st = steps[i]; stepBox.replaceChildren();
      dots.replaceChildren(...steps.map((s, k) => h('i', { class: k === i ? 'on' : k < i ? 'done' : '' })), h('span', { class: 'note' }, `Step ${i + 1} of ${steps.length}`));
      if (st.id === 'name') {
        const nm = h('input', { class: 'inp mono', value: A.name, placeholder: type === 'router' ? 'e.g. pipeline-router' : type === 'agent' ? 'e.g. table-checker-agent' : 'e.g. qc-row-counts', spellcheck: 'false' });
        const dm = h('input', { class: 'inp mono', value: A.domain, placeholder: 'prefix, e.g. dp', spellcheck: 'false' });
        const pv = h('div', { class: 'namepv' });
        const upd = () => { A.name = nm.value; A.domain = dm.value; const p = nameProblem(), f = finalName(); pv.className = 'namepv ' + (p ? 'bad' : 'ok'); pv.textContent = p ? (f ? f + ' - ' : '') + p : '✓ ' + f; };
        nm.addEventListener('input', upd); dm.addEventListener('input', upd);
        const chips = h('div', { class: 'chips' }, suggestDomains().map(d => h('button', { class: 'btn sm', onclick: () => { dm.value = d; upd(); } }, d + '-')));
        stepBox.append(h('h4', null, `Name your ${TS(type).label.toLowerCase()}`), h('div', { class: 'note' }, 'Plain words are fine; the editor turns them into a valid name (lowercase, hyphens).'), fld('Name', nm), fld('Prefix (groups related skills)', dm), chips, pv);
        if (type === 'router') stepBox.append(h('div', { class: 'note' }, 'Tip: router names usually end in -router.'));
        upd(); setTimeout(() => nm.focus(), 30);
      } else {
        stepBox.append(h('h4', null, st.q), h('div', { class: 'note' }, st.hint));
        const main = st.list ? listEd(st.id, st.ph) : ta(st.id, st.ph, st.id === 'purpose' || st.id === 'when' ? 3 : 4);
        stepBox.append(main);
        if (st.extra) stepBox.append(h('div', { class: 'lb2' }, st.extra.label), st.extra.list ? listEd(st.extra.id, st.extra.ph) : ta(st.extra.id, st.extra.ph, 2));
        if (i === steps.length - 1) stepBox.append(h('div', { class: 'note', style: 'margin-top:10px' }, 'Anything you skip stays as an empty box you can fill in later; the ring on the card shows what is missing.'));
        if (!st.list) setTimeout(() => { const f = stepBox.querySelector('textarea'); if (f) f.focus(); }, 30);
      }
      nav.replaceChildren(h('button', { class: 'btn', disabled: i === 0, onclick: () => { i--; render(); } }, 'Back'), h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: next }, i === steps.length - 1 ? 'Create' : 'Next'));
    };
    const next = () => {
      const st = steps[i];
      if (st.id === 'name') { const p = nameProblem(); if (p) { toast(p, 'err'); return; } }
      if (st.id === 'purpose' && !String(A.purpose || '').trim()) { toast('Write at least one sentence', 'err'); return; }
      if (i < steps.length - 1) { i++; render(); } else { create(); m.close(); }
    };
    const L = key => (A.lists[key] || []).map(x => x.trim()).filter(Boolean);
    const create = () => {
      const name = finalName(), base = { type: type === 'agent' ? 'skill' : type, name, domain: slug(A.domain), purpose: A.purpose, whenToUse: A.when };
      let n;
      if (type === 'skill' || type === 'meta') n = C.skillFromAnswers(Object.assign(base, { whenNotToUse: A.notwhen, inputs: A.inputs, steps: L('steps'), output: A.output, quality: L('quality') }));
      else {
        n = C.skillFromAnswers(base);
        if (type === 'router') n.body = C.bodyFromSections('router', { purpose: A.purpose, scope: [A.scope, A.notwhen ? 'Not: ' + A.notwhen : ''].filter(Boolean).join('\n'), fallback: A.fallback }, n.name);
        else if (type === 'ref') n.body = C.bodyFromSections('ref', { purpose: A.purpose, conventions: L('conv').map(x => '- ' + x).join('\n'), examples: A.examples }, n.name);
        else {
          const ag = C.newNode('agent', { name: n.name, domain: n.domain, description: n.description, status: 'draft' });
          ag.body = C.bodyFromSections('agent', { purpose: A.purpose, boundaries: A.boundaries, workflow: L('steps').map((x, k) => (k + 1) + '. ' + x).join('\n'), returns: A.returns, stop: A.stop }, n.name); n = ag;
        }
      }
      if (S.view !== 'graph') setView('graph'); if (S.focus) exitFocus();
      pushUndo();
      const r = wrap.getBoundingClientRect();
      let x = sel ? posOf(sel).x + 340 : snap10((r.width / 2 - S.tx) / S.k - W / 2), y = sel ? posOf(sel).y : snap10((r.height / 2 - S.ty) / S.k - H / 2);
      for (let t = 0; t < 60 && S.project.nodes.some(o => Math.abs(o.x - x) < W + 20 && Math.abs(o.y - y) < H + 20); t++) y += 110;
      n.x = snap10(x); n.y = snap10(y); S.project.nodes.push(n);
      S.tab = 'body'; structureChanged(); select({ kind: 'node', id: n.id }); centerOn(n.id);
      const canC = sel && C.allowedKinds(sel, n).length;
      toast(`Created ${n.name}`, canC ? { type: 'ok', ms: 9000, action: { label: 'Connect from ' + trunc(sel.name, 22), fn: () => tryConnect(sel.id, n.id) } } : 'ok');
    };
    m = modal({ title: 'New ' + TS(type).label.toLowerCase(), wide: true, sticky: true, content: h('div', { class: 'wiz' }, dots, stepBox, nav), buttons: [] });
    m.el.querySelector('.modal > .mf, .mf:not(.wiz-nav)') && Array.from(m.el.children).filter(c => c.classList.contains('mf') && !c.classList.contains('wiz-nav')).forEach(c => c.remove());
    m.el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !e.target.closest('.listed')) { e.preventDefault(); next(); } });
    render();
  }

  /* ---------------------------------------------------------------- dry run */
  function toggleDry() { S.panel = S.panel === 'dry' ? (S.sel ? 'sel' : null) : 'dry'; if (S.panel === 'dry' && S.dry.text) matchDry(); renderPanel(); updateToolbar(); }
  function matchDry() { try { S.dry.matches = C.matchRequest(S.project, S.dry.text) || []; } catch (e) { S.dry.matches = []; } if (!S.dry.pick || !S.dry.matches.some(x => x.nodeId === S.dry.pick)) S.dry.pick = S.dry.matches[0] ? S.dry.matches[0].nodeId : ''; }
  function runDry() {
    const start = S.dry.alt || S.dry.pick; if (!start || !node(start)) { toast('Describe a request first, or choose a start card', 'err'); return; }
    let res; try { res = C.dryRun(S.project, start, { includeOptional: S.dry.optional }); } catch (e) { console.error(e); toast('Dry run failed: ' + e.message, 'err'); return; }
    S.dry.res = res; S.dry.startId = start;
    const nodes = new Map(), edges = new Set();
    res.steps.forEach(st => { const t = nodes.get(st.nodeId) || { seqs: [], ctx: st.contextOwner }; t.seqs.push(st.seq); nodes.set(st.nodeId, t); if (st.viaEdgeId) edges.add(st.viaEdgeId); });
    S.trace = { nodes, edges }; renderCards(); renderEdges(); renderPanel(); updateToolbar();
    const f = res.steps[0] && res.steps[0].nodeId; if (f) centerOn(f);
  }
  function clearDry() { S.trace = null; S.dry.res = null; renderCards(); renderEdges(); renderPanel(); updateToolbar(); }
  function dryPanel() {
    const head = h('div', { class: 'p-head' }, h('div', { class: 'ttl', style: 'font-family:var(--sans)' }, 'Dry run'), closeBtn());
    const body = h('div', { class: 'p-body dry' }), D = S.dry;
    body.append(h('div', { class: 'note', style: 'margin-bottom:8px' }, guided() ? 'Type what you would ask Claude. The editor shows which skill matches best and what Claude would load, step by step. Nothing is executed.' : 'Static trace: matchRequest (TF-IDF) then dryRun over the graph. Tokens = chars / 4.'));
    const ta = h('textarea', { class: 'ta', rows: 3, placeholder: 'e.g. "Load the new customer extract and check the row counts"', 'aria-label': 'What would you ask Claude?' }); ta.value = D.text;
    const mbox = h('div', { class: 'matches' });
    const drawM = () => {
      mbox.replaceChildren();
      if (!D.text.trim()) return;
      if (!(D.matches || []).length) { mbox.append(h('div', { class: 'note' }, 'No skill matches these words. Try other words, or choose a start card below.')); return; }
      mbox.append(h('div', { class: 'sec-h' }, 'Best matches - pick where to start'));
      D.matches.forEach(x => { const n = node(x.nodeId); if (!n) return; const mx = D.matches[0].score || 1;
        mbox.append(h('label', { class: 'mrow' + (D.pick === x.nodeId && !D.alt ? ' on' : '') }, h('input', { type: 'radio', name: 'dstart', checked: D.pick === x.nodeId && !D.alt, onchange: () => { D.pick = x.nodeId; D.alt = ''; drawM(); } }),
          h('span', { class: 'mono mn' }, n.name), h('span', { class: 'mbar' }, h('i', { style: `width:${Math.round(x.score / mx * 100)}%` })), h('span', { class: 'note' }, Math.round(x.score * 100) + '%'), h('span', { class: 'note mt' }, (x.terms || []).slice(0, 4).join(', ')))); });
    };
    let t = 0; ta.addEventListener('input', () => { D.text = ta.value; clearTimeout(t); t = setTimeout(() => { matchDry(); drawM(); }, 180); });
    const alt = h('select', { class: 'sel' }, h('option', { value: '' }, '(best match)'), S.project.nodes.filter(n => isSkillLike(n) || n.type === 'agent').map(n => h('option', { value: n.id }, n.name))); alt.value = D.alt || '';
    alt.addEventListener('change', () => { D.alt = alt.value; drawM(); });
    const opt = h('input', { type: 'checkbox', checked: D.optional }); opt.addEventListener('change', () => { D.optional = opt.checked; });
    body.append(ta, mbox, fld('Or start from this card', alt), h('label', { class: 'chk' }, opt, h('span', null, 'Include optional steps')),
      h('div', { class: 'p-actions', style: 'padding:4px 0 10px' }, h('button', { class: 'btn primary', onclick: () => { D.text = ta.value; matchDry(); runDry(); } }, 'Run dry run'), h('button', { class: 'btn', onclick: clearDry }, 'Clear')));
    drawM();
    if (D.res) body.append(...dryResult(D.res));
    return [head, body];
  }
  function dryResult(res) {
    const out = [], ctxTok = P().contextTokens || 200000, maxB = Math.max(1, ...res.steps.map(s => s.tokens.body));
    const pct = Math.min(100, res.totals.mainContext / ctxTok * 100);
    out.push(h('div', { class: 'sec-h' }, 'What Claude would load'));
    out.push(h('div', { class: 'dtot' }, h('div', { class: 'dl' }, h('span', null, 'Main context'), h('b', null, `${res.totals.mainContext.toLocaleString()} / ${ctxTok.toLocaleString()} tokens (${pct < 1 ? '<1' : Math.round(pct)}%)`)),
      h('div', { class: 'tbar' }, h('i', { style: `width:${Math.max(pct, 1)}%` })), h('div', { class: 'dl note' }, h('span', null, `${res.totals.skillsLoaded} skill(s) loaded`), h('span', null, 'largest helper context: ' + res.totals.maxSubagentContext.toLocaleString()))));
    res.warnings.forEach(w => out.push(h('div', { class: 'dwarn' }, '⚠ ' + w)));
    const tl = h('div', { class: 'tline' }); let grp = null, grpEl = null;
    res.steps.forEach(s => {
      const n = node(s.nodeId); if (!n) return;
      if (s.parallelGroup !== grp) { grp = s.parallelGroup; grpEl = grp ? h('div', { class: 'pgroup' }, h('div', { class: 'pg-h' }, '⇉ parallel group - each worker runs in its own context')) : null; if (grpEl) tl.append(grpEl); }
      const ks = s.viaKind ? KS(s.viaKind) : null, cc = ctxColor(s.contextOwner);
      const row = h('div', { class: 'tstep' + (s.optional ? ' opt' : ''), style: `margin-left:${Math.min(s.depth, 6) * 12}px;--cc:${cc}`, onclick: () => { centerOn(n.id); const el = cardEls.get(n.id); if (el) { el.classList.add('pulse'); setTimeout(() => el.classList.remove('pulse'), 1200); } } },
        h('span', { class: 'tn' }, s.seq), ks ? h('span', { class: 'tk', style: 'background:' + ks.color, title: kindTip(s.viaKind) }, kindWord(s.viaKind)) : h('span', { class: 'tk start' }, 'START'),
        h('span', { class: 'mono tname' }, n.name), typeTag(n.type),
        s.contextOwner !== 'main' ? h('span', { class: 'tctx', title: 'Runs in a separate context' }, s.contextOwner.replace('subagent:', 'helper: ')) : null,
        s.optional ? h('div', { class: 'tcond' }, 'optional' + (s.condition ? ' - if ' + s.condition : '')) : (s.condition ? h('div', { class: 'tcond' }, s.condition) : null),
        n.type === 'connector' || (s.tokens.body === 0 && s.viaKind === 'TOOL') ? h('div', { class: 'tcond' }, 'tool call, no skill text') : h('div', { class: 'ttok' }, h('span', { class: 'tb' }, h('i', { style: `width:${Math.max(2, s.tokens.body / maxB * 100)}%` })), h('span', { class: 'note' }, `${s.tokens.body} tok` + (s.tokens.resourcesListed ? ` (+${s.tokens.resourcesListed} in files, on demand)` : '') + ` · total ${s.cumulative.toLocaleString()}`)));
      (grpEl && s.parallelGroup ? grpEl : tl).append(row);
    });
    out.push(tl);
    return out;
  }
