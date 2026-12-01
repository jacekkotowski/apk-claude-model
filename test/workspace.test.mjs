import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const C = require('../src/core.js');
const W = require('../src/workspace.js');

// ── fake desktop.fs backed by the real filesystem (shapes as in desktop.d.ts) ──
const flags = (s) => ({ isFile: s.isFile(), isDirectory: s.isDirectory(), isSymbolicLink: s.isSymbolicLink() });
const fakeFs = {
  async readFile(p, enc) { const b = await fsp.readFile(p); if (enc === 'utf8') return b.toString('utf8'); if (enc === 'base64') return b.toString('base64'); return new Uint8Array(b); },
  async writeFile(p, d, enc) { await fsp.writeFile(p, d, enc === 'base64' ? 'base64' : 'utf8'); },
  async readdir(p) { const e = await fsp.readdir(p, { withFileTypes: true }); return e.map((x) => ({ name: x.name, isFile: x.isFile(), isDirectory: x.isDirectory(), isSymbolicLink: x.isSymbolicLink() })); },
  async stat(p) { const s = await fsp.stat(p); return { size: s.size, mtimeMs: s.mtimeMs, ...flags(s) }; },
  async lstat(p) { const s = await fsp.lstat(p); return { size: s.size, mtimeMs: s.mtimeMs, ...flags(s) }; },
  async exists(p) { try { await fsp.access(p); return true; } catch { return false; } },
  async mkdir(p, o) { await fsp.mkdir(p, o); },
  async rm(p, o) { await fsp.rm(p, o); },
  async rmdir(p) { await fsp.rmdir(p); },
  async rename(a, b) { await fsp.rename(a, b); },
  async copyFile(a, b) { await fsp.copyFile(a, b); },
  async realpath(p) { return fsp.realpath(p); },
};
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m }; };
const fwd = (p) => p.replace(/\\/g, '/');

const skill = (name, body = 'Do the thing.') => `---\nname: ${name}\ndescription: ${name} does a thing. Use when asked.\n---\n\n# ${name}\n\n${body}\n`;
async function put(file, text) { await fsp.mkdir(path.dirname(file), { recursive: true }); await fsp.writeFile(file, text); }

async function setup() {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'sgws-'));
  const A = fwd(path.join(tmp, 'driveA')), B = fwd(path.join(tmp, 'driveB'));
  await put(`${A}/proj1/.claude/skills/alpha-one/SKILL.md`, skill('alpha-one'));
  await put(`${A}/proj1/.claude/skills/alpha-one/scripts/run.R`, 'x <- 1\r\nprint(x)\r\n');
  await put(`${A}/proj1/.claude/skills/alpha-one/blob.bin`, Buffer.from([1, 2, 0, 3, 4]));
  await put(`${A}/proj1/.claude/skills/alpha-one/big.txt`, 'x'.repeat(1024 * 1024 + 10));
  await put(`${A}/proj1/.claude/skills/alpha-one/SKILL.md.bak-20250101-000000`, 'old backup');
  await put(`${A}/proj1/node_modules/pkg/SKILL.md`, skill('in-node-modules'));
  await put(`${A}/proj1/renv/library/y/SKILL.md`, skill('in-renv'));
  await put(`${A}/proj1/.git/x/SKILL.md`, skill('in-git'));
  await put(`${A}/proj1/nested/deep/skills/beta/SKILL.md`, skill('beta', 'A version.'));
  await put(`${A}/plugin/.claude-plugin/plugin.json`, '{"name":"pl"}');
  await put(`${A}/plugin/agents/helper.md`, '---\nname: helper\ndescription: Helps.\ntools: Read\n---\n\nYou help.\n');
  await put(`${A}/plugin/.mcp.json`, JSON.stringify({ mcpServers: { sql: { command: 'npx', args: ['sql'] } } }));
  await put(`${A}/loose/agents/notagent.md`, '---\nname: notagent\n---\nx\n');
  await put(`${A}/dash/SKILL.md`, skill('dash'));
  await put(`${A}/l1/l2/l3/l4/l5/l6/l7/l8/l9/toodeep/SKILL.md`, skill('toodeep'));
  await put(`${A}/l1/l2/l3/l4/l5/l6/l7/ok8/SKILL.md`, skill('ok-eight'));
  await put(`${B}/other/.claude/skills/alpha-one/SKILL.md`, skill('alpha-one'));
  await put(`${B}/other/.claude/skills/alpha-one/scripts/run.R`, 'x <- 1\nprint(x)\n');
  await put(`${B}/other/.claude/skills/beta/SKILL.md`, skill('beta', 'B version, different.'));
  await put(`${B}/other/.mcp.json`, JSON.stringify({ mcpServers: { sql: { command: 'other' }, web: { type: 'http', url: 'https://x' } } }));
  const storage = mem();
  await W.init({ desktop: { fs: fakeFs, os: { platform: async () => 'linux', homedir: async () => tmp }, permissions: { state: async () => 'granted' } }, storage });
  const project = C.newProject({ name: 'T', pluginName: 'tt' });
  const ra = W.addRoot(project, { label: 'A', path: A }).root, rb = W.addRoot(project, { label: 'B', path: B }).root;
  return { tmp, A, B, ra, rb, project, storage, cleanup: () => fsp.rm(tmp, { recursive: true, force: true }) };
}

