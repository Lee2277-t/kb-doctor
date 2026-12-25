#!/usr/bin/env node
import { mkdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import { collect, checkText, inside, outputPath } from '../src/collect.mjs';
import { parseStructure } from '../src/headings.mjs';
import { checkLinks } from '../src/links.mjs';
import { checkIncoming, checkReferences, referenceIndex } from '../src/anchors.mjs';
import { checkDuplicates } from '../src/dup.mjs';
import { makeReport, reportMarkdown, reportSarif } from '../src/report.mjs';
import { makeSite } from '../src/site.mjs';
import { applyFixes, fixableRules, planFixes } from '../src/fix.mjs';

const help = `kb-doctor · 离线知识库体检

用法
  kb-doctor check --root <知识库根> --out <输出目录> [--site <html路径>] [--sarif <sarif路径>] [--exclude <glob,glob>] [--json] [--strict] [--date YYYY-MM-DD]
  kb-doctor fix   --root <知识库根> [--rules <规则,规则>] [--write] [--json]
  kb-doctor --help

--root    Markdown 知识库根目录
--out     保存 report/report.json 和 report/REPORT.md 的目录
--site    可选，生成单文件 HTML，路径相对于当前工作目录
--sarif   可选，生成 SARIF 2.1.0 报告，供 GitHub Code Scanning 接入
--exclude 可选，忽略的路径/glob（逗号分隔）；也会自动读取根目录 .kbdoctorignore
--json    同步将 JSON 写入标准输出
--strict  发现 error 时返回 1，仍写出报告
--date    固定生成日期为当天 UTC 00:00，便于复现

fix 选项
--rules   只修这些规则，逗号分隔；可自动修复：${fixableRules.join('、')}（默认全部）
--write   真正写入文件；不加时只打印计划，不改任何文件
--json    把修复计划写成 JSON 输出

退出码 0 表示完成，1 表示严格模式发现错误，2 表示用法或执行错误。`;

async function atomicWrite(filename, contents) {
  const dir = path.dirname(filename);
  await mkdir(dir, { recursive: true });
  const temp = path.join(dir, '.kb-doctor-' + randomUUID() + '.tmp');
  // 用同目录临时文件替换，避免半份报告，也避免覆盖目标硬链接的原始内容。
  try {
    await writeFile(temp, contents, { encoding: 'utf8', flag: 'wx' });
    await rename(temp, filename);
  } finally {
    await rm(temp, { force: true });
  }
}

async function requireRoot(requested) {
  const root = await realpath(requested ?? '').catch(() => null);
  if (!root || !(await stat(root)).isDirectory()) throw new Error('无法打开知识库目录。请核对 --root 路径和读取权限。');
  return root;
}

async function runCheck(values) {
  if (!values.out?.trim() || values.site === '') {
    throw new Error('请提供 --root 和 --out 目录。使用 --site 时请提供 HTML 路径。');
  }

  const generatedAt = values.date === undefined ? new Date().toISOString() : values.date + 'T00:00:00.000Z';
  if (values.date !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)
    || !Number.isFinite(Date.parse(generatedAt)) || new Date(generatedAt).toISOString() !== generatedAt)) {
    throw new Error('--date 必须是真实的 YYYY-MM-DD 日期，例如 2026-12-09。');
  }

  const root = await requireRoot(values.root);

  const out = await outputPath(root, values.out);
  const jsonFile = await outputPath(root, path.join(out, 'report', 'report.json'));
  const markdownFile = await outputPath(root, path.join(out, 'report', 'REPORT.md'));
  const siteFile = values.site ? await outputPath(root, values.site) : null;
  const sarifFile = values.sarif ? await outputPath(root, values.sarif) : null;
  const outputs = [jsonFile, markdownFile, ...(siteFile ? [siteFile] : []), ...(sarifFile ? [sarifFile] : [])];
  const aliases = outputs.some((target, i) => outputs.slice(0, i)
    .some((other) => inside(target, other) || inside(other, target)));
  if (aliases) throw new Error('输出文件路径互相冲突。请为 JSON、Markdown 和 HTML 使用独立的文件路径。');
  for (const target of outputs) {
    const existing = await stat(target).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (existing && !existing.isFile()) throw new Error('输出目标已被目录或特殊文件占用。请改用普通文件路径。');
  }

  const exclude = values.exclude ? values.exclude.split(',').map((item) => item.trim()).filter(Boolean) : [];
  const collected = await collect(root, { exclude });
  const docs = collected.docs.map(parseStructure);
  const index = referenceIndex(docs);
  const incoming = new Set();
  const findings = [];
  for (const doc of docs) {
    const links = checkLinks(doc, collected.entries, incoming);
    findings.push(...doc.findings, ...checkText(doc), ...links.findings,
      ...checkReferences(doc, links.prose, index, incoming));
  }
  findings.push(...checkIncoming(docs, incoming), ...checkDuplicates(docs));

  const report = makeReport(docs, findings, generatedAt);
  const json = JSON.stringify(report, null, 2) + '\n';
  await atomicWrite(jsonFile, json);
  await atomicWrite(markdownFile, reportMarkdown(report));
  if (siteFile) await atomicWrite(siteFile, makeSite(report));
  if (sarifFile) await atomicWrite(sarifFile, JSON.stringify(reportSarif(report), null, 2) + '\n');
  if (values.json) process.stdout.write(json);
  else console.log(`已生成体检报告 · ${docs.length} 篇 · ${report.summary.bySeverity.total} 条发现。`);
  return values.strict && report.summary.bySeverity.error > 0 ? 1 : 0;
}

