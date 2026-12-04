import type { MetricProblem } from '../../../../shared/workbench/metrics'

/** One failed metric's collection/read reason, surfaced for a human, not as a stack. */
export type MetricCollectionFailure = {
  name?: string
  reason: Pick<MetricProblem, 'code' | 'message'>
}

export type MetricFailureGuidance = {
  /** Short, human-readable reason for the failure card. Never raw command output. */
  summary: string
  /** One concrete next step the user can take. */
  nextStep: string
}

/**
 * Turn a collection/read failure into an understandable reason plus a next step.
 * The raw technical detail stays in the expandable diagnostics and diagnostics
 * log; page text and notification summaries must not splice exception or command
 * output (设计系统 guidelines「失败先给可理解、可处理的反馈」). #838
 */
export function metricFailureGuidance(
  reason: Pick<MetricProblem, 'code' | 'message'>
): MetricFailureGuidance {
  switch (reason.code) {
    case 'collector-interpreter-missing':
      return {
        summary: '找不到采集脚本的解释器或命令。',
        nextStep:
          'Windows 上把 .bw/metrics.toml 的 collect.run 解释器改成 python（不要用 python3）并确认已安装，改完点「刷新」重试。'
      }
    case 'collector-timeout':
      return {
        summary: '采集脚本超时未结束，本次读数不可用。',
        nextStep: '缩小采集窗口或检查脚本是否卡住，然后点「刷新」重试。'
      }
    case 'output-truncated':
      return {
        summary: '采集输出过大被截断，本次读数不可用。',
        nextStep: '让脚本只输出 points JSON、减少冗余日志，然后点「刷新」重试。'
      }
    case 'invalid-output':
      return {
        summary: '采集脚本没有返回合法的历史 points。',
        nextStep: '检查脚本 stdout 是否为合法 JSON 且包含 points，然后点「刷新」重试。'
      }
    case 'configuration-unreadable':
    case 'definition-changed':
      return {
        summary: '指标配置或定义读取不一致。',
        nextStep: '打开「配置指标」核对定义与采集脚本，保存后回到总览点「刷新」。'
      }
    case 'collector-failed':
    case 'collection-failed':
      return {
        summary: '采集脚本执行失败。',
        nextStep: '点「刷新」重试；持续失败时打开「配置指标」检查解释器、依赖与来源。'
      }
    default:
      return {
        summary: '本次读取失败。',
        nextStep: '点「刷新」重试；持续失败时打开「配置指标」检查来源与脚本。'
      }
  }
}

/** A compact, newline-joined summary for a transient toast; detail stays in the card. */
export function metricFailureToastText(failures: readonly MetricCollectionFailure[]): string {
  return failures
    .map((failure) => {
      const guidance = metricFailureGuidance(failure.reason)
      return `${failure.name ?? '指标'}：${guidance.summary}${guidance.nextStep}`
    })
    .join('\n')
}
