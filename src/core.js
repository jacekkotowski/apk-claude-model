/*
 * Skill Graph Studio — core engine (SGCore). Pure logic, no DOM. ES2020.
 *
 * Decisions where SPEC v1 is silent or ambiguous (documented contract for other layers):
 *  - newProject(opts): opts are project-meta overrides ({name, pluginName, ...}); opts.nodes / opts.edges
 *    (arrays) are taken as-is if given.
 *  - newNode() adds two non-spec fields: skill-like `metadata` ({} — extra, user-owned metadata entries
 *    preserved on import and emitted before the skillgraph-* keys) and connector `mcpExtra` ({} — unknown
 *    keys of the .mcp.json server entry, e.g. env). Both are optional everywhere.
 *  - allowedKinds: a meta node as destination is treated like a skill (REQUIRED/OPTIONAL/NEXT). Self edges
 *    are never allowed. router as destination of agent/parallel is not allowed (not in the matrix).
 *  - addEdge: rejects unknown nodes, disallowed kinds, exact duplicates (same from/to/kind) and a second
 *    WORKER→agent from a parallel node. WORKER edges get order = max existing WORKER order + 1 (step order);
 *    other kinds get order 0.
 *  - Only edges whose kind is valid for (src, dst) are compiled; invalid ones are reported by lint.
 *  - cond(): whitespace (incl. newlines) collapsed to single spaces, then trimmed, trailing dots stripped.
 *    NEXT uses the same cleaned condition. PARALLEL "cond-less" condition = cleaned + first letter capitalized.
 *    join "none" ignores joinAction.
 *  - emitFrontmatter() returns the full block including the `---` delimiter lines and a trailing newline.
 *    An entry value of the form {$raw: text} is emitted verbatim as `key:` + (' ' + text | '\n...' block).
 *    parseFrontmatter().raw[key] uses the same convention: first-line text after `key: `, plus '\n' +
 *    nested lines when present. Full-line comments at column 0 are dropped.
 *  - Compiled file text = frontmatter + '\n' + body, where body has leading blank lines removed, trailing
 *    whitespace trimmed and a single final newline. Import strips leading blank lines from bodies.
 *  - Skill file paths containing '..' / absolute paths / 'SKILL.md' are skipped on compile.
 *  - compileProject() serialises a normalized copy (defaults filled, canonical key order) so skillgraph.json
 *    is stable across compile → import → compile.
 *  - Import without skillgraph.json: target per skill is detected (any Claude Code-only or non-portable key
 *    => claude-code, else portable; portable descriptions are split at the first " Use when: "), the
 *    majority becomes project.defaultTarget. domain is inferred as the name's first segment. metadata
 *    skillgraph-id is reused as node id when unique. Single-tool TOOL lines set edge.tool; multi-tool lines
 *    set edge.tool = '' and add the tools to the connector. CREATES edges, connector/parallel names and
 *    positions are not recoverable (not in the compiled text). An unresolvable `context: fork` agent is kept
 *    verbatim in extraFrontmatter.
 *  - Import with skillgraph.json: a file whose text equals the compile of its node is a no-op; otherwise the
 *    node's content (description, whenToUse, body, license, frontmatter, metadata, files) is taken from the
 *    file and a warning is added. Edges/positions always come from the JSON. Files matching no node are added
 *    as new nodes (edges parsed from their block).
 *  - lint parallel-no-worker fires when a parallel node has no WORKER edge at all (a worker agent alone is
 *    accepted, its line then says "the instructions above").
 *  - Fix actions: {type:'add-edge', from, to, kind} | {type:'set-kind', edgeId, kind} |
 *    {type:'remove-edge', edgeId} | {type:'set-field', nodeId, field, value}.
 *  - budget: listing entry per skill-like node = name + ': ' + listing description (portable: merged, cap
 *    1024; claude-code: description + ' ' + whenToUse, cap 1536). Claude Code nodes with
 *    disable-model-invocation are not listed. budgetChars = contextTokens × 1% × 4.
 *  - autoLayout positions are rounded to 10px; layered layout origin is (opts.x0||0, opts.y0||0);
 *    focus/tree layout (opts.rootId) keeps the root where it is and moves only its descendants.
 *  - descendants(): every edge kind is followed; the start node itself is excluded.
 *  - renameNode(): replaces whole-token occurrences (optionally `plugin:`-prefixed) in other nodes' bodies,
 *    outside the generated block.
 *
 * Phase-2 decisions (SPEC-2):
 *  - Model: library lives at top level (project.library, beside nodes/edges). normalizeProject gives files
 *    {path, content, kind:'', whenToLoad:'', vars:{}, libraryId?}; kind '' means inferred at compile (fileView()).
 *    Linked files store path/content/kind '' and take them from the library item; node-level whenToLoad and
 *    non-empty vars override. New fields: skill-like evals[], parallel split/resultSchema/failurePolicy,
 *    connector authNotes/limits. Files from import without a resources block stay {path, content}.
 *  - RUN suffix " Execute it; ..." is appended to the LAST RUN line (not a separate line). Template vars are
 *    listed from the vars map in insertion order; an empty description gives just `{{a}}`.
 *  - Resources placement: replace in place if markers exist; else directly after the edge block; else at the
 *    schema position (structured body) or the v1 first-paragraph position. A new edge block in a body that
 *    already has a resources block (and no edge block) goes right before it. Duplicate file paths: first wins.
 *  - Import: listed paths get kind/whenToLoad/vars from the resources lines; when a block exists, unlisted
 *    files become kind 'test'. evals/evals.json becomes node.evals only if it re-serialises byte-identically
 *    (else it stays an attachment); notes survive only via skillgraph.json. With skillgraph.json, files are
 *    merged by effective path (kinds, links kept); a linked file whose content differs => warning, library kept.
 *  - Sections: "structured" = at least one non-generated schema heading of the node type outside generated
 *    blocks. parseSections(body, type?) also returns generated blocks as sections (generated:true) and text
 *    after a block as an anonymous section; no type => titles of all schemas. ## inside code fences ignored.
 *    Edge block position for 'ref' (no subskills key) = just before resources. setSection ignores generated
 *    and field-based keys. section-* lints only fire on structured bodies (v1 bodies stay quiet);
 *    parallel/connector completeness is reported via sectionStatus only (plus contract-missing).
 *  - skillFromAnswers: whenToUse goes into description ("... Use when X.") and the "When to use" section,
 *    NOT into node.whenToUse (would duplicate in the portable merge). Name gets the domain- prefix if missing.
 *  - RETURN FORMAT: one line per distinct (parent, schema), sorted, appended after NEXT lines; also for worker
 *    agents. Import ignores RETURN lines (re-derived) and reads resultSchema/failurePolicy from PARALLEL lines.
 *  - dryRun: one subagent context per parallel fan-out (worker agent + all worker skills, matching the
 *    compiled "each subagent applies A, then B"); each DELEGATE/FORK opens a new context; cumulative adds body
 *    tokens only (main starts with the whole listing); resourcesListed = tokens of non-script, non-test files
 *    (loadable on demand, not added). Already-loaded nodes are skipped silently; a warning only on a true cycle.
 *  - File checks: drive-path regex requires a non-alphanumeric char before the drive letter (avoids "Total:\n");
 *    template-var-undoc only for kind template; library-drift also reports a dangling libraryId.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ───────────────────────────── constants ─────────────────────────────
  const FORMAT = 'skillgraph/1';
  const NODE_TYPES = ['router', 'skill', 'ref', 'meta', 'agent', 'connector', 'parallel', 'hook'];
  const SKILL_LIKE = new Set(['router', 'skill', 'ref', 'meta']);
  const EDGE_KINDS = ['REQUIRED', 'OPTIONAL', 'NEXT', 'DELEGATE', 'FORK', 'PARALLEL', 'WORKER', 'PRELOAD', 'TOOL', 'CREATES', 'GUARDS'];
  // Claude Code hook events a hook node may use (plugin hooks/hooks.json).
  const HOOK_EVENTS = ['PreToolUse', 'PostToolUse', 'UserPromptSubmit', 'Stop', 'SubagentStop', 'SessionStart', 'SessionEnd', 'Notification', 'PreCompact'];
  const LINE_KINDS = ['REQUIRED', 'OPTIONAL', 'PARALLEL', 'DELEGATE', 'TOOL', 'NEXT'];
  const BEGIN = '<!-- skillgraph:begin v1 | generated from the skill graph; edit edges there, not here -->';
  const END = '<!-- skillgraph:end -->';
  const HEADING = '## Sub-skills and handoffs';
  const PORTABLE_KEYS = new Set(['name', 'description', 'license', 'compatibility', 'metadata', 'allowed-tools']);
  const CC_KEYS = new Set(['when_to_use', 'user-invocable', 'disable-model-invocation', 'context', 'agent', 'background', 'model', 'effort']);
  const CONNECTIVES = /^(when|if|before|after|for|to|while|once|unless|as|whenever|during|on)\b/i;
  const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
  const DEFAULT_TIER = { router: 0, skill: 1, ref: 3, meta: 1 };
  const STATUSES = ['draft', 'active', 'deprecated'];
  const COL_W = 340, ROW_H = 110;
  const RES_BEGIN = '<!-- skillgraph:resources v1 | generated from attachments; edit them in the graph -->';
  const RES_END = '<!-- skillgraph:resources-end -->';
  const RES_HEADING = '## Resources';
  const FILE_KINDS = ['script', 'pattern', 'template', 'reference', 'example', 'asset', 'test'];
  const KIND_FOLDERS = [['references/patterns/', 'pattern'], ['references/examples/', 'example'], ['assets/templates/', 'template'],
    ['scripts/', 'script'], ['references/', 'reference'], ['assets/', 'asset'], ['evals/', 'test']];
  const FILE_KIND_INFO = {
    script: { folder: 'scripts/', label: 'Script' }, pattern: { folder: 'references/patterns/', label: 'Pattern' },
    template: { folder: 'assets/templates/', label: 'Template' }, reference: { folder: 'references/', label: 'Reference' },
    example: { folder: 'references/examples/', label: 'Example' }, asset: { folder: 'assets/', label: 'Asset' }, test: { folder: 'evals/', label: 'Test (not loaded)' },
  };
  const RUN_SUFFIX = ' Execute it; do not read it into context unless it fails.';

  const KIND_STYLE = {
    REQUIRED: { color: '#3b82f6', dash: '', short: 'REQ', label: 'Required sub-skill' },
    OPTIONAL: { color: '#8b5cf6', dash: '6 4', short: 'OPT', label: 'Optional sub-skill' },
    NEXT: { color: '#0d9488', dash: '', short: 'NEXT', label: 'Next step' },
    DELEGATE: { color: '#ea580c', dash: '', short: 'DEL', label: 'Delegate to subagent' },
    FORK: { color: '#db2777', dash: '3 3', short: 'FORK', label: 'Run in forked agent context' },
    PARALLEL: { color: '#ca8a04', dash: '', short: 'PAR', label: 'Parallel fan-out' },
    WORKER: { color: '#a16207', dash: '5 3', short: 'WRK', label: 'Parallel worker' },
    PRELOAD: { color: '#16a34a', dash: '2 3', short: 'PRE', label: 'Preload skill into agent' },
    TOOL: { color: '#64748b', dash: '2 4', short: 'TOOL', label: 'MCP tool use' },
    CREATES: { color: '#94a3b8', dash: '8 4', short: 'CRT', label: 'Creates (editorial)' },
    GUARDS: { color: '#475569', dash: '1 3', short: 'HOOK', label: 'Hook applies to (editorial)' },
  };
  const TYPE_STYLE = {
    router: { color: '#dc2626', label: 'Router', icon: '◆' },
    skill: { color: '#2563eb', label: 'Skill', icon: '●' },
    ref: { color: '#64748b', label: 'Reference', icon: '▤' },
    meta: { color: '#7c3aed', label: 'Meta skill', icon: '✦' },
    agent: { color: '#ea580c', label: 'Agent', icon: '◉' },
    connector: { color: '#0d9488', label: 'MCP connector', icon: '⌁' },
    parallel: { color: '#ca8a04', label: 'Parallel', icon: '⇉' },
    hook: { color: '#475569', label: 'Hook', icon: '⚑' },
  };

  // ───────────────────────────── small helpers ─────────────────────────────
  const isSkillLike = (n) => !!n && SKILL_LIKE.has(n.type);
  const isNamed = (n) => !!n && (SKILL_LIKE.has(n.type) || n.type === 'agent');
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const normText = (t) => {
    if (t == null) return '';
    if (typeof t !== 'string') {
      if (typeof TextDecoder !== 'undefined' && (t instanceof Uint8Array || t instanceof ArrayBuffer)) t = new TextDecoder('utf-8').decode(t);
      else t = String(t);
    }
    return t.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  };
  const slugify = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const stripLeadingBlank = (s) => String(s || '').replace(/^(?:[ \t]*\n)+/, '');

  function uid(prefix) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let bytes = null;
    try { if (typeof crypto !== 'undefined' && crypto.getRandomValues) bytes = crypto.getRandomValues(new Uint8Array(6)); } catch (e) { /* fall back */ }
    let s = '';
    for (let i = 0; i < 6; i++) s += chars[(bytes ? bytes[i] : Math.floor(Math.random() * 256)) % 36];
    return (prefix || 'n') + '_' + s;
  }

  // ───────────────────────────── data model ─────────────────────────────
  function defaultMeta() {
    return { name: 'Untitled skill graph', pluginName: 'my-plugin', version: '0.1.0', description: '',
      namespaceRefs: false, contextTokens: 200000, defaultTarget: 'portable', writeTrackingMetadata: false };
  }
  function defaultCC() {
    return { userInvocable: true, disableModelInvocation: false, model: '', effort: '', allowedTools: '', background: null };
  }
  function nodeDefaults(type) {
    const n = { id: uid('n'), type, name: type === 'parallel' ? 'parallel' : 'new-' + type, description: '', x: 0, y: 0, notes: '' };
    if (SKILL_LIKE.has(type)) {
      Object.assign(n, { whenToUse: '', domain: '', tier: DEFAULT_TIER[type], status: 'draft', target: '', body: '', files: [],
        license: '', cc: defaultCC(), extraFrontmatter: {}, metadata: {}, evals: [] });
    } else if (type === 'agent') {
      Object.assign(n, { body: '', tools: '', model: '', domain: '', status: 'draft', extraFrontmatter: {} });
    } else if (type === 'connector') {
      Object.assign(n, { server: '', tools: [], command: '', args: [], url: '', mcpExtra: {}, authNotes: '', limits: '' });
    } else if (type === 'parallel') {
      Object.assign(n, { per: '', maxConcurrent: 5, join: 'all', joinAction: '', split: '', resultSchema: '', failurePolicy: '' });
    } else if (type === 'hook') {
      Object.assign(n, { name: 'hook', event: 'PreToolUse', matcher: '', command: '', timeout: 0, hookExtra: {} });
    }
    return n;
  }

  function newProject(opts) {
    opts = opts || {};
    const meta = defaultMeta();
    for (const k of Object.keys(opts)) if (k !== 'nodes' && k !== 'edges') meta[k] = clone(opts[k]);
    return { format: FORMAT, project: meta, nodes: Array.isArray(opts.nodes) ? opts.nodes : [], edges: Array.isArray(opts.edges) ? opts.edges : [] };
  }

  function newNode(type, props) {
    if (!NODE_TYPES.includes(type)) throw new Error('Unknown node type: ' + type);
    const n = nodeDefaults(type);
    props = props || {};
    for (const k of Object.keys(props)) {
      if (k === 'cc' && n.cc) n.cc = Object.assign(n.cc, clone(props.cc) || {});
      else if (props[k] !== undefined) n[k] = clone(props[k]);
    }
    n.type = type;
    return n;
  }

  function newEdge(from, to, kind, props) {
    const e = { id: uid('e'), from, to, kind: kind || 'REQUIRED', condition: '', tool: '', order: 0 };
    if (props) for (const k of Object.keys(props)) if (props[k] !== undefined) e[k] = clone(props[k]);
    return e;
  }

  // Fill defaults and canonical key order (returns a deep copy).
  function normalizeProject(project) {
    const src = project || {};
    const out = { format: FORMAT, project: Object.assign(defaultMeta(), clone(src.project) || {}), nodes: [], edges: [] };
    for (const k of Object.keys(src)) if (!(k in out)) out[k] = clone(src[k]);
    for (const n of src.nodes || []) {
      const type = NODE_TYPES.includes(n && n.type) ? n.type : 'skill';
      const nn = newNode(type, n);
      if (type === 'connector') {
        if (!Array.isArray(nn.tools)) nn.tools = String(nn.tools || '').split(/[,\s]+/).filter(Boolean);
        if (!Array.isArray(nn.args)) nn.args = [];
      }
      if (SKILL_LIKE.has(type)) {
        nn.files = (Array.isArray(nn.files) ? nn.files : []).map(normFile);
        nn.evals = (Array.isArray(nn.evals) ? nn.evals : []).map((v) => ({ prompt: String((v && v.prompt) || ''), shouldTrigger: !(v && v.shouldTrigger === false), note: String((v && v.note) || '') }));
      }
      out.nodes.push(nn);
    }
    for (const e of src.edges || []) out.edges.push(newEdge(e.from, e.to, e.kind, e));
    out.library = (Array.isArray(src.library) ? src.library : []).map((l) => {
      const f = normFile(l || {});
      return { id: String((l && l.id) || uid('l')), kind: f.kind, name: String((l && l.name) || baseOf(f.path)), path: f.path, content: f.content, whenToLoad: f.whenToLoad, vars: f.vars };
    });
    return out;
  }

  function normFile(f) {
    f = f || {};
    const vars = {};
    if (f.vars && typeof f.vars === 'object') for (const k of Object.keys(f.vars)) vars[k] = f.vars[k] == null ? '' : String(f.vars[k]);
    const o = { path: String(f.path == null ? '' : f.path), content: f.content == null ? '' : String(f.content),
      kind: FILE_KINDS.includes(f.kind) ? f.kind : '', whenToLoad: String(f.whenToLoad || ''), vars };
    if (f.libraryId) o.libraryId = String(f.libraryId);
    if (f.cloudOmitted === true) o.cloudOmitted = true; // content left out of the cloud copy (too large); never written to disk
    return o;
  }

  function index(p) {
    const byId = new Map(), out = new Map(), inc = new Map();
    for (const n of p.nodes || []) byId.set(n.id, n);
    for (const e of p.edges || []) {
      if (!out.has(e.from)) out.set(e.from, []);
      out.get(e.from).push(e);
      if (!inc.has(e.to)) inc.set(e.to, []);
      inc.get(e.to).push(e);
    }
    return { byId, out: (id) => out.get(id) || [], inc: (id) => inc.get(id) || [] };
  }

  // ───────────────────────────── edge validity ─────────────────────────────
  function allowedKinds(src, dst) {
    if (!src || !dst || (src.id !== undefined && src.id === dst.id)) return [];
    const s = src.type, d = dst.type;
    let k = [];
    if (s === 'router' || s === 'skill' || s === 'meta') {
      if (d === 'skill' || d === 'meta') k = ['REQUIRED', 'OPTIONAL', 'NEXT'];
      else if (d === 'ref') k = ['OPTIONAL', 'REQUIRED'];
      else if (d === 'router') k = ['NEXT', 'OPTIONAL'];
      else if (d === 'agent') k = ['DELEGATE', 'FORK'];
      else if (d === 'parallel') k = ['PARALLEL'];
      else if (d === 'connector') k = ['TOOL'];
      if (s === 'meta' && d !== 'parallel' && NODE_TYPES.includes(d)) k.push('CREATES');
    } else if (s === 'agent') {
      if (d === 'connector') k = ['TOOL'];
      else if (d === 'skill' || d === 'ref' || d === 'meta') k = ['PRELOAD'];
      else if (d === 'agent') k = ['DELEGATE'];
    } else if (s === 'parallel') {
      if (d === 'skill' || d === 'ref' || d === 'meta' || d === 'agent') k = ['WORKER'];
    } else if (s === 'ref') {
      if (d === 'connector') k = ['TOOL'];
    } else if (s === 'hook') {
      if (SKILL_LIKE.has(d) || d === 'agent') k = ['GUARDS'];
    }
    return k;
  }

  function addEdge(project, fromId, toId, kind) {
    const ix = index(project);
    const a = ix.byId.get(fromId), b = ix.byId.get(toId);
    if (!a || !b) return { error: 'Unknown node' };
    const allowed = allowedKinds(a, b);
    if (!allowed.length) return { error: `A ${a.type} cannot connect to a ${b.type}` };
    const k = kind || allowed[0];
    if (!allowed.includes(k)) return { error: `${k} is not allowed from ${a.type} to ${b.type} (allowed: ${allowed.join(', ')})` };
    if (ix.out(fromId).some((e) => e.to === toId && e.kind === k)) return { error: 'This edge already exists' };
    if (k === 'WORKER' && b.type === 'agent' && ix.out(fromId).some((e) => e.kind === 'WORKER' && (ix.byId.get(e.to) || {}).type === 'agent'))
      return { error: 'A parallel node can have only one worker agent' };
    let order = 0;
    if (k === 'WORKER') order = ix.out(fromId).filter((e) => e.kind === 'WORKER').reduce((m, e) => Math.max(m, (e.order || 0) + 1), 0);
    const edge = newEdge(fromId, toId, k, { order });
    project.edges = project.edges || [];
    project.edges.push(edge);
    return { edge };
  }

  // ───────────────────────────── frontmatter: parser ─────────────────────────────
  const KEY_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"\-][^:]*?|-[^\s:][^:]*?)\s*:(?:[ \t]+(.*)|[ \t]*)$/;
  const YAML_ESC = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
    ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };

  function unquoteKey(k) {
    if (k[0] === '"' || k[0] === "'") return parseQuoted(k);
    return k;
  }

  // Quoted scalar (may span lines; line breaks are folded as YAML does). Text after the closing quote is ignored.
  function parseQuoted(s) {
    const q = s[0];
    let out = '', i = 1;
    const foldBreak = () => { // at s[i] === '\n'
      out = out.replace(/[ \t]+$/, '');
      let blanks = 0;
      i++;
      for (;;) {
        let j = i;
        while (j < s.length && (s[j] === ' ' || s[j] === '\t')) j++;
        if (s[j] === '\n') { blanks++; i = j + 1; continue; }
        i = j; break;
      }
      out += blanks ? '\n'.repeat(blanks) : ' ';
    };
    while (i < s.length) {
      const ch = s[i];
      if (q === "'") {
        if (ch === "'") { if (s[i + 1] === "'") { out += "'"; i += 2; continue; } break; }
        if (ch === '\n') { foldBreak(); continue; }
        out += ch; i++; continue;
      }
      if (ch === '"') break;
      if (ch === '\n') { foldBreak(); continue; }
      if (ch === '\\') {
        const c = s[i + 1];
        if (c === '\n') { i += 2; while (s[i] === ' ' || s[i] === '\t') i++; continue; }
        if (c === 'x' || c === 'u' || c === 'U') {
          const len = c === 'x' ? 2 : c === 'u' ? 4 : 8;
          const hex = s.slice(i + 2, i + 2 + len);
          if (/^[0-9a-fA-F]+$/.test(hex) && hex.length === len) { out += String.fromCodePoint(parseInt(hex, 16)); i += 2 + len; continue; }
        }
        if (c in YAML_ESC) { out += YAML_ESC[c]; i += 2; continue; }
        out += c === undefined ? '' : c; i += 2; continue;
      }
      out += ch; i++;
    }
    return out;
  }

  function plainScalar(s) {
    s = s.replace(/(^|\s)#.*$/, '').trim();
    if (s === '' || s === '~' || /^(null|Null|NULL)$/.test(s)) return null;
    if (/^(true|True|TRUE)$/.test(s)) return true;
    if (/^(false|False|FALSE)$/.test(s)) return false;
    if (/^[-+]?\d+$/.test(s) && Number.isSafeInteger(Number(s))) return Number(s);
    if (/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
    return s;
  }

  function scalarToken(t) {
    t = t.trim();
    if (t[0] === '"' || t[0] === "'") return parseQuoted(t);
    return plainScalar(t);
  }

  function splitFlow(inner) {
    const parts = [];
    let depth = 0, cur = '', q = null;
    for (let i = 0; i < inner.length; i++) {
      const c = inner[i];
      if (q) { cur += c; if (c === '\\' && q === '"') { cur += inner[++i] || ''; continue; } if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; cur += c; continue; }
      if (c === '[' || c === '{') depth++;
      if (c === ']' || c === '}') depth--;
      if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
      cur += c;
    }
    if (cur.trim()) parts.push(cur);
    return parts.map((x) => x.trim()).filter((x) => x !== '');
  }

  function parseFlow(text) {
    const t = text.trim();
    const open = t[0], close = open === '[' ? ']' : '}';
    const endIdx = t.lastIndexOf(close);
    const inner = t.slice(1, endIdx < 0 ? t.length : endIdx).replace(/\n/g, ' ');
    const parts = splitFlow(inner);
    if (open === '[') return parts.map((x) => (x[0] === '[' || x[0] === '{' ? parseFlow(x) : scalarToken(x)));
    const obj = {};
    for (const p of parts) {
      const m = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:]+?)\s*:\s*(.*)$/.exec(p);
      if (m) obj[unquoteKey(m[1])] = m[2][0] === '[' || m[2][0] === '{' ? parseFlow(m[2]) : scalarToken(m[2]);
      else obj[p] = null;
    }
    return obj;
  }

  function foldLines(lines) { // YAML folding for `>` content (already dedented)
    let out = '', first = true, pending = 0, prevMore = false;
    for (const line of lines) {
      if (line.trim() === '' && !/^[ \t]/.test(line)) { pending++; continue; }
      if (line.trim() === '') { pending++; continue; }
      const more = /^[ \t]/.test(line);
      if (first) { out = '\n'.repeat(pending) + line; first = false; }
      else if (pending) out += '\n'.repeat(pending + (prevMore || more ? 1 : 0)) + line;
      else out += (prevMore || more ? '\n' : ' ') + line;
      pending = 0; prevMore = more;
    }
    return out;
  }

  function parseBlockScalar(header, rest) {
    const m = /^([|>])([+-]?)(\d?)([+-]?)/.exec(header);
    const literal = m[1] === '|', chomp = m[2] || m[4];
    let indent = 0;
    const firstNB = rest.find((l) => l.trim() !== '');
    if (firstNB !== undefined) indent = firstNB.length - firstNB.replace(/^ +/, '').length;
    const content = rest.map((l) => (l.trim() === '' ? (l.length > indent ? l.slice(indent) : '') : l.slice(Math.min(indent, l.length - l.replace(/^ +/, '').length))));
    let last = content.length - 1;
    while (last >= 0 && content[last].trim() === '') last--;
    const trailing = content.length - 1 - last;
    const body = content.slice(0, last + 1);
    if (!body.length) return chomp === '+' ? '\n'.repeat(trailing) : '';
    const text = literal ? body.join('\n') : foldLines(body);
    if (chomp === '-') return text;
    if (chomp === '+') return text + '\n' + '\n'.repeat(trailing);
    return text + '\n';
  }

  function indentOf(l) { return l.length - l.replace(/^[ \t]+/, '').length; }

  function parseBlockSeq(lines) {
    const items = [];
    const first = lines.find((l) => l.trim() && !/^\s*#/.test(l));
    const ind = indentOf(first);
    let cur = null;
    for (const l of lines) {
      if (!l.trim() || (/^\s*#/.test(l) && indentOf(l) <= ind)) { if (cur) cur.rest.push(l); continue; }
      const m = /^(\s*)-(?:[ \t]+(.*)|[ \t]*)$/.exec(l);
      if (m && m[1].length === ind) { cur = { first: (m[2] || '').replace(/\s+$/, ''), rest: [] }; items.push(cur); continue; }
      if (cur) cur.rest.push(l);
    }
    return items.map((it) => parseValue(it.first, trimTrailingBlank(it.rest)));
  }

  function parseBlockMap(lines) {
    const obj = {};
    const first = lines.find((l) => l.trim() && !/^\s*#/.test(l));
    const ind = indentOf(first);
    let cur = null;
    for (const l of lines) {
      if (!l.trim()) { if (cur) cur.rest.push(l); continue; }
      if (indentOf(l) === ind && /^\s*#/.test(l)) continue;
      if (indentOf(l) === ind) {
        const m = KEY_RE.exec(l.slice(ind));
        if (m) { cur = { key: unquoteKey(m[1]), first: (m[2] || '').replace(/\s+$/, ''), rest: [] }; obj[cur.key] = cur; continue; }
      }
      if (cur) cur.rest.push(l);
    }
    for (const k of Object.keys(obj)) obj[k] = parseValue(obj[k].first, trimTrailingBlank(obj[k].rest));
    return obj;
  }

  function trimTrailingBlank(lines) {
    let e = lines.length;
    while (e > 0 && lines[e - 1].trim() === '') e--;
    return lines.slice(0, e);
  }

  function parseValue(first, rest) {
    const restNB = trimTrailingBlank(rest);
    if (/^[|>]([+-]?\d?[+-]?)(\s+#.*)?$/.test(first)) return parseBlockScalar(first, rest);
    const joined = () => first + (restNB.length ? '\n' + restNB.join('\n') : '');
    if (first[0] === '"' || first[0] === "'") return parseQuoted(joined());
    if (first[0] === '[' || first[0] === '{') return parseFlow(joined());
    if (first === '' || first[0] === '#') {
      const items = restNB.filter((l) => l.trim() && !/^\s*#/.test(l));
      if (!items.length) return null;
      if (/^\s*-([ \t]|$)/.test(items[0])) return parseBlockSeq(restNB);
      const t = items[0].trim();
      if (KEY_RE.test(t)) return parseBlockMap(restNB);
      return plainScalar(foldLines(items.map((l) => l.trim())));
    }
    if (!restNB.length) return plainScalar(first);
    const all = [first.replace(/(^|\s)#.*$/, '')].concat(restNB.map((l) => l.trim()));
    return plainScalar(foldLines(all));
  }

  function parseFrontmatter(text) {
    text = normText(text);
    const res = { data: {}, raw: {}, body: text, order: [] };
    const lines = text.split('\n');
    if (!/^---[ \t]*$/.test(lines[0])) return res;
    let end = -1;
    for (let i = 1; i < lines.length; i++) if (/^(---|\.\.\.)[ \t]*$/.test(lines[i])) { end = i; break; }
    if (end < 0) return res;
    res.body = lines.slice(end + 1).join('\n');
    const groups = [];
    let cur = null;
    for (const line of lines.slice(1, end)) {
      if (cur && cur.first === '' && /^-([ \t]|$)/.test(line)) { cur.rest.push(line); continue; }
      if (/^#/.test(line)) continue;
      const m = /^\S/.test(line) ? KEY_RE.exec(line) : null;
      if (m) { cur = { key: unquoteKey(m[1]), first: (m[2] || '').replace(/\s+$/, ''), rest: [] }; groups.push(cur); continue; }
      if (cur && (line.trim() === '' || /^[ \t]/.test(line))) cur.rest.push(line);
    }
    for (const g of groups) {
      const restNB = trimTrailingBlank(g.rest);
      if (!(g.key in res.data)) res.order.push(g.key);
      res.raw[g.key] = g.first + (restNB.length ? '\n' + restNB.join('\n') : '');
      try { res.data[g.key] = parseValue(g.first, g.rest); } catch (e) { res.data[g.key] = res.raw[g.key]; }
    }
    return res;
  }

  // ───────────────────────────── frontmatter: emitter ─────────────────────────────
  function needsQuote(s) {
    return s === '' || /^\s|\s$/.test(s) || /[\x00-\x1f\x7f\u0085\u2028\u2029\ufeff]/.test(s) || /[:#]/.test(s) ||
      /^[-?:,[\]{}#&*!|>'"%@`]/.test(s) || /^(true|false|yes|no|on|off|null|y|n|~)$/i.test(s) ||
      /^[-+]?(\d[\d_]*(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s) || /^[-+]?\.(inf|nan)$/i.test(s) || /^0[xo]/i.test(s);
  }
  function emitScalar(v) {
    if (typeof v === 'boolean' || typeof v === 'number') return String(v);
    const s = v == null ? '' : String(v);
    return needsQuote(s) ? JSON.stringify(s) : s;
  }
  function emitKey(k) { return /^[A-Za-z0-9_][\w.\-/]*$/.test(k) ? k : JSON.stringify(k); }

  function emitFrontmatter(entries) {
    const out = ['---'];
    for (const [k, v] of entries || []) {
      if (v === undefined || v === null) continue;
      const key = emitKey(k);
      if (typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, '$raw')) {
        const r = String(v.$raw == null ? '' : v.$raw);
        out.push(key + ':' + (r === '' || r[0] === '\n' ? r : ' ' + r));
      } else if (Array.isArray(v)) {
        if (!v.length) out.push(key + ': []');
        else { out.push(key + ':'); for (const it of v) out.push('  - ' + emitScalar(it)); }
      } else if (typeof v === 'object') {
        const ks = Object.keys(v);
        if (!ks.length) out.push(key + ': {}');
        else { out.push(key + ':'); for (const kk of ks) out.push('  ' + emitKey(kk) + ': ' + JSON.stringify(v[kk] == null ? '' : String(v[kk]))); }
      } else out.push(key + ': ' + emitScalar(v));
    }
    out.push('---');
    return out.join('\n') + '\n';
  }

  // ───────────────────────────── generated block ─────────────────────────────
  function refOf(p, node) {
    return isNamed(node) && p.project && p.project.namespaceRefs ? `${p.project.pluginName}:${node.name}` : node.name;
  }
  function cleanCond(c) { return String(c == null ? '' : c).replace(/\s+/g, ' ').trim().replace(/\.+$/, '').trim(); }
  function cond(c, connective) {
    c = cleanCond(c);
    if (!c) return '';
    return CONNECTIVES.test(c) ? ' ' + c : ' ' + connective + ' ' + c;
  }
  const capitalize = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  const edgeCmp = (ix) => (a, b) => ((a.order || 0) - (b.order || 0)) ||
    cmpStr((ix.byId.get(a.to) || {}).name || '', (ix.byId.get(b.to) || {}).name || '') || cmpStr(a.id || '', b.id || '');

  function validOut(p, ix, node, kind) {
    return ix.out(node.id).filter((e) => e.kind === kind && ix.byId.has(e.to) && allowedKinds(node, ix.byId.get(e.to)).includes(kind)).sort(edgeCmp(ix));
  }

  function parallelLine(p, ix, e, P) {
    const workers = validOut(p, ix, P, 'WORKER');
    const agentEdge = workers.find((w) => ix.byId.get(w.to).type === 'agent');
    const steps = workers.filter((w) => isSkillLike(ix.byId.get(w.to))).map((w) => '`' + refOf(p, ix.byId.get(w.to)) + '`');
    const worker = agentEdge ? '`' + refOf(p, ix.byId.get(agentEdge.to)) + '` subagent' : 'subagent';
    const c = capitalize(cleanCond(e.condition));
    const max = P.maxConcurrent == null || P.maxConcurrent === '' ? 5 : P.maxConcurrent;
    const action = cleanCond(P.joinAction);
    let join;
    if (P.join === 'first') join = 'Use the first successful result and stop waiting for the rest' + (action ? ', then ' + action : '');
    else if (P.join === 'none') join = 'Do not wait for the results';
    else join = 'Wait for all subagents to finish' + (action ? ', then ' + action : '');
    const per = String(P.per || '').replace(/\s+/g, ' ').trim() || 'item';
    return `**PARALLEL:** ${c ? c + ', f' : 'F'}or each ${per}, launch one ${worker} (at most ${max} at a time; issue the Agent calls together in a single message). ` +
      `Each subagent applies ${steps.length ? steps.join(', then ') : 'the instructions above'}. ${join}.` +
      (cleanCond(P.resultSchema) ? ` Each subagent returns: ${cleanCond(P.resultSchema)}.` : '') +
      (cleanCond(P.failurePolicy) ? ` On failure: ${cleanCond(P.failurePolicy)}.` : '');
  }

  // RETURN FORMAT lines for a node that is a WORKER target of parallel nodes with a resultSchema.
  function returnLines(p, ix, node) {
    const seen = new Set(), out = [];
    for (const w of ix.inc(node.id)) {
      const P = ix.byId.get(w.from);
      if (w.kind !== 'WORKER' || !P || P.type !== 'parallel' || !allowedKinds(P, node).includes('WORKER')) continue;
      const schema = cleanCond(P.resultSchema);
      if (!schema) continue;
      for (const e of ix.inc(P.id)) {
        const parent = ix.byId.get(e.from);
        if (e.kind !== 'PARALLEL' || !parent || !allowedKinds(parent, P).includes('PARALLEL')) continue;
        const line = `**RETURN FORMAT:** When run as a parallel worker of \`${refOf(p, parent)}\`, return: ${schema}.`;
        if (!seen.has(line)) { seen.add(line); out.push(line); }
      }
    }
    return out.sort(cmpStr);
  }

  function lineFor(p, ix, kind, e, t) {
    const R = '`' + refOf(p, t) + '`';
    switch (kind) {
      case 'REQUIRED': { const c = cond(e.condition, 'to'); return `**REQUIRED SUB-SKILL:** Use ${R}${c || ' as part of this workflow'}.`; }
      case 'OPTIONAL': { const c = cond(e.condition, 'when'); return `**OPTIONAL SUB-SKILL:** Use ${R}${c || ' when it is relevant'}.`; }
      case 'DELEGATE': return `**DELEGATE:** Hand off to the ${R} subagent${cond(e.condition, 'to')}.`;
      case 'TOOL': {
        const srv = t.server || t.name;
        const tools = e.tool ? [e.tool] : (Array.isArray(t.tools) ? t.tools.filter(Boolean) : []);
        const list = tools.length ? tools.map((x) => '`' + srv + ':' + x + '`').join(', ') : 'the `' + srv + '` MCP server';
        return `**TOOL:** Use ${list}${cond(e.condition, 'to')}.`;
      }
      case 'NEXT': { const c = cleanCond(e.condition); return `**NEXT:** When this skill is complete, continue with ${R}${c ? ' (' + c + ')' : ''}.`; }
      case 'PARALLEL': return parallelLine(p, ix, e, t);
    }
    return null;
  }

  function linesP(p, ix, node) {
    if (!isNamed(node)) return [];
    const lines = [];
    for (const kind of LINE_KINDS) for (const e of validOut(p, ix, node, kind)) {
      const l = lineFor(p, ix, kind, e, ix.byId.get(e.to));
      if (l) lines.push(l);
    }
    return lines.concat(returnLines(p, ix, node));
  }
  function generateLines(project, nodeId) {
    const ix = index(project);
    return linesP(project, ix, ix.byId.get(nodeId));
  }
  function blockFromLines(lines) { return lines.length ? [BEGIN, HEADING].concat(lines, [END]).join('\n') : ''; }
  function generateBlock(project, nodeId) { return blockFromLines(generateLines(project, nodeId)); }

  function findBlock(body) {
    const beginRe = /<!-- skillgraph:begin\b[^\n]*?-->/g;
    const m0 = beginRe.exec(body);
    if (!m0) return null;
    const endIdx = body.indexOf(END, m0.index);
    if (endIdx < 0) return null;
    let last = m0, m;
    while ((m = beginRe.exec(body)) && m.index < endIdx) last = m;
    return { start: last.index, end: endIdx + END.length, inner: body.slice(last.index + last[0].length, endIdx) };
  }

  function joinAround(before, after, original) {
    const b = before.replace(/\s+$/, ''), a = after.replace(/^\s+/, '');
    let res = b && a ? b + '\n\n' + a : b + a;
    if (res && /\n$/.test(original) && !/\n$/.test(res)) res += '\n';
    return res;
  }

  function applyBlock(body, block) {
    body = normText(body);
    block = block || '';
    const r = findBlock(body);
    if (r) return block ? body.slice(0, r.start) + block + body.slice(r.end) : joinAround(body.slice(0, r.start), body.slice(r.end), body);
    if (!block) return body;
    if (!body.trim()) return block + '\n';
    const lines = body.split('\n');
    let i = 0;
    const blank = (j) => lines[j].trim() === '';
    while (i < lines.length && blank(i)) i++;
    if (i < lines.length && /^#/.test(lines[i])) { i++; while (i < lines.length && blank(i)) i++; }
    while (i < lines.length && !blank(i)) i++;
    const before = lines.slice(0, i).join('\n').replace(/\s+$/, '');
    const after = lines.slice(i).join('\n').replace(/^(?:[ \t]*\n)+/, '');
    return before + '\n\n' + block + (after.trim() ? '\n\n' + after : '\n');
  }
  function stripBlock(body) { return applyBlock(body, ''); }

  // ───────────────────────────── resources block (attachments) ─────────────────────────────
  function inferKind(path) {
    const s = String(path || '').replace(/\\/g, '/').replace(/^\.\//, '');
    for (const [pre, k] of KIND_FOLDERS) if (s.startsWith(pre)) return k;
    if (/\.(r|py|sql|sh|ps1)$/i.test(s)) return 'script';
    if (/\.md$/i.test(s)) return 'reference';
    return 'asset';
  }
  const libItem = (p, id) => (id ? (p.library || []).find((l) => l.id === id) || null : null);
  // Effective view of an attachment: library content/defaults resolved, kind inferred when unset.
  function fileView(p, f) {
    const lib = libItem(p, f.libraryId);
    const path = String(f.path || (lib && lib.path) || '');
    const content = lib ? String(lib.content == null ? '' : lib.content) : String(f.content == null ? '' : f.content);
    const kind = FILE_KINDS.includes(f.kind) ? f.kind : lib && FILE_KINDS.includes(lib.kind) ? lib.kind : inferKind(path);
    const whenToLoad = cleanCond(f.whenToLoad) ? String(f.whenToLoad) : lib ? String(lib.whenToLoad || '') : '';
    const vars = Object.assign({}, (lib && lib.vars) || {});
    for (const [k, v] of Object.entries(f.vars || {})) if (cleanCond(v) || !(k in vars)) vars[k] = v == null ? '' : String(v);
    return { path, content, kind, whenToLoad, vars, lib, file: f };
  }
  function fileViews(p, node) {
    const seen = new Set(), out = [];
    for (const f of (node && node.files) || []) {
      const v = fileView(p, f), rel = safeRelPath(v.path);
      if (!rel || seen.has(rel)) continue;
      seen.add(rel); v.path = rel; out.push(v);
    }
    return out;
  }
  const RES_ORDER = ['script', 'pattern', 'template', 'reference', 'example', 'asset'];
  function resourceLine(v) {
    const P = '`' + v.path + '`', w = v.whenToLoad;
    switch (v.kind) {
      case 'script': return `**RUN:** ${P}${cond(w, 'to')}.`;
      case 'pattern': return `**PATTERN:** Follow ${P}${cond(w, 'when')}.`;
      case 'template': {
        const vs = Object.entries(v.vars || {}).map(([k, d]) => '`{{' + k + '}}`' + (cleanCond(d) ? ' (' + cleanCond(d) + ')' : ''));
        return `**TEMPLATE:** Fill ${P}${cond(w, 'to')}.` + (vs.length ? ` Placeholders: ${vs.join(', ')}.` : '');
      }
      case 'reference': return `**READ:** ${P}${cond(w, 'when')}.`;
      case 'example': return `**EXAMPLE:** Match the input/output in ${P}${cond(w, 'when')}.`;
      case 'asset': return `**ASSET:** ${P}${cond(w, 'for')}.`;
    }
    return null;
  }
  function resourceLinesP(p, node) {
    if (!isSkillLike(node)) return [];
    const vs = fileViews(p, node).filter((v) => v.kind !== 'test')
      .sort((a, b) => RES_ORDER.indexOf(a.kind) - RES_ORDER.indexOf(b.kind) || cmpStr(a.path, b.path));
    const lines = vs.map(resourceLine);
    let lastRun = -1;
    vs.forEach((v, i) => { if (v.kind === 'script') lastRun = i; });
    if (lastRun >= 0) lines[lastRun] += RUN_SUFFIX;
    return lines;
  }
  function resourceLines(project, nodeId) { const p = normalizeProject(project); return resourceLinesP(p, index(p).byId.get(nodeId)); }
  function resBlockFromLines(lines) { return lines.length ? [RES_BEGIN, RES_HEADING].concat(lines, [RES_END]).join('\n') : ''; }
  function resourcesBlock(project, nodeId) { return resBlockFromLines(resourceLines(project, nodeId)); }
  function findRes(body) {
    const i = body.indexOf('<!-- skillgraph:resources v1');
    if (i < 0) return null;
    const lineEnd = body.indexOf('-->', i);
    const endIdx = body.indexOf(RES_END, i);
    if (lineEnd < 0 || endIdx < 0) return null;
    return { start: i, end: endIdx + RES_END.length, inner: body.slice(lineEnd + 3, endIdx) };
  }
  function insertAt(body, pos, block) {
    const before = body.slice(0, pos).replace(/\s+$/, ''), after = body.slice(pos).replace(/^\s+/, '');
    return (before ? before + '\n\n' : '') + block + (after ? '\n\n' + after : '\n');
  }
  // Insert a generated block whose markers are absent. key: schema key of the block.
  function insertGenerated(body, block, type, key) {
    if (!body.trim()) return block + '\n';
    if (isStructured(body, type)) {
      const sch = schemaKeys(type);
      let idx = sch.indexOf(key);
      if (idx < 0) idx = sch.indexOf('resources') >= 0 ? sch.indexOf('resources') - 0.5 : sch.length;
      const next = parseSections(body, type).find((s) => s.key && s.key !== 'purpose' && sch.indexOf(s.key) > idx);
      return next ? insertAt(body, next.start, block) : insertAt(body, body.length, block);
    }
    return null;
  }
  // Place both generated blocks (edge contract + resources) into a body.
  function placeBlocks(body, eb, rb, type) {
    body = normText(body);
    if (findBlock(body) || !eb) body = applyBlock(body, eb);
    else {
      const r = findRes(body);
      body = insertGenerated(body, eb, type, edgeKeyOf(type)) || (r ? insertAt(body, r.start, eb) : applyBlock(body, eb));
    }
    const r = findRes(body);
    if (r) body = rb ? body.slice(0, r.start) + rb + body.slice(r.end) : joinAround(body.slice(0, r.start), body.slice(r.end), body);
    else if (rb) {
      const e = findBlock(body);
      if (e) body = insertAt(body, e.end, rb);
      else {
        const ins = insertGenerated(body, rb, type, 'resources');
        body = ins || applyBlock(body, rb);
      }
    }
    return body;
  }

  // ───────────────────────────── compile ─────────────────────────────
  function effTarget(p, node) {
    const t = node.target || (p.project && p.project.defaultTarget) || 'portable';
    return t === 'claude-code' ? 'claude-code' : 'portable';
  }
  function mergedDescription(p, node) {
    const d = node.description || '';
    return effTarget(p, node) === 'portable' && node.whenToUse ? d + ' Use when: ' + node.whenToUse : d;
  }
  function compiledBody(p, ix, node) {
    // An imported skill whose file had no resources block gets none while its attachments stay as imported.
    const rl = resourceLinesP(p, node);
    const keep = Array.isArray(node.srcNoRes) && JSON.stringify(rl) === JSON.stringify(node.srcNoRes);
    return placeBlocks(node.body || '', blockFromLines(linesP(p, ix, node)), keep ? '' : resBlockFromLines(rl), node.type);
  }
  function finishText(fm, body) {
    const b = stripLeadingBlank(body).replace(/\s+$/, '');
    return fm + (b ? '\n' + b + '\n' : '');
  }
  function forkEdgeOf(p, ix, node) { return validOut(p, ix, node, 'FORK')[0] || null; }

  function skillFrontmatter(p, ix, node) {
    const cc = effTarget(p, node) === 'claude-code';
    const o = node.cc || defaultCC();
    const entries = [['name', node.name], ['description', mergedDescription(p, node)]];
    if (cc && node.whenToUse) entries.push(['when_to_use', node.whenToUse]);
    if (node.license) entries.push(['license', node.license]);
    if (cc) {
      if (o.userInvocable === false) entries.push(['user-invocable', false]);
      if (o.disableModelInvocation === true) entries.push(['disable-model-invocation', true]);
      const fork = forkEdgeOf(p, ix, node);
      if (fork) {
        entries.push(['context', 'fork'], ['agent', refOf(p, ix.byId.get(fork.to))]);
        if (o.background === true || o.background === false) entries.push(['background', o.background]);
      }
      if (o.model) entries.push(['model', o.model]);
      if (o.effort) entries.push(['effort', o.effort]);
      if (o.allowedTools) entries.push(['allowed-tools', o.allowedTools]);
    }
    const emitted = new Set(entries.map((e) => e[0]).concat(['metadata']));
    for (const [k, raw] of Object.entries(node.extraFrontmatter || {})) {
      if (emitted.has(k) || (!cc && !PORTABLE_KEYS.has(k))) continue;
      entries.push([k, { $raw: raw }]);
      emitted.add(k);
    }
    const md = {};
    for (const [k, v] of Object.entries(node.metadata || {})) if (!/^skillgraph-/.test(k)) md[k] = v == null ? '' : String(v);
    const src = node.srcFront && node.srcFront.raw ? node.srcFront : null;
    if (!src || src.tracked || p.project.writeTrackingMetadata === true) {
      md['skillgraph-type'] = node.type;
      md['skillgraph-tier'] = String(node.tier == null ? DEFAULT_TIER[node.type] : node.tier);
      md['skillgraph-status'] = node.status || 'draft';
      md['skillgraph-id'] = node.id;
    }
    if (Object.keys(md).length || (src && 'metadata' in src.raw)) entries.push(['metadata', md]);
    return src ? keepSourceFront(entries, src) : entries;
  }

  // Imported files keep their own key order and spelling: a key whose value did not change is
  // written back exactly as it was read, so an untouched file compiles to the same bytes.
  function sameFrontValue(raw, k, v) {
    let pv;
    try { pv = parseFrontmatter('---\nk:' + (raw === '' || raw[0] === '\n' ? raw : ' ' + raw) + '\n---\n').data.k; } catch (e) { return false; }
    const norm = (x) => (x && typeof x === 'object' && !Array.isArray(x))
      ? JSON.stringify(Object.keys(x).map((kk) => [kk, x[kk] == null ? '' : typeof x[kk] === 'object' ? JSON.stringify(x[kk]) : String(x[kk])]))
      : Array.isArray(x) ? JSON.stringify(x.map(String)) : String(x == null ? '' : x);
    return norm(pv) === norm(v);
  }
  function keepSourceFront(entries, src) {
    const out = entries.map(([k, v]) => {
      if (!(k in src.raw) || (v && typeof v === 'object' && !Array.isArray(v) && '$raw' in v)) return [k, v];
      return sameFrontValue(src.raw[k], k, v) ? [k, { $raw: src.raw[k] }] : [k, v];
    });
    const pos = (k) => { const i = src.order.indexOf(k); return i < 0 ? Infinity : i; };
    return out.map((e, i) => [e, i]).sort((a, b) => (pos(a[0][0]) - pos(b[0][0])) || (a[1] - b[1])).map((x) => x[0]);
  }

  function agentFrontmatter(p, ix, node) {
    const entries = [['name', node.name], ['description', node.description || '']];
    const tools = Array.isArray(node.tools) ? node.tools.join(', ') : node.tools;
    if (tools) entries.push(['tools', tools]);
    if (node.model) entries.push(['model', node.model]);
    const pre = validOut(p, ix, node, 'PRELOAD').map((e) => refOf(p, ix.byId.get(e.to)));
    if (pre.length) entries.push(['skills', pre]);
    const servers = [];
    for (const e of validOut(p, ix, node, 'TOOL')) { const c = ix.byId.get(e.to); const s = c.server || c.name; if (s && !servers.includes(s)) servers.push(s); }
    if (servers.length) entries.push(['mcpServers', servers]);
    const emitted = new Set(entries.map((e) => e[0]).concat(['skills', 'mcpServers']));
    for (const [k, raw] of Object.entries(node.extraFrontmatter || {})) if (!emitted.has(k)) { entries.push([k, { $raw: raw }]); emitted.add(k); }
    return entries;
  }

  function compileNodeP(p, ix, node) {
    if (isSkillLike(node)) {
      const text = finishText(emitFrontmatter(skillFrontmatter(p, ix, node)), compiledBody(p, ix, node));
      return { path: `skills/${node.name}/SKILL.md`, text: node.srcNoEol === true ? text.replace(/\n$/, '') : text };
    }
    if (node && node.type === 'agent') return { path: `agents/${node.name}.md`, text: finishText(emitFrontmatter(agentFrontmatter(p, ix, node)), compiledBody(p, ix, node)) };
    return null;
  }
  function compileNode(project, nodeId) {
    const p = normalizeProject(project);
    const ix = index(p);
    return compileNodeP(p, ix, ix.byId.get(nodeId));
  }

  const safeRelPath = (path) => {
    const s = String(path || '').replace(/\\/g, '/').replace(/^\.\//, '');
    return s && !s.startsWith('/') && !/^[A-Za-z]:/.test(s) && !s.split('/').some((x) => x === '..' || x === '') && s !== 'SKILL.md' ? s : null;
  };

  function mcpEntry(c) {
    const extra = clone(c.mcpExtra) || {};
    if (c.command) return Object.assign({ command: c.command, args: (c.args || []).map(String) }, extra);
    return Object.assign({ type: 'http', url: c.url }, extra);
  }

  function compileProject(project) {
    const p = normalizeProject(project);
    const ix = index(p);
    const out = {};
    out['.claude-plugin/plugin.json'] = JSON.stringify({ name: p.project.pluginName, version: p.project.version, description: p.project.description }, null, 2) + '\n';
    for (const n of p.nodes) {
      const r = compileNodeP(p, ix, n);
      if (!r) continue;
      out[r.path] = r.text;
      if (isSkillLike(n)) {
        for (const v of fileViews(p, n)) out[`skills/${n.name}/${v.path}`] = v.content;
        if ((n.evals || []).length) out[`skills/${n.name}/evals/evals.json`] = evalsJson(n);
      }
    }
    const servers = {};
    for (const c of p.nodes.filter((n) => n.type === 'connector' && n.server && (n.command || n.url)).sort((a, b) => cmpStr(a.server, b.server)))
      if (!(c.server in servers)) servers[c.server] = mcpEntry(c);
    if (Object.keys(servers).length) out['.mcp.json'] = JSON.stringify({ mcpServers: servers }, null, 2) + '\n';
    const hj = hooksJson(p);
    if (hj) out['hooks/hooks.json'] = hj;
    out['skillgraph.json'] = JSON.stringify(p, null, 2) + '\n';
    out['skillgraph.canvas'] = JSON.stringify(canvasP(p, ix), null, 2) + '\n';
    return out;
  }

  // hooks/hooks.json: {"hooks":{Event:[{matcher?, hooks:[{type:'command', command, timeout?}]}]}}. Events and matcher
  // groups appear in node order; each hook node with a command is one entry. Unknown entry keys travel in hookExtra.
  function hookEntry(n) {
    const o = Object.assign({ type: 'command', command: String(n.command || '') }, n.hookExtra || {});
    const t = Number(n.timeout);
    if (Number.isFinite(t) && t > 0) o.timeout = t;
    return o;
  }
  function hooksJson(p) {
    const ev = {};
    for (const n of p.nodes) {
      if (n.type !== 'hook' || !String(n.command || '').trim() || !n.event) continue;
      const list = ev[n.event] || (ev[n.event] = []);
      const m = String(n.matcher || '');
      let g = list.find((x) => (x.matcher || '') === m);
      if (!g) { g = m ? { matcher: m, hooks: [] } : { hooks: [] }; list.push(g); }
      g.hooks.push(hookEntry(n));
    }
    return Object.keys(ev).length ? JSON.stringify({ hooks: ev }, null, 2) + '\n' : '';
  }
  function hookNodesFrom(text, warnings) {
    const out = [];
    let j; try { j = JSON.parse(text); } catch (e) { warnings.push('hooks/hooks.json could not be parsed: ' + e.message); return out; }
    for (const [event, groups] of Object.entries((j && j.hooks) || {})) {
      for (const g of Array.isArray(groups) ? groups : []) for (const hk of (g && Array.isArray(g.hooks) ? g.hooks : [])) {
        if (!hk || typeof hk !== 'object') continue;
        const extra = {}; for (const k of Object.keys(hk)) if (!['type', 'command', 'timeout'].includes(k) && !(k === 'type' && hk.type === 'command')) extra[k] = hk[k];
        if (hk.type && hk.type !== 'command') extra.type = hk.type;
        out.push(newNode('hook', { name: slugify(event + '-' + (g.matcher || 'all')) || 'hook', event, matcher: g.matcher ? String(g.matcher) : '',
          command: String(hk.command || ''), timeout: Number(hk.timeout) > 0 ? Number(hk.timeout) : 0, hookExtra: extra }));
      }
    }
    return out;
  }

  // ───────────────────────────── JSON Canvas 1.0 ─────────────────────────────
  function canvasP(p, ix) {
    const nodes = [], edges = [];
    for (const n of p.nodes) {
      const base = { id: n.id, x: Math.round(n.x || 0), y: Math.round(n.y || 0), width: 240, height: 80, color: (TYPE_STYLE[n.type] || {}).color };
      if (isSkillLike(n)) nodes.push(Object.assign({ type: 'file', file: `skills/${n.name}/SKILL.md` }, base));
      else if (n.type === 'agent') nodes.push(Object.assign({ type: 'file', file: `agents/${n.name}.md` }, base));
      else if (n.type === 'connector') {
        const tools = (n.tools || []).length ? '\n' + n.tools.map((t) => '- `' + t + '`').join('\n') : '';
        nodes.push(Object.assign({ type: 'text', text: `**MCP: ${n.server || n.name}**${tools}` }, base));
      } else if (n.type === 'parallel')
        nodes.push(Object.assign({ type: 'text', text: `⇉ **${n.name}**\nper ${n.per || 'item'} · max ${n.maxConcurrent} · join ${n.join}` }, base));
      else if (n.type === 'hook')
        nodes.push(Object.assign({ type: 'text', text: `⚑ **${n.event}${n.matcher ? ' · ' + n.matcher : ''}**\n\`${n.command || ''}\`` }, base));
    }
    for (const e of p.edges) {
      if (!ix.byId.has(e.from) || !ix.byId.has(e.to)) continue;
      const c = cleanCond(e.condition);
      edges.push({ id: e.id, fromNode: e.from, fromSide: 'right', toNode: e.to, toSide: 'left', toEnd: 'arrow',
        color: (KIND_STYLE[e.kind] || {}).color, label: e.kind + (c ? ': ' + c : '') });
    }
    return { nodes, edges };
  }
  function toJsonCanvas(project) { const p = normalizeProject(project); return canvasP(p, index(p)); }

  // ───────────────────────────── import ─────────────────────────────
  const dirOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
  const baseOf = (path) => path.slice(path.lastIndexOf('/') + 1);
  const strVal = (fm, key) => {
    const v = fm.data[key];
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return v.map((x) => (x == null ? '' : String(x))).join(', ');
    if (typeof v === 'number' || typeof v === 'boolean') return (fm.raw[key] || String(v)).trim();
    return String(fm.raw[key] || '');
  };
  const inferType = (name) => (/-router$/.test(name) ? 'router' : /-ref$/.test(name) ? 'ref' : /^meta-/.test(name) ? 'meta' : 'skill');

  // Parse a SKILL.md into node fields. target: 'portable' | 'claude-code' | null (detect).
  function readSkillFile(text, fallbackName, target) {
    const fm = parseFrontmatter(text);
    const d = fm.data;
    const name = strVal(fm, 'name') || fallbackName || 'skill';
    const meta = d.metadata && typeof d.metadata === 'object' && !Array.isArray(d.metadata) ? d.metadata : {};
    const detected = fm.order.some((k) => CC_KEYS.has(k) || !PORTABLE_KEYS.has(k)) ? 'claude-code' : 'portable';
    const tgt = target || detected;
    const cc = tgt === 'claude-code';
    const handled = new Set(['name', 'description', 'metadata', 'license']);
    let description = strVal(fm, 'description'), whenToUse = '';
    if (cc) { whenToUse = strVal(fm, 'when_to_use'); handled.add('when_to_use'); }
    else { const i = description.indexOf(' Use when: '); if (i >= 0) { whenToUse = description.slice(i + 11); description = description.slice(0, i); } }
    const o = defaultCC();
    let forkRef = null;
    if (cc) {
      const ui = d['user-invocable'], dmi = d['disable-model-invocation'];
      if ('user-invocable' in d) { o.userInvocable = !(ui === false || /^false$/i.test(String(ui))); handled.add('user-invocable'); }
      if ('disable-model-invocation' in d) { o.disableModelInvocation = dmi === true || /^true$/i.test(String(dmi)); handled.add('disable-model-invocation'); }
      if (d.context === 'fork' && d.agent) {
        forkRef = strVal(fm, 'agent');
        handled.add('context'); handled.add('agent');
        if (typeof d.background === 'boolean') { o.background = d.background; handled.add('background'); }
      }
      for (const [k, f] of [['model', 'model'], ['effort', 'effort'], ['allowed-tools', 'allowedTools']])
        if (k in d) { o[f] = strVal(fm, k); handled.add(k); }
    }
    const extraFrontmatter = {};
    for (const k of fm.order) if (!handled.has(k)) extraFrontmatter[k] = fm.raw[k];
    let type = SKILL_LIKE.has(meta['skillgraph-type']) ? meta['skillgraph-type'] : inferType(name);
    const tierN = parseInt(meta['skillgraph-tier'], 10);
    const metadata = {};
    for (const [k, v] of Object.entries(meta)) if (!/^skillgraph-/.test(k)) metadata[k] = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return {
      fm, detected, forkRef,
      fields: {
        type, name, description, whenToUse, license: strVal(fm, 'license'), cc: o, extraFrontmatter, metadata,
        tier: Number.isFinite(tierN) ? tierN : DEFAULT_TIER[type],
        status: STATUSES.includes(meta['skillgraph-status']) ? meta['skillgraph-status'] : (Object.keys(meta).length ? 'draft' : 'active'),
        id: typeof meta['skillgraph-id'] === 'string' ? meta['skillgraph-id'] : '',
        body: stripLeadingBlank(fm.body),
        srcFront: fm.order.length ? { order: fm.order.slice(), raw: Object.assign({}, fm.raw), tracked: Object.keys(meta).some((k) => /^skillgraph-/.test(k)) } : null,
      },
    };
  }

  function readAgentFile(text, fallbackName) {
    const fm = parseFrontmatter(text);
    const d = fm.data;
    const isStrList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
    const handled = new Set(['name', 'description', 'tools', 'model']);
    let skills = [], servers = [];
    if (isStrList(d.skills)) { skills = d.skills; handled.add('skills'); }
    if (isStrList(d.mcpServers)) { servers = d.mcpServers; handled.add('mcpServers'); }
    const extraFrontmatter = {};
    for (const k of fm.order) if (!handled.has(k)) extraFrontmatter[k] = fm.raw[k];
    return {
      skills, servers,
      fields: { name: strVal(fm, 'name') || fallbackName, description: strVal(fm, 'description'), tools: strVal(fm, 'tools'),
        model: strVal(fm, 'model'), extraFrontmatter, body: stripLeadingBlank(fm.body) },
    };
  }

  const LINE_RE = {
    REQUIRED: /^\*\*REQUIRED SUB-SKILL:\*\* Use `([^`]+)`(.*)\.$/,
    OPTIONAL: /^\*\*OPTIONAL SUB-SKILL:\*\* Use `([^`]+)`(.*)\.$/,
    DELEGATE: /^\*\*DELEGATE:\*\* Hand off to the `([^`]+)` subagent(.*)\.$/,
    TOOL: /^\*\*TOOL:\*\* Use (?:the `([^`]+)` MCP server|(`[^`]+`(?:, `[^`]+`)*))(.*)\.$/,
    NEXT: /^\*\*NEXT:\*\* When this skill is complete, continue with `([^`]+)`(?: \((.*)\))?\.$/,
    PARALLEL: /^\*\*PARALLEL:\*\* (?:(.+?), f|F)or each (.+?), launch one (?:`([^`]+)` subagent|subagent) \(at most (\d+) at a time; issue the Agent calls together in a single message\)\. Each subagent applies (the instructions above|`[^`]+`(?:, then `[^`]+`)*)\. (Wait for all subagents to finish|Use the first successful result and stop waiting for the rest|Do not wait for the results)(?:, then (.*?))?\.(?: Each subagent returns: (.*?)\.)?(?: On failure: (.*?)\.)?$/,
    RETURN: /^\*\*RETURN FORMAT:\*\* When run as a parallel worker of `([^`]+)`, return: (.*)\.$/,
  };
  // Inverse of cond(): recover the condition from the text after the reference.
  function uncond(rest, connective, emptyForm) {
    const s = String(rest || '').trim();
    if (!s || (emptyForm && s === emptyForm)) return '';
    if (s.startsWith(connective + ' ')) { const r = s.slice(connective.length + 1); if (r && !CONNECTIVES.test(r)) return r; }
    return s;
  }
  function parseLine(line) {
    let m;
    if ((m = LINE_RE.REQUIRED.exec(line))) return { kind: 'REQUIRED', ref: m[1], condition: uncond(m[2], 'to', 'as part of this workflow') };
    if ((m = LINE_RE.OPTIONAL.exec(line))) return { kind: 'OPTIONAL', ref: m[1], condition: uncond(m[2], 'when', 'when it is relevant') };
    if ((m = LINE_RE.DELEGATE.exec(line))) return { kind: 'DELEGATE', ref: m[1], condition: uncond(m[2], 'to') };
    if ((m = LINE_RE.NEXT.exec(line))) return { kind: 'NEXT', ref: m[1], condition: m[2] || '' };
    if ((m = LINE_RE.TOOL.exec(line))) {
      const condition = uncond(m[3], 'to');
      if (m[1]) return { kind: 'TOOL', server: m[1], tools: [], condition };
      const refs = m[2].split(', ').map((x) => x.replace(/^`|`$/g, ''));
      const i = refs[0].indexOf(':');
      const server = i >= 0 ? refs[0].slice(0, i) : refs[0];
      return { kind: 'TOOL', server, tools: refs.map((r) => (r.indexOf(':') >= 0 ? r.slice(r.indexOf(':') + 1) : r)), condition };
    }
    if ((m = LINE_RE.PARALLEL.exec(line))) {
      const join = /^Wait/.test(m[6]) ? 'all' : /^Use/.test(m[6]) ? 'first' : 'none';
      return { kind: 'PARALLEL', condition: m[1] || '', per: m[2], agent: m[3] || '', maxConcurrent: parseInt(m[4], 10),
        steps: m[5] === 'the instructions above' ? [] : m[5].split(', then ').map((x) => x.replace(/^`|`$/g, '')), join, joinAction: m[7] || '',
        resultSchema: m[8] || '', failurePolicy: m[9] || '' };
    }
    if ((m = LINE_RE.RETURN.exec(line))) return { kind: 'RETURN', ref: m[1], resultSchema: m[2] };
    return null;
  }

  // Builds edges for `nodes` from their generated blocks / agent frontmatter / fork refs.
  function linkImported(p, items, warnings, nsState) {
    const byName = { skill: new Map(), agent: new Map() };
    for (const n of p.nodes) {
      if (isSkillLike(n) && !byName.skill.has(n.name)) byName.skill.set(n.name, n);
      if (n.type === 'agent' && !byName.agent.has(n.name)) byName.agent.set(n.name, n);
    }
    const resolve = (ref, kind) => {
      const map = byName[kind];
      if (map.has(ref)) return map.get(ref);
      const i = ref.lastIndexOf(':');
      if (i > 0 && map.has(ref.slice(i + 1))) { if (!nsState.prefix) nsState.prefix = ref.slice(0, i); return map.get(ref.slice(i + 1)); }
      return null;
    };
    const connectorFor = (server, from) => {
      let c = p.nodes.find((n) => n.type === 'connector' && n.server === server);
      if (!c) {
        c = newNode('connector', { name: server, server });
        p.nodes.push(c);
        warnings.push(`${from}: MCP server "${server}" is not in .mcp.json; created a connector without command/url`);
      }
      return c;
    };
    const push = (from, to, kind, props) => {
      if (!allowedKinds(from, to).includes(kind)) { warnings.push(`${from.name}: ${kind} edge to "${to.name}" is not allowed (${from.type} → ${to.type}); skipped`); return; }
      p.edges.push(newEdge(from.id, to.id, kind, props));
    };
    for (const it of items) {
      const n = it.node;
      const blk = findBlock(n.body || '');
      const orders = {};
      const nextOrder = (k) => { orders[k] = (orders[k] || 0) + 1; return orders[k] - 1; };
      if (blk) for (const raw of blk.inner.split('\n')) {
        const line = raw.trim();
        if (!line || line === HEADING) continue;
        const L = parseLine(line);
        if (!L) { warnings.push(`${n.name}: unrecognized line in generated block: ${line.slice(0, 80)}`); continue; }
        if (L.kind === 'RETURN') continue; // derived from the parallel node's resultSchema
        if (L.kind === 'TOOL') {
          const c = connectorFor(L.server, n.name);
          if (L.tools.length > 1) for (const t of L.tools) if (!c.tools.includes(t)) c.tools.push(t);
          push(n, c, 'TOOL', { condition: L.condition, tool: L.tools.length === 1 ? L.tools[0] : '', order: nextOrder('TOOL') });
        } else if (L.kind === 'PARALLEL') {
          const P = newNode('parallel', { name: 'for each ' + L.per, per: L.per, maxConcurrent: L.maxConcurrent, join: L.join, joinAction: L.joinAction,
            resultSchema: L.resultSchema, failurePolicy: L.failurePolicy });
          p.nodes.push(P);
          push(n, P, 'PARALLEL', { condition: L.condition, order: nextOrder('PARALLEL') });
          let wo = 0;
          if (L.agent) {
            const a = resolve(L.agent, 'agent');
            if (a) push(P, a, 'WORKER', { order: wo++ }); else warnings.push(`${n.name}: unknown worker agent "${L.agent}"`);
          }
          for (const s of L.steps) {
            const t = resolve(s, 'skill');
            if (t) push(P, t, 'WORKER', { order: wo++ }); else warnings.push(`${n.name}: unknown worker skill "${s}"`);
          }
        } else {
          const t = resolve(L.ref, L.kind === 'DELEGATE' ? 'agent' : 'skill');
          if (!t) { warnings.push(`${n.name}: unknown ${L.kind === 'DELEGATE' ? 'agent' : 'skill'} "${L.ref}" in ${L.kind} line`); continue; }
          push(n, t, L.kind, { condition: L.condition, order: nextOrder(L.kind) });
        }
      }
      if (n.type === 'agent') {
        (it.skills || []).forEach((s, i) => {
          const t = resolve(s, 'skill');
          if (t) push(n, t, 'PRELOAD', { order: i }); else warnings.push(`${n.name}: unknown preloaded skill "${s}"`);
        });
        for (const s of it.servers || []) {
          const c = connectorFor(s, n.name);
          if (!p.edges.some((e) => e.from === n.id && e.to === c.id && e.kind === 'TOOL')) push(n, c, 'TOOL', { order: nextOrder('TOOL') });
        }
      }
      if (it.forkRef) {
        const a = resolve(it.forkRef, 'agent');
        if (a) push(n, a, 'FORK', {});
        else {
          warnings.push(`${n.name}: fork agent "${it.forkRef}" not found; kept as frontmatter`);
          const fm = it.fm;
          for (const k of ['context', 'agent', 'background']) if (k in fm.raw && !(k in n.extraFrontmatter)) n.extraFrontmatter[k] = fm.raw[k];
          if ('background' in fm.raw) n.cc.background = null;
        }
      }
    }
  }

  // Merge files found in a skill folder into a node loaded from skillgraph.json (keeps kinds, conditions, library links).
  function mergeFiles(p, node, folder, info, warnings, newFile) {
    const byPath = new Map(folder.map((f) => [f.path, f]));
    const out = [], used = new Set();
    let changed = false;
    for (const f of node.files || []) {
      const v = fileView(p, f), ff = byPath.get(safeRelPath(v.path) || v.path);
      if (!ff || used.has(ff.path)) { changed = true; continue; }
      used.add(ff.path);
      let nf = f;
      if (f.libraryId && v.lib) {
        if (v.content !== ff.content) warnings.push(`${node.name}: ${ff.path} differs from library item "${v.lib.name}"; library version kept`);
      } else if (v.content !== ff.content) { changed = true; nf = Object.assign({}, f, { content: ff.content }); }
      const r = info && info[ff.path];
      if (info) {
        const kind = r ? r.kind : 'test';
        if (kind !== v.kind) nf = Object.assign({}, nf, { kind });
        if (r && cleanCond(r.whenToLoad) !== cleanCond(v.whenToLoad)) nf = Object.assign({}, nf, { whenToLoad: r.whenToLoad });
        if (r && JSON.stringify(r.vars) !== JSON.stringify(Object.fromEntries(Object.entries(v.vars).map(([k, d]) => [k, cleanCond(d)])))) nf = Object.assign({}, nf, { vars: clone(r.vars) });
      }
      out.push(nf);
    }
    for (const ff of folder) if (!used.has(ff.path)) { changed = true; out.push(newFile(info, ff)); }
    node.files = out;
    if (changed) warnings.push(`${node.name}: skill files differ from skillgraph.json; files from the folder used`);
  }

  function importFiles(files) {
    const warnings = [];
    const all = new Map();
    for (const k of Object.keys(files || {})) all.set(String(k).replace(/\\/g, '/').replace(/^\.\//, ''), files[k]);
    const paths = [...all.keys()];
    const text = (path) => normText(all.get(path));
    const pick = (re) => paths.filter((x) => re.test(x)).sort((a, b) => a.length - b.length)[0];
    const sgPath = pick(/(^|\/)skillgraph\.json$/);
    const pluginPath = pick(/(^|\/)\.claude-plugin\/plugin\.json$/);
    const mcpPath = pick(/(^|\/)\.mcp\.json$/);
    const hooksPath = pick(/(^|\/)hooks\/hooks\.json$/);
    const special = new Set([sgPath, pluginPath, mcpPath, hooksPath].filter(Boolean).concat(paths.filter((x) => /(^|\/)skillgraph\.canvas$/.test(x))));

    // classify skills / agents / skill files
    const skillPaths = paths.filter((x) => /(^|\/)SKILL\.md$/i.test(x));
    const skillDirs = skillPaths.map(dirOf);
    const underSkill = (x) => skillDirs.some((d) => d && x.startsWith(d + '/'));
    const agentPaths = paths.filter((x) => /(^|\/)agents\/[^/]+\.md$/.test(x) && !underSkill(x));
    const looseMd = skillPaths.length ? [] : paths.filter((x) => !x.includes('/') && /\.md$/i.test(x) && !/^(readme|changelog|license|contributing)\.md$/i.test(x) &&
      !special.has(x) && parseFrontmatter(text(x)).data.name);
    const claimed = new Set([...special, ...skillPaths, ...agentPaths, ...looseMd]);
    const skillEntries = skillPaths.map((sp) => {
      const d = dirOf(sp);
      const sub = paths.filter((x) => x !== sp && (d ? x.startsWith(d + '/') : !claimed.has(x) && !underSkill(x)) &&
        !skillPaths.some((o) => o !== sp && dirOf(o).length > d.length && x.startsWith(dirOf(o) + '/')));
      for (const x of sub) claimed.add(x);
      return { path: sp, dir: d, files: sub.map((x) => ({ path: d ? x.slice(d.length + 1) : x, content: text(x) })) };
    }).concat(looseMd.map((x) => ({ path: x, dir: '', loose: baseOf(x).replace(/\.md$/i, ''), files: [] })));
    const rootPrefix = (pluginPath || sgPath || '').replace(/(\.claude-plugin\/plugin\.json|skillgraph\.json)$/, '').replace(/\/$/, '');

    // project from skillgraph.json if present and valid
    let p = null;
    if (sgPath) {
      try {
        const j = JSON.parse(text(sgPath));
        if (j && j.format === FORMAT && Array.isArray(j.nodes)) p = normalizeProject(j);
        else warnings.push('skillgraph.json has an unknown format; rebuilt the graph from the files');
      } catch (e) { warnings.push('skillgraph.json could not be parsed (' + e.message + '); rebuilt the graph from the files'); }
    }
    const fromJson = !!p;
    if (!p) p = newProject();
    const meta = p.project;

    if (pluginPath) {
      try {
        const pj = JSON.parse(text(pluginPath));
        if (fromJson) {
          for (const [k, f] of [['name', 'pluginName'], ['version', 'version'], ['description', 'description']])
            if (pj[k] != null && String(pj[k]) !== String(meta[f])) { warnings.push(`plugin.json ${k} differs from skillgraph.json; plugin.json used`); meta[f] = String(pj[k]); }
        } else {
          if (pj.name) { meta.pluginName = String(pj.name); meta.name = String(pj.name); }
          if (pj.version != null) meta.version = String(pj.version);
          if (pj.description != null) meta.description = String(pj.description);
        }
      } catch (e) { warnings.push('plugin.json could not be parsed: ' + e.message); }
    } else if (!fromJson && rootPrefix) { meta.pluginName = slugify(baseOf(rootPrefix)) || meta.pluginName; meta.name = meta.pluginName; }

    if (mcpPath) {
      try {
        const servers = (JSON.parse(text(mcpPath)) || {}).mcpServers || {};
        for (const [server, cfg0] of Object.entries(servers)) {
          const cfg = cfg0 || {};
          const extra = {};
          for (const k of Object.keys(cfg)) if (!['command', 'args', 'url'].includes(k) && !(k === 'type' && cfg.type === 'http')) extra[k] = cfg[k];
          const fields = { command: cfg.command ? String(cfg.command) : '', args: Array.isArray(cfg.args) ? cfg.args.map(String) : [], url: cfg.url ? String(cfg.url) : '', mcpExtra: extra };
          const c = p.nodes.find((n) => n.type === 'connector' && n.server === server);
          if (!c) { p.nodes.push(newNode('connector', Object.assign({ name: server, server }, fields))); if (fromJson) warnings.push(`.mcp.json: new server "${server}" added`); }
          else if (JSON.stringify(mcpEntry(c)) !== JSON.stringify(mcpEntry(Object.assign({}, c, fields)))) { Object.assign(c, fields); warnings.push(`.mcp.json: server "${server}" differs from skillgraph.json; .mcp.json used`); }
        }
      } catch (e) { warnings.push('.mcp.json could not be parsed: ' + e.message); }
    }

    if (hooksPath) {
      const cur = hooksJson(p);
      if (normText(cur) !== text(hooksPath)) {
        const fresh = hookNodesFrom(text(hooksPath), warnings);
        const old = p.nodes.filter((n) => n.type === 'hook' && String(n.command || '').trim());
        fresh.forEach((n, i) => { const o = old.at(i); if (o) { n.id = o.id; n.x = o.x; n.y = o.y; n.notes = o.notes; n.name = o.name; } });
        const keepIds = new Set(fresh.map((n) => n.id));
        const dropped = new Set(old.filter((o) => !keepIds.has(o.id)).map((o) => o.id));
        p.nodes = p.nodes.filter((n) => !(n.type === 'hook' && String(n.command || '').trim()));
        p.nodes.push(...fresh);
        if (dropped.size) p.edges = p.edges.filter((e) => !dropped.has(e.from));
        if (fromJson) warnings.push('hooks/hooks.json differs from skillgraph.json; hooks/hooks.json used');
      }
    }

    const ix = index(p);
    const pending = []; // nodes whose edges must be built from text
    const usedIds = new Set(p.nodes.map((n) => n.id));
    const seen = new Set();
    const targets = { portable: 0, 'claude-code': 0 };

    const splitEvals = (se, name, prev) => {
      const ef = se.files.find((f) => f.path === 'evals/evals.json');
      const evals = ef ? parseEvalsJson(ef.content, name, prev) : null;
      return { evals, files: evals ? se.files.filter((f) => f !== ef) : se.files };
    };
    const kindFrom = (info, path) => (info ? (info[path] ? info[path].kind : 'test') : inferKind(path));
    const newFile = (info, f) => {
      if (!info) return { path: f.path, content: f.content };
      const r = info[f.path];
      return { path: f.path, content: f.content, kind: kindFrom(info, f.path), whenToLoad: r ? r.whenToLoad : '', vars: r ? clone(r.vars) : {} };
    };
    for (const se of skillEntries) {
      const t = text(se.path);
      const fallback = se.loose || (se.dir ? baseOf(se.dir) : 'skill');
      let node = null;
      if (fromJson) {
        const probe = readSkillFile(t, fallback, null);
        node = (probe.fields.id && p.nodes.find((n) => n.id === probe.fields.id && isSkillLike(n))) || p.nodes.find((n) => isSkillLike(n) && n.name === probe.fields.name && !seen.has(n.id));
      }
      if (node) {
        seen.add(node.id);
        const cur = compileNodeP(p, ix, node).text;
        const r = readSkillFile(t, fallback, effTarget(p, node));
        if (cur !== t) {
          const f = r.fields;
          if (f.name !== node.name) warnings.push(`${node.name}: renamed to "${f.name}" in SKILL.md`);
          const keepExtra = {};
          if (effTarget(p, node) === 'portable') for (const [k, v] of Object.entries(node.extraFrontmatter || {})) if (!PORTABLE_KEYS.has(k)) keepExtra[k] = v;
          Object.assign(node, { name: f.name, description: f.description, whenToUse: f.whenToUse, license: f.license, body: f.body,
            extraFrontmatter: Object.assign(keepExtra, f.extraFrontmatter), metadata: f.metadata, srcFront: f.srcFront });
          if (SKILL_LIKE.has(f.type)) node.type = f.type;
          if ('skillgraph-tier' in (r.fm.data.metadata || {})) node.tier = f.tier;
          if ('skillgraph-status' in (r.fm.data.metadata || {})) node.status = f.status;
          if (effTarget(p, node) === 'claude-code') node.cc = f.cc;
          warnings.push(`${node.name}: SKILL.md differs from skillgraph.json; file content used`);
          const fileBlk = findBlock(f.body), graphBlk = blockFromLines(linesP(p, ix, node));
          if ((fileBlk ? f.body.slice(fileBlk.start, fileBlk.end) : '') !== graphBlk)
            warnings.push(`${node.name}: generated block differs from the graph; graph edges kept (block will be regenerated)`);
        }
        const info = cur !== t ? parseResources(node.body, warnings, node.name) : null;
        const sp = splitEvals(se, node.name, node.evals);
        if (sp.evals) {
          if (JSON.stringify(sp.evals) !== JSON.stringify(node.evals)) { node.evals = sp.evals; warnings.push(`${node.name}: evals.json differs from skillgraph.json; file used`); }
        } else if ((node.evals || []).length) { node.evals = []; warnings.push(`${node.name}: evals/evals.json missing or edited; evals cleared (the file is kept as an attachment if present)`); }
        mergeFiles(p, node, sp.files, info, warnings, newFile);
        continue;
      }
      const r = readSkillFile(t, fallback, null);
      const f = r.fields;
      targets[r.detected]++;
      const info = parseResources(f.body, warnings, f.name);
      const sp = splitEvals(se, f.name, null);
      if (info) for (const k of Object.keys(info)) if (!sp.files.some((x) => x.path === k)) warnings.push(`${f.name}: resources block lists ${k} but the file is missing`);
      const id = f.id && !usedIds.has(f.id) ? f.id : uid('n');
      usedIds.add(id);
      node = newNode(f.type, { id, name: f.name, description: f.description, whenToUse: f.whenToUse, domain: f.name.includes('-') ? f.name.split('-')[0] : '',
        tier: f.tier, status: f.status, target: r.detected, body: f.body, files: sp.files.map((x) => newFile(info, x)), license: f.license, cc: f.cc,
        extraFrontmatter: f.extraFrontmatter, metadata: f.metadata, srcFront: f.srcFront, evals: sp.evals || [] });
      p.nodes.push(node);
      if (!info) node.srcNoRes = resourceLinesP(p, node);
      if (t && !/\n$/.test(t)) node.srcNoEol = true;
      if (fromJson) warnings.push(`${f.name}: not in skillgraph.json; added as a new node`);
      pending.push({ node, forkRef: r.forkRef, fm: r.fm });
    }

    for (const ap of agentPaths) {
      const r = readAgentFile(text(ap), baseOf(ap).replace(/\.md$/, ''));
      const f = r.fields;
      const existing = fromJson && p.nodes.find((n) => n.type === 'agent' && n.name === f.name && !seen.has(n.id));
      if (existing) {
        seen.add(existing.id);
        if (compileNodeP(p, ix, existing).text !== text(ap)) {
          Object.assign(existing, { description: f.description, tools: f.tools, model: f.model, body: f.body, extraFrontmatter: f.extraFrontmatter });
          warnings.push(`${f.name}: agent file differs from skillgraph.json; file content used`);
        }
        continue;
      }
      const node = newNode('agent', Object.assign({ domain: f.name.includes('-') ? f.name.split('-')[0] : '', status: 'active' }, f));
      p.nodes.push(node);
      if (fromJson) warnings.push(`${f.name}: agent not in skillgraph.json; added as a new node`);
      pending.push({ node, skills: r.skills, servers: r.servers });
    }

    if (fromJson && (skillEntries.length || agentPaths.length)) {
      const missing = p.nodes.filter((n) => isNamed(n) && !seen.has(n.id) && !pending.some((x) => x.node === n)).map((n) => n.name);
      if (missing.length) warnings.push(`No file found for: ${missing.join(', ')} (kept from skillgraph.json)`);
    }

    if (!fromJson) {
      // targets: majority becomes the default; nodes keep an explicit target only when different
      meta.defaultTarget = targets['claude-code'] > targets.portable ? 'claude-code' : 'portable';
      for (const it of pending) if (isSkillLike(it.node)) it.node.target = it.node.target === meta.defaultTarget ? '' : it.node.target;
    }
    const ns = { prefix: '' };
    linkImported(p, pending, warnings, ns);
    if (!fromJson) {
      if (ns.prefix) { meta.namespaceRefs = true; if (!pluginPath && !rootPrefix) { meta.pluginName = ns.prefix; meta.name = ns.prefix; } }
      autoLayout(p);
    } else if (pending.length) {
      const maxY = p.nodes.reduce((m, n) => (pending.some((x) => x.node === n) ? m : Math.max(m, n.y || 0)), 0);
      let i = 0;
      for (const n of p.nodes) if (!(ix.byId.has(n.id))) { n.x = (i % 4) * COL_W; n.y = maxY + ROW_H * (2 + Math.floor(i / 4)); i++; }
    }
    return { project: p, warnings };
  }

  // ───────────────────────────── lint ─────────────────────────────
  function lint(project) {
    const p = normalizeProject(project);
    const ix = index(p);
    const issues = [];
    const add = (severity, code, message, extra) => issues.push(Object.assign({ severity, code, message }, extra || {}));
    const named = p.nodes.filter(isNamed);
    const nameCount = new Map();
    for (const n of named) nameCount.set(n.name, (nameCount.get(n.name) || 0) + 1);

    for (const n of p.nodes) {
      const nodeId = n.id;
      if (isNamed(n)) {
        if (!NAME_RE.test(n.name || '') || (n.name || '').length > 64) add('error', 'name-format', `"${n.name}": name must be kebab-case (a-z, 0-9, single hyphens), at most 64 chars`, { nodeId });
        if (/anthropic|claude/.test(n.name || '')) add('error', 'name-reserved', `"${n.name}": names may not contain "anthropic" or "claude"`, { nodeId });
        if (nameCount.get(n.name) > 1) add('error', 'name-duplicate', `"${n.name}": another skill or agent has the same name`, { nodeId });
        if (!String(n.description || '').trim()) add('error', 'desc-missing', `${n.name}: description is missing`, { nodeId });
        else if (String(n.description).trim().length < 40) add('info', 'desc-vague', `${n.name}: description is short (<40 chars); say what it does and when to use it`, { nodeId });
        const body = compiledBody(p, ix, n);
        const lines = body.replace(/\n$/, '').split('\n').length;
        if (lines > 500) add('warn', 'body-too-long', `${n.name}: body has ${lines} lines (>500); move detail into reference files`, { nodeId });
        const b = findBlock(body);
        if (b && b.start > 20000) add('warn', 'block-late', `${n.name}: generated block starts after ~5000 tokens of body; move it nearer the top`, { nodeId });
        untrackedRefs(p, ix, n, add);
        sectionIssues(p, ix, n, add);
      }
      if (isSkillLike(n)) {
        const tgt = effTarget(p, n);
        if (n.domain && !String(n.name).startsWith(n.domain + '-')) add('warn', 'name-prefix', `${n.name}: name should start with "${n.domain}-"`, { nodeId });
        if (mergedDescription(p, n).length > 1024) add('error', 'desc-too-long', `${n.name}: description is ${mergedDescription(p, n).length} chars (>1024)`, { nodeId });
        if (tgt === 'claude-code' && (n.description || '').length + (n.whenToUse || '').length > 1536)
          add('warn', 'listing-too-long', `${n.name}: description + when_to_use exceed 1536 chars and will be truncated in the listing`, { nodeId });
        if (tgt === 'portable') {
          const o = n.cc, why = [];
          if (o.userInvocable === false) why.push('user-invocable');
          if (o.disableModelInvocation === true) why.push('disable-model-invocation');
          if (o.model) why.push('model');
          if (o.effort) why.push('effort');
          if (o.allowedTools) why.push('allowed-tools');
          if (o.background !== null && o.background !== undefined) why.push('background');
          for (const k of Object.keys(n.extraFrontmatter || {})) if (!PORTABLE_KEYS.has(k)) why.push(k);
          if (ix.out(n.id).some((e) => e.kind === 'FORK')) why.push('FORK edge');
          if (why.length) add('error', 'portable-key', `${n.name}: portable target ignores Claude Code-only settings: ${why.join(', ')}`, { nodeId });
        }
        if (n.type !== 'router' && !ix.inc(n.id).some((e) => ix.byId.has(e.from))) add('info', 'orphan', `${n.name}: nothing links to this skill`, { nodeId });
        fileIssues(p, n, add);
      }
      if (n.type === 'agent' && ix.out(n.id).filter((e) => e.kind === 'PRELOAD').length > 32)
        add('error', 'preload-max', `${n.name}: more than 32 preloaded skills`, { nodeId });
      if (n.type === 'connector' && !String(n.server || '').trim()) add('error', 'connector-no-server', `${n.name}: connector has no MCP server name`, { nodeId });
      if (n.type === 'parallel') {
        if (!ix.out(n.id).some((e) => e.kind === 'WORKER' && ix.byId.has(e.to)))
          add('error', 'parallel-no-worker', `${n.name}: parallel node has no WORKER edge`, { nodeId });
        if (!ix.inc(n.id).some((e) => e.kind === 'PARALLEL' && ix.byId.has(e.from))) add('warn', 'parallel-orphan', `${n.name}: no skill launches this parallel node`, { nodeId });
        if (!cleanCond(n.resultSchema)) add('warn', 'contract-missing', `${n.name}: parallel node has no result schema; say what each subagent must return`, { nodeId });
        const m = Number(n.maxConcurrent);
        if (!Number.isInteger(m) || m < 1 || m > 20)
          add('error', 'parallel-max', `${n.name}: maxConcurrent must be 1–20`, { nodeId, fix: { label: 'Clamp to 1–20', action: { type: 'set-field', nodeId, field: 'maxConcurrent', value: Math.min(20, Math.max(1, Math.round(m) || 5)) } } });
      }
      if (ix.out(n.id).filter((e) => e.kind === 'FORK').length > 1) add('error', 'fork-multiple', `${n.name}: more than one FORK edge`, { nodeId });
    }

    // edges
    const workerAgents = new Map();
    for (const e of p.edges) {
      const a = ix.byId.get(e.from), b = ix.byId.get(e.to);
      const edgeId = e.id;
      if (!a || !b) { add('error', 'invalid-edge', `Edge ${e.kind} points to a missing node`, { edgeId, fix: { label: 'Remove edge', action: { type: 'remove-edge', edgeId } } }); continue; }
      const allowed = allowedKinds(a, b);
      let bad = !allowed.includes(e.kind);
      if (!bad && e.kind === 'WORKER' && b.type === 'agent') { const c = (workerAgents.get(a.id) || 0) + 1; workerAgents.set(a.id, c); bad = c > 1; }
      if (bad) {
        const fix = allowed.length && e.kind !== 'WORKER' ? { label: `Change to ${allowed[0]}`, action: { type: 'set-kind', edgeId, kind: allowed[0] } } : { label: 'Remove edge', action: { type: 'remove-edge', edgeId } };
        add('error', 'invalid-edge', `${a.name} → ${b.name}: ${e.kind} is not allowed here${allowed.length ? ' (allowed: ' + allowed.join(', ') + ')' : ''}`, { edgeId, nodeId: a.id, fix });
        continue;
      }
      if (['REQUIRED', 'OPTIONAL', 'NEXT', 'WORKER', 'PRELOAD'].includes(e.kind) && b.cc && b.cc.disableModelInvocation === true)
        add('error', 'dead-edge', `${a.name} → ${b.name}: target has disable-model-invocation, so Claude cannot load it`, { edgeId, nodeId: a.id });
      if (e.kind === 'OPTIONAL' && !cleanCond(e.condition)) add('warn', 'optional-no-condition', `${a.name} → ${b.name}: OPTIONAL edge has no condition`, { edgeId, nodeId: a.id });
      if (b.status === 'deprecated') add('warn', 'deprecated-target', `${a.name} → ${b.name}: target is deprecated`, { edgeId, nodeId: a.id });
    }

    cycleIssues(p, ix, add);
    nestingIssues(p, ix, add);
    const bu = budgetP(p, ix);
    if (bu.listingChars > bu.budgetChars) add('warn', 'budget', `Skill listing is ${bu.listingChars} chars, over the ~${bu.budgetChars} char budget; shorten descriptions`);
    for (const n of p.nodes) if (n.type === 'hook') {
      if (!String(n.command || '').trim()) add('warn', 'hook-no-command', `Hook "${n.name}": no command, so it is not written to hooks/hooks.json`, { nodeId: n.id });
      else if (!HOOK_EVENTS.includes(n.event)) add('warn', 'hook-event', `Hook "${n.name}": "${n.event}" is not a known hook event (${HOOK_EVENTS.join(', ')})`, { nodeId: n.id });
    }
    return issues;
  }

  function untrackedRefs(p, ix, n, add) {
    const body = stripBlock(n.body || '');
    if (!body.trim()) return;
    const direct = new Set(ix.out(n.id).map((e) => e.to));
    for (const e of ix.out(n.id)) if (e.kind === 'PARALLEL') for (const w of ix.out(e.to)) direct.add(w.to);
    const plugin = p.project.pluginName;
    const seen = new Set();
    for (const o of p.nodes) {
      if (!isNamed(o) || o.id === n.id || !o.name || direct.has(o.id) || seen.has(o.name) || o.name === n.name) continue;
      const re = new RegExp(`(?<![A-Za-z0-9_\\-:])(?:${esc(plugin)}:)?${esc(o.name)}(?![A-Za-z0-9_\\-])`);
      if (!re.test(body)) continue;
      seen.add(o.name);
      const allowed = allowedKinds(n, o);
      const pref = o.type === 'agent' ? 'DELEGATE' : 'OPTIONAL';
      const kind = allowed.includes(pref) ? pref : allowed[0];
      add('warn', 'untracked-ref', `${n.name}: body mentions "${o.name}" but there is no edge to it`,
        Object.assign({ nodeId: n.id }, kind ? { fix: { label: `Add ${kind} edge`, action: { type: 'add-edge', from: n.id, to: o.id, kind } } } : {}));
    }
  }

  function cycleIssues(p, ix, add) {
    const K = new Set(['REQUIRED', 'NEXT', 'PARALLEL', 'WORKER']);
    const succ = (id) => ix.out(id).filter((e) => K.has(e.kind) && ix.byId.has(e.to)).map((e) => e.to);
    let idx = 0;
    const num = new Map(), low = new Map(), stack = [], on = new Set();
    const strong = (v) => { // Tarjan
      num.set(v, idx); low.set(v, idx); idx++; stack.push(v); on.add(v);
      for (const w of succ(v)) {
        if (!num.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
        else if (on.has(w)) low.set(v, Math.min(low.get(v), num.get(w)));
      }
      if (low.get(v) === num.get(v)) {
        const comp = [];
        let w;
        do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
        if (comp.length > 1 || succ(v).includes(v)) {
          const ordered = p.nodes.filter((n) => comp.includes(n.id));
          add('warn', 'cycle', `Cycle through REQUIRED/NEXT/PARALLEL/WORKER: ${ordered.map((n) => n.name).join(' → ')}`, { nodeId: ordered[0].id });
        }
      }
    };
    for (const n of p.nodes) if (!num.has(n.id)) strong(n.id);
  }

  function nestingIssues(p, ix, add) {
    const HOP = new Set(['DELEGATE', 'FORK', 'PARALLEL']);
    const memo = new Map(), on = new Set();
    const follow = (id) => ix.out(id).filter((e) => e.kind !== 'CREATES' && e.kind !== 'TOOL' && e.kind !== 'GUARDS' && ix.byId.has(e.to));
    const depth = (id) => {
      if (memo.has(id)) return memo.get(id);
      if (on.has(id)) return 0;
      on.add(id);
      let best = 0;
      for (const e of follow(id)) best = Math.max(best, (HOP.has(e.kind) ? 1 : 0) + depth(e.to));
      on.delete(id);
      memo.set(id, best);
      return best;
    };
    for (const n of p.nodes) depth(n.id);
    let reported = 0;
    for (const n of p.nodes) {
      const d = memo.get(n.id);
      if (d <= 3) continue;
      if (ix.inc(n.id).some((e) => e.kind !== 'CREATES' && e.kind !== 'TOOL' && e.kind !== 'GUARDS' && memo.get(e.from) > 3)) continue;
      add('warn', 'nesting-depth', `${n.name}: subagent nesting depth ${d} (>3) via DELEGATE/FORK/PARALLEL`, { nodeId: n.id });
      reported++;
    }
    if (!reported) {
      const worst = p.nodes.filter((n) => memo.get(n.id) > 3).sort((a, b) => memo.get(b.id) - memo.get(a.id))[0];
      if (worst) add('warn', 'nesting-depth', `${worst.name}: subagent nesting depth ${memo.get(worst.id)} (>3)`, { nodeId: worst.id });
    }
  }

  function applyFix(project, issue) {
    const a = issue && issue.fix && issue.fix.action;
    if (!a) return project;
    if (a.type === 'add-edge') addEdge(project, a.from, a.to, a.kind);
    else if (a.type === 'remove-edge') project.edges = project.edges.filter((e) => e.id !== a.edgeId);
    else if (a.type === 'set-kind') { const e = project.edges.find((x) => x.id === a.edgeId); if (e) e.kind = a.kind; }
    else if (a.type === 'set-field') { const n = project.nodes.find((x) => x.id === a.nodeId); if (n) n[a.field] = a.value; }
    return project;
  }

  // ───────────────────────────── budget ─────────────────────────────
  function budgetP(p, ix) {
    const perNode = [], bodyTokens = {};
    let listingChars = 0;
    for (const n of p.nodes) {
      if (isNamed(n)) bodyTokens[n.id] = Math.ceil(compiledBody(p, ix, n).length / 4);
      if (!isSkillLike(n)) continue;
      const cc = effTarget(p, n) === 'claude-code';
      if (cc && n.cc && n.cc.disableModelInvocation === true) continue;
      const text = cc ? (n.description || '') + (n.whenToUse ? ' ' + n.whenToUse : '') : mergedDescription(p, n);
      const cap = cc ? 1536 : 1024;
      const chars = (n.name || '').length + 2 + Math.min(text.length, cap);
      perNode.push({ id: n.id, name: n.name, chars, truncated: text.length > cap });
      listingChars += chars;
    }
    return { listingChars, budgetChars: Math.round((Number(p.project.contextTokens) || 200000) * 0.01 * 4), perNode, bodyTokens };
  }
  function budget(project) { const p = normalizeProject(project); return budgetP(p, index(p)); }

  // ───────────────────────────── graph utilities ─────────────────────────────
  function descendants(project, nodeId) {
    const ix = index(project);
    const out = new Set(), queue = [nodeId];
    while (queue.length) {
      const id = queue.shift();
      for (const e of ix.out(id)) if (ix.byId.has(e.to) && e.to !== nodeId && !out.has(e.to)) { out.add(e.to); queue.push(e.to); }
    }
    return out;
  }

  const snap = (v) => Math.round(v / 10) * 10;

  function treeLayout(project, ix, rootId) {
    const rootN = ix.byId.get(rootId);
    const kindIdx = (k) => EDGE_KINDS.indexOf(k);
    const children = new Map(), visited = new Set([rootId]), queue = [rootId];
    while (queue.length) {
      const u = queue.shift();
      const kids = [];
      const es = ix.out(u).filter((e) => ix.byId.has(e.to)).sort((a, b) => kindIdx(a.kind) - kindIdx(b.kind) || edgeCmp(ix)(a, b));
      for (const e of es) if (!visited.has(e.to)) { visited.add(e.to); kids.push(e.to); queue.push(e.to); }
      children.set(u, kids);
    }
    const row = new Map(), depthOf = new Map();
    let next = 0;
    const place = (u, d) => {
      depthOf.set(u, d);
      const kids = children.get(u) || [];
      if (!kids.length) { row.set(u, next++); return; }
      for (const c of kids) place(c, d + 1);
      row.set(u, (row.get(kids[0]) + row.get(kids[kids.length - 1])) / 2);
    };
    place(rootId, 0);
    const x0 = rootN.x || 0, y0 = rootN.y || 0, r0 = row.get(rootId);
    for (const id of visited) {
      if (id === rootId) continue;
      const n = ix.byId.get(id);
      n.x = snap(x0 + depthOf.get(id) * COL_W);
      n.y = snap(y0 + (row.get(id) - r0) * ROW_H);
    }
    return project;
  }

  function autoLayout(project, opts) {
    opts = opts || {};
    const ix = index(project);
    if (opts.rootId && ix.byId.has(opts.rootId)) return treeLayout(project, ix, opts.rootId);
    const nodes = project.nodes || [];
    const x0 = opts.x0 || 0, y0 = opts.y0 || 0;
    const succ = new Map(nodes.map((n) => [n.id, []])), pred = new Map(nodes.map((n) => [n.id, []]));
    const pairs = new Set();
    for (const e of project.edges || []) {
      if (!ix.byId.has(e.from) || !ix.byId.has(e.to) || e.from === e.to || pairs.has(e.from + '>' + e.to)) continue;
      pairs.add(e.from + '>' + e.to);
      succ.get(e.from).push(e.to); pred.get(e.to).push(e.from);
    }
    const connected = nodes.filter((n) => succ.get(n.id).length || pred.get(n.id).length).map((n) => n.id);
    const isolated = nodes.filter((n) => !succ.get(n.id).length && !pred.get(n.id).length);

    // 1. break cycles with DFS (back edges reversed); sources and routers first
    const typeRank = (id) => (ix.byId.get(id).type === 'router' ? 0 : 1);
    const starts = connected.slice().sort((a, b) => (pred.get(a).length ? 1 : 0) - (pred.get(b).length ? 1 : 0) || typeRank(a) - typeRank(b));
    const state = new Map(), disc = new Map(), dag = new Map(connected.map((id) => [id, new Set()]));
    let counter = 0;
    const dfs = (u) => {
      state.set(u, 1); disc.set(u, counter++);
      for (const v of succ.get(u)) {
        if (state.get(v) === 1) dag.get(v).add(u);
        else { dag.get(u).add(v); if (!state.has(v)) dfs(v); }
      }
      state.set(u, 2);
    };
    for (const s of starts) if (!state.has(s)) dfs(s);
    for (const [u, vs] of dag) for (const v of vs) if (dag.get(v).has(u)) dag.get(v).delete(u); // safety

    // 2. longest-path layering (Kahn)
    const indeg = new Map(connected.map((id) => [id, 0]));
    for (const vs of dag.values()) for (const v of vs) indeg.set(v, indeg.get(v) + 1);
    const layer = new Map(connected.map((id) => [id, 0]));
    const q = connected.filter((id) => indeg.get(id) === 0);
    while (q.length) {
      const u = q.shift();
      for (const v of dag.get(u)) {
        layer.set(v, Math.max(layer.get(v), layer.get(u) + 1));
        indeg.set(v, indeg.get(v) - 1);
        if (indeg.get(v) === 0) q.push(v);
      }
    }
    // 2b. pull sources right: a node nothing points to sits just before its nearest target, not in column 0
    const topo = connected.slice().sort((a, b) => layer.get(a) - layer.get(b));
    const hasPred = new Set(); for (const vs of dag.values()) for (const v of vs) hasPred.add(v);
    for (const id of topo.slice().reverse()) {
      if (hasPred.has(id) || !dag.get(id).size) continue;
      layer.set(id, Math.min(...Array.from(dag.get(id), (v) => layer.get(v))) - 1);
    }

    // 3. weakly connected groups, each laid out on its own and stacked top to bottom (largest first)
    const comp = new Map();
    const adj = new Map(connected.map((id) => [id, []]));
    for (const [u, vs] of dag) for (const v of vs) { adj.get(u).push(v); adj.get(v).push(u); }
    const groups = [];
    for (const id of connected.slice().sort((a, b) => disc.get(a) - disc.get(b))) {
      if (comp.has(id)) continue;
      const g = [id]; comp.set(id, groups.length);
      for (let i = 0; i < g.length; i++) for (const w of adj.get(g[i])) if (!comp.has(w)) { comp.set(w, groups.length); g.push(w); }
      groups.push(g);
    }
    groups.sort((a, b) => b.length - a.length);

    const LCOL = COL_W + 40, LROW = ROW_H + 70, CARD_H = 84, CARD_W = 210, GROUP_GAP = 110; // rows: 96 px between cards, room for arrow labels
    let yTop = y0;
    let maxL = 0;
    for (const g of groups) {
      const inG = new Set(g);
      const lmin = Math.min(...g.map((id) => layer.get(id)));
      const L = Math.max(...g.map((id) => layer.get(id))) - lmin + 1;
      maxL = Math.max(maxL, L);
      const lay = (id) => layer.get(id) - lmin;
      // dummy nodes for long edges, then barycenter sweeps
      const layers = Array.from({ length: L }, () => []);
      const up = new Map(), down = new Map(), pos = new Map(), lvl = new Map();
      const link = (a, b) => { if (!down.has(a)) down.set(a, []); if (!up.has(b)) up.set(b, []); down.get(a).push(b); up.get(b).push(a); };
      for (const id of g) { layers[lay(id)].push(id); lvl.set(id, lay(id)); }
      let dummyN = 0;
      for (const u of g) for (const v of dag.get(u)) {
        if (!inG.has(v)) continue;
        let prev = u;
        for (let l = lay(u) + 1; l < lay(v); l++) { const d = '\u0000d' + comp.get(u) + '_' + dummyN++; layers[l].push(d); lvl.set(d, l); disc.set(d, disc.get(u) + 0.5); link(prev, d); prev = d; }
        link(prev, v);
      }
      for (const ly of layers) { ly.sort((a, b) => disc.get(a) - disc.get(b)); ly.forEach((id, i) => pos.set(id, i)); }
      const sweep = (ly, nb) => {
        const bary = new Map(ly.map((id) => { const ns = nb.get(id) || []; return [id, ns.length ? ns.reduce((s, x) => s + pos.get(x), 0) / ns.length : pos.get(id)]; }));
        ly.sort((a, b) => bary.get(a) - bary.get(b) || pos.get(a) - pos.get(b));
        ly.forEach((id, i) => pos.set(id, i));
      };
      for (let s = 0; s < 8; s++) {
        if (s % 2 === 0) for (let l = 1; l < L; l++) sweep(layers[l], up);
        else for (let l = L - 2; l >= 0; l--) sweep(layers[l], down);
      }
      // 4. vertical positions: each node moves toward the mean of its neighbours, keeping order and spacing
      const isReal = (id) => ix.byId.has(id);
      const gap = (a, b) => (isReal(a) && isReal(b) ? LROW : isReal(a) || isReal(b) ? (LROW + 48) / 2 : 48);
      const y = new Map();
      for (const ly of layers) { let acc = 0; ly.forEach((id, i) => { if (i) acc += gap(ly[i - 1], id); y.set(id, acc); }); }
      const place = (ly, nb) => {
        if (!ly.length) return;
        const want = ly.map((id) => { const ns = (nb.get(id) || []); return ns.length ? ns.reduce((s, x) => s + y.get(x), 0) / ns.length : y.get(id); });
        const a = want.slice(), b = want.slice();
        for (let i = 1; i < ly.length; i++) a[i] = Math.max(want[i], a[i - 1] + gap(ly[i - 1], ly[i]));
        for (let i = ly.length - 2; i >= 0; i--) b[i] = Math.min(want[i], b[i + 1] - gap(ly[i], ly[i + 1]));
        const m = a.map((v, i) => (v + b[i]) / 2);
        for (let i = 1; i < ly.length; i++) m[i] = Math.max(m[i], m[i - 1] + gap(ly[i - 1], ly[i]));
        ly.forEach((id, i) => y.set(id, m[i]));
      };
      for (let it = 0; it < 10; it++) {
        if (it % 2 === 0) for (let l = 1; l < L; l++) place(layers[l], up);
        else for (let l = L - 2; l >= 0; l--) place(layers[l], down);
      }
      // column gaps follow the arrow labels that sit in them (kind word + condition): 100 px up to the full 170 px
      const gapAfter = Array.from({ length: L }, () => 100);
      for (const e of project.edges || []) {
        if (!inG.has(e.from) || !inG.has(e.to) || lay(e.to) <= lay(e.from)) continue;
        const c = String(e.condition || e.tool || '').trim();
        const px = Math.round((14 + (c ? 3 + Math.min(c.length, 28) : 0)) * 6.4 + 56);
        const l = lay(e.from);
        gapAfter[l] = Math.min(LCOL - CARD_W, Math.max(gapAfter.at(l), px));
      }
      const colX = [0];
      for (let l = 1; l < L; l++) colX.push(colX.at(l - 1) + CARD_W + gapAfter.at(l - 1));
      const realIds = g;
      const ymin = Math.min(...realIds.map((id) => y.get(id)));
      const ymax = Math.max(...realIds.map((id) => y.get(id)));
      for (const id of realIds) {
        const n = ix.byId.get(id);
        n.x = snap(x0 + colX.at(lay(id)));
        n.y = snap(yTop + y.get(id) - ymin);
      }
      yTop += ymax - ymin + CARD_H + GROUP_GAP;
    }
    // 5. nodes without any link: their own block below the flow
    const cols = Math.max(4, Math.min(6, maxL || 4));
    const gy = connected.length ? yTop + ROW_H / 2 : y0;
    isolated.forEach((n, i) => { n.x = snap(x0 + (i % cols) * LCOL); n.y = snap(gy + Math.floor(i / cols) * LROW); });
    return project;
  }

  function renameNode(project, nodeId, newName) {
    const node = (project.nodes || []).find((n) => n.id === nodeId);
    if (!node || node.name === newName) return { replaced: 0 };
    const old = node.name;
    node.name = newName;
    if (!isNamed(node) || !old) return { replaced: 0 };
    const plugin = (project.project && project.project.pluginName) || '';
    const re = new RegExp(`(?<![A-Za-z0-9_\\-:])(${plugin ? esc(plugin) + ':' : ''})?${esc(old)}(?![A-Za-z0-9_\\-])`, 'g');
    let replaced = 0;
    const rep = (s) => s.replace(re, (m, pre) => { replaced++; return (pre || '') + newName; });
    for (const n of project.nodes) {
      if (n.id === nodeId || typeof n.body !== 'string' || !n.body) continue;
      const b = findBlock(n.body);
      n.body = b ? rep(n.body.slice(0, b.start)) + n.body.slice(b.start, b.end) + rep(n.body.slice(b.end)) : rep(n.body);
    }
    return { replaced };
  }

  // ───────────────────────────── sections ("chapters") ─────────────────────────────
  const S = (key, title, required, hint, placeholder, extra) => Object.assign({ key, title, required: !!required, hint, placeholder }, extra || {});
  const SKILL_SECTIONS = [
    S('purpose', 'Purpose', true, 'One paragraph right after the H1: what this skill does and what it produces.', 'Compares row counts between source and target tables and reports mismatches.'),
    S('when', 'When to use', true, 'Concrete triggers: user phrases, file types, situations.', '- After a load job finishes\n- When the user asks to "check counts"'),
    S('notwhen', 'When not to use', false, 'Near-misses that belong to another skill (name it).', '- Schema changes: use `dp-schema-diff` instead'),
    S('inputs', 'Inputs and preconditions', true, 'What must exist or be known before starting.', '- Connection name\n- List of tables'),
    S('procedure', 'Procedure', true, 'Numbered, imperative steps.', '1. Read the table list.\n2. Run the script.\n3. Summarise mismatches.'),
    S('output', 'Output and definition of done', true, 'Exact deliverable and when the task counts as finished.', 'A Markdown table with one row per table; done when every table has a status.'),
    S('quality', 'Quality checks', true, 'Checks to run before reporting success.', '- Totals add up\n- No table is missing'),
    S('subskills', 'Sub-skills and handoffs', false, 'Generated from the arrows in the graph.', '', { generated: true }),
    S('resources', 'Resources', false, 'Generated from the attached files.', '', { generated: true }),
    S('pitfalls', 'Pitfalls', false, 'Known traps and how to avoid them.', '- Views have no row count statistics; use COUNT(*)'),
  ];
  const SECTION_SCHEMAS = {
    skill: SKILL_SECTIONS,
    meta: SKILL_SECTIONS,
    router: [
      S('purpose', 'Purpose', true, 'What family of tasks this router covers.', 'Entry point for all data pipeline work.'),
      S('scope', 'Scope', true, 'What is in and out of scope.', 'Loading, QC and reporting for the warehouse. Not: dashboard design.'),
      S('dispatch', 'Sub-skills and handoffs', true, 'Generated from the arrows; at least one edge is required.', '', { generated: true }),
      S('fallback', 'Fallback', true, 'What to do when no sub-skill matches.', 'Ask the user which pipeline step they mean.'),
    ],
    ref: [
      S('purpose', 'Purpose', true, 'What knowledge this reference holds.', 'SQL style conventions for the warehouse.'),
      S('conventions', 'Conventions', true, 'The rules, one per bullet.', '- CTEs over subqueries\n- snake_case names'),
      S('examples', 'Examples', true, 'Good examples.', '```sql\nWITH src AS (...)\n```'),
      S('anti', 'Anti-examples', false, 'What not to do, with a reason.', ''),
      S('resources', 'Resources', false, 'Generated from the attached files.', '', { generated: true }),
    ],
    agent: [
      S('purpose', 'Role', true, 'Who this subagent is and its single responsibility.', 'You check one table end to end.'),
      S('boundaries', 'Boundaries', true, 'What it must not do.', '- Never modify data'),
      S('tools', 'Tools and permissions', false, 'Which tools it may use and why.', ''),
      S('workflow', 'Workflow', true, 'Steps it follows.', '1. ...'),
      S('returns', 'Return format', true, 'Exact shape of the result returned to the caller.', 'One JSON object: {"table": str, "ok": bool}'),
      S('stop', 'Stop conditions', true, 'When to stop and report back.', 'Stop after one table or on the first error.'),
      S('subskills', 'Sub-skills and handoffs', false, 'Generated from the arrows in the graph.', '', { generated: true }),
    ],
    parallel: [
      S('per', 'For each', true, 'What one item is (field per).', 'source table', { field: 'per' }),
      S('split', 'How items are split', true, 'How the list of items is produced (field split).', 'One item per row of the table list', { field: 'split' }),
      S('resultSchema', 'Result schema', true, 'What each subagent returns (field resultSchema).', '{"table": str, "ok": bool, "note": str}', { field: 'resultSchema' }),
      S('join', 'Join', true, 'How results are combined (fields join, joinAction).', 'all', { field: 'join' }),
      S('failure', 'Failure policy', false, 'What to do when a subagent fails (field failurePolicy).', 'Retry once, then report the item as failed', { field: 'failurePolicy' }),
    ],
    connector: [
      S('server', 'MCP server', true, 'Server name as in .mcp.json.', 'sqlserver', { field: 'server' }),
      S('tools', 'Tools', true, 'Tool names exposed by the server.', 'query, schema', { field: 'tools' }),
      S('authNotes', 'Authentication', false, 'How credentials are provided (never paste secrets).', 'Uses Windows authentication', { field: 'authNotes' }),
      S('limits', 'Limits', false, 'Rate limits, row caps, timeouts.', 'Max 10 000 rows per query', { field: 'limits' }),
    ],
  };
  const schemaKeys = (type) => (SECTION_SCHEMAS[type] || []).map((x) => x.key);
  const edgeKeyOf = (type) => (type === 'router' ? 'dispatch' : 'subskills');
  const GLOBAL_TITLES = new Map();
  for (const t of ['skill', 'ref', 'agent', 'router']) for (const x of SECTION_SCHEMAS[t]) if (x.key !== 'purpose' && !GLOBAL_TITLES.has(x.title.toLowerCase())) GLOBAL_TITLES.set(x.title.toLowerCase(), x.key);
  const schemaItem = (type, key) => (SECTION_SCHEMAS[type] || []).find((x) => x.key === key) || null;

  // Splits a body into sections. Generated blocks (between markers) are sections of their own.
  function parseSections(body, type) {
    body = normText(body);
    const titles = new Map();
    if (SECTION_SCHEMAS[type]) { for (const x of SECTION_SCHEMAS[type]) if (x.key !== 'purpose') titles.set(x.title.toLowerCase(), x.key); }
    else for (const [k, v] of GLOBAL_TITLES) titles.set(k, v);
    const eKey = SECTION_SCHEMAS[type] ? (schemaKeys(type).includes(edgeKeyOf(type)) ? edgeKeyOf(type) : null) : 'subskills';
    const lines = [];
    let off = 0;
    for (const l of body.split('\n')) { lines.push({ text: l, start: off, end: off + l.length + 1 }); off += l.length + 1; }
    const secs = [];
    let fence = null, cur = null, i = 0, purposeStart = 0;
    // H1: first non-blank line
    let j = 0;
    while (j < lines.length && !lines[j].text.trim()) j++;
    if (j < lines.length && /^# /.test(lines[j].text)) { purposeStart = Math.min(lines[j].end, body.length); i = j + 1; }
    const purpose = { key: 'purpose', title: '', start: purposeStart, contentStart: purposeStart, end: body.length, generated: false };
    secs.push(purpose);
    cur = purpose;
    const close = (pos) => { if (cur) cur.end = pos; };
    for (; i < lines.length; i++) {
      const L = lines[i], t = L.text;
      if (fence) { if (t.trim().startsWith(fence)) fence = null; continue; }
      const fm = /^\s*(```+|~~~+)/.exec(t);
      if (fm) { fence = fm[1]; continue; }
      const isEdge = /^<!-- skillgraph:begin\b/.test(t), isRes = t.startsWith('<!-- skillgraph:resources v1');
      if (isEdge || isRes) {
        const endMark = isEdge ? END : RES_END;
        let k = i + 1;
        while (k < lines.length && !lines[k].text.startsWith(endMark)) k++;
        if (k >= lines.length) continue;
        close(L.start);
        const hl = lines[i + 1] && /^## /.test(lines[i + 1].text) ? i + 1 : i;
        const sec = { key: isEdge ? eKey : 'resources', title: hl > i ? lines[hl].text.replace(/^## +/, '').trim() : '', start: L.start,
          contentStart: Math.min(lines[hl].end, body.length), contentEnd: lines[k].start, end: Math.min(lines[k].end, body.length), generated: true };
        secs.push(sec);
        // trailing text after a block that is not a heading becomes an anonymous section
        cur = { key: null, title: '', start: sec.end, contentStart: sec.end, end: body.length, generated: false, anon: true };
        secs.push(cur);
        i = k;
        continue;
      }
      const hm = /^## +(.+?)\s*#*\s*$/.exec(t);
      if (hm) {
        close(L.start);
        const title = hm[1].trim();
        const key = titles.get(title.toLowerCase()) || null;
        cur = { key, title, start: L.start, contentStart: Math.min(L.end, body.length), end: body.length, generated: false };
        secs.push(cur);
      }
    }
    return secs.filter((s) => !s.anon || body.slice(s.start, s.end).trim()).map((s) => {
      const raw = body.slice(s.contentStart, s.contentEnd != null ? s.contentEnd : s.end);
      return { key: s.key, title: s.title, content: raw.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, ''), start: s.start, end: s.end, contentStart: s.contentStart, generated: !!s.generated };
    });
  }
  function isStructured(body, type) {
    const gen = new Set((SECTION_SCHEMAS[type] || []).filter((x) => x.generated).map((x) => x.key));
    return !!SECTION_SCHEMAS[type] && parseSections(body, type).some((s) => s.key && s.key !== 'purpose' && !s.generated && !gen.has(s.key));
  }
  function getSection(body, key, type) {
    const s = parseSections(body, type).find((x) => x.key === key);
    return s ? s.content : null;
  }
  function setSection(body, key, type, content) {
    body = normText(body);
    const item = schemaItem(type, key);
    if (!item || item.generated || item.field) return body;
    const c = String(content == null ? '' : content).replace(/\r\n?/g, '\n').replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
    const secs = parseSections(body, type);
    const idx = secs.findIndex((x) => x.key === key && !x.generated);
    if (idx >= 0) {
      const s = secs[idx], hasNext = idx < secs.length - 1;
      const lead = key === 'purpose' && s.contentStart === 0 ? '' : '\n';
      const text = c ? lead + c + '\n' + (hasNext ? '\n' : '') : (hasNext ? '\n' : '');
      return body.slice(0, s.contentStart) + text + body.slice(s.end);
    }
    const sch = schemaKeys(type), my = sch.indexOf(key);
    const next = secs.find((x) => x.key && x.key !== 'purpose' && sch.indexOf(x.key) > my);
    const block = '## ' + item.title + '\n' + (c ? '\n' + c + '\n' : '');
    const pad = (before) => (!before ? '' : before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n');
    if (next) { const before = body.slice(0, next.start); return before + pad(before) + block + '\n' + body.slice(next.start); }
    return body + pad(body) + block;
  }
  function bodyFromSections(type, values, name) {
    values = values || {};
    const parts = [];
    if (name) parts.push('# ' + name);
    for (const x of SECTION_SCHEMAS[type] || []) {
      if (x.generated || x.field) continue;
      const v = String(values[x.key] == null ? '' : values[x.key]).trim();
      if (!v) continue;
      parts.push(x.key === 'purpose' ? v : '## ' + x.title + '\n\n' + v);
    }
    return parts.length ? parts.join('\n\n') + '\n' : '';
  }
  function sectionStatusP(p, ix, n) {
    const res = { score: 1, filled: [], missing: [], empty: [] };
    if (!n || !SECTION_SCHEMAS[n.type]) return res;
    const sch = SECTION_SCHEMAS[n.type];
    const secs = isNamed(n) ? parseSections(n.body || '', n.type) : [];
    for (const x of sch) {
      let state;
      if (x.field) {
        const v = n[x.field];
        state = (Array.isArray(v) ? v.length : String(v == null ? '' : v).trim()) ? 'filled' : 'missing';
      } else if (x.generated) {
        const lines = x.key === 'resources' ? resourceLinesP(p, n) : linesP(p, ix, n);
        state = lines.length ? 'filled' : 'missing';
      } else {
        const s = secs.find((y) => y.key === x.key && !y.generated);
        state = !s ? 'missing' : s.content.trim() ? 'filled' : x.key === 'purpose' ? 'missing' : 'empty';
      }
      res[state].push(x.key);
    }
    const req = sch.filter((x) => x.required);
    res.score = req.length ? req.filter((x) => res.filled.includes(x.key)).length / req.length : 1;
    return res;
  }
  function sectionStatus(project, nodeId) { const p = normalizeProject(project); const ix = index(p); return sectionStatusP(p, ix, ix.byId.get(nodeId)); }

  function firstSentence(s) {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    const m = /^(.+?[.!?])(\s|$)/.exec(s);
    return m ? m[1] : s ? s + '.' : '';
  }
  function skillFromAnswers(a) {
    a = a || {};
    const type = SKILL_LIKE.has(a.type) ? a.type : 'skill';
    const domain = slugify(a.domain || '');
    let name = slugify(a.name || '') || 'new-skill';
    if (domain && !name.startsWith(domain + '-') && name !== domain) name = domain + '-' + name;
    const list = (v, numbered) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => String(x).trim()).filter(Boolean)
      .map((x, i) => (numbered ? `${i + 1}. ` : '- ') + x.replace(/^(\d+[.)]|[-*])\s+/, '')).join('\n');
    const when = String(a.whenToUse || '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
    let description = firstSentence(a.purpose) + (when ? (a.purpose ? ' ' : '') + 'Use when ' + when + '.' : '');
    if (description.length > 1024) description = description.slice(0, 1021).replace(/\s+\S*$/, '') + '...';
    const body = bodyFromSections(type, { purpose: a.purpose, when: a.whenToUse, notwhen: a.whenNotToUse, inputs: a.inputs,
      procedure: list(a.steps, true), output: a.output, quality: list(a.quality, false) }, name);
    return newNode(type, { name, domain, description, body, status: 'draft' });
  }

  // ───────────────────────────── evals ─────────────────────────────
  function evalsJson(n) {
    return JSON.stringify({ skill_name: n.name, evals: (n.evals || []).map((v) => ({ query: String(v.prompt || ''), should_trigger: v.shouldTrigger !== false })) }, null, 2) + '\n';
  }
  // Returns evals array when text is exactly what evalsJson would produce for this skill name, else null.
  function parseEvalsJson(text, name, prev) {
    let j;
    try { j = JSON.parse(text); } catch (e) { return null; }
    if (!j || typeof j !== 'object' || !Array.isArray(j.evals) || !j.evals.every((v) => v && typeof v.query === 'string' && typeof v.should_trigger === 'boolean')) return null;
    const notes = new Map((prev || []).map((v) => [v.prompt + '\u0000' + (v.shouldTrigger !== false), v.note || '']));
    const evals = j.evals.map((v) => ({ prompt: v.query, shouldTrigger: v.should_trigger, note: notes.get(v.query + '\u0000' + v.should_trigger) || '' }));
    return evalsJson({ name: j.skill_name, evals }) === text && j.skill_name === name ? evals : null;
  }

  // ───────────────────────────── resources block: parse back ─────────────────────────────
  const RES_RE = [
    ['script', /^\*\*RUN:\*\* `([^`]+)`(.*)\.$/, 'to'],
    ['pattern', /^\*\*PATTERN:\*\* Follow `([^`]+)`(.*)\.$/, 'when'],
    ['template', /^\*\*TEMPLATE:\*\* Fill `([^`]+)`(.*?)\.(?: Placeholders: (`\{\{.+)\.)?$/, 'to'],
    ['reference', /^\*\*READ:\*\* `([^`]+)`(.*)\.$/, 'when'],
    ['example', /^\*\*EXAMPLE:\*\* Match the input\/output in `([^`]+)`(.*)\.$/, 'when'],
    ['asset', /^\*\*ASSET:\*\* `([^`]+)`(.*)\.$/, 'for'],
  ];
  function parseResourceLine(line) {
    if (line.endsWith(RUN_SUFFIX) && line.startsWith('**RUN:**')) line = line.slice(0, -RUN_SUFFIX.length);
    for (const [kind, re, conn] of RES_RE) {
      const m = re.exec(line);
      if (!m) continue;
      const vars = {};
      if (kind === 'template' && m[3]) for (const part of m[3].split(/, (?=`\{\{)/)) {
        const v = /^`\{\{(.+?)\}\}`(?: \((.*)\))?$/.exec(part);
        if (v) vars[v[1]] = v[2] || '';
      }
      return { kind, path: m[1], whenToLoad: uncond(m[2], conn), vars };
    }
    return null;
  }
  // {path: {kind, whenToLoad, vars}} or null when the body has no resources block.
  function parseResources(body, warnings, name) {
    const r = findRes(normText(body));
    if (!r) return null;
    const out = {};
    for (const raw of r.inner.split('\n')) {
      const line = raw.trim();
      if (!line || line === RES_HEADING) continue;
      const L = parseResourceLine(line);
      if (L) out[L.path] = L; else if (warnings) warnings.push(`${name}: unrecognized line in resources block: ${line.slice(0, 80)}`);
    }
    return out;
  }

  // ───────────────────────────── library ─────────────────────────────
  function addToLibrary(project, nodeId, fileIndex) {
    const n = (project.nodes || []).find((x) => x.id === nodeId);
    const f = n && (n.files || [])[fileIndex];
    if (!f) return { error: 'No such file' };
    if (f.libraryId && libItem(project, f.libraryId)) return { error: 'File is already linked to the library' };
    const v = fileView(project, f);
    project.library = project.library || [];
    const item = { id: uid('l'), kind: v.kind, name: baseOf(v.path), path: v.path, content: v.content, whenToLoad: v.whenToLoad, vars: clone(v.vars) };
    project.library.push(item);
    n.files[fileIndex] = { path: '', content: '', kind: '', whenToLoad: '', vars: {}, libraryId: item.id };
    return { item };
  }
  function attachLibrary(project, nodeId, libraryId) {
    const n = (project.nodes || []).find((x) => x.id === nodeId);
    const item = libItem(project, libraryId);
    if (!n || !isSkillLike(n)) return { error: 'Not a skill' };
    if (!item) return { error: 'Unknown library item' };
    n.files = n.files || [];
    if (n.files.some((f) => fileView(project, f).path === item.path)) return { error: `A file ${item.path} is already attached` };
    const file = { path: '', content: '', kind: '', whenToLoad: '', vars: {}, libraryId };
    n.files.push(file);
    return { file };
  }
  function detachLibrary(project, nodeId, fileIndex) {
    const n = (project.nodes || []).find((x) => x.id === nodeId);
    const f = n && (n.files || [])[fileIndex];
    if (!f || !f.libraryId) return { error: 'File is not linked' };
    const v = fileView(project, f);
    n.files[fileIndex] = { path: v.path, content: v.content, kind: v.kind, whenToLoad: v.whenToLoad, vars: clone(v.vars) };
    return { file: n.files[fileIndex] };
  }
  function libraryUsage(project, libraryId) {
    return (project.nodes || []).filter((n) => (n.files || []).some((f) => f.libraryId === libraryId)).map((n) => n.id);
  }

  // ───────────────────────────── file checks ─────────────────────────────
  const SECRET_RES = [/(api[_-]?key|secret|password|passwd|token)\s*[:=]\s*['"][^'"]{6,}/i, /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
  const HARD_PATH_RES = [/(?<![A-Za-z0-9])[A-Za-z]:\\{1,2}[A-Za-z0-9_ .$-]/, /\/home\//, /\/Users\//];
  function templateVars(content) {
    const out = [], re = /\{\{\s*([A-Za-z_][\w.-]*)\s*\}\}/g;
    let m;
    while ((m = re.exec(String(content || '')))) if (!out.includes(m[1])) out.push(m[1]);
    return out;
  }
  function fileIssues(p, n, add) {
    const nodeId = n.id;
    (n.files || []).forEach((f, fileIndex) => {
      const v = fileView(p, f), at = { nodeId, fileIndex };
      const where = `${n.name}/${v.path}`;
      if (SECRET_RES.some((re) => re.test(v.content))) add('error', 'file-secret', `${where}: looks like it contains a secret (key, password or token); remove it`, at);
      if (HARD_PATH_RES.some((re) => re.test(v.content))) add('warn', 'file-hardcoded-path', `${where}: contains a hard-coded user/drive path; use a parameter or relative path`, at);
      const lines = v.content.replace(/\n$/, '').split('\n').length;
      if ((v.kind === 'script' || v.kind === 'pattern') && lines > 300) add('warn', 'file-long', `${where}: ${lines} lines (>300); split it`, at);
      if (v.kind !== 'test' && !cleanCond(v.whenToLoad)) add('info', 'file-no-condition', `${where}: no "when to load" condition; Claude will not know when to use it`, at);
      if (v.kind === 'template') {
        const undoc = templateVars(v.content).filter((x) => !cleanCond((v.vars || {})[x]));
        if (undoc.length) add('info', 'template-var-undoc', `${where}: placeholders without a description: ${undoc.join(', ')}`, at);
      }
      if (f.libraryId) {
        if (!v.lib) add('info', 'library-drift', `${where}: linked library item ${f.libraryId} no longer exists; the local copy is used`, at);
        else if (String(f.content || '') && String(f.content) !== v.content) add('info', 'library-drift', `${where}: local copy differs from the library item "${v.lib.name}"; the library version is exported`, at);
      }
    });
  }
  function sectionIssues(p, ix, n, add) {
    if (!SECTION_SCHEMAS[n.type] || !isNamed(n) || !isStructured(n.body || '', n.type)) return;
    const st = sectionStatusP(p, ix, n), sch = SECTION_SCHEMAS[n.type];
    for (const k of st.missing) { const x = schemaItem(n.type, k); if (x.required) add('warn', 'section-missing', `${n.name}: required section "${x.title}" is missing`, { nodeId: n.id, section: k }); }
    for (const k of st.empty) add('warn', 'section-empty', `${n.name}: section "${schemaItem(n.type, k).title}" has a heading but no content`, { nodeId: n.id, section: k });
    const keys = sch.map((x) => x.key);
    const seq = parseSections(compiledBody(p, ix, n), n.type).filter((s) => s.key && s.key !== 'purpose').map((s) => keys.indexOf(s.key));
    if (seq.some((v, i) => i > 0 && v < seq[i - 1])) add('info', 'section-order', `${n.name}: sections are not in the recommended order`, { nodeId: n.id });
  }

  // ───────────────────────────── dry run ─────────────────────────────
  const STOP = new Set(('a an the and or but if then else of to in on at for by with from into onto as is are was were be been being this that these those it its ' +
    'i me my we our you your he she they them their do does did can could should would will shall may might must not no yes so than too very just ' +
    'use using used when what which who whom how why where all any each some such only own same other about over under again further once here there ' +
    'please want need help make get ' +
    'i w z na do nie się jest to że jak co od po za o dla czy ten ta te tak ale lub oraz przez przy bez pod nad jako jego jej ich mnie mi mój moja moje twój ' +
    'być może trzeba proszę chcę już jeszcze tylko też także bardzo który która które gdy kiedy gdzie aby żeby').split(/\s+/).filter(Boolean));
  function tokenize(text) {
    return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((t) => t && t.length > 1 && !STOP.has(t));
  }
  function matchRequest(project, text) {
    const p = normalizeProject(project);
    const docs = p.nodes.filter(isSkillLike).map((n) => ({ n, toks: tokenize([n.name.replace(/-/g, ' '), n.description, n.whenToUse, getSection(n.body || '', 'when', n.type) || ''].join(' ')) }));
    const df = new Map();
    for (const d of docs) for (const t of new Set(d.toks)) df.set(t, (df.get(t) || 0) + 1);
    const N = docs.length;
    const idf = (t) => Math.log((N + 1) / ((df.get(t) || 0) + 1)) + 1;
    const vec = (toks) => { const tf = new Map(); for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1); const v = new Map(); for (const [t, c] of tf) v.set(t, c * idf(t)); return v; };
    const norm = (v) => Math.sqrt([...v.values()].reduce((s, x) => s + x * x, 0));
    const q = vec(tokenize(text)), qn = norm(q);
    if (!qn) return [];
    const out = [];
    for (const d of docs) {
      const v = vec(d.toks), vn = norm(v);
      if (!vn) continue;
      let dot = 0;
      const terms = [];
      for (const [t, w] of q) if (v.has(t)) { dot += w * v.get(t); terms.push(t); }
      if (dot > 0) out.push({ nodeId: d.n.id, score: Math.round((dot / (qn * vn)) * 1e4) / 1e4, terms });
    }
    return out.sort((a, b) => b.score - a.score || cmpStr(a.nodeId, b.nodeId)).slice(0, 5);
  }

  function dryRun(project, startNodeId, opts) {
    opts = opts || {};
    const includeOptional = opts.includeOptional !== false;
    const p = normalizeProject(project), ix = index(p);
    const steps = [], warnings = [];
    const tok = (s) => Math.ceil(String(s || '').length / 4);
    const bu = budgetP(p, ix);
    const metaTok = new Map(bu.perNode.map((x) => [x.id, Math.ceil(x.chars / 4)]));
    const main = { id: 'main', owner: 'main', total: [...metaTok.values()].reduce((s, x) => s + x, 0), visited: new Set(), stack: new Set() };
    const contexts = [main];
    let seq = 0, workers = 0;
    const newCtx = (owner) => { const c = { id: 'c' + contexts.length, owner, total: 0, visited: new Set(), stack: new Set() }; contexts.push(c); return c; };
    const ORDER = ['REQUIRED', 'PARALLEL', 'DELEGATE', 'FORK', 'PRELOAD', 'TOOL', 'OPTIONAL', 'NEXT'];
    const step = (n, ctx, depth, e, optional, group, body, res) => {
      ctx.total += body;
      steps.push({ seq: ++seq, depth, nodeId: n.id, viaEdgeId: e ? e.id : null, viaKind: e ? e.kind : null, parallelGroup: group || null, optional: !!optional,
        condition: e ? cleanCond(e.condition) : '', tokens: { metadata: metaTok.get(n.id) || 0, body, resourcesListed: res }, cumulative: ctx.total, contextOwner: ctx.owner });
    };
    const visit = (id, ctx, depth, e, optional, group) => {
      const n = ix.byId.get(id);
      if (!n) return;
      if (ctx.stack.has(id)) { warnings.push(`Cycle: ${n.name} is already being loaded in ${ctx.owner}; stopped here`); return; }
      if (ctx.visited.has(id)) return;
      ctx.visited.add(id);
      if (n.type === 'connector') { step(n, ctx, depth, e, optional, group, 0, 0); return; }
      const body = isNamed(n) ? tok(compiledBody(p, ix, n)) : 0;
      const res = isSkillLike(n) ? fileViews(p, n).filter((v) => v.kind !== 'test' && v.kind !== 'script').reduce((s, v) => s + tok(v.content), 0) : 0;
      step(n, ctx, depth, e, optional, group, body, res);
      ctx.stack.add(id);
      for (const kind of ORDER) for (const oe of validOut(p, ix, n, kind)) {
        const t = ix.byId.get(oe.to);
        if (kind === 'REQUIRED' || kind === 'NEXT' || kind === 'PRELOAD') visit(t.id, ctx, depth + 1, oe, optional, group);
        else if (kind === 'OPTIONAL') { if (includeOptional) visit(t.id, ctx, depth + 1, oe, true, group); }
        else if (kind === 'TOOL') step(t, ctx, depth + 1, oe, optional, group, 0, 0);
        else if (kind === 'DELEGATE' || kind === 'FORK') visit(t.id, newCtx('subagent:' + t.name), depth + 1, oe, optional, null);
        else if (kind === 'PARALLEL') {
          step(t, ctx, depth + 1, oe, optional, t.id, 0, 0);
          const ws = validOut(p, ix, t, 'WORKER');
          if (!ws.length) warnings.push(`${t.name}: parallel node has no workers`);
          const agentW = ws.find((w) => ix.byId.get(w.to).type === 'agent');
          const sub = newCtx('subagent:' + (agentW ? ix.byId.get(agentW.to).name : 'worker#' + (++workers)));
          const ordered = agentW ? [agentW].concat(ws.filter((w) => w !== agentW)) : ws;
          for (const w of ordered) visit(w.to, sub, depth + 2, w, optional, t.id);
        }
      }
      ctx.stack.delete(id);
    };
    if (!ix.byId.has(startNodeId)) warnings.push('Unknown start node');
    else visit(startNodeId, main, 0, null, false, null);
    const subs = contexts.filter((c) => c !== main);
    return { steps, totals: { mainContext: main.total, maxSubagentContext: subs.reduce((m, c) => Math.max(m, c.total), 0),
      skillsLoaded: steps.filter((s) => isSkillLike(ix.byId.get(s.nodeId))).length }, warnings };
  }

  function validateName(name) {
    const s = String(name == null ? '' : name);
    const msgs = [];
    if (!s) return ['Name is required'];
    if (!NAME_RE.test(s)) msgs.push('Use lowercase letters, digits and single hyphens (kebab-case)');
    if (s.length > 64) msgs.push('At most 64 characters');
    if (/anthropic|claude/.test(s)) msgs.push('Names may not contain "anthropic" or "claude"');
    return msgs;
  }

  // ───────────────────────────── suggest links ─────────────────────────────
  // Proposes edges from plain-text mentions: where node A's description or body (outside generated blocks)
  // names node B as a whole token. Rules, from a review of real skill folders:
  //  - Direction: a sentence about when to load A itself ("Load before …", "Use after X", "(X and Y load it)",
  //    "whichever route made …") names A's callers, so the edge is B → A (reason 'reversed').
  //  - A name that is a plain word (no hyphen) counts only in `backticks` (else "git status" would match).
  //  - "…, not this skill" / "instead of" marks a hand-off elsewhere: skipped.
  //  - Low confidence (never pre-selected): the sentence names 3+ nodes (a list), is a table row or a quote,
  //    or has no linking verb. High confidence otherwise.
  //  - Kind: NEXT for then/next/after/hand off, REQUIRED for load/read/use/requires/must/before, else
  //    OPTIONAL; reversed "Use after X" is X → A NEXT; always one allowedKinds() permits.
  // One proposal per ordered pair (the best one); pairs that already have an edge are skipped.
  // Returns [{from, to, fromName, toName, kind, allowed, condition, sentence, count, confidence:'high'|'low', reason}].
  const NEXT_RE = /\b(then|next|afterwards?|after that|hands? (it )?(off|over)|continues? (with|to)|followed by|moves? on to)\b/i;
  const REQ_RE = /\b(loads?|reads?|uses?|requires?|needs?|must|always|first|before|calls?|runs?|follows?|starts?)\b/i;
  const LINK_RE = /\b(see|from|via|per)\b/i;
  const SELF_RE = /^(load|use|run|read)\s+(before|after|when|whenever|for|this|only)\b|\b(load|use|read)s? it\b|\bwhichever route\b/i;
  const NOT_RE = /\bnot this skill\b|\binstead of\b|\brather than\b/i;
  function suggestLinks(project) {
    const p = normalizeProject(project);
    const ix = index(p);
    const targets = p.nodes.filter((n) => n.type !== 'parallel' && n.name && n.name.length >= 3);
    const reOf = (nm) => (/-/.test(nm) ? new RegExp('(^|[^\\w-])(?:[\\w-]+:)?' + esc(nm) + '(?![\\w-])', 'g') : new RegExp('`(?:[\\w-]+:)?' + esc(nm) + '`', 'g'));
    const nameOf = (n) => (n.type === 'connector' ? (n.server || n.name) : n.name);
    const best = new Map();
    const put = (x) => {
      const k = x.from + '>' + x.to;
      const o = best.get(k);
      if (!o || (o.confidence === 'low' && x.confidence === 'high')) best.set(k, o ? Object.assign(x, { count: x.count + o.count }) : x);
      else o.count += x.count;
    };
    for (const a of p.nodes) {
      if (!(isSkillLike(a) || a.type === 'agent')) continue;
      let body = String(a.body || '');
      if (findBlock(body)) body = stripBlock(body);
      const r = findRes(body); if (r) body = body.slice(0, r.start) + body.slice(r.end);
      const text = String(a.description || '') + '\n' + (a.whenToUse ? a.whenToUse + '\n' : '') + body;
      const sentences = text.split(/(?<=[.!?;])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
      for (const b of targets) {
        if (b.id === a.id) continue;
        const re = reOf(nameOf(b));
        const hits = sentences.filter((s) => { re.lastIndex = 0; return re.test(s); });
        if (!hits.length) continue;
        const scored = hits.map((s) => {
          const names = targets.filter((t) => { const r2 = reOf(nameOf(t)); return r2.test(s); }).length;
          const bare = targets.reduce((t, n) => t.replace(reOf(nameOf(n)), ' '), s); // "first" in anatomy-first-aid is not a word
          const lowWhy = /^\|/.test(s) ? 'table row' : /^>/.test(s) ? 'quoted note' : names >= 3 ? 'list of ' + names + ' skills' : !(REQ_RE.test(bare) || NEXT_RE.test(bare) || LINK_RE.test(bare)) ? 'no linking word' : '';
          return { s, bare, names, lowWhy, not: NOT_RE.test(s), self: SELF_RE.test(s) };
        }).filter((h) => !h.not);
        if (!scored.length) continue;
        const h = scored.find((x) => x.self) || scored.find((x) => !x.lowWhy) || scored[0];
        let from = a, to = b, reason = h.lowWhy;
        if (h.self) { from = b; to = a; reason = 'reversed: the sentence says when to load ' + a.name; }
        if (ix.out(from.id).some((e) => e.to === to.id)) continue;
        const allowed = allowedKinds(from, to);
        if (!allowed.length) continue;
        const s = h.s;
        let kind = allowed.length === 1 ? allowed[0]
          : h.self ? (/\bafter\b/i.test(s) && allowed.includes('NEXT') ? 'NEXT' : allowed.includes('REQUIRED') ? 'REQUIRED' : allowed[0])
          : NEXT_RE.test(h.bare) && allowed.includes('NEXT') ? 'NEXT'
          : REQ_RE.test(h.bare) && allowed.includes('REQUIRED') ? 'REQUIRED'
          : allowed.includes('OPTIONAL') ? 'OPTIONAL' : allowed[0];
        if (!h.self && kind === 'REQUIRED' && allowed.includes('OPTIONAL') && new RegExp('\\bthe `?' + esc(nameOf(to)) + '`? (rule|section|step)', 'i').test(s)) kind = 'OPTIONAL';
        // "Topic words: `skill`" picks a skill by subject: it applies only when the subject comes up.
        if (!h.self && kind === 'REQUIRED' && allowed.includes('OPTIONAL') && new RegExp(':\\s*`?' + esc(nameOf(to)) + '`?\\s*($|\\()').test(s)) kind = 'OPTIONAL';
        let condition = '';
        if (kind === 'OPTIONAL' || kind === 'NEXT') {
          const m = /\b(if|when|whenever|unless|once)\b\s+([^.,;:()]{3,90})/i.exec(s);
          if (m) condition = (m[1] + ' ' + m[2]).trim().replace(/[,\s]+$/, '');
        }
        put({ from: from.id, to: to.id, fromName: nameOf(from), toName: nameOf(to), kind, allowed, condition,
          sentence: s.slice(0, 240), count: hits.length, confidence: h.self || !h.lowWhy ? 'high' : 'low', reason });
      }
    }
    return Array.from(best.values()).sort((x, y) => (x.confidence === y.confidence ? 0 : x.confidence === 'high' ? -1 : 1) || cmpStr(x.fromName, y.fromName) || cmpStr(x.toName, y.toName));
  }

  // ───────────────────────────── health ─────────────────────────────
  // One overview of a graph for people cleaning it up. Pure; ids refer to project nodes.
  // {entries:[ids], unlinked:[ids], similar:[{a,b,score}], large:[{id,tokens}], truncated:[ids],
  //  missingLinks:n (clear Suggest-links proposals not added), unsureLinks:n, skills:n, edges:n}
  function health(project) {
    const p = normalizeProject(project);
    const ix = index(p);
    const units = p.nodes.filter((n) => isSkillLike(n) || n.type === 'agent');
    const hasIn = new Set(), hasOut = new Set();
    for (const e of p.edges) if (ix.byId.has(e.from) && ix.byId.has(e.to)) { hasOut.add(e.from); hasIn.add(e.to); }
    const entries = units.filter((n) => hasOut.has(n.id) && !hasIn.has(n.id)).map((n) => n.id);
    const unlinked = units.filter((n) => !hasOut.has(n.id) && !hasIn.has(n.id)).map((n) => n.id);
    const toks = units.map((n) => ({ id: n.id, t: new Set(tokenize((n.description || '') + ' ' + (n.whenToUse || ''))) }));
    const similar = [];
    for (let i = 0; i < toks.length; i++) for (let j = i + 1; j < toks.length; j++) {
      const a = toks[i].t, b = toks[j].t;
      if (a.size < 4 || b.size < 4) continue;
      let inter = 0; for (const x of a) if (b.has(x)) inter++;
      const score = inter / (a.size + b.size - inter);
      if (score >= 0.5) similar.push({ a: toks[i].id, b: toks[j].id, score: Math.round(score * 100) / 100 });
    }
    similar.sort((x, y) => y.score - x.score);
    const bud = budgetP(p, ix);
    const large = Object.entries(bud.bodyTokens).filter(([, t]) => t > 5000).map(([id, tokens]) => ({ id, tokens })).sort((a, b) => b.tokens - a.tokens);
    const truncated = bud.perNode.filter((x) => x.truncated).map((x) => x.id);
    const sug = suggestLinks(p);
    return { skills: units.length, edges: p.edges.length, entries, unlinked, similar, large, truncated,
      missingLinks: sug.filter((s) => s.confidence === 'high').length, unsureLinks: sug.filter((s) => s.confidence !== 'high').length };
  }

  // Bulk edit: set one or more simple fields on many nodes at once (mutates `project`).
  // patch keys: domain, tier (number), status, target ('' = project default). Fields a node type does not
  // have are skipped. Returns the ids actually changed.
  const BULK_KEYS = { domain: (n) => isSkillLike(n) || n.type === 'agent', tier: isSkillLike, status: (n) => isSkillLike(n) || n.type === 'agent', target: isSkillLike };
  function applyToMany(project, ids, patch) {
    const want = new Set(ids || []), changed = [];
    for (const n of project.nodes || []) {
      if (!want.has(n.id)) continue;
      let did = false;
      for (const [k, v] of Object.entries(patch || {})) {
        if (!BULK_KEYS[k] || !BULK_KEYS[k](n)) continue;
        let val = v;
        if (k === 'tier') { val = Number(v); if (!Number.isFinite(val)) continue; }
        if (k === 'status' && !STATUSES.includes(val)) continue;
        if (k === 'target' && !['', 'portable', 'claude-code'].includes(val)) continue;
        if (n[k] !== val) { n[k] = val; did = true; }
      }
      if (did) changed.push(n.id);
    }
    return changed;
  }

  return {
    suggestLinks, health, applyToMany, HOOK_EVENTS,
    FORMAT, NODE_TYPES, EDGE_KINDS, KIND_STYLE, TYPE_STYLE, PORTABLE_KEYS: [...PORTABLE_KEYS], BLOCK_BEGIN: BEGIN, BLOCK_END: END,
    uid, newProject, newNode, newEdge, normalizeProject, allowedKinds, addEdge,
    parseFrontmatter, emitFrontmatter, generateLines, generateBlock, applyBlock, stripBlock,
    compileNode, compileProject, toJsonCanvas, importFiles, lint, applyFix, budget, autoLayout,
    descendants, renameNode, validateName,
    // phase 2
    FILE_KINDS, FILE_KIND_INFO, SECTION_SCHEMAS, RES_BEGIN, RES_END,
    inferKind, fileView, resourceLines, resourcesBlock, evalsJson,
    parseSections, getSection, setSection, sectionStatus, bodyFromSections, skillFromAnswers, isStructured,
    addToLibrary, attachLibrary, detachLibrary, libraryUsage,
    templateVars, matchRequest, dryRun, tokenize,
  };
});
