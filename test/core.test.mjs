import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const C = require('../src/core.js');

// ── helpers ──────────────────────────────────────────────────────────────
function build(meta = {}) {
  const p = C.newProject(Object.assign({ name: 'Data pipelines', pluginName: 'dp' }, meta));
  const N = {};
  const add = (key, type, props) => { const n = C.newNode(type, props); p.nodes.push(n); N[key] = n; return n; };
  const E = (a, b, kind, props = {}) => {
    const r = C.addEdge(p, N[a].id, N[b].id, kind);
    assert.ok(r.edge, `edge ${a}->${b} ${kind}: ${r.error}`);
    Object.assign(r.edge, props);
    return r.edge;
  };
  return { p, N, add, E };
}

// A rich sample exercising every feature that must round-trip.
function sample(meta = {}) {
  const g = build(meta);
  const { add, E } = g;
  add('router', 'router', { name: 'dp-router', domain: 'dp', description: 'Entry point for all data pipeline work: routes to QC, loading and reporting skills.', body: '# Data pipelines\n\nPick the right sub-skill for the task.\n\n## Notes\nSee dp-qc-row-counts for row checks.\n', status: 'active' });
  add('qc', 'skill', { name: 'dp-qc-row-counts', domain: 'dp', description: 'Compare row counts between source and target tables: report mismatches.', whenToUse: 'after any load job finishes', body: '# Row counts\n\nRun the R script.\n', files: [{ path: 'scripts/row_counts.R', content: 'library(DBI)\n' }, { path: 'references/notes.md', content: '# notes\n' }], license: 'MIT', metadata: { author: 'jk' } });
  add('cc', 'skill', { name: 'dp-load', domain: 'dp', target: 'claude-code', description: 'Load staged files into the warehouse with bulk insert and validation.', whenToUse: 'a new extract lands in staging', cc: { userInvocable: false, model: 'sonnet', effort: 'high', allowedTools: 'Bash(git add:*), Read', background: true }, extraFrontmatter: { hooks: '\n  pre: echo hi', 'argument-hint': '"[table]"' }, body: 'Load things.\n' });
  add('ref', 'ref', { name: 'dp-sql-style-ref', domain: 'dp', description: 'SQL style conventions for the warehouse: naming, CTEs, formatting rules.', tier: 3, body: '# SQL style\n' });
  add('meta', 'meta', { name: 'meta-dp-new-skill', domain: 'meta', description: 'Scaffolds a new data pipeline skill folder with the house template.', body: '' });
  add('rep', 'skill', { name: 'dp-report', domain: 'dp', description: 'Build the weekly pipeline health report in Quarto for management.', status: 'deprecated', body: '# Report\n\nRender it.\n\n<!-- skillgraph:begin v1 | stale -->\nold\n<!-- skillgraph:end -->\n\nTail text.\n' });
  add('agent', 'agent', { name: 'dp-table-checker', description: 'Subagent that checks one table end to end and reports a summary row.', tools: 'Read, Grep, Bash', model: 'haiku', body: 'You check one table.\n', extraFrontmatter: { color: 'blue' } });
  add('agent2', 'agent', { name: 'dp-fixer', description: 'Subagent that proposes SQL fixes for failed checks, one table at a time.', body: '' });
  add('sql', 'connector', { name: 'SQL Server', server: 'sqlserver', tools: ['query', 'schema'], command: 'npx', args: ['-y', 'mssql-mcp'], mcpExtra: { env: { A: '1' } } });
  add('web', 'connector', { name: 'Docs', server: 'docs', tools: [], url: 'https://example.com/mcp' });
  add('par', 'parallel', { name: 'per table', per: 'source table', maxConcurrent: 4, join: 'all', joinAction: 'report failures in one table.' });
  add('par2', 'parallel', { name: 'race', per: 'mirror', maxConcurrent: 3, join: 'first' });
  E('router', 'qc', 'REQUIRED', { condition: 'check counts' });
  E('router', 'cc', 'REQUIRED', { condition: 'when loading new data.', order: 1 });
  E('router', 'ref', 'OPTIONAL', { condition: 'writing SQL' });
  E('router', 'par', 'PARALLEL', { condition: 'when more than three tables changed' });
  E('router', 'agent2', 'DELEGATE', { condition: 'fix failures' });
  E('router', 'sql', 'TOOL', { condition: 'inspect the schema', tool: 'schema' });
  E('router', 'web', 'TOOL');
  E('router', 'rep', 'NEXT', { condition: 'weekly' });
  E('qc', 'sql', 'TOOL', { condition: 'run counts' });
  E('qc', 'ref', 'OPTIONAL', { condition: 'if the query is slow' });
  E('qc', 'par2', 'PARALLEL');
  E('cc', 'agent', 'FORK');
  E('par', 'agent', 'WORKER');
  E('par', 'qc', 'WORKER');
  E('par', 'ref', 'WORKER');
  E('par2', 'qc', 'WORKER');
  E('agent', 'ref', 'PRELOAD');
  E('agent', 'qc', 'PRELOAD');
  E('agent', 'sql', 'TOOL', { tool: 'query' });
  E('agent', 'agent2', 'DELEGATE', { condition: 'when a fix is needed' });
  E('meta', 'qc', 'CREATES');
  E('meta', 'rep', 'REQUIRED');
  return g;
}

const strip = (files) => { const o = { ...files }; delete o['skillgraph.json']; delete o['skillgraph.canvas']; return o; };
const codes = (issues) => new Set(issues.map((i) => i.code));

// ── frontmatter ──────────────────────────────────────────────────────────
test('parseFrontmatter: subset features', () => {
  const t = [
    '---',
    'name: my-skill',
    '# a comment',
    'description: "Does: things # really"',
    'single: \'it\'\'s ok\'',
    'lit: |',
    '  line one',
    '    indented',
    '',
    '  line three',
    'fold: >-',
    '  folded',
    '  text',
    '',
    '  para',
    'keep: |+',
    '  k',
    '',
    'list:',
    '  - a',
    '  - "b: c"',
    'flow: [x, \'y z\', 3]',
    'flag: true',
    'num: 42',
    'ver: 1.0',
    'plain: hello world # trailing comment',
    'metadata:',
    '  author: "jk"',
    '  tier: "1"',
    'hooks:',
    '  pre:',
    '    - echo hi',
    '---',
    '# Body',
  ].join('\n');
  const r = C.parseFrontmatter(t);
  assert.equal(r.data.name, 'my-skill');
  assert.equal(r.data.description, 'Does: things # really');
  assert.equal(r.data.single, "it's ok");
  assert.equal(r.data.lit, 'line one\n  indented\n\nline three\n');
  assert.equal(r.data.fold, 'folded text\npara');
  assert.equal(r.data.keep, 'k\n\n');
  assert.deepEqual(r.data.list, ['a', 'b: c']);
  assert.deepEqual(r.data.flow, ['x', 'y z', 3]);
  assert.equal(r.data.flag, true);
  assert.equal(r.data.num, 42);
  assert.equal(r.data.plain, 'hello world');
  assert.deepEqual(r.data.metadata, { author: 'jk', tier: '1' });
  assert.equal(r.raw.hooks, '\n  pre:\n    - echo hi');
  assert.equal(r.raw.ver, '1.0');
  assert.deepEqual(r.order.slice(0, 3), ['name', 'description', 'single']);
  assert.equal(r.body, '# Body');
  assert.ok(!r.order.includes('# a comment'));
});

