import type { ContextualTour } from './contextual-tours'

export const WORKBENCH_CONTEXTUAL_TOURS = [
  {
    id: 'workbench-workspace',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-workspace-add',
        title: '添加你的第一个项目',
        body: '选择本机的项目文件夹，或克隆远端仓库。也可以从空文件夹开始一个新项目。',
        targetSelector: '[data-tour-add-project] button',
        requiredForStart: true,
        preferredPlacement: 'right',
        targetPulse: true
      },
      {
        id: 'workbench-workspace-start',
        title: '新建工作区',
        body: '点「＋」为新任务创建工作区。同一个 Git 项目可以有多个独立的工作目录（worktree），并行开发时，文件改动互不影响。',
        targetSelector:
          '[data-tour-create-workspace], body:not(:has([data-tour-create-workspace])) [data-contextual-tour-target="workspace-create-control"]',
        requiredForStart: true,
        preferredPlacement: 'right',
        targetPulse: true
      },
      {
        id: 'workbench-workspace-resume',
        title: '接着上次的对话',
        body: '有了历史会话后，展开会话就能看到可用的恢复方式，例如「在新聊天中恢复」或「在新终端中恢复」。',
        targetSelector:
          '[data-tour-right-panel] [data-tour-session-history], [data-tour-right-panel]:not(:has([data-tour-session-history]))',
        preferredPlacement: 'left',
        targetPulse: true
      },
      {
        id: 'workbench-workspace-bot',
        title: '创建你的专属 Bot',
        body: '为 Bot 配置身份和工作职责，让它帮你处理日常任务，也可以与团队成员的 Bot 协作。',
        targetSelector: '[data-tour-create-bot]',
        preferredPlacement: 'right',
        targetPulse: true,
        secondaryAction: { kind: 'create-bot', label: '创建 Bot' }
      }
    ]
  },
  {
    id: 'workbench-wall',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-wall-start',
        title: '找到项目',
        body: '按名称搜索，或按本机、远程和项目类型筛选。没有匹配时可清除筛选，空墙可点「添加项目」。',
        targetSelector: '[data-contextual-tour-target="workbench-wall-start"]',
        requiredForStart: true,
        preferredPlacement: 'right'
      },
      {
        id: 'workbench-wall-team',
        title: '在团队设置里连接同事',
        body: '选择 WeLink 群，填入并保存自己的主机地址。点「登记项目」，勾选项目并确认后，群成员就能在本群分区找到它。',
        targetSelector: '[data-workbench-team-settings]'
      },
      {
        id: 'workbench-wall-hosts',
        title: '查看远程主机连接状态',
        body: '在这里管理远程主机。绑定团队后，可按群查看连接状态、刷新团队主机。先连接同事的主机，再从项目卡片进入。',
        targetSelector: '[data-contextual-tour-target="workbench-wall-hosts"] button'
      },
      {
        id: 'workbench-wall-open',
        title: '从卡片进入项目',
        body: '点项目名进入工作区。负责人旁的来源头像会列出项目所在的主机，点可用的主机名就能进入对应副本。',
        targetSelector: '[data-contextual-tour-target="workbench-wall-project"]:not(:disabled)'
      },
      {
        id: 'workbench-wall-share',
        title: '把个人项目改为团队项目',
        body: '打开「项目设置与项目信息」，将「项目类型」改为「团队项目」。已连接此主机的成员可按权限查看。要让群成员在本群分区找到它，还需去「团队设置」登记。',
        targetSelector: '[data-contextual-tour-target="workbench-wall-share"]:not(:disabled)'
      },
      {
        id: 'workbench-wall-overview',
        title: '查看方向和排期',
        body: '点卡片上的「项目总览」，查看名片和里程碑。',
        targetSelector: '[data-contextual-tour-target="workbench-wall-overview"]:not(:disabled)'
      }
    ]
  },
  {
    id: 'workbench-overview',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-overview-card',
        title: '查看项目名片',
        body: '展开名片查看想做什么、愿景和负责人。还没有项目时，点「添加项目」。',
        targetSelector:
          '[data-contextual-tour-target="workbench-overview-card"], [data-contextual-tour-target="workbench-overview-add"]',
        requiredForStart: true,
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-overview-edit',
        title: '编辑项目信息',
        body: '点编辑更新名片，核对后保存或提交评审。里程碑安排阶段成果，记分牌查看实际指标。',
        targetSelector: '[data-contextual-tour-target="workbench-overview-edit"]'
      }
    ]
  },
  {
    id: 'workbench-scoreboard',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-scoreboard-read',
        title: '怎么看指标',
        body: '有场景页签时，选一个场景看结果和引领指标。悬停走势柱看周编号和读数，完成线来自版本计划。',
        targetSelector: '[data-contextual-tour-target="workbench-scoreboard-title"]',
        requiredForStart: true,
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-scoreboard-refresh',
        title: '什么时候刷新',
        body: '需要重新采集时点「刷新」。失败时可查看详情。同步已合入的指标配置用页头「更新代码」。',
        targetSelector: '[data-contextual-tour-target="workbench-scoreboard-refresh"]',
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-scoreboard-setup',
        title: '从哪里配置指标',
        body: '按需点「配置指标」，在新会话里核对口径和历史来源。没有读数时，可以先看版本、任务或计划。',
        targetSelector: '[data-contextual-tour-target="workbench-scoreboard-setup"]',
        preferredPlacement: 'bottom'
      }
    ]
  },
  {
    id: 'workbench-milestones',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-milestones-start',
        title: '添加与编排',
        body: '点「规划里程碑」开始。编辑时用旗帜添加成果，用加号添加特性。',
        targetSelector: '[data-contextual-tour-target~="milestone-start"]',
        requiredForStart: true,
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-milestones-schedule',
        title: '调整时间',
        body: '拖动条身移动排期，拖两端调整日期。开始编辑后即可操作。',
        targetSelector: '[data-contextual-tour-target="milestone-schedule"]'
      },
      {
        id: 'workbench-milestones-submit',
        title: '提交评审',
        body: '编辑自动保存到项目材料工作树。核对改动并提交评审；里程碑标题旁的「更新代码」可同步该工作树。',
        targetSelector: '[data-contextual-tour-target~="milestone-submit"]'
      }
    ]
  },
  {
    id: 'workbench-plan',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-plan-start',
        title: '开始或继续计划',
        body: '点「开始计划」打开会话。已有材料时，点「本版目标」查看验收标准和「拆解 Issue」。',
        targetSelector:
          '[data-contextual-tour-target="workbench-plan-start"], [data-contextual-tour-target="workbench-plan-goals"]',
        requiredForStart: true,
        preferredPlacement: 'bottom',
        targetPulse: true
      },
      {
        id: 'workbench-plan-annotations',
        title: '给计划留下评审意见',
        body: '先展开要评审的目标，再打开「批注模式」。点验收标准等对象添加批注，可从批注窗发给计划助手。',
        targetSelector: '[data-contextual-tour-target="workbench-plan-annotations"]',
        preferredPlacement: 'bottom',
        targetPulse: true
      },
      {
        id: 'workbench-plan-archive',
        title: '评审后归档',
        body: '在计划会话中发起归档。评审与合入进度可从「归档 PR」查看。',
        targetSelector: '[data-contextual-tour-target="workbench-plan-archive"]',
        preferredPlacement: 'bottom',
        targetPulse: true
      }
    ]
  },
  {
    id: 'workbench-acceptance',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-acceptance-prepare',
        title: '准备本版验收',
        body: '点「开始验收」打开助手会话。没有可读的固定计划时，核对本版计划已提交，再点「更新代码」。材料就绪后，在「验收准备」聚合或打开证据报告。',
        targetSelector:
          '[data-contextual-tour-target="workbench-acceptance-start"], [data-contextual-tour-target="workbench-acceptance-prepare"]',
        requiredForStart: true,
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-acceptance-showcase',
        title: '对照验收标准给出结论',
        body: '在 Showcase 展开目标，对照固定计划与交付证据。由你选择目标结论，证据不足可保留「未判定」。',
        targetSelector: '[data-contextual-tour-target="workbench-acceptance-showcase"]',
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-acceptance-minutes',
        title: '留下共识与遗留',
        body: '在「会议纪要」记录决定、补验安排或跟进 Issue。核对全文后点「标记人工确认」。',
        targetSelector: '[data-contextual-tour-target="workbench-acceptance-minutes"]',
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-acceptance-archive',
        title: '提交并核对归档',
        body: '点「发起归档」把请求交给验收助手。由人评审合入，再用「更新代码」读回材料。',
        targetSelector: '[data-contextual-tour-target="workbench-acceptance-archive"]',
        preferredPlacement: 'bottom'
      }
    ]
  },
  {
    id: 'workbench-version-overview',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-version-overview-progress',
        title: '核对本版的材料与归档',
        body: '计划和验收分别显示材料阶段。已有归档记录时，可查 PR／MR 状态、来源链接和合入时间。',
        targetSelector: '[data-contextual-tour-target="workbench-version-overview-progress"]',
        requiredForStart: true,
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-version-overview-decision',
        title: '查看目标的人工结论',
        body: '目标旁显示人的验收结论。点击可返回本版验收核对详情。任务数量和归档状态各自读回。',
        targetSelector: '[data-contextual-tour-target="workbench-version-overview-decision"]',
        preferredPlacement: 'bottom'
      },
      {
        id: 'workbench-version-overview-refresh',
        title: '重读当前来源',
        body: '点「刷新来源」重新读取这个项目的材料与任务。若本机未同步该版本，先更新项目代码。',
        targetSelector: '[data-contextual-tour-target="workbench-version-overview-refresh"]',
        preferredPlacement: 'bottom'
      }
    ]
  },
  {
    id: 'workbench-source-control',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-source-control-review',
        title: '找要检视的文件',
        body: '可以按文件名查找改动。列表为空时，先从编辑器保存文件，或清除当前筛选。',
        targetSelector: '[data-contextual-tour-target="workbench-source-control-filter"]',
        requiredForStart: true,
        preferredPlacement: 'left'
      },
      {
        id: 'workbench-source-control-diff',
        title: '打开文件差异',
        body: '点文件查看改动。按项目要求完成验证后，再暂存、提交和准备 PR。',
        targetSelector: '[data-testid="source-control-entry"]',
        preferredPlacement: 'left'
      }
    ]
  },
  {
    id: 'workbench-versions',
    markSeenOn: 'dismiss',
    steps: [
      {
        id: 'workbench-versions-start',
        title: '找到这版的工作区',
        body: '展开已有版本，或用加号新建。只有里程碑排期时，用同一版本名新建。',
        targetSelector: '[data-contextual-tour-target="workbench-versions-start"]',
        requiredForStart: true,
        preferredPlacement: 'right'
      },
      {
        id: 'workbench-versions-plan',
        title: '继续计划与会话',
        body: '点「计划」回到本版材料，展开计划行可找回原生会话。',
        targetSelector: '[data-contextual-tour-target="workbench-versions-plan"]'
      }
    ]
  }
] as const satisfies readonly ContextualTour[]
