import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const cli = fileURLToPath(new URL('../bin/kb-doctor.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'kb-doctor-fix-'));
after(() => rmSync(work, { recursive: true, force: true }));

const fence = '`'.repeat(3);
const tilde = '~'.repeat(3);

function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function fixture(name, files) {
  const root = join(work, name);
  mkdirSync(root, { recursive: true });
  for (const [file, content] of Object.entries(files)) {
    const target = join(root, file);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return root;
}

const sample = [
  '# 示例', '', fence + 'text', '已标注', fence, '', fence, '裸围栏', fence, '',
  '> ' + tilde, '> 引用里的裸围栏', '> ' + tilde, '', tilde + ' ', '波浪号裸围栏', tilde, '',
].join('\n');

test('fix 默认只打印计划，不写文件', () => {
  const root = fixture('dry', { 'a.md': sample });
  const before = readFileSync(join(root, 'a.md'), 'utf8');
  const result = run(['fix', '--root', root]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /计划修改 3 行（1 个文件）/);
  assert.equal(readFileSync(join(root, 'a.md'), 'utf8'), before);
});

test('fix --write 给裸围栏补 text，且保留标注、引用前缀和尾随空格', () => {
  const root = fixture('write', { 'a.md': sample });
  const result = run(['fix', '--root', root, '--write']);
  assert.equal(result.status, 0, result.stderr);
  const lines = readFileSync(join(root, 'a.md'), 'utf8').split('\n');
  assert.equal(lines[2], fence + 'text');
  assert.equal(lines[6], fence + ' text');
  assert.equal(lines[10], '> ' + tilde + ' text');
  assert.equal(lines[14], tilde + ' text ');
  assert.match(result.stdout, /已修改 1 个文件、3 行/);
});

test('fix 可重复执行，第二次没有可修项', () => {
  const root = fixture('idempotent', { 'a.md': sample });
  assert.equal(run(['fix', '--root', root, '--write']).status, 0);
  const second = run(['fix', '--root', root, '--write']);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /没有可自动修复的发现/);
});

test('fix 保留 CRLF 换行', () => {
  const root = fixture('crlf', { 'b.md': ['# B', '', fence, '内容', fence, ''].join('\r\n') });
  const result = run(['fix', '--root', root, '--write']);
  assert.equal(result.status, 0, result.stderr);
  const raw = readFileSync(join(root, 'b.md'), 'utf8');
  assert.ok(raw.includes('\r\n'));
  assert.equal(raw.includes('\n\n'), false);
  assert.match(raw, new RegExp('^' + fence.replaceAll('`', '`') + ' text\r\n', 'm'));
});

test('fix --json 输出机器可读计划', () => {
  const root = fixture('json', { 'c.md': ['# C', '', fence, 'x', fence].join('\n') });
  const result = run(['fix', '--root', root, '--json']);
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.schema, 'kb-doctor-fix-1');
  assert.equal(plan.root, '.');
  assert.deepEqual(plan.rules, ['FENCE-002']);
  assert.equal(plan.fixes.length, 1);
  assert.equal(plan.fixes[0].file, 'c.md');
  assert.equal(plan.fixes[0].line, 3);
});

test('fix --rules 拒绝没有自动修复的规则', () => {
  const root = fixture('rules', { 'd.md': '# D\n' });
  const result = run(['fix', '--root', root, '--rules', 'DUP-001']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /没有自动修复：DUP-001/);
});

test('fix 不改没有发现围栏问题的文件', () => {
  const root = fixture('clean', { 'e.md': ['# E', '', fence + 'js', 'const a = 1;', fence, ''].join('\n') });
  const before = readFileSync(join(root, 'e.md'), 'utf8');
  const result = run(['fix', '--root', root, '--write']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, 'e.md'), 'utf8'), before);
  assert.match(result.stdout, /没有可自动修复的发现/);
});

test('fix 不重编码非法 UTF-8 文件', () => {
  const raw = Buffer.concat([Buffer.from('# A\n\n'+fence+'\n'), Buffer.from([0xff]), Buffer.from('\n'+fence+'\n')]);
  const root = fixture('invalid-utf8', { 'a.md': raw });
  const result = run(['fix', '--root', root, '--write']);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(join(root, 'a.md')), raw);
});

test('fix 仅改变围栏行，保留 BOM 和逐个 CRLF/LF/CR', () => {
  const raw = '\uFEFF' + fence + '\r\nbody\n' + fence + '\r\n';
  const mixed = '# B\r\n\n' + tilde + '\rbody\n' + tilde + '\r\n';
  const root = fixture('mixed-eol-bom', { 'a.md': raw, 'b.md': mixed });
  const result = run(['fix', '--root', root, '--write']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(root, 'a.md'), 'utf8'), raw.replace(fence, fence + ' text'));
  assert.equal(readFileSync(join(root, 'b.md'), 'utf8'), mixed.replace(tilde, tilde + ' text'));
});
