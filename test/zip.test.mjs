import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const SGZip = require('../src/zip.js');
const dec = new TextDecoder();
const enc = new TextEncoder();

test('crc32 known vectors', () => {
  assert.equal(SGZip.crc32(enc.encode('123456789')), 0xCBF43926);
  assert.equal(SGZip.crc32(new Uint8Array(0)), 0);
});

test('round trip with UTF-8 names, empty file, 200 KB text', async () => {
  const big = 'Line of text — zażółć gęślą jaźń\n'.repeat(7000).slice(0, 200 * 1024);
  const bin = new Uint8Array([0, 1, 2, 255, 254]);
  const blob = await SGZip.writeZip({ 'plug/skills/zażółć/SKILL.md': '# Cześć 日本語', 'plug/empty.txt': '', 'plug/big.txt': big, 'plug/b.bin': bin });
  assert.equal(blob.type, 'application/zip');
  const out = await SGZip.readZip(await blob.arrayBuffer());
  assert.deepEqual(Object.keys(out).sort(), ['plug/b.bin', 'plug/big.txt', 'plug/empty.txt', 'plug/skills/zażółć/SKILL.md']);
  assert.equal(dec.decode(out['plug/skills/zażółć/SKILL.md']), '# Cześć 日本語');
  assert.equal(out['plug/empty.txt'].length, 0);
  assert.equal(dec.decode(out['plug/big.txt']), big);
  assert.deepEqual([...out['plug/b.bin']], [...bin]);
  assert.ok(blob.size < big.length, 'deflate should compress');
});

function pyZip(compression) {
  const dir = mkdtempSync(join(tmpdir(), 'sgzip-'));
  const file = join(dir, 'a.zip');
  const code = `
import sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'w', getattr(zipfile, sys.argv[2])) as z:
    z.writestr('root/skills/x/SKILL.md', '---\\nname: x\\n---\\n' + 'hello world ' * 5000)
    z.writestr('root/zażółć.txt', 'utf8 name')
    z.writestr('root/empty.txt', '')
    z.writestr(zipfile.ZipInfo('root/dir/'), '')
`;
  const args = ['-I', '-c', code, file, compression];
  try { execFileSync('python3', args, { stdio: 'pipe' }); }
  catch { execFileSync('python', args, { stdio: 'pipe' }); } // Windows: python3 is the Store stub
  const bytes = readFileSync(file);
  rmSync(dir, { recursive: true, force: true });
  return bytes;
}

for (const mode of ['ZIP_DEFLATED', 'ZIP_STORED']) {
  test(`readZip of Python zipfile ${mode}`, async () => {
    const out = await SGZip.readZip(pyZip(mode));
    assert.deepEqual(Object.keys(out).sort(), ['root/empty.txt', 'root/skills/x/SKILL.md', 'root/zażółć.txt']);
    assert.equal(dec.decode(out['root/skills/x/SKILL.md']), '---\nname: x\n---\n' + 'hello world '.repeat(5000));
    assert.equal(dec.decode(out['root/zażółć.txt']), 'utf8 name');
    assert.equal(out['root/empty.txt'].length, 0);
  });
}

test('readZip rejects garbage', async () => {
  await assert.rejects(SGZip.readZip(new Uint8Array(100)));
});
