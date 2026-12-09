import { posix } from 'node:path';
import { codeSpans, maskSpans, relativeTarget } from './links.mjs';
import { finding } from './rules.mjs';

const idPattern = /^(?:专题\/T\d{2,}|案例\/\d{2,}|T\d{2,}|\d{2})$/i;
const canonical = (id) => id.toUpperCase().replace(/^专题\//, '');

export function referenceIndex(docs) {
  const ids = new Map();
  const basenames = new Map();
  const files = new Set(docs.map(({ file }) => file));
  for (const doc of docs) {
    const file = doc.file;
    const base = posix.basename(file);
    const dir = posix.dirname(file);
    const id = dir === '.' ? base.match(/^(\d{2})(?=[_.-])/)
      : dir === '专题' ? base.match(/^(T\d{2,})(?=[_.-])/i)
        : dir === '案例' ? base.match(/^(\d{2,})(?=[_.-])/) : null;
    if (id) {
      const key = canonical(dir === '案例' ? '案例/' + id[1] : id[1]);
      const matches = ids.get(key) ?? [];
      matches.push(doc);
      ids.set(key, matches);
    }
    basenames.set(base, basenames.has(base) ? null : file);
  }
  return { ids, basenames, files };
}

function sectionNumbers(rest) {
  const numbers = [];
  let match = rest.match(/^\s*§\s*(\d+(?:\.\d+)*)/);
  while (match) {
    numbers.push(match[1]);
    rest = rest.slice(match[0].length);
    match = rest.match(/^\s*[-–—~～至到/、，,]\s*§\s*(\d+(?:\.\d+)*)/);
  }
  return [...new Set(numbers)];
}

function documentTokens(line, spans, nav, columns, legacy) {
  const visible = maskSpans(line, spans.map(({ start, end }) => [start, end]));
  function isNumberCell(start, end) {
    const left = visible.slice(0, start);
    const column = left.split('|').length - 2;
    const idColumn = /^(?:文档(?:号|编号)?|编号|先读|核心文档|参考文档|新(?:编号)?)$/.test(columns[column] ?? '');
    return nav && idColumn && /\|\s*$/.test(left) && /^\s*\|/.test(visible.slice(end));
  }
  const tokens = spans.filter(({ text }) => idPattern.test(text))
    .map((token) => ({ ...token, numericCell: isNumberCell(token.start, token.end) }));
  for (const match of visible.matchAll(/(?<![A-Za-z0-9_./\\])(?:专题\/T\d{2,}|案例\/\d{2,}|T\d{2,}|\d{2})(?![A-Za-z0-9_/\\]|\.[A-Za-z0-9])/gi)) {
    const start = match.index;
    const end = start + match[0].length;
    const numericCell = isNumberCell(start, end);
    if (!/^\d+$/.test(match[0]) || numericCell || /^\s*§/.test(line.slice(end))) {
      tokens.push({ start, end, text: match[0], numericCell });
    }
  }
  const legacyCellEnd = legacy ? line.match(/^\s*\|[^|]*\|/)?.[0].length ?? 0 : 0;
  return tokens.filter(({ start }) => start >= legacyCellEnd).sort((a, b) => a.start - b.start);
}

function tableHeader(line, next) {
  if (!/^\s*\|/.test(line) || !/^\s*\|(?:[\s:|-]+)$/.test(next ?? '')) return null;
  return line.trim().split('|').slice(1).map((cell) => cell.trim());
}

function noteFileReference(file, text, index, incoming) {
  if (!/^[^`<>|:*?"\x00-\x1f]+\.md$/i.test(text)) return;
  const target = relativeTarget(file, text);
  if (target === null) return;
  const referenced = [target, text, index.basenames.get(text)].find((candidate) => index.files.has(candidate));
  if (referenced && referenced !== file) incoming.add(referenced);
}

export function checkReferences(doc, prose, index, incoming) {
  const findings = [];
  const navFile = /(?:^|\/)(?:00(?:[_-].*)?|readme|start_here)\.md$|(?:索引|总表|总单)[^/]*\.md$/i.test(doc.file);
  const headings = new Map(doc.headings.map((heading) => [heading.line, heading]));
  let navSection = 0;
  let legacySection = 0;
  let columns = [];

  for (const [offset, entry] of prose.entries()) {
    const line = entry?.text ?? null;
    if (!line || !/^\s*\|/.test(line)) columns = [];
    if (line === null) continue;
    columns = tableHeader(line, prose[offset + 1]?.text) ?? columns;
    const heading = headings.get(offset + 1);
    if (heading) {
      if (heading.level <= navSection) navSection = 0;
      if (heading.level <= legacySection) legacySection = 0;
      if (/索引|总表|总单|文档地图/.test(heading.title)) navSection = heading.level;
      if (/旧(?:编号|版).*对照/.test(heading.title)) legacySection = heading.level;
    }
    const nav = navFile || Boolean(navSection);
    const spans = codeSpans(line);
    for (const { text } of spans) noteFileReference(doc.file, text, index, incoming);
    const tokens = [...spans, ...entry.labels].sort((a, b) => a.start - b.start);
    const paths = [...entry.targets, ...spans.map(({ text }) => text)];
    let previous;
    for (const token of documentTokens(line, tokens, nav, columns, legacySection)) {
      const sections = sectionNumbers(line.slice(token.end));
      // 标题里无节号的数字往往是栏目编号，只有显式引用才算入链。
      if (heading && !sections.length) continue;
      let id = canonical(token.text);
      if (/^\d+$/.test(id)) {
        const casePath = token.numericCell && paths.some((file) => new RegExp('^案例/' + id + '[_.-]').test(file));
        const caseRange = previous?.id.startsWith('案例/') && /^\s*[-–—~～至到]\s*$/.test(line.slice(previous.end, token.start));
        if (casePath || caseRange) id = '案例/' + id;
      }
      previous = { id, end: token.end };
      const targets = index.ids.get(id) ?? [];
      const target = targets.length === 1 ? targets[0] : null;
      const resolution = targets.length ? 'ambiguous' : 'missing';
      if (target && target.file !== doc.file) incoming.add(target.file);
      if (nav && !target) findings.push(finding('NAV-001', doc.file, offset + 1,
        targets.length ? '导航编号指向多份文档，请改用唯一编号。' : '导航编号没有对应文档，请更正编号或补齐文档。',
        { document: id, resolution, candidates: targets.map(({ file }) => file) }));

      const missing = sections.filter((number) => !target?.sections.has(number));
      if (missing.length) findings.push(finding('LINK-002', doc.file, offset + 1,
        target ? '目标章节不存在，请核对引用节号和标题。' : '无法定位章节所在文档，请核对文档编号。',
        { document: id, target: target?.file ?? null, sections, missing, resolution: target ? 'section' : resolution }));
    }
  }
  return findings;
}

export function checkIncoming(docs, incoming) {
  return docs.filter(({ file }) => !incoming.has(file) && !/^(?:templates|prompts|tools|维护)\//i.test(file))
    .map(({ file }) => finding('INDEX-001', file, 1,
      '文档没有来自其他文档的入链，请在导航或相关文档中加入引用。', { incoming: 0 }));
}