test('absence: no desktop / no fs => graceful no-ops', async () => {
  for (const d of [null, {}, { install: { state: async () => 'available' } }]) {
    await W.init({ desktop: d, storage: mem() });
    const st = await W.status();
    assert.equal(st.available, false);
    assert.ok(['no-desktop', 'no-fs'].includes(st.reason));
    const s = await W.scan([{ id: 'r', label: 'x', path: '/nope' }]);
    assert.equal(s.available, false); assert.deepEqual(s.files, {});
    const p = C.newProject(); p.nodes.push(C.newNode('skill', { name: 'a-b', origin: { rootId: 'r', dir: 'x' } }));
    const pl = await W.plan(p);
    assert.equal(pl.length, 0); assert.equal(pl.available, false);
    const ap = await W.apply([{ nodeId: 'x', status: 'changed', files: [] }]);
    assert.equal(ap.available, false); assert.deepEqual(ap.written, []);
    const pc = await W.pendingFromCloud(p, true);
    assert.equal(pc.available, false); assert.equal(pc.count, 0);
    assert.deepEqual(W.mergeIntoProject(p, s).added, []);
  }
  assert.equal((await W.requestAccess()).available, false);
});

test('roots: add/dedupe/rename/remove, persisted locally and in project.project.workspace', async () => {
  const storage = mem();
  await W.init({ desktop: null, storage });
  const p = C.newProject();
  const a = W.addRoot(p, { label: 'R', path: 'C:\\R_projects\\' }).root;
  assert.equal(a.path, 'C:/R_projects');
  assert.ok(W.addRoot(p, { label: 'dup', path: 'c:/r_projects' }).existing);
  const b = W.addRoot(p, { path: '~/.claude/skills' }).root;
  assert.equal(b.label, 'skills');
  assert.equal(W.renameRoot(p, a.id, 'Main').root.label, 'Main');
  assert.equal(p.project.workspace.roots.length, 2);
  assert.equal(JSON.parse(storage.getItem(W._KEY)).roots[0].label, 'Main');
  // another device: empty local storage, roots come from the project
  await W.init({ desktop: null, storage: mem() });
  const got = W.getRoots(p);
  assert.equal(got.length, 2); assert.ok(got.every((r) => r.fromProject));
  // local wins on the same id
  const st2 = mem(); st2.setItem(W._KEY, JSON.stringify({ roots: [{ id: a.id, label: 'Local', path: 'D:/x' }] }));
  await W.init({ desktop: null, storage: st2 });
  assert.equal(W.getRoots(p).find((r) => r.id === a.id).path, 'D:/x');
  assert.ok(W.removeRoot(p, a.id).removed);
  assert.equal(W.getRoots(p).some((r) => r.id === a.id), false);
  // survives core normalisation (cloud carries project meta)
  assert.ok(C.normalizeProject(p).project.workspace.roots);
});

