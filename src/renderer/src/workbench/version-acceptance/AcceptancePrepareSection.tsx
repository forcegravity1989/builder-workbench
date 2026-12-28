import { useManagedProject } from '../ManagedProjectContext'
import {
  ArrowUpRight,
  BrainCircuit,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  FileText,
  MonitorSmartphone
} from 'lucide-react'
import { useState, type Ref } from 'react'
import type { MetricScope } from '../../../../shared/workbench/metrics'
import type {
  PackageLatest,
  PackagePipelinePort
} from '../../../../shared/workbench/package-pipeline'
import type { AcceptanceMaterial } from '../../../../shared/workbench/version-material'
import { BoardActionButton, BoardIconButton } from '../board-ui'
import type { SendActionWrap } from '../plan-send-menu'
import {
  diffCardClass,
  ReviewDiffBadge,
  ReviewFieldDelta,
  useAcceptanceReviewDiff
} from '../version-cycle/cycle-review-diff-context'
import { latestVerificationArtifact } from './acceptance-model'
import { AcceptancePackage } from './AcceptancePackage'

/** Keep the prepare row one line: first three accounts, then 等; full list in title. */
function attendeePreview(attendees: string[]): string {
  const shown = attendees.slice(0, 3)
  return attendees.length > shown.length ? `${shown.join('、')} 等` : shown.join('、')
}

