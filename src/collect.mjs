import { readFile, readdir, realpath, lstat } from 'node:fs/promises';
import path from 'node:path';
import { finding } from './rules.mjs';

export const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const directoryOf = (file) => file.includes('/') ? file.split('/')[0] : '.';

export function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// 解析最近的已存在父目录，避免输出经符号链接或 Windows 联接写回知识库。
export async function outputPath(root, requested) {
  const absolute = path.resolve(requested);
  if (inside(root, absolute)) throw new Error('输出位置在知识库内。请将 --out 和 --site 指向库外。');
  let current = absolute;
  for (;;) {
    try {
      await lstat(current);
      const resolved = path.resolve(await realpath(current), path.relative(current, absolute));
      if (inside(root, resolved)) throw new Error('输出经链接指向知识库。请改用库外的普通路径。');
      return resolved;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // 悬空链接有目录项，却无法安全地解析到实际路径。
      const exists = await lstat(current).catch((metadataError) => {
        if (metadataError.code !== 'ENOENT') throw metadataError;
        return null;
      });
      if (exists) throw new Error('输出路径含有悬空链接。请改用存在的普通目录。');
      current = path.dirname(current);
    }
  }
}

function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\0')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\0/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function compileIgnorePatterns(patterns = []) {
  return patterns
    .map((raw) => String(raw ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter((line) => line && !line.startsWith('#'))
    .map((pat) => ({
      raw: pat,
      re: globToRegExp(pat),
      prefix: pat.includes('*') || pat.includes('?') ? null : pat,
    }));
}

async function readIgnoreFile(root) {
  try {
    const raw = await readFile(path.join(root, '.kbdoctorignore'), 'utf8');
    return raw.split(/\r\n|\n|\r/);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function isIgnored(relPosix, matchers) {
  for (const m of matchers) {
    if (m.prefix && (relPosix === m.prefix || relPosix.startsWith(m.prefix + '/'))) return true;
    if (m.re.test(relPosix)) return true;
  }
  return false;
}

export async function collect(root, options = {}) {
  const entries = new Set(['.']);
  const docs = [];
  const filePatterns = options.useIgnoreFile === false ? [] : await readIgnoreFile(root);
  const matchers = compileIgnorePatterns([...filePatterns, ...(options.exclude ?? [])]);

  async function visit(dir) {
    const children = await readdir(path.join(root, dir), { withFileTypes: true });
    children.sort((a, b) => compare(a.name, b.name));
    for (const entry of children) {
      if (entry.name === '.git' || entry.isSymbolicLink()) continue;
      const file = path.posix.join(dir, entry.name);
      if (matchers.length && isIgnored(file, matchers)) continue;
      if (entry.isDirectory()) {
        entries.add(file);
        await visit(file);
      } else if (entry.isFile()) {
        entries.add(file);
        if (/\.md$/i.test(file)) docs.push(await readDocument(root, file));
      }
    }
  }

  await visit('.');
  docs.sort((a, b) => compare(a.file, b.file));
  return { entries, docs };
}

async function readDocument(root, file) {
  const buffer = await readFile(path.join(root, file));
  let validUtf8 = true;
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    validUtf8 = false;
    text = buffer.toString('utf8');
  }
  const lines = text.split(/\r\n|\n|\r/);
  return { file, lines, bytes: buffer.length, validUtf8 };
}

export function checkText(doc) {
  const { file, lines, validUtf8 } = doc;
  const replacementLine = lines.findIndex((line) => line.includes('\uFFFD')) + 1;
  const results = [];
  if (!validUtf8 || replacementLine) {
    results.push(finding('ENC-001', file, replacementLine || 1,
      '发现异常编码，请用原编码打开并另存为 UTF-8，再检查替换符。',
      { validUtf8, replacementCharacter: Boolean(replacementLine) }));
  }
  for (const [index, line] of lines.entries()) {
    const markers = [...new Set(line.match(/待补|\bTODO\b|\bFIXME\b|%%CUT%%|锟斤拷|\uFFFD/giu) ?? [])];
    if (markers.length) results.push(finding('PLACEHOLDER-001', file, index + 1,
      '发现未完成标记或乱码，请补齐内容或核对原文。', { markers }));
  }
  return results;
}
