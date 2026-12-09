import { posix } from 'node:path';
import { finding } from './rules.mjs';

// 保持列偏移，文档号解析可以屏蔽链接目标，同时保留同一行其他引用。
export function maskSpans(text, spans) {
  let result = '';
  let end = 0;
  for (const [start, stop] of spans) {
    if (start < end) continue;
    result += text.slice(end, start) + ' '.repeat(stop - start);
    end = stop;
  }
  return result + text.slice(end);
}

export function codeSpans(line) {
  const spans = [];
  let opener;
  for (const run of line.matchAll(/`+/g)) {
    const start = run.index;
    const end = start + run[0].length;
    if (!opener) {
      if (!escaped(line, start)) opener = { start, end };
    } else if (end - start === opener.end - opener.start) {
      spans.push({ start: opener.start, end, text: line.slice(opener.end, start).trim() });
      opener = undefined;
    }
  }
  return spans;
}

function escaped(line, index) {
  let slashes = 0;
  while (line[index - slashes - 1] === '\\') slashes++;
  return slashes % 2 === 1;
}

function closeBracket(line, start) {
  let depth = 1;
  for (let i = start + 1; i < line.length; i++) {
    if (escaped(line, i)) continue;
    if (line[i] === '[') depth++;
    if (line[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

function destination(text) {
  const start = text.search(/\S/);
  if (start < 0) return null;
  if (text[start] === '<') {
    const end = text.indexOf('>', start + 1);
    return end < 0 ? null : { raw: text.slice(start + 1, end), end: end + 1 };
  }
  let depth = 0;
  let end = start;
  for (; end < text.length; end++) {
    if (escaped(text, end)) continue;
    const char = text[end];
    if (char === '(') depth++;
    if (char === ')' && depth-- === 0) break;
    if (/\s/.test(char) && depth === 0) break;
  }
  return depth > 0 || end === start ? null : { raw: text.slice(start, end), end };
}

function lineLinks(line, spans) {
  const source = maskSpans(line, spans.map(({ start, end }) => [start, end]));
  const links = [];
  const definition = source.match(/^ {0,3}\[(?!\^)[^\]]+\]:\s*/);
  if (definition) {
    const target = destination(line.slice(definition[0].length));
    if (target) links.push({ raw: target.raw, start: 0, end: line.length, image: false });
    return links;
  }
  for (let i = source.indexOf('['); i >= 0; i = source.indexOf('[', i + 1)) {
    if (escaped(source, i)) continue;
    const close = closeBracket(source, i);
    if (close < 0 || source[close + 1] !== '(') continue;
    const target = destination(line.slice(close + 2));
    if (!target) continue;
    const tail = source.slice(close + 2 + target.end).match(/^(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*\)/);
    if (tail) links.push({
      raw: target.raw, start: i, end: close + 2 + target.end + tail[0].length,
      image: source[i - 1] === '!' && !escaped(source, i - 1),
      label: line.slice(i + 1, close).trim().replace(/^(`+)(.+)\1$/, '$2'),
    });
  }
  return links;
}

export function relativeTarget(file, raw) {
  // 转义的井号属于文件名，必须先定位真实锚点分隔符再解转义。
  const suffix = [...raw.matchAll(/[?#]/g)].find(({ index }) => !escaped(raw, index));
  const withoutSuffix = raw.slice(0, suffix?.index ?? raw.length).replace(/\\([\\()[\] #])/g, '$1');
  let decoded;
  try {
    decoded = decodeURIComponent(withoutSuffix);
  } catch {
    decoded = withoutSuffix;
  }
  // 只用根内的枚举结果判断，绝对路径、外部协议和库外路径不访问也不回显。
  if (!decoded || /^[\\/]|^[a-z][a-z\d+.-]*:/i.test(decoded) || /[:\x00-\x1f]/.test(decoded)) return null;
  const normalized = posix.normalize(posix.join(posix.dirname(file), decoded.replaceAll('\\', '/'))).replace(/\/$/, '');
  return normalized === '..' || normalized.startsWith('../') ? null : normalized;
}

export function checkLinks(doc, entries, incoming) {
  const findings = [];
  const prose = [];
  for (const [index, raw] of doc.outside.entries()) {
    if (raw === null) {
      prose.push(null);
      continue;
    }
    const links = lineLinks(raw, codeSpans(raw));
    const targets = [];
    const labels = links.filter(({ image, label }) => !image && label)
      .map(({ start, end, label }) => ({ start, end, text: label }));
    prose.push({ text: maskSpans(raw, links.map(({ start, end }) => [start, end])), targets, labels });
    for (const link of links) {
      const target = relativeTarget(doc.file, link.raw);
      if (target === null) continue;
      if (!link.image) targets.push(target);
      if (!entries.has(target)) findings.push(finding('LINK-001', doc.file, index + 1,
        '相对目标不存在，请更正路径或补齐文件。', { target, kind: link.image ? 'image' : 'link' }));
      else if (!link.image && target !== doc.file) incoming.add(target);
    }
  }
  return { prose, findings };
}
