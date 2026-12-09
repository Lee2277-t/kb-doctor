export function makeSite(report) {
  // JSON 即使包含 HTML 结束标签也必须留在数据节点里，页面展示时再用 textContent。
  const json = JSON.stringify(report).replaceAll('<', '\\u003c');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>知识库体检 · kb-doctor</title>
<style>
  :root {
    color-scheme: light dark;
    --canvas: #f1f3f7; --panel: #fff; --ink: #17223a; --muted: #52617a;
    --line: #d6deea; --track: #e5eaf1; --focus: #2954bf; --hero: #182744;
    --bad: #a92d40; --warn: #875100; --info: #2757ad;
    font: 16px/1.6 system-ui, "Microsoft YaHei", sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --canvas: #101827; --panel: #182235; --ink: #eef3fb; --muted: #adbed8;
      --line: #384c6b; --track: #2a3c57; --focus: #9eb9ff; --hero: #203456;
      --bad: #ff9baa; --warn: #facd7d; --info: #a4c6ff;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--canvas); color: var(--ink); }
  main { max-width: 1120px; margin: auto; padding: 36px 28px 64px; }
  h1, h2, p { margin: 0; }
  h1 { font-size: clamp(1.9rem, 5vw, 3rem); line-height: 1.15; letter-spacing: -.045em; }
  h2 { font-size: 1.13rem; }
  .hero { background: var(--hero); color: #fff; padding: clamp(24px, 4vw, 44px);
    border-radius: 16px; display: flex; align-items: end; gap: 24px; justify-content: space-between; }
  .heading { min-width: 0; }
  time { color: #c7d7f4; font: .83rem/1.6 ui-monospace, Consolas, monospace; display: block; margin-top: .75rem; }
  .score { flex: none; width: fit-content; padding-left: 24px; border-left: 1px solid #6b80a4; }
  .score strong { font-size: clamp(2.4rem, 6vw, 4.2rem); line-height: 1; font-weight: 650; }
  .score p, .score small { color: #d2e0f5; }
  .overview { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 18px 0 32px; }
  .panel { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; }
  .chart { padding: 18px 22px; }
  .bars { margin-top: 12px; display: grid; gap: 8px; }
  .bar { display: grid; grid-template-columns: minmax(5rem, auto) 1fr 2.5rem; align-items: center; gap: 10px; }
  .bar span:first-child { overflow-wrap: anywhere; color: var(--ink); font-size: .87rem; }
  .track { height: 9px; border-radius: 8px; background: var(--track); }
  .fill { display: block; height: 100%; border-radius: inherit; width: var(--width); background: var(--tone, var(--info)); }
  .error { --tone: var(--bad); color: var(--bad); }
  .warn { --tone: var(--warn); color: var(--warn); }
  .info { --tone: var(--info); color: var(--info); }
  .number { text-align: right; font-variant-numeric: tabular-nums; font-size: .88rem; }
  .results-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 12px; }
  .muted { color: var(--muted); font-size: .88rem; }
  .filters { display: grid; grid-template-columns: 1.6fr 1.15fr .8fr .9fr; padding: 16px;
    gap: 12px; margin-bottom: 12px; }
  label { display: grid; gap: 5px; color: var(--muted); font-size: .82rem; min-width: 0; }
  input, select { font: inherit; font-size: .95rem; color: var(--ink); background: var(--canvas);
    border: 1px solid var(--line); border-radius: 7px; padding: 7px 9px; min-width: 0; min-height: 42px; width: 100%; }
  :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
  details + details { border-top: 1px solid var(--line); }
  summary { padding: 10px 16px; cursor: pointer; overflow-wrap: anywhere; }
  summary:hover { background: var(--canvas); }
  .file-count { float: right; margin-left: 10px; }
  .items { display: grid; gap: 10px; list-style: none; margin: 0; padding: 2px 17px 14px 35px; }
  .finding { padding: 7px 0; }
  .finding + .finding { border-top: 1px solid var(--line); }
  .finding p { overflow-wrap: anywhere; }
  .finding .muted { margin-top: 2px; }
  .badge { font: 650 .81rem/1.45 ui-monospace, Consolas, monospace; }
  .empty { padding: 16px; }
  @media (max-width: 670px) {
    main { padding: 16px 14px 40px; }
    .hero { padding: 22px 20px; gap: 14px; }
    .score { padding-left: 12px; }
    .overview, .filters { grid-template-columns: 1fr 1fr; }
    .overview { grid-template-columns: 1fr; }
    .results-heading { flex-wrap: wrap; }
  }
</style>
</head>
<body>
<main>
  <header class="hero">
    <div class="heading"><h1>知识库体检</h1><time id="generated"></time></div>
    <div class="score"><p>健康分</p><strong id="score"></strong> <small>/ 100</small></div>
  </header>
  <section class="overview" aria-label="体检分布">
    <section class="panel chart"><h2>严重度分布</h2><div class="bars" id="severity-chart"></div></section>
    <section class="panel chart"><h2>目录分布</h2><div class="bars" id="directory-chart"></div></section>
  </section>
  <section aria-labelledby="files-heading">
    <div class="results-heading"><h2 id="files-heading">文件与发现</h2><p id="status" class="muted" aria-live="polite"></p></div>
    <div class="panel filters">
      <label>搜索文件或消息<input id="query" type="search" autocomplete="off" placeholder="输入关键词"></label>
      <label>规则<select id="rule"><option value="">全部规则</option></select></label>
      <label>严重度<select id="severity"><option value="">全部级别</option></select></label>
      <label>目录<select id="directory"><option value="">全部目录</option></select></label>
    </div>
    <div class="panel" id="files"></div>
    <noscript><p>请启用 JavaScript 以使用离线筛选。</p></noscript>
  </section>
</main>
<script type="application/json" id="report-data">${json}</script>
<script>
  const get = (id) => document.getElementById(id);
  const report = JSON.parse(get('report-data').textContent);
  const levels = { error: '错误', warn: '警告', info: '提示' };
  const detailLabels = {
    target: '目标', kind: '类型', document: '文档号', sections: '引用章节', missing: '缺失章节',
    resolution: '解析结果', candidates: '候选文件', incoming: '入链数', marker: '围栏字符',
    length: '围栏长度', firstLine: '首次出现行', previousLine: '上一标题行', previousLevel: '上一层级',
    level: '当前层级', section: '章节号', markers: '标记', validUtf8: '有效 UTF-8',
    replacementCharacter: '含替换符', bytes: '字节数', h2Count: '二级标题数',
  };
  const dirName = (dir) => dir === '.' ? '根目录' : dir;
  const add = (tag, parent, content, css) => {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    if (css) node.className = css;
    parent.append(node);
    return node;
  };
  const option = (select, value, label) => { add('option', select, label).value = value; };
  const countChart = (container, data) => {
    const max = Math.max(1, ...data.map((entry) => entry[1]));
    for (const [label, count, level] of data) {
      const row = add('div', container, undefined, 'bar' + (level ? ' ' + level : ''));
      add('span', row, label);
      const track = add('div', row, undefined, 'track');
      track.setAttribute('aria-hidden', 'true');
      add('span', track, undefined, 'fill').style.setProperty('--width', (100 * count / max) + '%');
      add('span', row, count, 'number');
    }
  };
  const { summary } = report;
  get('score').textContent = summary.score;
  get('generated').dateTime = report.generatedAt;
  get('generated').textContent = report.generatedAt.slice(0, 10) + ' UTC';
  countChart(get('severity-chart'), Object.entries(levels).map(([key, label]) => [label, summary.bySeverity[key], key]));
  countChart(get('directory-chart'), Object.entries(summary.byDirectory).map(([dir, counts]) => [dirName(dir), counts.total]));
  for (const [id, rule] of Object.entries(report.rules)) option(get('rule'), id, id + ' ' + rule.label);
  for (const [level, label] of Object.entries(levels)) option(get('severity'), level, label);
  for (const dir of Object.keys(summary.byDirectory)) option(get('directory'), dir, dirName(dir));
  const findings = new Map(report.files.map(({ file }) => [file, []]));
  for (const item of report.findings) findings.get(item.file).push(item);

  function evidence(item) {
    const value = item.detail;
    if (!value) return '';
    if (item.rule === 'DUP-001') {
      return '另一处 ' + value.otherFile + ' · 第 ' + value.otherLine + ' 行 · 相似度 ' + (100 * value.similarity).toFixed(1) + '%';
    }
    const names = { image: '图片', link: '链接', section: '缺少章节', missing: '缺少文档', ambiguous: '多个候选' };
    return Object.entries(value).filter(([, data]) => data != null && (!Array.isArray(data) || data.length))
      .map(([key, data]) => (detailLabels[key] ?? key) + ' ' +
        (typeof data === 'boolean' ? (data ? '是' : '否') : Array.isArray(data) ? data.join('、') : names[data] ?? data))
      .join(' · ');
  }

  function render() {
    const query = get('query').value.trim().toLowerCase();
    const rule = get('rule').value;
    const level = get('severity').value;
    const directory = get('directory').value;
    const container = get('files');
    const rows = document.createDocumentFragment();
    const expanded = new Set(Array.from(container.querySelectorAll('details[open]'), (row) => row.dataset.file));
    let fileCount = 0;
    let findingCount = 0;
    for (const file of report.files) {
      if (directory && file.directory !== directory) continue;
      const pathMatches = file.file.toLowerCase().includes(query);
      const items = findings.get(file.file).filter((item) => (!rule || item.rule === rule)
        && (!level || item.severity === level) && (pathMatches || item.message.toLowerCase().includes(query)));
      if ((rule || level || !pathMatches) && !items.length) continue;
      fileCount++;
      findingCount += items.length;
      const row = add('details', rows);
      row.dataset.file = file.file;
      row.open = expanded.has(file.file);
      const label = add('summary', row, file.file);
      add('span', label, items.length + ' 条', 'muted file-count');
      if (!items.length) {
        add('p', row, '没有发现。', 'empty muted');
        continue;
      }
      const list = add('ul', row, undefined, 'items');
      for (const item of items) {
        const entry = add('li', list, undefined, 'finding');
        add('span', entry, levels[item.severity] + ' · ' + item.rule, 'badge ' + item.severity);
        add('p', entry, '第 ' + item.line + ' 行 · ' + item.message);
        const detail = evidence(item);
        if (detail) add('p', entry, detail, 'muted');
      }
    }
    if (!fileCount) add('p', rows, '没有符合筛选条件的文件。', 'empty muted');
    container.replaceChildren(rows);
    get('status').textContent = fileCount + ' / ' + summary.documents + ' 篇 · ' + findingCount + ' 条发现';
  }
  get('query').addEventListener('input', render);
  for (const id of ['rule', 'severity', 'directory']) get(id).addEventListener('change', render);
  render();
</script>
</body>
</html>
`;
}