test('parseFrontmatter: no frontmatter, CRLF, multi-line quoted', () => {
  assert.deepEqual(C.parseFrontmatter('# hi\n').data, {});
  assert.equal(C.parseFrontmatter('# hi\n').body, '# hi\n');
  const r = C.parseFrontmatter('---\r\nname: a\r\ndescription: "one\r\n  two"\r\n---\r\nbody');
  assert.equal(r.data.description, 'one two');
  assert.equal(r.body, 'body');
});

test('emit → parse round-trip preserves values and unknown raw keys', () => {
  const entries = [
    ['name', 'x-skill'],
    ['description', 'Has: colon, "quotes", # hash and\nnewline'],
    ['plain', 'simple text'],
    ['yesish', 'yes'],
    ['numish', '1.5'],
    ['indicator', '- dash'],
    ['flag', false],
    ['n', 7],
    ['list', ['a', 'b: c', 'true']],
    ['hooks', { $raw: '\n  pre:\n    - echo "hi"' }],
    ['compat', { $raw: 'Requires Python 3' }],
    ['metadata', { 'skillgraph-tier': '1', author: 'jk' }],
  ];
  const text = C.emitFrontmatter(entries);
  assert.ok(text.startsWith('---\n') && text.endsWith('---\n'));
  assert.match(text, /^description: "Has: colon/m);
  assert.match(text, /^plain: simple text$/m);
  assert.match(text, /^  skillgraph-tier: "1"$/m);
  const r = C.parseFrontmatter(text);
  assert.equal(r.data.description, entries[1][1]);
  assert.equal(r.data.plain, 'simple text');
  assert.equal(r.data.yesish, 'yes');
  assert.equal(r.data.numish, '1.5');
  assert.equal(r.data.indicator, '- dash');
  assert.equal(r.data.flag, false);
  assert.equal(r.data.n, 7);
  assert.deepEqual(r.data.list, ['a', 'b: c', 'true']);
  assert.equal(r.raw.hooks, entries[9][1].$raw);
  assert.equal(r.raw.compat, 'Requires Python 3');
  assert.deepEqual(r.data.metadata, { 'skillgraph-tier': '1', author: 'jk' });
  assert.deepEqual(r.order, entries.map((e) => e[0]));
  // re-emitting raw values reproduces identical text
  const again = C.emitFrontmatter(r.order.map((k) => [k, { $raw: r.raw[k] }]));
  assert.equal(again, text);
});

// ── edge matrix ─────────────────────────────────────────────────────────
test('allowedKinds matrix', () => {
  const n = (type) => C.newNode(type);
  assert.deepEqual(C.allowedKinds(n('skill'), n('skill')), ['REQUIRED', 'OPTIONAL', 'NEXT']);
  assert.deepEqual(C.allowedKinds(n('router'), n('ref')), ['OPTIONAL', 'REQUIRED']);
  assert.deepEqual(C.allowedKinds(n('skill'), n('router')), ['NEXT', 'OPTIONAL']);
  assert.deepEqual(C.allowedKinds(n('skill'), n('agent')), ['DELEGATE', 'FORK']);
  assert.deepEqual(C.allowedKinds(n('skill'), n('parallel')), ['PARALLEL']);
  assert.deepEqual(C.allowedKinds(n('agent'), n('connector')), ['TOOL']);
  assert.deepEqual(C.allowedKinds(n('parallel'), n('ref')), ['WORKER']);
  assert.deepEqual(C.allowedKinds(n('parallel'), n('agent')), ['WORKER']);
  assert.deepEqual(C.allowedKinds(n('agent'), n('meta')), ['PRELOAD']);
  assert.deepEqual(C.allowedKinds(n('agent'), n('agent')), ['DELEGATE']);
  assert.deepEqual(C.allowedKinds(n('meta'), n('skill')), ['REQUIRED', 'OPTIONAL', 'NEXT', 'CREATES']);
  assert.deepEqual(C.allowedKinds(n('meta'), n('parallel')), ['PARALLEL']);
  assert.deepEqual(C.allowedKinds(n('ref'), n('skill')), []);
  assert.deepEqual(C.allowedKinds(n('ref'), n('connector')), ['TOOL']);
  assert.deepEqual(C.allowedKinds(n('connector'), n('skill')), []);
  const s = n('skill');
  assert.deepEqual(C.allowedKinds(s, s), []);
});

test('addEdge validation', () => {
  const { p, N, add } = build();
  add('a', 'skill', { name: 'dp-a' }); add('r', 'ref', { name: 'dp-r' }); add('P', 'parallel'); add('g1', 'agent'); add('g2', 'agent', { name: 'other' });
  assert.equal(C.addEdge(p, N.a.id, N.r.id).edge.kind, 'OPTIONAL');
  assert.ok(C.addEdge(p, N.a.id, N.r.id, 'OPTIONAL').error);
  assert.ok(C.addEdge(p, N.r.id, N.a.id).error);
  assert.ok(C.addEdge(p, N.a.id, N.r.id, 'NEXT').error);
  assert.ok(C.addEdge(p, N.P.id, N.g1.id).edge);
  assert.ok(C.addEdge(p, N.P.id, N.g2.id).error);
  assert.equal(C.addEdge(p, N.P.id, N.a.id).edge.order, 1);
});

// ── generated block ─────────────────────────────────────────────────────
test('generateLines: every edge kind, order and texts', () => {
  const { p, N } = sample();
  const lines = C.generateLines(p, N.router.id);
  assert.deepEqual(lines, [
    '**REQUIRED SUB-SKILL:** Use `dp-qc-row-counts` to check counts.',
    '**REQUIRED SUB-SKILL:** Use `dp-load` when loading new data.',
    '**OPTIONAL SUB-SKILL:** Use `dp-sql-style-ref` when writing SQL.',
    '**PARALLEL:** When more than three tables changed, for each source table, launch one `dp-table-checker` subagent (at most 4 at a time; issue the Agent calls together in a single message). Each subagent applies `dp-qc-row-counts`, then `dp-sql-style-ref`. Wait for all subagents to finish, then report failures in one table.',
    '**DELEGATE:** Hand off to the `dp-fixer` subagent to fix failures.',
    '**TOOL:** Use the `docs` MCP server.',
    '**TOOL:** Use `sqlserver:schema` to inspect the schema.',
    '**NEXT:** When this skill is complete, continue with `dp-report` (weekly).',
  ]);
  assert.deepEqual(C.generateLines(p, N.qc.id), [
    '**OPTIONAL SUB-SKILL:** Use `dp-sql-style-ref` if the query is slow.',
    '**PARALLEL:** For each mirror, launch one subagent (at most 3 at a time; issue the Agent calls together in a single message). Each subagent applies `dp-qc-row-counts`. Use the first successful result and stop waiting for the rest.',
    '**TOOL:** Use `sqlserver:query`, `sqlserver:schema` to run counts.',
  ]);
  // agents: DELEGATE / TOOL only (PRELOAD is frontmatter)
  assert.deepEqual(C.generateLines(p, N.agent.id), [
    '**DELEGATE:** Hand off to the `dp-fixer` subagent when a fix is needed.',
    '**TOOL:** Use `sqlserver:query`.',
  ]);
  // FORK / CREATES produce no lines; meta REQUIRED with empty condition
  assert.deepEqual(C.generateLines(p, N.cc.id), []);
  assert.deepEqual(C.generateLines(p, N.meta.id), ['**REQUIRED SUB-SKILL:** Use `dp-report` as part of this workflow.']);
});

test('generateLines: empty conditions, join none, no workers, cond connectives', () => {
  const { p, N, add, E } = build();
  add('a', 'skill', { name: 'dp-a' }); add('b', 'skill', { name: 'dp-b' }); add('g', 'agent', { name: 'dp-g' });
  add('P', 'parallel', { per: '', join: 'none', joinAction: 'ignored' });
  E('a', 'b', 'OPTIONAL'); E('a', 'g', 'DELEGATE'); E('a', 'P', 'PARALLEL'); E('P', 'g', 'WORKER');
  assert.deepEqual(C.generateLines(p, N.a.id), [
    '**OPTIONAL SUB-SKILL:** Use `dp-b` when it is relevant.',
    '**PARALLEL:** For each item, launch one `dp-g` subagent (at most 5 at a time; issue the Agent calls together in a single message). Each subagent applies the instructions above. Do not wait for the results.',
    '**DELEGATE:** Hand off to the `dp-g` subagent.',
  ]);
  const e = p.edges[0];
  const line = (c) => { e.condition = c; return C.generateLines(p, N.a.id).find((l) => l.includes('`dp-b`')); };
  assert.equal(line('If it rains...'), '**OPTIONAL SUB-SKILL:** Use `dp-b` If it rains.');
  assert.equal(line('  the data\n is   big. '), '**OPTIONAL SUB-SKILL:** Use `dp-b` when the data is big.');
  assert.equal(line('tomorrow comes'), '**OPTIONAL SUB-SKILL:** Use `dp-b` when tomorrow comes.');
  for (const w of ['when', 'if', 'before', 'after', 'for', 'to', 'while', 'once', 'unless', 'as', 'whenever', 'during', 'on'])
    assert.equal(line(w + ' x'), `**OPTIONAL SUB-SKILL:** Use \`dp-b\` ${w} x.`);
  e.kind = 'REQUIRED';
  assert.equal(line(''), '**REQUIRED SUB-SKILL:** Use `dp-b` as part of this workflow.');
  assert.equal(line('build it'), '**REQUIRED SUB-SKILL:** Use `dp-b` to build it.');
  e.kind = 'NEXT';
  assert.equal(line('if needed.'), '**NEXT:** When this skill is complete, continue with `dp-b` (if needed).');
});

test('namespaceRefs on/off', () => {
  const { p, N } = sample({ namespaceRefs: true });
  const lines = C.generateLines(p, N.router.id);
  assert.equal(lines[0], '**REQUIRED SUB-SKILL:** Use `dp:dp-qc-row-counts` to check counts.');
  assert.match(lines[3], /launch one `dp:dp-table-checker` subagent.*applies `dp:dp-qc-row-counts`, then `dp:dp-sql-style-ref`/);
  assert.match(lines[6], /`sqlserver:schema`/); // connector refs never namespaced
  const agentMd = C.compileNode(p, N.agent.id).text;
  assert.match(agentMd, /skills:\n  - "dp:dp-qc-row-counts"\n  - "dp:dp-sql-style-ref"/);
  assert.match(C.compileNode(p, N.cc.id).text, /^agent: "dp:dp-table-checker"$/m);
  p.project.namespaceRefs = false;
  assert.equal(C.generateLines(p, N.router.id)[0], '**REQUIRED SUB-SKILL:** Use `dp-qc-row-counts` to check counts.');
  assert.match(C.compileNode(p, N.cc.id).text, /^agent: dp-table-checker$/m);
});

test('applyBlock placement rules', () => {
  const B = '<!-- skillgraph:begin v1 | x -->\nL\n<!-- skillgraph:end -->';
  assert.equal(C.applyBlock('# Title\n\nPara one\nstill para\n\nMore.\n', B), `# Title\n\nPara one\nstill para\n\n${B}\n\nMore.\n`);
  assert.equal(C.applyBlock('\n\n# Title\n\n\nPara\n', B), `\n\n# Title\n\n\nPara\n\n${B}\n`);
  assert.equal(C.applyBlock('Just a paragraph\nhere\nNext para?\n\nTwo', B), `Just a paragraph\nhere\nNext para?\n\n${B}\n\nTwo`);
  assert.equal(C.applyBlock('# Only heading', B), `# Only heading\n\n${B}\n`);
  assert.equal(C.applyBlock('', B), B + '\n');
  assert.equal(C.applyBlock('   \n', B), B + '\n');
  // existing markers replaced in place, even with a different header comment
  const withOld = 'Intro\n\n<!-- skillgraph:begin v1 | old text -->\nstale\n<!-- skillgraph:end -->\n\nTail\n';
  assert.equal(C.applyBlock(withOld, B), `Intro\n\n${B}\n\nTail\n`);
  // removal when there are no lines
  assert.equal(C.applyBlock(withOld, ''), 'Intro\n\nTail\n');
  assert.equal(C.stripBlock(withOld), 'Intro\n\nTail\n');
  assert.equal(C.stripBlock('Intro\n\n\n' + B + '\n\n\n\nTail'), 'Intro\n\nTail');
  assert.equal(C.applyBlock('No block here\n', ''), 'No block here\n');
  // idempotent
  const once = C.applyBlock('# T\n\nP\n\nQ\n', B);
  assert.equal(C.applyBlock(once, B), once);
});

test('generateBlock format and compile idempotence', () => {
  const { p, N } = sample();
  const blk = C.generateBlock(p, N.router.id);
  const ls = blk.split('\n');
  assert.equal(ls[0], '<!-- skillgraph:begin v1 | generated from the skill graph; edit edges there, not here -->');
  assert.equal(ls[1], '## Sub-skills and handoffs');
  assert.equal(ls[ls.length - 1], '<!-- skillgraph:end -->');
  assert.equal(C.generateBlock(p, N.cc.id), '');
  const a = C.compileProject(p), b = C.compileProject(p);
  assert.deepEqual(a, b);
  // feeding compiled bodies back in is stable
  for (const n of p.nodes) if (n.body !== undefined) {
    const r = C.compileNode(p, n.id);
    if (!r) continue;
    n.body = C.parseFrontmatter(r.text).body;
  }
  assert.deepEqual(strip(C.compileProject(p)), strip(a));
  // stale block in dp-report is removed (no lines) and surrounding text joined
  const rep = a['skills/dp-report/SKILL.md'];
  assert.ok(!rep.includes('skillgraph:begin'));
  assert.match(rep, /Render it\.\n\nTail text\.\n$/);
});

// ── frontmatter targets ─────────────────────────────────────────────────
test('portable vs claude-code frontmatter', () => {
  const { p, N } = sample();
  const qc = C.compileNode(p, N.qc.id).text;
  assert.equal(qc.split('\n---\n')[0] + '\n---\n', [
    '---',
    'name: dp-qc-row-counts',
    'description: "Compare row counts between source and target tables: report mismatches. Use when: after any load job finishes"',
    'license: MIT',
    'metadata:',
    '  author: "jk"',
    '  skillgraph-type: "skill"',
    '  skillgraph-tier: "1"',
    '  skillgraph-status: "draft"',
    `  skillgraph-id: "${N.qc.id}"`,
    '---',
    '',
  ].join('\n'));
  assert.ok(!/when_to_use|context:|user-invocable/.test(qc));
  const cc = C.compileNode(p, N.cc.id).text;
  const keys = C.parseFrontmatter(cc).order;
  assert.deepEqual(keys, ['name', 'description', 'when_to_use', 'user-invocable', 'context', 'agent', 'background', 'model', 'effort', 'allowed-tools', 'hooks', 'argument-hint', 'metadata']);
  const d = C.parseFrontmatter(cc).data;
  assert.equal(d.description, 'Load staged files into the warehouse with bulk insert and validation.');
  assert.equal(d.when_to_use, 'a new extract lands in staging');
  assert.equal(d['user-invocable'], false);
  assert.equal(d.context, 'fork');
  assert.equal(d.agent, 'dp-table-checker');
  assert.equal(d.background, true);
  assert.equal(d['allowed-tools'], 'Bash(git add:*), Read');
  // same node compiled portable: FORK + cc keys dropped, non-portable extras dropped, whenToUse merged
  N.cc.target = 'portable';
  const port = C.parseFrontmatter(C.compileNode(p, N.cc.id).text);
  assert.deepEqual(port.order, ['name', 'description', 'metadata']);
  assert.match(port.data.description, / Use when: a new extract lands in staging$/);
  N.cc.extraFrontmatter.compatibility = 'Python 3';
  assert.deepEqual(C.parseFrontmatter(C.compileNode(p, N.cc.id).text).order, ['name', 'description', 'compatibility', 'metadata']);
  assert.ok(C.lint(p).some((i) => i.code === 'portable-key' && i.nodeId === N.cc.id));
});

test('agent file and project outputs', () => {
  const { p, N } = sample();
  const out = C.compileProject(p);
  assert.deepEqual(Object.keys(out).sort(), [
    '.claude-plugin/plugin.json', '.mcp.json', 'agents/dp-fixer.md', 'agents/dp-table-checker.md',
    'skillgraph.canvas', 'skillgraph.json',
    'skills/dp-load/SKILL.md', 'skills/dp-qc-row-counts/SKILL.md', 'skills/dp-qc-row-counts/references/notes.md',
    'skills/dp-qc-row-counts/scripts/row_counts.R', 'skills/dp-report/SKILL.md', 'skills/dp-router/SKILL.md',
    'skills/dp-sql-style-ref/SKILL.md', 'skills/meta-dp-new-skill/SKILL.md',
  ]);
  assert.deepEqual(JSON.parse(out['.claude-plugin/plugin.json']), { name: 'dp', version: '0.1.0', description: '' });
  assert.deepEqual(JSON.parse(out['.mcp.json']), { mcpServers: { docs: { type: 'http', url: 'https://example.com/mcp' }, sqlserver: { command: 'npx', args: ['-y', 'mssql-mcp'], env: { A: '1' } } } });
  const ag = out['agents/dp-table-checker.md'];
  assert.ok(ag.startsWith('---\nname: dp-table-checker\ndescription: Subagent that checks one table end to end and reports a summary row.\ntools: Read, Grep, Bash\nmodel: haiku\nskills:\n  - dp-qc-row-counts\n  - dp-sql-style-ref\nmcpServers:\n  - sqlserver\ncolor: blue\n---\n\nYou check one table.\n\n<!-- skillgraph:begin'));
  const sg = JSON.parse(out['skillgraph.json']);
  assert.equal(sg.format, 'skillgraph/1');
  assert.equal(sg.nodes.length, p.nodes.length);
  const cv = JSON.parse(out['skillgraph.canvas']);
  const qcNode = cv.nodes.find((n) => n.id === N.qc.id);
  assert.equal(qcNode.type, 'file');
  assert.equal(qcNode.file, 'skills/dp-qc-row-counts/SKILL.md');
  assert.equal(cv.nodes.find((n) => n.id === N.agent.id).file, 'agents/dp-table-checker.md');
  assert.equal(cv.nodes.find((n) => n.id === N.sql.id).type, 'text');
  assert.equal(cv.nodes.find((n) => n.id === N.par.id).type, 'text');
  const e = cv.edges.find((x) => x.label === 'REQUIRED: check counts');
  assert.ok(e && e.fromSide === 'right' && e.toSide === 'left' && e.color === C.KIND_STYLE.REQUIRED.color);
  assert.equal(cv.edges.length, p.edges.length);
  for (const n of cv.nodes) for (const k of ['id', 'type', 'x', 'y', 'width', 'height']) assert.ok(k in n);
});

// ── round trips ─────────────────────────────────────────────────────────
for (const ns of [false, true]) {
  test(`round-trip compile → import → compile with skillgraph.json (namespaceRefs=${ns})`, () => {
    const { p } = sample({ namespaceRefs: ns });
    C.autoLayout(p);
    const a = C.compileProject(p);
    const { project, warnings } = C.importFiles(a);
    assert.deepEqual(warnings, []);
    const b = C.compileProject(project);
    assert.deepEqual(b, a);
    // with a root folder prefix (as from a zip) too
    const pref = {};
    for (const [k, v] of Object.entries(a)) pref['dp/' + k] = v;
    assert.deepEqual(C.compileProject(C.importFiles(pref).project), a);
  });

  test(`round-trip compile → import → compile without skillgraph.json (namespaceRefs=${ns})`, () => {
    const { p } = sample({ namespaceRefs: ns });
    const a = C.compileProject(p);
    const { project, warnings } = C.importFiles(strip(a));
    assert.deepEqual(warnings, []);
    assert.equal(project.project.namespaceRefs, ns);
    const b = C.compileProject(project);
    assert.deepEqual(strip(b), strip(a));
    // and stable from there on, including skillgraph.json / canvas
    const c = C.compileProject(C.importFiles(b).project);
    assert.deepEqual(c, b);
  });
}

test('import with claude-code default target and without plugin.json', () => {
  const { p } = sample();
  p.project.defaultTarget = 'claude-code';
  for (const n of p.nodes) if (n.target !== undefined) n.target = '';
  p.nodes.find((n) => n.name === 'dp-qc-row-counts').target = 'portable';
  const a = strip(C.compileProject(p));
  delete a['.claude-plugin/plugin.json'];
  const { project, warnings } = C.importFiles(a);
  assert.deepEqual(warnings, []);
  assert.ok(project.nodes.some((n) => n.name === 'dp-load' && (n.target || project.project.defaultTarget) === 'claude-code'));
  const b = strip(C.compileProject(project));
  delete b['.claude-plugin/plugin.json'];
  assert.deepEqual(b, a);
});

test('import with skillgraph.json: edited file wins for content, JSON for edges', () => {
  const { p, N } = sample();
  const a = C.compileProject(p);
  const path = 'skills/dp-qc-row-counts/SKILL.md';
  const edited = { ...a, [path]: a[path].replace('Run the R script.', 'Run the R script twice.').replace('scripts/row_counts.R', 'x'),
    'skills/dp-qc-row-counts/scripts/row_counts.R': 'library(DBI)\n# v2\n' };
  const { project, warnings } = C.importFiles(edited);
  const qc = project.nodes.find((n) => n.id === N.qc.id);
  assert.match(qc.body, /twice/);
  assert.equal(qc.whenToUse, 'after any load job finishes');
  assert.equal(qc.files.find((f) => f.path === 'scripts/row_counts.R').content, 'library(DBI)\n# v2\n');
  assert.ok(warnings.some((w) => /dp-qc-row-counts: SKILL.md differs/.test(w)));
  assert.ok(warnings.some((w) => /files differ/.test(w)));
  assert.equal(project.edges.length, p.edges.length);
  // tampered block → warning, graph kept
  const t2 = { ...a, [path]: a[path].replace('if the query is slow', 'if slow') };
  const r2 = C.importFiles(t2);
  assert.ok(r2.warnings.some((w) => /generated block differs/.test(w)));
  assert.equal(C.compileProject(r2.project)[path], a[path]);
});

test('import foreign skills: single SKILL.md, inference, unknown refs', () => {
  const md = '---\nname: acme-ingest-router\ndescription: Routes ingest work.\nauthor: me\n---\n# Ingest\n\nHello.\n\n' +
    '<!-- skillgraph:begin v1 | x -->\n## Sub-skills and handoffs\n**REQUIRED SUB-SKILL:** Use `acme-missing` to do it.\nweird line\n<!-- skillgraph:end -->\n';
  const { project, warnings } = C.importFiles({ 'SKILL.md': md, 'scripts/a.py': 'print(1)\n' });
  const n = project.nodes[0];
  assert.equal(n.type, 'router');
  assert.equal(n.domain, 'acme');
  assert.deepEqual(n.files, [{ path: 'scripts/a.py', content: 'print(1)\n' }]);
  assert.equal(n.extraFrontmatter.author, 'me');
  assert.equal(project.project.defaultTarget, 'claude-code'); // non-portable key present
  assert.ok(warnings.some((w) => /unknown skill "acme-missing"/.test(w)));
  assert.ok(warnings.some((w) => /unrecognized line/.test(w)));
  const r = C.importFiles({ '.claude/skills/acme-x-ref/SKILL.md': '---\nname: acme-x-ref\ndescription: x\n---\nBody\n', '.claude/skills/meta-acme/SKILL.md': '---\nname: meta-acme\ndescription: y\n---\n' });
  assert.deepEqual(r.project.nodes.map((x) => x.type).sort(), ['meta', 'ref']);
  for (const x of r.project.nodes) assert.ok(Number.isFinite(x.x) && Number.isFinite(x.y));
});

// ── lint ────────────────────────────────────────────────────────────────
function cleanSample() {
  const { p, N, add, E } = build();
  add('r', 'router', { name: 'dp-router', domain: 'dp', description: 'Routes every data pipeline request to the right skill in this plugin.', body: '# Router\n\nRoutes.\n' });
  add('a', 'skill', { name: 'dp-load', domain: 'dp', description: 'Loads staged extract files into the warehouse with validation steps.', body: 'Load.\n' });
  add('b', 'ref', { name: 'dp-style-ref', domain: 'dp', description: 'Style conventions for SQL and R code used across pipeline skills.' });
  add('g', 'agent', { name: 'dp-checker', description: 'Checks one table end to end and reports a one-row summary.' });
  add('c', 'connector', { name: 'sql', server: 'sqlserver' });
  add('P', 'parallel', { per: 'table', resultSchema: 'one summary row per table' });
  E('r', 'a', 'REQUIRED'); E('a', 'b', 'OPTIONAL', { condition: 'writing SQL' }); E('a', 'P', 'PARALLEL'); E('P', 'g', 'WORKER'); E('P', 'b', 'WORKER');
  E('g', 'c', 'TOOL'); E('g', 'b', 'PRELOAD');
  return { p, N, add, E };
}

test('lint: clean sample has no issues', () => {
  const { p } = cleanSample();
  assert.deepEqual(C.lint(p), []);
});

test('lint: every rule fires on a crafted case', () => {
  const fire = (code, mutate) => {
    const g = cleanSample();
    mutate(g);
    const is = C.lint(g.p);
    assert.ok(codes(is).has(code), `${code} expected, got ${[...codes(is)].join(',')}`);
    return is.filter((i) => i.code === code);
  };
  fire('name-format', ({ N }) => { N.a.name = 'Dp_Load'; });
  fire('name-format', ({ N }) => { N.a.name = 'dp-' + 'x'.repeat(70); });
  fire('name-reserved', ({ N }) => { N.a.name = 'dp-claude-load'; });
  assert.equal(fire('name-duplicate', ({ N }) => { N.g.name = 'dp-load'; }).length, 2);
  fire('name-prefix', ({ N }) => { N.a.name = 'load-stuff'; });
  fire('desc-missing', ({ N }) => { N.a.description = ' '; });
  fire('desc-too-long', ({ N }) => { N.a.description = 'x'.repeat(1000); N.a.whenToUse = 'y'.repeat(30); });
  fire('desc-vague', ({ N }) => { N.a.description = 'Loads data.'; });
  fire('listing-too-long', ({ N }) => { N.a.target = 'claude-code'; N.a.description = 'x'.repeat(1000); N.a.whenToUse = 'y'.repeat(600); });
  fire('body-too-long', ({ N }) => { N.a.body = 'line\n'.repeat(501); });
  fire('block-late', ({ N }) => { N.a.body = 'x'.repeat(20001); });
  fire('portable-key', ({ N }) => { N.a.cc.model = 'opus'; });
  fire('portable-key', ({ N }) => { N.a.extraFrontmatter.hooks = 'x'; });
  fire('portable-key', ({ N, E }) => { E('a', 'g', 'FORK'); });
  fire('invalid-edge', ({ p, N }) => { p.edges.push(C.newEdge(N.b.id, N.a.id, 'REQUIRED')); });
  fire('invalid-edge', ({ p, N }) => { p.edges.push(C.newEdge(N.a.id, 'n_missing', 'REQUIRED')); });
  fire('dead-edge', ({ N }) => { N.a.cc.disableModelInvocation = true; N.a.target = 'claude-code'; });
  fire('cycle', ({ E }) => { E('a', 'r', 'NEXT'); });
  fire('untracked-ref', ({ N }) => { N.r.body += '\nAlso see dp-checker and `dp:dp-style-ref`.\n'; });
  fire('optional-no-condition', ({ p }) => { p.edges[1].condition = ''; });
  fire('parallel-no-worker', ({ p, N }) => { p.edges = p.edges.filter((e) => e.from !== N.P.id); });
  fire('parallel-orphan', ({ p }) => { p.edges = p.edges.filter((e) => e.kind !== 'PARALLEL'); });
  fire('parallel-max', ({ N }) => { N.P.maxConcurrent = 21; });
  fire('parallel-max', ({ N }) => { N.P.maxConcurrent = 0; });
  fire('nesting-depth', ({ add, E }) => {
    add('g2', 'agent', { name: 'dp-g2' }); add('g3', 'agent', { name: 'dp-g3' }); add('g4', 'agent', { name: 'dp-g4' });
    E('g', 'g2', 'DELEGATE'); E('g2', 'g3', 'DELEGATE'); E('g3', 'g4', 'DELEGATE');
  });
  fire('fork-multiple', ({ N, add, E }) => { N.a.target = 'claude-code'; add('h', 'agent', { name: 'dp-h' }); E('a', 'g', 'FORK'); E('a', 'h', 'FORK'); });
  fire('preload-max', ({ N, add, E }) => { for (let i = 0; i < 33; i++) { add('s' + i, 'skill', { name: 'dp-s' + i }); E('g', 's' + i, 'PRELOAD'); } });
  fire('connector-no-server', ({ N }) => { N.c.server = ''; });
  fire('orphan', ({ add }) => { add('o', 'skill', { name: 'dp-lonely', domain: 'dp', description: 'A skill nobody links to, which should be flagged as orphan.' }); });
  fire('budget', ({ p }) => { p.project.contextTokens = 1000; });
  fire('deprecated-target', ({ N }) => { N.a.status = 'deprecated'; });
  // three DELEGATE levels is fine
  const g = cleanSample();
  g.add('g2', 'agent', { name: 'dp-g2', description: 'Second level agent with a long enough description here.' });
  g.add('g3', 'agent', { name: 'dp-g3', description: 'Third level agent with a long enough description here too.' });
  g.E('g', 'g2', 'DELEGATE'); g.E('g2', 'g3', 'DELEGATE');
  assert.ok(!codes(C.lint(g.p)).has('nesting-depth'));
});

test('lint fixes: untracked-ref adds an edge; parallel-max clamps; invalid-edge', () => {
  const { p, N } = cleanSample();
  N.r.body += '\nAlso see dp-checker and dp-style-ref, not dp-style-refs.\n';
  const issues = C.lint(p).filter((i) => i.code === 'untracked-ref');
  assert.equal(issues.length, 2);
  for (const i of issues) C.applyFix(p, i);
  assert.ok(p.edges.some((e) => e.from === N.r.id && e.to === N.g.id && e.kind === 'DELEGATE'));
  assert.ok(p.edges.some((e) => e.from === N.r.id && e.to === N.b.id && e.kind === 'OPTIONAL'));
  assert.ok(!codes(C.lint(p)).has('untracked-ref'));
  N.P.maxConcurrent = 50;
  C.applyFix(p, C.lint(p).find((i) => i.code === 'parallel-max'));
  assert.equal(N.P.maxConcurrent, 20);
  p.edges.push(C.newEdge(N.r.id, N.a.id, 'FORK'));
  const inv = C.lint(p).find((i) => i.code === 'invalid-edge');
  C.applyFix(p, inv);
  assert.ok(!codes(C.lint(p)).has('invalid-edge'));
});

test('budget', () => {
  const { p, N } = cleanSample();
  const b = C.budget(p);
  assert.equal(b.budgetChars, 8000);
  assert.equal(b.perNode.length, 3);
  const r = b.perNode.find((x) => x.id === N.r.id);
  assert.equal(r.chars, 'dp-router'.length + 2 + N.r.description.length);
  assert.equal(b.listingChars, b.perNode.reduce((s, x) => s + x.chars, 0));
  assert.ok(b.bodyTokens[N.a.id] > 0);
  N.a.description = 'x'.repeat(2000);
  assert.ok(C.budget(p).perNode.find((x) => x.id === N.a.id).truncated);
});

// ── rename / names ──────────────────────────────────────────────────────
test('renameNode rewrites references outside blocks only', () => {
  const { p, N } = sample({ namespaceRefs: true });
  N.router.body = C.parseFrontmatter(C.compileNode(p, N.router.id).text).body; // includes a block mentioning dp-qc-row-counts
  N.ref.body = 'See dp-qc-row-counts, `dp:dp-qc-row-counts` and dp-qc-row-counts-old and other:dp-qc-row-counts.\n';
  const before = N.router.body;
  const r = C.renameNode(p, N.qc.id, 'dp-qc-counts');
  assert.equal(N.qc.name, 'dp-qc-counts');
  assert.equal(N.ref.body, 'See dp-qc-counts, `dp:dp-qc-counts` and dp-qc-row-counts-old and other:dp-qc-row-counts.\n');
  const blkBefore = before.slice(before.indexOf('<!-- skillgraph:begin'), before.indexOf('<!-- skillgraph:end -->'));
  assert.match(blkBefore, /`dp:dp-qc-row-counts`/);
  assert.ok(N.router.body.includes(blkBefore)); // block untouched (regenerated on compile)
  assert.ok(N.router.body.includes('See dp-qc-counts for row checks.'));
  assert.equal(r.replaced, 3);
  assert.equal(N.qc.files[0].content, 'library(DBI)\n');
  assert.match(C.generateLines(p, N.router.id)[0], /`dp:dp-qc-counts`/);
});

test('validateName', () => {
  assert.deepEqual(C.validateName('dp-ok-1'), []);
  assert.ok(C.validateName('').length);
  assert.ok(C.validateName('Bad_Name').length);
  assert.ok(C.validateName('a--b').length);
  assert.ok(C.validateName('my-claude-skill').length);
  assert.ok(C.validateName('x'.repeat(65)).length);
});

// ── layout / graph ──────────────────────────────────────────────────────
const overlaps = (ns) => {
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++)
    if (Math.abs(ns[i].x - ns[j].x) < 210 && Math.abs(ns[i].y - ns[j].y) < 76) return [ns[i].name, ns[j].name];
  return null;
};

