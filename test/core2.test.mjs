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
const strip = (files) => { const o = { ...files }; delete o['skillgraph.json']; delete o['skillgraph.canvas']; return o; };
const codes = (issues) => new Set(issues.map((i) => i.code));
const desc = 'A long enough description so that the vague-description rule stays quiet.';

const SECTIONED = '# dp-qc\n\nCompares row counts between source and target tables.\n\n## When to use\n\nAfter a load job.\n\n' +
  '## Inputs and preconditions\n\nTable list.\n\n## Procedure\n\n1. Run.\n\n## Output and definition of done\n\nA table.\n\n' +
  '## Quality checks\n\n- Totals add up.\n\n## Pitfalls\n\nViews have no stats.\n';

function phase2Sample(meta = {}) {
  const g = build(meta);
  const { p, add, E } = g;
  p.library = [{ id: 'l_style', kind: 'pattern', name: 'cte.sql', path: 'references/patterns/cte.sql', content: 'WITH src AS (SELECT 1)\n', whenToLoad: 'writing a query', vars: {} }];
  add('r', 'router', { name: 'dp-router', domain: 'dp', description: desc, body: '# Router\n\nRoutes.\n\n## Scope\n\nWarehouse work.\n\n## Fallback\n\nAsk the user.\n' });
  add('qc', 'skill', { name: 'dp-qc', domain: 'dp', description: desc, body: SECTIONED,
    files: [
      { path: 'scripts/rc.R', content: 'library(DBI)\n', whenToLoad: 'count rows' },
      { path: 'scripts/b.py', content: 'print(1)\n', kind: 'script' },
      { path: 'assets/templates/report.md', content: '# {{title}}\n{{date}}\n', whenToLoad: 'write the report', vars: { title: 'report title (short)', date: 'ISO date' } },
      { path: 'references/notes.md', content: '# n\n', whenToLoad: 'if a count is off' },
      { path: 'references/examples/io.md', content: 'in/out\n', whenToLoad: 'formatting the output' },
      { path: 'assets/logo.svg', content: '<svg/>\n', whenToLoad: 'the report header' },
      { path: 'notes/odd.txt', content: 'x\n', kind: 'reference', whenToLoad: 'for background' },
      { path: 'evals/cases.csv', content: 'a,b\n', kind: 'test' },
      { libraryId: 'l_style', path: '', content: '' },
    ],
    evals: [{ prompt: 'check the row counts', shouldTrigger: true, note: 'core' }, { prompt: 'draw a chart', shouldTrigger: false, note: '' }] });
  add('w', 'skill', { name: 'dp-worker', domain: 'dp', description: desc, body: 'Check one table.\n', files: [{ libraryId: 'l_style', path: '', content: '', whenToLoad: 'when the check needs SQL' }] });
  add('ref', 'ref', { name: 'dp-style-ref', domain: 'dp', description: desc, body: '# Style\n\nRules.\n\n## Conventions\n\n- snake_case\n\n## Examples\n\n```sql\n## not a heading\nSELECT 1\n```\n',
    files: [{ path: 'references/more.md', content: 'more\n', whenToLoad: 'more detail is needed' }] });
  add('ag', 'agent', { name: 'dp-checker', description: desc, body: 'You check.\n' });
  add('P', 'parallel', { name: 'per table', per: 'table', maxConcurrent: 4, join: 'all', joinAction: 'report failures', resultSchema: '{"table": str, "ok": bool}', failurePolicy: 'retry once, then mark the table failed' });
  E('r', 'qc', 'REQUIRED', { condition: 'check counts' });
  E('qc', 'ref', 'OPTIONAL', { condition: 'writing SQL' });
  E('qc', 'P', 'PARALLEL');
  E('P', 'ag', 'WORKER'); E('P', 'w', 'WORKER');
  E('ag', 'ref', 'PRELOAD');
  return g;
}

// ── A. attachments & resources ──────────────────────────────────────────
test('inferKind: folders then extensions', () => {
  const cases = { 'scripts/x.txt': 'script', 'references/patterns/a.md': 'pattern', 'assets/templates/t.html': 'template', 'references/x.txt': 'reference',
    'references/examples/e.json': 'example', 'assets/a.png': 'asset', 'evals/e.json': 'test', 'x.R': 'script', 'a/b.sql': 'script', 'c.sh': 'script',
    'd.ps1': 'script', 'e.py': 'script', 'notes.md': 'reference', 'data.csv': 'asset' };
  for (const [k, v] of Object.entries(cases)) assert.equal(C.inferKind(k), v, k);
  assert.deepEqual(C.FILE_KINDS, ['script', 'pattern', 'template', 'reference', 'example', 'asset', 'test']);
});