test('scan across two roots: kinds, skips, depth, duplicates, collisions', async () => {
  const t = await setup();
  try {
    const prog = [];
    const s = await W.scan([t.ra, t.rb], { onProgress: (x) => prog.push(x) });
    assert.equal(s.available, true);
    const f = Object.keys(s.files).sort();
    assert.ok(f.includes('skills/alpha-one/SKILL.md'));
    assert.ok(f.includes('skills/alpha-one/scripts/run.R'));
    assert.ok(f.includes('skills/beta/SKILL.md') && f.includes('skills/beta-2/SKILL.md'));
    assert.ok(f.includes('skills/dash/SKILL.md') && f.includes('skills/ok-eight/SKILL.md'));
    assert.ok(f.includes('agents/helper.md'));
    for (const bad of ['in-node-modules', 'in-renv', 'in-git', 'toodeep', 'notagent']) assert.ok(!f.some((x) => x.includes(bad)), bad);
    assert.ok(!f.some((x) => x.includes('bin') || x.includes('big.txt') || x.includes('.bak-')));
    assert.ok(s.flags.some((x) => x.type === 'skipped-file' && x.reason === 'binary'));
    assert.ok(s.flags.some((x) => x.type === 'skipped-file' && x.reason === 'too-large'));
    assert.ok(s.flags.some((x) => x.type === 'depth-limit'));
    // CRLF normalised to LF
    assert.equal(s.files['skills/alpha-one/scripts/run.R'], 'x <- 1\nprint(x)\n');
    // identical duplicate is flagged, not imported twice
    const dup = s.flags.find((x) => x.type === 'duplicate');
    assert.equal(dup.name, 'alpha-one');
    assert.equal(s.items.filter((i) => i.name === 'alpha-one' && i.status === 'ok').length, 1);
    // collision renamed, frontmatter rewritten, no '--'
    const col = s.flags.find((x) => x.type === 'collision');
    assert.equal(col.renamedTo, 'beta-2');
    assert.match(s.files['skills/beta-2/SKILL.md'], /^name: beta-2$/m);
    assert.ok(!Object.keys(s.files).some((x) => x.includes('--')));
    assert.equal(s.origins['beta-2'].rootId, t.rb.id);
    assert.equal(s.origins.beta.rootId, t.ra.id);
    assert.equal(s.origins.beta.relDir, 'proj1/nested/deep/skills/beta');
    assert.equal(s.origins.helper.kind, 'agent'); assert.equal(s.origins.helper.file, 'helper.md');
    // mcp merged: first wins, conflict flagged
    const mcp = JSON.parse(s.files['.mcp.json']).mcpServers;
    assert.equal(mcp.sql.command, 'npx'); assert.ok(mcp.web);
    assert.ok(s.flags.some((x) => x.type === 'mcp-conflict' && x.name === 'sql'));
    assert.ok(prog.length >= 1 && prog.at(-1).done);
    assert.ok(s.stats.skills >= 6 && s.stats.agents === 1);
    // cancel
    const c = await W.scan([t.ra], { signal: { aborted: true } });
    assert.equal(c.cancelled, true);
    // unreadable root is a flag, not an exception
    const e = await W.scan([{ id: 'zz', label: 'gone', path: t.tmp + '/nope' }]);
    assert.ok(e.flags.some((x) => x.type === 'root-error'));
  } finally { await t.cleanup(); }
});

