import { IconAction } from '../../version-workspace/prototype/g2-icon-action.jsx'
import { actualVersions } from './milestones-data.js'
import { historicalRows, outcomeLabel, sourceUrl } from './milestones-history.js'
// eslint-disable-next-line no-unused-vars
const { React, useState, useRef, useEffect, X } = window.BWPrototypeDependencies
export function Modal({ title, close, children, wide = false }) {
  const ref = useRef(null)
  useEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={`ml-dialog ${wide ? 'wide' : ''}`}
      onCancel={close}
    >
      <header>
        <h2>{title}</h2>
        <IconAction label="关闭对话框" icon={X} onClick={close} />
      </header>
      {children}
    </dialog>
  )
}

export function ReferencePanel({ close }) {
  return (
    <Modal title="设计依据" close={close}>
      <p className="muted">
        原型注释：#684
        复用版本计划和验收的自动保存与工作树更新。项目总览的主检出更新、排期和记分牌沿用现有入口。
      </p>
      <p className="muted">
        原型注释: 2026-11-05
        核对官方资料。本稿借鉴交互思路，产品规则以人工澄清与仓内原则为准；此入口仅供原型评审，不进入产品界面。
      </p>
      <section className="ml-reference">
        <h3>
          <a href="https://linear.app/docs/project-milestones" target="_blank" rel="noreferrer">
            Linear · Project milestones ↗
          </a>
        </h3>
        <p>
          借鉴：关键节点独立设置日期，可添加、编辑、删除，不限每月一个。BW
          仅保留日期与预期成果，不加入依赖或任务绑定。
        </p>
        <p>
          <a
            href="https://help.asana.com/s/article/plan-and-execute-projects-with-timeline?language=en_US"
            target="_blank"
            rel="noreferrer"
          >
            Asana · Timeline ↗
          </a>
          ：借鉴关键节点与持续条形的区别；本稿保留 BW 原旗帜样式。
        </p>
      </section>
      <section className="ml-reference">
        <h3>
          <a
            href="https://github.com/forcegravity1989/builder-workbench/pull/320"
            target="_blank"
            rel="noreferrer"
          >
            PR #320 · 日排期与预置工作日历 ↗
          </a>
        </h3>
        <p>原型注释: 等宽日轴与正式里程碑共用 2026 年工作日历。</p>
      </section>
      <section className="ml-reference">
        <h3>时间轴组件取舍</h3>
        <p>原型注释: 本稿沿 React DOM 与设计系统整理泳道，未引入新图表依赖。</p>
        <p>
          <a
            href="https://echarts.apache.org/handbook/en/how-to/custom-series/"
            target="_blank"
            rel="noreferrer"
          >
            ECharts custom series ↗
          </a>{' '}
          能绘制时间图形，但字段编辑、日粒度拖动和撤销仍需自行接入；本轮不替换编辑器。
        </p>
        <p>
          <a
            href="https://visjs.github.io/vis-timeline/docs/timeline/"
            target="_blank"
            rel="noreferrer"
          >
            vis-timeline ↗
          </a>{' '}
          提供 DOM/CSS 时间轴与可编辑节点，可作为今后需要成熟缩放或大数据布局时的候选，当前未接入。
        </p>
      </section>
      <section className="ml-reference">
        <h3>
          <a
            href="https://support.atlassian.com/jira-software-cloud/docs/edit-and-reorder-work-items-on-the-timeline/"
            target="_blank"
            rel="noreferrer"
          >
            Jira · 时间轴就地编辑与排序 ↗
          </a>
        </h3>
        <p>
          借鉴：在对象附近建立排期、直接改日期。BW
          在同一连续画布添加特性，空周在使用时登记；拖节点保持特性身份。
        </p>
      </section>
      <section className="ml-reference">
        <h3>
          <a
            href="https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-roadmap-layout"
            target="_blank"
            rel="noreferrer"
          >
            GitHub Projects · Roadmap ↗
          </a>
        </h3>
        <p>借鉴：已有日期字段决定时间位置，关键节点帮助读轴。不从发布记录反推版本排期。</p>
      </section>
      <section className="ml-reference">
        <h3>
          <a href="https://linear.app/docs/initiatives" target="_blank" rel="noreferrer">
            Linear · Initiatives ↗
          </a>
        </h3>
        <p>借鉴：把方向、优先级、主导人和目标日期放在同一规划视图，再连接执行。</p>
        <p className="muted">取舍：不照搬组织层级或手设健康灯；BW 保留一项特性跨版本的整体身份。</p>
      </section>
      <section className="ml-reference">
        <h3>
          <a href="https://linear.app/docs/use-cycles" target="_blank" rel="noreferrer">
            Linear · Cycles ↗
          </a>
        </h3>
        <p>借鉴：工作节奏与发布节奏分开考虑，未来周期可调整。</p>
        <p className="muted">取舍：不把每周反馈等同于每周发布，也不照搬固定周期或自动结转规则。</p>
      </section>
      <section className="ml-reference">
        <h3>
          <a href="https://basecamp.com/shapeup/1.2-chapter-03" target="_blank" rel="noreferrer">
            Basecamp · Shape Up / Set Boundaries ↗
          </a>
        </h3>
        <p>借鉴：先讨论值得投入多少精力，再收敛问题与范围。</p>
        <p className="muted">
          取舍：不照搬六周周期、团队人数或立项角色。月度先取舍，具体规格与可试用交付在版本中收敛。
        </p>
      </section>
      <p>
        原型注释: #590 待评审。Build 与 Maintain
        按日期跨版安排，同一特性可以再次维护。版本计划与人工验收独立；原型只使用模拟数据。
      </p>
      <footer>
        <a className="btn btn-secondary" href="spec.md" target="_blank" rel="noreferrer">
          查看完整规格
        </a>
        <button className="btn btn-primary" onClick={close}>
          返回原型
        </button>
      </footer>
    </Modal>
  )
}

