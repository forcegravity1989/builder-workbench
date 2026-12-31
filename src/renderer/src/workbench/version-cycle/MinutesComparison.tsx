import type { AcceptanceMeetingMinutes } from '../../../../shared/workbench/version-material'

function minutesText(minutes?: AcceptanceMeetingMinutes) {
  if (!minutes) {
    return '无纪要'
  }
  const { confirmed, confirmedAt, consensus, followups } = minutes
  return [
    confirmed ? ['已人工确认', confirmedAt].filter(Boolean).join(' · ') : '待人工确认',
    '共识',
    ...consensus,
    '遗留',
    ...followups.map((item) => item.text)
  ].join('\n')
}

export function MinutesComparison({
  local,
  remote
}: {
  local?: AcceptanceMeetingMinutes
  remote?: AcceptanceMeetingMinutes
}) {
  if (JSON.stringify(local) === JSON.stringify(remote)) {
    return null
  }
  return (
    <div className="vc-minutes-comparison">
      <div>当前输入 · {minutesText(local)}</div>
      <div>文件内容 · {minutesText(remote)}</div>
    </div>
  )
}