test('merge into project sets origin, survives normalisation; rescan is idempotent', async () => {
  const t = await setup();
  try {
    const s = await W.scan([t.ra, t.rb]);
    const rep = W.mergeIntoProject(t.project, s);
    assert.ok(rep.added.includes('alpha-one') && rep.added.includes('beta-2') && rep.added.includes('helper'));
    const n = t.project.nodes.find((x) => x.name === 'beta-2');
    assert.deepEqual(n.origin, { rootId: t.rb.id, dir: 'other/.claude/skills/beta', kind: 'skill' });
    assert.equal(C.normalizeProject(t.project).nodes.find((x) => x.name === 'beta-2').origin.rootId, t.rb.id);
    assert.ok(t.project.nodes.some((x) => x.type === 'connector' && x.server === 'web'));
    const before = t.project.nodes.length;
    const rep2 = W.mergeIntoProject(t.project, await W.scan([t.ra, t.rb]));
    assert.equal(rep2.added.length, 0); assert.equal(t.project.nodes.length, before);
    // origin only set when missing
    const x = t.project.nodes.find((q) => q.name === 'dash'); delete x.origin;
    assert.deepEqual(W.mergeIntoProject(t.project, await W.scan([t.ra])).originSet, ['dash']);
  } finally { await t.cleanup(); }
});

test('plan: diff, statuses, needs-root, deleted-on-disk, assign; apply with backups; idempotent', async () => {
  const t = await setup();
  try {
    W.mergeIntoProject(t.project, await W.scan([t.ra, t.rb]));
    // first apply normalises disk to the compiled form; then everything is unchanged
    let pl = await W.plan(t.project);
    const r0 = await W.apply(pl, { backup: true });
    assert.equal(r0.errors.length, 0);
    pl = await W.plan(t.project);
    for (const i of pl.filter((q) => q.kind !== 'connector')) assert.equal(i.status, 'unchanged', i.name + ' ' + i.reason);
    // CRLF file stays CRLF after the first apply? (run.R was CRLF on drive A)
    const ra = await fsp.readFile(`${t.A}/proj1/.claude/skills/alpha-one/scripts/run.R`, 'utf8');
    assert.ok(ra.includes('\r\n'));

    // edit a node -> changed with unified diff
    const alpha = t.project.nodes.find((n) => n.name === 'alpha-one');
    alpha.body = alpha.body.replace('Do the thing.', 'Do the NEW thing.');
    alpha.files.push({ path: 'references/extra.md', content: '# Extra\n' });
    pl = await W.plan(t.project);
    const ia = pl.find((i) => i.nodeId === alpha.id);
    assert.equal(ia.status, 'changed');
    assert.match(ia.diff, /^--- a\/SKILL\.md$/m); assert.match(ia.diff, /^\+\+\+ b\/SKILL\.md$/m);
    assert.match(ia.diff, /^-Do the thing\.$/m); assert.match(ia.diff, /^\+Do the NEW thing\.$/m);
    assert.match(ia.diff, /^@@ -\d+,\d+ \+\d+,\d+ @@$/m);
    assert.equal(ia.files.find((f) => f.rel === 'references/extra.md').status, 'new');
    assert.equal(ia.path, `${t.A}/proj1/.claude/skills/alpha-one/SKILL.md`);

    // needs-root / deleted-on-disk / assign
    const loose = C.newNode('skill', { name: 'loose-skill', description: 'x. Use when y.' });
    t.project.nodes.push(loose);
    const dashNode = t.project.nodes.find((n) => n.name === 'dash');
    await fsp.rm(`${t.A}/dash`, { recursive: true });
    pl = await W.plan(t.project);
    assert.equal(pl.find((i) => i.nodeId === loose.id).status, 'needs-root');
    assert.equal(pl.find((i) => i.nodeId === dashNode.id).status, 'deleted-on-disk');
    const pa = await W.plan(t.project, { assign: { [loose.id]: t.rb.id } });
    const il = pa.find((i) => i.nodeId === loose.id);
    assert.equal(il.status, 'new'); assert.equal(il.path, `${t.B}/.claude/skills/loose-skill/SKILL.md`);

    // apply: backup, orphan survives, deleted not recreated, originUpdates for assigned
    await fsp.writeFile(`${t.A}/proj1/.claude/skills/alpha-one/orphan.txt`, 'keep me');
    pl = await W.plan(t.project, { assign: { [loose.id]: t.rb.id } });
    assert.deepEqual(pl.find((i) => i.nodeId === alpha.id).orphans.sort(), ['big.txt', 'blob.bin', 'orphan.txt']);
    const rep = await W.apply(pl, { backup: true });
    const w = rep.written.find((x) => x.abs.endsWith('alpha-one/SKILL.md'));
    assert.equal(w.action, 'updated');
    assert.match(w.backup, /SKILL\.md\.bak-\d{8}-\d{6}(-\d+)?$/);
    assert.match(await fsp.readFile(w.backup, 'utf8'), /Do the thing\./);
    assert.match(await fsp.readFile(w.abs, 'utf8'), /NEW thing/);
    assert.ok(rep.written.some((x) => x.action === 'created' && x.abs.endsWith('references/extra.md')));
    assert.ok(rep.written.some((x) => x.abs === `${t.B}/.claude/skills/loose-skill/SKILL.md`));
    assert.ok(rep.skipped.some((x) => x.reason === 'deleted-on-disk'));
    assert.equal(rep.originUpdates.length, 1); assert.equal(rep.originUpdates[0].origin.rootId, t.rb.id);
    assert.equal(await fsp.readFile(`${t.A}/proj1/.claude/skills/alpha-one/orphan.txt`, 'utf8'), 'keep me');
    assert.ok(!(await fsp.stat(`${t.A}/dash`).catch(() => null)));
    // no-backup option
    alpha.body += '\nMore.\n';
    const rn = await W.apply(await W.plan(t.project), { backup: false });
    assert.equal(rn.backups.length, 0);
    // recreateDeleted
    const rr = await W.apply(await W.plan(t.project), { recreateDeleted: true, only: [dashNode.id] });
    assert.ok(rr.written.some((x) => x.abs === `${t.A}/dash/SKILL.md`));
    // rescans never import backups
    const s2 = await W.scan([t.ra]);
    assert.ok(!Object.keys(s2.files).some((x) => x.includes('.bak-')));
  } finally { await t.cleanup(); }
});

