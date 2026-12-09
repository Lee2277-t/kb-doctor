import { finding } from './rules.mjs';

const minimumLength = 60;
const threshold = 0.8;

function* paragraphs(doc) {
  const headings = new Set(doc.headings.map(({ line }) => line));
  let start;
  let lines = [];
  for (const [index, text] of [...doc.outside, null].entries()) {
    const skip = !text?.trim() || headings.has(index + 1)
      || /^ {0,3}(?:\||\[.+?\]:|[-*_]{3,}\s*$|=+\s*$)/.test(text);
    const listItem = /^ {0,3}(?:[-+*]|\d+[.)])\s+/.test(text ?? '');
    if (skip || listItem) {
      if (lines.length) yield { file: doc.file, line: start, text: lines.join(' ') };
      lines = [];
    }
    if (!skip) {
      if (!lines.length) start = index + 1;
      lines.push(listItem ? text.replace(/^ {0,3}(?:[-+*]|\d+[.)])\s+/, '') : text);
    }
  }
}

function trigrams(text) {
  const chars = Array.from(text.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\s]/gu, ''));
  if (chars.length < minimumLength) return null;
  const grams = new Set();
  for (let i = 0; i < chars.length - 2; i++) grams.add(chars[i] + chars[i + 1] + chars[i + 2]);
  return grams;
}

export function checkDuplicates(docs) {
  const found = [];
  const previous = new Map();

  for (const doc of docs) {
    for (const paragraph of paragraphs(doc)) {
      const { file, line } = paragraph;
      const grams = trigrams(paragraph.text);
      if (!grams) continue;
      // Jaccard 达到阈值时至少共享 ceil(阈值 × 本段集合大小) 个 gram，
      // 因而前缀中必有共享项。先取低频 gram，减少候选且保持精确召回。
      const prefixSize = grams.size - Math.ceil(threshold * grams.size) + 1;
      const prefix = [...grams].sort((a, b) => (previous.get(a)?.length ?? 0) - (previous.get(b)?.length ?? 0))
        .slice(0, prefixSize);
      const candidates = new Set();
      for (const gram of prefix) for (const other of previous.get(gram) ?? []) candidates.add(other);

      for (const other of candidates) {
        if (other.file === file) continue;
        const larger = Math.max(grams.size, other.grams.size);
        const smaller = Math.min(grams.size, other.grams.size);
        if (smaller < threshold * larger) continue;
        let common = 0;
        for (const gram of grams) if (other.grams.has(gram)) common++;
        const similarity = common / (grams.size + other.grams.size - common);
        if (similarity >= threshold) found.push(finding('DUP-001', file, line,
          '两处段落内容近似，请核对是否需要合并或改成引用。',
          { otherFile: other.file, otherLine: other.line, similarity }));
      }
      const current = { file, line, grams };
      for (const gram of grams) {
        if (!previous.has(gram)) previous.set(gram, []);
        previous.get(gram).push(current);
      }
    }
  }
  return found;
}