/** Packaging stays mounted when collapsed so its native refresh continues. */
export function AcceptancePrepareSection({
  document,
  packages,
  scope,
  disabled,
  onSendAction,
  prepareReportPrompt,
  onOpenMaterial,
  sectionRef,
  reviewMode = false
}: {
  document?: AcceptanceMaterial
  packages: PackagePipelinePort
  scope: MetricScope
  disabled: boolean
  onSendAction: SendActionWrap
  prepareReportPrompt(): Promise<string>
  onOpenMaterial(location: string): void
  sectionRef: Ref<HTMLElement>
  reviewMode?: boolean
}) {
  const managed = useManagedProject()
  const reviewDiff = useAcceptanceReviewDiff()
  const [packageOpen, setPackageOpen] = useState(false)
  const [latest, setLatest] = useState<PackageLatest | null>(null)
  const candidate = document?.candidateRef
  const report = document ? latestVerificationArtifact(document) : undefined
  const demoEnv = document?.demoEnv
  const meeting = document?.meeting
  const meetingLink = meeting?.link
  if (
    reviewMode &&
    reviewDiff?.changedOnly &&
    reviewDiff.diff.planRef.status === 'unchanged' &&
    reviewDiff.diff.demoEnv.status === 'unchanged' &&
    reviewDiff.diff.artifacts.every((item) => item.status === 'unchanged')
  ) {
    return null
  }
  return (
    <section id="prepare" ref={sectionRef} aria-label="验收准备">
      <div className="acc-section-title">
        <h2>
          验收准备
          <small>
            {candidate
              ? `候选 ${candidate.commit.slice(0, 8)} · ${
                  document?.preparedArtifacts.some((item) => item.kind === 'package')
                    ? '已登记包'
                    : '未登记包'
                }`
              : (managed || reviewMode) && document?.planRef
                ? `计划依据 ${document.planRef.version}${
                    document.planRef.kind === 'committed'
                      ? ` @ ${document.planRef.sourceCommit.slice(0, 7)}`
                      : ''
                  }`
                : '候选未固定 · 尚未出包'}
          </small>
        </h2>
      </div>

      {!managed && !reviewMode && (
        <div className="acc-package-block">
          <button
            type="button"
            className="acc-package-summary"
            aria-expanded={packageOpen}
            onClick={() => setPackageOpen(!packageOpen)}
          >
            {packageOpen ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" />
            )}
            <span>出包</span>
            <span className="acc-muted">
              {latest ? `最新包 ${latest.version} · ${latest.created}` : '暂无制品包'}
            </span>
          </button>
          <div className={packageOpen ? undefined : 'acc-collapsed'} aria-hidden={!packageOpen}>
            <AcceptancePackage port={packages} scope={scope} onLatestChange={setLatest} />
          </div>
        </div>
      )}

      <div className="acc-prepare-rows">
        <div className={`acc-prepare-row${diffCardClass(reviewDiff?.diff.demoEnv.status)}`}>
          <MonitorSmartphone size={15} aria-hidden="true" />
          <span className="acc-prepare-label">演示环境</span>
          {demoEnv?.kind === 'url' ? (
            <button
              type="button"
              className="acc-link"
              title={`经内置 Orca 浏览器打开 ${demoEnv.url}`}
              onClick={() => onOpenMaterial(demoEnv.url)}
            >
              {demoEnv.label || demoEnv.url}
              <ArrowUpRight size={13} aria-hidden="true" />
            </button>
          ) : demoEnv?.kind === 'launched' ? (
            <span className="acc-prepare-value" title="桌面应用无环境 URL，显示启动状态">
              已启动 · {demoEnv.detail}
            </span>
          ) : (
            <span className="acc-muted">
              {managed || reviewMode ? '未记录' : '未部署 · 点「部署」注入请求'}
            </span>
          )}
          <ReviewDiffBadge status={reviewDiff?.diff.demoEnv.status} />
          <ReviewFieldDelta field={reviewDiff?.diff.demoEnv} label="原演示环境" />
          {!managed &&
            !reviewMode &&
            onSendAction(
              '下载最新安装包，按项目自有部署入口部署启动，完成后给出本次演示环境',
              '部署请求',
              <BoardActionButton
                disabled={disabled || !latest}
                title={latest ? '向验收助手会话注入部署请求' : '尚无制品包；先出包'}
              >
                <BrainCircuit size={14} aria-hidden="true" /> 部署
              </BoardActionButton>,
              'deploy'
            )}
        </div>

        <div className="acc-prepare-row">
          <CalendarClock size={15} aria-hidden="true" />
          <span className="acc-prepare-label">验收会议</span>
          {meeting ? (
            <div className="acc-meeting">
              <span className="acc-prepare-value" title="经会话预订，信息已写回材料">
                {meeting.title} · {meeting.time}
              </span>
              <span
                className="acc-meeting-meta"
                title={
                  meeting.attendees?.length ? `与会人：${meeting.attendees.join('、')}` : undefined
                }
              >
                {meeting.id ? <>会议 ID {meeting.id}</> : null}
                {meeting.attendees?.length ? (
                  <>
                    {meeting.id ? ' · ' : ''}
                    与会人 {meeting.attendees.length} 人（{attendeePreview(meeting.attendees)}）
                  </>
                ) : null}
                {meetingLink ? (
                  <>
                    {meeting.id || meeting.attendees?.length ? ' · ' : ''}
                    <button
                      type="button"
                      className="acc-link"
                      title={`经内置 Orca 浏览器打开 ${meetingLink}`}
                      onClick={() => onOpenMaterial(meetingLink)}
                    >
                      打开会议页面
                      <ArrowUpRight size={12} aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </span>
            </div>
          ) : (
            <span className="acc-muted">
              {managed || reviewMode ? '未记录' : '未预订 · 点「预订会议」注入请求'}
            </span>
          )}
          {!managed &&
            !reviewMode &&
            onSendAction(
              '预订本周五的版本验收会议。先给我完整预览：起止时间、与会人、议题；与会人默认取本项目绑定项目群的全部成员，没有绑定项目群就问我群号；时间或与会人缺失先问我，不要猜。确认后用 welink-cli meeting create 创建，再用 meeting info 读回会议 ID 与链接，向项目群发一条会议通知（标题、时间、会议号、入会链接、议题，单独预览确认），把会议信息写回验收材料的 meeting 字段。',
              '预订会议请求',
              <BoardActionButton
                disabled={Boolean(meeting)}
                title={
                  meeting ? '已预订；改期或取消在会话中说明' : '向验收助手会话注入预订会议请求'
                }
              >
                <BrainCircuit size={14} aria-hidden="true" /> 预订会议
              </BoardActionButton>,
              'book-meeting'
            )}
        </div>

        <AcceptanceEvidenceReportRow
          report={report}
          onSendAction={onSendAction}
          prepareReportPrompt={prepareReportPrompt}
          onOpenMaterial={onOpenMaterial}
          reviewMode={reviewMode || !!managed}
        />
      </div>
    </section>
  )
}

export function AcceptanceEvidenceReportRow({
  report,
  onSendAction,
  prepareReportPrompt,
  onOpenMaterial,
  reviewMode = false
}: {
  report?: AcceptanceMaterial['preparedArtifacts'][number]
  onSendAction: SendActionWrap
  prepareReportPrompt?: () => Promise<string>
  onOpenMaterial(location: string): void
  reviewMode?: boolean
}) {
  return (
    <div className="acc-prepare-row">
      <FileText size={15} aria-hidden="true" />
      <span className="acc-prepare-label">验收证据报告</span>
      {report ? (
        <button
          type="button"
          className="acc-link"
          title="打开本版验收证据报告"
          onClick={() => onOpenMaterial(report.location)}
        >
          已生成 {new Date(report.generatedAt).toLocaleString('zh-CN')}
          <ArrowUpRight size={13} aria-hidden="true" />
        </button>
      ) : (
        <span className="acc-muted">
          {reviewMode ? '未记录' : '未生成 · 点「聚合」交给验收助手'}
        </span>
      )}
      {!reviewMode &&
        onSendAction(
          '聚合本次验收的证据报告。',
          '聚合请求',
          <BoardActionButton title="向验收助手会话注入聚合请求：按目标归并各 Issue/PR 的验收件">
            <BrainCircuit size={14} aria-hidden="true" /> 聚合
          </BoardActionButton>,
          'aggregate-report',
          prepareReportPrompt
        )}
      {!reviewMode && !report && (
        <BoardIconButton label="报告未生成；先点「聚合」" disabled>
          <FileText size={15} aria-hidden="true" />
        </BoardIconButton>
      )}
    </div>
  )
}
