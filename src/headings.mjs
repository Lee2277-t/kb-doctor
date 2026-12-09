import { finding } from './rules.mjs';

export function parseStructure(doc) {
  const outside = [];
  const headings = [];
  const findings = [];
  const sections = new Map();
  let fence;
  let previousHeading;
  let firstH1;
  const unclosed = () => finding('FENCE-001', doc.file, fence.line,
    '代码围栏未闭合，请补上与开头匹配的结束围栏。', { marker: fence.marker[0], length: fence.marker.length });

  for (const [index, raw] of doc.lines.entries()) {
    const line = index + 1;
    let quotes = 0;
    let content = raw;
    let quote;
    while ((quote = content.match(/^ {0,3}>[ \t]?/))) {
      quotes++;
      content = content.slice(quote[0].length);
    }
    const marker = content.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    outside.push(null);
    if (fence && quotes < fence.quotes) {
      findings.push(unclosed());
      fence = undefined;
    }
    if (fence) {
      // 较短的围栏可能是示例内容，只有同字符且足够长的空尾标记能收尾。
      if (quotes === fence.quotes && marker && marker[1][0] === fence.marker[0]
        && marker[1].length >= fence.marker.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) {
      fence = { marker: marker[1], line, quotes };
      if (!marker[2].trim()) findings.push(finding('FENCE-002', doc.file, line,
        '代码围栏缺少语言标记，请标注语言或使用 text。', { marker: marker[1][0], length: marker[1].length }));
      continue;
    }
    outside[index] = raw;

    const atx = raw.match(/^ {0,3}(#{1,6})(?:[ \t]+|$)(.*)$/);
    const setext = raw.match(/^ {0,3}(=+|-+)[ \t]*$/);
    const prior = outside[index - 1];
    if (atx) {
      headings.push({ level: atx[1].length, line, title: atx[2].replace(/[ \t]+#+[ \t]*$/, '').trim() });
    } else if (setext && prior?.trim() && !/^(?: {4}|\t| {0,3}(?:[#>|]|\[.*?\]:|[-+*]\s|\d+[.)]\s))/.test(prior)) {
      headings.push({ level: setext[1][0] === '=' ? 1 : 2, line: line - 1, title: prior.trim() });
    }
  }
  if (fence) findings.push(unclosed());

  for (const heading of headings) {
    const { level, line, title } = heading;
    if (previousHeading && level > previousHeading.level + 1) {
      findings.push(finding('HEAD-001', doc.file, line, '标题层级跳跃，请补齐中间层级或调整标题。',
        { previousLine: previousHeading.line, previousLevel: previousHeading.level, level }));
    }
    previousHeading = heading;
    if (level === 1) {
      if (firstH1 && !doc.file.startsWith('专题/')) findings.push(finding('HEAD-002', doc.file, line,
        '文档有多个一级标题，请保留一个主标题。', { firstLine: firstH1 }));
      firstH1 ??= line;
    }
    // H1 开头的数字常是文档号，只有显式节号才按章节处理。
    const explicit = title.match(/^§\s*(\d+(?:\.\d+)*)|[ \t]+§\s*(\d+(?:\.\d+)*)\s*$/);
    const leading = level !== 1 && title.match(/^(\d+(?:\.\d+)*)(?=$|[.\s、：:）)])/);
    // “延伸阅读 T31 §2”是对别处的引用，独立尾注“复核 §2”才可定义本地节号。
    const citationPrefix = explicit?.[2] && /(?:(?<![a-z\d_])[a-z]+\d+(?:-[a-z\d]+)?|\d{2,}|`)\s*$/i
      .test(title.slice(0, explicit.index));
    const number = leading?.[1] || explicit?.[1] || (!citationPrefix && explicit?.[2]);
    if (!number) continue;
    if (sections.has(number)) findings.push(finding('HEAD-003', doc.file, line,
      '章节号重复，请为标题分配唯一节号。', { section: number, firstLine: sections.get(number) }));
    else sections.set(number, line);
  }

  const h2 = headings.filter(({ level }) => level === 2);
  const hasToc = h2.some(({ title }) => /^(?:目录|contents|table of contents)$/i.test(title));
  if (doc.bytes > 20 * 1024 && new Set(h2.map(({ title }) => title)).size < 2 && !hasToc) {
    findings.push(finding('METRIC-001', doc.file, 1,
      '文档超过 20 KiB 且缺少二级目录，请添加导航或拆分内容。', { bytes: doc.bytes, h2Count: h2.length }));
  }
  return { ...doc, outside, headings, sections, findings };
}
