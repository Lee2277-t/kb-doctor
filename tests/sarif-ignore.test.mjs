import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const repoRoot = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const cli = path.join(repoRoot, 'bin', 'kb-doctor.mjs');

test('check writes SARIF 2.1.0 and honors .kbdoctorignore + --exclude', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'kb-doctor-sarif-'));
  try {
    const kb = path.join(tmp, 'kb');
    const out = path.join(tmp, 'out');
    const sarifPath = path.join(tmp, 'out', 'kb.sarif');
    await mkdir(path.join(kb, 'ignored-dir'), { recursive: true });
    await mkdir(path.join(kb, 'cli-skip'), { recursive: true });
    await writeFile(path.join(kb, 'README.md'), '# KB\n\n[broken](missing.md)\n', 'utf8');
    await writeFile(path.join(kb, 'ignored-dir', 'skip.md'), '# Skip\n\nTODO ignored\n', 'utf8');
    await writeFile(path.join(kb, 'cli-skip', 'also.md'), '# Also\n\nTODO cli-skip\n', 'utf8');
    await writeFile(path.join(kb, '.kbdoctorignore'), '# comment\nignored-dir\n', 'utf8');

    const res = spawnSync(
      process.execPath,
      [cli, 'check', '--root', kb, '--out', out, '--sarif', sarifPath, '--exclude', 'cli-skip', '--date', '2026-12-25'],
      { encoding: 'utf8' },
    );
    assert.equal(res.status, 0, res.stderr);

    const report = JSON.parse(await readFile(path.join(out, 'report', 'report.json'), 'utf8'));
    assert.equal(report.summary.documents, 1, 'ignored dirs must be excluded from scan');

    const sarif = JSON.parse(await readFile(sarifPath, 'utf8'));
    assert.equal(sarif.version, '2.1.0');
    assert.equal(sarif.runs[0].tool.driver.name, 'kb-doctor');
    assert.ok(sarif.runs[0].results.some((r) => r.ruleId === 'LINK-001' && r.level === 'error'));
    assert.ok(sarif.runs[0].results.every((r) => !r.locations[0].physicalLocation.artifactLocation.uri.includes('skip')));
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