test('apply skips a file edited on disk after the plan', async () => {
  const t = await setup();
  try {
    W.mergeIntoProject(t.project, await W.scan([t.ra]));
    const dash = t.project.nodes.find((n) => n.name === 'dash');
    dash.body = 'changed in graph';
    const pl = await W.plan(t.project);
    await fsp.appendFile(`${t.A}/dash/SKILL.md`, '\nedited meanwhile\n');
    const rep = await W.apply(pl.filter((i) => i.nodeId === dash.id));
    assert.equal(rep.written.length, 0);
    assert.ok(rep.skipped.some((x) => x.reason === 'changed-since-plan'));
    assert.match(await fsp.readFile(`${t.A}/dash/SKILL.md`, 'utf8'), /edited meanwhile/);
  } finally { await t.cleanup(); }
});

test('path safety', async () => {
  assert.equal(W.isInside('C:/R', 'C:/R/a/b'), true);
  assert.equal(W.isInside('C:/R', 'c:\\r\\a'), true);
  assert.equal(W.isInside('C:/R', 'C:/R'), false);
  assert.equal(W.isInside('C:/R', 'C:/R2/a'), false);
  assert.equal(W.isInside('C:/R', 'C:/R/../x'), false);
  assert.equal(W.isInside('C:/R', 'C:/R/a/../../x'), false);
  assert.equal(W.safeJoin('/r', '../x'), null);
  assert.equal(W.safeJoin('/r', '/etc/passwd'), null);
  assert.equal(W.safeJoin('/r', 'C:/x'), null);
  assert.equal(W.safeJoin('/r', 'a/./b'), '/r/a/b');
  const t = await setup();
  try {
    W.mergeIntoProject(t.project, await W.scan([t.ra]));
    // poisoned origin (e.g. from the cloud) is refused at plan time
    const d = t.project.nodes.find((n) => n.name === 'dash');
    for (const bad of ['../../etc', '/etc', 'C:/Windows', 'a/../../..']) {
      d.origin = { rootId: t.ra.id, dir: bad, kind: 'skill' };
      const i = (await W.plan(t.project)).find((q) => q.nodeId === d.id);
      assert.equal(i.status, 'needs-root'); assert.equal(i.reason, 'unsafe-origin');
    }
    d.origin = { rootId: 'unknown-root', dir: 'dash', kind: 'skill' };
    assert.equal((await W.plan(t.project)).find((q) => q.nodeId === d.id).reason, 'root-unknown');
    // a hand-crafted plan pointing outside the roots is never written
    const outside = `${t.tmp}/escape.txt`;
    const evil = [{ nodeId: 'x', rootId: t.ra.id, status: 'new', files: [
      { rel: 'x', abs: outside, status: 'new', text: 'pwn', diskHash: '' },
      { rel: 'y', abs: `${t.A}/../escape2.txt`, status: 'new', text: 'pwn', diskHash: '' },
      { rel: 'z', abs: `${t.B}/z.txt`, status: 'new', text: 'pwn', diskHash: '' }] }];
    const rep = await W.apply(evil, { roots: [t.ra] });
    assert.equal(rep.written.length, 0); assert.equal(rep.skipped.length, 3);
    assert.ok(!(await fsp.stat(outside).catch(() => null)));
    // symlink inside the root pointing outside is refused (skipped on platforms without symlink rights)
    try {
      await fsp.mkdir(`${t.tmp}/elsewhere`);
      await fsp.symlink(`${t.tmp}/elsewhere`, `${t.A}/link`, 'dir');
      const r2 = await W.apply([{ nodeId: 'x', rootId: t.ra.id, status: 'new', files: [{ rel: 'q', abs: `${t.A}/link/q.txt`, status: 'new', text: 'pwn', diskHash: '' }] }], { roots: [t.ra] });
      assert.equal(r2.written.length, 0);
      assert.ok(!(await fsp.stat(`${t.tmp}/elsewhere/q.txt`).catch(() => null)));
    } catch (e) { if (e.code !== 'EPERM') throw e; }
  } finally { await t.cleanup(); }
});

