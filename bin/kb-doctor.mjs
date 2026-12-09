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
import { makeReport, reportMarkdown } from '../src/report.mjs';
import { makeSite } from '../src/site.mjs';

const help = `kb-doctor · 离线知识库体检

用法
  kb-doctor check --root <知识库根> --out <输出目录> [--site <html路径>] [--json] [--strict] [--date YYYY-MM-DD]
  kb-doctor --help

--root    Markdown 知识库根目录
--out     保存 report/report.json 和 report/REPORT.md 的目录
--site    可选，生成单文件 HTML，路径相对于当前工作目录
--json    同步将 JSON 写入标准输出
--strict  发现 error 时返回 1，仍写出报告
--date    固定生成日期为当天 UTC 00:00，便于复现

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

async function run(args) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(help);
    return 0;
  }
  if (args[0] !== 'check') throw new Error('请使用 check 子命令，或运行 kb-doctor --help 查看用法。');

  let values;
  try {
    ({ values } = parseArgs({
      args: args.slice(1),
      options: {
        root: { type: 'string' }, out: { type: 'string' }, site: { type: 'string' },
        json: { type: 'boolean' }, strict: { type: 'boolean' }, date: { type: 'string' },
      },
    }));
  } catch {
    throw new Error('参数无法解析。请运行 kb-doctor --help 核对选项和值。');
  }
  if (!values.root?.trim() || !values.out?.trim() || values.site === '') {
    throw new Error('请提供 --root 和 --out 目录。使用 --site 时请提供 HTML 路径。');
  }

  const generatedAt = values.date === undefined ? new Date().toISOString() : values.date + 'T00:00:00.000Z';
  if (values.date !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(values.date)
    || !Number.isFinite(Date.parse(generatedAt)) || new Date(generatedAt).toISOString() !== generatedAt)) {
    throw new Error('--date 必须是真实的 YYYY-MM-DD 日期，例如 2026-12-09。');
  }

  const root = await realpath(values.root).catch(() => null);
  if (!root || !(await stat(root)).isDirectory()) throw new Error('无法打开知识库目录。请核对 --root 路径和读取权限。');

  const out = await outputPath(root, values.out);
  const jsonFile = await outputPath(root, path.join(out, 'report', 'report.json'));
  const markdownFile = await outputPath(root, path.join(out, 'report', 'REPORT.md'));
  const siteFile = values.site ? await outputPath(root, values.site) : null;
  const outputs = [jsonFile, markdownFile, ...(siteFile ? [siteFile] : [])];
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

  const collected = await collect(root);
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
  if (values.json) process.stdout.write(json);
  else console.log(`已生成体检报告 · ${docs.length} 篇 · ${report.summary.bySeverity.total} 条发现。`);
  return values.strict && report.summary.bySeverity.error > 0 ? 1 : 0;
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
