import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

export async function atomicWrite(filename, contents) {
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
