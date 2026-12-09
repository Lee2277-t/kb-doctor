import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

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

// Apply planned fixes file by file. Each file is read once, edited line-wise and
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
  for (const [file, items] of byFile) {
    const target = path.join(root, file);
    const raw = await readFile(target, 'utf8');
    const eol = raw.includes('\r\n') ? '\r\n' : '\n';
    const lines = raw.split(/\r\n|\n|\r/u);
    let changed = 0;
    for (const item of items) {
      if (lines[item.line - 1] !== item.before) {
        stale.push({ file, line: item.line, rule: item.rule });
        continue;
      }
      lines[item.line - 1] = item.after;
      changed += 1;
    }
    if (!changed) continue;
    await atomicWrite(target, lines.join(eol));
    written.push({ file, changes: changed });
  }
  return { written, stale };
}

async function atomicWrite(filename, contents) {
  const dir = path.dirname(filename);
  await mkdir(dir, { recursive: true });
  const temp = path.join(dir, `.kb-doctor-fix-${randomUUID()}.tmp`);
  try {
    await writeFile(temp, contents, { encoding: 'utf8', flag: 'wx' });
    await rename(temp, filename);
  } finally {
    await rm(temp, { force: true });
  }
}