test('resources block: exact lines, order, script suffix once, tests excluded, library content', () => {
  const { p, N } = phase2Sample();
  assert.deepEqual(C.resourceLines(p, N.qc.id), [
    '**RUN:** `scripts/b.py`.',
    '**RUN:** `scripts/rc.R` to count rows. Execute it; do not read it into context unless it fails.',
    '**PATTERN:** Follow `references/patterns/cte.sql` when writing a query.',
    '**TEMPLATE:** Fill `assets/templates/report.md` to write the report. Placeholders: `{{title}}` (report title (short)), `{{date}}` (ISO date).',
    '**READ:** `notes/odd.txt` for background.',
    '**READ:** `references/notes.md` if a count is off.',
    '**EXAMPLE:** Match the input/output in `references/examples/io.md` when formatting the output.',
    '**ASSET:** `assets/logo.svg` for the report header.',
  ]);
  assert.deepEqual(C.resourceLines(p, N.w.id), ['**PATTERN:** Follow `references/patterns/cte.sql` when the check needs SQL.']);
  const blk = C.resourcesBlock(p, N.w.id);
  assert.equal(blk, C.RES_BEGIN + '\n## Resources\n**PATTERN:** Follow `references/patterns/cte.sql` when the check needs SQL.\n' + C.RES_END);
  const out = C.compileProject(p);
  assert.equal(out['skills/dp-worker/references/patterns/cte.sql'], 'WITH src AS (SELECT 1)\n');
  assert.equal(out['skills/dp-qc/references/patterns/cte.sql'], 'WITH src AS (SELECT 1)\n');
  assert.equal(out['skills/dp-qc/evals/cases.csv'], 'a,b\n');
  assert.ok(!out['skills/dp-qc/SKILL.md'].includes('cases.csv'));
  // only test files => no block; removing files removes the block and markers
  N.w.files = [{ path: 'evals/x.json', content: '{}' }];
  assert.equal(C.resourceLines(p, N.w.id).length, 0);
  assert.ok(!C.compileProject(p)['skills/dp-worker/SKILL.md'].includes('skillgraph:resources'));
});

