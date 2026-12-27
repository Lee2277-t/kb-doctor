import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { inside } from './collect.mjs';
import { atomicWrite } from './write.mjs';

// Only rules whose fix is mechanical, local and semantics-preserving belong here.
// HEAD-002 (demote extra H1), HEAD-003 (renumber sections) and DUP-001 need a
// judgement about the text, so they stay report-only on purpose.
export const fixableRules = ['FENCE-002'];

export function planFixes(docs, options = {}) {
  const selected = options.rules?.length ? options.rules : fixableRules;
  const unknown = selected.filter((rule) => !fixableRules.includes(rule));
  if (unknown.length) {
    throw new Error(`这些规则没有自动修复：${unknown.join('、')}。可自动修复：${fixableRules.join('、')}。`);
  }
  const allowed = new Set(selected);
  const fixes = [];
  for (const doc of docs) {
    // Never re-encode damaged source text as a side effect of a fence fix.
    if (doc.validUtf8 === false) continue;
    for (const item of doc.findings ?? []) {
      if (!allowed.has(item.rule)) continue;
      const after = item.rule === 'FENCE-002'
        ? fenceLanguage(doc.lines[item.line - 1])
        : null;
      if (after === null) continue;
      fixes.push({ file: doc.file, rule: item.rule, line: item.line, before: doc.lines[item.line - 1], after });
    }
  }
  fixes.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return fixes;
}

// Add `text` to an opening fence that has no info string, keeping its marker,
// indentation and any blockquote prefix exactly as they were.
export function fenceLanguage(line) {
  if (typeof line !== 'string') return null;
  const match = line.match(/^((?: {0,3}>[ \t]?)* {0,3})(`{3,}|~{3,})([ \t]*)$/u);
  if (!match) return null;
  return `${match[1]}${match[2]} text${match[3]}`;
}

// Apply planned fixes file by file. Each file is edited line-wise, rechecked, then
// replaced through a same-directory temporary file, so a crash cannot leave a
// half-written document behind. The original line ending is preserved; a line
// whose content changed since planning is reported as stale and skipped.
export async function applyFixes(root, fixes) {
  const byFile = new Map();
  for (const fix of fixes) {
    if (!byFile.has(fix.file)) byFile.set(fix.file, []);
    byFile.get(fix.file).push(fix);
  }
  const written = [];
  const stale = [];
  const realRoot = await realpath(root);
  for (const [file, items] of byFile) {
    const target = path.resolve(realRoot, file);
    const markStale = () => stale.push(...items.map(({ line, rule }) => ({ file, line, rule })));
    if (!inside(realRoot, target)) { markStale(); continue; }
    const meta = await lstat(target);
    if (!meta.isFile() || !inside(realRoot, await realpath(target))) { markStale(); continue; }
    const bytes = await readFile(target);
    let raw;
    try { raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch (error) {
      if (!(error instanceof TypeError)) throw error;
      markStale();
      continue;
    }
    const bom = bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) ? '\uFEFF' : '';
    // Keep every original line separator, even in mixed CRLF/LF/CR files.
    const lines = raw.split(/(\r\n|\n|\r)/u);
    let changed = 0;
    for (const item of items) {
      const index = (item.line - 1) * 2;
      if (lines[index] !== item.before) {
        stale.push({ file, line: item.line, rule: item.rule });
        continue;
      }
      lines[index] = item.after;
      changed += 1;
    }
    if (!changed) continue;
    const current = await lstat(target);
    if (!current.isFile() || !inside(realRoot, await realpath(target)) || !(await readFile(target)).equals(bytes)) {
      markStale();
      continue;
    }
    await atomicWrite(target, bom + lines.join(''));
    written.push({ file, changes: changed });
  }
  return { written, stale };
}
