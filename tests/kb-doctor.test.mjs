import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const cli = fileURLToPath(new URL('../bin/kb-doctor.mjs', import.meta.url));
const fixture = fileURLToPath(new URL('./fixtures/kb-mini/', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'kb-doctor-tests-'));
const fixed = '2026-12-09';
after(() => rmSync(work, { recursive: true, force: true }));

function run(args) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function check(root, name, ...options) {
  const out = join(work, name);
  const site = join(out, 'index.html');
  const result = run(['check', '--root', root, '--out', out, '--site', site, '--json', '--date', fixed, ...options]);
  return { ...result, out, site, report: result.stdout ? JSON.parse(result.stdout) : null };
}

const sample = check(fixture, 'sample');
assert.equal(sample.status, 0, sample.stderr);
const { report } = sample;
const findings = (rule, file) => report.findings.filter((item) => item.rule === rule && (!file || item.file === file));
const sorted = (values) => [...values].sort();

test('生成三种产物并给出稳定的 JSON 接口', () => {
  assert.equal(report.schema, 'kb-doctor-1');
  assert.equal(report.root, '.');
  assert.equal(report.generatedAt, '2026-12-09T00:00:00.000Z');
  assert.equal(sample.stdout, readFileSync(join(sample.out, 'report', 'report.json'), 'utf8'));
  assert.match(readFileSync(join(sample.out, 'report', 'REPORT.md'), 'utf8'), /健康分.+问题最多的文件/s);
  assert.match(readFileSync(sample.site, 'utf8'), /<script type="application\/json" id="report-data">/);
});

test('报告路径相对化且每条证据有行号', () => {
  assert.doesNotMatch(sample.stdout, /(?:[A-Z]:[\\/]|file:\/\/|\\\\\\\\[^\\]+\\\\\\\\)/i);
  for (const item of report.findings) {
    assert.ok(Number.isInteger(item.line) && item.line >= 1);
    assert.ok(item.detail && /[\p{Script=Han}]/u.test(item.message));
    assert.ok(['error', 'warn', 'info'].includes(item.severity));
  }
});

test('LINK-001 发现普通相对断链和规范化目标', () => {
  assert.ok(findings('LINK-001').some(({ detail }) => detail.target === 'missing.md' && detail.kind === 'link'));
});

test('LINK-001 发现图片断链', () => {
  assert.ok(findings('LINK-001').some(({ detail }) => detail.target === 'assets/missing.png' && detail.kind === 'image'));
});

test('LINK-001 检查 Markdown 引用式定义', () => {
  assert.ok(findings('LINK-001').some(({ detail }) => detail.target === 'assets/(缺失).txt'));
});

test('LINK-001 支持有效 URL 编码、空格、标题及父目录相对路径', () => {
  assert.equal(findings('LINK-001').length, 3);
  assert.equal(findings('LINK-001', '案例/18_演练.md').length, 0);
});

test('LINK-001 忽略围栏、行内代码、本页锚点、绝对路径和外链', () => {
  assert.deepEqual(sorted(findings('LINK-001').map(({ detail }) => detail.target)),
    sorted(['assets/(缺失).txt', 'assets/missing.png', 'missing.md']));
});

test('LINK-002 定位根文档中不存在的整节', () => {
  const item = findings('LINK-002').find(({ detail }) => detail.document === '02');
  assert.equal(item.detail.target, '02_取样.md');
  assert.deepEqual(item.detail.missing, ['9']);
});

test('LINK-002 区分存在和不存在的小节', () => {
  const items = findings('LINK-002').filter(({ detail }) => detail.document === '04');
  assert.deepEqual(items.map(({ detail }) => detail.missing), [['10.5'], ['10.7']]);
  assert.deepEqual(items[1].detail.sections, ['10.4', '10.7']);
});

test('LINK-002 检查专题范围两端并允许中间章节缺失', () => {
  const items = findings('LINK-002').filter(({ detail }) => detail.document === 'T31');
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].detail.sections, ['1', '7']);
  assert.deepEqual(items[0].detail.missing, ['7']);
});

test('LINK-002 支持案例空间和标题中的显式节号', () => {
  const items = findings('LINK-002').filter(({ detail }) => detail.document === '案例/18');
  assert.equal(items.length, 1);
  assert.equal(items[0].detail.target, '案例/18_演练.md');
  assert.deepEqual(items[0].detail.missing, ['6']);
});

test('LINK-002 能区分文档缺失和章节缺失', () => {
  const item = findings('LINK-002').find(({ detail }) => detail.document === '99');
  assert.equal(item.detail.target, null);
  assert.equal(item.detail.resolution, 'missing');
});