test('autoLayout: finite, non-overlapping, left→right with a cycle and isolated nodes', () => {
  const { p, N, add, E } = sample();
  E('rep', 'router', 'NEXT'); // cycle router → rep → router
  add('iso1', 'skill', { name: 'dp-iso-1' }); add('iso2', 'connector', { name: 'iso' });
  C.autoLayout(p);
  for (const n of p.nodes) assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y), n.name);
  assert.equal(overlaps(p.nodes), null);
  assert.ok(N.router.x < N.qc.x);
  assert.ok(N.par.x < N.agent.x);
  const maxConnectedY = Math.max(...p.nodes.filter((n) => !n.name.startsWith('dp-iso') && n.name !== 'iso').map((n) => n.y));
  assert.ok(N.iso1.y > maxConnectedY && N.iso2.y > maxConnectedY);
  for (const n of p.nodes) assert.equal(n.x % 10, 0);
});

test('autoLayout focus tree and descendants', () => {
  const { p, N } = sample();
  N.qc.x = 1000; N.qc.y = 500;
  const others = p.nodes.filter((n) => n.id !== N.qc.id).map((n) => [n.id, n.x, n.y]);
  const d = C.descendants(p, N.qc.id);
  assert.ok(d.has(N.ref.id) && d.has(N.sql.id) && d.has(N.par2.id));
  assert.ok(!d.has(N.qc.id) && !d.has(N.router.id));
  C.autoLayout(p, { rootId: N.qc.id });
  assert.equal(N.qc.x, 1000); assert.equal(N.qc.y, 500);
  const sub = p.nodes.filter((n) => d.has(n.id) || n.id === N.qc.id);
  assert.equal(overlaps(sub), null);
  for (const n of sub) if (n.id !== N.qc.id) assert.ok(n.x > N.qc.x);
  for (const [id, x, y] of others) if (!d.has(id)) { const n = p.nodes.find((m) => m.id === id); assert.equal(n.x, x); assert.equal(n.y, y); }
});