test('resources placement: after edge block, v1 position without one, idempotent, removal', () => {
  const { p, add, E } = build();
  const a = add('a', 'skill', { name: 'dp-a', description: desc, body: '# A\n\nIntro para.\n\nMore text.\n', files: [{ path: 'references/x.md', content: 'x', whenToLoad: 'needed' }] });
  add('b', 'skill', { name: 'dp-b', description: desc });
  let md = C.compileNode(p, a.id).text;
  assert.match(md, /# A\n\nIntro para\.\n\n<!-- skillgraph:resources v1[^\n]*\n## Resources\n\*\*READ:\*\* `references\/x\.md` when needed\.\n<!-- skillgraph:resources-end -->\n\nMore text\.\n$/);
  // edge block appears: goes before the resources block
  a.body = C.parseFrontmatter(md).body.replace(/^\n/, '');
  E('a', 'b', 'REQUIRED');
  md = C.compileNode(p, a.id).text;
  assert.match(md, /Intro para\.\n\n<!-- skillgraph:begin[^\n]*\n## Sub-skills and handoffs\n[^\n]+\n<!-- skillgraph:end -->\n\n<!-- skillgraph:resources v1[^\n]*\n## Resources\n[^\n]+\n<!-- skillgraph:resources-end -->\n\nMore text\.\n$/);
  a.body = C.parseFrontmatter(md).body.replace(/^\n/, '');
  assert.equal(C.compileNode(p, a.id).text, md);
  a.files = [];
  md = C.compileNode(p, a.id).text;
  assert.ok(!md.includes('resources'));
  assert.match(md, /<!-- skillgraph:end -->\n\nMore text\.\n$/);
  // fresh body with both blocks
  const c = add('c', 'skill', { name: 'dp-c', description: desc, body: 'Para.\n', files: [{ path: 'scripts/a.R', content: '' }] });
  E('c', 'b', 'OPTIONAL', { condition: 'x' });
  assert.match(C.compileNode(p, c.id).text, /Para\.\n\n<!-- skillgraph:begin[\s\S]*<!-- skillgraph:end -->\n\n<!-- skillgraph:resources[\s\S]*resources-end -->\n$/);
});

test('evals compile to evals/evals.json and import back (notes kept with skillgraph.json)', () => {
  const { p, N } = phase2Sample();
  const out = C.compileProject(p);
  assert.deepEqual(JSON.parse(out['skills/dp-qc/evals/evals.json']), { skill_name: 'dp-qc', evals: [{ query: 'check the row counts', should_trigger: true }, { query: 'draw a chart', should_trigger: false }] });
  assert.ok(!('skills/dp-worker/evals/evals.json' in out));
  const a = C.importFiles(strip(out)).project.nodes.find((n) => n.name === 'dp-qc');
  assert.deepEqual(a.evals, [{ prompt: 'check the row counts', shouldTrigger: true, note: '' }, { prompt: 'draw a chart', shouldTrigger: false, note: '' }]);
  assert.ok(!a.files.some((f) => f.path === 'evals/evals.json'));
  const b = C.importFiles(out).project.nodes.find((n) => n.id === N.qc.id);
  assert.equal(b.evals[0].note, 'core');
  // a foreign evals.json of another shape stays an attachment
  const foreign = { 'skills/x-a/SKILL.md': '---\nname: x-a\ndescription: d\n---\nBody\n', 'skills/x-a/evals/evals.json': '{"other": 1}' };
  const f = C.importFiles(foreign).project.nodes[0];
  assert.deepEqual(f.evals, []);
  assert.equal(f.files[0].path, 'evals/evals.json');
});

test('import parses the resources block: kinds, conditions, vars; unlisted files become tests', () => {
  const { p } = phase2Sample();
  const out = strip(C.compileProject(p));
  const { project } = C.importFiles(out);
  const qc = project.nodes.find((n) => n.name === 'dp-qc');
  const by = Object.fromEntries(qc.files.map((f) => [f.path, f]));
  assert.equal(by['notes/odd.txt'].kind, 'reference');
  assert.equal(by['notes/odd.txt'].whenToLoad, 'for background');
  assert.equal(by['scripts/rc.R'].whenToLoad, 'count rows');
  assert.equal(by['references/notes.md'].whenToLoad, 'if a count is off');
  assert.deepEqual(by['assets/templates/report.md'].vars, { title: 'report title (short)', date: 'ISO date' });
  assert.equal(by['evals/cases.csv'].kind, 'test');
  assert.equal(by['references/patterns/cte.sql'].content, 'WITH src AS (SELECT 1)\n');
  const r = C.importFiles({ 'skills/x-a/SKILL.md': '---\nname: x-a\ndescription: d\n---\n' + C.RES_BEGIN + '\n## Resources\n**READ:** `gone.md`.\n**BOGUS** line\n' + C.RES_END + '\n' });
  assert.ok(r.warnings.some((w) => /lists gone\.md but the file is missing/.test(w)));
  assert.ok(r.warnings.some((w) => /unrecognized line in resources block/.test(w)));
});

// ── B. sections ─────────────────────────────────────────────────────────
test('SECTION_SCHEMAS shape', () => {
  for (const t of ['skill', 'router', 'meta', 'ref', 'agent', 'parallel', 'connector']) {
    const s = C.SECTION_SCHEMAS[t];
    assert.ok(Array.isArray(s) && s.length, t);
    for (const x of s) assert.ok(x.key && x.title && typeof x.required === 'boolean' && 'hint' in x && 'placeholder' in x, t + ':' + x.key);
  }
  assert.deepEqual(C.SECTION_SCHEMAS.skill.map((x) => x.key), ['purpose', 'when', 'notwhen', 'inputs', 'procedure', 'output', 'quality', 'subskills', 'resources', 'pitfalls']);
  assert.deepEqual(C.SECTION_SCHEMAS.agent.filter((x) => x.required).map((x) => x.key), ['purpose', 'boundaries', 'workflow', 'returns', 'stop']);
  assert.equal(C.SECTION_SCHEMAS.parallel.find((x) => x.key === 'failure').field, 'failurePolicy');
});

test('parseSections / getSection: purpose, keys, unknown headings, fences, generated blocks', () => {
  const body = '# T\n\nPurpose text.\n\n## When to use\n\nNow.\n\n## Custom\n\nKeep me.\n\n```\n## not a heading\n```\n\n' +
    C.BLOCK_BEGIN + '\n## Sub-skills and handoffs\n**NEXT:** x.\n' + C.BLOCK_END + '\n\nTrailing.\n';
  const s = C.parseSections(body, 'skill');
  assert.deepEqual(s.map((x) => [x.key, x.title]), [['purpose', ''], ['when', 'When to use'], [null, 'Custom'], ['subskills', 'Sub-skills and handoffs'], [null, '']]);
  assert.equal(s[0].content, 'Purpose text.');
  assert.equal(s[2].content, 'Keep me.\n\n```\n## not a heading\n```');
  assert.equal(s[3].generated, true);
  assert.equal(s[3].content, '**NEXT:** x.');
  assert.equal(s[4].content, 'Trailing.');
  for (let i = 1; i < s.length; i++) assert.equal(s[i].start, s[i - 1].end);
  assert.equal(C.getSection(body, 'when', 'skill'), 'Now.');
  assert.equal(C.getSection(body, 'pitfalls', 'skill'), null);
  assert.equal(C.getSection('Just text.\n', 'purpose', 'skill'), 'Just text.');
  assert.equal(C.parseSections(body).find((x) => x.title === 'When to use').key, 'when'); // no type: global titles
  assert.equal(C.parseSections('# R\n\n' + C.BLOCK_BEGIN + '\n## Sub-skills and handoffs\nx\n' + C.BLOCK_END + '\n', 'router')[1].key, 'dispatch');
  assert.ok(C.isStructured(body, 'skill'));
  assert.ok(!C.isStructured('# T\n\nPara.\n\n## Notes\n\nx\n', 'skill'));
});

test('setSection: replace, insert in schema order, byte-for-byte elsewhere', () => {
  const body = '# T\n\nPurpose.\n\n## Procedure\n\n1. a\n\n## Custom thing\n\nuser text  \n\n## Pitfalls\n\nP.\n';
  const r1 = C.setSection(body, 'procedure', 'skill', '1. b\n2. c');
  assert.equal(r1, body.replace('1. a', '1. b\n2. c'));
  const r2 = C.setSection(body, 'when', 'skill', 'Always.');
  assert.equal(r2, '# T\n\nPurpose.\n\n## When to use\n\nAlways.\n\n## Procedure\n\n1. a\n\n## Custom thing\n\nuser text  \n\n## Pitfalls\n\nP.\n');
  const r3 = C.setSection(body, 'quality', 'skill', '- ok');
  assert.ok(r3.includes('user text  \n\n## Quality checks\n\n- ok\n\n## Pitfalls'));
  const r4 = C.setSection('# T\n\nPurpose.\n', 'pitfalls', 'skill', 'x');
  assert.equal(r4, '# T\n\nPurpose.\n\n## Pitfalls\n\nx\n');
  assert.equal(C.setSection(body, 'purpose', 'skill', 'New purpose.'), body.replace('Purpose.', 'New purpose.'));
  assert.equal(C.setSection('', 'purpose', 'skill', 'P.'), 'P.\n');
  assert.equal(C.setSection(body, 'subskills', 'skill', 'nope'), body); // generated: ignored
  assert.equal(C.getSection(C.setSection(body, 'notwhen', 'skill', ''), 'notwhen', 'skill'), '');
});

test('bodyFromSections and skillFromAnswers', () => {
  assert.equal(C.bodyFromSections('agent', { purpose: 'You check.', returns: 'JSON', workflow: '1. go' }, 'dp-a'),
    '# dp-a\n\nYou check.\n\n## Workflow\n\n1. go\n\n## Return format\n\nJSON\n');
  const n = C.skillFromAnswers({ name: 'Row Counts', domain: 'dp', purpose: 'Compares row counts. Reports mismatches.', whenToUse: 'a load finishes.',
    whenNotToUse: 'schema changes', inputs: 'tables', steps: ['Read', '2. Run'], output: 'a table', quality: ['totals', '- no gaps'] });
  assert.equal(n.type, 'skill');
  assert.equal(n.name, 'dp-row-counts');
  assert.equal(n.description, 'Compares row counts. Use when a load finishes.');
  assert.equal(C.getSection(n.body, 'procedure', 'skill'), '1. Read\n2. Run');
  assert.equal(C.getSection(n.body, 'quality', 'skill'), '- totals\n- no gaps');
  assert.equal(C.getSection(n.body, 'notwhen', 'skill'), 'schema changes');
  const p = C.newProject(); p.nodes.push(n);
  assert.equal(C.sectionStatus(p, n.id).score, 1);
  assert.ok(C.skillFromAnswers({ purpose: 'x'.repeat(2000), whenToUse: 'y' }).description.length <= 1024);
  assert.equal(C.skillFromAnswers({ type: 'ref', name: 'a' }).type, 'ref');
});

test('sectionStatus: body types, generated sections, field types', () => {
  const { p, N } = phase2Sample();
  const s = C.sectionStatus(p, N.qc.id);
  assert.equal(s.score, 1);
  assert.ok(s.filled.includes('subskills') && s.filled.includes('resources') && s.missing.includes('notwhen'));
  const r = C.sectionStatus(p, N.r.id);
  assert.deepEqual([r.score, r.missing], [1, []]);
  N.r.body = '# Router\n\nRoutes.\n\n## Scope\n\n## Fallback\n\nAsk.\n';
  const r2 = C.sectionStatus(p, N.r.id);
  assert.deepEqual(r2.empty, ['scope']);
  assert.equal(r2.score, 0.75);
  assert.equal(C.sectionStatus(p, N.P.id).missing.join(), 'split');
  assert.equal(C.sectionStatus(p, N.P.id).score, 0.75);
  N.P.split = 'one per table';
  assert.equal(C.sectionStatus(p, N.P.id).score, 1);
  const c = C.newNode('connector', { server: 's' }); p.nodes.push(c);
  assert.deepEqual(C.sectionStatus(p, c.id).missing, ['tools', 'authNotes', 'limits']);
});

test('section placement: generated blocks at schema position in structured bodies', () => {
  const { p, N } = phase2Sample();
  const md = C.compileNode(p, N.qc.id).text;
  const i = (s) => md.indexOf(s);
  assert.ok(i('## Quality checks') < i('<!-- skillgraph:begin') && i('<!-- skillgraph:end') < i('<!-- skillgraph:resources v1') && i('resources-end') < i('## Pitfalls'));
  // ref: no subskills key -> resources (and edge block) before Anti-examples
  N.ref.body += '\n## Anti-examples\n\nBad.\n';
  const rm = C.compileNode(p, N.ref.id).text;
  assert.ok(rm.indexOf('## Examples') < rm.indexOf('skillgraph:resources v1') && rm.indexOf('skillgraph:resources v1') > rm.indexOf('## Anti-examples'));
  // router: dispatch between Scope and Fallback
  const ro = C.compileNode(p, N.r.id).text;
  assert.ok(ro.indexOf('## Scope') < ro.indexOf('skillgraph:begin') && ro.indexOf('skillgraph:end') < ro.indexOf('## Fallback'));
  // idempotent
  N.r.body = C.parseFrontmatter(ro).body;
  assert.equal(C.compileNode(p, N.r.id).text, ro);
});

test('lint: section-missing, section-empty, section-order only for structured bodies', () => {
  const { p, N } = phase2Sample();
  assert.ok(!['section-missing', 'section-empty', 'section-order'].some((c) => codes(C.lint(p)).has(c)));
  N.qc.body = '# Q\n\nPurpose.\n\n## Procedure\n\n## Pitfalls\n\nx\n\n## When to use\n\nnow\n';
  const is = C.lint(p).filter((i) => /^section-/.test(i.code) && i.nodeId === N.qc.id);
  assert.deepEqual(is.filter((i) => i.code === 'section-missing').map((i) => i.section), ['inputs', 'output', 'quality']);
  assert.deepEqual(is.filter((i) => i.code === 'section-empty').map((i) => i.section), ['procedure']);
  assert.ok(is.some((i) => i.code === 'section-order' && i.severity === 'info'));
  N.qc.body = 'Plain v1 body.\n';
  assert.ok(!codes(C.lint(p)).has('section-missing'));
});

// ── C. library ──────────────────────────────────────────────────────────
test('library: addToLibrary, attachLibrary, detachLibrary, libraryUsage', () => {
  const { p, N } = phase2Sample();
  const before = C.compileProject(p);
  const r = C.addToLibrary(p, N.qc.id, 0);
  assert.ok(r.item && r.item.content === 'library(DBI)\n' && r.item.kind === 'script' && r.item.whenToLoad === 'count rows');
  assert.equal(N.qc.files[0].libraryId, r.item.id);
  assert.equal(N.qc.files[0].content, '');
  assert.deepEqual(strip(C.compileProject(p)), strip(before));
  assert.ok(C.addToLibrary(p, N.qc.id, 0).error);
  assert.ok(C.attachLibrary(p, N.w.id, r.item.id).file);
  assert.ok(C.attachLibrary(p, N.w.id, r.item.id).error); // same path twice
  assert.ok(C.attachLibrary(p, N.w.id, 'l_nope').error);
  assert.deepEqual(C.libraryUsage(p, r.item.id).sort(), [N.qc.id, N.w.id].sort());
  assert.deepEqual(C.libraryUsage(p, 'l_style').sort(), [N.qc.id, N.w.id].sort());
  p.library.find((l) => l.id === r.item.id).content = 'v2\n';
  assert.equal(C.compileProject(p)['skills/dp-worker/scripts/rc.R'], 'v2\n');
  const d = C.detachLibrary(p, N.w.id, 1);
  assert.deepEqual(d.file, { path: 'scripts/rc.R', content: 'v2\n', kind: 'script', whenToLoad: 'count rows', vars: {} });
  assert.deepEqual(C.libraryUsage(p, r.item.id), [N.qc.id]);
  assert.ok(C.detachLibrary(p, N.w.id, 1).error);
});

test('library: import with skillgraph.json keeps library on content drift (warning)', () => {
  const { p, N } = phase2Sample();
  const out = C.compileProject(p);
  out['skills/dp-worker/references/patterns/cte.sql'] = 'EDITED\n';
  const { project, warnings } = C.importFiles(out);
  assert.ok(warnings.some((w) => /dp-worker: references\/patterns\/cte\.sql differs from library item "cte\.sql"; library version kept/.test(w)));
  assert.equal(project.library[0].content, 'WITH src AS (SELECT 1)\n');
  assert.equal(project.nodes.find((n) => n.id === N.w.id).files[0].libraryId, 'l_style');
  assert.ok(JSON.parse(out['skillgraph.json']).nodes.find((n) => n.id === N.w.id).files[0].libraryId === 'l_style');
});

// ── D. contracts ────────────────────────────────────────────────────────
test('contracts: PARALLEL suffix, RETURN FORMAT per parent, contract-missing, import', () => {
  const { p, N, add, E } = phase2Sample();
  const line = C.generateLines(p, N.qc.id).find((l) => l.startsWith('**PARALLEL:**'));
  assert.ok(line.endsWith('Wait for all subagents to finish, then report failures. Each subagent returns: {"table": str, "ok": bool}. On failure: retry once, then mark the table failed.'));
  assert.deepEqual(C.generateLines(p, N.w.id), ['**RETURN FORMAT:** When run as a parallel worker of `dp-qc`, return: {"table": str, "ok": bool}.']);
  assert.deepEqual(C.generateLines(p, N.ag.id).slice(-1), ['**RETURN FORMAT:** When run as a parallel worker of `dp-qc`, return: {"table": str, "ok": bool}.']);
  add('s2', 'skill', { name: 'dp-s2', description: desc });
  E('r', 's2', 'REQUIRED'); E('s2', 'P', 'PARALLEL');
  assert.equal(C.generateLines(p, N.w.id).length, 2);
  const out = strip(C.compileProject(p));
  const imp = C.importFiles(out);
  assert.ok(!imp.warnings.some((w) => /unrecognized/.test(w)), imp.warnings.join('\n'));
  const P2 = imp.project.nodes.filter((n) => n.type === 'parallel');
  assert.ok(P2.length === 2 && P2.every((x) => x.resultSchema === '{"table": str, "ok": bool}' && x.failurePolicy === 'retry once, then mark the table failed' && x.joinAction === 'report failures'));
  assert.deepEqual(strip(C.compileProject(imp.project)), out);
  N.P.resultSchema = ' ';
  assert.ok(codes(C.lint(p)).has('contract-missing'));
  assert.equal(C.generateLines(p, N.w.id).length, 0);
});

// ── E. dry run ──────────────────────────────────────────────────────────
test('matchRequest: TF-IDF ranking, stopwords, Polish', () => {
  const { p, N, add } = phase2Sample();
  add('ld', 'skill', { name: 'dp-load', description: 'Load staged extract files into the warehouse.', whenToUse: 'a new extract lands in staging' });
  add('pl', 'skill', { name: 'dp-raport', description: 'Tworzy cotygodniowy raport jakości danych.' });
  N.qc.description = 'Compare row counts between source and target tables.';
  const m = C.matchRequest(p, 'Please compare the row counts for the target tables!');
  assert.equal(m[0].nodeId, N.qc.id);
  assert.ok(m[0].terms.includes('counts') && !m[0].terms.includes('the'));
  assert.ok(m.length <= 5 && m.every((x, i) => i === 0 || x.score <= m[i - 1].score));
  assert.equal(C.matchRequest(p, 'a new extract landed in staging')[0].nodeId, p.nodes.find((n) => n.name === 'dp-load').id);
  assert.equal(C.matchRequest(p, 'proszę o raport jakości')[0].nodeId, p.nodes.find((n) => n.name === 'dp-raport').id);
  assert.deepEqual(C.matchRequest(p, 'the and of'), []);
  assert.ok(C.matchRequest(p, 'after a load job').some((x) => x.nodeId === N.qc.id)); // "When to use" section counts
  assert.deepEqual(C.tokenize('Hello, World! dp-qc'), ['hello', 'world', 'dp', 'qc']);
});

test('dryRun: contexts, parallel group, preload, tool, optional, totals, cycles', () => {
  const { p, N, add, E } = phase2Sample();
  add('sql', 'connector', { name: 'sql', server: 'sqlserver', tools: ['query'] });
  add('fx', 'agent', { name: 'dp-fixer', description: desc, body: 'Fix.\n' });
  add('nx', 'skill', { name: 'dp-next', description: desc, body: 'Next.\n' });
  E('qc', 'sql', 'TOOL'); E('qc', 'fx', 'DELEGATE'); E('qc', 'nx', 'NEXT'); E('nx', 'qc', 'REQUIRED'); // cycle back
  const d = C.dryRun(p, N.r.id);
  const byNode = (id) => d.steps.filter((s) => s.nodeId === id);
  assert.deepEqual(d.steps.map((s) => s.seq), d.steps.map((_, i) => i + 1));
  assert.equal(d.steps[0].nodeId, N.r.id);
  assert.equal(d.steps[0].contextOwner, 'main');
  assert.equal(byNode(N.qc.id)[0].viaKind, 'REQUIRED');
  assert.equal(byNode(N.ref.id).find((s) => s.contextOwner === 'main').optional, true);
  const par = byNode(N.P.id)[0];
  assert.equal(par.parallelGroup, N.P.id);
  const ag = byNode(N.ag.id)[0];
  assert.deepEqual([ag.contextOwner, ag.parallelGroup, ag.viaKind], ['subagent:dp-checker', N.P.id, 'WORKER']);
  assert.equal(byNode(N.ref.id).find((s) => s.contextOwner === 'subagent:dp-checker').viaKind, 'PRELOAD');
  assert.equal(byNode(N.w.id)[0].contextOwner, 'subagent:dp-checker');
  assert.equal(byNode(N.fx.id)[0].contextOwner, 'subagent:dp-fixer');
  const tool = byNode(N.sql.id)[0];
  assert.deepEqual([tool.viaKind, tool.tokens.body, tool.cumulative >= 0], ['TOOL', 0, true]);
  assert.ok(d.warnings.some((w) => /Cycle: dp-qc/.test(w)));
  // order inside qc: REQUIRED, PARALLEL, DELEGATE, TOOL, OPTIONAL, NEXT
  const kids = d.steps.filter((s) => s.depth === 2 && s.contextOwner === 'main' || (s.depth === 2 && s.viaKind === 'DELEGATE')).map((s) => s.viaKind);
  assert.deepEqual(kids, ['PARALLEL', 'DELEGATE', 'TOOL', 'OPTIONAL', 'NEXT']);
  // tokens
  const listing = C.budget(p).perNode.reduce((s, x) => s + Math.ceil(x.chars / 4), 0);
  const mainBodies = d.steps.filter((s) => s.contextOwner === 'main').reduce((s, x) => s + x.tokens.body, 0);
  assert.equal(d.totals.mainContext, listing + mainBodies);
  assert.equal(d.steps.filter((s) => s.contextOwner === 'main').slice(-1)[0].cumulative, d.totals.mainContext);
  const qcBody = Math.ceil(C.compileNode(p, N.qc.id).text.split('---\n').slice(2).join('---\n').length / 4);
  assert.ok(Math.abs(byNode(N.qc.id)[0].tokens.body - qcBody) <= 1);
  assert.ok(byNode(N.qc.id)[0].tokens.resourcesListed > 0);
  assert.ok(d.totals.maxSubagentContext > 0 && d.totals.skillsLoaded >= 5);
  const noOpt = C.dryRun(p, N.r.id, { includeOptional: false });
  assert.ok(!noOpt.steps.some((s) => s.optional));
  assert.deepEqual(C.dryRun(p, 'n_missing').steps, []);
  // parallel without worker agent -> worker# context
  p.edges = p.edges.filter((e) => !(e.from === N.P.id && e.to === N.ag.id));
  assert.equal(C.dryRun(p, N.r.id).steps.find((s) => s.nodeId === N.w.id).contextOwner, 'subagent:worker#1');
});

// ── F. file checks ──────────────────────────────────────────────────────
test('file lint rules and templateVars', () => {
  assert.deepEqual(C.templateVars('{{a}} {{ b }} {{a}} {c} {{ x.y }}'), ['a', 'b', 'x.y']);
  const fire = (code, file, extra) => {
    const { p, N } = phase2Sample();
    if (extra) extra(p, N);
    if (file) N.w.files.push(file);
    const is = C.lint(p).filter((i) => i.code === code && i.nodeId === N.w.id);
    return is;
  };
  const wl = { whenToLoad: 'needed' };
  assert.equal(fire('file-secret', { path: 'scripts/a.py', content: 'API_KEY = "abcdef123"\n', ...wl })[0].severity, 'error');
  assert.equal(fire('file-secret', { path: 'scripts/a.py', content: 'k = "AKIAABCDEFGHIJKLMNOP"', ...wl }).length, 1);
  assert.equal(fire('file-secret', { path: 'assets/k.pem', content: '-----BEGIN RSA PRIVATE KEY-----\n', ...wl }).length, 1);
  assert.equal(fire('file-secret', { path: 'scripts/a.py', content: 'password = input()\n', ...wl }).length, 0);
  assert.equal(fire('file-hardcoded-path', { path: 'scripts/a.R', content: 'read.csv("C:\\\\data\\\\x.csv")', ...wl })[0].severity, 'warn');
  assert.equal(fire('file-hardcoded-path', { path: 'scripts/a.R', content: 'x <- "/home/jk/x"', ...wl }).length, 1);
  assert.equal(fire('file-hardcoded-path', { path: 'scripts/a.R', content: 'cat("Total:\\n")', ...wl }).length, 0);
  assert.equal(fire('file-long', { path: 'scripts/a.R', content: 'x\n'.repeat(301), ...wl }).length, 1);
  assert.equal(fire('file-long', { path: 'references/a.md', content: 'x\n'.repeat(301), ...wl }).length, 0);
  assert.equal(fire('file-no-condition', { path: 'references/a.md', content: 'x' })[0].severity, 'info');
  assert.equal(fire('file-no-condition', { path: 'evals/a.json', content: '{}' }).length, 0);
  assert.equal(fire('file-no-condition', null).length, 0); // library item carries the condition
  const tv = fire('template-var-undoc', { path: 'assets/templates/t.md', content: '{{a}} {{b}}', vars: { a: 'documented' }, ...wl });
  assert.ok(tv.length === 1 && /: b$/.test(tv[0].message));
  assert.equal(fire('library-drift', null, (p, N) => { N.w.files[0].content = 'stale copy'; }).length, 1);
  assert.equal(fire('library-drift', null, (p) => { p.library = []; }).length, 1);
  // the sample itself has no file errors
  const { p } = phase2Sample();
  assert.ok(!C.lint(p).some((i) => i.severity === 'error'), JSON.stringify(C.lint(p).filter((i) => i.severity === 'error')));
});

// ── model defaults ──────────────────────────────────────────────────────
test('normalizeProject fills phase-2 defaults; v1 projects load unchanged', () => {
  const n = C.normalizeProject({ format: 'skillgraph/1', project: {}, nodes: [{ id: 'n_a', type: 'skill', name: 'a', files: [{ path: 'x.md', content: 'c' }] }, { id: 'n_p', type: 'parallel' }, { id: 'n_c', type: 'connector' }], edges: [] });
  assert.deepEqual(n.library, []);
  assert.deepEqual(n.nodes[0].evals, []);
  assert.deepEqual(n.nodes[0].files[0], { path: 'x.md', content: 'c', kind: '', whenToLoad: '', vars: {} });
  assert.deepEqual([n.nodes[1].split, n.nodes[1].resultSchema, n.nodes[1].failurePolicy], ['', '', '']);
  assert.deepEqual([n.nodes[2].authNotes, n.nodes[2].limits], ['', '']);
  assert.equal(C.fileView(n, n.nodes[0].files[0]).kind, 'reference');
  assert.equal(n.format, 'skillgraph/1');
});

// ── round trips ─────────────────────────────────────────────────────────
for (const ns of [false, true]) test(`phase-2 sample round trip with and without skillgraph.json (namespaceRefs=${ns})`, () => {
  const { p } = phase2Sample({ namespaceRefs: ns });
  C.autoLayout(p);
  const a = C.compileProject(p);
  const r1 = C.importFiles(a);
  assert.deepEqual(r1.warnings, []);
  assert.deepEqual(C.compileProject(r1.project), a);
  const r2 = C.importFiles(strip(a));
  const b = C.compileProject(r2.project);
  assert.deepEqual(strip(b), strip(a));
  assert.deepEqual(C.compileProject(C.importFiles(b).project), b);
});

// Seeded random stress: compile → import → compile must be byte-identical with and without skillgraph.json.
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function randomProject(seed) {
  const R = rng(seed);
  const pick = (a) => a[Math.floor(R() * a.length)];
  const chance = (x) => R() < x;
  const g = build({ namespaceRefs: chance(0.3), defaultTarget: chance(0.3) ? 'claude-code' : 'portable' });
  const conds = ['', 'when writing SQL', 'to check counts', 'if the load failed', 'the report is due', 'for the weekly report', 'before loading.', 'e.g. a CSV. Or TSV', 'x  y\nz'];
  const varDesc = ['', 'customer name', 'ISO date (UTC)', 'a, b and c'];
  const schemas = ['', '{"table": str, "ok": bool}', 'one row: table, status. Plus a note', 'JSON list'];
  const bodies = [
    () => '',
    () => 'Plain paragraph.\n',
    () => '# Title\n\nIntro.\n\nSecond para.\n\n## Notes\n\nnote\n',
    () => SECTIONED,
    () => '# T\n\nPurpose.\n\n## When to use\n\nNow.\n\n## Custom\n\n```md\n## fenced\n```\n\n## Procedure\n\n1. x\n',
    () => '# Ref\n\nR.\n\n## Conventions\n\n- a\n\n## Examples\n\nex\n\n## Anti-examples\n\nbad\n',
    () => '# Router\n\nR.\n\n## Scope\n\ns\n\n## Fallback\n\nf\n',
  ];
  const lib = [];
  for (let i = 0; i < 3; i++) if (chance(0.5)) lib.push({ id: 'l_' + i, kind: pick(['pattern', 'template', 'reference', 'script']), name: 'lib' + i, path: pick(['references/patterns/', 'assets/templates/', 'shared/']) + 'lib' + i + '.md', content: 'lib {{v}} ' + i + '\n', whenToLoad: pick(conds), vars: chance(0.5) ? { v: pick(varDesc) } : {} });
  g.p.library = lib;
  const nSkills = 2 + Math.floor(R() * 6);
  const keys = [];
  for (let i = 0; i < nSkills; i++) {
    const type = i === 0 ? 'router' : pick(['skill', 'skill', 'ref', 'meta']);
    const name = type === 'router' ? 'dp-router' : type === 'ref' ? `dp-s${i}-ref` : type === 'meta' ? `meta-dp-s${i}` : `dp-s${i}`;
    const files = [];
    const used = new Set();
    const nf = Math.floor(R() * 5);
    for (let j = 0; j < nf; j++) {
      const kind = pick(['script', 'pattern', 'template', 'reference', 'example', 'asset', 'test', '']);
      const path = kind === 'test' ? `evals/case${j}.json` : pick(['scripts/', 'references/', 'assets/templates/', 'references/patterns/', 'misc/', '']) + `f${j}` + pick(['.R', '.md', '.sql', '.txt']);
      if (used.has(path)) continue; used.add(path);
      const f = { path, content: `content ${j} {{x}}\n`, kind, whenToLoad: kind === 'test' ? '' : pick(conds) };
      if (chance(0.4)) f.vars = { x: pick(varDesc), y: pick(varDesc) };
      files.push(f);
    }
    for (const l of lib) if (chance(0.4) && !used.has(l.path)) { used.add(l.path); files.push({ libraryId: l.id, path: '', content: '', whenToLoad: chance(0.3) ? pick(conds) : '' }); }
    const evals = chance(0.4) ? [{ prompt: 'do thing ' + i, shouldTrigger: true, note: 'n' }, { prompt: 'other', shouldTrigger: chance(0.5), note: '' }] : [];
    g.add('s' + i, type, { name, domain: name.startsWith('meta') ? 'meta' : 'dp', description: desc + ' #' + i, whenToUse: chance(0.3) ? 'when ' + i : '', body: pick(bodies)(), files, evals, status: 'active' });
    keys.push('s' + i);
  }
  const agents = [];
  for (let i = 0; i < Math.floor(R() * 3); i++) { g.add('a' + i, 'agent', { name: 'dp-agent' + i, description: desc, body: pick(['', 'You work.\n', '# Role\n\nYou.\n\n## Boundaries\n\nNone.\n']), status: 'active' }); agents.push('a' + i); }
  if (chance(0.5)) g.add('c0', 'connector', { name: 'sql', server: 'sqlserver', tools: ['query', 'schema'], command: 'npx', args: ['x'] });
  const pars = [];
  for (let i = 0; i < Math.floor(R() * 3); i++) { g.add('P' + i, 'parallel', { per: pick(['table', 'file', 'source table']), maxConcurrent: 1 + Math.floor(R() * 8), join: pick(['all', 'first', 'none']), joinAction: pick(['', 'report failures in one table']), resultSchema: pick(schemas), failurePolicy: pick(['', 'retry once', 'skip it. Log it']) }); pars.push('P' + i); }
  const all = keys.concat(agents, pars, g.N.c0 ? ['c0'] : []);
  const ne = Math.floor(R() * 14);
  for (let i = 0; i < ne; i++) {
    const a = pick(all), b = pick(all);
    const kinds = C.allowedKinds(g.N[a], g.N[b]).filter((k) => k !== 'CREATES' && !(k === 'FORK'));
    if (!kinds.length) continue;
    const r = C.addEdge(g.p, g.N[a].id, g.N[b].id, pick(kinds));
    if (r.edge) { r.edge.condition = r.edge.kind === 'WORKER' || r.edge.kind === 'PRELOAD' ? '' : pick(['', 'when needed', 'to fix it', 'weekly']); if (r.edge.kind === 'TOOL') r.edge.tool = pick(['', 'query']); }
  }
  // parallel nodes need a parent and a worker to be recoverable without skillgraph.json
  for (const P of pars) {
    if (!g.p.edges.some((e) => e.to === g.N[P].id && e.kind === 'PARALLEL')) C.addEdge(g.p, g.N[pick(keys.filter((k) => g.N[k].type !== 'ref'))].id, g.N[P].id, 'PARALLEL');
    if (!g.p.edges.some((e) => e.from === g.N[P].id)) C.addEdge(g.p, g.N[P].id, g.N[pick(keys)].id, 'WORKER');
  }
  return g.p;
}

test('random stress: 400 projects round-trip byte-identically with and without skillgraph.json', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const p = randomProject(seed);
    const a = C.compileProject(p);
    const r1 = C.importFiles(a);
    assert.deepEqual(r1.warnings, [], `seed ${seed} warnings`);
    assert.deepEqual(C.compileProject(r1.project), a, `seed ${seed} with json`);
    const b = C.compileProject(C.importFiles(strip(a)).project);
    assert.deepEqual(strip(b), strip(a), `seed ${seed} without json`);
    assert.deepEqual(C.compileProject(C.importFiles(b).project), b, `seed ${seed} stable`);
  }
});