test('标题与 Markdown 链接标签内的文档号也能定位章节引用', () => {
  const root = join(work, 'linked-anchors');
  mkdirSync(root);
  writeFileSync(join(root, '02.md'), '# 目标\n\n## 记录 §3\n');
  writeFileSync(join(root, 'README.md'),
    '# 导航\n\n## 阅读 `02` §8\n\n[02](02.md) §9，02 §3。\n\n[T93](专题/T93_缺页.md)\n');
  const result = check(root, 'linked-anchors-out');
  assert.equal(result.status, 0);
  assert.deepEqual(result.report.findings.filter(({ rule }) => rule === 'LINK-002').map(({ detail }) => detail.missing),
    [['8'], ['9']]);
  assert.deepEqual(result.report.findings.filter(({ rule }) => rule === 'NAV-001').map(({ detail }) => detail.document), ['T93']);
});

test('NAV-001 检查导航表中的根编号、案例号和专题号', () => {
  assert.deepEqual(sorted(findings('NAV-001').map(({ detail }) => detail.document)),
    sorted(['96', '99', 'T98', '案例/97']));
});

test('NAV-001 排除旧编号、表中统计值和代码样例', () => {
  const ids = findings('NAV-001').map(({ detail }) => detail.document);
  assert.ok(['91', '85', '18', '45'].every((id) => !ids.includes(id)));
  assert.equal(findings('NAV-001', 'START_HERE.md').length, 0);
});

test('INDEX-001 自引不构成入链，正常文档引用算入链', () => {
  assert.ok(findings('INDEX-001', '孤立.md').length);
  for (const file of ['02_取样.md', '04_复核.md', '专题/T31_演示.md', '案例/18_演练.md', 'START_HERE.md', '问题.md']) {
    assert.equal(findings('INDEX-001', file).length, 0, file);
  }
});

test('INDEX-001 按四类辅助目录豁免', () => {
  for (const file of ['templates/空白.md', 'prompts/提示.md', 'tools/说明.md', '维护/日志.md']) {
    assert.ok(report.files.some((entry) => entry.file === file));
    assert.equal(findings('INDEX-001', file).length, 0);
  }
});

test('FENCE-001 发现未闭合并标记开启位置', () => {
  assert.deepEqual(findings('FENCE-001').map(({ file, line }) => [file, line]), [['问题.md', 12]]);
});

test('FENCE-002 只报告无语言的开启围栏', () => {
  assert.deepEqual(findings('FENCE-002').map(({ file, line }) => [file, line]), [['问题.md', 8]]);
  assert.equal(findings('FENCE-002')[0].severity, 'warn');
});

test('引用块中的围栏屏蔽代码，未闭合时在引用块结束处收束', () => {
  const root = join(work, 'quoted-fences');
  mkdirSync(root);
  writeFileSync(join(root, 'README.md'),
    '# 演示\n\n> ~~~text\n> [代码示例](fake.md)\n> ~~~\n\n> ~~~md\n> [代码示例](fake2.md)\n\n[断链](absent.md)\n');
  const result = check(root, 'quoted-fences-out');
  assert.deepEqual(result.report.findings.filter(({ rule }) => rule === 'LINK-001').map(({ detail }) => detail.target), ['absent.md']);
  assert.deepEqual(result.report.findings.filter(({ rule }) => rule === 'FENCE-001').map(({ line }) => line), [7]);
});

test('HEAD-001 发现跳级且忽略代码中的标题', () => {
  assert.deepEqual(findings('HEAD-001').map(({ file, line }) => [file, line]), [['README.md', 5]]);
});

test('HEAD-002 非专题多个 H1 命中、专题多 H1 豁免', () => {
  assert.deepEqual(findings('HEAD-002').map(({ file, line }) => [file, line]), [['README.md', 7]]);
});

test('HEAD-003 对重复小节记录首次行号', () => {
  assert.deepEqual(findings('HEAD-003', '02_取样.md').map(({ detail }) => detail), [{ section: '5', firstLine: 3 }]);
  assert.equal(findings('HEAD-003', '04_复核.md').length, 0);
});

test('PLACEHOLDER-001 同行列出所有标记，忽略无标记的文档', () => {
  assert.deepEqual(findings('PLACEHOLDER-001', 'README.md')[0].detail.markers,
    ['TODO', 'FIXME', '待补', '%%CUT%%', '锟斤拷', '�']);
  assert.equal(findings('PLACEHOLDER-001', '02_取样.md').length, 0);
});

test('ENC-001 区分有效 UTF-8 中的替换符和非法 UTF-8 文件', () => {
  const items = findings('ENC-001');
  assert.equal(items.length, 2);
  assert.equal(items.find(({ file }) => file === 'README.md').detail.validUtf8, true);
  assert.equal(items.find(({ file }) => file === 'encoding-invalid.md').detail.validUtf8, false);
  assert.equal(items.some(({ file }) => file === '02_取样.md'), false);
});

test('DUP-001 报告跨文档近似段落两处位置，证据不带正文', () => {
  assert.equal(findings('DUP-001').length, 1);
  const { file, line, detail } = findings('DUP-001')[0];
  assert.deepEqual([file, line, detail.otherFile, detail.otherLine], ['04_复核.md', 7, '02_取样.md', 5]);
  assert.ok(detail.similarity >= 0.8 && detail.similarity < 1);
  assert.deepEqual(sorted(Object.keys(detail)), ['otherFile', 'otherLine', 'similarity']);
});

