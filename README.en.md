# kb-doctor

[中文说明](README.md) · **English** · [Synthetic Demo Site](docs/index.html)

Offline, zero-dependency Node.js (>=20) health checker for local Markdown knowledge bases. Accesses your vault strictly read-only, writes JSON/Markdown reports and a filterable single-file HTML site outside the vault, and checks doc IDs, section references, orphan docs, broken links, fences, and duplicate passages.

## Quick Start

```bash
node bin/kb-doctor.mjs check --root examples/demo-kb --out ../kb-report-demo --site docs/index.html --sarif ../kb-report-demo/kb.sarif --exclude archive,drafts --date 2026-12-09
node bin/kb-doctor.mjs fix --root examples/demo-kb            # dry-run plan (FENCE-002 only)
node bin/kb-doctor.mjs fix --root examples/demo-kb --write    # apply idempotently
node --test tests/*.test.mjs
```

Pass `--date YYYY-MM-DD` for byte-reproducible output, `--strict` to exit `1` on errors, `--sarif` for SARIF 2.1.0 code-scanning output, and `--exclude` (or a root `.kbdoctorignore` file) to skip ignored subtrees.

## License

[MIT](LICENSE) © 2026 LeeConstantine