test('pendingFromCloud', async () => {
  const t = await setup();
  try {
    W.mergeIntoProject(t.project, await W.scan([t.ra]));
    await W.apply(await W.plan(t.project));
    const cloud = JSON.parse(JSON.stringify(t.project));
    cloud.nodes.find((n) => n.name === 'dash').body = 'edited elsewhere';
    cloud.nodes.find((n) => n.name === 'beta').body = 'edited elsewhere too';
    const none = await W.pendingFromCloud(cloud, false);
    assert.equal(none.count, 0); assert.equal(none.skipped, true);
    const p = await W.pendingFromCloud(cloud, true);
    assert.equal(p.count, 2);
    assert.deepEqual(p.items.map((i) => i.name).sort(), ['beta', 'dash']);
    // a device with no local roots still resolves them from the cloud project's workspace
    await W.init({ desktop: { fs: fakeFs }, storage: mem() });
    assert.equal((await W.pendingFromCloud(cloud, true)).count, 2);
    // nothing was written
    assert.doesNotMatch(await fsp.readFile(`${t.A}/dash/SKILL.md`, 'utf8'), /edited elsewhere/);
  } finally { await t.cleanup(); }
});

test('diffLines', () => {
  assert.equal(W.diffLines('a\nb\n', 'a\nb\n'), '');
  const d = W.diffLines('a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n', 'a\nB\nc\nd\ne\nf\ng\nh\ni\nj\nk\n', 'f.txt');
  assert.match(d, /^--- a\/f\.txt\n\+\+\+ b\/f\.txt\n@@ -1,5 \+1,5 @@\n a\n-b\n\+B\n c\n d\n e\n@@ -8,3 \+8,4 @@/);
  assert.match(W.diffLines('', 'x\ny\n'), /@@ -0,0 \+1,2 @@\n\+x\n\+y\n$/);
  assert.equal(W.diffLines('a\r\nb', 'a\nb'), '');
});