export function VersionBridge({ item, version, plan, close }) {
  const arrangements = plan.features.filter((f) =>
    f.deliveries.some((d) =>
      d.stages.some(
        (s) =>
          s.start <
            Date.parse(
              `${plan.versions.find((v) => v.id === version)?.end || '2026-01-01'}T00:00:00Z`
            ) /
              86400000 +
              1 &&
          s.end >
            Date.parse(
              `${plan.versions.find((v) => v.id === version)?.start || '2026-01-01'}T00:00:00Z`
            ) /
              86400000
      )
    )
  )
  const v = plan.versions.find((entry) => entry.id === version) ||
    actualVersions.find((entry) => entry.id === version) || { name: version }
  return (
    <Modal title={`${v.name || '未命名版本'} · 版本总览`} close={close} wide>
      <p className="ml-footnote">
        原型注释: #334 衔接预览。正式版本与验收读取仍待接入；原型返回保留当前草案和视口。
      </p>
      <h3>{item?.title || '版本工作'}</h3>
      <div className="ml-source-columns">
        <section>
          <h3>里程碑安排</h3>
          {arrangements.length ? (
            arrangements.map((f) => (
              <p key={f.id}>
                {f.title} · {f.owner || '未指定负责人'}
              </p>
            ))
          ) : (
            <p>该日期范围没有特性安排。</p>
          )}
          <p className="muted">此处展示日期交集；本版正式纳入范围以版本计划为准。</p>
        </section>
        <section>
          <h3>版本计划与实际交付</h3>
          <p>尚未读取</p>
          <p className="muted">
            本版范围与目标验收以版本材料为准。计划助手维护同一特性主单和本版目标关系。
          </p>
        </section>
      </div>
      <footer>
        <a
          className="btn btn-secondary"
          href="../version-overview/prototype.html"
          target="_blank"
          rel="noreferrer"
        >
          查看版本总览原型 ↗
        </a>
        <button className="btn btn-primary" onClick={close}>
          返回来源视图
        </button>
      </footer>
    </Modal>
  )
}
export function HistoryVersion({ plan, close }) {
  const rows = historicalRows.filter((r) => r.planVersion === plan.version)
  return (
    <Modal title={`${plan.version} · 真实版本材料`} close={close} wide>
      <p>原型注释: 此处只读 .bw 计划与人工验收；未记录排期的历史版本不绘入时间轴。</p>
      {rows.map((r) => (
        <details className="ml-source-item" key={r.id}>
          <summary>
            {r.displayGoal} · {r.title}
          </summary>
          <p>
            {outcomeLabel(r.result?.decision?.outcome)} ·{' '}
            {r.result?.decision?.recordedAt || '未记录验收时间'}
          </p>
          <p className="ml-info-text">{r.scope}</p>
          <p className="ml-info-text">{r.result?.decision?.reason || r.result?.note}</p>
        </details>
      ))}
      <footer>
        <a
          className="btn btn-secondary"
          href={sourceUrl(`.bw/planning/${plan.version}/data.json`)}
          target="_blank"
          rel="noreferrer"
        >
          查看原计划 ↗
        </a>
        <button className="btn btn-primary" onClick={close}>
          返回来源视图
        </button>
      </footer>
    </Modal>
  )
}
export function PlanningReviewPanel({
  state,
  changes,
  submit,
  markMerged,
  close,
  viewOnly,
  invalid
}) {
  const dirty = changes.length > 0
  const [viewReview, setViewReview] = useState(Boolean(viewOnly))
  const confirming = dirty && !viewReview
  return (
    <Modal
      title={confirming ? '核对本次变更' : state.review === 'merged' ? '评审已合入' : '待评审'}
      close={close}
    >
      <p className="muted">
        {confirming
          ? '原型注释：此弹窗模拟提交前核对。BW 使用按钮旁的「本次改动」浮层，点「确认提交」继续。'
          : '原型注释：此弹窗模拟评审状态。BW 的「查看评审」会打开代码托管平台的 PR / MR。'}
      </p>
      {confirming ? (
        <>
          <div className="review-route" aria-label="提交方向">
            <span className="review-route-chip" title="xiaowang/builder-workbench · bw/project">
              <span className="review-route-repo">xiaowang/builder-workbench</span>
              <span className="review-route-branch">bw/project</span>
            </span>
            <span aria-label="合到">→</span>
            <span className="review-route-chip" title="example/builder-workbench · main">
              <span className="review-route-repo">example/builder-workbench</span>
              <span className="review-route-branch">main</span>
            </span>
            <a
              className="review-route-settings"
              href="../project-intake/project-settings-prototype.html?demo=remote-settings"
              target="_blank"
              rel="noopener"
              aria-label="配置远端（在新标签页打开）"
              title="配置远端"
            >
              ⚙
            </a>
          </div>
          {changes.map((c, i) => (
            <div className="ml-confirm-row" key={i}>
              <strong>{c.title}</strong>
              <p>{c.detail}</p>
            </div>
          ))}
          <footer>
            {state.review === 'open' && (
              <button className="btn btn-ghost" onClick={() => setViewReview(true)}>
                查看评审
              </button>
            )}
            <button className="btn btn-secondary" onClick={close}>
              继续修改
            </button>
            <button className="btn btn-primary" disabled={invalid} onClick={submit}>
              {state.review === 'open' ? '更新评审' : '提交评审'}
            </button>
          </footer>
        </>
      ) : (
        <>
          <p>
            {state.review === 'merged'
              ? '已提交的规划已合入主干。'
              : '已提交的规划正在等待 PR / MR 合入。'}
          </p>
          <footer>
            <button className="btn btn-secondary" onClick={close}>
              返回总览
            </button>
          </footer>
          {state.review === 'open' && (
            <div className="ml-prototype-controls">
              <button className="btn btn-ghost" onClick={markMerged}>
                原型注释：模拟人工已合入
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