async function runFix(values) {
  const rules = values.rules
    ? values.rules.split(',').map((rule) => rule.trim()).filter(Boolean)
    : fixableRules;
  const root = await requireRoot(values.root);
  const exclude = values.exclude ? values.exclude.split(',').map((item) => item.trim()).filter(Boolean) : [];
  const collected = await collect(root, { exclude });
  const docs = collected.docs.map(parseStructure);
  const fixes = planFixes(docs, { rules });
  const files = new Set(fixes.map((fix) => fix.file)).size;

  if (values.json) {
    process.stdout.write(JSON.stringify({ schema: 'kb-doctor-fix-1', root: '.', rules, fixes }, null, 2) + '\n');
  } else {
    for (const fix of fixes) console.log(`${fix.file}:${fix.line} ${fix.rule} → ${fix.after.trim()}`);
  }

  if (!fixes.length) {
    if (!values.json) console.log('没有可自动修复的发现。');
    return 0;
  }
  if (!values.write) {
    if (!values.json) console.log(`计划修改 ${fixes.length} 行（${files} 个文件）；加 --write 落盘。`);
    return 0;
  }

  const { written, stale } = await applyFixes(root, fixes);
  const total = written.reduce((sum, item) => sum + item.changes, 0);
  if (!values.json) {
    console.log(`已修改 ${written.length} 个文件、${total} 行。建议接着运行 check 复核。`);
    for (const item of stale) console.log(`跳过已变化的行：${item.file}:${item.line}`);
  }
  return 0;
}

async function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return 0;
  }
  const command = args[0];
  if (command !== 'check' && command !== 'fix') {
    throw new Error('请使用 check 或 fix 子命令，或运行 kb-doctor --help 查看用法。');
  }

  let values;
  try {
    ({ values } = command === 'check'
      ? parseArgs({
        args: args.slice(1),
        options: {
          root: { type: 'string' }, out: { type: 'string' }, site: { type: 'string' },
          sarif: { type: 'string' }, exclude: { type: 'string' },
          json: { type: 'boolean' }, strict: { type: 'boolean' }, date: { type: 'string' },
        },
      })
      : parseArgs({
        args: args.slice(1),
        options: {
          root: { type: 'string' }, rules: { type: 'string' },
          write: { type: 'boolean' }, json: { type: 'boolean' },
        },
      }));
  } catch {
    throw new Error('参数无法解析。请运行 kb-doctor --help 核对选项和值。');
  }
  if (!values.root?.trim()) throw new Error('请提供 --root 知识库根目录。');
  return command === 'check' ? runCheck(values) : runFix(values);
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  // 系统错误通常带有本机绝对路径，因此对外只给动作和可用的错误码。
  const message = error.code
    ? `无法完成读写（${error.code}）。请核对目录权限、输出位置和文件占用状态。`
    : error.message;
  console.error(message);
  process.exitCode = 2;
}