test('merge into a graph that already has the skill refreshes its disk shape (no reformat on save)', () => {
  const src = '---\nname: foo-bar\nmodel: sonnet\ndescription: Does x\n---\n\nBody, see scripts/a.py.';
  const files = { 'skills/foo-bar/SKILL.md': src, 'skills/foo-bar/scripts/a.py': 'x\n' };
  const p = C.importFiles(files).project;
  for (const f of ['srcFront', 'srcNoRes', 'srcNoEol']) delete p.nodes[0][f]; // a node from an older build
  assert.notEqual(C.compileProject(p)['skills/foo-bar/SKILL.md'], src);
  const rep = W.mergeIntoProject(p, { files, origins: {} });
  assert.deepEqual(rep.kept, ['foo-bar']);
  assert.equal(C.compileProject(p)['skills/foo-bar/SKILL.md'], src);
});

test('graph file: save writes <home root>/.claude/skillgraph.json; a new graph from a rescan gets arrows and positions back', async () => {
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'sgwg-'));
  try {
    const R = fwd(path.join(tmp, 'film'));
    await put(`${R}/.claude/skills/film-a/SKILL.md`, skill('film-a'));
    await put(`${R}/.claude/skills/film-b/SKILL.md`, skill('film-b'));
    await W.init({ desktop: { fs: fakeFs, os: { platform: async () => 'linux', homedir: async () => tmp }, permissions: { state: async () => 'granted' } }, storage: mem() });
    const p = C.newProject({ name: 'F', pluginName: 'ff' });
    const r = W.addRoot(p, { label: 'film', path: R }).root;
    W.mergeIntoProject(p, await W.scan([r]));
    const a = p.nodes.find((n) => n.name === 'film-a'), b = p.nodes.find((n) => n.name === 'film-b');
    C.addEdge(p, a.id, b.id, 'NEXT'); a.x = 777; a.y = 333;
    const pl = await W.plan(p, { roots: [r] });
    const g = pl.find((i) => i.kind === 'graph');
    assert.equal(g.files[0].abs, `${R}/.claude/skillgraph.json`);
    assert.equal(g.status, 'new');
    const rep = await W.apply(pl, { roots: [r], project: p });
    assert.equal(rep.errors.length, 0);
    const saved = JSON.parse(await fsp.readFile(`${R}/.claude/skillgraph.json`, 'utf8'));
    assert.equal(saved.project.workspace, undefined, 'folder paths are not written');
    assert.equal((await W.plan(p, { roots: [r] })).find((i) => i.kind === 'graph').status, 'unchanged');
    const s = await W.scan([r]);
    assert.ok(s.files['skillgraph.json']);
    assert.equal(s.items.filter((i) => i.kind === 'skill').length, 2, 'the graph file is not a skill');
    const np = C.newProject({});
    W.mergeIntoProject(np, s, {});
    const a2 = np.nodes.find((n) => n.name === 'film-a'), b2 = np.nodes.find((n) => n.name === 'film-b');
    assert.ok(np.edges.some((e) => e.from === a2.id && e.to === b2.id && e.kind === 'NEXT'));
    assert.equal(a2.x, 777); assert.equal(a2.y, 333);
  } finally { await fsp.rm(tmp, { recursive: true, force: true }); }
});
