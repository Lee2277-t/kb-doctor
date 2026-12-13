import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));

test('files 白名单不含 docs 与 examples，保留 bin 与 src', () => {
  assert.ok(Array.isArray(pkg.files), 'files 应为数组');
  const leaked = pkg.files.filter((entry) => /^(?:\.\/)?(?:docs|examples)(?:\/|$)/.test(entry));
  assert.deepEqual(leaked, [], 'files 不应包含 docs 或 examples');
  for (const entry of ['bin', 'src']) assert.ok(pkg.files.includes(entry), `files 应保留 ${entry}`);
});