test('exports: styles and constants', () => {
  for (const k of C.EDGE_KINDS) { const s = C.KIND_STYLE[k]; assert.ok(s && /^#[0-9a-f]{6}$/.test(s.color) && 'dash' in s && s.short && s.label); }
  for (const t of C.NODE_TYPES) { const s = C.TYPE_STYLE[t]; assert.ok(s && s.color && s.label && s.icon); }
  const p = C.newProject();
  assert.equal(p.format, 'skillgraph/1');
  assert.equal(p.project.defaultTarget, 'portable');
  assert.match(C.uid('n'), /^n_[a-z0-9]{6}$/);
  const n = C.newNode('skill', { cc: { model: 'x' } });
  assert.equal(n.cc.userInvocable, true);
  assert.equal(n.cc.model, 'x');
});

test('imported skill without tracking keeps its frontmatter bytes; edit changes one line', () => {
  const src = '---\nname: foo-bar\nmodel: sonnet\ndescription: Does x: y, when asked\nallowed-tools: Read\n---\n\nBody text.\n';
  const files = { 'skills/foo-bar/SKILL.md': src };
  const p = C.importFiles(files).project;
  assert.equal(C.compileProject(p)['skills/foo-bar/SKILL.md'], src);
  p.nodes[0].description += ' TEST';
  const out = C.compileProject(p)['skills/foo-bar/SKILL.md'];
  assert.equal(out, src.replace('description: Does x: y, when asked', 'description: "Does x: y, when asked TEST"'));
  p.project.writeTrackingMetadata = true;
  assert.match(C.compileProject(p)['skills/foo-bar/SKILL.md'], /skillgraph-id:/);
});

test('imported skill with attachments but no resources block, and no final newline, compiles unchanged', () => {
  const src = '---\nname: foo-bar\ndescription: Does x\n---\n\nBody text, see scripts/run.py.';
  const files = { 'skills/foo-bar/SKILL.md': src, 'skills/foo-bar/scripts/run.py': 'print(1)\n' };
  const p = C.importFiles(files).project;
  assert.equal(C.compileProject(p)['skills/foo-bar/SKILL.md'], src);
  p.nodes[0].files.push({ path: 'references/new.md', content: 'x' });
  assert.match(C.compileProject(p)['skills/foo-bar/SKILL.md'], /skillgraph:resources/);
});

test('suggestLinks proposes edges from mentions, guesses kind, skips existing edges', () => {
  const files = {
    'skills/film-make/SKILL.md': '---\nname: film-make\ndescription: Make a film\n---\n\nAlways load film-narrate before writing. Then run film-ship when the cut is done.\n',
    'skills/film-narrate/SKILL.md': '---\nname: film-narrate\ndescription: Write narration\n---\n\nIf the text is long, see film-ship.\n',
    'skills/film-ship/SKILL.md': '---\nname: film-ship\ndescription: Upload\n---\n\nNo links here, not even film-shipping.\n',
  };
  const p = C.importFiles(files).project;
  const s = C.suggestLinks(p);
  const pick = (a, b) => s.find((x) => x.fromName === a && x.toName === b);
  assert.equal(pick('film-make', 'film-narrate').kind, 'REQUIRED');
  assert.equal(pick('film-make', 'film-ship').kind, 'NEXT');
  assert.equal(pick('film-make', 'film-ship').condition, 'when the cut is done');
  assert.equal(pick('film-narrate', 'film-ship').kind, 'OPTIONAL');
  assert.equal(pick('film-narrate', 'film-ship').condition, 'If the text is long');
  assert.equal(s.length, 3);
  const e = pick('film-make', 'film-narrate');
  assert.ok(C.addEdge(p, e.from, e.to, e.kind).edge);
  assert.equal(C.suggestLinks(p).length, 2);
});

test('suggestLinks rules: reversed "load before", backticks for plain words, lists low, negation skipped', () => {
  const files = {
    'skills/film-narrate/SKILL.md': '---\nname: film-narrate\ndescription: Write narration. Load before writing any narration, whichever route made the slides (film-make).\n---\n\nRun git status first.\n',
    'skills/film-make/SKILL.md': '---\nname: film-make\ndescription: Make a film\n---\n\nAsk `status` for the state. A shot too long is a film-cut job, not this skill.\n\nExamples: film-narrate, film-cut, film-ship.\n',
    'skills/film-cut/SKILL.md': '---\nname: film-cut\ndescription: Cut\n---\n\nUse after film-make is done.\n',
    'skills/film-ship/SKILL.md': '---\nname: film-ship\ndescription: Ship\n---\n\nBody.\n',
    'skills/status/SKILL.md': '---\nname: status\ndescription: Show state\n---\n\nBody.\n',
  };
  const s = C.suggestLinks(C.importFiles(files).project);
  const pick = (a, b) => s.find((x) => x.fromName === a && x.toName === b);
  const r = pick('film-make', 'film-narrate');
  assert.equal(r.kind, 'REQUIRED'); assert.equal(r.confidence, 'high'); assert.match(r.reason, /reversed/);
  assert.equal(pick('film-narrate', 'film-make'), undefined);
  assert.equal(pick('film-narrate', 'status'), undefined, 'plain word without backticks');
  assert.ok(pick('film-make', 'status'));
  assert.equal(pick('film-make', 'film-ship').confidence, 'low');
  const cut = pick('film-make', 'film-cut'); // from film-cut's "Use after film-make", not from the negated sentence
  assert.equal(cut.kind, 'NEXT'); assert.equal(cut.confidence, 'high'); assert.match(cut.reason, /reversed/);
  assert.equal(pick('film-cut', 'film-make'), undefined);
});

test('suggestLinks: "topic: `skill`" routing lines are OPTIONAL, "the X rule" references are OPTIONAL', () => {
  const files = {
    'skills/film-scene/SKILL.md': '---\nname: film-scene\ndescription: Scenes\n---\n\nThe body, first aid, anatomy: `film-body`\n\nIt runs only when asked (the `film-ship` rule).\n',
    'skills/film-body/SKILL.md': '---\nname: film-body\ndescription: Body\n---\n\nBody.\n',
    'skills/film-ship/SKILL.md': '---\nname: film-ship\ndescription: Ship\n---\n\nBody.\n',
  };
  const s = C.suggestLinks(C.importFiles(files).project);
  assert.equal(s.find((x) => x.toName === 'film-body').kind, 'OPTIONAL');
  assert.equal(s.find((x) => x.toName === 'film-ship').kind, 'OPTIONAL');
});

test('autoLayout: sources sit just before their target; separate groups stacked; unlinked block last', () => {
  const p = C.newProject({});
  const mk = (name) => { const n = C.newNode('skill', { name }); p.nodes.push(n); return n; };
  const a = mk('aa-a'), b = mk('aa-b'), c = mk('aa-c'), d = mk('aa-d'), e = mk('bb-e'), f = mk('bb-f'), z = mk('zz-z');
  C.addEdge(p, a.id, b.id); C.addEdge(p, b.id, c.id); C.addEdge(p, d.id, c.id); C.addEdge(p, e.id, f.id);
  C.autoLayout(p);
  assert.equal(overlaps(p.nodes), null);
  assert.ok(a.x < b.x && b.x < c.x);
  assert.equal(d.x, b.x, 'd is pulled right next to its target c');
  const g1 = Math.max(a.y, b.y, c.y, d.y);
  assert.ok(e.y > g1 && f.y > g1, 'the smaller group is below the larger one');
  assert.ok(z.y > Math.max(e.y, f.y), 'unlinked nodes come last');
});

test('health: entries, unlinked, similar descriptions, missing links', () => {
  const p = C.newProject({});
  const mk = (name, description, body) => { const n = C.newNode('skill', { name, description, body: body || 'Body.' }); p.nodes.push(n); return n; };
  const a = mk('aa-start', 'Start the monthly sales report from raw files.', 'Then run `aa-check`.');
  const b = mk('aa-check', 'Check data quality of the monthly sales files before the report.');
  const c = mk('aa-check-two', 'Check data quality of the monthly sales files before the report, again.');
  const d = mk('zz-alone', 'Draw a cat.');
  const h0 = C.health(p);
  assert.equal(h0.missingLinks, 1, 'aa-start names aa-check');
  C.addEdge(p, a.id, b.id, 'NEXT');
  const h = C.health(p);
  assert.deepEqual(h.entries, [a.id]);
  assert.ok(h.unlinked.includes(c.id) && h.unlinked.includes(d.id) && !h.unlinked.includes(a.id));
  assert.ok(h.similar.some((s) => [s.a, s.b].sort().join() === [b.id, c.id].sort().join()));
  assert.equal(h.missingLinks, 0);
  assert.equal(h.skills, 4); assert.equal(h.edges, 1);
});

test('applyToMany sets domain, tier, status, target on many nodes; skips what a type lacks', () => {
  const p = C.newProject({});
  const a = C.newNode('skill', { name: 'aa-one' }), b = C.newNode('skill', { name: 'aa-two' }), g = C.newNode('agent', { name: 'aa-helper' }), c = C.newNode('connector', { name: 'db' });
  p.nodes.push(a, b, g, c);
  const ch = C.applyToMany(p, [a.id, b.id, g.id, c.id], { domain: 'dp', tier: 2, status: 'active', target: 'claude-code' });
  assert.deepEqual(ch.sort(), [a.id, b.id, g.id].sort());
  assert.equal(a.domain, 'dp'); assert.equal(b.tier, 2); assert.equal(a.target, 'claude-code');
  assert.equal(g.domain, 'dp'); assert.equal(g.tier, undefined); assert.equal(g.target, undefined);
  assert.equal(c.domain, undefined);
  assert.deepEqual(C.applyToMany(p, [a.id], { status: 'nonsense' }), []);
  assert.deepEqual(C.applyToMany(p, [a.id], { domain: 'dp' }), [], 'no change when already set');
});

test('hooks as nodes: compile to hooks/hooks.json, GUARDS is editorial, round trip with and without skillgraph.json', () => {
  const p = C.newProject({ name: 'H', pluginName: 'hh' });
  const s = C.newNode('skill', { name: 'hh-build', description: 'Build the thing when asked to build it.', body: 'Do it.' });
  const h1 = C.newNode('hook', { name: 'lint-bash', event: 'PreToolUse', matcher: 'Bash', command: 'python lint.py', timeout: 30 });
  const h2 = C.newNode('hook', { name: 'log-edit', event: 'PostToolUse', matcher: 'Edit|Write', command: 'python log.py' });
  const h3 = C.newNode('hook', { name: 'start', event: 'SessionStart', command: 'python hello.py' });
  const h4 = C.newNode('hook', { name: 'empty', event: 'Stop', command: '' });
  p.nodes.push(s, h1, h2, h3, h4);
  assert.deepEqual(C.allowedKinds(h1, s), ['GUARDS']);
  assert.deepEqual(C.allowedKinds(s, h1), []);
  assert.ok(C.addEdge(p, h1.id, s.id).edge);
  const a = C.compileProject(p);
  const hj = JSON.parse(a['hooks/hooks.json']);
  assert.deepEqual(Object.keys(hj.hooks), ['PreToolUse', 'PostToolUse', 'SessionStart']);
  assert.deepEqual(hj.hooks.PreToolUse, [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'python lint.py', timeout: 30 }] }]);
  assert.deepEqual(hj.hooks.SessionStart, [{ hooks: [{ type: 'command', command: 'python hello.py' }] }]);
  assert.ok(!/GUARDS|lint-bash/.test(a['skills/hh-build/SKILL.md']), 'the hook arrow writes nothing into the skill');
  // with skillgraph.json: byte-identical
  const r1 = C.importFiles(a);
  assert.deepEqual(r1.warnings, []);
  assert.deepEqual(C.compileProject(r1.project), a);
  // without skillgraph.json: hooks.json is rebuilt identically
  const noJson = Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'skillgraph.json' && k !== 'skillgraph.canvas'));
  const r2 = C.importFiles(noJson);
  const b = C.compileProject(r2.project);
  assert.equal(b['hooks/hooks.json'], a['hooks/hooks.json']);
  assert.equal(r2.project.nodes.filter((n) => n.type === 'hook').length, 3);
  assert.deepEqual(C.compileProject(C.importFiles(b).project), b);
  // a changed hooks.json wins over skillgraph.json, keeping positions
  const edited = Object.assign({}, a, { 'hooks/hooks.json': a['hooks/hooks.json'].replace('python lint.py', 'python lint2.py') });
  const r3 = C.importFiles(edited);
  assert.ok(r3.warnings.some((w) => /hooks\.json differs/.test(w)));
  const nh = r3.project.nodes.find((n) => n.command === 'python lint2.py');
  assert.equal(nh.id, h1.id);
  assert.ok(r3.project.edges.some((e) => e.from === h1.id && e.kind === 'GUARDS'));
});
