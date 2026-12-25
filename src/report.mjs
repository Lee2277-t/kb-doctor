import { compare, directoryOf } from './collect.mjs';
import { rules, severities } from './rules.mjs';

const breakdown = () => ({ error: 0, warn: 0, info: 0, total: 0 });

function count(totals, severity) {
  totals[severity]++;
  totals.total++;
}

export function makeReport(docs, findings, generatedAt) {
  const ordered = [...findings].sort((a, b) => compare(a.file, b.file) || a.line - b.line
    || compare(a.rule, b.rule) || compare(JSON.stringify(a.detail), JSON.stringify(b.detail)));
  const bySeverity = breakdown();
  const byRule = Object.fromEntries(Object.keys(rules).map((id) => [id, 0]));
  const byFile = new Map(docs.map(({ file }) => [file, breakdown()]));
  const byDirectory = Object.fromEntries([...new Set(docs.map(({ file }) => directoryOf(file)))]
    .sort(compare).map((directory) => [directory, { documents: 0, ...breakdown() }]));

  for (const { file } of docs) byDirectory[directoryOf(file)].documents++;
  for (const item of ordered) {
    byRule[item.rule]++;
    count(bySeverity, item.severity);
    count(byFile.get(item.file), item.severity);
    count(byDirectory[directoryOf(item.file)], item.severity);
  }
  const files = docs.map(({ file, bytes }) => ({ file, directory: directoryOf(file), bytes, ...byFile.get(file) }));
  const topFiles = files.filter(({ total }) => total > 0)
    .sort((a, b) => b.total - a.total || b.error - a.error || b.warn - a.warn || compare(a.file, b.file))
    .slice(0, 10);
  // 用文档数归一化扣分，扩库后仍可比较问题密度。
  const score = Math.max(0, Math.round(100 - (10 * bySeverity.error + 3 * bySeverity.warn) / Math.max(1, docs.length)));

  return {
    schema: 'kb-doctor-1', root: '.', generatedAt, rules,
    summary: { documents: docs.length, score, bySeverity, byRule, byDirectory, topFiles },
    files, findings: ordered,
  };
}

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function table(headers, rows) {
  const render = (cells) => '| ' + cells.map((cell) => escapeHtml(cell).replaceAll('|', '&#124;')).join(' | ') + ' |';
  return [render(headers), render(headers.map(() => '---')), ...rows.map(render)].join('\n');
}

export function reportMarkdown(report) {
  const { documents, score, bySeverity, byRule, byDirectory, topFiles } = report.summary;
  return [
    '# 知识库体检',
    '',
    `检查根目录 \`.\` · 生成时间 ${report.generatedAt}`,
    '',
    `**健康分 ${score} / 100** · ${documents} 篇 Markdown · ${bySeverity.total} 条发现`,
    '',
    '## 严重度',
    '',
    table(['级别', '数量'], severities.map((severity) => [severity, bySeverity[severity]])),
    '',
    '## 规则',
    '',
    table(['编号', '规则', '严重度', '数量'], Object.entries(rules)
      .map(([id, { label, severity }]) => [id, label, severity, byRule[id]])),
    '',
    '缺少语言标记的围栏计为警告。近似重复按跨文档段落对计数，归入报告位置所在文件。',
    '',
    '## 目录',
    '',
    table(['目录', '文档数', ...severities, '总数'], Object.entries(byDirectory)
      .map(([dir, row]) => [dir, row.documents, ...severities.map((level) => row[level]), row.total])),
    '',
    '## 问题最多的文件',
    '',
    topFiles.length ? table(['文件', ...severities, '总数'], topFiles
      .map(({ file, ...row }) => [file, ...severities.map((level) => row[level]), row.total])) : '没有问题文件。',
    '',
    '完整位置和证据见 [report.json](report.json)。',
    '',
  ].join('\n');
}

export function reportSarif(report, toolVersion = '1.2.0') {
  const levelMap = { error: 'error', warn: 'warning', info: 'note' };
  const ruleEntries = Object.entries(report.rules ?? rules).map(([id, meta]) => ({
    id,
    shortDescription: { text: meta.label ?? id },
    defaultConfiguration: { level: levelMap[meta.severity] ?? 'note' },
  }));
  const results = (report.findings ?? []).map((item) => ({
    ruleId: item.rule,
    level: levelMap[item.severity] ?? 'note',
    message: { text: item.message },
    locations: [{
      physicalLocation: {
        artifactLocation: { uri: item.file },
        region: { startLine: Math.max(1, item.line || 1) },
      },
    }],
  }));
  return {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'kb-doctor',
          version: toolVersion,
          informationUri: 'https://github.com/Lee2277-t/kb-doctor',
          rules: ruleEntries,
        },
      },
      results,
    }],
  };
}
