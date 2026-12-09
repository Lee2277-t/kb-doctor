export const rules = {
  'LINK-001': { severity: 'error', label: '相对链接断开' },
  'LINK-002': { severity: 'error', label: '章节引用无效' },
  'INDEX-001': { severity: 'warn', label: '孤立文档' },
  'NAV-001': { severity: 'error', label: '导航编号无效' },
  'FENCE-001': { severity: 'error', label: '围栏未闭合' },
  'FENCE-002': { severity: 'warn', label: '围栏缺少语言' },
  'HEAD-001': { severity: 'warn', label: '标题层级跳跃' },
  'HEAD-002': { severity: 'warn', label: '多个一级标题' },
  'HEAD-003': { severity: 'warn', label: '章节号重复' },
  'PLACEHOLDER-001': { severity: 'warn', label: '未完成或乱码标记' },
  'ENC-001': { severity: 'error', label: '编码异常' },
  'DUP-001': { severity: 'warn', label: '跨文档近似重复' },
  'METRIC-001': { severity: 'info', label: '长文缺少二级目录' },
};

export const severities = ['error', 'warn', 'info'];

export function finding(rule, file, line, message, detail) {
  return { rule, severity: rules[rule].severity, file, line, message, detail };
}
