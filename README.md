# kb-doctor

**中文** · [English](README.en.md)

面向本地 Markdown 知识库的离线体检工具。它会核对文档编号和实际章节、找出孤立文档与相似段落，并生成可筛选的单文件检索站。使用 Node.js 20 或更新版本，运行时只用 Node.js 内置模块。知识库按只读方式访问，产物写入库外。

[打开合成数据演示站](docs/index.html)。下载 HTML 后可直接在浏览器中打开。

## 运行

```powershell
node bin/kb-doctor.mjs --help
node bin/kb-doctor.mjs check --root examples/demo-kb --out ../kb-report-demo --site docs/index.html --date 2026-12-09
node bin/kb-doctor.mjs fix --root examples/demo-kb            # 打印修复计划，不改文件
node bin/kb-doctor.mjs fix --root examples/demo-kb --write    # 真正落盘
node --test tests/*.test.mjs
```

- `--root` 和 `--out` 分别指定知识库根目录和库外输出目录。输出含 `report/report.json` 与 `report/REPORT.md`。
- `--site` 生成单文件 HTML。相对路径按命令工作目录解析。页面内联样式、脚本与报告数据，提供健康分、分布图、文件明细、规则与严重度过滤、目录筛选和文件名或消息搜索。
- `--json` 将报告 JSON 同时写到标准输出。报告用 `kb-doctor-1` schema，`root` 固定为 `.`，文件与证据位置相对知识库根目录。
- `--strict` 在出现 `error` 时写完产物并退出 `1`。成功退出 `0`，参数或读写错误退出 `2`。
- `--sarif <路径>` 导出 SARIF 2.1.0 报告，可接入 GitHub Code Scanning / 安全面板。
- `--exclude <路径/glob,...>` 跳过指定子目录或文件（逗号分隔）；根目录存在 `.kbdoctorignore` 时也会自动按行读取忽略规则。
- 仓库提供 `.pre-commit-hooks.yaml` 与 `llms.txt`，可直接接入 `pre-commit` 门禁或供 AI Agent 快速发现。
- `--date YYYY-MM-DD` 固定 `generatedAt` 为该日 UTC 零点。源文件及选项相同时输出可逐字节复现。不传日期时，生成时间是唯一变化项。

## 自动修复

`fix` 只处理可机械判断、不改变语义的规则，默认是预演，只有 `--write` 才写入文件：

```powershell
node bin/kb-doctor.mjs fix --root <知识库根>            # 计划
node bin/kb-doctor.mjs fix --root <知识库根> --write    # 落盘
node bin/kb-doctor.mjs fix --root <知识库根> --rules FENCE-002 --json
```

- 当前可自动修复的规则只有 `FENCE-002`：给没有语言标记的围栏补 `text`，保留围栏字符（反引号/波浪号）、缩进、引用前缀和行尾空白。
- 换行风格原样保留（LF/CRLF）；重复执行是幂等的；计划生成后如果某行被别的进程改过，该行会跳过并报告，不会盲写。
- 写入使用同目录临时文件替换，避免中断留下半份文件；不修改知识库以外的任何路径。
- `HEAD-002`（多个 H1）、`HEAD-003`（章节号重复）、`DUP-001`（重复段落）需要人对内容的判断，仍然只报告、不自动改。
## 规则

| 编号 | 严重度 | 检查内容 |
| --- | --- | --- |
| LINK-001 | error | 库内相对 Markdown 链接、引用式定义与图片的目标不存在。 |
| LINK-002 | error | 根文档编号、专题号或案例号无法解析，或目标标题缺少引用节号。支持小节、相邻节号和范围，范围校验两个端点。 |
| INDEX-001 | warn | 文档缺少其他文档的指向。入链包括有效 Markdown 链接、代码标记中的 Markdown 路径和显式文档号。`templates/`、`prompts/`、`tools/`、`维护/` 豁免。 |
| NAV-001 | error | 索引、入口或总表引用的现行文档编号缺失或有多个候选。历史映射表的旧编号列跳过。 |
| FENCE-001 | error | 反引号或波浪号围栏缺少匹配的结束标记。 |
| FENCE-002 | warn | 围栏没有语言标记。可用 `text` 标注纯文本。 |
| HEAD-001 | warn | 相邻标题向下跳过一级或更多层级。 |
| HEAD-002 | warn | 非 `专题/` 文件有多个一级标题。 |
| HEAD-003 | warn | 同一文档的章节号重复，附首次出现行。 |
| PLACEHOLDER-001 | warn | 发现待补、TODO、FIXME、`%%CUT%%`、锟斤拷或 U+FFFD。同一行聚合标记。 |
| ENC-001 | error | UTF-8 解码失败或存在 U+FFFD。 |
| DUP-001 | warn | 去空白和标点并归一化后至少 60 个 Unicode 字符的段落，跨文档的字符 trigram 集合 Jaccard 相似度至少为 0.8。证据含两处位置和相似度。 |
| METRIC-001 | info | 文件超过 20 KiB，且没有明确的二级目录标题或至少两个不同的二级标题。 |

章节示例包括 `` `02` §5 ``、`案例/18 §2`、`T31 §1–§3`、`` `04` §10.4 ``。根文档使用两位数字文件名前缀，专题使用 `专题/T数字`，案例使用 `案例/数字`，编号后跟下划线、连字符或扩展名分隔点。目标节号从带编号的 Markdown 标题提取。同一节号可用于根文档或专题中的不同文件。

## 健康分

```text
健康分 = max(0, round(100 - (10 × error 数 + 3 × warn 数) / max(1, Markdown 文档数)))
```

`info` 不扣分。以文档数归一化后，分数反映当前规则下的问题密度。近似重复按段落对计数，归到报告中主位置所在文件。

## 真实库实测

2026-12-09，Windows 上只读扫描 MV知识库。根目录及 8 个子目录共 **142 篇 Markdown**，发现 **0 条 error、115 条 warn、0 条 info，健康分 98 / 100**。

| 断链 LINK-001 | 章节引用 LINK-002 | 孤立文档 INDEX-001 | 无语言围栏 FENCE-002 | 近似重复 DUP-001 |
| --- | --- | --- | --- | --- |
| 0 | 0 | 50 | 44 | 14 |

其余 7 条为 2 条多个一级标题、2 条重复节号和 3 条未完成标记。用例包含章节引用的命中与不命中。仓库的演示站使用 `examples/demo-kb/` 的 10 篇合成文档，展示 4 条错误和 6 条警告。

## 局限

- 本地相对目标按根内文件枚举和精确大小写核对，扫描跳过符号链接。HTTP、其他协议、绝对路径、越出根目录的路径，以及 Markdown 链接的 `#` 片段不在 LINK-001 检查范围内。章节引用由 LINK-002 单独检查。
- Markdown 使用面向知识库惯例的轻量解析，主要覆盖单行链接、ATX/常见 Setext 标题与普通围栏。复杂列表嵌套、HTML 链接、插件生成的章节及自定义文档编号需人工复核。数字开头的自然语言标题可能触发重复节号警告。
- 近似重复面向词面相似，适合查找粘贴或小幅改写的段落。模板惯用语可能命中，语义相同但改写幅度大的段落可能漏过。孤立警告仅按可解析的直接入链计算。
- 报告和站点包含相对文件名及问题位置。公开演示应使用合成文档生成。

## 许可证

[MIT](LICENSE)