test('DUP-001 忽略同一文件重复、短段落和低相似长段落', () => {
  const root = join(work, 'dup-negative');
  mkdirSync(root);
  const long = '晨光穿过微尘落在窗台，远处灯塔的阴影退到墙角，维修员根据时钟记录迟到的风向。'.repeat(3);
  const short = '每颗蓝色珠子都放在盘中';
  writeFileSync(join(root, 'a.md'), '# A\n\n' + long + '\n\n' + long + '\n\n' + short);
  writeFileSync(join(root, 'b.md'), '# B\n\n' + '环形轨道逐渐结霜，值班员切断了通往高地的供暖管线。'.repeat(5) + '\n\n' + short);
  assert.equal(check(root, 'dup-negative-out').report.findings.some(({ rule }) => rule === 'DUP-001'), false);
});

test('METRIC-001 超过 20 KiB 的无二级目录文档命中，有二级目录的长文豁免', () => {
  assert.deepEqual(findings('METRIC-001').map(({ file }) => file), ['long-no-outline.md']);
  assert.ok(report.files.find(({ file }) => file === 'long-with-outline.md').bytes > 20 * 1024);
  assert.equal(findings('METRIC-001')[0].severity, 'info');
});

test('汇总中目录、规则、严重度、Top 文件与健康分对应原始发现', () => {
  const { summary } = report;
  assert.equal(summary.bySeverity.total, report.findings.length);
  assert.equal(Object.values(summary.byRule).reduce((total, count) => total + count, 0), report.findings.length);
  assert.equal(Object.values(summary.byDirectory).reduce((total, dir) => total + dir.documents, 0), report.files.length);
  assert.ok(summary.topFiles.every((file, i, rows) => i === 0 || rows[i - 1].total >= file.total));
  assert.equal(summary.score, Math.max(0, Math.round(100 -
    (10 * summary.bySeverity.error + 3 * summary.bySeverity.warn) / report.files.length)));
});

test('严格模式返回 1 且写出完整报告，常规模式为 0', () => {
  const strict = check(fixture, 'strict', '--strict');
  assert.equal(strict.status, 1);
  assert.equal(strict.stdout, sample.stdout);
  assert.ok(readFileSync(strict.site).length > 0);
});

test('仅警告时严格模式仍成功', () => {
  const root = join(work, 'warn-only');
  mkdirSync(root);
  writeFileSync(join(root, 'a.md'), '# A\n\nTODO\n');
  const result = check(root, 'warn-only-out', '--strict');
  assert.equal(result.status, 0);
  assert.equal(result.report.summary.bySeverity.error, 0);
  assert.ok(result.report.summary.bySeverity.warn > 0);
});

test('帮助成功，缺少参数、未知参数及无效日期返回 2', () => {
  const help = run(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--root/);
  for (const args of [
    ['check'], ['check', '--unknown'],
    ['check', '--root', fixture, '--out', work, '--date', '2026-02-30'],
  ]) {
    const result = run(args);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /请|必须/);
  }
});

test('拒绝库内输出和指向库内的目录链接', () => {
  const root = join(work, 'protected');
  const alias = join(work, 'protected-alias');
  mkdirSync(root);
  symlinkSync(root, alias, 'junction');
  assert.equal(run(['check', '--root', root, '--out', join(root, 'new')]).status, 2);
  assert.equal(run(['check', '--root', root, '--out', work, '--site', join(alias, 'new.html')]).status, 2);
  assert.deepEqual(readdirSync(root), []);
});

test('报告和站点路径冲突时提前退出', () => {
  const out = join(work, 'colliding-output');
  mkdirSync(out);
  const result = run(['check', '--root', fixture, '--out', out, '--site', join(out, 'report')]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /输出文件路径互相冲突/);
  assert.deepEqual(readdirSync(out), []);
});

test('固定日期和输入时三个产物逐字节一致', () => {
  const second = check(fixture, 'second');
  assert.equal(second.status, 0);
  assert.equal(sample.stdout, second.stdout);
  for (const name of ['REPORT.md', 'report.json']) {
    assert.deepEqual(readFileSync(join(sample.out, 'report', name)), readFileSync(join(second.out, 'report', name)));
  }
  assert.deepEqual(readFileSync(sample.site), readFileSync(second.site));
});

test('站点含所有过滤控件且没有外链资源', () => {
  const html = readFileSync(sample.site, 'utf8');
  for (const id of ['query', 'rule', 'severity', 'directory']) assert.match(html, new RegExp('id="' + id + '"'));
  assert.match(html, /prefers-color-scheme:\s*dark/);
  assert.doesNotMatch(html, /<(?:script|img|link)\b[^>]*(?:src|href)=|@import|\bfetch\(/i);
});

test('省略 --site 时只生成报告目录，--json 省略时给中文摘要', () => {
  const out = join(work, 'without-site');
  const result = run(['check', '--root', fixture, '--out', out]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /已生成体检报告/);
  assert.deepEqual(readdirSync(out), [basename(join(out, 'report'))]);
});
