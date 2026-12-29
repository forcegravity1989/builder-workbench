// 历史索引与已核实修改点，字段及回填规则见同目录 README.md。
globalThis.monicaOrcaBaseline = 'v1.4.310'
globalThis.monicaBehaviorDisplay = JSON.parse(String.raw`
{
  "M009": {
    "feature": "初始设置",
    "intent": "现在先进入工作台，准备好后还能从帮助回来完成设置。",
    "changes": {
      "skip": {
        "label": "确认退出初始设置",
        "type": "Orca 原生改造",
        "origin": "首次启动的退出确认明确告知稍后还能继续设置。",
        "expected": "按 Esc 先询问是否退出，并说明设置会保留、可从帮助重开。确认后进入工作台，重启不再自动弹出向导。",
        "source": "aafdd9cf6d9",
        "owner": "Monica",
        "exit": "原生退出提示准确说明重开方式，确认退出后重启不重复打扰。"
      },
      "replay": {
        "label": "从帮助的入门清单重开向导",
        "type": "Orca 原生改造",
        "origin": "在 Monica 的帮助菜单中保留初始设置入口，方便跳过后再回来。",
        "expected": "从帮助打开 Monica 入门，点初始设置后回到选择智能体使用方式的第一步。",
        "source": "610",
        "owner": "Monica",
        "exit": "原生帮助支持从 Monica 入门清单重新打开向导，无需额外挂载。"
      }
    }
  },
  "M014": {
    "feature": "工作台外观",
    "intent": "浅色时能直接选象牙主题，夜间切深色时工作台一起变暗。",
    "changes": {
      "ivory": {
        "label": "在浅色主题里选择象牙",
        "type": "Orca 原生改造",
        "origin": "将 Claude Warm（象牙）随应用提供，免去手动安装。",
        "expected": "在浅色主题列表可直接选用象牙，背景变为象牙色，重启后保留选择。",
        "source": "923",
        "owner": "Monica",
        "exit": "原生内置相同配色并兼容已有的主题选择。"
      },
      "dark": {
        "label": "切到深色时工作台一起变暗",
        "type": "Monica 功能扩展",
        "origin": "移除工作台强制浅色的限制，让自有页面的背景和卡片颜色跟随深浅模式。",
        "expected": "切到深色后工作台背景和卡片变暗，重启仍为深色，切回浅色后恢复所选配色。",
        "source": "467",
        "owner": "Monica",
        "exit": "原生主题能直接驱动工作台自有页面的背景与卡片，不再需要额外适配。"
      }
    }
  },
  "M015": {
    "feature": "全局帮助与设置",
    "intent": "展开或收起工作区列表后，仍从同一处反馈问题、管理分享链接。",
    "changes": {
      "utilities": {
        "label": "在左侧导航找到唯一的帮助和设置",
        "type": "Orca 原生改造",
        "origin": "把原生工具区放到 Monica 全局导航底部，去掉项目导航里重复的帮助和设置。",
        "expected": "应用栏开启时，展开或收起工作区列表，左侧导航底部各有一个可用的帮助和设置按钮，项目列表没有副本。",
        "source": "f0bc018",
        "owner": "Monica",
        "exit": "原生导航可承载 Monica 的全局入口，工作区列表展开和收起时两项都保持唯一且可用。"
      },
      "feedback": {
        "label": "从帮助打开反馈",
        "type": "Orca 原生改造",
        "origin": "在 Monica 精简的原生帮助菜单里保留反馈，关闭菜单后用户仍可填写表单。",
        "expected": "点击「发送反馈」后输入框可编辑，发送按钮可见，取消后回到工作区。",
        "source": "811",
        "owner": "Monica",
        "exit": "原生帮助菜单符合 Monica 的入口取舍，菜单关闭后反馈表单仍可填写和取消。"
      },
      "sharedLinks": {
        "label": "从设置进入分享链接",
        "type": "Orca 原生改造",
        "origin": "独立应用栏挂载原生设置入口，通过分享链接页核对入口确实可达。",
        "expected": "从左侧设置进入「分享链接」，以已发布链接标题和 Bots、技能分区确认到达。",
        "source": "811",
        "owner": "Monica",
        "exit": "原生导航同样能从主窗口直接打开设置，并能进入已发布链接管理页。"
      }
    }
  },
  "M036": {
    "feature": "应用栏和工作区列表",
    "intent": "切换导航位置后，我仍能找到项目、版本和常用工具。",
    "changes": {
      "upgrade": {
        "label": "升级后从左侧起步",
        "type": "Orca 原生改造",
        "origin": "已发布版本将全局导航放在左侧，旧配置可能留有关闭值。",
        "expected": "新配置和首次迁移时两个开关都打开。此后按用户选择恢复，关闭应用栏会同时关闭活动中心，单独关闭活动中心保留左侧导航。",
        "source": "1276",
        "owner": "Monica",
        "exit": "不再支持未迁移配置且原生能保留后续选择。",
        "conditions": {
          "missing": "旧档缺少开关",
          "off": "旧档两个开关都关闭",
          "activity": "旧档只关闭活动中心",
          "rail": "旧档只关闭应用栏",
          "both": "旧档双开",
          "saveRail": "迁移后关闭应用栏并重启",
          "saveActivity": "迁移后只关闭活动中心并重启",
          "fresh": "首次使用新配置，核对左侧导航和活动中心"
        },
        "dependencies": {
          "workbenchLeftNavigationMigrated": "加载配置时据此判断是否已经完成一次迁移。"
        }
      },
      "layout": {
        "label": "切换主窗口的导航位置",
        "type": "Orca 原生改造",
        "origin": "项目墙和版本工作区共用一组入口。",
        "expected": "开启时独立栏在列表左边。关闭后活动中心同时关闭，独立栏让出空间，项目墙和版本工作区移至列表底部，设置、帮助和主机状态仍可使用。",
        "source": "1203",
        "owner": "Monica",
        "exit": "原生两种布局都能承载 Monica 导航。",
        "conditions": {
          "rail": "主窗口开启应用栏，查看项目墙和版本工作区入口",
          "footer": "主窗口关闭应用栏，查看项目墙和版本工作区入口",
          "tools": "在两种布局中打开设置、帮助和主机状态",
          "empty": "没有可用主机时打开项目墙和设置",
          "disable": "在设置中关闭应用栏，核对活动中心同时关闭"
        }
      },
      "windows": {
        "label": "在其他窗口找回导航",
        "type": "Orca 原生改造",
        "origin": "各窗口有不同的可见范围。",
        "expected": "独立项目窗和 Bot 窗随开关切换位置，各自只列本窗范围。单工作区和独立标签窗不挂全局导航。",
        "source": "1203",
        "owner": "Monica",
        "exit": "窗口原生导航具备相同范围限制。",
        "conditions": {
          "project": "独立项目窗",
          "bot": "Bot 窗",
          "workspace": "单工作区窗",
          "tab": "独立标签窗"
        }
      },
      "icons": {
        "label": "辨认左侧图标",
        "type": "Orca 原生改造",
        "origin": "图标需对齐左上标志并能辨认用途。",
        "expected": "点击区为 40 × 40 像素，内置图标为 18 像素，与窗口标志同轴。悬停或键盘聚焦时出现提示。",
        "source": "1203",
        "owner": "Monica",
        "exit": "原生图标尺寸、对齐和提示一致。",
        "conditions": {
          "size": "对照标志测量图标和点击区",
          "hover": "悬停",
          "focus": "用键盘移入焦点"
        }
      },
      "overflow": {
        "label": "找回窄底栏里的入口",
        "type": "Orca 原生改造",
        "origin": "窄侧栏装不下全部图标。",
        "expected": "底栏不换行，右侧工具不动，左段可滚到原来被遮住的图标。",
        "source": "1203",
        "owner": "Monica",
        "exit": "原生底栏可用鼠标和键盘访问溢出的入口。",
        "conditions": {
          "edge": "悬停渐隐边缘",
          "tab": "连续按 Tab"
        }
      },
      "pages": {
        "label": "在全局页切换工作区侧栏",
        "type": "Orca 原生改造",
        "origin": "全局页和工作区共用标题栏。",
        "expected": "应用栏开启时全局页隐藏列表，切换侧栏回到版本工作区并展开列表。关闭时在当前页收放列表。设置页始终不显示列表。",
        "source": "1203",
        "owner": "Monica",
        "exit": "各全局页和设置页都能复用原生侧栏命令和显示规则。",
        "conditions": {
          "wallRail": "开启应用栏后查看项目墙",
          "wallFooter": "关闭应用栏后查看项目墙",
          "overviewRail": "开启应用栏后查看项目总览",
          "overviewFooter": "关闭应用栏后查看项目总览",
          "tasksRail": "开启应用栏后查看全部任务",
          "tasksFooter": "关闭应用栏后查看全部任务",
          "automationRail": "开启应用栏后查看自动化",
          "automationFooter": "关闭应用栏后查看自动化",
          "knowledgeRail": "开启应用栏后查看知识库",
          "knowledgeFooter": "关闭应用栏后查看知识库",
          "settingsRail": "开启应用栏后查看设置",
          "settingsFooter": "关闭应用栏后查看设置"
        }
      },
      "frame": {
        "label": "恢复页面和栏间边界",
        "type": "Orca 原生改造",
        "origin": "全局页会临时隐藏列表，历史和标题栏仍要跟随实际页面。",
        "expected": "前进和返回恢复来源及页面，按钮位置随侧栏状态变化。独立栏贴内容时只留内容左边框，列表展开时有分隔。工作区板快捷键在应用栏开启时从全局页回工作区，宽屏仅给原生会话或终端可见的右侧栏留位。",
        "source": "1203",
        "owner": "Monica",
        "exit": "原生历史、边框和看板能识别全部 Monica 页面。",
        "conditions": {
          "history": "从工作区进入全局页再返回和前进",
          "global": "全局页检查相邻边框",
          "workspace": "收放版本工作区列表",
          "board": "在全局页用工作区板快捷键",
          "right": "宽屏切换右侧栏及内容类型"
        }
      },
      "sections": {
        "label": "在窄栏找版本和项目",
        "type": "Orca 原生改造",
        "origin": "版本目录与原生分组共用滚动列表。",
        "expected": "已固定在版本之前，普通项目在版本之后。Bots 默认在项目区前，可拖动换位。长名称裁切且不挡操作，折叠后仍可展开。",
        "source": "785",
        "owner": "Monica",
        "exit": "原生列表能保留相同的插入顺序、换位与窄栏操作。",
        "conditions": {
          "order": "同时有已固定、版本和普通项目",
          "bots": "拖动 Bots 改变分区顺序",
          "narrow": "窄栏展开和折叠长名称项目"
        }
      },
      "settings": {
        "label": "打开项目设置的通用行",
        "type": "Orca 原生改造",
        "origin": "应用栏占位变化会挪动项目设置。",
        "expected": "同宽同缩放下，通用行的位置和行内间距与 v1.5.1 相同。",
        "source": "1277",
        "owner": "Monica",
        "exit": "原生设置布局可保持原有对齐。",
        "conditions": {
          "rail": "开应用栏",
          "footer": "关应用栏"
        }
      }
    }
  },
  "M037": {
    "feature": "工作区选项",
    "intent": "即使筛选后列表为空，也能找到设置并恢复工作区。",
    "changes": {
      "header": {
        "label": "从空列表打开工作区选项",
        "type": "Orca 原生改造",
        "origin": "将菜单移回列顶，避免入口随无分组的列表段头一起消失。",
        "expected": "按项目分组且没有匹配项时仍能打开菜单。切换为无分组并清除筛选后，工作区恢复且入口只有一个。",
        "source": "779",
        "owner": "Monica",
        "exit": "原生菜单在各分组和空列表中都可用，恢复数据后没有重复入口。"
      },
      "visible": {
        "label": "鼠标移开后仍能找到选项",
        "type": "Orca 同步回归修复",
        "origin": "同步后恢复常显，避免只有鼠标经过侧栏才出现操作。",
        "expected": "在工作区列表中，移出鼠标且焦点离开后，不靠引导提示也能看见选项按钮。",
        "source": "7733879886d",
        "owner": "Monica",
        "exit": "原生侧栏在无悬停和无焦点时也能看到入口。"
      },
      "access": {
        "label": "从其他分组恢复空列表",
        "type": "Orca 原生改造",
        "origin": "列顶入口不能依赖有工作树的分组标题。",
        "expected": "空列表时只有一个列顶入口，可用 Tab 聚焦、打开菜单并恢复工作区。恢复后可在同一入口应用排序、卡片样式和主机范围。",
        "source": "779",
        "owner": "Monica",
        "exit": "所有分组的原生入口都常驻且可从键盘操作。",
        "conditions": {
          "project": "项目分组用键盘打开",
          "status": "工作区状态分组",
          "review": "评审状态分组",
          "sort": "更换排序",
          "card": "更换卡片样式",
          "host": "切换主机范围"
        }
      }
    }
  },
  "M038": {
    "feature": "工作区与活动的项目范围",
    "intent": "我想选一次项目就看到它在不同主机上的工作，筛小范围后只在当前列表中切换。",
    "changes": {
      "scope": {
        "label": "同仓只选一次",
        "type": "Orca 原生改造",
        "origin": "同一项目在两台主机各有一条记录。",
        "expected": "同仓只出现一个选项，选中计一个项目，结果含两台主机的相应记录。限制到一台主机后只显示该机的匹配结果，恢复范围后两端重新出现。",
        "source": "1096",
        "owner": "Monica",
        "exit": "原生项目选项在两处都能归并并保留主机范围。",
        "conditions": {
          "workspace": "在工作区选择双机同仓项目",
          "activity": "在活动选择双机同仓项目",
          "host": "工作区只看一台主机",
          "activityHost": "活动只看一台主机"
        },
        "dependencies": {
          "buildSidebarProjectFilterOptions": "合并两处的仓库记录，区分全部可选来源与当前主机范围。"
        }
      },
      "rows": {
        "label": "固定和普通工作区一起筛选",
        "type": "Orca 原生改造",
        "origin": "固定区也需遵守所选项目。",
        "expected": "两区都保留所选项目，隐藏其他项目。清除后各工作区回到原区，固定状态不变。",
        "source": "625",
        "owner": "Monica",
        "exit": "原生筛选在两区都保留匹配的全部来源。",
        "conditions": {
          "pinned": "选择项目后查看已固定区",
          "ordinary": "选择项目后查看普通项目区",
          "clear": "清除项目筛选"
        }
      },
      "folders": {
        "label": "筛选时保留同组文件夹",
        "type": "Orca 原生改造",
        "origin": "文件夹没有自己的仓库记录。",
        "expected": "只显示所选项目组内的文件夹。清除后恢复当前设备和主机范围内的文件夹。",
        "source": "1119",
        "owner": "Monica",
        "exit": "原生文件夹可按所属项目组和设备筛选。",
        "conditions": {
          "group": "选中含文件夹的项目组",
          "unrelated": "另有独立文件夹",
          "restore": "清除项目筛选并保留主机范围"
        }
      },
      "keys": {
        "label": "按屏幕顺序切换工作区",
        "type": "Orca 原生改造",
        "origin": "版本和已固定项改变了屏幕上的顺序。",
        "expected": "焦点离开输入框后，Ctrl 或 ⌘ 加数字 1 至 9 定位当前列表对应次序的工作区，不选中筛掉的项。",
        "source": "1041",
        "owner": "Monica",
        "exit": "原生数字快捷键按包含版本区在内的可见顺序定位。",
        "conditions": {
          "selected": "选定项目后依次切换",
          "clear": "清除筛选后依次切换"
        }
      }
    }
  },
  "M039": {
    "feature": "工作树卡片",
    "intent": "在卡片上直接操作，不必打开右键菜单。悬停或用键盘聚焦时，快捷图标接替时间显示。",
    "changes": {
      "pin": {
        "label": "固定",
        "type": "Orca 原生改造",
        "origin": "复用工作树固定状态，增加卡片快捷入口。",
        "expected": "可移入「已固定」，取消后回到原分组。",
        "source": "656",
        "owner": "Monica",
        "exit": "原生卡片支持快捷固定与取消，往返后所在分组正确。",
        "conditions": {
          "hover": "悬停出现固定，移开恢复时间",
          "focus": "键盘聚焦显示固定",
          "pin": "固定后移入已固定区",
          "unpin": "取消固定后回到原组"
        }
      },
      "sleep": {
        "label": "休眠",
        "type": "Orca 原生改造",
        "origin": "把已有休眠操作放到卡片上，快速释放当前工作树占用的资源。",
        "expected": "只关闭目标树的活动面板，保留工作树和其他树的会话。",
        "source": "656",
        "owner": "Monica",
        "exit": "原生入口可直接休眠，双树终端与 Git 状态复验等效。",
        "conditions": {
          "hover": "悬停出现休眠，移开恢复时间",
          "focus": "键盘聚焦显示休眠",
          "local": "仅关闭目标树的本机终端，另一树终端保留，Git 仍列出目标树，分支和提交不变"
        }
      },
      "delete": {
        "label": "删除",
        "type": "Orca 原生改造",
        "origin": "Orca 需按 Alt 或 Option。Monica 让普通树直接显示删除入口。",
        "expected": "本机普通工作树沿用默认的删除确认设置。主树无入口，改名、删除中或主机不可达时禁止快捷删除。",
        "source": "656",
        "owner": "Monica",
        "exit": "原生入口无需辅助键，确认流程、主树及受限状态保护均等效。",
        "conditions": {
          "hover": "普通树悬停显示删除入口，无需按辅助键",
          "focus": "键盘聚焦显示删除",
          "main": "主工作树不提供删除",
          "rename": "改名时隐藏，取消改名后恢复",
          "pending": "正在删除时不能再次删除",
          "offline": "主机不可达时禁止快捷删除",
          "confirm": "本机默认设置下先确认，取消时保留普通工作树",
          "remove": "本机确认删除普通工作树后，目标消失，其他工作树保留"
        },
        "dependencies": {
          "showDeleteQuickAction": "普通树和受限状态共用可见性判断，需追查主树、改名中、删除中及主机状态。",
          "handleWorkspaceQuickAction": "沿 runWorktreeDelete 核对宿主、工作树实例与确认流程，避免删错同名工作树。"
        }
      },
      "title": {
        "label": "标题",
        "type": "Orca 同步回归修复",
        "origin": "合并后卡片标题曾重复，保留唯一标题和窗口标识。",
        "expected": "默认卡片名称只显示一次，分支信息可独立开关。",
        "source": "1151",
        "owner": "Monica",
        "exit": "去掉本地修复后，分支显示开关两种状态下标题仍唯一。",
        "conditions": {
          "default": "默认卡片各自的名称只出现一次",
          "branchOn": "显示分支后标题仍唯一",
          "branchOff": "关闭分支后标题仍唯一"
        }
      }
    }
  },
  "M040": {
    "feature": "定位当前工作区",
    "intent": "不记得正在用的工作树收在哪里时，一键找回它。",
    "changes": {
      "version": {
        "label": "展开版本目录找到当前工作树",
        "type": "Orca 原生改造",
        "origin": "版本绑定后，未固定的工作树已经离开普通项目列表，需要把定位操作引到版本目录。",
        "expected": "显示版本目录时，自动展开折叠的上级和版本，滚动到当前工作树并短暂高亮。",
        "source": "777",
        "owner": "Monica",
        "exit": "原生定位能识别版本目录层级，并展开、滚动和指明正确工作树。"
      },
      "pinned": {
        "label": "优先在已固定区定位",
        "type": "Orca 原生改造",
        "origin": "同一工作树可在多个分组出现，固定后按用户选择的位置查找。",
        "expected": "已固定区折叠时自动展开，在已固定区高亮目标，不展开原本折叠的版本。",
        "source": "777",
        "owner": "Monica",
        "exit": "原生定位在允许分组重复显示时仍优先命中固定行。"
      },
      "hidden": {
        "label": "显示隐藏的版本工作树前先询问",
        "type": "Orca 原生改造",
        "origin": "关闭版本目录后，已绑定的普通工作树不再散落回项目列表，定位时需要用户确认重新显示。",
        "expected": "取消后保留隐藏状态。确认后恢复版本目录，只调整挡住目标的筛选，定位到当前工作树。",
        "source": "1147",
        "owner": "Monica",
        "exit": "原生定位也能先确认再恢复版本目录，并保留无关筛选。",
        "conditions": {
          "cancel": "取消恢复目录",
          "confirm": "同意恢复目录并保留无关筛选"
        }
      },
      "entry": {
        "label": "随导航位置找到显示当前项",
        "type": "Orca 原生改造",
        "origin": "全局导航改变了工作区工具的容器。",
        "expected": "列表展开时只有一个可用入口，随应用栏开关位于独立栏或底部工具区。收起列表后入口隐藏。",
        "source": "1203",
        "owner": "Monica",
        "exit": "Monica 无需再自行挂载定位按钮。",
        "conditions": {
          "rail": "开启应用栏并展开列表",
          "footer": "关闭应用栏并展开列表",
          "closed": "开启应用栏并收起列表"
        }
      },
      "filter": {
        "label": "保留与当前工作区无关的筛选",
        "type": "Orca 原生改造",
        "origin": "当前工作区可能在项目范围之外。",
        "expected": "调整前先询问。取消保留原选择，确认后只放宽有关条件，保留已选项目，定位并高亮当前工作区。",
        "source": "1151",
        "owner": "Monica",
        "exit": "原生定位可在合并项目范围中仅调整冲突项。",
        "conditions": {
          "cancel": "取消扩大项目范围",
          "confirm": "确认扩大项目范围"
        }
      }
    }
  },
  "M041": {
    "feature": "主机分组和版本目录",
    "intent": "我可以把多台主机的工作放在一起，也能隐藏版本目录，在独立项目窗继续访问绑定的工作区。",
    "changes": {
      "merge": {
        "label": "在同一组看不同主机的工作",
        "type": "Orca 原生改造",
        "origin": "默认按状态或项目一起看，必要时再拆开。",
        "expected": "默认开启合并，同状态工作区共用一组。关闭后按主机分段，项目和主机筛选不变。重新合并不漏项。",
        "source": "1037",
        "owner": "Monica",
        "exit": "原生分组可合并、拆分并保留两种筛选。",
        "conditions": {
          "default": "新配置查看合并选项",
          "status": "双机按状态分组",
          "split": "筛选项目后拆分主机",
          "single": "只看一台主机后重新合并"
        }
      },
      "directory": {
        "label": "隐藏目录时保留固定项",
        "type": "Orca 原生改造",
        "origin": "关闭版本区时绑定树不能散落回项目列表。",
        "expected": "未固定的有效绑定工作区与目录一起隐藏，已固定的仍在固定区，普通工作区保持可见。重新开启后绑定项回到目录。",
        "source": "1147",
        "owner": "Monica",
        "exit": "原生能识别绑定关系和已固定项的优先级。",
        "conditions": {
          "bound": "隐藏含未固定计划工作区的版本目录",
          "pinned": "隐藏含已固定计划工作区的版本目录",
          "restore": "从工作区选项重新开启目录"
        },
        "dependencies": {
          "showsWorkbenchVersionDirectory": "菜单显示和列表处理须使用相同的目录偏好。"
        }
      },
      "persist": {
        "label": "重启保持目录选择",
        "type": "Orca 原生改造",
        "origin": "手动隐藏和定位时同意恢复都会改变偏好。",
        "expected": "重新启动后沿用上次的目录状态，绑定项仍按所选方式显示。",
        "source": "1151",
        "owner": "Monica",
        "exit": "原生能持久保存手动和定位时的选择。",
        "conditions": {
          "off": "手动关闭后重启",
          "on": "显示当前项时确认恢复后重启"
        }
      },
      "project": {
        "label": "在独立项目窗找到绑定工作区",
        "type": "Orca 原生改造",
        "origin": "项目窗没有版本目录开关，不能隐藏无从恢复的工作区。",
        "expected": "独立窗只列该项目，普通列表中保留绑定工作区，没有版本目录开关。关窗后主窗仍按原选择隐藏目录。",
        "source": "1151",
        "owner": "Monica",
        "exit": "原生项目窗能隔离目录偏好并保留该项目的绑定项。",
        "conditions": {
          "scope": "主窗隐藏目录后在新窗口打开项目",
          "menu": "在独立窗检查工作区选项",
          "return": "关闭独立窗回到主窗"
        }
      }
    }
  },
  "M042": {
    "feature": "定位前三条以外的版本",
    "intent": "我想切换工作区时看到所属版本，主动查找时直接找到当前工作树。",
    "changes": {
      "more": {
        "label": "展开和收起更多版本",
        "type": "Monica 功能扩展",
        "origin": "长列表会挤走项目区。",
        "expected": "初始只列前三条，显示余下条数。展开后所有版本连续排列，收起按钮位于列表底部。收起后隐藏余下版本，重新展开保留手动折叠选择。",
        "source": "599",
        "owner": "Monica",
        "exit": "取消截断或上游能保留各版展开选择时可撤。",
        "conditions": {
          "preview": "超过三版且当前工作区不在隐藏版本",
          "expand": "从前三条展开更多版本",
          "collapse": "手动折叠第四版后从底部收起并重开"
        }
      },
      "switch": {
        "label": "切换时显示所属版本标题",
        "type": "Monica 功能扩展",
        "origin": "固定区和总览都可以绕过折叠的版本列表进入旧版。",
        "expected": "自动露出更多版本，所属版本标题进入视野，保留该版手动折叠状态。",
        "source": "599",
        "owner": "Monica",
        "exit": "上游切换工作区和总览都能定位隐藏版本且尊重折叠时可撤。",
        "conditions": {
          "pinned": "从另一版切到固定区的第四版工作树",
          "overview": "从总览进入收起的第四版"
        },
        "dependencies": {
          "VersionSidebarPreview": "用当前版本和当前上下文区分切换与手动折叠，主动定位期间让出滚动控制。"
        }
      },
      "locate": {
        "label": "主动定位到工作树",
        "type": "Monica 功能扩展",
        "origin": "只滚到版本标题无法找回折叠目录里的工作树。",
        "expected": "「显示当前项」展开更多、所属版本及子目录，当前未固定工作树进入视野并闪亮，当前工作区不变。",
        "source": "777",
        "owner": "Monica",
        "exit": "原生定位能重复打开截断版本及其子目录并定位具体行时可撤。",
        "conditions": {
          "first": "当前树随第四版一起隐藏",
          "repeat": "对同一棵树重新折叠后再次定位"
        },
        "dependencies": {
          "useVersionTreeWorktreeReveal": "每次请求按工作树身份定位，避免标题滚动抢走具体行的定位。"
        }
      }
    }
  },
  "M044": {
    "feature": "工作树归属与议题写回",
    "intent": "我想把现有工作树放到对应版本下，不重复填写已知信息，改绑失败仍能找到原树。",
    "changes": {
      "choose": {
        "label": "只补未确定的选项",
        "type": "Monica 功能扩展",
        "origin": "工作树已有分支或关联信息，重复选用途或议题可能选错。",
        "expected": "流程树固定计划或验收用途。已有唯一议题时沿用该议题，多条未指定时只从已有议题选择。普通树可选用途，目标树选目标，议题树从目标的计划引用选择。",
        "source": "809",
        "owner": "Monica",
        "exit": "上游能按分支和已有议题区分可选项时可撤。",
        "conditions": {
          "plan": "计划分支",
          "acceptance": "验收分支",
          "linked": "已指定或仅关联一张议题",
          "multiple": "关联多张议题且未指定",
          "manual": "普通树选择目标工作区",
          "issue": "无关联的普通树选择议题工作区"
        },
        "dependencies": {
          "treeBindMode": "先辨认流程分支，再看指定议题和去重后的附件，决定哪些输入框可选。"
        }
      },
      "move": {
        "label": "在版本目录里移动原树",
        "type": "Monica 功能扩展",
        "origin": "工作树没有会话也应能找到，改归属不应复制或删除工作。",
        "expected": "绑定后原树在指定目标中可见。改绑后只出现在新目标，解除后从版本移回项目区。树的文件、父子关系、任务关联和已有会话保留，不因改归属自动开会话。",
        "source": "441",
        "owner": "Monica",
        "exit": "原生工作树具有同等归属和解绑保留规则时可撤。",
        "conditions": {
          "bind": "右键无会话的普通工作树绑定",
          "change": "从版本目标目录更改绑定",
          "remove": "解除无会话树的绑定",
          "child": "只改子树，不改变父树归属",
          "keep": "解除有文件、议题和会话的工作树绑定"
        }
      },
      "write": {
        "label": "议题更新成功后才改归属",
        "type": "Monica 功能扩展",
        "origin": "标签、标题和本机绑定可能分别失败。",
        "expected": "向读回的原仓议题追加所选版本计划标签，保留旧标签和标题正文，更新标题开头的版本和目标。写入失败提示具体步骤，树仍在原版本，新版没有该树。已加标签但标题失败时提示部分成功。",
        "source": "809",
        "owner": "Monica",
        "exit": "停止同步议题或上游能保证失败时保留原绑定并报告部分成功时可撤。",
        "conditions": {
          "github": "GitHub 议题改绑成功",
          "codehub": "CodeHub 议题改绑成功",
          "label": "没有权限追加标签",
          "title": "标签已追加但标题写入失败"
        },
        "dependencies": {
          "writeIssueVersionAssignment": "标签先于标题更新，任一步失败均应阻止保存新绑定。"
        }
      }
    }
  },
  "M045": {
    "feature": "从版本栏创建和重进工作区",
    "intent": "我想在正确的项目下新建版本，回到计划或验收时继续之前的工作。",
    "changes": {
      "create": {
        "label": "按项目筛选新建版本",
        "type": "Monica 功能扩展",
        "origin": "折叠列表或同时筛选多个项目时也要明确版本建在哪里。",
        "expected": "折叠后仍能新建。优先预选筛选内的当前项目，当前项目在范围外时选首个已选项目，无筛选时用当前项目。可改选，提交后仅目标项目新增本版计划和验收树，展开新版本，进入对应计划屏。",
        "source": "996",
        "owner": "Monica",
        "exit": "原生创建入口能按相同筛选和改选规则准备两棵树时可撤。",
        "conditions": {
          "single": "只筛一个项目，折叠版本栏",
          "current": "筛选多个项目且包含当前项目",
          "outside": "筛选多个项目且当前项目在范围外",
          "all": "未筛选项目",
          "change": "提交前改选另一个项目"
        },
        "dependencies": {
          "WorkbenchSidebarNav": "从可见项目和筛选顺序取默认项目，用选中的项目身份打开创建表单。"
        }
      },
      "return": {
        "label": "重进流程工作区",
        "type": "Monica 功能扩展",
        "origin": "计划和验收分别有自己的目录和会话。",
        "expected": "进入后对应业务板和原生终端可用。再次进入同一流程回到原工作树，不多建工作树或会话，分屏与历史仍可用。",
        "source": "441",
        "owner": "Monica",
        "exit": "上游支持按项目、版本及用途恢复业务板和原生会话时可撤。",
        "conditions": {
          "plan": "从版本行重进计划",
          "acceptance": "从版本行重进验收",
          "board": "切换业务板并操作终端",
          "split": "在流程工作区使用分屏",
          "history": "从历史恢复已有会话"
        },
        "dependencies": {
          "navigateVersionWorkflow": "按用途查实际已绑定工作树，缺树时的只读浏览不能作为重进成功。"
        }
      }
    }
  },
  "M048": {
    "feature": "恢复已有版本工作区",
    "intent": "我想接着远端计划或验收继续做，来源不清时先停下来，避免从主干另起一份。",
    "changes": {
      "restore": {
        "label": "从唯一远端恢复",
        "type": "Monica 功能扩展",
        "origin": "本地缺少跟踪记录仍可能有同名远端分支。",
        "expected": "按唯一远端同名分支的实际提交建立本地跟踪分支和工作树，登记在对应版本与用途下，不从主干重建。",
        "source": "547",
        "owner": "Monica",
        "exit": "上游无跟踪记录时也能按唯一远端提交恢复并登记时可撤。",
        "conditions": {
          "plan": "只在远端存在计划分支",
          "acceptance": "只在远端存在验收分支"
        },
        "dependencies": {
          "ensureFixedBranch": "逐个查远端分支，获取后再次比较提交，避免使用旧记录。"
        }
      },
      "stop": {
        "label": "来源不清时停止创建",
        "type": "Monica 功能扩展",
        "origin": "查询失败不能当成远端没有分支，多个候选也不能随意选。",
        "expected": "说明失败原因，失败的用途不新增本地分支或工作树，不从主干另建。另一用途已成功时保留它，重试可补齐。",
        "source": "547",
        "owner": "Monica",
        "exit": "原生创建能识别多来源和读取失败并保留已成功步骤时可撤。",
        "conditions": {
          "many": "多个远端都有同名分支",
          "offline": "有同名候选但另一远端不可读",
          "changed": "查询与获取之间远端提交变动",
          "partial": "计划已成功而验收失败，修正来源后重试"
        }
      },
      "reuse": {
        "label": "改分支名后复用原目录",
        "type": "Monica 功能扩展",
        "origin": "分支名变化不会取消已有版本绑定。",
        "expected": "再次初始化仍使用原目录和原工作树，保留改过的分支名和文件，不新建同用途树。",
        "source": "547",
        "owner": "Monica",
        "exit": "上游能按版本绑定复用改名的工作树时可撤。",
        "conditions": {
          "plan": "已绑定的计划分支改名",
          "acceptance": "已绑定的验收分支改名"
        },
        "dependencies": {
          "createVersionWorkspacePrepareService": "先查真实登记中的版本与用途，命中即复用原树。计划和验收都齐全时版本行不再提供初始化按钮。"
        }
      }
    }
  },
  "M078": {
    "feature": "工作树发送评审",
    "intent": "右键工作树时就能按卡片上的请求发起评审，让同事打开对应的请求。",
    "changes": {
      "cardReview": {
        "label": "按卡片状态发送评审",
        "type": "Monica 功能扩展",
        "origin": "右键菜单直接读取工作树卡片当前显示的 GitHub PR，避免重新查询和旧详情干扰。",
        "expected": "卡片显示开放或草稿 PR 时，每次右键首次显示即可点击，弹窗指向该 PR。无关联、状态未知、已关闭或已合入时置灰并说明原因。",
        "source": "ae65410",
        "owner": "Monica",
        "exit": "原生菜单能按同一张卡片即时选择正确的 PR 并解释不可用原因后，复验旧关联与卡片冲突的情形再移除。"
      },
      "delivery": {
        "label": "打开收到的评审请求",
        "type": "Monica 功能扩展",
        "origin": "Monica 在工作树右键菜单增加发送评审，收件人可直接查看对应请求。",
        "expected": "开放的 CodeHub MR 也可发送。收件人从通知打开对应仓库和编号的请求，无法访问时看到原因。",
        "source": "e3d4452",
        "owner": "Monica",
        "exit": "原生评审通知支持两种来源并能正确定位和提示访问失败后，核对收件端再移除。"
      }
    }
  },
  "M240": {
    "feature": "远程浏览器安全提醒",
    "intent": "使用完全访问主机的浏览器时，了解密码和登录状态可能保留在远程电脑上。",
    "changes": {
      "remoteBrowserNotice": {
        "label": "打开远程浏览器页面时提醒登录风险",
        "type": "Monica 功能扩展",
        "origin": "在远程串流页面旁挂载提醒，沿用主机访问等级。",
        "expected": "完全访问时每个远程新页首次显示时提醒不要保存密码、用完退出账号。确认后切回不重复，本机页面不提示。",
        "source": "a8c0617d81",
        "owner": "Monica",
        "exit": "上游提供等效的逐页提醒时移除。",
        "conditions": {
          "newPage": "在完全访问的主机上依次打开两个新页面，每页各提醒一次",
          "return": "确认后切回原页面不重复提醒",
          "local": "打开本机页面不提醒"
        }
      }
    }
  },
  "M084": {
    "feature": "共享此电脑的配对链接",
    "intent": "我想重新发出同一条有效链接，主机重启后，同事也能用之前收到的团队链接第一次连接。",
    "changes": {
      "copy": {
        "label": "重启后复制原链接",
        "type": "Orca 原生改造",
        "origin": "持有人需要从原授权行再复制一次地址。升级后只保存校验信息会导致重启后无法找回原链接。",
        "expected": "未使用且仍有效的原授权行可以复制，剪贴板内容与首次生成的地址完全一致，授权数量、编号和创建时间不变。",
        "source": "772",
        "owner": "Monica",
        "exit": "上游能安全保管并从原授权行找回同一地址，且不额外授权时，可移除本地找回逻辑。",
        "dependencies": {
          "protectWorkbenchRuntimeLinkToken": "依靠系统密钥库保存原令牌，模拟密钥库不能验证这条路径。",
          "getRuntimeAccessLinkUrl": "从所选授权行取回地址。重启后仍需用系统密钥库解开原令牌。"
        }
      },
      "invalid": {
        "label": "不再提供已失效的链接",
        "type": "Orca 同步回归修复",
        "origin": "升级后再次复制仍须服从授权状态，不能从旧记录找回失效地址。",
        "expected": "重启后无法从原行复制，按原授权编号也取不到地址。",
        "source": "1117",
        "owner": "Monica",
        "exit": "上游找回链接时也会拦住已撤销和已到期的地址，才可撤掉本地检查。",
        "conditions": {
          "revoked": "持有人撤销后重启",
          "expired": "普通链接无人使用，到期后重启"
        },
        "dependencies": {
          "isWorkbenchRuntimeLink": "取回受保护的地址前再次检查有效期和授权类型。"
        }
      },
      "first": {
        "label": "重启后允许同事第一次连接",
        "type": "Orca 原生改造",
        "origin": "团队只读长期链接发布后可能一直无人连接，原生启动时只为已有连接记录的设备开放网络访问。",
        "expected": "主机在首次使用前重启，同事无需新链接就能从另一台电脑连入原主机，初始权限为只读。",
        "source": "1321",
        "owner": "Monica",
        "exit": "上游也能仅凭有效的团队长期网络链接恢复首次访问，且不为本地链接开放网络时，可撤掉启动适配。",
        "dependencies": {
          "resolveInitialWebSocketBindHost": "其他已经连过的网络设备也会让主机接受外部连接，不能拿它们已经开启的监听证明首次访问。"
        }
      },
      "local": {
        "label": "本地链接不开放网络访问",
        "type": "Orca 原生改造",
        "origin": "为团队长期链接恢复网络访问时，单机使用的链接仍须留在本机。",
        "expected": "只有本地链接时，重启后本机能访问配对服务，服务只监听本机回环地址。",
        "source": "1321",
        "owner": "Monica",
        "exit": "原生能同时守住团队长期链接首次连接和本地链接不对外开放的边界。",
        "dependencies": {
          "resolveInitialWebSocketBindHost": "新进程按原授权选择监听范围。验收前排除测试专用的默认对外开放和固定地址，核对实际监听及原配对端口能否从本机连接。"
        }
      }
    }
  },
  "M085": {
    "feature": "配对主机的连接和恢复",
    "intent": "网络恢复后能继续用原工作区。主动断开的主机要等我再次连接，填错新地址也不会覆盖旧主机。",
    "changes": {
      "startup": {
        "label": "Windows 重开时可以操作",
        "type": "Orca 原生缺陷修复",
        "origin": "旧版启动时同步执行权限命令可能卡住界面。现版已采用 Windows 原生文件权限处理。",
        "expected": "启动后打开设置、切换页面能看到相应内容，主窗口不会因等待权限命令失去响应。",
        "source": "503",
        "owner": "Orca",
        "exit": "上游启动路径不再同步等待外部权限命令且已验证可操作后，可由人确认撤销专项看护。"
      },
      "recover": {
        "label": "断网后回到原工作区",
        "type": "Orca 原生缺陷修复",
        "origin": "沿用 Orca 的连接和订阅恢复，不能把意外掉线记成用户主动断开。",
        "expected": "网络恢复后无需重新配对，原主机和工作区能读到掉线期间的新内容，不出现重复主机。",
        "source": "592",
        "owner": "Orca",
        "exit": "确认原生恢复和工作区读回均有持续覆盖后，可撤掉重复看护。"
      },
      "repair": {
        "label": "拒绝错误的重新配对地址",
        "type": "Orca 原生缺陷修复",
        "origin": "沿用原生重新配对，先连通并核对主机身份，再更新原记录。",
        "expected": "重新配对失败，原记录未被换掉，恢复原网络后仍可连接原主机。",
        "source": "592",
        "owner": "Orca",
        "exit": "上游持续验证两类失败都保留旧记录时，可撤掉重复看护。",
        "conditions": {
          "offline": "同一主机的新链接当前不可达",
          "other": "新链接指向另一台可访问的主机"
        },
        "dependencies": {
          "verifyAndRepairRuntimeEnvironmentFromPairingCode": "依据主机长期公钥核对身份，不能把重启后变化的运行编号当作另一台电脑。"
        }
      },
      "hold": {
        "label": "记住主动断开的主机",
        "type": "Orca 原生改造",
        "origin": "原生配对主机只在当次使用期间记住断开。Monica 下次打开时也遵守这一选择。",
        "expected": "用户再次连接前保持断开，启动期间也没有短暂连上。",
        "source": "718",
        "owner": "Monica",
        "exit": "上游也在首次连接前恢复配对主机的断开选择，并覆盖桌面和网页后，可撤掉本地保存逻辑。",
        "conditions": {
          "desktop": "桌面应用完整重启",
          "web": "同一浏览器配置重新加载页面"
        },
        "dependencies": {
          "hydrateRuntimeEnvironmentManualDisconnects": "桌面首次检查连接前要先读取用户上次的选择。",
          "web-preload-api.ts": "网页版另从同一浏览器保存的主机记录判断能否自动连接。"
        }
      },
      "resume": {
        "label": "恢复启动时自动连接",
        "type": "Orca 原生改造",
        "origin": "主动连接或成功重新配对后应解除保持断开的选择，旧配置没有这项选择时仍沿用原行为。",
        "expected": "重开后能自动连回原主机，无需再次点连接。",
        "source": "718",
        "owner": "Monica",
        "exit": "上游能正确处理两种恢复动作和未保存断开选择的旧记录后，可撤掉本地适配。",
        "conditions": {
          "connect": "手动断开后再点连接",
          "repair": "手动断开后用原主机的新链接重新配对",
          "legacy": "旧版已配对记录从未保存过断开选择"
        },
        "dependencies": {
          "setEnvironmentReconnectOnLaunch": "手动断开保存关闭选择，主动连接后须清除，旧记录没有该项时仍允许重连。"
        }
      }
    }
  },
  "M086": {
    "feature": "修改项目墙绑定的团队",
    "intent": "我想改正绑错的群，先看清会丢掉哪些编辑，保留其他团队、原项目和已经连上的主机。",
    "changes": {
      "choose": {
        "label": "分辨同名群",
        "type": "Monica 独立新增",
        "origin": "按 WeLink 群名称选群，避免手工填写群号和群空间编号时选错。",
        "expected": "同名候选能用群主和人数区分，修改时一次只能选一个群。",
        "source": "823",
        "owner": "Monica",
        "exit": "不再支持按群修改团队，或替代入口也能区分同名群并只选一个时，可撤掉旧入口看护。"
      },
      "warn": {
        "label": "修改前提醒会丢弃草稿",
        "type": "Monica 独立新增",
        "origin": "修改团队会替换当前编辑的目录，用户要先知道未保存内容会丢失。",
        "expected": "有未保存修改时，确认修改前显示丢弃提醒。",
        "source": "795",
        "owner": "Monica",
        "exit": "切换能另存并恢复原草稿，或不再提供修改团队时，可重审提醒。"
      },
      "keep": {
        "label": "未换成时保留原团队和草稿",
        "type": "Monica 独立新增",
        "origin": "在新群读取成功前保留原绑定和编辑内容。",
        "expected": "回到原团队详情仍能看到未保存的内容，本机绑定和原群空间目录未改变。",
        "source": "795",
        "owner": "Monica",
        "exit": "替代流程能在取消和读取失败时保留原绑定、草稿与群目录后，可移除这套保护。",
        "conditions": {
          "cancel": "确认修改前取消",
          "failed": "确认修改后新群目录读取失败",
          "duplicate": "候选群已绑定到另一个团队"
        },
        "dependencies": {
          "isTeamBound": "同一群已绑定到其他团队时，要在替换前拦住。",
          "fetchAndPersistTeamDirectory": "先读取目标目录，成功后才保存绑定。"
        }
      },
      "replace": {
        "label": "只替换选中的团队",
        "type": "Monica 独立新增",
        "origin": "本机可绑定多个群，修改其中一条不能改写其他群或删除原群的项目。",
        "expected": "打开新群详情，显示新群成员和项目，旧草稿没有带入。重开后仅选中项被替换，其他群、原云端目录和项目登记不变，已有主机连接可用。",
        "source": "1119",
        "owner": "Monica",
        "exit": "如果不再允许多群绑定，或替代流程能保持其他群和原有连接，可重审这两条保存路径。",
        "conditions": {
          "primary": "修改最先绑定的主团队",
          "additional": "修改后来添加的另一团队"
        },
        "dependencies": {
          "rememberTeamBinding": "主团队使用独立保存入口。",
          "rememberAdditionalTeamBinding": "修改附加团队时必须按原团队替换，不能追加或改写主团队。"
        }
      }
    }
  },
  "M087": {
    "feature": "团队设置中的群目录保存",
    "intent": "我想保存自己的改动，保留同事刚写入的内容。遇到冲突时能看见草稿和最新记录。",
    "changes": {
      "merge": {
        "label": "保存不冲突的修改",
        "type": "Monica 独立新增",
        "origin": "两人打开同一份目录后，直接上传整份旧稿会丢掉先保存的内容。",
        "expected": "保存前重读同一群的目录，只合入本人改动的主机地址或所选项目，保留其他成员和未选项目的最新记录。",
        "source": "445420ca758",
        "owner": "Monica",
        "exit": "群目录停止多人写入，或替代方案能同样合并独立修改。",
        "conditions": {
          "host": "两人分别改自己的地址，文件身份不变",
          "project": "同事先保存地址，我再登记项目"
        },
        "dependencies": {
          "mergeTeamDirectory": "比较打开时的内容、当前草稿与刚下载的目录。"
        }
      },
      "conflict": {
        "label": "拒绝用旧稿覆盖新版",
        "type": "Monica 独立新增",
        "origin": "相同记录被改过或整个文件已替换时，不能直接重放之前的保存。",
        "expected": "提示核对，保留当前草稿。用原草稿重试仍不能覆盖新版，关闭后重开可读到新版。",
        "source": "445420ca758",
        "owner": "Monica",
        "exit": "同一记录冲突、文件替换与重试都由等效写入保护接管。",
        "conditions": {
          "target": "同一成员在两台电脑把同一地址改成不同值",
          "file": "打开后群目录被替换为另一份文件",
          "retry": "保留旧草稿点重试，再关窗重开"
        },
        "dependencies": {
          "saveAttempt": "上传前复查文件身份和内容。最后一次检查到上传之间没有原子写入保障。"
        }
      },
      "verify": {
        "label": "核对上传是否成功",
        "type": "Monica 独立新增",
        "origin": "限流允许重试，上传回执丢失却可能已经写入。",
        "expected": "明确被限流后重新读取并合并。保存后核对远端文件，缺摘要就下载比对。无法确认时保留草稿并提示刷新，不自动重复上传。",
        "source": "c878e00f24c",
        "owner": "Monica",
        "exit": "替代服务能安全重试明确被拒的写入并核实实际保存结果。",
        "conditions": {
          "limit": "限流后同事先保存另一项",
          "download": "远端未给出摘要，下载比对一致",
          "unconfirmed": "上传后读回无法确认"
        }
      }
    }
  },
  "M088": {
    "feature": "从团队发现远程主机",
    "intent": "我想找到同事在不同群发布的电脑，保留自己的命名和连接方式，等需要时再连接。",
    "changes": {
      "discover": {
        "label": "从群目录发现同事的电脑",
        "type": "Monica 功能扩展",
        "origin": "同一台电脑可在多个群发布，同一位同事也能有多台电脑。",
        "expected": "同一设备在「全部」只列一次，在各登记群可找到。同一人的不同设备分行，本机不列为同伴，新发现的电脑默认未连接。",
        "source": "1119",
        "owner": "Monica",
        "exit": "原生支持多群发现，能按设备合并、排除本机并尊重连接选择。",
        "conditions": {
          "same": "两个群发布同一台电脑",
          "second": "另一群换为同一人的另一台电脑",
          "self": "群里还登记了本机",
          "offline": "启动同步和打开浮窗都不连接新设备"
        },
        "dependencies": {
          "syncTeamHosts": "跨群保留成员的其他设备，不能只按成员标识替换。"
        }
      },
      "groups": {
        "label": "切群查看并恢复刷新",
        "type": "Monica 功能扩展",
        "origin": "单群列表会遗漏其他团队的设备，刷新失败也不应清空原列表。",
        "expected": "打开时先显示缓存并刷新。切群保留搜索词，个人主机可单独查看。失败群标明未更新并保留缓存和连接，其余群正常更新，可手动重试。",
        "source": "1320",
        "owner": "Monica",
        "exit": "原生浮窗能按多群和个人筛选，并独立恢复读取失败的群。",
        "conditions": {
          "cache": "再次打开浮窗，刷新中仍能搜索并切群",
          "partial": "一群不可读，另一群新增设备",
          "retry": "恢复后点右上角刷新图标"
        },
        "dependencies": {
          "refreshHostGroups": "首次打开与手动重试共用刷新入口，两者对旧直连记录的处理不同。"
        }
      },
      "managed": {
        "label": "更新已认出的团队主机",
        "type": "Monica 功能扩展",
        "origin": "只有姓名相同不能认定是同一台主机。",
        "expected": "能确认归属的团队主机更新为新的地址，不额外留一条旧地址。同名的手工记录不被替换，公钥归属冲突时保留原记录并提示同步未完成。",
        "source": "850",
        "owner": "Monica",
        "exit": "原生按可确认的设备与成员更新，不误改同名记录并能提示归属冲突。",
        "conditions": {
          "address": "同一团队设备换地址，保留同名手工记录",
          "conflict": "新公钥已被其他成员的记录占用"
        },
        "dependencies": {
          "planTeamHostRefresh": "先核对本地配对、公钥归属及团队托管记录，再决定是否更新。"
        }
      },
      "name": {
        "label": "补齐工号对应的姓名",
        "type": "Monica 功能扩展",
        "origin": "旧配对记录可能在姓名未返回时就以工号保存。",
        "expected": "已确认归属且仍显示工号的团队记录补为姓名，同名设备可区分。自定义名保留，成员标识变化后不凭同名改写旧记录。",
        "source": "1308",
        "owner": "Monica",
        "exit": "原生在配对不变时也能补齐名称，并保留自定义名和归属不明的旧记录。",
        "conditions": {
          "placeholder": "工号占位后补齐姓名且配对未变",
          "custom": "用户已另取名称",
          "identity": "成员改用另一账号标识，没有足够证据确认原记录归属"
        },
        "dependencies": {
          "teamHostLabelTarget": "仅允许唯一归属的托管记录更新工号占位。"
        }
      },
      "direct": {
        "label": "手动更新旧个人直连地址",
        "type": "Monica 功能扩展",
        "origin": "旧个人直连可能与团队链接指向同一设备，但使用独立凭据。",
        "expected": "仅在主动刷新且全部群读取成功后，符合条件的旧直连可只更新地址。原配对凭据、权限和个人归属保持不变。后台同步、部分失败或匹配不唯一时不改。",
        "source": "fe237b394d2",
        "owner": "Monica",
        "exit": "原生能在同等限制下更新旧个人直连地址，并保留原授权和归属。",
        "conditions": {
          "auto": "后台自动发现地址变化",
          "partial": "手动刷新时有群未读到",
          "manual": "主动刷新成功，姓名一致，公钥在本机和群目录都唯一匹配",
          "ambiguous": "同一公钥在群目录对应不同成员"
        },
        "dependencies": {
          "refreshAddresses": "主动刷新且无失败群才允许尝试更新。",
          "savedHosts": "只允许可用访问链接修复的单地址直连，排除 SSH 和依赖其他连接的记录。"
        }
      },
      "refresh": {
        "label": "刷新团队主机",
        "type": "Monica 功能扩展",
        "origin": "从 WeLink 群读取成员及主机目录，不等待名片查询或主机探活才显示本机已有列表。",
        "expected": "刷新期间菜单与已有主机保持可用；核对成功后更新列表，不自动连接，缺失姓名在后台补齐。群目录失败时保留已有主机和连接，主提示直显限流或登录失效等实际原因。",
        "source": "1316",
        "owner": "Monica",
        "exit": "不再使用 WeLink 群目录发现主机，或原生入口等效保留名单核对、可用列表和失败反馈。",
        "conditions": {
          "pending": "目录响应慢，原名单和菜单仍可用",
          "updated": "新设备先列出，姓名稍后补齐，不自动连接",
          "limited": "群目录提示限流",
          "expired": "群目录提示登录失效"
        },
        "dependencies": {
          "TeamHostRefreshMenuItem": "状态栏从菜单刷新团队主机，错误原因看主提示。侧栏切群和局部重试另验。"
        }
      }
    }
  },
  "M089": {
    "feature": "远程工作区的只读提示",
    "intent": "查看同事的工作区时，我想知道当前能做什么，需要修改时该找谁。",
    "changes": {
      "status": {
        "label": "辨认当前主机权限",
        "type": "Monica 功能扩展",
        "origin": "切换工作区后，上一台主机的权限不能代表当前主机。",
        "expected": "底部只给已确认只读的当前主机显示「只读」。长名称截断后仍可悬停看全名，标识完整。权限随可见窗口的状态刷新更新。",
        "source": "862",
        "owner": "Monica",
        "exit": "原生工作区同样按当前主机核实权限，在窄窗、权限未知和在线改权时均正确显示。",
        "conditions": {
          "narrow": "窄窗查看长主机名",
          "unknown": "切到未回报权限的旧主机，不沿用之前的只读标识",
          "grant": "主人在线授予完全访问后标识消失",
          "revoke": "主人改回只读后标识恢复"
        },
        "dependencies": {
          "getActiveWorkspaceOwnerTarget": "按当前工作区归属选择主机。",
          "onVerifiedStatus": "仅采信当前主机本次核实的权限，旧快照不能单独点亮标识。"
        }
      },
      "explain": {
        "label": "查看只读限制和申请方式",
        "type": "Monica 独立新增",
        "origin": "首次进入只读工作区时需要解释限制，后续切换不反复打断。",
        "expected": "每个安装配置首次确认只读时自动展开一次，说明能查看的内容、不能执行的操作和请主人授予完全访问的方法。之后点「只读」可以回看。",
        "source": "862",
        "owner": "Monica",
        "exit": "原生提供同等说明、同配置跨重启仅自动提示一次并可手动回看。",
        "conditions": {
          "first": "新配置第一次进入已确认的只读工作区",
          "switch": "切换主机后返回不再自动展开",
          "restart": "同配置重启后不再自动展开",
          "reopen": "点击标识重新查看说明"
        },
        "dependencies": {
          "claimFirstExplanation": "同窗口和跨重启分别判断说明是否已展示。"
        }
      }
    }
  },
  "M090": {
    "feature": "团队多人协作",
    "intent": "团队目录一时读不到时，我能保住已有信息，恢复后直接看到同事的最新修改。",
    "changes": {
      "recover": {
        "label": "恢复同一个群的目录",
        "type": "Monica 独立新增",
        "origin": "已绑定的群读取失败时，重新选群可能误换团队。",
        "expected": "保留原群和群空间。无快照时可重试，已有快照时保留原目录并提示同步失败。恢复后读取同一群的新内容，不把读取失败当成空目录同步主机。",
        "source": "06b3a2b65c2",
        "owner": "Monica",
        "exit": "取消群目录或替代入口同样能保留绑定、快照和草稿，并安全重读。",
        "conditions": {
          "cold": "没有可用快照，点重试读取团队目录",
          "warm": "已有快照，手动刷新失败后恢复",
          "draft": "后台读取期间已编辑地址，保留未保存修改"
        },
        "dependencies": {
          "TeamSettingsDialog.loadDirectory": "区分已有目录与首次读取，检查后台结果返回时当前弹窗和草稿是否仍适用。"
        }
      },
      "members": {
        "label": "重开团队设置时复用成员名单",
        "type": "Monica 独立新增",
        "origin": "群成员查询容易受限，目录文件与名单需要分别更新。",
        "expected": "同账号同群首次查到成员后 60 秒内复用名单，重开不续期。重新进入仍读取群目录，过期或换账号后重新核验成员。",
        "source": "c878e00f24c",
        "owner": "Monica",
        "exit": "不再通过群查成员，或新服务能同样限制重复查询并隔离账号。",
        "conditions": {
          "parallel": "启动时项目墙与团队设置同时读同群",
          "early": "第 30 秒重开",
          "late": "从首次成功算第 61 秒重开",
          "refresh": "同一弹窗刷新目录",
          "host": "复用刚读取的目录同步主机",
          "identity": "切换登录账号再开同群"
        },
        "dependencies": {
          "selectRoster": "复用时限从成员查询成功算起，核对当前账号、群和本次打开的窗口，不能按目录快照有效期判断。"
        }
      },
      "retry": {
        "label": "群成员查询失败后手动重试",
        "type": "Monica 独立新增",
        "origin": "成员查询失败时重复请求容易继续触发限流。",
        "expected": "说明失败原因和恢复方式，不自动重查成员，也不轮询目录。恢复后手动重试能读回名单。",
        "source": "78f7e85bf1f",
        "owner": "Monica",
        "exit": "成员来源退出或新入口同样避免重复请求并可手动恢复。"
      },
      "renew": {
        "label": "已登录时恢复选群列表",
        "type": "Monica 独立新增",
        "origin": "W3 登录和群空间会话可能不同步。",
        "expected": "已有可用的 W3 免密登录时尝试恢复群列表，续期成功可选群，失败在选群处说明原因并提供 W3 设置入口。",
        "source": "c878e00f24c",
        "owner": "Monica",
        "exit": "群列表不再依赖独立会话，或替代登录链路同样能续期并说明失败。",
        "conditions": {
          "success": "群空间会话过期，免密续期成功",
          "failed": "无法通过群空间登录校验"
        }
      }
    }
  },
  "M091": {
    "feature": "团队多人协作",
    "intent": "同事默认能看项目。需要代操作时，我能只给指定成员临时放权，随时收回并查到变更。",
    "changes": {
      "members": {
        "label": "区分共享链接和使用它的人",
        "type": "Orca 原生改造",
        "origin": "同一链接可能有多名成员，单看链接无法识别谁在使用。",
        "expected": "姓名、连接状态和实际权限对应成员授权记录。升级保留原授权，无需重新配对。链接数量只计算链接。",
        "source": "b6442465af3",
        "owner": "Monica",
        "exit": "原生按成员管理授权，保留旧授权，链接和成员分别计数。",
        "conditions": {
          "upgrade": "沿用升级前的成员与授权",
          "count": "同一链接下接入多名成员"
        }
      },
      "live": {
        "label": "在成员行临时开放整机访问",
        "type": "Orca 原生改造",
        "origin": "已打开的终端也要实时遵守该成员的当前权限。",
        "expected": "新成员默认只读。只给在线成员升权后，只有该成员能在原终端输入，切回只读立即禁止输入，无需重连。离线不可升权且说明原因，仍可降权。",
        "source": "b6442465af3",
        "owner": "Monica",
        "exit": "原生按成员在线升权、随时降权，已开终端即时隔离。",
        "conditions": {
          "initial": "新成员默认只读",
          "grant": "只给在线成员甲完全访问",
          "restore": "把甲恢复只读",
          "offline": "离线只读成员不能升权",
          "reduce": "离线完全访问成员可降权"
        },
        "dependencies": {
          "teamReadTerminalStreamHandler": "已开终端每次收到输入时都要读当前设备权限，保留输出。",
          "resolveMemberDevice": "同群通过成员账号匹配已有授权，不能用同一账号的两台电脑代表两名成员。"
        }
      },
      "audit": {
        "label": "核对授权与收回记录",
        "type": "Monica 功能扩展",
        "origin": "持有人要查到整机权限曾交给哪位成员。",
        "expected": "访问日志中升权、降权各有记录，成员、时间、结果和顺序与实际操作一致。",
        "source": "b6442465af3",
        "owner": "Monica",
        "exit": "原生访问日志可按成员核对两次权限变化。"
      },
      "revoke": {
        "label": "分别撤销设备和共享链接",
        "type": "Orca 同步回归修复",
        "origin": "撤销时成员列表也要同步更新，避免留下失效成员或误删其他链接下的成员。",
        "expected": "撤销甲的授权只断开甲。撤销链接后原弹窗切回成员，所属成员消失，另一链接的成员仍可用。",
        "source": "1151",
        "owner": "Monica",
        "exit": "原生撤销能按成员或链接清理对应授权和当前列表，保留其他连接。",
        "conditions": {
          "device": "撤销一个成员设备",
          "link": "撤销仍有成员的链接"
        }
      },
      "admin": {
        "label": "只读成员不能替主机做管理操作",
        "type": "Orca 同步回归修复",
        "origin": "上游新增的管理操作也要服从团队权限。",
        "expected": "只读请求被宿主拒绝，宿主聊天、账号、授权、工具版本都保持原状。",
        "source": "87d26fb9c58",
        "owner": "Monica",
        "exit": "原生宿主对只读成员逐项拦截管理操作。",
        "conditions": {
          "chat": "清理聊天",
          "account": "改账号设置",
          "access": "授予访问权限",
          "cli": "启动命令行工具升级"
        }
      },
      "picker": {
        "label": "改权后在创建和历史入口核对可选主机",
        "type": "Orca 原生改造",
        "origin": "创建目标和历史来源使用不同的主机列表，旧权限可能留在其中。",
        "expected": "只读主机不作为可用目标，完全访问后可选。在线收权或重新连接后按当前成员授权记录重新判断，不沿用旧权限。",
        "source": "32e20f2760a",
        "owner": "Monica",
        "exit": "原生目标选择与历史检索按成员权限刷新，重连时重新核验。",
        "conditions": {
          "create": "创建工作区时选择主机",
          "history": "选择会话历史来源",
          "reconnect": "离线改权后重连",
          "add": "新增项目",
          "clone": "克隆项目",
          "task": "创建任务",
          "automation": "选择定时任务目标",
          "account": "选择账号管理主机",
          "skills": "选择技能安装主机",
          "all": "搜索全部主机历史"
        }
      },
      "enforce": {
        "label": "只读成员不能新建、执行或跨项目查历史",
        "type": "Orca 原生改造",
        "origin": "入口筛选无法拦住旧窗口送到主机的请求。",
        "expected": "主机拒绝只读成员发起的新会话、终端、自动化执行与跨项目历史查询，仍能查看已有共享内容。",
        "source": "32e20f2760a",
        "owner": "Monica",
        "exit": "原生宿主能对各入口执行同样的权限限制且保留正常读取。",
        "conditions": {
          "session": "新建会话",
          "terminal": "新开终端",
          "automation": "立即运行自动化",
          "history": "检索跨项目历史",
          "resume": "恢复已关闭的终端",
          "queue": "修改排队消息",
          "create": "旧窗口提交创建工作区"
        },
        "dependencies": {
          "runtime-rpc-team-read-policy.ts": "检查宿主对实际请求的拒绝，不能只检查客户端是否隐藏入口。"
        }
      }
    }
  },
  "M092": {
    "feature": "团队多人协作",
    "intent": "操作没执行时，我能知道原因，申请权限后还能继续用原来的草稿。",
    "changes": {
      "send": {
        "label": "在同事的会话里发送消息",
        "type": "Orca 原生改造",
        "origin": "只读拒绝说明消息没有发出，误当成回执丢失会清空草稿。",
        "expected": "发送处说明只读导致失败，原文仍可编辑，宿主会话没有新增这条消息。",
        "source": "397c4ee60e6",
        "owner": "Monica",
        "exit": "原生聊天在只读拒绝时准确提示未发送，保留原文且不重复投递。",
        "dependencies": {
          "readTeamReadDenialMessage": "结构化聊天发送收到只读拒绝时，须走未发送分支并由输入处提示。"
        }
      },
      "pending": {
        "label": "在现有会话里处理待办",
        "type": "Orca 原生改造",
        "origin": "审批、回答与队列操作走单独的会话处理路径，也需要区分被拒与结果未知。",
        "expected": "在发起操作的界面得到简短的只读失败提示，宿主原待办或队列没有变化。",
        "source": "397c4ee60e6",
        "owner": "Monica",
        "exit": "原生会话能在各类操作处反馈明确拒绝且不误报成功。",
        "conditions": {
          "approve": "审批待授权请求",
          "answer": "提交待回答的问题",
          "queue": "操作已排队的消息"
        }
      },
      "workspace": {
        "label": "在只读主机新建工作区",
        "type": "Orca 原生改造",
        "origin": "远程写入错误需要明确对应刚才的创建操作。",
        "expected": "创建界面说明操作因只读失败，主机未新增工作区。",
        "source": "397c4ee60e6",
        "owner": "Monica",
        "exit": "原生创建流程能就地解释只读拒绝。"
      },
      "silent": {
        "label": "留在只读工作区等后台刷新",
        "type": "Orca 原生改造",
        "origin": "后台读取遇到拒绝时，反复显示整段权限说明会打断工作。",
        "expected": "确认后台请求收到只读拒绝，仍可继续看原内容，没有因此弹出的全局权限说明。",
        "source": "397c4ee60e6",
        "owner": "Monica",
        "exit": "原生后台拒绝不打断用户，同时保留主动操作的失败反馈。",
        "dependencies": {
          "isRuntimeScopeForbiddenError": "需区分团队只读拒绝和其他访问范围限制，避免误弹全局权限提示。"
        }
      }
    }
  },
  "M093": {
    "feature": "跨主机复制工作树",
    "intent": "在另一台机器继续未推送和未提交的工作，不动原件。",
    "changes": {
      "entry": {
        "label": "从工作树进入复制",
        "type": "Orca 原生改造",
        "origin": "工作树及其会话行都要能直接发起交接。",
        "expected": "菜单从所点工作树打开「复制并继续」，显示来源名称，默认复制工作树，来源会话可空。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生两处入口都能正确定位来源并提供相同默认选择时撤掉挂载。",
        "conditions": {
          "card": "右击单棵工作树卡片",
          "session": "右击工作树下的会话行"
        }
      },
      "target": {
        "label": "按同仓身份选择目标项目",
        "type": "Monica 功能扩展",
        "origin": "同一仓库在不同主机上的名称可能不同。",
        "expected": "只列目标主机同仓项目，用目标名，唯一时自动选中，多项由人选择。无匹配时解释如何接入或换主机，禁止提交。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生目标筛选、同仓识别和空态均等效时撤销。",
        "conditions": {
          "none": "没有其他可选主机",
          "missing": "已选主机没有同仓项目",
          "single": "同仓异名且唯一",
          "multiple": "多个同仓候选"
        },
        "dependencies": {
          "versionRepoIdentity": "按仓库身份而非展示名筛选目标，切换主机后重新匹配。"
        }
      },
      "snapshot": {
        "label": "保留提交和工作目录",
        "type": "Monica 功能扩展",
        "origin": "单纯拉取远端分支会丢失本地工作。",
        "expected": "目标独立工作树保留未推送提交、索引、工作目录内容和范围内链接，源树原样保留。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生跨机复制完整保真并保持来源不变时撤销。",
        "conditions": {
          "head": "有未推送提交",
          "index": "同一文件同时有暂存和未暂存修改",
          "extra": "含未跟踪文件",
          "ignored": "含被忽略文件",
          "link": "含工作树内链接"
        }
      },
      "reject": {
        "label": "阻止无法安全还原的副本",
        "type": "Monica 功能扩展",
        "origin": "不完整或越界的副本不能交给下一位使用者。",
        "expected": "停止复制，指出原因，目标无可用残缺副本或新会话，来源不变。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生导入导出均能拦截这些风险并回滚后撤销。",
        "conditions": {
          "external": "链接指向树外或 Git 元数据",
          "unknown": "失效链接的范围无法核验",
          "conflict": "Git 冲突未解决",
          "collision": "目标文件系统无法区分两个来源名称"
        }
      },
      "access": {
        "label": "分开核验读写权限",
        "type": "Monica 功能扩展",
        "origin": "来源只读也能交接，不能由此取得目标权限。",
        "expected": "按当前权限允许只读导出并记录操作人、来源、时间与结果，不记内容。撤权后不得导出，不能选只读目标或越权建树。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生支持分端授权和元数据审计后撤销。",
        "conditions": {
          "audit": "来源只读且允许导出",
          "revoke": "打开后撤回来源权限",
          "target": "目标只读或提交前被降权"
        }
      },
      "recover": {
        "label": "中断后找回已创建的副本",
        "type": "Monica 功能扩展",
        "origin": "创建回执未送达时重复建树会造成副本混淆。",
        "expected": "目标恢复后重试可读回已落盘的同一副本，不重复创建。",
        "source": "995",
        "owner": "Monica",
        "exit": "原生支持按同一回执恢复并防止重复建树后撤销。",
        "dependencies": {
          "copyWorktreeToProject": "保留导入回执，重试优先查询已完成的创建。"
        }
      }
    }
  },
  "M094": {
    "feature": "从目标分支继续会话",
    "intent": "沿用之前的讨论，从另一台机器的干净分支开始。",
    "changes": {
      "select": {
        "label": "要求有可用的来源会话",
        "type": "Monica 功能扩展",
        "origin": "仅交接模式不能无声改成完整复制。",
        "expected": "缺少可交接会话时禁用该方式，未选择会话不能提交。旧目标不支持时明确提示更新，不复制源文件。",
        "source": "1007",
        "owner": "Monica",
        "exit": "原生能判断会话资格及对端能力并拒绝降级后撤销。",
        "conditions": {
          "empty": "没有可交接记录",
          "required": "有可选记录但未选择",
          "legacy": "目标不支持仅交接"
        }
      },
      "branch": {
        "label": "从目标分支建树",
        "type": "Monica 功能扩展",
        "origin": "只需要原讨论，不要把来源改动带入新的起点。",
        "expected": "按目标默认分支或指定分支创建，应用目标建树配置，不带入来源提交或文件。",
        "source": "1007",
        "owner": "Monica",
        "exit": "原生能隔离源文件并保留目标建树设置后撤销。",
        "conditions": {
          "default": "目标起始分支留空",
          "named": "指定不同于默认分支的起点",
          "include": "目标配置了建树时带入的文件和目录"
        },
        "dependencies": {
          "sessionOnly": "控制归档排除源工作树和目标建树时应用本地配置，需核对两端。"
        }
      },
      "context": {
        "label": "让目标智能体接续所选会话",
        "type": "Monica 功能扩展",
        "origin": "选择来源会话和上下文方式需真正影响目标新会话。",
        "expected": "所选智能体在对应目标工作树收到所选模式的上下文，不串入其他树的记录。完整复制留空时开新会话。目标无启动权限时不得误报成功。",
        "source": "1007",
        "owner": "Monica",
        "exit": "原生支持跨主机传递指定上下文和空会话新建后撤销。",
        "conditions": {
          "full": "仅交接时选择完整上下文",
          "limited": "仅交接时选择较短上下文",
          "tree": "完整复制时选来源会话",
          "blank": "完整复制时不选会话",
          "permission": "目标有建树权限但禁止启动会话"
        },
        "dependencies": {
          "listCopySessions": "按来源目录限定可交接记录，导出前还需复查所选记录。"
        }
      },
      "language": {
        "label": "用中文引导接续",
        "type": "Orca 原生改造",
        "origin": "交接说明应便于中文用户阅读并保留原始记录。",
        "expected": "目标实际收到的引导默认中文，来源原文保持原语言和内容。",
        "source": "1019",
        "owner": "Monica",
        "exit": "上游同一交接方式提供等效中文引导并保留来源原文时移除本地文案。",
        "dependencies": {
          "buildAgentSessionContinuationPrompt": "共用提示词生成逻辑按构建版本选择说明语言。"
        }
      }
    }
  },
  "M095": {
    "feature": "并行复制与 Bot 接管",
    "intent": "复制期间继续手上的工作，接管失败只重试接管。",
    "changes": {
      "parallel": {
        "label": "分开处理每份复制",
        "type": "Monica 功能扩展",
        "origin": "慢传输不应堵住另一棵树或覆盖其结果。",
        "expected": "不同树可同时传输，分别显示进度和结果，副本与会话不串。相同来源重复发起有提示，失败可重试对应树。",
        "source": "1018",
        "owner": "Monica",
        "exit": "原生按主机与工作树隔离并行进度、结果及失败恢复后撤销。",
        "conditions": {
          "overlap": "两棵来源树同时向同一项目传输",
          "repeat": "同一树传输中再次发起",
          "retry": "甲失败时乙仍在处理"
        },
        "dependencies": {
          "openWorkbenchWorktreeCopy": "按来源执行主机和工作树标识查找任务，避免一个弹窗覆盖其他后台任务。"
        }
      },
      "background": {
        "label": "在后台启动目标会话",
        "type": "Orca 原生改造",
        "origin": "提交后应能继续当前工作，目标会话真正启动才可通知成功。",
        "expected": "提交后收起弹窗，显示阶段进度，启动不抢当前页面。成功通知可打开对应副本，启动失败有提示。",
        "source": "1007",
        "owner": "Monica",
        "exit": "原生后台创建与会话启动确认、通知跳转均等效后撤销。",
        "conditions": {
          "terminal": "目标以终端启动",
          "structured": "目标以聊天启动",
          "failure": "目标会话启动失败"
        },
        "dependencies": {
          "activate": "交接启动沿新标签和结构化会话分流传递不激活选项，终端还依赖面板挂载及创建回执。"
        }
      },
      "bot": {
        "label": "从副本交给目标 Bot",
        "type": "Monica 功能扩展",
        "origin": "工作会话已启动后接管仍可能独立失败。",
        "expected": "接管默认折叠，只选目标主机的 Bot，可填目的。成功通知打开对应接管会话，拒绝时说明原因，重试不重复建树或启动工作会话。",
        "source": "1007",
        "owner": "Monica",
        "exit": "原生支持目标 Bot 选择、目的传递、结果直达与单步重试后撤销。",
        "conditions": {
          "pick": "两台主机均有 Bot",
          "success": "填入目的后成功接管",
          "reject": "Bot 拒绝接管",
          "retry": "从拒绝通知重试接管"
        },
        "dependencies": {
          "handCopiedWorktreeToBot": "通知重试复用已复制的工作树和 Bot 选择，不重新走传输与启动。"
        }
      }
    }
  },
  "M096": {
    "feature": "链接与 HTML 预览的展示位置",
    "intent": "日常打开网页时不打断布局，需要对照时再并排看。",
    "changes": {
      "current": {
        "label": "在当前窗格打开",
        "type": "Orca 原生改造",
        "origin": "Monica 默认在当前窗格展示，常用链接和文件预览也跟随这项选择。",
        "expected": "首次使用或选「当前窗格展示」后，打开的正文出现在原窗格的新标签页，不新增窗格，原内容仍可切回。",
        "source": "917",
        "owner": "Monica",
        "exit": "上游默认在当前窗格打开，且四个入口都保留原内容时，可移除本地落点处理。",
        "conditions": {
          "default": "新配置默认在当前窗格打开",
          "editor": "编辑器预览 HTML",
          "tree": "文件树右键打开 HTML",
          "report": "打开验收报告",
          "links": "点击状态栏常用链接，切回原标签"
        },
        "dependencies": {
          "openLinksAndPreviewsInSideTabEnabled": "编辑器与常用链接分别读取展示偏好，默认值应指向当前窗格。",
          "openWorkspaceFilePreviewEntry": "文件树和验收报告共用文件预览入口，检查原工作树和活动分组。"
        }
      },
      "split": {
        "label": "分屏对照",
        "type": "Orca 原生改造",
        "origin": "让常用链接和 HTML 预览共用 Orca 的相邻窗格选择规则。",
        "expected": "选「分屏展示」后，当前窗格为空就原地打开；已有内容时优先用邻窗，没有邻窗才向右新建。原内容和工作树保持不变。",
        "source": "917",
        "owner": "Monica",
        "exit": "四个入口均能沿用原生分屏逻辑，空窗、邻窗和单窗的落点一致后，可撤掉对应适配。",
        "conditions": {
          "editorNew": "编辑器 · 没有邻窗时新建右窗",
          "editorReuse": "编辑器 · 复用已有空白右窗",
          "editorOccupied": "编辑器 · 复用有内容的邻窗并保留原内容",
          "treeNew": "文件树 · 没有邻窗时新建右窗",
          "treeReuse": "文件树 · 复用已有空白右窗",
          "treeOccupied": "文件树 · 复用有内容的邻窗并保留原内容",
          "treeEmpty": "文件树 · 来源窗格为空时原地打开",
          "reportNew": "验收报告 · 没有邻窗时新建右窗",
          "reportReuse": "验收报告 · 复用已有空白右窗",
          "reportOccupied": "验收报告 · 复用有内容的邻窗并保留原内容",
          "reportEmpty": "验收报告 · 来源窗格为空时原地打开",
          "linksNew": "常用链接 · 没有邻窗时新建右窗",
          "linksReuse": "常用链接 · 复用已有空白右窗",
          "linksOccupied": "常用链接 · 复用有内容的邻窗并保留原内容",
          "linksEmpty": "常用链接 · 来源窗格为空时原地打开"
        },
        "dependencies": {
          "resolveEntrySidePlacement": "文件树、验收报告和常用链接从活动分组找落点。",
          "resolveLinkOpenSidePlacement": "检查常用链接、文件树和验收报告对空来源、已有邻窗和无邻窗的处理。",
          "sideGroupPlacement": "编辑器预览从文件所在组经 findSiblingGroupId 找邻窗，需单独核对。"
        }
      },
      "preference": {
        "label": "升级后保留展示选择",
        "type": "Orca 同步回归修复",
        "origin": "旧版只更新了 Monica 的分屏开关，升级读取社区默认值时可能又自动分屏。",
        "expected": "旧配置按原开关恢复当前窗格或分屏，即使旧开关关闭而社区字段仍是分屏。重新选择后，重启仍沿用最后的选择。",
        "source": "1198",
        "owner": "Monica",
        "exit": "原生加载和保存能识别旧版两种选择，且冲突配置及重启复验通过后，可移除旧开关兼容。",
        "conditions": {
          "off": "仅有旧开关且关闭，升级后使用当前窗格",
          "on": "仅有旧开关且开启，升级后分屏",
          "conflict": "旧开关关闭，社区字段为分屏，升级后使用当前窗格",
          "restart": "改选后重启沿用新选择"
        },
        "dependencies": {
          "normalizeLoadedLinkPlacementSettings": "升级时旧字段与社区字段可能不一致，检查加载优先级。",
          "normalizeLinkPlacementUpdate": "写入时两种字段应同步，重启不能反弹。"
        }
      }
    }
  },
  "M097": {
    "feature": "聊天中的文件链接",
    "intent": "从聊天打开本地文件，既能留在原窗格，也能把文件放到旁边对照。",
    "changes": {
      "html": {
        "label": "选择合适的打开方式",
        "type": "Orca 原生改造",
        "origin": "聊天中的本地 HTML 报告应能在应用内直接查看，保留文件类型对应的打开方式。",
        "expected": "本地 HTML 在可用时首选内置浏览器，Markdown 进入编辑器。正文对应所点文件，同名文件不串页。",
        "source": "1014",
        "owner": "Monica",
        "exit": "上游聊天的 HTML 和 Markdown 均按预期打开，且不改变终端链接和远端文件的处理方式时，移除本地偏好。",
        "conditions": {
          "browser": "本地 HTML 优先内置浏览器，另有同名旧稿",
          "editor": "本地 Markdown 优先编辑器，另有同名旧稿",
          "switch": "文件尚未打开时切换工作树再点同名文件"
        }
      },
      "current": {
        "label": "在聊天所在窗格查看",
        "type": "Orca 原生改造",
        "origin": "聊天文件链接跟随展示偏好，默认不替用户切分工作区。",
        "expected": "默认或选择当前窗格时，文件在发起点击的聊天窗格打开，原聊天仍可返回。",
        "source": "1014",
        "owner": "Monica",
        "exit": "上游默认及手动选择都能在聊天所在窗格打开，跨工作树点击不会串页时，可撤掉本地落点偏好。",
        "conditions": {
          "browser": "手动选当前窗格后打开 HTML",
          "editor": "手动选当前窗格后打开 Markdown",
          "initialHtml": "未调整展示位置时打开 HTML",
          "initialMarkdown": "未调整展示位置时打开 Markdown"
        }
      },
      "split": {
        "label": "与聊天并排查看",
        "type": "Orca 原生改造",
        "origin": "聊天和预览共用展示选择，便于对照原对话。",
        "expected": "选择分屏后，聊天留在原窗格。有邻窗时复用，没有时在右侧打开文件。",
        "source": "1198",
        "owner": "Monica",
        "exit": "上游聊天直接遵循同一展示设置，新建和复用邻窗均保留源对话后，可移除分屏适配。",
        "conditions": {
          "browser": "单窗格打开 HTML",
          "editor": "单窗格打开 Markdown",
          "neighbor": "聊天旁已有可用窗格"
        },
        "dependencies": {
          "openLinksInAppPlacement": "与 openLinksAndPreviewsInSideTab 共同影响文件落点，手动设置两者不能证明新配置初值。"
        }
      }
    }
  },
  "M241": {
    "feature": "本机 HTML 预览",
    "intent": "直接打开本机页面就能看到跨目录样式和字体。",
    "changes": {
      "assets": {
        "label": "打开引用上级目录资源的 HTML",
        "type": "Orca 原生改造",
        "origin": "Orca 限制页面目录，Monica 按本机卷、资源类型和真实路径放行。",
        "expected": "跨目录公共样式、脚本、图片、字体和音视频自动加载，无需点击授权。跨目录 iframe 和本地 fetch 仍被阻止。",
        "source": "0f3abe8c50",
        "owner": "Monica",
        "exit": "Orca 等效支持本机跨目录资源并通过请求边界回归。",
        "conditions": {
          "load": "自动加载上级目录中的静态资源",
          "frame": "拒绝跨目录的内嵌网页",
          "fetch": "阻止网页通过 fetch 读取本地文件"
        }
      }
    }
  },
  "M099": {
    "feature": "内置网页刷新快捷键",
    "intent": "用熟悉的快捷键刷新当前网页，编辑地址时不丢草稿。",
    "changes": {
      "refresh": {
        "label": "刷新当前网页",
        "type": "Orca 同步回归修复",
        "origin": "同步后曾只剩原生刷新键。恢复 F5，同时保留 Ctrl+R（Mac 用 Cmd+R）。",
        "expected": "焦点在网页正文时，每按一次快捷键只普通刷新当前网页一次，正文更新，Monica 窗口不重载。",
        "source": "1104",
        "owner": "Monica",
        "exit": "原生默认同时支持两个快捷键，确认各自只触发一次普通刷新且不重载窗口后，可撤掉额外绑定。",
        "conditions": {
          "f5": "正文收到 F5",
          "native": "正文收到 Ctrl+R 或 Mac 的 Cmd+R",
          "background": "另有打开的网页标签"
        }
      },
      "address": {
        "label": "编辑地址时保留草稿",
        "type": "Orca 原生改造",
        "origin": "F5 是网页快捷键，输入未提交的新地址时不能误刷新原网页。",
        "expected": "在地址栏输入草稿后按 F5，焦点和草稿保留，原网页不重新请求，窗口不重载。",
        "source": "722",
        "owner": "Monica",
        "exit": "原生支持 F5 且能确认地址栏实际收到按键后仍保留草稿、不刷新网页时，可随额外绑定一起退出。"
      }
    }
  },
  "M100": {
    "feature": "内置浏览器证书确认与管理",
    "intent": "遇到单位内部签发的证书时，我能看清证书并决定是否继续，随时撤销已保存的信任。",
    "changes": {
      "confirm": {
        "label": "普通 HTTPS 域名也能确认",
        "type": "Orca 同步回归修复",
        "origin": "只允许回环会让普通内网站点失去继续入口。",
        "expected": "顶层 HTTPS 仅因签发机构不受信时先拦截，用户选择仍然继续后才显示正文。同一会话的新标签可沿用同一端点和证书，其他端口或证书不得沿用，重启后重新确认。域名不符、过期或子请求不能获得同样的确认入口。",
        "source": "969",
        "owner": "Monica",
        "exit": "上游在普通域名也支持相同确认、范围与失效边界后可撤掉域名适配。",
        "conditions": {
          "domain": "网址为普通域名，证书在有效期内且匹配该域名",
          "session": "同一会话同端点再开及另一端口对照",
          "rotate": "同一端点替换证书",
          "restart": "仅选择仍然继续后重启",
          "error": "只有域名不匹配或有效期错误",
          "frame": "正常网页中的未受信子资源"
        },
        "dependencies": {
          "BrowserCertificateTrustController": "主框架、HTTPS 和错误类型控制确认入口，回环夹具不能证明域名限制已解除。",
          "BrowserSessionCertificateDecisions": "临时继续按会话、端点和证书判断，不等同持久信任。"
        }
      },
      "trust": {
        "label": "核对并保存站点证书",
        "type": "Monica 功能扩展",
        "origin": "用户可核对站点证书后决定是否跨重启保留。",
        "expected": "拦截页展示主题、颁发者、有效期和指纹。点「信任此证书」后可读到正文，重启后同域名同证书仍可访问。换域名或换证书须重新确认。",
        "source": "1247",
        "owner": "Monica",
        "exit": "上游能核对和保存该站点信任、沿用原记录且隔离其他域名和证书时可撤。",
        "conditions": {
          "summary": "按服务端证书核对拦截页摘要",
          "saved": "选择信任此证书后重新启动",
          "host": "同证书换另一适用域名",
          "changed": "同域名换新证书"
        },
        "dependencies": {
          "BrowserTrustedCertificateStore": "拦截页保存的站点记录按域名与叶证书指纹匹配，区别于会话端口范围。"
        }
      },
      "importCert": {
        "label": "导入测试站点或 CA 证书",
        "type": "Monica 功能扩展",
        "origin": "可在设置中集中管理信任，不必逐页操作。",
        "expected": "有效证书导入后列出对应记录，仅匹配的站点证书或对应 CA 签发的有效链生效。重复导入不增加记录，无效文件提示失败且原有记录保留。",
        "source": "1247",
        "owner": "Monica",
        "exit": "原生设置支持两类导入、重复与错误反馈并读回已有记录时可撤。",
        "conditions": {
          "site": "导入站点证书",
          "ca": "导入 CA，分别访问该 CA 和其他 CA 签发的站点",
          "duplicate": "重复导入相同证书",
          "invalid": "选择无效文件"
        }
      },
      "revoke": {
        "label": "撤销已保存的信任",
        "type": "Monica 功能扩展",
        "origin": "已打开网页和已有连接也需要响应撤销。",
        "expected": "撤销后列表移除该项，不用重启，再访问立即恢复拦截；无其他授权时重启仍拦截，其他独立记录不受影响。",
        "source": "1247",
        "owner": "Monica",
        "exit": "上游能撤销原有记录并在当前进程恢复拦截后可撤。",
        "conditions": {
          "site": "已访问并保存的站点",
          "ca": "已导入 CA 所签发的站点"
        },
        "dependencies": {
          "BrowserCertificateRevocationEnforcer": "除移除配置外还要约束当前连接和后续请求，单看列表无法证明撤销生效。"
        }
      }
    }
  },
  "M101": {
    "feature": "内置浏览器登录引导",
    "intent": "第一次打开浏览器就知道可以直接登录，也可以导入已有登录。",
    "changes": {
      "tour": {
        "label": "首次引导说明保持登录",
        "type": "Orca 原生改造",
        "origin": "仅介绍导入会让人以为必须先在其他浏览器登录。",
        "expected": "「保持登录」说明在当前浏览器配置中登录后，重启或更新仍可沿用有效会话，也可从 Chrome、Edge 等浏览器导入已有登录。",
        "source": "929",
        "owner": "Monica",
        "exit": "原生首次引导同时讲清直接登录、保持范围和可选导入后，可移除文案差异。"
      },
      "hint": {
        "label": "在新标签页找回说明",
        "type": "Orca 原生改造",
        "origin": "错过首次引导后，仍能从导入入口了解登录状态保存在哪。",
        "expected": "悬停「导入浏览器数据」可读到当前配置保留登录、可以导入其他浏览器的登录，以及设置中的入口。点击打开导入界面。",
        "source": "929",
        "owner": "Monica",
        "exit": "原生入口在相同位置说明保持范围、导入选项和设置路径，且仍可进入导入界面后，可移除提示差异。"
      }
    }
  },
  "M123": {
    "feature": "在侧栏分辨同名 Bot",
    "intent": "同名助手混在一起时，能从序号和主机名选对人，收起暂时不用的聊天。",
    "changes": {
      "hosts": {
        "label": "按主机区分 Bot 与群",
        "type": "Orca 原生改造",
        "origin": "只看助手名称无法确定在哪台电脑执行。",
        "expected": "存在多个独立执行主机时，普通 Bot 和群显示所属主机。筛选后只列所选主机的普通 Bot 和群，恢复全部后原条目可见。共享给我的助手不受此筛选影响。",
        "source": "830",
        "owner": "Monica",
        "exit": "原生侧栏能区分主机、合并主机别名，并按同样边界筛选助手和群。",
        "conditions": {
          "bot": "两台主机各有同名助手",
          "group": "群和普通助手分别属于不同主机",
          "filter": "只选一台主机再恢复全部",
          "shared": "共享给我的助手与已配对主机同时存在",
          "alias": "同一执行机有多个别名，不能重复计为多台"
        },
        "dependencies": {
          "SidebarBotsSection": "主机别名先映射到同一执行机，列表过滤后再计算同名序号。"
        }
      },
      "ordinal": {
        "label": "给列表里的同名 Bot 标序号",
        "type": "Orca 原生改造",
        "origin": "来自不同主机的助手可能同名，混排时需要快速分辨。",
        "expected": "列表内名字忽略大小写与首尾空格后相同的 Bot 按创建时间排序。最早的和唯一的名字不标号，之后依次显示 2、3。筛选后按当前列表重算，不改原名。",
        "source": "905",
        "owner": "Monica",
        "exit": "原生侧栏可在不改名的前提下按创建顺序稳定区分同名助手，并随筛选重算。",
        "conditions": {
          "unique": "本机两位不同名助手均不标号",
          "pair": "两台主机各有一位名字仅大小写不同的助手，只有后创建的显示 2",
          "multiple": "三位同名助手中最晚创建的标 3，调整显示顺序后序号不变",
          "filter": "筛选主机使同名助手只剩一位，再恢复全部"
        },
        "dependencies": {
          "duplicateNameOrdinals": "只比较筛选后的 Bot 行，创建时间相同时用稳定标识决定先后。"
        }
      },
      "compact": {
        "label": "紧凑模式下单独展开 Bot 聊天",
        "type": "Orca 原生改造",
        "origin": "紧凑模式需要收起聊天，同时保留普通模式的折叠偏好。",
        "expected": "切到紧凑模式后默认收起各 Bot 的聊天，展开一位不影响其他助手。退出紧凑模式后恢复先前的展开和收起状态。",
        "source": "906",
        "owner": "Monica",
        "exit": "原生紧凑模式支持按助手独立展开并保留普通模式的折叠偏好。",
        "conditions": {
          "fold": "两个助手都有聊天，普通模式下一开一合",
          "expand": "在紧凑模式下仅展开一位助手",
          "restore": "退出紧凑模式后恢复各自先前的状态"
        },
        "dependencies": {
          "resolveBotSidebarFolded": "紧凑模式按助手单独记录展开状态，不覆盖原有分组折叠设置。"
        }
      }
    }
  },
  "M124": {
    "feature": "从 Bot 查看执行机集成",
    "intent": "知道助手使用哪台电脑的集成，在本机配置时能直接打开正确的设置页。",
    "changes": {
      "open": {
        "label": "从本机 Bot 打开集成设置",
        "type": "Orca 原生改造",
        "origin": "Bot 使用执行机上的集成，远端配置不能引向本机账号。",
        "expected": "显示 Bot 沿用执行机集成的说明。本机可编辑时点击「打开集成设置」进入代码托管等本机集成，不显示原生添加连接器按钮。其他主机或只读时不提供本机跳转。",
        "source": "822",
        "owner": "Monica",
        "exit": "原生连接器各入口都能按执行机和编辑权限引导到正确集成页。",
        "conditions": {
          "settings": "本机 Bot 设置中的连接器",
          "empty": "本机 Bot 的「谁可以提问」尚无可用连接器",
          "panel": "本机 Bot 右侧面板的连接器",
          "remote": "配对主机上的 Bot",
          "readonly": "共享助手的只读连接器面板"
        },
        "dependencies": {
          "MonicaIntegrations": "BotNoConnectors 和 BotConnectorsSection 共用说明，依据执行机和只读状态决定是否显示跳转。"
        }
      },
      "catalog": {
        "label": "限制 Bot 设置中可提供的连接器",
        "type": "Orca 原生改造",
        "origin": "设置搜索和连接器统计需要沿用团队启用的服务范围。",
        "expected": "可提供的服务仅限 Google、GitHub、Slack 和 Webhooks，仍受服务可用性限制。设置搜索只用可提供的账号连接器做关键词，不把 Webhooks 当账号，不把未启用服务作为新增选项。",
        "source": "892",
        "owner": "Monica",
        "exit": "原生设置搜索、可选清单及统计可沿用相同的服务范围和可用性限制。",
        "conditions": {
          "search": "在设置里按账号连接器名称搜索已有 Bot",
          "count": "已有连接的 Bot 查看连接器数量，含未启用服务和不可用的 Webhooks"
        },
        "dependencies": {
          "OFFERED_ACCOUNT_CONNECTORS": "设置搜索只列启用的账号项，useBotConnectorState 另按服务开关和 Webhooks 可用性计算清单。"
        }
      }
    }
  },
  "M125": {
    "feature": "聊天与 Bot 的宿主工具权限",
    "intent": "在指定工作区使用主机工具，单独决定哪些 Bot 可以使用。",
    "changes": {
      "chat": {
        "label": "按工作区使用主机工具",
        "type": "Orca 原生改造",
        "origin": "普通聊天需要按工具适用范围获得授权。",
        "expected": "启用且未限定工作区的工具在两处可用。限定后只有指定工作区可用。停用或清空列表后新聊天不再提供该工具。",
        "source": "957",
        "owner": "Orca",
        "exit": "社区已承接这一范围。确认不再单独看护普通聊天后可撤。",
        "conditions": {
          "all": "未限制工作区",
          "scoped": "指定一个工作区并对照另一处",
          "disabled": "工具已停用",
          "empty": "主机没有配置任何工具"
        },
        "dependencies": {
          "SessionMcpTools": "会话能否使用工具须核对启动时得到的列表和真实调用结果。"
        }
      },
      "bot": {
        "label": "单独允许 Bot 使用宿主工具",
        "type": "Orca 原生改造",
        "origin": "聊天可以用的工具仍需逐个授权给 Bot。",
        "expected": "未开启的 Bot 不获得宿主工具。开启后只使用主机允许范围内的工具，另一 Bot 不变。关闭后新会话不再获得工具。",
        "source": "957",
        "owner": "Orca",
        "exit": "社区已提供独立授权。确认不再单独看护 Bot 权限后可撤。",
        "conditions": {
          "off": "未启用的 Bot 与可用工具的普通聊天对照",
          "on": "仅一个 Bot 开启，并比较适用范围",
          "revoke": "关掉后开启新会话"
        },
        "dependencies": {
          "botHostMcpAccess": "Bot 选择是否接入主机清单，工具检查时保留原授权范围。"
        }
      }
    }
  },
  "M126": {
    "feature": "多个本机 Bot 的 WeLink 会话",
    "intent": "各助手用自己的身份回复消息，重启后还能接着原对话工作。",
    "changes": {
      "project": {
        "label": "创建时选择本机项目和助手",
        "type": "Monica 功能扩展",
        "origin": "项目助手可在创建时绑定已有项目，之后再补齐助手凭据。",
        "expected": "选中本机项目后显示对应名称和路径。凭据允许全空，单填 AK 或 SK 需补齐另一项。完成创建后该助手的设置保留原项目。",
        "source": "944",
        "owner": "Monica",
        "exit": "原生模板可选本机项目、保存绑定并沿用已有项目身份后可撤。",
        "conditions": {
          "pick": "在项目助手新建表单中选择本机项目",
          "pair": "两项都留空以及只填写其中一项",
          "saved": "创建后重开助手设置查看项目绑定"
        },
        "dependencies": {
          "NewBotWelinkProjectFields": "项目名称和路径来自执行机的本地项目，选中不等于绑定已保存。"
        }
      },
      "route": {
        "label": "让不同助手分别接收和回复",
        "type": "Monica 功能扩展",
        "origin": "普通模板和空白 Bot 也可单独接入 WeLink。",
        "expected": "留空时不连接。保存后分别从各自助手收取新任务、续聊并回复原对话，另一 Bot 的身份与上下文不受影响。重启或升级仍能续聊，原项目绑定保留。",
        "source": "971",
        "owner": "Monica",
        "exit": "上游能独立管理每个助手且兼容原会话和绑定后可撤。",
        "conditions": {
          "blank": "空白 Bot 单独配置",
          "existing": "已有普通模板 Bot 单独配置",
          "empty": "未配置凭据的 Bot",
          "parallel": "同时联系两个助手并分别追问",
          "restart": "重启后分别续聊",
          "upgrade": "旧配置升级后核对助手身份、会话和项目"
        },
        "dependencies": {
          "WelinkConversationStore": "会话对应关系按 Bot 保存，重启须核对原生会话身份和回复去向。"
        }
      },
      "pause": {
        "label": "暂停后停止接收，恢复后续聊",
        "type": "Monica 功能扩展",
        "origin": "暂停单个 Bot 和关闭本机 Bots 需要同时约束新任务与原会话。",
        "expected": "暂停一个助手时它不再接收新任务及续聊，其他助手保持可用。关闭本机 Bots 后所有助手停止接收，恢复后可继续原对话。",
        "source": "971",
        "owner": "Monica",
        "exit": "社区同时约束单个和全部助手的接收及恢复后可撤。",
        "conditions": {
          "one": "单独暂停并观察另一助手",
          "all": "关闭本机全部 Bots",
          "resume": "恢复后追问原对话"
        }
      },
      "image": {
        "type": "Monica 功能扩展",
        "owner": "Monica",
        "label": "把群内图片作为消息接收",
        "origin": "图片标记以斜杠开头，容易被当作未知命令。",
        "source": "1055",
        "expected": "直接发送图片或图片后附文字，均进入当前助手会话，不返回未知命令。单独发送 /help 仍显示帮助。",
        "conditions": {
          "image": "只发送一张图片",
          "text": "图片在前，问题在后",
          "help": "单独发送帮助命令"
        },
        "dependencies": {
          "isCommand": "识别 WeLink 图片前缀时先排除图片标记，再分流斜杠命令。"
        },
        "exit": "原生网关能区分图片和命令并将内容送达正确会话时可撤。"
      },
      "files": {
        "type": "Monica 功能扩展",
        "owner": "Monica",
        "label": "按原顺序处理消息里的附件",
        "origin": "同条提问可能同时包含可读和失效附件。",
        "source": "1222",
        "expected": "图片、文件、视频与说明按原顺序交给助手。过期、无权或损坏时说明缺口，请用户补发并继续处理可读部分，访问码不进入模型或日志。",
        "conditions": {
          "mixed": "正文与图片、文件、视频交错",
          "expired": "过期附件与有效附件混发",
          "denied": "没有读取权限",
          "damaged": "附件校验失败",
          "privacy": "用专用测试标记核对模型输入和日志"
        },
        "exit": "原生附件接收支持相同顺序、失败提示和访问码保护后可撤。"
      }
    }
  },
  "M127": {
    "feature": "按请求评审 GitHub PR 和 CodeHub MR",
    "intent": "让指定 Bot 评审我选的改动，把结果带回原对话和对应评审页。",
    "changes": {
      "template": {
        "label": "选择评审模板与随附技能",
        "type": "Monica 功能扩展",
        "origin": "让用户可从模板库找到支持两个平台的评审助手。",
        "expected": "模板标明由 Monica 提供，说明 GitHub、CodeHub 和两种发起方式。新建时默认选中评审技能，创建后可在该 Bot 查看已安装的技能。",
        "source": "1029",
        "owner": "Monica",
        "exit": "上游提供相同的双平台模板并能安装所选技能后可撤。",
        "conditions": {
          "catalog": "搜索 CodeHub 后查看评审模板详情",
          "skill": "打开新建表单并展开默认技能",
          "installed": "完成创建后在 Bot 中核对已安装技能"
        },
        "dependencies": {
          "bw-pr-review": "按模板身份区分手动请求评审和社区自动评审模板。"
        }
      },
      "target": {
        "label": "按请求确定评审对象",
        "type": "Monica 功能扩展",
        "origin": "工作树交接可能没有明确目标，不能凭分支名猜测。",
        "expected": "明确请求后优先使用指定链接，否则按来源工作树关联的项目和平台定位。仅移交未要求评审时等待。对象不明时在聊天中索要链接。",
        "source": "1029",
        "owner": "Monica",
        "exit": "原生聊天与工作树交接都能准确定位目标且不会误发评审时可撤。",
        "conditions": {
          "mention": "聊天提及并指定链接",
          "handoff": "移交带评审目标的工作树",
          "wait": "仅移交未要求评审",
          "missing": "目标缺失或关联冲突"
        }
      },
      "result": {
        "label": "在对应评审页留下本轮意见",
        "type": "Monica 功能扩展",
        "origin": "执行机的登录身份与被评审的提交决定意见应发往何处。",
        "expected": "发布前复核最新提交，每轮只发一条普通评论，注明评审提交并回报原对话。提交改变时重新核查或说明中止。写入不明先读回，失败时在聊天保留意见和原因。评审不改代码、不合入或关闭。无法认证或访问项目时说明原因，不发布。",
        "source": "1029",
        "owner": "Monica",
        "exit": "两平台都支持相同的提交复核、发布和失败恢复后可撤。",
        "conditions": {
          "github": "GitHub PR 使用 gh",
          "codehub": "CodeHub MR 使用 codehub-cli",
          "changed": "发布前远端提交变化",
          "unknown": "写入结果不明时回读",
          "failed": "评论发布失败",
          "auth": "执行机未登录或不能读取项目"
        },
        "dependencies": {
          "workbench-pr-review": "模板提供的是执行指引。须从对应平台和原对话读回结果。"
        }
      }
    }
  },
  "M145": {
    "feature": "终端文件链接",
    "intent": "从终端打开源码时，能一眼找到在原分栏新增标签的操作。",
    "changes": {
      "file-tab": {
        "label": "文件菜单能辨认同组新标签操作",
        "type": "Orca 原生改造",
        "origin": "为文件的「在新标签页中打开」补上图标，精简网页链接菜单时保留文件操作。",
        "expected": "文件操作行有右侧窗格图标。即使偏好分屏，选择后文件也在终端原分栏新增标签，切回原终端仍能看到文件路径。",
        "source": "928",
        "owner": "Monica",
        "exit": "原生文件菜单提供带图标的同组打开操作，并且不影响网页链接菜单。"
      }
    }
  },
  "M147": {
    "feature": "状态栏常用链接",
    "intent": "在状态栏保存当前项目常用的网页，换项目后看到各自的链接。",
    "changes": {
      "projectLinks": {
        "label": "按项目保存常用链接",
        "type": "Monica 功能扩展",
        "origin": "常用链接随项目切换。链接保存在本机应用数据中，同名仓库和不同连接各用各的列表。",
        "expected": "新增后列表和计数同步更新。切换项目只显示当前项目的链接，切回后名称、地址和计数仍然正确。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生状态栏能按项目保存并读回已有链接后，核对项目切换和旧文件再移除。"
      },
      "manage": {
        "label": "编辑和删除常用链接",
        "type": "Monica 功能扩展",
        "origin": "直接维护当前项目的常用地址，重启后沿用保存的结果。",
        "expected": "编辑后名称和地址更新，身份不变。删除一条后计数减少，清掉最后一条自定义链接后只剩默认项。重开列表和重启后，自定义链接的修改与删除结果不变。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生入口能维护同一份应用数据，重启后两个项目的自定义链接和默认项都正确。",
        "conditions": {
          "edit": "编辑名称地址后重开列表和重启",
          "remove": "删除最后一条自定义链接后重开列表和重启",
          "partial": "从多条记录中删除一条"
        }
      },
      "visibility": {
        "label": "显示或隐藏入口",
        "type": "Monica 功能扩展",
        "origin": "由用户决定状态栏是否展示常用链接。",
        "expected": "右键状态栏可隐藏和重新启用入口，重启后保留显示选择。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生状态栏支持同一入口和显示偏好迁移后可撤掉适配。"
      },
      "open": {
        "label": "打开已保存的地址",
        "type": "Monica 功能扩展",
        "origin": "直接从项目链接访问网页。",
        "expected": "点击时在内置浏览器打开保存的地址。按住 Shift 和 Ctrl（Mac 用 Cmd）点击时交给系统浏览器。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生入口支持两种打开方式且能读回已保存的地址后可撤掉适配。",
        "conditions": {
          "internal": "普通单击保存的地址",
          "external": "按 Shift 和 Ctrl 或 Cmd 单击"
        }
      },
      "copy": {
        "label": "复制常用链接",
        "type": "Monica 功能扩展",
        "origin": "无需打开网页即可分享完整地址。",
        "expected": "复制后剪贴板内容与保存的完整地址一致，并能看到结果提示。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生入口支持复制完整地址并反馈结果后可撤掉适配。"
      },
      "storage": {
        "label": "升级或清理工作树后保留常用链接",
        "type": "Monica 功能扩展",
        "origin": "链接过去放在工作树内，清理目录时可能一同消失。现在按仓库路径和连接保存到应用数据。",
        "expected": "本机首次读取会导入旧列表并保留原件，重启不再用旧值覆盖编辑结果。同一项目的工作树共用一份，清理工作树后仍在。数据损坏或写入失败时能看到原因，不会把旧记录覆盖成空列表。",
        "source": "11ef59ae17b",
        "owner": "Monica",
        "exit": "原生支持按项目保存、无损迁移、跨工作树共享和错误保护。",
        "conditions": {
          "migrate": "旧文件只导入一次且原件不变",
          "cleanup": "清理工作树后仍能打开链接",
          "shared": "同仓不同工作树共用",
          "failure": "读写失败保留原件并提示"
        },
        "dependencies": {
          "quickLinksProjectKey": "同一仓库路径在不同连接下可能属于不同项目。"
        }
      },
      "defaults": {
        "label": "保留默认链接和自定义名称",
        "type": "Monica 功能扩展",
        "origin": "在第一次添加链接之前也能快速去 W3 和会议空间。",
        "expected": "未登录时可去 W3 登录，已登录时可到 W3 首页，会议空间可见。已有相同地址时保留用户名称，不重复添加。",
        "source": "11ef59ae17b",
        "owner": "Monica",
        "exit": "不再提供内网默认入口，或原生支持按登录状态添加默认项且不覆盖个人修改。",
        "conditions": {
          "signedOut": "未登录时提供 W3 登录和会议空间",
          "signedIn": "已登录时提供 W3 首页和会议空间",
          "existing": "已有相同地址时保留个人命名"
        }
      }
    }
  },
  "M160": {
    "feature": "区分不同项目的同名版本",
    "intent": "我想按项目查看同名版本，切换工作区或任务时不串到另一个项目。",
    "changes": {
      "project": {
        "label": "按项目展开同名版本",
        "type": "Monica 功能扩展",
        "origin": "同名版本只靠版本号不能判断所属项目。",
        "expected": "两个项目各列自己的同名版本，折叠一处不影响另一处。进入所选版本里的工作树时，活动项目和目录与所选项目一致。",
        "source": "996",
        "owner": "Monica",
        "exit": "上游能按项目隔离同名版本与工作树时可撤。",
        "conditions": {
          "folders": "两个项目均有同名版本，交替展开和折叠",
          "trees": "从两个项目的同名版本分别打开绑定树"
        }
      },
      "tasks": {
        "label": "只看所选项目的版本任务",
        "type": "Monica 功能扩展",
        "origin": "从版本进入任务时可能沿用上一个项目的筛选。",
        "expected": "只列所选项目该版本的议题，排除同项目其他版本和另一项目同名版本。切回后仍是所选项目的版本和原树。",
        "source": "455",
        "owner": "Monica",
        "exit": "原生任务按项目和版本联合筛选且返回保留原上下文时可撤。",
        "conditions": {
          "scope": "从两个项目的同名版本分别进入任务",
          "back": "从任务切回原项目的版本工作区"
        },
        "dependencies": {
          "openVersionTasksFromWorkspace": "从选中的工作树取得项目和宿主，和版本一起决定任务范围。"
        }
      }
    }
  },
  "M193": {
    "feature": "核对团队绑定",
    "intent": "我要先认准同名群，再确认自己将修改哪一条绑定。",
    "changes": {
      "menu": {
        "label": "在菜单辨认同名群",
        "type": "Monica 独立新增",
        "origin": "只列群名时，选群前无法分辨同名团队。",
        "expected": "同名群各有一行，分别标出对应群 ID。",
        "source": "7733879886d",
        "owner": "Monica",
        "exit": "菜单改用同样能唯一辨认群的标识并获认可后，可撤此显示要求。"
      },
      "identity": {
        "label": "核对群和群空间",
        "type": "Monica 独立新增",
        "origin": "群号和存放目录的空间号不同，只看群名容易改错目录。",
        "expected": "详情同时显示所选群名、群 ID 和群空间 ID，均与该群实际目录一致。",
        "source": "1097",
        "owner": "Monica",
        "exit": "团队目录不再按群和群空间配对定位时重新评估。",
        "conditions": {
          "primary": "打开首个绑定的群。",
          "additional": "打开另一个同名群，不能沿用首个群的详情。"
        },
        "dependencies": {
          "TeamSettingsIdentity": "按目录的两项 ID 匹配绑定名称，切群时要同时核对两项。"
        }
      },
      "edit": {
        "label": "从当前详情进入修改页",
        "type": "Monica 独立新增",
        "origin": "多个绑定共用弹窗，修改入口要跟随本次打开的群。",
        "expected": "两条详情都能点「修改团队」进入单选修改页，取消回到原群。",
        "source": "1119",
        "owner": "Monica",
        "exit": "取消本机逐群修改能力时可撤。"
      }
    }
  },
  "M194": {
    "feature": "只读连接的项目列表",
    "intent": "我要让只读同伴看见团队项目，个人项目的名称和图标都留在自己的电脑上。",
    "changes": {
      "list": {
        "label": "只返回团队项目",
        "type": "Orca 原生改造",
        "origin": "仅隐藏侧栏选项仍会把私人项目资料送到同伴电脑。",
        "expected": "只读连接收到的项目列表和可选项目都只含主机明确标为团队的可见项目。",
        "source": "1096",
        "owner": "Monica",
        "exit": "上游能在主机端按相同项目类型和访问权限筛选列表时可撤。",
        "conditions": {
          "personal": "排除个人项目。",
          "unset": "排除未设置类型的旧项目。",
          "changed": "团队改为个人后刷新，旧项目从列表消失。"
        },
        "dependencies": {
          "buildRepoListReply": "repo.list 的团队只读分支先筛项目再生成快照，检查实际返回值。"
        }
      },
      "icons": {
        "label": "图标跟随可见项目",
        "type": "Orca 原生改造",
        "origin": "图标索引单独返回，筛掉项目后仍可能泄露其图标。",
        "expected": "同伴收到的图标索引保留团队项目图标，排除个人、未设类型及已转为个人的项目图标。",
        "source": "1096",
        "owner": "Monica",
        "exit": "上游能让只读图标索引始终跟随同一份过滤后列表时可撤。",
        "conditions": {
          "initial": "首次读取混合类型的项目。",
          "changed": "已有图标的项目改为个人后刷新。"
        },
        "dependencies": {
          "repoIconFeedKey": "按项目实际的图标键核对 repoIconIds，不能只看界面有没有画出图标。"
        }
      },
      "directory": {
        "label": "移出群后保留团队项目访问",
        "type": "Monica 功能扩展",
        "origin": "群内登记控制发现与分区，同伴已有的主机权限独立生效。",
        "expected": "移出唯一登记的群后，仍标为团队的项目离开该群分区，仍可从已有只读连接列出。",
        "source": "1119",
        "owner": "Monica",
        "exit": "若明确改为按群授权，再按新权限规则替换。"
      }
    }
  },
  "M198": {
    "feature": "批量绑定团队",
    "intent": "我想一次加入多个团队，有群读不到时只处理失败的群。",
    "changes": {
      "multi": {
        "label": "首次连接时多选群",
        "type": "Monica 独立新增",
        "origin": "逐群添加要反复打开设置。",
        "expected": "换搜索词后保留先前选择和正确总数。多个群全部成功后回到项目墙，重启仍能逐个打开。",
        "source": "1119",
        "owner": "Monica",
        "exit": "取消首次多选或有等效批量入口且持久化行为一致时可撤。",
        "conditions": {
          "selection": "跨搜索词勾选多个群。",
          "saved": "首次多选全部成功，重启后逐个核对。"
        }
      },
      "retry": {
        "label": "只重试失败的群",
        "type": "Monica 独立新增",
        "origin": "一批群中可能只有部分目录可读，不能丢失成功项或重新提交整批。",
        "expected": "留在选群页，列出失败群和错误原因。仅保存成功项，下次提交只读取失败项。恢复后重启，各群均只有一条可用绑定。",
        "source": "1119",
        "owner": "Monica",
        "exit": "替代流程能逐群保留成功项、准确重试且重启不丢失时可撤。",
        "conditions": {
          "partial": "首尾成功，中间失败，成功群不再待选。",
          "all": "全部失败，绑定列表仍为空，所有选择保留。"
        },
        "dependencies": {
          "fetchAndPersistTeamDirectory": "目录读回成功才写入本机绑定，首个绑定与追加绑定分别保存。",
          "enterTeam": "逐群收集失败项，核对重试提交与后台主机同步时要区分请求来源。"
        }
      },
      "duplicate": {
        "label": "追加时禁止重复添加",
        "type": "Monica 独立新增",
        "origin": "已绑定群也会出现在可见群列表里。",
        "expected": "追加时已有群标为「已添加」且不能选择，其他未绑定群仍可单选添加。",
        "source": "1119",
        "owner": "Monica",
        "exit": "不再提供追加入口或由统一选群器保证相同防重行为时可撤。"
      }
    }
  },
  "M199": {
    "feature": "分群登记和展示项目",
    "intent": "我想让各群只看到登记给它的来源，同时能在同一张卡片找到可用的同仓副本。",
    "changes": {
      "register": {
        "label": "只登记到选定群",
        "type": "Monica 功能扩展",
        "origin": "同一个项目可供多个群使用，每个群有自己的目录。",
        "expected": "只向当前群写入所选来源，保留已存在的其他登记。另一群刷新不改变写入目标，重新打开后两群各自保留选择。",
        "source": "1119",
        "owner": "Monica",
        "exit": "取消分群登记，或原生目录能按群隔离并保留并发新增时可撤。"
      },
      "wall": {
        "label": "按来源归入群卡",
        "type": "Monica 功能扩展",
        "origin": "只看仓库地址会把另一群的登记带过来，先筛主机又会丢掉登记依据。",
        "expected": "明确登记的副本只出现在对应群。未登记的可见团队副本随同仓的每张群卡显示，不补写目录。筛主机只改变可见来源，目录更新后按新归属显示。",
        "source": "1256",
        "owner": "Monica",
        "exit": "上游能按实际来源归群并保留未登记同仓副本的展示规则，或取消此归并时可撤。",
        "conditions": {
          "copies": "本机同一来源登记两群，远程同仓团队副本未登记",
          "location": "只看远程，隐藏本机登记来源",
          "changed": "撤下本机在乙群的登记，改由远程登记乙群"
        },
        "dependencies": {
          "matchTeamProjectSources": "用成员对应的主机、本机仓库编号和远端身份确认登记来源。",
          "useWallProjects": "先确定所有可见来源的群归属，再筛主机并补入未登记同仓副本。"
        }
      },
      "fallback": {
        "label": "分列无群项目和个人项目",
        "type": "Monica 功能扩展",
        "origin": "未入群的独立项目也需要在墙上找到。",
        "expected": "无对应群卡的团队项目只列在「团队项目」，个人项目只列在「个人项目」。按类型筛选只保留相应分区，恢复全部类型后两者都在。",
        "source": "1119",
        "owner": "Monica",
        "exit": "不再区分个人和团队项目，或原生分区能保留无群项目时可撤。",
        "conditions": {
          "sections": "未绑定群时查看全部类型",
          "team": "仅看团队项目",
          "personal": "仅看个人项目"
        }
      },
      "retry": {
        "label": "核对目录后再重试",
        "type": "Monica 功能扩展",
        "origin": "群空间写入时可能发生版本冲突，上传返回也不能证明已保存。",
        "expected": "明确提示未完成或无法确认，并给出刷新核对和重试路径。核对后再次登记不重复写入，也不覆盖别人的新记录。",
        "source": "1331",
        "owner": "Monica",
        "exit": "目录服务能等效处理版本冲突和写后核对，或取消群空间写入时可撤。",
        "conditions": {
          "version": "合并后上传前文件版本又变更",
          "readback": "上传后无法重新读取目录"
        }
      },
      "limited": {
        "label": "保留限流时的选择",
        "type": "Monica 功能扩展",
        "origin": "WeLink 拒绝登记时，重选整批项目容易漏项。",
        "expected": "提示请求过于频繁，原窗保留勾选并可稍后重试。恢复后所选项目各登记一次。",
        "source": "1331",
        "owner": "Monica",
        "exit": "停止批量登记，或登记入口已能在限流后原窗续办时可撤。"
      },
      "conflict": {
        "label": "整批拒绝已失效的选择",
        "type": "Monica 功能扩展",
        "origin": "合并前已有部分所选项目登记成功，另一端仍可能改变这些来源。",
        "expected": "提示冲突并要求刷新，不新增批内其他项目，不恢复旧登记或覆盖新来源。",
        "source": "1331",
        "owner": "Monica",
        "exit": "取消批量登记，或目录服务原子校验整批所需来源时可撤。",
        "conditions": {
          "removed": "合并前另一端撤销已选项目的登记",
          "replaced": "合并前另一端将已选项目换为同仓其他来源"
        },
        "dependencies": {
          "requiredProjects": "批量新增时把已匹配的所选登记传给主进程，合并最新目录时再次核对。"
        }
      },
      "merge": {
        "label": "合入并发新增的登记",
        "type": "Monica 功能扩展",
        "origin": "打开弹窗后，其他成员也能修改群目录。",
        "expected": "提交前读到其他成员新登记的无关项目时，保留该项目并新增本次选择。",
        "source": "1300",
        "owner": "Monica",
        "exit": "目录服务直接支持并发追加且保留已有来源时可撤。",
        "dependencies": {
          "writeTeamProjectRegistrations": "提交前按目标群重读最新目录，再合入本次所选来源。"
        }
      }
    }
  },
  "M200": {
    "feature": "版本工作区的团队筛选",
    "intent": "我要找到某个群在指定主机上的工作树，即使另一台主机上有同名分支也能打开正确的文件。",
    "changes": {
      "filter": {
        "label": "组合筛选团队、主机和项目",
        "type": "Orca 原生改造",
        "origin": "同仓的不同主机副本可能分别登记给不同的群。",
        "expected": "只列出三项同时匹配的工作树，没有共同来源时结果为空。更改工作区筛选不改变墙上分区或主机授权。",
        "source": "1119",
        "owner": "Monica",
        "exit": "原生工作区能按群登记来源独立组合筛选且不改变授权时可撤。",
        "conditions": {
          "intersection": "所选群同一主机有两个项目，只选其中一个",
          "excluded": "同仓在另一主机只登记给别群"
        },
        "dependencies": {
          "useWorkspaceTeamSources": "按所选群和群空间匹配目录，取得实际登记来源，不沿用墙卡的未登记副本。",
          "worktreeMatchesWorkspaceTeam": "工作树的执行主机和仓库编号必须一起匹配。"
        }
      },
      "identity": {
        "label": "按实际工作树去重和打开",
        "type": "Orca 原生改造",
        "origin": "跨群重复登记和跨主机同名是两种不同情形。",
        "expected": "全部团队下同一棵树只列一次，不同主机上的同名树各有一行，打开后文件来自所点主机。",
        "source": "1119",
        "owner": "Monica",
        "exit": "原生多群列表能保留不同主机身份且同一工作树不重复时可撤。",
        "conditions": {
          "shared": "一棵树所在的来源同时登记到两个群",
          "hosts": "两台主机有同名仓和同名分支"
        }
      }
    }
  },
  "M205": {
    "feature": "侧栏项目层级",
    "intent": "项目和工作树多时能突出项目名，也能随时换回原来的布局。",
    "changes": {
      "hierarchy": {
        "label": "强调项目和下属工作区的层级",
        "type": "Orca 原生改造",
        "origin": "按项目分组时，用不同字号和缩进区分项目、群组与工作区。",
        "expected": "选择强调后，项目和群组标题为 14 像素半粗体，工作区标题为 12 像素，工作区及其会话缩进增加 10 像素，嵌套工作区不重复增加。经典卡片的状态点中心对齐项目名左缘。默认新版卡片有最小留白，普通项目下的首层卡片左内边距从 10 变为 19 像素。固定区、版本区和其他分组保持原样。",
        "source": "1171",
        "owner": "Monica",
        "exit": "原生项目分组支持等效的层级样式，嵌套群组和文件夹工作区的缩进也正确。",
        "conditions": {
          "project": "普通项目下主树和普通工作树使用新版卡片",
          "ungrouped": "取消分组后再按项目分组",
          "nested": "群组内有父子工作区，子工作区不重复缩进",
          "pinned": "固定区与普通项目同时可见",
          "version": "版本区与普通项目同时可见",
          "folder": "文件夹工作区及下属会话沿用项目层级缩进",
          "classic": "经典卡片状态点中心对齐项目名左缘",
          "other": "按状态分组时切换强调"
        },
        "dependencies": {
          "buildLineageRowProjection": "按项目分组时依据层级偏好判断工作区归属，文件夹单独识别，子工作区沿用父级缩进。"
        }
      },
      "preference": {
        "label": "在外观设置选择项目层级样式",
        "type": "Orca 原生改造",
        "origin": "将层级调整改为可选项，让默认布局继续沿用社区样式。",
        "expected": "默认沿用原字号和缩进。在「默认」和「强调」间切换立即生效，重启后保留选择，卡片样式不随之改变。未选择过的旧配置沿用默认。外观页可按中文或英文界面的选项名搜索。",
        "source": "1201",
        "owner": "Monica",
        "exit": "原生设置支持独立切换并能沿用用户上一次的选择。",
        "conditions": {
          "switch": "新配置下切换强调再恢复默认",
          "restart": "保留强调并重新启动同一配置",
          "upgrade": "旧配置没有保存过项目层级样式时使用默认",
          "search": "在桌面外观页用当前界面语言搜索项目层级样式"
        }
      }
    }
  },
  "M215": {
    "feature": "Markdown 文件中的内嵌图片",
    "intent": "直接阅读带内嵌插图的文档，同时保留对非图片数据和跳转链接的限制。",
    "changes": {
      "markdown": {
        "label": "显示 Markdown 插图",
        "type": "Orca 原生缺陷修复",
        "origin": "原预览过滤了以图片数据直接嵌入的插图。",
        "expected": "Markdown 图片语法中的有效 Base64 图片能解码并在预览中显示。",
        "source": "1263",
        "owner": "Monica",
        "exit": "上游文件预览能显示相同图片格式且仍限制非图片数据和链接后，可移除对应转换。"
      },
      "html": {
        "label": "显示 HTML 插图",
        "type": "Orca 原生缺陷修复",
        "origin": "嵌在文档里的 HTML 图片还要经过 HTML 内容过滤。",
        "expected": "HTML 图片标签中的有效 Base64 图片也能解码并显示。",
        "source": "1263",
        "owner": "Monica",
        "exit": "上游 HTML 过滤与预览都能保留受支持的图片且不放宽其他来源时，可移除本地适配。"
      },
      "source": {
        "label": "过滤非图片数据",
        "type": "Orca 原生缺陷修复",
        "origin": "内嵌图片只接受指定的图片类型和 Base64 编码。",
        "expected": "非图片数据不能作为图片加载，同一篇文档中的有效插图不受影响。",
        "source": "1263",
        "owner": "Monica",
        "exit": "上游对两种写法都限制图片类型与编码且能显示允许的图片时，可移除本地过滤。",
        "conditions": {
          "markdown": "Markdown 图片引用纯文本数据",
          "html": "HTML 图片引用纯文本数据",
          "encoding": "两种图片语法引用未按 Base64 编码的 SVG"
        }
      },
      "link": {
        "label": "限制数据链接",
        "type": "Orca 原生缺陷修复",
        "origin": "显示图片的例外仅适用于图片来源，不能扩展到可点击链接。",
        "expected": "相同图片数据用作链接时不能跳转，普通链接仍保留正常目标。",
        "source": "1263",
        "owner": "Monica",
        "exit": "原生支持内嵌图片且继续限制数据链接、保留普通链接时，随图片适配一起退出。",
        "conditions": {
          "markdown": "Markdown 链接指向内嵌图片数据",
          "html": "HTML 链接指向内嵌图片数据"
        }
      }
    }
  },
  "M219": {
    "feature": "首次绑定团队后的项目登记",
    "intent": "我只绑定一个群时想马上登记项目，批量绑定时想先回项目墙查看各群。",
    "changes": {
      "single": {
        "label": "单群绑定后直接配置",
        "type": "Monica 功能扩展",
        "origin": "只选一个群时，成员已经指定要配置的团队。",
        "expected": "成功读回后原弹窗直接显示所选群的成员、主机和项目登记入口，无需返回项目墙再选群。",
        "source": "1248",
        "owner": "Monica",
        "exit": "取消首次单群连续配置，或原生绑定后可在同一窗口继续登记时可撤。",
        "dependencies": {
          "openBoundTeam": "按待绑定的群数决定是否显示刚读回的群详情。"
        }
      },
      "name": {
        "label": "已登记多仓项目优先显示名片名",
        "type": "Monica 功能扩展",
        "origin": "目录中的登记名可能仍是本机文件夹名。",
        "expected": "已登记多仓项目有可读名片时，团队项目目录优先显示名片名。",
        "source": "1248",
        "owner": "Monica",
        "exit": "目录与名片已统一名称来源，或不再展示多仓登记时可撤。",
        "dependencies": {
          "useTeamProjectRegistration": "按共享项目地址找到对应名片名，替换展示用的登记名。"
        }
      },
      "many": {
        "label": "多群全部绑定后返回项目墙",
        "type": "Monica 功能扩展",
        "origin": "多选时没有指定首先配置哪一个群。",
        "expected": "全部成功才自动关闭弹窗。若某群读取失败，保留失败的选择供重试，已成功的群不丢失。",
        "source": "1248",
        "owner": "Monica",
        "exit": "取消多选绑定，或原生入口能区分全成功与部分失败并续办时可撤。",
        "conditions": {
          "all": "初次选择的群全部读取成功",
          "partial": "同批有一个群未能读回"
        }
      }
    }
  },
  "M221": {
    "feature": "从群和已连接主机发现多仓项目",
    "intent": "即使甲的电脑关机，我也想从群里查看已提交的资料。重新连上甲后，同一项目只显示一次。",
    "changes": {
      "discover": {
        "label": "从任一来源读已提交资料",
        "type": "Monica 功能扩展",
        "origin": "群成员可能从未连接过持有人的电脑，也没有业务仓副本。",
        "expected": "乙能在对应分区打开项目，看到通用区已提交的版本，看不到甲仅在本机保存的新稿。乙无需克隆业务仓。",
        "source": "1248",
        "owner": "Monica",
        "exit": "两条来源都能独立打开正式资料，且无需业务仓副本时可撤此适配。",
        "conditions": {
          "host": "甲只设为团队项目，乙仅连接甲的主机",
          "group": "甲已向群登记，乙仅绑定该群，甲的主机离线"
        },
        "dependencies": {
          "registerTeamProjectHandler": "主机目录与群目录只提供项目线索，正式资料还要通过主进程从通用区读取。"
        }
      },
      "visibility": {
        "label": "保留个人项目的可见范围",
        "type": "Orca 原生改造",
        "origin": "父目录即使已有共享资料编号，也可能仍是个人项目。",
        "expected": "乙看得到甲设为团队项目的父目录，看不到甲未登记且仍为个人的对照项目。",
        "source": "1248",
        "owner": "Monica",
        "exit": "主机目录能按父目录可见性独立过滤，且共享编号不会扩大可见范围时可撤本地判断。",
        "dependencies": {
          "pairedProjectId": "已连接主机上的独立父目录必须同时标为团队项目并带有效共享编号才能作为共享项目来源。"
        }
      },
      "merge": {
        "label": "同群只留一张卡并保留主机来源",
        "type": "Monica 功能扩展",
        "origin": "同一个父目录可由群目录和主机目录同时提供。",
        "expected": "对应群只有一张项目卡，仍能找到甲的主机来源，「团队项目」不再重复列出。重启后项目编号和来源不变。",
        "source": "1248",
        "owner": "Monica",
        "exit": "项目墙能按群和共享编号合并来源并在重启后恢复时可撤此适配。",
        "dependencies": {
          "useWallProjectLinks": "根据群和共享编号归并，再把已连接主机的来源放回群卡。",
          "workbenchProjectId": "甲的父目录须持久保存和群登记一致的共享编号。"
        }
      }
    }
  },
  "M230": {
    "feature": "按业务仓远端识别同一个多仓项目",
    "intent": "同事添加相同的仓库时，即使 GitHub 地址大小写不同，也能接着使用原项目的资料。",
    "changes": {
      "github": {
        "label": "识别 GitHub.com 同源仓",
        "type": "Monica 功能扩展",
        "origin": "一个仓的拼写变化可能导致部分冲突，全部变化则可能重复创建项目。",
        "expected": "本机识别出原项目的两个成员。乙登记后沿用甲的共享编号和正式资料，不报部分冲突，也不新增共享项目。",
        "source": "1248",
        "owner": "Monica",
        "exit": "本机与通用区都能忽略 GitHub.com 的所有者和仓库名大小写并复用原项目时可撤此适配。",
        "conditions": {
          "one": "只改变一个仓的所有者和仓库名大小写",
          "all": "两个仓的所有者和仓库名大小写都改变"
        },
        "dependencies": {
          "projectExecutionRepos": "按正式清单重新匹配本机代码仓，不靠本机目录名。",
          "createProjectStore": "通用区按仓库集合找已提交项目，核对本机命中不能替代登记结果。"
        }
      },
      "codehub": {
        "label": "区分 CodeHub 端口与路径",
        "type": "Monica 功能扩展",
        "origin": "旧清单可能带传输端口。把 GitHub 的大小写规则用于其他平台会把不同路径当成同一个仓。",
        "expected": "只改传输端口仍匹配原仓，路径大小写不同的本机仓不归入该项目。",
        "source": "1248",
        "owner": "Monica",
        "exit": "本机和通用区均能兼容旧端口写法，并保留 CodeHub 路径大小写时可撤此适配。",
        "dependencies": {
          "canonicalManifest": "通用区读取历史清单时也要去掉传输端口，保留路径原文。"
        },
        "conditions": {
          "path": "本机另有路径只差大小写的仓库",
          "port": "旧清单带端口，本机同路径仓使用不同端口"
        }
      }
    }
  },
  "M233": {
    "feature": "工作区标签管理",
    "intent": "清理当前标签右侧的内容，同时保留左侧和另一分栏的工作。",
    "changes": {
      "right": {
        "label": "只关闭同组右侧标签",
        "type": "Orca 原生改造",
        "origin": "把已有的按方向关闭操作接到终端、聊天、编辑器和浏览器标签的右键菜单。",
        "expected": "没有可关闭的标签时置灰。取消时全部保留，确认后只关同组右侧可关闭的标签，保留当前、左侧、固定标签和其他分组，沿用原有草稿保护。",
        "source": "1307",
        "owner": "Monica",
        "exit": "原生四类标签菜单都支持关闭同组右侧标签，候选过滤、置灰、批量确认和草稿保护一致。",
        "conditions": {
          "browser": "浏览器标签发起，先取消再确认，另有分栏和待发批注",
          "terminal": "终端标签发起并取消",
          "editor": "编辑器标签发起并取消",
          "chat": "聊天标签发起并取消",
          "pinned": "右侧同时有固定标签和普通标签",
          "empty": "已在同组最右侧",
          "protected": "右侧只剩有待发批注的网页"
        },
        "dependencies": {
          "CloseTabsToRightMenuItem": "四类菜单先排除机器人主聊天和待发批注，再按显示顺序判断能否关闭。",
          "useTabGroupCloseScopeCommands": "按同组显示顺序用 directionalCloseIds 排除固定标签，确认后执行批量关闭，需复核草稿仍受保护。"
        }
      }
    }
  },
  "M237": {
    "feature": "聊天图片预览",
    "intent": "看完图片后能明确地返回当前会话，避免误关 Monica 窗口。",
    "changes": {
      "backToChat": {
        "label": "从图片预览返回当前聊天",
        "type": "Orca 原生缺陷修复",
        "origin": "图片预览顶栏右侧的 × 前显示「关闭预览」，文字和图标共用一个按钮。",
        "expected": "点击「关闭预览」或按 Esc 退出图片预览，原会话保持打开，草稿文字和图片仍在。",
        "source": "db65f4f4284",
        "owner": "Monica",
        "exit": "Orca 图片预览提供与窗口关闭易于区分的返回入口，并通过原会话和草稿保留复验。"
      }
    }
  },
  "M236": {
    "feature": "Windows 窗口与任务栏",
    "intent": "同时使用 Orca 和 Monica 时，能认出并切回各自的窗口。",
    "changes": {
      "identity": {
        "label": "启动 Monica 并打开另一个窗口",
        "type": "Orca 原生改造",
        "origin": "原生打包身份和标题刷新沿用 Orca，Monica 在 Windows 上使用安装器的应用标识并单独设置显示名。",
        "expected": "运行标识与 Monica 安装器一致，应用名和主窗口基础标题为 Monica，副窗口保留原题并以 Monica 结尾。",
        "source": "4a89a1b4615",
        "owner": "Monica",
        "exit": "上游能按安装产品选择标识和名称，主副窗口刷新均保留正确品牌。"
      },
      "shortcuts": {
        "label": "升级后启动 Monica",
        "type": "Orca 原生改造",
        "origin": "安装器可能保留旧链接，启动时按目标和旧标识限定纠正范围。",
        "expected": "当前用户开始菜单和任务栏的 Monica.lnk 指向本安装且沿用 Orca 标识时更新标识，保留启动参数和图标，不改其他目标或自定义标识。",
        "source": "4a89a1b4615",
        "owner": "Monica",
        "exit": "安装升级能等效修复旧链接，且不改其他应用和自定义配置。"
      }
    }
  },
  "M235": {
    "feature": "Bot 主聊天后台运行清理",
    "intent": "结束残留后台运行后继续使用或清空主聊天，不丢失仍在处理任务的上下文。",
    "changes": {
      "retryStop": {
        "label": "在运行栏重试停止未结清的本机运行",
        "type": "Orca 原生缺陷修复",
        "origin": "停止失败或超时后重新核验进程是否退出；未知状态超过一小时也不隐藏本机重试入口。",
        "expected": "停止失败、进程仍在运行或无法确认时，未结清的本机运行仍可见、可重试，终端资源不释放。只有确认目标已退出或停止成功才结清并移除，重启后不恢复。",
        "source": "1323",
        "owner": "Monica",
        "exit": "Orca #69863 的等效方案通过一小时以上重试、精确身份核验、超时再探测和退出后结清复验。"
      },
      "clearWhenSettled": {
        "label": "后台工作结清后清空对话",
        "type": "Orca 原生缺陷修复",
        "origin": "忽略空运行栏标记，但在回合、子任务或派发未结清以及派发查询失败时拒绝清空。",
        "expected": "仍在运行、无法确认或查询异常时拒绝 /clear，保留原消息；仅剩空标记或后台工作结清且主聊天空闲时，/clear 可以执行。",
        "source": "1323",
        "owner": "Monica",
        "exit": "原生实现等效保护活跃任务和查询失败，并在确认结清后放行 /clear。"
      }
    }
  },
  "M001": {
    "feature": "Windows 安装向导",
    "intent": "我想选定安装目录，升级时保留原位置，也不误删其他文件。",
    "changes": {
      "choose": {
        "label": "选择安装位置",
        "type": "Orca 原生改造",
        "origin": "启用可选目录的安装向导。",
        "expected": "首次安装落在自选目录。同安装身份、同范围再次安装时沿用非默认目录，注册表位置不变，原处程序版本更新。",
        "source": "297",
        "owner": "Monica",
        "exit": "原生向导支持选址且能沿用旧版登记时可接管。",
        "conditions": {
          "first": "首次选择非默认目录",
          "upgrade": "同范围覆盖并核对程序版本"
        }
      },
      "guard": {
        "label": "避开存有其他文件的位置",
        "type": "Orca 原生改造",
        "origin": "仅有旧安装位置记录无法证明目录属于本产品。",
        "expected": "新装默认目录末级为 Monica。非空目录只有同范围安装路径、卸载记录与程序身份匹配才可覆盖。其余非空或无法确认安全的目录，交互提示改选空目录，静默安装失败，原文件不变。",
        "source": "1255",
        "owner": "Monica",
        "exit": "原生安装同时保护新目标和残留登记目录时可接管。",
        "conditions": {
          "default": "无登记时查看默认目录",
          "wizard": "交互选择非空目录",
          "silent": "静默指定非空目录",
          "stale": "仅剩位置登记，交互与静默均不得覆盖含 .git 的目录"
        }
      },
      "name": {
        "label": "辨认安装包和系统入口",
        "type": "Orca 原生改造",
        "origin": "沿用升级身份，替换用户看到的产品名。",
        "expected": "安装包名为 monica-windows-setup.exe。向导、开始菜单、桌面快捷方式和已安装应用列表显示 Monica。",
        "source": "817",
        "owner": "Monica",
        "exit": "产品名和制品名均可通过原生配置提供时可接管。",
        "conditions": {
          "package": "安装包文件名和向导",
          "start": "开始菜单",
          "desktop": "桌面快捷方式",
          "apps": "已安装应用列表"
        }
      },
      "tray": {
        "label": "从托盘打开应用",
        "type": "Orca 原生改造",
        "origin": "托盘也需使用当前产品名。",
        "expected": "悬停提示和右键菜单的打开项均标明 Monica。",
        "source": "874",
        "owner": "Monica",
        "exit": "托盘两处均按产品名显示时可接管。",
        "conditions": {
          "hover": "托盘悬停",
          "menu": "右键打开项"
        }
      },
      "icon": {
        "label": "辨认产品图标",
        "type": "Orca 原生改造",
        "origin": "安装包和程序使用产品图标。",
        "expected": "安装包和应用均显示 Monica 图标。",
        "source": "484",
        "owner": "Monica",
        "exit": "原生打包可分别带上正确图标时可接管。",
        "conditions": {
          "setup": "安装包",
          "app": "应用程序"
        }
      }
    }
  },
  "M002": {
    "feature": "升级保留配置和项目",
    "intent": "我想升级后直接回到原有项目，也能找回放在安装目录里的项目。",
    "changes": {
      "profile": {
        "label": "升级后打开原配置",
        "type": "Orca 原生改造",
        "origin": "固定正式包配置目录，和同机 Orca 隔离。",
        "expected": "新版继续从 %APPDATA% 下的 workbench 读回项目、工作区和偏好。同机 Orca 仍读自己的 orca 目录。",
        "source": "77530a2fe2c",
        "owner": "Monica",
        "exit": "升级仍读旧配置且不会与 Orca 混用时可接管。",
        "conditions": {
          "upgrade": "升级后读回原配置",
          "parallel": "同机两款应用各有不同项目"
        }
      },
      "keep": {
        "label": "保护旧安装目录下的项目",
        "type": "Orca 原生改造",
        "origin": "升级前暂存可能由用户创建的一级目录。",
        "expected": "旧安装根含 .git 或无法暂存时停止升级。除 resources、locales、swiftshader 外的一级目录整目录暂存，安装成功或失败均尝试放回原路径。重名时保留双方，旧目录旁可查 .user-keep- 备份和 RECOVERY.txt。范围不含根目录散文件和独立卸载。",
        "source": "1150",
        "owner": "Monica",
        "exit": "原生安装保护同范围目录、失败恢复和重名副本时可接管。",
        "conditions": {
          "root": "安装根含 .git",
          "blocked": "暂存失败",
          "move": "变更安装位置，核对普通目录和多仓工作树",
          "failure": "安装失败后的原路径",
          "collision": "恢复重名时核对双方和恢复说明"
        }
      }
    }
  },
  "M003": {
    "feature": "Windows 工作区和项目位置",
    "intent": "我想让新建项目和工作区避开程序目录，继续使用原先的安全位置。",
    "changes": {
      "workspace": {
        "label": "查看首次工作区位置",
        "type": "Orca 原生改造",
        "origin": "程序与工作区采用不同的默认目录。",
        "expected": "有 D 盘时首先尝试 D:/MonicaSpace/workspaces，无 D 盘时使用 ~/MonicaSpace/workspaces。必要时再试 ~/Documents/MonicaSpace/workspaces。",
        "source": "1255",
        "owner": "Monica",
        "exit": "原生支持相同盘符选择、目录与回退时可接管。",
        "conditions": {
          "drive": "有 D 盘",
          "home": "无 D 盘",
          "documents": "用户目录候选也冲突"
        }
      },
      "protect": {
        "label": "避开安装根及子目录",
        "type": "Orca 原生改造",
        "origin": "正式包通过最近存在的上级目录判断实际位置。",
        "expected": "跳过安装根、子目录和联接指入的位置。无法解析时不推荐，也不据此重写旧配置。安全旧值保留，冲突工作区替换，冲突的本机覆盖清除，不移动文件。",
        "source": "1150",
        "owner": "Monica",
        "exit": "原生对旧配置和联接提供同等保护时可接管。",
        "conditions": {
          "safe": "旧配置、备份或自选位置安全，含相似前缀",
          "workspace": "已有工作区与安装位置冲突",
          "override": "本机工作树覆盖值冲突",
          "junction": "联接指入安装目录，下级尚未创建",
          "broken": "联接失效"
        }
      },
      "project": {
        "label": "查看新建项目位置",
        "type": "Orca 原生改造",
        "origin": "本机项目推荐与工作区位置联动。",
        "expected": "优先取本机覆盖。绝对路径末级为 workspaces 时取同级 projects，其他绝对目录沿用。相对路径或建议与安装冲突时依次试 ~/MonicaSpace/projects 和 ~/Documents/MonicaSpace/projects。无安全候选留空，远端不变。",
        "source": "1255",
        "owner": "Monica",
        "exit": "原生项目推荐满足本机优先级、回退和远端隔离时可接管。",
        "conditions": {
          "override": "有独立本机覆盖",
          "sibling": "工作区末级为 workspaces",
          "custom": "其他绝对路径",
          "fallback": "相对路径或安装冲突",
          "empty": "没有安全候选",
          "remote": "远端主机位置对照"
        }
      }
    }
  },
  "M004": {
    "feature": "产品和宿主版本",
    "intent": "我想核对正在运行的 Monica 版本，并确认插件是否兼容。",
    "changes": {
      "identity": {
        "label": "核对名称与版本",
        "type": "Orca 原生改造",
        "origin": "产品版和上游内核版可分别演进。",
        "expected": "菜单和关于显示 Monica，产品版本与 Orca 基线分开显示。",
        "source": "813",
        "owner": "Monica",
        "exit": "原生可分别显示产品身份和内核版本时可接管。",
        "conditions": {
          "menu": "主窗口菜单",
          "about": "关于",
          "updates": "更新页"
        }
      },
      "plugin": {
        "label": "安装标明宿主版本的插件",
        "type": "Orca 原生改造",
        "origin": "产品版号不能替代插件宿主的能力版本。",
        "expected": "按实际宿主版本判断插件是否兼容。",
        "source": "912",
        "owner": "Monica",
        "exit": "原生按宿主而非产品版本判断兼容时可接管。"
      }
    }
  },
  "M005": {
    "feature": "正式版清单就绪检查",
    "intent": "我希望等最新版本准备好再升级，避免先装一次较旧版本。",
    "changes": {
      "latest": {
        "label": "等待最新版可下载",
        "type": "Orca 原生改造",
        "origin": "正式渠道不回退到前一份可用清单。",
        "expected": "清单未就绪时提示稍后再检查，不推荐较早一版，后台会重新检查。最新清单可用后，提示最新正式版。",
        "source": "693",
        "owner": "Monica",
        "exit": "原生在最新清单缺失时同样提示等待并复查时可接管。",
        "conditions": {
          "pending": "最新清单缺失，前一版仍可下载",
          "ready": "补齐最新清单后等后台复查"
        }
      }
    }
  },
  "M006": {
    "feature": "手动升级和重启前保存",
    "intent": "我想自己选择重启时间，不丢掉任何一个窗口的草稿。",
    "changes": {
      "manual": {
        "label": "手动下载后决定重启时间",
        "type": "Orca 原生改造",
        "origin": "下载完成与开始安装分开。",
        "expected": "下载完成后仍能输入，直接或最小化再展开后点击「升级并重启」才开始安装。",
        "source": "1140",
        "owner": "Monica",
        "exit": "原生手动下载也等待明确重启操作时可接管。",
        "conditions": {
          "direct": "继续输入再点击",
          "restore": "最小化再展开后点击"
        }
      },
      "install": {
        "label": "完成安装并自动启动",
        "type": "Orca 原生改造",
        "origin": "应用内升级减少重复确认。",
        "expected": "保存通过后前台显示进度，不再询问关闭进程、安装范围或完成，成功自动启动。重启后版本和会话正确。",
        "source": "1140",
        "owner": "Monica",
        "exit": "原生可无重复确认完成同范围安装并重启时可接管。"
      },
      "save": {
        "label": "处理发起窗口的保存失败",
        "type": "Orca 原生改造",
        "origin": "未保存状态须由本窗口决定。",
        "expected": "提示未保存状态，重试成功或明确放弃才继续安装。",
        "source": "801",
        "owner": "Monica",
        "exit": "原生同样等待重试或本人放弃时可接管。",
        "conditions": {
          "retry": "重试保存成功",
          "discard": "明确放弃本窗未保存状态"
        }
      },
      "windows": {
        "label": "等待其他窗口保存成功",
        "type": "Orca 原生改造",
        "origin": "发起窗不能代替其他窗口放弃草稿。",
        "expected": "副窗保存失败时中止安装，发起窗提示未完成所有窗口的重启准备并可重试。副窗恢复输入并保留草稿。全部保存成功后重启，分别读回两窗草稿。",
        "source": "1117",
        "owner": "Monica",
        "exit": "原生逐窗确认、失败解锁且重启保留两窗草稿时可接管。",
        "conditions": {
          "blocked": "副窗失败，主窗不能代为放弃",
          "unlock": "副窗仍能编辑原草稿",
          "restart": "重试成功后分别读回两份草稿"
        }
      },
      "process": {
        "label": "手动覆盖安装时关闭目标程序",
        "type": "Orca 原生改造",
        "origin": "按安装路径限制进程清理范围。",
        "expected": "安装器静默清理目标目录进程，其他目录同名进程继续运行。",
        "source": "1140",
        "owner": "Monica",
        "exit": "原生按目标路径安全清理进程时可接管。"
      }
    }
  },
  "M007": {
    "feature": "首次启动引导",
    "intent": "添加要管理的项目，按需对接团队成员的 Bot，然后进入工作区。",
    "changes": {
      "projects": {
        "label": "从首装向导添加项目",
        "type": "Monica 功能扩展",
        "origin": "在首次设置中复用项目墙的添加弹窗，用户可以连续添加项目，无需先区分个人和团队。",
        "expected": "「添加项目」打开项目墙同款弹窗，取消后留在当前步骤，添加成功后下方列出项目名称和路径，可继续添加。",
        "source": "7b54f7fc7a",
        "owner": "Monica",
        "exit": "原生首装向导支持在同一步连续添加并核对项目，取消和添加后均保留向导。",
        "conditions": {
          "retry": "取消添加后留在当前步骤",
          "added": "连续添加后核对项目名称和路径"
        }
      },
      "team": {
        "label": "在团队设置中按需绑定 WeLink 群",
        "type": "Monica 功能扩展",
        "origin": "为方便对接团队成员的 Bot，在添加项目后提供可选的 PL 群绑定，沿用团队目录同步流程。",
        "expected": "登录 W3 并完成 WeLink 鉴权后直接选群，不重复提示登录成功。选好群后点「去工作区」提示先绑定或取消选择。已绑定群列在表单下方，可继续添加其他群，不自动分享本机链接。",
        "source": "7b54f7fc7a",
        "owner": "Monica",
        "exit": "首装不再提供团队接入，或原生向导能按相同授权和分享边界完成可选的群绑定。",
        "conditions": {
          "login": "在团队设置补齐登录后返回",
          "pending": "选择后尚未绑定时提示先绑定或取消",
          "bound": "绑定完成后显示群名且不自动分享主机",
          "more": "绑定第一个群后继续选另一个群"
        }
      },
      "workspace": {
        "label": "从团队设置进入工作区",
        "type": "Orca 原生改造",
        "origin": "让未使用 WeLink 的用户也能完成首次设置，首装末步直接切换到工作区。",
        "expected": "未选群、取消选择或完成绑定后，点「去工作区」关闭向导并显示工作区，不再出现工作区设置步骤，不自动创建会话。",
        "source": "7b54f7fc7a",
        "owner": "Monica",
        "exit": "原生向导可在可选的团队设置后直接进入工作区，且无需创建会话。",
        "conditions": {
          "noTeam": "未选择群",
          "cancelled": "取消已选群",
          "bound": "已经完成绑定"
        },
        "dependencies": {
          "OnboardingFlow": "由团队设置进入工作区，旧版单独的工作区设置页已移除。"
        }
      },
      "guide": {
        "label": "按有无项目显示第一条工作区提示",
        "type": "Monica 功能扩展",
        "origin": "首装时可以跳过添加项目，工作区引导要能从用户当前进度开始。",
        "expected": "还没有项目时先提示「添加你的第一个项目」。已有项目时直接指向项目旁的「＋」，说明可新建独立工作区。接下来引导恢复会话。只有创建入口可用且还没有 Bot 时才提示创建 Bot。",
        "source": "1369",
        "owner": "Monica",
        "exit": "原生引导能按当前项目状态定位首个可用操作，并引导恢复会话和创建 Bot。",
        "conditions": {
          "empty": "没有项目时从添加项目开始",
          "added": "已有项目时从新建工作区开始"
        }
      }
    }
  },
  "M008": {
    "feature": "首次集成与入门清单",
    "intent": "我想按自己使用的平台连接代码托管，稍后再配置 WeLink。",
    "changes": {
      "wizard": {
        "label": "从向导查看和登录集成",
        "type": "Orca 原生改造",
        "origin": "即使本机已有工具也需要确认登录状态。",
        "expected": "首装即使两种工具都已安装仍显示集成。首装点击登录后命令自动提交，检查结束后各项状态与本机一致。",
        "source": "1a95faad764",
        "owner": "Monica",
        "exit": "上游向导可保留该步骤，并按本机实际状态提供三种登录时可移除适配。",
        "conditions": {
          "installed": "两种代码托管工具都已安装",
          "github": "首装登录 GitHub",
          "codehub": "首装登录 CodeHub",
          "welink": "首装登录 WeLink"
        }
      },
      "skip": {
        "label": "稍后连接 WeLink",
        "type": "Monica 功能扩展",
        "origin": "使用代码托管不必先绑定 WeLink。",
        "expected": "跳过 WeLink 可继续，稍后仍能从设置单独连接。",
        "source": "415915f760c",
        "owner": "Monica",
        "exit": "向导取消 WeLink 接入或原生支持可选配置时可撤掉适配。"
      },
      "checklist": {
        "label": "核对入门清单中的任务与评审",
        "type": "Orca 原生改造",
        "origin": "入门清单按能否使用任一代码托管平台判断准备情况。",
        "expected": "GitHub 或 CodeHub 任一已安装且已登录就满足任务与评审的连接要求，首次启动仍显示集成步骤。",
        "source": "c2cc9710711",
        "owner": "Monica",
        "exit": "原生清单支持两种平台任选其一时可撤掉适配。",
        "conditions": {
          "github": "仅 GitHub 登录",
          "codehub": "仅 CodeHub 登录"
        }
      }
    }
  },
  "M010": {
    "feature": "探索 Monica",
    "intent": "我想先看演示，再找到实际操作页面。",
    "changes": {
      "journeys": {
        "label": "查看五段工作旅程",
        "type": "Monica 独立新增",
        "origin": "入门目录按实际工作顺序组织内容，避免把仍在建设的部分当成可用功能。",
        "expected": "可分章节查看已有演示，从介绍进入真实页面，建设中的内容有明确说明。",
        "source": "cdbe3189252",
        "owner": "Monica",
        "exit": "不再提供独立探索目录时可申请退出。",
        "conditions": {
          "direction": "明确方向",
          "plan": "制定计划",
          "build": "构建交付",
          "acceptance": "版本验收",
          "outcome": "查看效果"
        }
      }
    }
  },
  "M011": {
    "feature": "问 Monica",
    "intent": "我想在不同项目继续同一次答疑，并从回答直接到达目标。",
    "changes": {
      "conversation": {
        "label": "从帮助打开专用答疑 Bot",
        "type": "Monica 功能扩展",
        "origin": "答疑角色跨项目复用，需要回到原对话。",
        "expected": "首次选择智能体后进入专用 Bot。再次打开或切换项目后能接着原对话聊，问候不重复。",
        "source": "c6fab3b1b35",
        "owner": "Monica",
        "exit": "原生支持跨项目复用专用答疑角色和首次问候时可移除适配。",
        "conditions": {
          "first": "首次选择智能体",
          "again": "重复打开",
          "switch": "切换项目后再打开"
        },
        "dependencies": {
          "MONICA_SUPPORT_ROLE": "按角色找原 Bot，不能仅按显示名识别。"
        }
      },
      "destination": {
        "label": "从回答打开对应位置",
        "type": "Monica 功能扩展",
        "origin": "回答中的目标需要按用户选择定位，重名时不能猜测。",
        "expected": "页面、演示和跟做链接打开对应入口，目标同名时先让人选择。",
        "source": "669190e2fe8",
        "owner": "Monica",
        "exit": "不再使用答疑导航链接或原生能区分同名目标时可撤掉适配。",
        "conditions": {
          "page": "打开页面",
          "demo": "播放演示",
          "guide": "开始跟做",
          "ambiguous": "多个同名目标"
        }
      }
    }
  },
  "M012": {
    "feature": "Cursor Bot 断线帮助",
    "intent": "我想让答疑助手查到当前安装版的 Cursor 网络排障说明。",
    "changes": {
      "cursor": {
        "label": "读取 Cursor 断线章节",
        "type": "Monica 功能扩展",
        "origin": "排障步骤要与实际运行的 CLI 版本和主机对应。",
        "expected": "工具输出可读到「Cursor Bot 对话遇到网络中断」，涵盖实际执行主机、实际 CLI 路径和版本，以及调整后的验证。",
        "source": "ad854db3a53",
        "owner": "Monica",
        "exit": "随版指南不再承担 Cursor 排障或原生提供同等内容后可申请退出。",
        "dependencies": {
          "skills get bw": "须从 Bot 执行端的安装版 CLI 读取，不能用仓库原文代替。"
        }
      }
    }
  },
  "M013": {
    "feature": "本机知识库编辑",
    "intent": "我想在知识库直接改原仓库里的文档，输入不会落进终端。",
    "changes": {
      "focus": {
        "label": "从终端切到知识库编辑",
        "type": "Monica 功能扩展",
        "origin": "知识库的正文编辑器和原生终端共享同一窗口。",
        "expected": "输入只进入文档正文，终端没有收到这些字符。",
        "source": "77530a2fe2c",
        "owner": "Monica",
        "exit": "原生编辑器接管知识库输入且保留焦点隔离后可撤掉适配。"
      },
      "save": {
        "label": "保存到已登记的原仓库",
        "type": "Monica 独立新增",
        "origin": "用户需要在仓库内继续维护同一份文档。",
        "expected": "原仓库对应 Markdown 文件能独立读到新增文字，重新打开文档也显示保存的内容。",
        "source": "77530a2fe2c",
        "owner": "Monica",
        "exit": "知识库不再直接编辑本机仓库文件时可重审。",
        "conditions": {
          "disk": "独立读取原文件",
          "reopen": "从清单重新打开文档"
        },
        "dependencies": {
          "writeKnowledgeDocToRepo": "按当前登记仓库路径和所选文档路径保存。"
        }
      }
    }
  },
  "M016": {
    "feature": "桌面反馈",
    "intent": "我想从帮助和崩溃说明发送反馈，让维护人看到版本和附件。",
    "changes": {
      "route": {
        "label": "提交反馈和附件",
        "type": "Orca 原生改造",
        "origin": "反馈需要送达 Monica 的 WeLink 收集端。",
        "expected": "收集端能找到相应反馈和测试图片。",
        "source": "2051cd81a5a",
        "owner": "Monica",
        "exit": "原生支持指定 WeLink 收集端且附件可查时可撤掉提交适配。",
        "conditions": {
          "help": "从帮助提交",
          "crash": "从崩溃说明提交"
        }
      },
      "brand": {
        "label": "核对反馈产品与版本",
        "type": "Orca 原生改造",
        "origin": "反馈需要指出出现问题的具体产品和版本。",
        "expected": "帮助和崩溃反馈提示显示 Monica 及实际运行版本。",
        "source": "98e2b0ed2f3",
        "owner": "Monica",
        "exit": "原生反馈按当前产品和版本显示后可撤掉品牌适配。",
        "conditions": {
          "help": "帮助里的反馈",
          "crash": "崩溃说明里的反馈"
        }
      }
    }
  },
  "M017": {
    "feature": "项目墙刷新失败",
    "intent": "我想知道读数为什么缺失、怎样重试。",
    "changes": {
      "failure": {
        "label": "从刷新失败通知查看原因",
        "type": "Monica 功能扩展",
        "origin": "汇总失败需要指出下一步，同时避免详情泄露凭据。",
        "expected": "刷新结束显示「项目墙刷新失败」，提示检查主机连接后重试。展开详情可见失败阶段和原因，合成凭据被遮蔽，超长内容被截断。",
        "source": "28df3b805bc",
        "owner": "Monica",
        "exit": "项目墙改用等效的失败指引和脱敏详情后可撤掉此扩展。",
        "conditions": {
          "notice": "刷新结束后的提示",
          "detail": "展开长错误详情"
        }
      },
      "unknown": {
        "label": "查看未取得的指标",
        "type": "Monica 独立新增",
        "origin": "没有有效数据时无法判断项目状态。",
        "expected": "等待和失败后指标都保持未知，可从项目卡「读取问题」查看原因。",
        "source": "0763ff8f21c",
        "owner": "Monica",
        "exit": "项目墙不再展示这些指标时可申请退出。",
        "conditions": {
          "pending": "刷新尚未结束",
          "failed": "读取失败后查卡片原因"
        }
      }
    }
  },
  "M018": {
    "feature": "W3 登录与退出",
    "intent": "我想登录一次后继续访问内网，退出时一并清掉建木登录。",
    "changes": {
      "login": {
        "label": "复用 W3 会话",
        "type": "Monica 功能扩展",
        "origin": "内网网页需要专用登录，普通站点保持原账号。",
        "expected": "首页和从工作区另开的受保护内页都能复用 W3 登录。",
        "source": "2c79ea300a9",
        "owner": "Monica",
        "exit": "原生能在专用配置复用 W3 免密结果后可撤掉接入。",
        "conditions": {
          "home": "打开首页",
          "link": "工作区另开受保护内页"
        }
      },
      "renew": {
        "label": "保持内网登录",
        "type": "Monica 独立新增",
        "origin": "使用过程中需要自动更新 W3 会话。",
        "expected": "跨过 25 分钟续期后重开受保护页面仍可访问。",
        "source": "f3bd3f17099",
        "owner": "Monica",
        "exit": "W3 不再需要桌面定时续期时可撤掉这项看护。"
      },
      "logout": {
        "label": "退出内网账号",
        "type": "Monica 独立新增",
        "origin": "主动退出需要跨重启生效，并清理联动账号。",
        "expected": "W3 专用会话和建木登录失效，普通外站保持登录，重启后不自行登录。",
        "source": "8758c5f0bec",
        "owner": "Monica",
        "exit": "产品不再提供关联内网账号时可申请退出。",
        "conditions": {
          "w3": "退出后核对受保护内页",
          "linked": "独立核对建木登录",
          "external": "复查普通外站",
          "restart": "重启后核对退出状态"
        }
      }
    }
  },
  "M019": {
    "feature": "桌面集成",
    "intent": "我在同事的项目里也想管理自己电脑上的工具和登录。",
    "changes": {
      "desktop": {
        "label": "查看和连接本机工具",
        "type": "Orca 原生改造",
        "origin": "设置页切换主机时，Monica 会保留本机集成页，避免去同事电脑上查账号或打开登录终端。",
        "expected": "无论选 A 还是 B，四张卡都显示 A 的状态。缺工具可在 A 安装，登录终端在 A 打开，完成后复查与 A 实际状态一致。",
        "source": "5827bd81a0f",
        "owner": "Monica",
        "exit": "上游可将桌面集成的检测、安装和登录固定到当前电脑时可移除适配。",
        "conditions": {
          "github": "GitHub 卡",
          "codehub": "CodeHub 卡",
          "welink": "WeLink 卡",
          "cloudbuild": "CloudBuild 卡",
          "install": "在缺少工具时安装",
          "login": "登录并复查状态"
        },
        "dependencies": {
          "desktop-integration-preflight.tsx": "检测和卡内登录终端都要使用桌面本机，不跟随当前项目主机。"
        }
      },
      "windows": {
        "label": "识别 Windows 命令入口",
        "type": "Orca 原生改造",
        "origin": "npm 安装的工具可能只有命令脚本入口。",
        "expected": "PATH 仅有 npm 安装的 codehub-cli.cmd 时也能识别已安装的 CodeHub。",
        "source": "40f7425a8b7",
        "owner": "Monica",
        "exit": "上游检测能识别 Windows 的 npm 命令脚本后可撤掉适配。"
      }
    }
  },
  "M020": {
    "feature": "使用统计开关",
    "intent": "我想知道推广版是否采集用量并保留自己的选择。",
    "changes": {
      "consent": {
        "label": "设置推广版统计偏好",
        "type": "Orca 原生改造",
        "origin": "推广版只在首次迁移时设定默认值，之后尊重用户和管理限制。",
        "expected": "新配置和未迁移旧配置只默认开启一次。关闭后重启仍关闭，不再采集或发送新增可选用量。环境或管理禁用优先。",
        "source": "58490363986",
        "owner": "Monica",
        "exit": "原生支持同样的一次迁移和禁用优先规则后可移除适配。",
        "conditions": {
          "fresh": "首次启动新配置",
          "upgrade": "未迁移旧配置原来关闭",
          "off": "主动关闭后操作并重启",
          "policy": "环境或管理策略禁用"
        },
        "dependencies": {
          "workbenchDefaultOnApplied": "迁移标记决定是否再次套用默认值。"
        }
      },
      "transport": {
        "label": "开启后查看上报去向",
        "type": "Orca 原生改造",
        "origin": "使用统计和工件发布共用服务，但用量不应占发布额度。",
        "expected": "开启后批量发往自管工件服务的遥测接口，工件发布额度不变。",
        "source": "58490363986",
        "owner": "Monica",
        "exit": "原生支持自管服务的独立统计入口后可移除传输适配。"
      }
    }
  },
  "M021": {
    "feature": "统计身份",
    "intent": "我想短暂断网时保留正确归属，换账号后不再沿用旧姓名。",
    "changes": {
      "retry": {
        "label": "断网后自动重查",
        "type": "Monica 独立新增",
        "origin": "一次短暂查询失败不能直接等同于用户退出。",
        "expected": "同一配置和分区最多保留已确认姓名一分钟并自动重查，恢复后重新确认。",
        "source": "9b4f74542bb",
        "owner": "Monica",
        "exit": "统计不再按 W3 姓名归组时可申请退出。",
        "conditions": {
          "recover": "一分钟内恢复",
          "expire": "超过保留时限仍未确认"
        }
      },
      "invalidate": {
        "label": "在身份变化时停止沿用",
        "type": "Monica 独立新增",
        "origin": "可信的退出信号和档案变化必须使旧请求失效。",
        "expected": "立即停止沿用旧身份，旧请求晚返回也不能写回。",
        "source": "9b4f74542bb",
        "owner": "Monica",
        "exit": "统计不再按 W3 姓名归组时可申请退出。",
        "conditions": {
          "logout": "主动退出",
          "switch": "切换配置",
          "confirmed": "可信查询确认退出",
          "late": "旧请求晚到"
        }
      }
    }
  },
  "M022": {
    "feature": "运营看板",
    "intent": "我想比较不同日期的使用情况，并查看某位用户的详情。",
    "changes": {
      "report": {
        "label": "切换查看口径",
        "type": "Monica 独立新增",
        "origin": "同一账号可使用多台电脑，运营需要分开查看。",
        "expected": "活跃与回访可分别按账号和安装查看，能查看功能、版本和智能体异常。",
        "source": "3b4c0ae19c9",
        "owner": "Monica",
        "exit": "下线运营统计看板时可申请退出。",
        "conditions": {
          "account": "按账号看活跃与回访",
          "install": "按安装看活跃与回访",
          "detail": "核对功能、版本和智能体异常"
        }
      },
      "navigation": {
        "label": "从总览进入个人详情再返回",
        "type": "Monica 独立新增",
        "origin": "带前缀部署时页面跳转可能丢失路径或日期。",
        "expected": "查看个人详情和返回都保留路径前缀和日期。个人页与总览共用运营认证，只有 W3 登录不能访问。",
        "source": "c0cff57275d",
        "owner": "Monica",
        "exit": "不再支持带前缀部署或个人详情时可重审对应要求。",
        "conditions": {
          "open": "搜索后打开个人详情",
          "back": "返回原总览",
          "auth": "只有 W3 登录时访问两页"
        }
      }
    }
  },
  "M023": {
    "feature": "用量计数与归属",
    "intent": "我想知道每种操作发生了几次，实际操作者是谁。",
    "changes": {
      "actions": {
        "label": "核对各类操作的计数",
        "type": "Monica 功能扩展",
        "origin": "不同用户动作需要单独统计，采样事件不能按点击次数硬算。",
        "expected": "创建工作区、新建会话及恢复会话分别计入对应动作，聊天按既定采样规则计数。",
        "source": "9eaeda4c17d",
        "owner": "Monica",
        "exit": "运营不再按动作统计时可申请退出。",
        "conditions": {
          "workspace": "创建工作区",
          "create": "新建会话",
          "resume": "恢复会话",
          "chat": "多次发送聊天消息"
        }
      },
      "owner": {
        "label": "按实际操作者归组",
        "type": "Monica 独立新增",
        "origin": "执行任务的电脑不一定属于操作者。",
        "expected": "共享主机操作归实际用户。未归属动作可计入安装，未归属和纯系统动作均不计入个人。",
        "source": "58490363986",
        "owner": "Monica",
        "exit": "停止按账号和安装统计时可申请退出。",
        "conditions": {
          "shared": "在他人主机操作",
          "anonymous": "未登录操作",
          "system": "系统自动恢复"
        }
      },
      "repeat": {
        "label": "重传已接收的批次",
        "type": "Monica 独立新增",
        "origin": "网络重试不能抬高报表计数。",
        "expected": "重传相同批次后存储和报表均不重复计数。",
        "source": "58490363986",
        "owner": "Monica",
        "exit": "不再批量上报或由接收端统一去重时可重审。"
      }
    }
  },
  "M024": {
    "feature": "从项目墙添加项目",
    "intent": "我想先确认项目加在哪台电脑，再按需要进入工作区。",
    "changes": {
      "add": {
        "label": "区分首次与常规添加",
        "type": "Orca 原生改造",
        "origin": "首次接入先确认墙卡，常规添加直接继续工作。",
        "expected": "保留项目类型和主机。首次添加显示卡片并留在墙上，常规添加进入默认工作区，普通文件夹没有仓库名片。",
        "source": "8c4cccd2ba9",
        "owner": "Monica",
        "exit": "原生能区分首次停留和常规进入并保留类型时可撤掉适配。",
        "conditions": {
          "first": "空墙首次添加",
          "regular": "已有项目后添加",
          "folder": "登记普通文件夹"
        },
        "dependencies": {
          "stayOnProjectWall": "完成添加时决定是否激活默认检出。"
        }
      },
      "open": {
        "label": "从卡片选择工作来源",
        "type": "Monica 功能扩展",
        "origin": "同仓可以有不同的主机和成员。",
        "expected": "点项目名使用默认来源，点主机或成员使用所选来源，不自动新建会话。",
        "source": "5921f8684ae",
        "owner": "Monica",
        "exit": "项目墙不再按来源进入工作区时可重审。",
        "conditions": {
          "name": "点击项目名",
          "host": "选择具体主机",
          "member": "选择成员"
        }
      }
    }
  },
  "M025": {
    "feature": "克隆到本机",
    "intent": "我想从链接或同事的项目卡克隆，在本机指定目录继续工作。",
    "changes": {
      "parent": {
        "label": "查看推荐目录",
        "type": "Orca 原生改造",
        "origin": "两个克隆入口和新建项目应遵循同一目录配置。",
        "expected": "三个入口默认父目录一致。新预设用 MonicaSpace 下的 projects，旧预设和 E:/team/workspaces 都取同级 projects，E:/code 沿用本身。本机覆盖按本机配置计算。",
        "source": "075d9dcac2d",
        "owner": "Monica",
        "exit": "原生创建和克隆统一支持这些新旧目录规则时可撤掉适配。",
        "conditions": {
          "url": "链接克隆",
          "card": "远端墙卡克隆",
          "legacy": "旧版预设",
          "override": "自定义路径和本机覆盖"
        },
        "dependencies": {
          "default-create-project-parent.ts": "末级为 workspaces 时取同级 projects，其他自定义路径沿用原值。"
        }
      },
      "edit": {
        "label": "清空或修改后克隆",
        "type": "Orca 原生改造",
        "origin": "推荐值只用于预填，不能覆盖手动选择。",
        "expected": "清空后不自动回填，修改后按填写的目录落盘并进入本机工作区。",
        "source": "075d9dcac2d",
        "owner": "Monica",
        "exit": "原生克隆保留人工编辑并按目标路径进入本机工作区后可移除适配。",
        "conditions": {
          "clear": "清空预填值",
          "change": "填写其他目录并克隆"
        }
      },
      "source": {
        "label": "从远端卡片创建本机副本",
        "type": "Monica 功能扩展",
        "origin": "远端来源与本机克隆副本要能区分。",
        "expected": "同仓可分别选中两端来源，远端不采用本机目录。",
        "source": "db4445f7c70",
        "owner": "Monica",
        "exit": "不再支持跨主机克隆或由原生隔离两端来源时可重审。"
      }
    }
  },
  "M026": {
    "feature": "克隆进度",
    "intent": "我想知道进度到 100% 后，还在等 Git 还是在导入项目。",
    "changes": {
      "phase": {
        "label": "辨认克隆和导入阶段",
        "type": "Orca 原生改造",
        "origin": "Git 报完百分比还可能继续工作，不能提前表示导入完成。",
        "expected": "100% 后 Git 仍在运行时显示「正在完成克隆…」，成功退出后显示「正在导入项目…」，项目就绪后才关闭窗口。",
        "source": "3ce1c405047",
        "owner": "Monica",
        "exit": "原生能分别显示收尾、导入并等待项目就绪再关窗时可撤掉适配。",
        "conditions": {
          "finish": "进度到 100% 但 Git 尚未退出",
          "import": "Git 成功退出后导入",
          "ready": "项目就绪后关闭"
        },
        "dependencies": {
          "repo-clone-lifecycle.ts": "Git 进程退出和项目登记完成是不同时间点。"
        }
      }
    }
  },
  "M027": {
    "feature": "从墙卡打开代码仓",
    "intent": "我想从 SSH 克隆的仓库直接打开正确的 CodeHub 网页。",
    "changes": {
      "web": {
        "label": "打开对应的 HTTPS 仓库页",
        "type": "Monica 功能扩展",
        "origin": "克隆网关和浏览器站点可能使用不同的主机名。",
        "expected": "网页打开对应的 CodeHub HTTPS 仓库页，保留正确的项目和仓库路径。",
        "source": "e9560ba56d8",
        "owner": "Monica",
        "exit": "CodeHub 不再区分克隆和网页域名或原生能完成映射时可撤掉适配。",
        "conditions": {
          "scp": "使用 git@主机:仓库 形式",
          "ssh": "使用带端口的 ssh 地址"
        }
      },
      "menu": {
        "label": "找到其他仓库操作",
        "type": "Monica 功能扩展",
        "origin": "打开网页后仍应能执行仓库操作和修改设置。",
        "expected": "仓库信息、克隆和原生仓库设置各有可用入口。",
        "source": "339a86c5626",
        "owner": "Monica",
        "exit": "墙卡不再提供仓库菜单时可重审。",
        "conditions": {
          "info": "查看仓库信息",
          "clone": "进入克隆",
          "settings": "打开仓库设置"
        }
      }
    }
  },
  "M028": {
    "feature": "项目名片",
    "intent": "我想知道当前查看的是哪台电脑上的项目资料。",
    "changes": {
      "source": {
        "label": "按来源读取名片",
        "type": "Monica 独立新增",
        "origin": "同一仓库的不同主检出可能保存不同项目资料。",
        "expected": "方向、对标、群和仓库与各自主检出的 .bw/project.toml 一致。未配置和读取失败的提示不同。",
        "source": "8c4cccd2ba9",
        "owner": "Monica",
        "exit": "不再使用主检出名片时可重审。",
        "conditions": {
          "host": "切换主机对照原文",
          "empty": "没有配置名片",
          "failed": "读取名片失败"
        }
      },
      "draft": {
        "label": "切换来源后找回草稿",
        "type": "Monica 独立新增",
        "origin": "切换主机不能串用未保存的修改。",
        "expected": "同一进程内切回各来源时保留各自草稿。",
        "source": "8c4cccd2ba9",
        "owner": "Monica",
        "exit": "不再支持名片草稿时可申请退出。"
      }
    }
  },
  "M029": {
    "feature": "项目组和工作区筛选",
    "intent": "我想在当前组登记仓库，也能只查看其中一个成员。",
    "changes": {
      "membership": {
        "label": "从组卡添加和移动仓库",
        "type": "Monica 功能扩展",
        "origin": "由组卡发起时需要保留所选组，并在改变原归属前确认。",
        "expected": "新仓加入当前组，取消移动保留原组，确认后进入新组。",
        "source": "737cf6459dc",
        "owner": "Monica",
        "exit": "原生项目组可从墙卡完成同样的添加和确认后可撤掉适配。",
        "conditions": {
          "add": "组内添加",
          "cancel": "取消跨组移动",
          "move": "确认跨组移动"
        }
      },
      "filter": {
        "label": "从组卡或成员进入工作区",
        "type": "Monica 功能扩展",
        "origin": "选择整个组和选择一个仓库需要不同的筛选范围。",
        "expected": "组卡选中整个组，成员入口只选当前仓。",
        "source": "020fb6979c9",
        "owner": "Monica",
        "exit": "原生支持按组和单个成员定位时可撤掉适配。",
        "conditions": {
          "group": "从组卡进入",
          "member": "从成员进入"
        }
      }
    }
  },
  "M030": {
    "feature": "项目墙版本读数",
    "intent": "我想从总览返回后继续看同一台电脑上的版本进展。",
    "changes": {
      "refresh": {
        "label": "返回并刷新原来源",
        "type": "Monica 独立新增",
        "origin": "同仓多主机时刷新不能切换来源或先抹掉已读出的信息。",
        "expected": "从总览返回仍选原宿主，刷新先回显已有读数再更新。",
        "source": "3a83941681e",
        "owner": "Monica",
        "exit": "取消墙卡读数或按来源切换时可重审。",
        "conditions": {
          "back": "返回后核对原宿主",
          "refresh": "延迟刷新时核对已有读数"
        }
      },
      "values": {
        "label": "按版本查看进度与发布日期",
        "type": "Monica 独立新增",
        "origin": "需要区分资料缺失和实际进度。",
        "expected": "按版本显示计划、任务和验收，缺读数显示未知，发布日期只出现一次，没有真实日期时显示「发布 —」。",
        "source": "5c023dfe063",
        "owner": "Monica",
        "exit": "项目墙不再展示版本信息时可申请退出。",
        "conditions": {
          "known": "已取得版本读数",
          "unknown": "缺失读数",
          "date": "有真实发布日期",
          "undated": "缺少发布日期"
        }
      }
    }
  },
  "M031": {
    "feature": "主动更新版本材料",
    "intent": "我想在决定更新前保留本地状态，更新时使用正确的跟踪分支。",
    "changes": {
      "update": {
        "label": "主动更新计划和验收",
        "type": "Monica 独立新增",
        "origin": "浏览材料不应改变工作状态，主动更新也必须尊重真实上游。",
        "expected": "打开页面不拉代码。手动更新按实际跟踪分支取回并重读材料，遇到冲突保留工作状态和未提交改动。",
        "source": "ef22fe18808",
        "owner": "Monica",
        "exit": "计划和验收不再从跟踪分支读取材料时可申请退出。",
        "conditions": {
          "plan": "打开计划并手动更新",
          "acceptance": "打开验收并手动更新",
          "conflict": "未提交改动与上游冲突"
        },
        "dependencies": {
          "readFlowUpstream": "读取流程分支实际跟踪关系，不能默认沿用主干。"
        }
      }
    }
  },
  "M032": {
    "feature": "项目总览",
    "intent": "我想先看已经读到的排期和指标，不必等最慢的一项。",
    "changes": {
      "layout": {
        "label": "调节窗口并查看名片",
        "type": "Monica 功能扩展",
        "origin": "标题和项目名片要给窗口控件保留空间。",
        "expected": "项目墙和总览标题不挡窗口按钮，名片默认收成一行，展开后可收回。",
        "source": "635a6dfb74f",
        "owner": "Monica",
        "exit": "取消自定义标题栏和折叠名片时可重审。",
        "conditions": {
          "wall": "调窄再拉宽项目墙",
          "overview": "调窄再拉宽总览",
          "card": "展开和收起名片"
        }
      },
      "load": {
        "label": "逐步查看已读到的资料",
        "type": "Monica 独立新增",
        "origin": "排期与各指标的读取耗时不同。",
        "expected": "主干排期可先显示，工作树读完后显示其排期。记分牌先显示已算完的指标。",
        "source": "e48ea2885a8",
        "owner": "Monica",
        "exit": "总览不再分来源或分项读取时可重审。",
        "conditions": {
          "schedule": "工作树排期延迟",
          "metrics": "一个指标延迟"
        }
      }
    }
  },
  "M033": {
    "feature": "预排版本",
    "intent": "我想先排时间，决定开工时再建立正式计划。",
    "changes": {
      "reserve": {
        "label": "预排后再正式建版",
        "type": "Monica 独立新增",
        "origin": "只有时间安排的版本还没有正式计划。",
        "expected": "预排不建计划、不进侧栏。评审合入并更新主检出后同名建版沿用原版本标识和日期，再改预排日期不改变正式周期。",
        "source": "ddf06c45486",
        "owner": "Monica",
        "exit": "不再区分预排和正式计划时可重审。",
        "conditions": {
          "empty": "只填写预排版本",
          "create": "从侧栏新建同名版本",
          "reschedule": "建版后重排日期"
        }
      },
      "timeline": {
        "label": "撤销和定位日期",
        "type": "Monica 独立新增",
        "origin": "调整时间轴时需要精确返回预期日期。",
        "expected": "撤销还原拖动前的日期。定位今天保留前十天，选日期则从指定日开始显示。",
        "source": "5e99a41969b",
        "owner": "Monica",
        "exit": "取消时间轴定位和拖动功能时可申请退出。",
        "conditions": {
          "undo": "拖动后撤销",
          "today": "定位今天",
          "date": "定位指定日"
        }
      }
    }
  },
  "M034": {
    "feature": "里程碑评审",
    "intent": "我想合入上一份评审后继续编辑后来改过的日期。",
    "changes": {
      "editing": {
        "label": "刷新时保留编辑状态",
        "type": "Monica 独立新增",
        "origin": "后台读数不能打断手头的规划和核对。",
        "expected": "刷新或切回窗口不会关闭核对面板或覆盖输入。",
        "source": "af335e3dd19",
        "owner": "Monica",
        "exit": "取消后台刷新或不再支持编辑时可重审。",
        "conditions": {
          "input": "正在输入日期",
          "review": "核对面板打开"
        }
      },
      "submit": {
        "label": "提交并合入旧排期",
        "type": "Monica 独立新增",
        "origin": "提交只应包括本次里程碑，后续修改需要单独保留。",
        "expected": "评审只含里程碑文件。合入旧评审并更新代码后，正式排期采用合入日期，后改的日期仍可提审。",
        "source": "c052c154117",
        "owner": "Monica",
        "exit": "排期不再通过评审合入时可重审。",
        "conditions": {
          "files": "材料树另有改动时提审",
          "header": "从页头更新代码",
          "milestone": "从里程碑更新代码"
        }
      }
    }
  },
  "M035": {
    "feature": "正式交付结果与生产力统计",
    "intent": "我想对照里程碑和总览，知道哪些已正式交付、报告是否完整。",
    "changes": {
      "actual": {
        "label": "对照正式结果",
        "type": "Monica 独立新增",
        "origin": "里程碑和版本总览不能把预排当成交付。",
        "expected": "两处均按验收记录引用的计划和人工确认的目标结果显示，预排不算交付。",
        "source": "336f0ffd148",
        "owner": "Monica",
        "exit": "取消其中一处实际结果展示时可重审。",
        "conditions": {
          "timeline": "里程碑开启显示实际",
          "overview": "切到版本总览核对"
        }
      },
      "pagination": {
        "label": "查看跨页评审报告",
        "type": "Monica 独立新增",
        "origin": "只读第一页会漏掉有效报告，缺页也不能算作完整结果。",
        "expected": "统计包含第二页报告。缺页时无旧值显示未知，有旧值保留原读数和时间并提示刷新失败。",
        "source": "3e552924af7",
        "owner": "Monica",
        "exit": "不再从讨论分页读取评审报告时可重审。",
        "conditions": {
          "first": "首次读取缺页",
          "complete": "完整读取两页",
          "stale": "有旧值后刷新缺页"
        },
        "dependencies": {
          "requireComplete": "读取评审讨论时必须区分缺页和真实空页。"
        }
      }
    }
  },
  "M043": {
    "feature": "版本排列",
    "intent": "我想先看还没合入的计划，旧版本不会因重新编辑跳到前面。",
    "changes": {
      "order": {
        "label": "按合入状态和时间排序",
        "type": "Monica 独立新增",
        "origin": "工作树最近编辑时间无法表示计划首次进入主干的时间。",
        "expected": "未合入版本按各版收录的最早一棵计划工作树的创建时间从新到旧，已合入版本按新增计划文件的提交时间从新到旧。旧计划再编辑可标草稿，仍留原组原位。组内缺时间的靠后，合入状态未知的排最后。",
        "source": "0ce285b086b",
        "owner": "Monica",
        "exit": "版本目录不再区分合入状态和计划创建时间时可重审。",
        "conditions": {
          "unmerged": "未合入版有多棵计划树",
          "merged": "已合入版按首次新增排序",
          "edited": "重改较早合入的版本",
          "unknownTime": "组内缺少时间",
          "unknownState": "合入状态未知"
        },
        "dependencies": {
          "compareVersionDisplayOrder": "跨来源合并后仍按版本而非工作树的排序规则比较。"
        }
      }
    }
  },
  "M046": {
    "feature": "旧计划树与已有资料",
    "intent": "我想保留原来的文件和会话，同时避免旧草稿被当成当前计划。",
    "changes": {
      "legacy": {
        "label": "分开查看旧工作树和已合入材料",
        "type": "Monica 功能扩展",
        "origin": "原工作树仍由 Orca 管理，业务板只能按有效绑定和正式资料确定来源。",
        "expected": "旧树文件、会话和定时配置仍在，业务板不自动认领旧草稿，已合入的计划和验收仍能阅读。",
        "source": "434354cd9f4",
        "owner": "Monica",
        "exit": "不再支持未绑定旧树且已有材料完成迁移后可申请退出。",
        "conditions": {
          "tree": "原生列表打开旧树核对文件和会话",
          "automation": "核对原有定时配置",
          "draft": "业务板不认领未绑定草稿",
          "plan": "读取已合入计划",
          "acceptance": "读取已合入验收"
        }
      }
    }
  },
  "M047": {
    "feature": "跨主机版本草稿",
    "intent": "我希望选择哪台电脑就在哪台电脑读写，不因另一台断线误换来源。",
    "changes": {
      "select": {
        "label": "在选中的主机继续计划",
        "type": "Monica 功能扩展",
        "origin": "同一版本的草稿可能位于不同工作树。",
        "expected": "计划按选中工作树读写，初始化只在版本当前来源建树，另一端的文件和工作树不变。",
        "source": "434354cd9f4",
        "owner": "Monica",
        "exit": "原生能按版本来源绑定草稿及初始化目标时可撤掉适配。",
        "conditions": {
          "save": "切换后保存同版草稿",
          "initialize": "缺流程树时初始化工作区"
        }
      },
      "fallback": {
        "label": "区分版本缺失和主机断连",
        "type": "Monica 独立新增",
        "origin": "读取失败不能证明首选主机没有这个版本。",
        "expected": "单台失败仍保留其他可读版本。首选端成功读完但没有该版时可改用其他来源，首选端读取失败时不得据此自动切换。",
        "source": "434354cd9f4",
        "owner": "Monica",
        "exit": "不再合并多主机版本或选择首选来源时可重审。",
        "conditions": {
          "absent": "首选端读完但没有该版",
          "offline": "首选端断开"
        },
        "dependencies": {
          "mergeVersionCatalog": "合并可读版本时还要保留来源读取状态，不能把失败当成空结果。"
        }
      }
    }
  },
  "M049": {
    "feature": "同一份计划两处修改，冲突时由人选",
    "intent": "我想在页面和助手同时改计划时，自己决定保留哪份内容。",
    "changes": {
      "conflict": {
        "label": "同一份计划两处修改，冲突时由人选",
        "type": "Monica 独立新增",
        "origin": "页面和助手都能改计划。文件已变时，Monica 暂停保存，让人核对两份内容。",
        "expected": "人确认前重开能读到先保存的内容。页面可「采用文件内容」或「已核对，保留当前输入」。会话遇冲突拒绝覆盖，原输入文件不丢。",
        "source": "276",
        "owner": "Monica",
        "exit": "项目不再提供「同一份计划两处修改，冲突时由人选」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "incoming": "页面采用文件内容",
          "keep": "核对后保留当前输入",
          "session": "会话后保存时拒绝覆盖",
          "pending": "未确认前重开读先保存的版本"
        },
        "dependencies": {
          "expectedRevision": "页面和会话按各自读到的文件版本判断冲突。"
        }
      }
    }
  },
  "M050": {
    "feature": "重存旧计划保留额外字段，验收损坏不挡读计划",
    "intent": "我想在旧版本继续改计划，验收文件出错时仍能看计划。",
    "changes": {
      "independent": {
        "label": "重存旧计划保留额外字段，验收损坏不挡读计划",
        "type": "Monica 独立新增",
        "origin": "计划和验收分开读取，旧文件里页面未展示的内容也要保留。",
        "expected": "重存保留计划和目标的额外字段。验收损坏不挡单独打开计划。读不出验收或它引用的计划时，提示指明出错的材料，缺验收不显示已达成。",
        "source": "47b1339359d",
        "owner": "Monica",
        "exit": "项目不再提供「重存旧计划保留额外字段，验收损坏不挡读计划」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "extra": "重存保留计划与目标额外字段",
          "missing": "缺验收不报达成",
          "invalid": "验收损坏不阻断计划",
          "reference": "无法读取验收引用的计划"
        }
      }
    }
  },
  "M051": {
    "feature": "计划目标按版本保存，任务按目标归类",
    "intent": "我想按版本维护目标和纪要，并看到对应目标下的真实任务。",
    "changes": {
      "goals": {
        "label": "计划目标按版本保存，任务按目标归类",
        "type": "Monica 独立新增",
        "origin": "任务按版本标签和标题目标段归位。所选版本及已确认的纪要需要独立保护。",
        "expected": "切回后能读到自动保存的目标和本版纪要。只有本版且目标匹配的任务列在该目标下。助手不能改写已确认的纪要。",
        "source": "399",
        "owner": "Monica",
        "exit": "项目不再提供「计划目标按版本保存，任务按目标归类」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "save": "本版目标与纪要切回后保留",
          "goal": "本版另一目标不串入",
          "version": "另一版同号目标不串入",
          "guard": "助手不得改已确认纪要"
        },
        "dependencies": {
          "material-human-guard": "助手写入时须与已确认字段核对。"
        }
      }
    }
  },
  "M052": {
    "feature": "开始计划、开始验收和配置指标只预填草稿",
    "intent": "我想在正确工作树里检查助手草稿，确认后再发。",
    "changes": {
      "draft": {
        "label": "开始计划、开始验收和配置指标只预填草稿",
        "type": "Monica 功能扩展",
        "origin": "Monica 在 Orca 原生会话中填好本次任务和对应技能，由人检查后发送。",
        "expected": "计划、验收各进所选版本对应工作树，指标进 bw/metrics-refresh。草稿可改，发送前不执行，准备中切换工作树不会投到新树。",
        "source": "521",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「开始计划、开始验收和配置指标只预填草稿」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "plan": "开始计划",
          "accept": "开始验收",
          "metrics": "配置指标",
          "switch": "准备中切换工作树"
        },
        "dependencies": {
          "assertCurrentCycleWorkspace": "准备工作前后复核所选工作树，防止投错。"
        }
      },
      "agent": {
        "label": "使用目标主机默认智能体",
        "type": "Monica 功能扩展",
        "origin": "我想在正确工作树里检查助手草稿，确认后再发。",
        "expected": "三处操作都使用目标主机所选的默认智能体。",
        "source": "505",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「使用目标主机默认智能体」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "plan": "计划",
          "accept": "验收",
          "metrics": "配置指标"
        }
      }
    }
  },
  "M053": {
    "feature": "计划助手核对 GitHub 任务后提交评审",
    "intent": "我想让助手把任务关联到正确的目标和版本，再提交计划评审。",
    "changes": {
      "issue": {
        "label": "计划助手核对 GitHub 任务后提交评审",
        "type": "Monica 独立新增",
        "origin": "为避免把错版或错目标的任务写进计划，助手归档前要到 GitHub 核对真实 Issue。",
        "expected": "新目标从本版计划和关联任务标题中最大的 G 编号顺延，改名不换号。助手核对实际标题、版本标签和目标归属，发现不符先提示。重开计划卡能打开从本版计划分支提交到主分支的 PR。",
        "source": "688",
        "owner": "Monica",
        "exit": "项目不再提供「计划助手核对 GitHub 任务后提交评审」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "new": "新增目标顺延最大编号",
          "rename": "改名保留编号",
          "mismatch": "标题或版本不符",
          "archive": "纠正后授权归档并重开"
        }
      }
    }
  },
  "M054": {
    "feature": "计划和验收分开批注，只清已发送的一屏",
    "intent": "我想分别给计划和验收提意见，发送失败时可以重新提交。",
    "changes": {
      "separate": {
        "label": "计划和验收分开批注，只清已发送的一屏",
        "type": "Monica 功能扩展",
        "origin": "批注意见要能辨认具体目标，即使两屏都在写，发送一边也不会丢掉另一边的草稿。",
        "expected": "从验收标准角标能重开意见，Esc 只关顶层弹窗，仍在批注模式。发送失败不清空，成功后正文带「G2 · 验收标准」，计划批注仍在。",
        "source": "414",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「计划和验收分开批注，只清已发送的一屏」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "badge": "验收标准角标重开",
          "escape": "Esc 关闭顶层弹窗",
          "failed": "发送失败保留",
          "success": "重发成功只清验收",
          "prompt": "正文保留目标与验收标准"
        }
      },
      "shortcut": {
        "label": "切换两屏批注模式",
        "type": "Monica 功能扩展",
        "origin": "在计划和验收面板用快捷键批注，同时让输入框、终端和已配置的快捷键优先生效。",
        "expected": "使用默认 Alt+A 可在当前屏进入批注模式。",
        "source": "506",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「切换两屏批注模式」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "plan": "计划",
          "accept": "验收"
        }
      }
    }
  },
  "M055": {
    "feature": "收起再展开会话，保留栏宽和输入",
    "intent": "我想腾出空间看材料，展开后接着写未发完的消息。",
    "changes": {
      "collapse": {
        "label": "收起和展开会话",
        "type": "Orca 原生改造",
        "origin": "我想腾出空间看材料，展开后接着写未发完的消息。",
        "expected": "收起后材料占满，不留空栏。展开恢复同一会话和未发文字。",
        "source": "348",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「收起和展开会话」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "plan": "计划页",
          "accept": "验收页"
        }
      },
      "width": {
        "label": "恢复拖过的分栏宽度",
        "type": "Orca 原生改造",
        "origin": "我想腾出空间看材料，展开后接着写未发完的消息。",
        "expected": "拖分隔条再收起和展开，恢复调整后的栏宽。",
        "source": "513",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「恢复拖过的分栏宽度」并满足上述结果时，可撤掉本地适配。"
      },
      "controls": {
        "label": "从顶部操作侧栏和窗口",
        "type": "Orca 原生改造",
        "origin": "我想腾出空间看材料，展开后接着写未发完的消息。",
        "expected": "顶部按钮可重新打开左侧版本栏并开关右栏，拖动按钮外标题栏空白能移动未最大化的窗口。",
        "source": "1059",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「从顶部操作侧栏和窗口」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "left": "重新打开左侧版本栏",
          "right": "开关右栏",
          "drag": "拖动按钮外的空白"
        }
      }
    }
  },
  "M056": {
    "feature": "里程碑提审只提交排期文件",
    "intent": "我想只提交这次排期，保留工作树里的其他工作。",
    "changes": {
      "submit": {
        "label": "里程碑提审只提交排期文件",
        "type": "Monica 独立新增",
        "origin": "项目材料工作树还可能有别的工作，提交排期评审时不能把它们一起提交或清掉。",
        "expected": "本次提交只含 .bw/milestones.json，原版本 ID 不变。其他已暂存、未暂存和未跟踪文件的内容及状态都不变。",
        "source": "600",
        "owner": "Monica",
        "exit": "项目不再提供「里程碑提审只提交排期文件」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "path": "只提交排期文件",
          "version": "版本 ID 不变",
          "staged": "已暂存改动",
          "unstaged": "未暂存改动",
          "untracked": "未跟踪文件"
        }
      }
    }
  },
  "M057": {
    "feature": "切换工作树后核对固定计划，回看历史验收纪要",
    "intent": "我想在切换工作树后仍按验收时的计划核对目标，并查阅历史纪要。",
    "changes": {
      "fixed": {
        "label": "切换工作树后核对固定计划，回看历史验收纪要",
        "type": "Monica 独立新增",
        "origin": "计划后来改过，也要按本次验收固定的那一版核对目标和标准。没有绑定工作树的历史版本仍可只读回看。",
        "expected": "目标和标准仍与固定提交一致，Showcase 缺固定计划时显示暂无目标。历史页显示来源提交，会议共识、遗留和人工确认状态与历史材料一致，只读且不新建工作树。缺历史材料时提示无法读取，版本或周期不符时提示不一致。",
        "source": "580",
        "owner": "Monica",
        "exit": "项目不再提供「切换工作树后核对固定计划，回看历史验收纪要」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "tree": "切回原树查看目标和标准",
          "missing": "缺固定计划",
          "history": "历史页只读且不建树",
          "absent": "历史材料不可读",
          "mismatch": "版本或周期不一致"
        },
        "dependencies": {
          "assertFixedPlan": "同时核对验收固定的版本、周期、提交和修订。"
        }
      }
    }
  },
  "M058": {
    "feature": "由人判定目标、确认和解锁验收纪要",
    "intent": "我想让助手整理草稿，由我判定目标和确认纪要。",
    "changes": {
      "human": {
        "label": "由人判定目标、确认和解锁验收纪要",
        "type": "Monica 独立新增",
        "origin": "验收助手能整理纪要，目标结论和纪要确认权留给人。换了候选版本，由助手在会话中提醒复查。",
        "expected": "人可选未判定、达成或不达成。助手能改草稿，不能改人工结论或确认状态，拒绝写入后原值不变。确认后锁定，撤销后才可编辑。",
        "source": "290",
        "owner": "Monica",
        "exit": "项目不再提供「由人判定目标、确认和解锁验收纪要」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "decision": "人选择三种结论",
          "draft": "助手改未确认草稿",
          "protected": "拒绝助手改结论或确认状态",
          "lock": "确认后锁定",
          "unlock": "撤销后可编辑"
        }
      },
      "candidate": {
        "label": "更换候选后提醒复查",
        "type": "Monica 独立新增",
        "origin": "我想让助手整理草稿，由我判定目标和确认纪要。",
        "expected": "会话提醒人决定是否重新部署或聚合报告，换候选不会自动改判。",
        "source": "394",
        "owner": "Monica",
        "exit": "项目不再提供「由人判定目标、确认和解锁验收纪要」且已处理存量资料时，可撤销该项看护。"
      }
    }
  },
  "M059": {
    "feature": "聚合并打开本版验收证据报告",
    "intent": "我想打开本版最近的报告，核对证据缺口。",
    "changes": {
      "report": {
        "label": "聚合并打开本版验收证据报告",
        "type": "Monica 独立新增",
        "origin": "验收助手按目标汇集任务和评审证据，登记报告后，参会人可从验收页直接打开核对。",
        "expected": "报告按目标列出任务和评审证据，缺证据的项目待核对，不自动判定达成。打开的是本版最近登记的报告。登记不存在的文件会被拒绝，原记录不变。登记后文件被移走，原时间仍可见，点击无法再读出原文件。",
        "source": "532",
        "owner": "Monica",
        "exit": "项目不再提供「聚合并打开本版验收证据报告」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "produce": "按目标列出证据和待核对项",
          "open": "打开本版最近登记的报告",
          "reject": "登记不存在的文件",
          "moved": "移走已登记文件"
        }
      }
    }
  },
  "M060": {
    "feature": "从验收页启动出包，下载平台最新制品",
    "intent": "我想核对本版出包运行，并分辨下载到的最新制品来源。",
    "changes": {
      "package": {
        "label": "从验收页启动出包，下载平台最新制品",
        "type": "Monica 独立新增",
        "origin": "本机验收可直接启动项目出包。GitHub 用当前工作树的分支，CodeHub 只接入指定的内网 CloudDragon 项目。",
        "expected": "本机 GitHub 只列文件名以 bw-package 开头的工作流，按当前验收工作树分支启动，未检出分支时拒绝启动。核对受理、构建结果和所选目录的文件。最新包取仓库发布记录，含预发布，不保证来自本次构建。",
        "source": "360",
        "owner": "Monica",
        "exit": "项目不再提供「从验收页启动出包，下载平台最新制品」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "list": "识别工作流",
          "dispatch": "在非默认分支受理启动",
          "detached": "未检出分支拒绝启动",
          "build": "独立核对构建结果",
          "release": "含预发布的最新包来源",
          "file": "所选目录中的文件"
        }
      },
      "cloud": {
        "label": "内网项目出包与下载",
        "type": "Monica 独立新增",
        "origin": "我想核对本版出包运行，并分辨下载到的最新制品来源。",
        "expected": "核对指定 CloudDragon 项目流水线受理、真实构建结果和浏览器下载到所选目录的文件。",
        "source": "366",
        "owner": "Monica",
        "exit": "项目不再提供「从验收页启动出包，下载平台最新制品」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "run": "受理出包",
          "result": "构建结果",
          "download": "浏览器下载"
        }
      }
    }
  },
  "M061": {
    "feature": "打开原仓归档评审，核对版本发布状态",
    "intent": "我想分清评审归档与正式发布，并打开实际的发布页面。",
    "changes": {
      "release": {
        "label": "打开原仓归档评审，核对版本发布状态",
        "type": "Monica 独立新增",
        "origin": "归档评审按验收记录回到原仓，发布状态按项目的任务来源和记录的标签另查，避免把查不到仓库误当成没发版。",
        "expected": "无标签显示「未发布」。GitHub 查到发布页显示「已发布」、标签、时间、资产及链接，仓库可读但发布页不存在显示「未找到 Release」，来源不可读或 CodeHub 有标签显示「状态未知」。",
        "source": "468",
        "owner": "Monica",
        "exit": "项目不再提供「打开原仓归档评审，核对版本发布状态」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "none": "没有标签",
          "found": "GitHub 已发布",
          "missing": "仓可读但没有发布页",
          "unreadable": "来源不可读",
          "codehub": "CodeHub 有标签"
        }
      },
      "archive": {
        "label": "按旧归档记录打开原仓评审",
        "type": "Monica 功能扩展",
        "origin": "我想分清评审归档与正式发布，并打开实际的发布页面。",
        "expected": "旧记录只写 owner/repo 时打开 github.com 上的原仓评审，不误开同名企业仓。来源未登记或不可达时说明原因。",
        "source": "770",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「按旧归档记录打开原仓评审」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "legacy": "旧的裸仓库名",
          "unknown": "未登记或不可达"
        }
      }
    }
  },
  "M062": {
    "feature": "向验收助手请求发布，授权后核对发布结果",
    "intent": "我想先看发布风险再决定是否授权，并在发布后复核结果。",
    "changes": {
      "authorize": {
        "label": "向验收助手请求发布，授权后核对发布结果",
        "type": "Monica 独立新增",
        "origin": "「发布」把本版预检交给验收助手。人看过验收结果和风险后决定是否发布，目标是否达成另行确认。",
        "expected": "只开菜单不发送，选会话后先报告发布提交与验收包的差异、未达成目标和遗留，授权前不新增标签或发布页。授权后按项目流程发布，核对标签、提交、发布说明、时间、资产及项目提供的校验值。重开仍能读回发布结果，目标结论不自动改变。",
        "source": "468",
        "owner": "Monica",
        "exit": "项目不再提供「向验收助手请求发布，授权后核对发布结果」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "menu": "只打开菜单",
          "preflight": "选会话后预检",
          "permission": "未授权不创建标签或发布页",
          "publish": "授权后独立读回发布结果",
          "reopen": "重开验收目标结论不变"
        }
      }
    }
  },
  "M063": {
    "feature": "配置项目指标，给本版目标设承诺",
    "intent": "我想从项目指标中选出本版承诺，单独调整计划目标值。",
    "changes": {
      "commitments": {
        "label": "配置项目指标，给本版目标设承诺",
        "type": "Monica 独立新增",
        "origin": "项目共用一套指标，每版计划可以选用其中几项，单独约定要达到的数值。",
        "expected": "保存重开后只保留未移除的承诺和目标值，项目指标定义和历史读数不变。",
        "source": "278",
        "owner": "Monica",
        "exit": "项目不再提供「配置项目指标，给本版目标设承诺」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "add": "添加两项并设置目标值",
          "remove": "移除一项后重开",
          "preserve": "指标定义和历史读数不变"
        }
      },
      "draft": {
        "label": "从两处配置指标",
        "type": "Monica 功能扩展",
        "origin": "我想从项目指标中选出本版承诺，单独调整计划目标值。",
        "expected": "在同一指标工作树分别打开可编辑会话草稿，保留原修改，不自动发送。",
        "source": "521",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「从两处配置指标」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "score": "项目总览记分牌",
          "plan": "计划本版目标"
        }
      },
      "retro": {
        "label": "拒绝把当前值填入过去各周",
        "type": "Monica 独立新增",
        "origin": "旧采集脚本无法按历史时间段取数，记分牌需要明确提示更新，不能用当前值代替过去的读数。",
        "expected": "不支持历史回溯时提示「采集脚本需要更新」，过去各周不填当前值。",
        "source": "657",
        "owner": "Monica",
        "exit": "项目不再提供「配置项目指标，给本版目标设承诺」且已处理存量资料时，可撤销该项看护。"
      }
    }
  },
  "M064": {
    "feature": "分清指标还在读、没有样本和采集失败",
    "intent": "我想区分等待读取、样本不足和需要处理的错误。",
    "changes": {
      "state": {
        "label": "分清指标还在读、没有样本和采集失败",
        "type": "Monica 独立新增",
        "origin": "看到空白读数时，能判断该继续等、等新样本，还是需要处理采集错误。",
        "expected": "首次等待时显示「读取中」，成功但没有样本显示「未知」。失败显示原因、处理办法和详情。手动刷新有等待提示，再次失败有通知。无样本和失败都不能凭空显示 0 或达标，也不能拿旧结果充当本次读数。",
        "source": "900",
        "owner": "Monica",
        "exit": "项目不再提供「分清指标还在读、没有样本和采集失败」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "loading": "首次无缓存慢读取",
          "empty": "成功但无样本",
          "error": "采集失败可查原因和详情",
          "retry": "手动刷新等待及再次失败",
          "old": "旧证据不充当本次采集"
        }
      }
    }
  },
  "M065": {
    "feature": "计划和验收 PR 从创建到合入用了多久",
    "intent": "我想知道每周合入的计划和验收评审通常耗时多久。",
    "changes": {
      "cycle": {
        "label": "计划和验收 PR 从创建到合入用了多久",
        "type": "Monica 独立新增",
        "origin": "用 Monica 自己的交付数据核对周趋势，避免把跨周的评审算到提交那周。",
        "expected": "按实际合入周统计计划和验收 PR，普通功能 PR 不计入。每条从创建算到合入，周读数是这些小时数的中位数，样本数等于符合条件的合入数。4 和 8 小时两条读 6 小时、2 条，空周不补零。分支和标题看不出用途时另核纯计划归档文件。",
        "source": "2e17f5e560f",
        "owner": "Monica",
        "exit": "项目不再提供「计划和验收 PR 从创建到合入用了多久」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "scope": "区分计划验收和功能评审",
          "week": "跨周按合入周计",
          "median": "中位耗时和样本数",
          "empty": "空周不补零",
          "files": "仅有计划文件变化的归档"
        },
        "dependencies": {
          "is_plan_or_acceptance_pr": "分支和标题不足时还要看变更文件是否全在计划目录。"
        }
      }
    }
  },
  "M066": {
    "feature": "在项目墙和版本总览查看计划与验收进度",
    "intent": "我想分别核对材料进度和归档评审状态。",
    "changes": {
      "progress": {
        "label": "在项目墙和版本总览查看计划与验收进度",
        "type": "Monica 独立新增",
        "origin": "计划和验收做到哪一步看材料记录，归档评审另看平台上的实际状态。",
        "expected": "墙卡上计划和验收各显示一个阶段，没提评审也能看到已记录的进展。有归档评审时悬停可看状态，总览有链接可打开评审，已合入且有时间记录时显示合入时间。对照同版同一份材料时，两处阶段应一致。若墙卡读工作区草稿、总览读已提交材料，分别对照各自记录。已定位版本但材料缺失时显示「未开始」，读取出错显示「状态未知」并可查原因。旧材料没记阶段时区分「草稿」和「阶段未记录」。评审状态读取失败不能抹掉已知阶段或当作已合入。",
        "source": "660",
        "owner": "Monica",
        "exit": "项目不再提供「在项目墙和版本总览查看计划与验收进度」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "plan": "从墙卡计划进入总览",
          "accept": "从墙卡验收进入总览",
          "missing": "材料缺失",
          "failed": "读取失败",
          "legacy": "旧材料未记录阶段",
          "review": "归档评审链接和合入时间",
          "unknown": "评审状态读取失败"
        }
      }
    }
  },
  "M067": {
    "feature": "跨主机核对版本任务，按项目开关统计",
    "intent": "我想在不同主机核对本版任务，并分别配置项目统计。",
    "changes": {
      "tasks": {
        "label": "跨主机核对版本任务，按项目开关统计",
        "type": "Monica 功能扩展",
        "origin": "总览按任务现在的版本标签和目标归属列清单，跨主机查看时要防止打开另一仓的同号任务。",
        "expected": "目标任务含开放和已关闭项，未完成只算开放项。未关联目标单列，点进去看全版任务。同号任务打开所选主机对应仓库。移出本版标签刷新后消失。读取失败提示原因，不算全部完成。",
        "source": "666",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「跨主机核对版本任务，按项目开关统计」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "goal": "目标任务含开放和已关闭项",
          "other": "未关联目标入口",
          "host": "跨主机同号任务",
          "remove": "移除版本标签后刷新",
          "failed": "单一来源读取失败"
        }
      },
      "settings": {
        "label": "按项目分别启用版本统计",
        "type": "Monica 功能扩展",
        "origin": "在设置里按项目配置总览，不能把本机项目的统计方式套到另一台主机。",
        "expected": "SDLC 实际过程和 AI 生产力统计默认关闭。开关独立按项目保存，同一项目跨版本共用，不改变另一项目。",
        "source": "573",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「按项目分别启用版本统计」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "sdlc": "实际过程统计",
          "ai": "AI 生产力统计",
          "project": "切至另一项目",
          "version": "同项目切版"
        }
      }
    }
  },
  "M068": {
    "feature": "项目、全局和版本各看哪些任务",
    "intent": "我想在一个版本里临时筛任务，回全局时沿用原来的选择。",
    "changes": {
      "scope": {
        "label": "项目、全局和版本各看哪些任务",
        "type": "Orca 原生改造",
        "origin": "Orca 已有任务页与仓库筛选，Monica 按项目识别 GitHub 和 CodeHub，并把版本条件限定在本次入口。",
        "expected": "项目墙预选当前项目，全局沿用原选择，重复仓只列一次。版本内筛选不改变全局。",
        "source": "913",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「项目、全局和版本各看哪些任务」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "project": "从项目墙预选当前项目",
          "global": "从全局恢复原选择",
          "duplicate": "重复仓只列一次",
          "version": "按版本筛选后回全局"
        }
      },
      "settings": {
        "label": "从任务设置前往集成",
        "type": "Orca 原生改造",
        "origin": "我想在一个版本里临时筛任务，回全局时沿用原来的选择。",
        "expected": "设置只列 Monica 支持的任务来源，可直接前往对应集成。",
        "source": "896",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「从任务设置前往集成」且可按上述结果读回时，可撤掉本地适配。"
      }
    }
  },
  "M069": {
    "feature": "补装 CodeHub 工具或登录 GitHub 后刷新任务",
    "intent": "我想按任务页的提示补齐工具或登录，直接刷新继续工作。",
    "changes": {
      "missing": {
        "label": "补装 CodeHub 工具或登录 GitHub 后刷新任务",
        "type": "Orca 原生改造",
        "origin": "Monica 增加 CodeHub 工具缺失提示，修复 Windows 识别安装脚本和 GitHub 重新登录后任务仍不可用的问题。",
        "expected": "明确提示 CodeHub 工具缺失，补装后无需重启即可刷新任务。",
        "source": "346",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「补装 CodeHub 工具或登录 GitHub 后刷新任务」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "codehub": "未安装 CodeHub 工具后补装刷新"
        }
      },
      "cmd": {
        "label": "识别 npm 安装的命令",
        "type": "Orca 原生改造",
        "origin": "Windows 安装的工具可能只有命令脚本入口。",
        "expected": "PATH 上只有 codehub-cli.cmd 时仍可读取 CodeHub 任务。",
        "source": "1109",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「识别 npm 安装的命令」且可按上述结果读回时，可撤掉本地适配。"
      },
      "login": {
        "label": "重新登录后刷新 GitHub",
        "type": "Orca 原生改造",
        "origin": "登录状态变了，任务页不能一直显示旧报错。",
        "expected": "登录前显示 GitHub 及原因，完成登录刷新后无需重启即可读取任务。",
        "source": "960",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「重新登录后刷新 GitHub」且可按上述结果读回时，可撤掉本地适配。"
      }
    }
  },
  "M070": {
    "feature": "重进项目后恢复 CodeHub 任务",
    "intent": "我想每次进入 CodeHub 项目都能看到自己的议题和评审。",
    "changes": {
      "restore": {
        "label": "重进项目后恢复 CodeHub 任务",
        "type": "Orca 原生改造",
        "origin": "Monica 根据项目识别任务来源，防止恢复筛选时把 CodeHub 项目切回 GitHub。",
        "expected": "仓库信息加载后看到该项目的 CodeHub 议题和评审，不会停在 GitHub 列表或错误的 GitHub 登录提示。",
        "source": "9d4d8a2",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「重进项目后恢复 CodeHub 任务」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "back": "返回项目墙后再进入",
          "restart": "重启后从项目进入"
        },
        "dependencies": {
          "isImplicitCodeHubTaskPage": "需等仓库身份加载完成，再决定使用哪个任务列表。"
        }
      }
    }
  },
  "M071": {
    "feature": "队友项目用本机账号读任务",
    "intent": "我想用自己的权限查看队友项目的任务，终端仍在队友电脑上工作。",
    "changes": {
      "local": {
        "label": "队友项目用本机账号读任务",
        "type": "Orca 原生改造",
        "origin": "Orca 按任务来源选择主机，Monica 让队友项目的 CodeHub 任务用本机账号读取，终端仍在队友主机执行。",
        "expected": "详情标题和网页地址对应队友项目的仓库，使用本机 CodeHub 登录身份，终端仍在选中的队友主机。",
        "source": "642",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「队友项目用本机账号读任务」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "detail": "同号议题的标题和地址",
          "account": "任务用本机账号读取",
          "terminal": "终端仍在原主机"
        }
      }
    }
  },
  "M072": {
    "feature": "跨平台搜任务，部分项目失败仍能看结果",
    "intent": "我想同时搜索两个平台，单边失败时仍能处理另一边的任务。",
    "changes": {
      "mixed": {
        "label": "跨平台搜任务，部分项目失败仍能看结果",
        "type": "Orca 原生改造",
        "origin": "Monica 让同一次任务搜索覆盖 GitHub 和 CodeHub，并按项目解释失败。",
        "expected": "正常时两边结果合列，失败时另一边仍可用。CodeHub 单列错误，重试后显示最新结果。",
        "source": "1105",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「跨平台搜任务，部分项目失败仍能看结果」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "issues": "搜议题",
          "reviews": "搜评审",
          "codehub": "CodeHub 失败重试",
          "github": "GitHub 失败保留另一平台"
        }
      },
      "failure": {
        "label": "逐项目解释 GitHub 读取失败",
        "type": "Orca 原生改造",
        "origin": "我想同时搜索两个平台，单边失败时仍能处理另一边的任务。",
        "expected": "列出失败项目、原因、建议和脱敏详情，沿用旧列表时有提示。",
        "source": "a3a7bb3425",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「逐项目解释 GitHub 读取失败」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "error": "首次读取失败",
          "stale": "刷新失败沿用旧列表"
        }
      }
    }
  },
  "M073": {
    "feature": "CodeHub 标签筛选和议题编辑",
    "intent": "我想按本仓标签筛选，再修改负责人和状态。",
    "changes": {
      "labels": {
        "label": "CodeHub 标签筛选和议题编辑",
        "type": "Monica 功能扩展",
        "origin": "Monica 为 CodeHub 增加按仓库的标签筛选和可写回的任务详情，并让议题和评审列表的操作列对齐。",
        "expected": "标签候选随仓库变化，能按选中标签筛选议题或评审。",
        "source": "472",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「CodeHub 标签筛选和议题编辑」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "issues": "议题切仓和标签过滤",
          "reviews": "评审切仓和标签过滤"
        }
      },
      "owner": {
        "label": "保存单一负责人",
        "type": "Monica 功能扩展",
        "origin": "我想按本仓标签筛选，再修改负责人和状态。",
        "expected": "负责人只能单选，保存后重开只显示新负责人。",
        "source": "566",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「保存单一负责人」且可按上述结果读回时，可撤掉本地适配。"
      },
      "state": {
        "label": "刷新后读回修改后的议题",
        "type": "Monica 功能扩展",
        "origin": "我想按本仓标签筛选，再修改负责人和状态。",
        "expected": "详情与列表显示同一新状态。",
        "source": "517",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「刷新后读回修改后的议题」且可按上述结果读回时，可撤掉本地适配。"
      },
      "columns": {
        "label": "对齐操作列",
        "type": "Monica 功能扩展",
        "origin": "我想按本仓标签筛选，再修改负责人和状态。",
        "expected": "议题和评审的操作列对齐。",
        "source": "985",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「对齐操作列」且可按上述结果读回时，可撤掉本地适配。"
      }
    }
  },
  "M074": {
    "feature": "Windows 长议题和长评论能完整读回",
    "intent": "我想在 Windows 上完整提交长正文、评论和关闭说明。",
    "changes": {
      "comment": {
        "label": "Windows 长议题和长评论能完整读回",
        "type": "Monica 功能扩展",
        "origin": "Orca 已能提交 GitHub 长议题和评论。Monica 让 CodeHub 的议题正文、议题和评审评论避开命令长度限制，关闭说明也沿用这条路径。",
        "expected": "独立读回超长评论，中文、引号、换行和末行完整，关闭说明与所选原因相符。",
        "source": "1011",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「Windows 长议题和长评论能完整读回」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "issue": "CodeHub 议题评论",
          "review": "CodeHub 评审评论",
          "reason": "CodeHub 关闭说明"
        }
      },
      "issue": {
        "label": "提交长议题正文",
        "type": "Monica 功能扩展",
        "origin": "我想在 Windows 上完整提交长正文、评论和关闭说明。",
        "expected": "CodeHub 长议题独立读回超过命令行长度限制的正文，中文、引号、换行和末行完整。",
        "source": "726",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「提交长议题正文」且可按上述结果读回时，可撤掉本地适配。"
      }
    }
  },
  "M075": {
    "feature": "版本任务归属与关闭计数",
    "intent": "我想分别核对本版的目标归属、任务关闭数和人工验收结论。",
    "changes": {
      "count": {
        "label": "版本任务归属与关闭计数",
        "type": "Monica 功能扩展",
        "origin": "Monica 用版本材料中的关联确定任务归属，通过远端议题状态计算完成数，目标是否验收由人决定。",
        "expected": "目标只列关联任务，版本内未分类项单列。刷新后该议题显示已关闭，项目墙该版本完成数加一、总数不变，目标验收状态不变。",
        "source": "633",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「版本任务归属与关闭计数」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "group": "目标只列关联任务",
          "other": "未分类任务单列",
          "wall": "关闭后刷新任务和项目墙",
          "decision": "人工目标结论不变"
        }
      }
    }
  },
  "M076": {
    "feature": "终端里按住 Alt 点链接，直接看任务详情",
    "intent": "我想从终端直达任务，也能照常打开普通网址。",
    "changes": {
      "direct": {
        "label": "按住 Alt 或 Option 直达任务",
        "type": "Orca 原生改造",
        "origin": "终端已有网址处理，需要按链接识别任务并保留其他按键用途。",
        "expected": "仅任务链接可直达主窗口对应仓库、类型和编号的详情。",
        "source": "936",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按住 Alt 或 Option 直达任务」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "GitHub 议题",
          "codehub": "CodeHub 合并请求",
          "web": "普通网址不打开任务"
        }
      },
      "menu": {
        "label": "在终端菜单区分任务和网页",
        "type": "Orca 原生改造",
        "origin": "我想从终端直达任务，也能照常打开普通网址。",
        "expected": "只有任务链接有「在任务中打开」和快捷键提示，网页菜单没有重复的新标签选项。",
        "source": "936",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「在终端菜单区分任务和网页」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "task": "任务有入口与按键提示",
          "web": "普通网页没有任务项",
          "newTab": "网页没有重复新标签操作"
        }
      }
    }
  },
  "M077": {
    "feature": "从议题开工时保留任务与工作区标题",
    "intent": "我想从议题开工，识别原任务并保留自己填写的名称。",
    "changes": {
      "context": {
        "label": "创建时带入原议题上下文",
        "type": "Orca 原生改造",
        "origin": "我想从议题开工，识别原任务并保留自己填写的名称。",
        "expected": "新工作区关联原仓议题并带上任务上下文。",
        "source": "455",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「创建时带入原议题上下文」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "GitHub 议题",
          "codehub": "CodeHub 议题"
        }
      },
      "title": {
        "label": "按议题显示默认标题和分支短名",
        "type": "Orca 原生改造",
        "origin": "我想从议题开工，识别原任务并保留自己填写的名称。",
        "expected": "默认侧栏显示「#编号 完整议题标题」，纯中文分支短名回退为 issue-编号。",
        "source": "907",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按议题显示默认标题和分支短名」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "GitHub 纯中文标题",
          "codehub": "CodeHub 纯中文标题"
        }
      },
      "manual": {
        "label": "保留手填名称",
        "type": "Orca 原生改造",
        "origin": "工作区名称即使与自动短名相同也可能是用户手填。",
        "expected": "手填 issue-编号 时侧栏保留手填名称，分支短名仍为 issue-编号。",
        "source": "0934138e0df",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「保留手填名称」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "GitHub 手填名称",
          "codehub": "CodeHub 手填名称"
        }
      },
      "command": {
        "label": "未配命令时保持终端空闲",
        "type": "Orca 原生改造",
        "origin": "我想从议题开工，识别原任务并保留自己填写的名称。",
        "expected": "未配置议题命令时，终端不自动执行议题文本。",
        "source": "724",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「未配命令时保持终端空闲」并满足上述结果时，可撤掉本地适配。"
      }
    }
  },
  "M079": {
    "feature": "从个人仓向团队主仓提评审",
    "intent": "我想把分支推到有写权限的个人仓，请团队主仓评审。",
    "changes": {
      "route": {
        "label": "分开选择推送仓和评审仓",
        "type": "Orca 原生改造",
        "origin": "我想把分支推到有写权限的个人仓，请团队主仓评审。",
        "expected": "确认时能看清两端，分支推到个人仓，评审开在团队仓，跨仓同名也可提。CodeHub 可关联两端匹配的已有 MR。",
        "source": "919",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「分开选择推送仓和评审仓」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "普通 GitHub PR",
          "card": "名片评审",
          "milestone": "里程碑评审",
          "existing": "CodeHub 关联已有 MR",
          "fork": "跨仓同名分支"
        }
      },
      "update": {
        "label": "按仓库角色更新代码",
        "type": "Monica 功能扩展",
        "origin": "我想把分支推到有写权限的个人仓，请团队主仓评审。",
        "expected": "更新从团队仓取代码，材料工作树还同步自己的发布分支。",
        "source": "919",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按仓库角色更新代码」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "normal": "普通工作树",
          "material": "材料工作树"
        }
      },
      "case": {
        "label": "按完整分支名判断是否同枝",
        "type": "Orca 原生改造",
        "origin": "我想把分支推到有写权限的个人仓，请团队主仓评审。",
        "expected": "同仓 Feature 和 feature 允许提评审，完全同名拒绝。",
        "source": "1151",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按完整分支名判断是否同枝」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "different": "同仓仅大小写不同",
          "same": "同仓完全同名"
        }
      }
    }
  },
  "M080": {
    "feature": "查看 CodeHub 评审检查、文件和讨论",
    "intent": "我想在 CodeHub 合并请求里查清改动、讨论和阻塞原因。",
    "changes": {
      "read": {
        "label": "读检查和改动文件",
        "type": "Monica 功能扩展",
        "origin": "我想在 CodeHub 合并请求里查清改动、讨论和阻塞原因。",
        "expected": "检查显示实际原因，文件列表和差异属于选中的合并请求。",
        "source": "409",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「读检查和改动文件」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "checks": "检查实际原因",
          "files": "文件变更"
        }
      },
      "discussion": {
        "label": "筛选、回看并回复讨论",
        "type": "Monica 功能扩展",
        "origin": "我想在 CodeHub 合并请求里查清改动、讨论和阻塞原因。",
        "expected": "已解决讨论仍可查，按作者类型筛选，回复保留在原讨论。",
        "source": "478",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「筛选、回看并回复讨论」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "resolved": "已解决讨论",
          "user": "用户讨论",
          "bot": "机器人讨论",
          "reply": "回复后刷新"
        }
      },
      "gate": {
        "label": "提示补齐 E2E 工单",
        "type": "Monica 功能扩展",
        "origin": "我想在 CodeHub 合并请求里查清改动、讨论和阻塞原因。",
        "expected": "缺有效 E2E 工单导致合入被拒时提示补齐再试，普通错误显示实际原因。",
        "source": "881",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「提示补齐 E2E 工单」并满足上述结果时，可撤掉本地适配。"
      }
    }
  },
  "M081": {
    "feature": "删除待评审通知后还能收到新邀请",
    "intent": "我想清理自己的待评审列表，同时保留同事后来发来的邀请。",
    "changes": {
      "dismiss": {
        "label": "删除本人的提醒并接收重邀",
        "type": "Monica 独立新增",
        "origin": "我想清理自己的待评审列表，同时保留同事后来发来的邀请。",
        "expected": "原通知重启后不再出现，发送记录保留。新邀请能收到，同时到达的新邀请也不被旧删除操作清掉。",
        "source": "723",
        "owner": "Monica",
        "exit": "项目不再提供「删除待评审通知后还能收到新邀请」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "restart": "删除后重启",
          "sender": "发送方查看记录",
          "again": "同事重邀",
          "race": "删除时新邀请同时到达"
        }
      },
      "refresh": {
        "label": "按读回的评审状态清理",
        "type": "Monica 独立新增",
        "origin": "我想清理自己的待评审列表，同时保留同事后来发来的邀请。",
        "expected": "仅确知合入或关闭才清理，单条查询失败保留并标未知，整表失败可查看错误。",
        "source": "723",
        "owner": "Monica",
        "exit": "项目不再提供「删除待评审通知后还能收到新邀请」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "merged": "已合入",
          "closed": "已关闭",
          "unknown": "单条读不到",
          "error": "整表加载失败"
        }
      }
    }
  },
  "M082": {
    "feature": "只读同事提交原型批注，由持有人转给模型",
    "intent": "我想请只读同事指出问题，自己决定何时交给模型。",
    "changes": {
      "submit": {
        "label": "只读同事提交原型批注，由持有人转给模型",
        "type": "Monica 功能扩展",
        "origin": "Monica 让同事在自己的预览中批注发起者主机上的原型，无需获得写文件或操作对方模型的权限。",
        "expected": "双方能定位同一处批注，发起者看到成员和条数。同事能提交给发起者，只有持有人能从自己的页面发给模型。",
        "source": "756",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「只读同事提交原型批注，由持有人转给模型」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "open": "从通知定位原型",
          "send": "只读同事提交给持有人",
          "receive": "持有人核对成员和条数",
          "model": "仅持有人能转给自己的模型"
        }
      }
    }
  },
  "M083": {
    "feature": "远程原型重开后加载样式和图片",
    "intent": "我想重开原型时正常看到图片和样式，自己决定是否开放根目录。",
    "changes": {
      "resources": {
        "label": "远程原型重开后加载样式和图片",
        "type": "Orca 原生改造",
        "origin": "Monica 在远程预览中按页面实际引用加载资源，重开时重新申请所需目录，避免为一张图片默认开放整棵工作树。",
        "expected": "工作树内其他子目录的资源自动加载，读取根级文件前先确认是否开放整个工作树。拒绝授权或图片目录缺失时，页面和已授权资源仍可看，目录恢复后能重试。",
        "source": "902",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「远程原型重开后加载样式和图片」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "sibling": "工作树内跨子目录",
          "root": "读取根级文件前确认",
          "deny": "拒绝开放根目录",
          "missing": "图片目录缺失",
          "reopen": "重开后按需授权",
          "retry": "补回目录后重试"
        }
      }
    }
  },
  "M098": {
    "feature": "网页标签的站点图标",
    "intent": "我想从图标辨认网页，跳转到别的网站后不再看到原站图标。",
    "changes": {
      "icon": {
        "label": "按网页来源保留或替换图标",
        "type": "Orca 原生缺陷修复",
        "origin": "刷新时浏览器不一定重发图标，跨站时也不能把旧图标留给新站。",
        "expected": "刷新和同源跳转时标签图标保留，跳到不同来源时先清掉旧图标，新图标到达后再显示。",
        "source": "7a3b818e8cf",
        "owner": "Orca",
        "exit": "上游已按来源处理图标，复验刷新、同源跳转和跨源重定向等效并经人确认后可退出。",
        "conditions": {
          "reload": "刷新当前网页",
          "same": "打开同源链接",
          "redirect": "重定向到不同来源并延迟新图标"
        }
      }
    }
  },
  "M102": {
    "feature": "网页批注快捷按钮",
    "intent": "我想一键开始和退出网页批注，同时还能抓取或绘制。",
    "changes": {
      "toggle": {
        "label": "设置独立批注按钮",
        "type": "Orca 原生改造",
        "origin": "常用的网页批注可以单独显示，也允许用户恢复三合一。",
        "expected": "全新 Monica 默认开启，Orca 默认关闭。关闭后立即恢复三合一，重启仍保留选择。文档预览不增加独立按钮。",
        "source": "a4e729b88fc",
        "owner": "Monica",
        "exit": "上游提供等效偏好、产品默认值和持久化后可撤掉设置适配。",
        "conditions": {
          "default": "首次使用两种产品",
          "disable": "关闭后检查工具栏并重启",
          "preview": "打开文档预览"
        }
      },
      "tools": {
        "label": "在不同宽度使用工具",
        "type": "Orca 原生改造",
        "origin": "独立按钮不能挤掉原有的抓取和绘制。",
        "expected": "单击独立按钮可进入或退出批注。宽窗工具栏和窄窗「⋯」里的抓取和绘制仍可用。",
        "source": "a4e729b88fc",
        "owner": "Monica",
        "exit": "上游能独立切换批注并保留宽窄窗的其他工具后可撤掉工具栏适配。",
        "conditions": {
          "annotate": "单击进入和退出批注",
          "wide": "宽窗使用抓取和绘制",
          "narrow": "窄窗从更多菜单使用抓取和绘制"
        }
      }
    }
  },
  "M103": {
    "feature": "网页批注的位置和草稿",
    "intent": "我想滚动、收回编辑或刷新时找回对应批注。",
    "changes": {
      "position": {
        "label": "让标记跟随目标元素",
        "type": "Orca 原生改造",
        "origin": "网页内层滚动也会改变元素位置。",
        "expected": "标记跟着目标移动，目标完全滚出时隐藏，滚回后重现。",
        "source": "7a3b818e8cf",
        "owner": "Monica",
        "exit": "上游能在内层滚动时同步位置和可见性即可移除定位适配。"
      },
      "draft": {
        "label": "重开同一元素的编辑框",
        "type": "Orca 原生改造",
        "origin": "暂时收起编辑时还需要保留未保存的内容。",
        "expected": "同一批注模式下重开原元素能找回未保存的文字和贴图。",
        "source": "7a3b818e8cf",
        "owner": "Monica",
        "exit": "上游能在同一模式准确恢复同一元素的文字和贴图时可交由原生维护。",
        "conditions": {
          "text": "恢复文字",
          "image": "恢复贴图"
        }
      },
      "reload": {
        "label": "刷新后找回已保存的批注",
        "type": "Orca 原生改造",
        "origin": "同一网页重载可以恢复批注，切换文档必须隔离。",
        "expected": "同页刷新后列表和页面标记都恢复，换文档不串用。",
        "source": "ccd7b82a5e9",
        "owner": "Monica",
        "exit": "上游能按文档恢复并隔离已保存的批注时可撤掉导航适配。",
        "conditions": {
          "list": "刷新后查列表",
          "marker": "刷新后查页面标记",
          "other": "切换文档"
        },
        "dependencies": {
          "clearBrowserPageAnnotations": "导航回调决定何时清空已保存列表，需与标记重建一起核实。"
        }
      }
    }
  },
  "M104": {
    "feature": "网页批注交接",
    "intent": "我想把现场带给助手，确认后再提交新问题。",
    "changes": {
      "agent": {
        "label": "选择新代理",
        "type": "Orca 原生改造",
        "origin": "新代理列表应避免提供无法启动的选项。",
        "expected": "「发送到 → 新代理」只列能启动的代理。这项过滤不替换浮窗已启用的默认智能体。",
        "source": "da1af6f1015",
        "owner": "Monica",
        "exit": "原生列表按实际可启动状态过滤时可撤掉筛选适配。",
        "conditions": {
          "menu": "发送菜单只列出可以直接启动的新智能体",
          "assistant": "交给助手仍使用浮窗中已启用的默认智能体"
        }
      },
      "draft": {
        "label": "从浮窗打开助手草稿",
        "type": "Monica 功能扩展",
        "origin": "交接需要现场和改进技能，提交时机由用户决定。",
        "expected": "草稿含现场材料和改进技能读取路径，等待用户发送。同窗重试复用仍打开的原会话。",
        "source": "4d2719115d0",
        "owner": "Monica",
        "exit": "原生支持携带材料、等待发送并在失败重试时复用会话后可撤掉交接适配。",
        "conditions": {
          "prepare": "首次交给助手",
          "retry": "同窗导入失败后重试"
        }
      },
      "issue": {
        "label": "区分新提单和已有议题",
        "type": "Monica 功能扩展",
        "origin": "新建问题需要确认，已有链接可直接进入修复。",
        "expected": "新提单须经人确认，从已有 Workbench 议题链接点「开始修复」可以直接开工。",
        "source": "9926122c73c",
        "owner": "Monica",
        "exit": "产品取消从批注交接到议题的流程时可撤掉看护。",
        "conditions": {
          "new": "提出新问题",
          "existing": "已有议题开始修复"
        }
      }
    }
  },
  "M105": {
    "feature": "发布机关机后仍能看，删除分享后旧链接失效",
    "intent": "我想让同事在我关机后仍能看页面，也能主动撤回。",
    "changes": {
      "share": {
        "label": "发布机关机后仍能看，删除分享后旧链接失效",
        "type": "Monica 功能扩展",
        "origin": "Orca 把工件发布到云端，Monica 把 HTML 存到自管服务，发布者可从设置撤回。",
        "expected": "发布机关机时同事仍能打开，重启后发布者能找到原链接。确认删除成功后该行消失，旧链接不再提供页面。",
        "source": "691",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「发布机关机后仍能看，删除分享后旧链接失效」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "offline": "发布机关机后异机打开",
          "restart": "重启发布机从设置找回原链接",
          "delete": "删除成功后列表移除",
          "revoke": "换设备重新打开旧链接"
        }
      }
    }
  },
  "M106": {
    "feature": "分享的页面带上样式、字体、图片和脚本",
    "intent": "我想让同事打开分享链接时看到完整页面并能操作。",
    "changes": {
      "inline": {
        "label": "分享的页面带上样式、字体、图片和脚本",
        "type": "Monica 功能扩展",
        "origin": "Monica 把页面依赖的相对路径资源随 HTML 一起发布，远程文件只用当前预览已有的读取权限。",
        "expected": "相对样式及其引用的字体正常显示，非模块脚本能交互，外链仍从原站加载。",
        "source": "794",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「分享的页面带上样式、字体、图片和脚本」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "style": "相对样式及字体",
          "script": "非模块脚本交互",
          "external": "外链保留原站"
        }
      },
      "image": {
        "label": "打包相对图片",
        "type": "Monica 功能扩展",
        "origin": "我想让同事打开分享链接时看到完整页面并能操作。",
        "expected": "本机页面的相对图片换电脑后仍可见。",
        "source": "851",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「打包相对图片」且可按上述结果读回时，可撤掉本地适配。"
      },
      "markup": {
        "label": "略过普通标签继续处理资源",
        "type": "Monica 功能扩展",
        "origin": "我想让同事打开分享链接时看到完整页面并能操作。",
        "expected": "普通段落后面的可读图片仍能正常打开。",
        "source": "866",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「略过普通标签继续处理资源」且可按上述结果读回时，可撤掉本地适配。"
      },
      "remote": {
        "label": "按已有权限发布远程资源",
        "type": "Orca 原生改造",
        "origin": "远程预览的分享按钮需要沿用原页面的读取权限，否则可能漏图或带出无权读取的文件。",
        "expected": "远程预览可读的依赖随页面发布，无权读取的图片只留原引用，不上传内容。",
        "source": "1116",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「按已有权限发布远程资源」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "read": "已授权资源",
          "denied": "无权读取的图片"
        }
      }
    }
  },
  "M107": {
    "feature": "首次分享与更新成功后自动复制本次链接",
    "intent": "我想点完分享或更新就能粘贴这次有效的地址。",
    "changes": {
      "copy": {
        "label": "首次分享与更新成功后自动复制本次链接",
        "type": "Orca 原生改造",
        "origin": "Orca 310 的分享流程需手动点复制，Monica 在首次生成与更新成功后均自动复制本次返回的链接并给出已复制状态反馈。",
        "expected": "首次分享与更新成功后均自动复制本次返回的地址并提示已复制，换链和缺图后继续也一样；剪贴板失败时保留链接面板不阻塞成功。发布失败时剪贴板里的对照文字不变。",
        "source": "1216",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「首次分享与更新成功后自动复制本次链接」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "first": "首次生成",
          "update": "正常更新",
          "replace": "旧地址失效换链",
          "missing": "缺图后继续",
          "clipboard": "剪贴板写入失败",
          "failed": "发布失败保留对照文字"
        },
        "dependencies": {
          "copyArtifactLink": "复制须取本次成功返回的地址。"
        }
      }
    }
  },
  "M108": {
    "feature": "换浏览器后仍能管理自己的批注",
    "intent": "我想换浏览器后继续修改自己的批注，同时保护其他人的内容。",
    "changes": {
      "owner": {
        "label": "换浏览器后仍能管理自己的批注",
        "type": "Monica 独立新增",
        "origin": "Monica 用 W3 账号识别批注作者，旧匿名批注保留原来的管理凭据。",
        "expected": "新批注显示作者工号，本人跨浏览器可改可删，其他评审人不能代改或删除。",
        "source": "963",
        "owner": "Monica",
        "exit": "项目不再提供「换浏览器后仍能管理自己的批注」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "author": "作者以工号显示",
          "edit": "本人跨浏览器修改",
          "delete": "本人跨浏览器删除",
          "other": "另一账号不可代改删"
        }
      },
      "legacy": {
        "label": "按旧凭据管理匿名批注",
        "type": "Monica 独立新增",
        "origin": "我想换浏览器后继续修改自己的批注，同时保护其他人的内容。",
        "expected": "只有持原凭据的评审人可改删旧匿名批注，其余人只读。",
        "source": "763",
        "owner": "Monica",
        "exit": "项目不再提供「换浏览器后仍能管理自己的批注」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "original": "持有原凭据",
          "other": "无原凭据"
        }
      }
    }
  },
  "M109": {
    "feature": "逐个元素写批注，换目标后能找回草稿",
    "intent": "我想在多个元素间来回切换，找回各自的批注草稿。",
    "changes": {
      "draft": {
        "label": "逐个元素写批注，换目标后能找回草稿",
        "type": "Monica 独立新增",
        "origin": "Monica 在分享页按目标保留未提交的内容，和桌面端使用相同的修复、修改、提问、认可四种意图。",
        "expected": "重选时正文和意图各归原目标。保存失败仍能继续写，编辑不改变原位置和创建时间。",
        "source": "953",
        "owner": "Monica",
        "exit": "项目不再提供「逐个元素写批注，换目标后能找回草稿」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "switch": "取消后重选不同目标",
          "retry": "保存失败后继续编辑",
          "edit": "编辑保留位置和创建时间"
        }
      },
      "intent": {
        "label": "桌面与分享页使用相同批注意图",
        "type": "Monica 功能扩展",
        "origin": "我想在多个元素间来回切换，找回各自的批注草稿。",
        "expected": "两端的修复、修改、提问、认可含义一致，旧记录仍能读。",
        "source": "1068",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「桌面与分享页使用相同批注意图」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "both": "两端意图一致",
          "legacy": "旧记录可读"
        }
      }
    }
  },
  "M110": {
    "feature": "在分享页找到批注目标，在两端复制清单",
    "intent": "我想从批注找到原位置，也能复制清单给别人。",
    "changes": {
      "locate": {
        "label": "在分享页找到批注目标，在两端复制清单",
        "type": "Monica 独立新增",
        "origin": "Monica 将 Orca 的批注托盘和编号带到分享页，点击批注可找到藏在折叠区的元素。",
        "expected": "分享页展开折叠区、滚到目标并高亮，托盘不遮挡。定位失败有提示并撤回本次展开，正文仍可读。",
        "source": "1062",
        "owner": "Monica",
        "exit": "项目不再提供「在分享页找到批注目标，在两端复制清单」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "fold": "展开折叠区且托盘不遮挡",
          "hidden": "展开仍不可见",
          "removed": "目标已删除"
        }
      },
      "number": {
        "label": "只给唯一可见的目标挂牌",
        "type": "Monica 独立新增",
        "origin": "我想从批注找到原位置，也能复制清单给别人。",
        "expected": "唯一可见目标的序号与列表一致，匹配多处不挂牌。",
        "source": "1130",
        "owner": "Monica",
        "exit": "项目不再提供「在分享页找到批注目标，在两端复制清单」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "single": "唯一可见",
          "duplicate": "多处匹配"
        }
      },
      "copy": {
        "label": "复制全部批注",
        "type": "Monica 功能扩展",
        "origin": "我想从批注找到原位置，也能复制清单给别人。",
        "expected": "复制后粘贴，保留顺序、正文和链接。",
        "source": "941",
        "owner": "Monica",
        "exit": "Orca 在相同环境完整支持「复制全部批注」且可按上述结果读回时，可撤掉本地适配。",
        "conditions": {
          "share": "分享页",
          "desktop": "桌面浏览器托盘"
        }
      }
    }
  },
  "M111": {
    "feature": "搜索未安装的智能体，断网后接着安装",
    "intent": "我想直接找到尚未安装的智能体，断网后接着安装。",
    "changes": {
      "find": {
        "label": "从搜索定位安装入口",
        "type": "Orca 原生改造",
        "origin": "次要分组平时收起，搜索时展开命中行。",
        "expected": "搜索后命中行可见并可安装，普通新建也能发起安装。",
        "source": "860",
        "owner": "Monica",
        "exit": "原生搜索和普通新建均可直接安装未安装项时可接管。",
        "conditions": {
          "search": "设置搜索未安装项",
          "newSession": "从普通新建入口安装"
        }
      },
      "resume": {
        "label": "重试中断的安装",
        "type": "Orca 原生改造",
        "origin": "同一资产复用下载进度，并处理 Windows 短暂占用。",
        "expected": "同版本同资产从中断处继续，校验通过后能启动。Windows 文件占用解除后能安装。",
        "source": "942",
        "owner": "Monica",
        "exit": "原生重试支持同一资产续传、校验和 Windows 文件占用恢复时可接管。",
        "conditions": {
          "network": "断网后恢复同版下载并启动",
          "lock": "Windows 文件占用解除后安装"
        }
      }
    }
  },
  "M112": {
    "feature": "按主机找回已卸载智能体的会话",
    "intent": "我想找回原主机上曾用过的智能体记录，即使它已卸载。",
    "changes": {
      "filter": {
        "label": "按所选主机筛选历史",
        "type": "Orca 原生改造",
        "origin": "同时参考所选主机的安装清单和已载入历史。",
        "expected": "只列所选主机已安装或已有记录的智能体。卸载后仍能筛出旧记录，同名会话不串主机，重装后可继续原会话。",
        "source": "1048",
        "owner": "Monica",
        "exit": "原生按主机取安装与历史并集且可在原主机恢复时可接管。",
        "conditions": {
          "uninstalled": "卸载后仍有历史",
          "host": "切换主机，核对同名不同 ID",
          "resume": "原主机重装后继续"
        }
      }
    }
  },
  "M113": {
    "feature": "在 Windows 启动 DSH，重启后回到原目录继续",
    "intent": "我想从选择的工作树开始 DSH 对话，重启后回到原目录续聊。",
    "changes": {
      "launch": {
        "label": "在指定工作树发送首条消息",
        "type": "Monica 功能扩展",
        "origin": "为终端接入 DSH 启动和首条输入。",
        "expected": "首条消息在选定工作树执行，能读到该树的测试文件。",
        "source": "581",
        "owner": "Monica",
        "exit": "原生支持在所选目录启动并接收首条消息时可接管。"
      },
      "history": {
        "label": "搜索并继续原 DSH 会话",
        "type": "Monica 功能扩展",
        "origin": "按可核验的编号和原本机目录恢复。",
        "expected": "重启可搜索并继续原会话。编号缺失或无效、目录为空或相对路径时不能列为可恢复。原目录已经不存在时报告失败。",
        "source": "939",
        "owner": "Monica",
        "exit": "原生能筛除无效记录并在原目录续聊时可接管。",
        "conditions": {
          "resume": "重启后搜索并继续",
          "id": "缺失或无效会话编号",
          "cwd": "原目录字段为空或相对路径",
          "missing": "原绝对目录已经不存在"
        }
      }
    }
  },
  "M114": {
    "feature": "从终端启动 CodeAgent 并续回原会话",
    "intent": "我想从终端启动 CodeAgent，关闭后能从历史找回同一次会话。",
    "changes": {
      "resume": {
        "label": "启动并继续 CodeAgent",
        "type": "Monica 功能扩展",
        "origin": "把内网 CLI 和它的日志接入原生终端及历史。",
        "expected": "首条消息到达所选 CodeAgent。历史出现原会话，点击继续后使用同一会话 ID，后续回复能引用此前内容。",
        "source": "964",
        "owner": "Monica",
        "exit": "原生支持该 CLI 首条消息、日志发现和按原编号继续时可接管。",
        "conditions": {
          "launch": "选 CodeAgent 启动并发送独特内容",
          "history": "关闭后在历史找到原记录",
          "resume": "按原编号继续并引用此前内容"
        }
      }
    }
  },
  "M115": {
    "feature": "重启后关闭远端文件，保留本地草稿",
    "intent": "我想让配对主机关闭的文件同步消失，同时保留本地未保存的改动。",
    "changes": {
      "mirror": {
        "label": "重启后同步关闭镜像文件",
        "type": "Orca 原生改造",
        "origin": "区分有权列出编辑器文件的快照和不包含编辑器清单的恢复快照，并保护有草稿的镜像。",
        "expected": "重启后同一文件不重复，缺少编辑器清单的恢复快照不能据此删除镜像。原端关闭后干净镜像消失，未保存草稿保留。镜像端关闭只影响对应主机和标签，普通本地文件仍可同步。",
        "source": "631",
        "owner": "Monica",
        "exit": "原生能避免回传、保护草稿并按正确主机和标签同步关闭时可接管。",
        "conditions": {
          "echo": "重启后同一文件不重复",
          "partial": "仅终端或浏览器的恢复快照不得误关文件",
          "clean": "原端关闭干净镜像",
          "draft": "原端关闭有本地草稿的镜像",
          "reverse": "镜像端反向关闭指定文件",
          "local": "普通本地文件仍可同步"
        }
      }
    }
  },
  "M116": {
    "feature": "Windows 上 Cursor 和 Claude 共用工具钩子",
    "intent": "我希望 Cursor 导入 Claude 配置后工具仍能执行，用户自己的权限规则保持不变。",
    "changes": {
      "hooks": {
        "label": "共用 Windows 工具钩子",
        "type": "Orca 原生改造",
        "origin": "Cursor 导入只读命令，需带齐参数并避免重复上报。",
        "expected": "Cursor 返回文件内容和 ok，无 JSON 报错或重复上报。Claude 被拒时不执行，获准后才执行。每个托管事件只留一份，用户钩子的顺序、参数和权限不变。",
        "source": "975",
        "owner": "Monica",
        "exit": "原生能在导入模式下正确调用、去重且保留权限和个人钩子时可接管。",
        "conditions": {
          "upgrade": "升级并连续启动两次，核对托管和个人钩子",
          "read": "Cursor 读取文件",
          "command": "Cursor 执行命令",
          "deny": "Claude 拒绝执行",
          "allow": "Claude 获准后执行"
        }
      }
    }
  },
  "M117": {
    "feature": "Windows 上 Cursor 沿用企业证书",
    "intent": "我想让 Cursor 沿用公司电脑信任的证书，保留自己的设置。",
    "changes": {
      "ca": {
        "label": "在 Windows 首次启用系统证书",
        "type": "Orca 原生改造",
        "origin": "只在本机首次补默认环境变量，尊重旧值和删除。",
        "expected": "首次默认 NODE_USE_SYSTEM_CA=1，Cursor 能回复且无证书链错误。已有同名设置即使大小写不同也不覆盖，手动删除后重启不补回。",
        "source": "959",
        "owner": "Monica",
        "exit": "原生默认使用受信证书且不覆盖用户选择时可接管。",
        "conditions": {
          "first": "新配置启动并实际回复",
          "legacy": "旧配置已有大小写不同的同名变量",
          "deleted": "删除默认值后重启"
        }
      }
    }
  },
  "M118": {
    "feature": "Cursor 用量归属和历史会话续接",
    "intent": "我想只看当前 Cursor 账号的用量，并从原入口接续会话。",
    "changes": {
      "account": {
        "label": "切号后刷新用量",
        "type": "Orca 原生改造",
        "origin": "拒绝把前一个执行账号的迟到结果显示给当前账号。",
        "expected": "只显示当前账号的套餐和用量，切号或登出后迟到的旧读数不能再出现。",
        "source": "1151",
        "owner": "Monica",
        "exit": "原生对切号和登出均能隔离在途结果时可接管。",
        "conditions": {
          "refresh": "当前账号刷新",
          "switch": "请求期间切号",
          "logout": "请求期间登出"
        }
      },
      "resume": {
        "label": "从历史继续 Cursor 会话",
        "type": "Orca 原生改造",
        "origin": "区分终端和原生聊天的恢复入口。",
        "expected": "终端回到原目录和原会话，聊天接回原对话，两边都能看见此前内容并继续发送。",
        "source": "578",
        "owner": "Monica",
        "exit": "原生能按来源继续原会话并保留目录与内容时可接管。",
        "conditions": {
          "terminal": "重新登录并重启后继续终端",
          "chat": "重新登录并重启后继续聊天"
        }
      }
    }
  },
  "M119": {
    "feature": "托管目录太深时仍能启动 Codex",
    "intent": "我想在目录较深的托管账号上启动 Codex，不改用户原配置。",
    "changes": {
      "guard": {
        "label": "在长短托管路径间切换",
        "type": "Orca 原生改造",
        "origin": "本地曾移植长路径保护，现沿用 Orca 的托管配置处理。",
        "expected": "会话收到回复，仅超限时托管配置带有关闭守护进程自启的保护标记，换回普通路径后标记清除，用户原配置逐字不变。",
        "source": "646",
        "owner": "Orca",
        "exit": "核对原生长路径启动和短路径还原均不改变用户原配置，再由人决定是否退出。",
        "conditions": {
          "long": "真实套接字路径超限",
          "short": "同一托管配置移回普通路径",
          "user": "对照用户配置原文"
        }
      }
    }
  },
  "M120": {
    "feature": "设置 Codex 每次请求的上传上限",
    "intent": "我想让每次上传都在网关限制内，整理有进展时继续等待。",
    "changes": {
      "limit": {
        "label": "选择上传上限并关闭优化",
        "type": "Monica 功能扩展",
        "origin": "本机提供预设和自定义上限，修改会影响共用配置。",
        "expected": "可见启用进度和共享配置影响，重启保留预设或自定义选择，关闭后无关改动保留。",
        "source": "1047",
        "owner": "Monica",
        "exit": "原生提供同样的上限选择、影响提示及可逆启停时可接管。",
        "conditions": {
          "enable": "安装版启用进度和共享配置说明",
          "preset": "0.1 MB 和 1 MB 预设",
          "custom": "自定义后重启",
          "disable": "另改无关配置后关闭"
        }
      },
      "budget": {
        "label": "在上限内持续整理并发送",
        "type": "Monica 功能扩展",
        "origin": "按实际上传字节和整理进度决定能否继续。",
        "expected": "摘要和主请求每次上传均在上限内。持续推进可超过 8 步和 240 秒，覆盖不增且缩减不足时停止，仍超限的主请求不发。",
        "source": "1126",
        "owner": "Monica",
        "exit": "原生能约束每次上传并按进展终止时可接管。",
        "conditions": {
          "summary": "逐次核对摘要请求",
          "main": "核对主请求及仍超限时不发",
          "progress": "覆盖推进越过八步和四分钟",
          "stalled": "覆盖不增且缩减不足"
        }
      }
    }
  },
  "M121": {
    "feature": "查看每次 Codex 请求的优化诊断",
    "intent": "我想知道请求在哪一步变小或停止，并能查看真实用量。",
    "changes": {
      "timeline": {
        "label": "展开每次尝试的诊断",
        "type": "Monica 功能扩展",
        "origin": "区分摘要与主请求，记录过程而非只报最终状态。",
        "expected": "摘要和主请求按尝试列出上限、实际大小、缓存、覆盖、等待和停止原因。来源不明单列，未确认送达和省略步数有标识。重启记住选择，停采后可查保留期内记录且无新增，清空不改变开关。",
        "source": "1002",
        "owner": "Monica",
        "exit": "原生有逐次可追溯诊断和同等采集控制时可接管。",
        "conditions": {
          "normal": "普通请求",
          "multi": "多步与重试，含省略步数",
          "unknown": "没有线程和会话标识",
          "disconnect": "上游收到正文后断流",
          "restart": "重启后保留采集选择",
          "stop": "停采后旧记录可查且无新增",
          "clear": "清空不改变开关"
        }
      },
      "usage": {
        "label": "对照上游用量",
        "type": "Monica 功能扩展",
        "origin": "仅 1 MB 档给原生压缩的提示值与真实用量分开。",
        "expected": "诊断用量与上游一致，1 MB 档的压缩提示不改变读数。",
        "source": "1058",
        "owner": "Monica",
        "exit": "原生在各预算下均显示真实用量时可接管。"
      }
    }
  },
  "M122": {
    "feature": "借用局域网设备的 Codex 额度与出口",
    "intent": "我想按需借用另一台电脑的额度或网络，升级后继续使用原授权。",
    "changes": {
      "share": {
        "label": "选择共享来源并管理权限",
        "type": "Monica 功能扩展",
        "origin": "把额度和出口分开选择，限制管理入口。",
        "expected": "可分别或合用额度和出口。离线报错并保留选择，上线后下次请求恢复。仅主窗能管理，已登记项目和工作区副窗顶层能查状态，内嵌页面无权访问。",
        "source": "1056",
        "owner": "Monica",
        "exit": "原生支持分选、合用、断线恢复和窗口权限时可接管。",
        "conditions": {
          "quota": "只借额度",
          "network": "只借出口",
          "both": "合用额度与出口",
          "offline": "离线后恢复",
          "window": "项目和工作区副窗顶层只读",
          "embed": "内嵌页面无权访问"
        }
      },
      "restore": {
        "label": "升级后再复制原共享链接",
        "type": "Monica 功能扩展",
        "origin": "旧共享首次再复制时建立绑定，避免换设备或账号后误连。",
        "expected": "原地址、端口、证书和设备匹配时恢复共享，额度还须原账号。再次复制后旧链接仍可用，绑定不匹配不恢复，撤销重启后拒绝接入。",
        "source": "1141",
        "owner": "Monica",
        "exit": "原生按原设备、证书及账号恢复并持久撤销时可接管。",
        "conditions": {
          "old": "借入端旧服务运行时原地升级并用旧链接",
          "mismatch": "地址、端口、证书或设备不匹配",
          "account": "额度提供账号不匹配",
          "revoke": "撤销后重启"
        }
      }
    }
  },
  "M128": {
    "feature": "Monica Fix 定时逐单维护项目",
    "intent": "我想让 Monica Fix 到点逐单处理项目问题，只在有结果时收到回复。",
    "changes": {
      "tick": {
        "label": "到点领取和回报任务",
        "type": "Monica 独立新增",
        "origin": "仅通过维护轮询领取已登记项目的开放标记单。",
        "expected": "两单串行使用独立工作树，进度和结果回原 Bot 会话，重启不重复领取已处理项，没有待处理项或待回报结果时不发通知。",
        "source": "93b3cb908e1",
        "owner": "Monica",
        "exit": "取消定时派工或有等效隔离领取和静默回报机制时经确认撤销。",
        "conditions": {
          "schedule": "真实到点处理两张开放单",
          "report": "原 Bot 会话收到进度和结果",
          "restart": "重启不重复领取",
          "quiet": "无待处理和待回报时静默"
        }
      }
    }
  },
  "M129": {
    "feature": "按授权方筛选自动化主机",
    "intent": "我想区分不同授权方下的同名主机和旧任务。",
    "changes": {
      "host": {
        "label": "按授权方筛选自动化",
        "type": "Orca 原生改造",
        "origin": "按授权方区分同名主机和未分配任务。",
        "expected": "单个授权方平铺，多个默认折叠，搜索展开匹配组，清空后已选组仍展开。同名主机和旧任务各自只筛出对应一方的记录。",
        "source": "890",
        "owner": "Monica",
        "exit": "原生按授权方分组、搜索并正确筛出旧任务时可接管。",
        "conditions": {
          "one": "单授权方平铺",
          "many": "多授权方默认折叠",
          "search": "超过 50 项后搜索并清空",
          "same": "同名主机各自筛选",
          "legacy": "未分配的旧任务各自筛选"
        }
      }
    }
  },
  "M130": {
    "feature": "保存后才创建计划和验收自动化",
    "intent": "我想先查看计划和验收，决定时间并保存后才启用自动化。",
    "changes": {
      "schedule": {
        "label": "保存后创建周期任务",
        "type": "Monica 功能扩展",
        "origin": "打开流程本身不应自动创建任务。",
        "expected": "仅查看或取消不创建任务，保存后只建一份。刷新已有任务只同步托管提示，用户设置保留，到点在指定主机运行。",
        "source": "826",
        "owner": "Monica",
        "exit": "撤去工作流定时入口或原生支持显式保存、更新提示和调度保留时可接管。",
        "conditions": {
          "plan": "进入计划后取消",
          "accept": "进入验收后取消",
          "save": "保存并重开不重复",
          "refresh": "已有任务保留用户设置",
          "due": "指定主机真实到点执行"
        }
      }
    }
  },
  "M131": {
    "feature": "核对安装版指南和三个工作流的随包技能",
    "intent": "我想安装后就能查对应版本的指南，并分别开始计划、验收和指标配置。",
    "changes": {
      "guide": {
        "label": "查看随包项目指南",
        "type": "Monica 功能扩展",
        "origin": "按安装版本提供工作台指南。",
        "expected": "安装包内执行 orca skills get bw 返回匹配该安装版本的指南。",
        "source": "810",
        "owner": "Monica",
        "exit": "原生按安装版本分发同一指南时可接管。"
      },
      "workflow": {
        "label": "启动三个工作流草稿",
        "type": "Monica 功能扩展",
        "origin": "分别在所属工作树准备完整技能包。",
        "expected": "各入口打开未发送的草稿，所在工作树能读到技能正文和引用文件。重启后三个工作区仍可见、互不覆盖。",
        "source": "521",
        "owner": "Monica",
        "exit": "工作流撤销或原生能独立准备三个完整技能包和工作区时可接管。",
        "conditions": {
          "plan": "版本计划",
          "accept": "版本验收",
          "metrics": "配置指标",
          "restart": "重启后重开三个工作区"
        },
        "dependencies": {
          "native-workspace.ts": "查找原有固定分支和工作树，避免重启后另建重复工作区。"
        }
      }
    }
  },
  "M132": {
    "feature": "用 WeLink 会议助手预订单场会议",
    "intent": "我想直接请会议助手订一场会，并核对每位参会人。",
    "changes": {
      "book": {
        "label": "用 WeLink 会议助手预订单场会议",
        "type": "Monica 功能扩展",
        "origin": "无需绑定项目或版本，Monica 用助手所在机器的 WeLink 账号订会。",
        "expected": "有人缺少账号时列出姓名并暂停预订。确认后只建一场，回执逐人对应，时间和入会链接可查。只展示实际返回的会议号，缺失时说明原因并给会议 ID。",
        "source": "822",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「用 WeLink 会议助手预订单场会议」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "missing": "缺少账号时暂停",
          "confirm": "补齐或移除后确认",
          "receipt": "核对人员时间和入会链接",
          "number": "没有返回会议号时说明原因"
        }
      }
    }
  },
  "M133": {
    "feature": "保存例会安排，确认本次订会和纪要草稿",
    "intent": "我想复用例会安排，每次确认后再订会和通知同事。",
    "changes": {
      "recurring": {
        "label": "保存例会安排，确认本次订会和纪要草稿",
        "type": "Monica 独立新增",
        "origin": "Monica 记住周期、参会人和议题，保存配置不会自动订会。",
        "expected": "确认本次安排后才订会、添加议题并通知指定群，重复确认不会重复订会或发群。会议室只按明确要求预订。会后确认全文才写入待发送草稿。",
        "source": "968",
        "owner": "Monica",
        "exit": "项目不再提供「保存例会安排，确认本次订会和纪要草稿」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "save": "只保存例会配置",
          "confirm": "确认本次才订会并加议题",
          "notify": "通知指定群",
          "repeat": "重复确认不重复执行",
          "room": "仅按明示要求订会议室",
          "draft": "确认全文后仅写草稿"
        }
      }
    }
  },
  "M134": {
    "feature": "从同一会议的多段录制中选取转写",
    "intent": "我想只提取选中的录制，或明确拿到同一会议的全部转写。",
    "changes": {
      "recording": {
        "label": "从同一会议的多段录制中选取转写",
        "type": "Monica 功能扩展",
        "origin": "Monica 用项目内已登录的浏览器读取 eMeeting 录制，可只取一段或明确取全部。",
        "expected": "录制名保留日期，单段只返回所选内容，全部覆盖清单各段。加载慢时会重试，无语音与读取失败有不同提示，登录失效可在原页登录后重试。",
        "source": "689",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「从同一会议的多段录制中选取转写」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "list": "清单保留日期",
          "name": "按完整名称选取",
          "index": "按序号选取",
          "all": "请求全部",
          "slow": "慢加载重试",
          "silent": "无语音",
          "login": "登录失效后原页重试",
          "wrong": "错误会议不混入结果"
        }
      }
    }
  },
  "M135": {
    "feature": "整理计划和验收纪要，把验收纪要写入会议草稿",
    "intent": "我想分别整理两份纪要，只把验收内容写进本次会议草稿。",
    "changes": {
      "minutes": {
        "label": "整理计划和验收纪要，把验收纪要写入会议草稿",
        "type": "Monica 独立新增",
        "origin": "两屏分别整理当前版本的纪要，只有验收屏可同步到验收材料中登记的会议。",
        "expected": "重开后两份纪要各自保留共识和遗留，验收按目标分组。未登记会议不能同步，核对会议和全文并确认后只写草稿，最终由人发送。更换会议或草稿须重新预览，相邻版本会议不变，板面确认由人完成。",
        "source": "522",
        "owner": "Monica",
        "exit": "项目不再提供「整理计划和验收纪要，把验收纪要写入会议草稿」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "plan": "计划纪要重开",
          "accept": "验收纪要按目标分组重开",
          "missing": "未登记会议不能同步",
          "preview": "会议或草稿变更重新预览",
          "write": "确认后仅写本次草稿",
          "other": "相邻版本会议不变"
        }
      }
    }
  },
  "M136": {
    "feature": "Windows 更新续传",
    "intent": "我想断网后接着下载，确认包完整后再安装。",
    "changes": {
      "resume": {
        "label": "断网后继续下载并校验",
        "type": "Orca 原生改造",
        "origin": "跨重试保留与目标安装包匹配的片段。",
        "expected": "网络恢复后，从匹配安装包的断点继续下载，校验通过后才可安装。用损坏片段续传导致校验失败时，清掉坏片段，重试时重新下载。服务器直接返回完整文件时，用该完整文件校验，不拼接旧片段，也无需再下载一次。",
        "source": "453",
        "owner": "Monica",
        "exit": "原生续传能校验包身份、清除坏片段并正确使用完整响应时可接管。",
        "conditions": {
          "resume": "断网恢复后继续匹配的包",
          "corrupt": "坏片段加剩余内容，校验失败后重试",
          "full": "坏片段遇完整响应，只用完整文件，不再下载一次"
        }
      }
    }
  },
  "M137": {
    "feature": "配置冲突恢复",
    "intent": "我想知道哪份配置较新，仍能自行决定保留哪份。",
    "changes": {
      "recommend": {
        "label": "按修改时间选择配置",
        "type": "Orca 原生改造",
        "origin": "沿用原生冲突和归档流程，取消固定偏向 SQLite 的推荐。",
        "expected": "交互启动时，能读取同一配置的 SQLite 和 JSON，且 JSON 与 SQLite 记录的已接受副本不匹配，才弹出选择框。Monica 按文件修改时间推荐并默认选中较新的副本。时间相同或任一时间未知时，两份均无推荐标记，默认退出。确认选择后，应用归档两份原副本，重启后读回所选配置。",
        "source": "08967805efe",
        "owner": "Monica",
        "exit": "原生也按时间推荐，无法比较时默认退出，且保留两份归档时可接管。",
        "conditions": {
          "accepted": "已接受的副本不再询问",
          "sqlite": "SQLite 更新",
          "json": "JSON 更新",
          "tie": "两份时间相同",
          "unknown": "任一时间未知",
          "chooseSqlite": "选择 SQLite 后重启",
          "chooseJson": "选择 JSON 后重启"
        }
      }
    }
  },
  "M138": {
    "feature": "管理旧的社区分享",
    "intent": "我想取回或撤回以前发过的链接。",
    "changes": {
      "existing": {
        "label": "复制或撤回旧链接",
        "type": "Orca 原生改造",
        "origin": "停用社区新分享后仍要让原发布人管理旧记录。",
        "expected": "两类旧记录都可查看，复制后剪贴板地址与所选记录一致，确认撤回后对应测试链接失效。",
        "source": "78b0bd70176",
        "owner": "Monica",
        "exit": "旧分享全部失效且不再支持管理时可申请退出。",
        "conditions": {
          "botCopy": "复制 Bot 旧链接",
          "skillCopy": "复制技能旧链接",
          "botRevoke": "撤回 Bot 分享",
          "skillRevoke": "撤回技能分享"
        }
      },
      "entry": {
        "label": "限制新建社区分享",
        "type": "Orca 原生改造",
        "origin": "关闭新分享时仍要保留查找技能的入口。",
        "expected": "Bot 和技能均不提供新建社区云分享，技能库仍能打开。",
        "source": "78b0bd70176",
        "owner": "Monica",
        "exit": "原生支持停用新分享且保留技能库时可撤掉适配。",
        "conditions": {
          "bot": "查看助手设置首页的分享按钮",
          "panel": "查看助手面板更多菜单里的分享和发送副本入口",
          "skill": "查看技能分享入口",
          "library": "从技能页打开技能库"
        }
      }
    }
  },
  "M139": {
    "feature": "弹窗内的失败通知",
    "intent": "我想保留正在编辑的内容，直接展开错误再处理。",
    "changes": {
      "details": {
        "label": "在设置弹窗内展开错误",
        "type": "Orca 原生改造",
        "origin": "弹窗打开时也需要能点击通知中的详情。",
        "expected": "详情可展开并显示具体错误，弹窗仍打开且保留输入。",
        "source": "c8362461170",
        "owner": "Monica",
        "exit": "原生弹窗允许操作通知且不丢输入时可撤掉交互适配。"
      },
      "stack": {
        "label": "在多条通知间操作",
        "type": "Orca 原生改造",
        "origin": "详情展开会改变通知高度，后续通知不能遮挡操作。",
        "expected": "两条通知同时出现时互不遮挡，展开后各自的操作仍可点击。",
        "source": "bd9b5b7212a",
        "owner": "Monica",
        "exit": "原生能随详情高度重新排列且保持可点时可撤掉布局适配。"
      }
    }
  },
  "M140": {
    "feature": "设置归属",
    "intent": "我想分别设置两台电脑，又不想把本机账号切到同事的电脑。",
    "changes": {
      "preferences": {
        "label": "按所选主机保存偏好",
        "type": "Orca 原生改造",
        "origin": "在同一设置页配置两台电脑时，历史和分支偏好需要分别生效。",
        "expected": "重启并重连后，两台电脑分别读回各自保存的值。",
        "source": "e6ebf32872d",
        "owner": "Monica",
        "exit": "上游按目标主机管理这些偏好且重启不混用后可由原生维护。",
        "conditions": {
          "codex": "Codex 跨账号共享历史",
          "shell": "按工作树隔离 Shell 历史",
          "git": "Git 自定义分支前缀"
        }
      },
      "accounts": {
        "label": "保持各连接的归属",
        "type": "Orca 原生改造",
        "origin": "桌面身份与 Bot 的执行机有各自的连接范围。",
        "expected": "W3 和四张桌面集成卡仍属 A，Bot 依照自己的执行机使用连接。",
        "source": "5827bd81a0f",
        "owner": "Monica",
        "exit": "原生能区分本机身份与 Bot 执行机连接时可撤掉适配。",
        "conditions": {
          "w3": "切换后核对 W3",
          "desktop": "切换后核对桌面集成",
          "bot": "查看已绑定 Bot 的连接"
        }
      }
    }
  },
  "M141": {
    "feature": "移除项目登记",
    "intent": "我想从指定电脑移除一个项目，保留文件和另一台电脑的登记。",
    "changes": {
      "remove": {
        "label": "按所选主机移除项目",
        "type": "Orca 原生改造",
        "origin": "同名项目和确认期间被替换的登记容易造成误删。",
        "expected": "确认框显示项目和主机。只移除选中登记，另一端登记及文件不变。确认前登记被替换时拒绝旧确认，保留新登记。",
        "source": "5921f8684ae",
        "owner": "Monica",
        "exit": "上游移除操作能按主机核对当前登记、拒绝过期确认并保留文件后可撤掉适配。",
        "conditions": {
          "selected": "从项目入口确认移除所选主机的登记",
          "stale": "侧栏打开确认后替换登记"
        },
        "dependencies": {
          "repo-removal-registration.ts": "从入口保留原登记身份，确认时与目标机当前登记核对。"
        }
      }
    }
  },
  "M142": {
    "feature": "版本栏标题操作",
    "intent": "我想用鼠标或键盘找到帮助和新建版本。",
    "changes": {
      "visibility": {
        "label": "找到标题操作",
        "type": "Monica 功能扩展",
        "origin": "复用侧栏悬停区域，同时保留键盘、引导和触屏入口。",
        "expected": "悬停侧栏或标题内有焦点时显示折叠箭头、帮助和新建，移出且失焦后收起，标题不跳动。引导和新建期间不隐藏。无悬停能力的设备常显。",
        "source": "df26a072fbf",
        "owner": "Monica",
        "exit": "原生分组标题支持同等交互和可见性时可撤掉适配。",
        "conditions": {
          "hover": "移入和移出侧栏",
          "focus": "用 Tab 进入和离开标题",
          "guide": "引导进行中",
          "creating": "新建版本期间",
          "touch": "无悬停能力"
        }
      },
      "actions": {
        "label": "分别操作折叠、帮助和新建",
        "type": "Monica 功能扩展",
        "origin": "标题和内部按钮不能互相触发。",
        "expected": "回车或空格可折叠展开，激活帮助或新建不误折叠。",
        "source": "df26a072fbf",
        "owner": "Monica",
        "exit": "原生提供同等键盘和独立按钮操作时可撤掉适配。",
        "conditions": {
          "toggle": "键盘折叠和展开",
          "help": "激活帮助",
          "create": "激活新建"
        }
      }
    }
  },
  "M143": {
    "feature": "保存未结束时继续输入或切版",
    "intent": "我想在保存时继续打字，切版回来也不丢新输入。",
    "changes": {
      "save": {
        "label": "保存未结束时继续输入或切版",
        "type": "Monica 独立新增",
        "origin": "自动保存可能比打字慢。旧的保存结果只能更新原版本，不能抹掉后来输入的字。",
        "expected": "停在原版时两段文字最终都能读回。切版后另一版不变，切回仍有新输入。",
        "source": "420",
        "owner": "Monica",
        "exit": "项目不再提供「保存未结束时继续输入或切版」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "stay": "停留在当前版本",
          "leave": "保存期间切换版本后切回"
        }
      }
    }
  },
  "M144": {
    "feature": "在计分表比较近 13 周的指标",
    "intent": "我想逐周比较指标，区分未达标和没有可比数据。",
    "changes": {
      "weeks": {
        "label": "在计分表比较近 13 周的指标",
        "type": "Monica 独立新增",
        "origin": "把结果和影响它的指标排在一起，方便逐周看哪些已达标、哪些还差得远。",
        "expected": "默认打开「计分表」，滞后指标下列出对应的引领指标，突出本周，另列当前值和目标。悬停能对上各周的值、样本和来源，空周显示横线。按目标给周读数着色，没有可比目标时保持中性色。未记住其他有效页签时默认显示计分表，包含前 12 周和本周。以目标 ≤ 10 小时为例，10、11、13 小时分别显示达标、接近和明显偏离三种颜色。缺目标或单位不匹配时保持中性色。",
        "source": "1087",
        "owner": "Monica",
        "exit": "项目不再提供「在计分表比较近 13 周的指标」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "default": "多特性且未记住有效页签",
          "group": "滞后与对应引领指标",
          "range": "前十二周与本周",
          "hover": "悬停核对值样本与来源",
          "empty": "空周",
          "threshold": "目标分界着色",
          "neutral": "缺目标或单位不符"
        }
      }
    }
  },
  "M146": {
    "feature": "给已有工作区补关联 CodeHub 议题",
    "intent": "我想给已有工作区补上本仓议题，避免关联到同号的另一个仓。",
    "changes": {
      "link": {
        "label": "搜索或粘贴本仓议题并保存",
        "type": "Orca 原生改造",
        "origin": "我想给已有工作区补上本仓议题，避免关联到同号的另一个仓。",
        "expected": "保存后关联指向当前仓库和正确议题。仓库身份暂不可用时会提示，操作不能写入另一仓库的议题。",
        "source": "861",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「搜索或粘贴本仓议题并保存」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "search": "搜索选择",
          "link": "粘贴本仓链接",
          "foreign": "跨仓链接",
          "pending": "仓库身份尚未加载"
        }
      }
    }
  },
  "M148": {
    "feature": "网页批注托盘",
    "intent": "我想暂时让开网页内容，再回来继续编辑。",
    "changes": {
      "collapse": {
        "label": "收起再展开批注托盘",
        "type": "Orca 原生改造",
        "origin": "托盘挡住网页时，需要暂时收起而不丢编辑内容。",
        "expected": "收起后能点到原来被托盘主体挡住的网页，展开后意见、所选意图和已有批注数量不变。",
        "source": "32043a81044",
        "owner": "Orca",
        "exit": "上游已支持托盘收起，核对点击可达及草稿保留等效并经人确认后可退出。",
        "conditions": {
          "hit": "收起后点击原遮挡区",
          "draft": "展开后查看意见、意图和数量"
        }
      }
    }
  },
  "M149": {
    "feature": "第一次批注就能点选元素并就近填写",
    "intent": "我想第一次就能点选元素，在小窗口底部也能写完批注。",
    "changes": {
      "first": {
        "label": "第一次批注就能点选元素并就近填写",
        "type": "Monica 独立新增",
        "origin": "Monica 让没有批注的分享页从折叠按钮直接进入选取，靠近底边也能填写和提交。",
        "expected": "一次点击就能选元素，编辑框靠近目标且不越过底边，内容过长可滚动。快捷键提交后列表出现新批注，点击能回到目标。",
        "source": "804",
        "owner": "Monica",
        "exit": "项目不再提供「第一次批注就能点选元素并就近填写」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "pick": "空列表首次点选",
          "bottom": "底边元素就近填写",
          "scroll": "长文滚动",
          "submit": "快捷键提交",
          "return": "从列表返回目标"
        }
      }
    }
  },
  "M150": {
    "feature": "从侧栏查看哪些智能体需要处理",
    "intent": "我想在新装的 Monica 里找到会话看板，从侧栏查看待处理的会话。",
    "changes": {
      "entry": {
        "label": "搜索和启用会话看板",
        "type": "Orca 原生改造",
        "origin": "Orca 在已有开启记录时展示实验项，Monica 在干净配置也可见和搜索。",
        "expected": "首次使用即可看到并搜索到开关。主动开启后侧栏出现入口，可在窗口内或弹窗区分需要处理、工作中和已完成的会话。关闭后侧栏入口与窗口内看板消失。",
        "source": "785",
        "owner": "Monica",
        "exit": "原生允许新档直接看到和搜索开关，关闭后恢复导航时可接管。",
        "conditions": {
          "clean": "新档直接浏览实验设置",
          "search": "新档搜索看板开关",
          "sidebar": "启用后从侧栏打开并检查三类真实会话",
          "popout": "切换到弹窗查看",
          "off": "回到窗口内模式再停用"
        }
      }
    }
  },
  "M151": {
    "feature": "在活动中心筛选不同工作区的请求",
    "intent": "我想从左栏筛选多个工作区的请求，之后自己选择保留哪些入口。",
    "changes": {
      "rail": {
        "label": "升级后从左栏查看活动中心",
        "type": "Orca 原生改造",
        "origin": "首次迁移统一启用两个入口，以后尊重分别保存的选择。",
        "expected": "新档和未迁移旧档首次均启用应用栏与活动中心，即使旧档曾关闭。请求可跨工作区排序和筛选。迁移后只关活动中心仍有左栏，关闭应用栏会一并关闭活动中心并隐藏入口。重启保留选择，区分入口隐藏、空列表与仍打开的面板。",
        "source": "1277",
        "owner": "Monica",
        "exit": "原生兼容 Monica 旧档首次迁移，后续保留选择时可接管。",
        "conditions": {
          "newProfile": "新档默认打开两个入口",
          "migration": "未迁移旧档，含以前手动关闭的选项",
          "activity": "只关活动中心再启动",
          "rail": "关闭应用栏后再启动",
          "requests": "两个工作区的请求排序和筛选"
        }
      }
    }
  },
  "M152": {
    "feature": "从超长 DSH 日志续回原会话",
    "intent": "我想在 DSH 日志里有超长记录时继续之前的对话。",
    "changes": {
      "large": {
        "label": "继续包含超长记录的会话",
        "type": "Monica 功能扩展",
        "origin": "预览截断仍应保留可恢复身份。",
        "expected": "过长的单条记录可被截断，其他对话仍可识别，继续时使用原编号和目录。",
        "source": "939",
        "owner": "Monica",
        "exit": "原生两类日志均能保留编号和目录并续聊时可接管。",
        "conditions": {
          "compressed": "压缩日志",
          "plain": "明文日志"
        }
      }
    }
  },
  "M153": {
    "feature": "切换工作树后分栏和键盘输入回到原终端",
    "intent": "我想切换工作区和收起资源管理器后，仍能在正确的分栏操作。",
    "changes": {
      "layout": {
        "label": "收起资源管理器后使用分栏",
        "type": "Orca 原生改造",
        "origin": "版本和指标视图有自己的页头，不应再给原生资源管理器开关重复留空。",
        "expected": "普通工作区收起右栏时为开关留位置，版本和指标视图不重复留空，页头分栏仍可操作。A 的两个终端保留布局和内容，切到 B 后输入进入 B，回 A 后进入 A 的活动终端。",
        "source": "785",
        "owner": "Monica",
        "exit": "原生可按宿主页头选择是否保留空间，且分栏和输入焦点仍正确时可接管。",
        "conditions": {
          "normal": "普通工作区收起及展开右栏",
          "cycle": "版本工作区收起右栏",
          "metrics": "指标视图收起右栏",
          "switch": "A 分栏切到 B 再回 A，分别输入"
        }
      }
    }
  },
  "M154": {
    "feature": "在窄窗配置 WeLink 并看连接状态",
    "intent": "我想在窄面板配置 WeLink 并辨认连接状态。",
    "changes": {
      "compact": {
        "label": "在窄窗口保存连接信息",
        "type": "Monica 独立新增",
        "origin": "让 WeLink 的配置和连接状态在有限空间仍可操作。",
        "expected": "图标、两个输入框和保存按钮同排可用，提示能区分配置和连接状态，重启后能看到 AK，SK 仅显示已保存的掩码。",
        "source": "1078",
        "owner": "Monica",
        "exit": "撤除 WeLink 配置或已有同等窄窗可用性后经确认撤销。",
        "conditions": {
          "layout": "缩窄后核对控件",
          "hover": "悬停状态图标",
          "focus": "键盘聚焦状态图标",
          "restart": "保存并重启核对掩码"
        }
      }
    }
  },
  "M156": {
    "feature": "正式版升级",
    "intent": "我希望从更新提示或手动检查升级到最新 Monica，重启后能继续工作。",
    "changes": {
      "release": {
        "label": "检查并安装最新正式版",
        "type": "Orca 原生改造",
        "origin": "沿用原生升级流程，指定 Monica 发布仓库和产品版本，Windows 查 latest.yml。",
        "expected": "两种方式都从 Monica 发布仓库获取当前平台的最新正式版。「关于」显示的版本与 Monica 发布清单一致，项目和设置仍在。",
        "source": "398",
        "owner": "Monica",
        "exit": "原生支持两种入口按产品渠道升级并保留配置时可接管。",
        "conditions": {
          "auto": "启动后等待后台提示",
          "windows": "Windows 帮助菜单主动检查",
          "mac": "macOS 的 Monica 菜单主动检查"
        }
      }
    }
  },
  "M157": {
    "feature": "页面内操作引导",
    "intent": "我想让引导指向当前正在操作的区域。",
    "changes": {
      "target": {
        "label": "在当前面板定位提示",
        "type": "Monica 功能扩展",
        "origin": "同一窗口可能有多个相似按钮，跨面板定位会把操作引向错误位置。",
        "expected": "提示指向当前面板里的批注、变更和记分牌标题，目标滚动到可见位置。",
        "source": "bde37191f58",
        "owner": "Monica",
        "exit": "原生引导能按当前面板定位这些目标并滚到可见处时，可撤掉适配。",
        "conditions": {
          "browser": "切换两个浏览器面板后看批注入口",
          "changes": "源代码管理中看变更",
          "scoreboard": "查看记分牌标题"
        }
      }
    }
  },
  "M158": {
    "feature": "诊断包",
    "intent": "我想先核对将要提交的内容，再决定是否上传。",
    "changes": {
      "preview": {
        "label": "预览脱敏的失败记录",
        "type": "Monica 功能扩展",
        "origin": "本地追踪应能帮助定位问题，同时保护身份信息。",
        "expected": "打开预览才可提交，预览内能找到测试失败阶段和标记，合成凭据与身份字段已移除或遮蔽。",
        "source": "c7fcd091189",
        "owner": "Monica",
        "exit": "上游预览可包含等效脱敏追踪并要求先查看时可由原生维护。",
        "conditions": {
          "gate": "尚未打开预览时检查提交",
          "content": "在预览内核对失败记录和脱敏"
        }
      },
      "upload": {
        "label": "确认上传并取回编号",
        "type": "Orca 原生改造",
        "origin": "需要让维护人员从指定的 WeLink 收集端查到对应诊断包。",
        "expected": "确认后有可复制的诊断编号，收集端能按编号核对文件，取消确认不上传。",
        "source": "2051cd81a5a",
        "owner": "Monica",
        "exit": "上游支持同一收集端、编号回执和取消保护时可撤掉适配。",
        "conditions": {
          "confirm": "确认后核对编号和文件",
          "cancel": "取消确认后检查收集端"
        }
      }
    }
  },
  "M159": {
    "feature": "提交项目名片",
    "intent": "我想按仓库要求保存或发起评审，失败后保住原文。",
    "changes": {
      "save": {
        "label": "按仓库状态选择保存方式",
        "type": "Monica 独立新增",
        "origin": "只有确认没有远端的仓库才可直接保存，无法定位仓库不能当作无远端。",
        "expected": "无远端时保存后可独立读回，远端找到对应评审。权限或仓库定位失败时保留原文并提示原因，未编辑字段不变。",
        "source": "cb5808167bd",
        "owner": "Monica",
        "exit": "项目名片取消编辑或不再按远端区分提交方式时可重审。",
        "conditions": {
          "local": "确认没有远端",
          "review": "需要提交评审",
          "denied": "仓库权限不足",
          "missing": "仓库已不存在"
        },
        "dependencies": {
          "charter-remote-probe.ts": "区分无远端与探测失败，决定是否允许直接保存。"
        }
      }
    }
  },
  "M161": {
    "feature": "计划工作树被删除",
    "intent": "我想在正在看的计划失去工作树时收到准确提醒。",
    "changes": {
      "gone": {
        "label": "在原计划板识别持续缺失",
        "type": "Monica 功能扩展",
        "origin": "瞬时读取失败不应触发删除提醒，也不能自动改用其他树。",
        "expected": "同一轮询连续两次确认找不到原树后提示缺失，诊断能核对原位置，不跳到其他树也不自动重建。中间成功一次就重新计数。若原板先关闭则未覆盖本项。手动刷新或只移走目录均不算复现。",
        "source": "3ef53bd2b5b",
        "owner": "Monica",
        "exit": "原生能把已删除与短暂失败可靠地区分并在当前板提示后可撤掉重复检查。",
        "conditions": {
          "removed": "原板可见时从另一客户端删除原树",
          "reset": "同一轮询依次返回缺失、成功、缺失"
        },
        "dependencies": {
          "listGoneMisses": "列表轮询和 refreshGoneMisses 分开累计，只有同一路径连续缺失才提示。"
        }
      }
    }
  },
  "M162": {
    "feature": "网页批注的来源与署名",
    "intent": "我想让收到批注的人知道原文在哪里、谁提出了意见。",
    "changes": {
      "author": {
        "label": "转发网页和同事的原型批注",
        "type": "Monica 功能扩展",
        "origin": "原生按网页组织消息，转发时还要保留同事的署名。",
        "expected": "两次消息各有对应的页面、选文和意见，转发同事的原型批注还显示评审人。",
        "source": "b6442465af3",
        "owner": "Monica",
        "exit": "原生转发能同时保留网页、选文、意见和实际评审人时可撤掉署名扩展。",
        "conditions": {
          "pages": "不同网页先后发往同一会话",
          "reviewer": "原型持有人转发同事批注"
        }
      }
    }
  },
  "M163": {
    "feature": "构建和多轮维护排期",
    "intent": "我想跨版本调整一个特性的维护，不改动其他安排。",
    "changes": {
      "move": {
        "label": "拖长构建并撤销",
        "type": "Monica 独立新增",
        "origin": "构建延期只应推迟与它冲突的维护。",
        "expected": "仅冲突的维护顺延，时长不变。版本日期、其他特性和正式归属不变。一次撤销同时还原构建和维护。",
        "source": "375947e521f",
        "owner": "Monica",
        "exit": "不再按特性安排构建和维护时可申请退出。",
        "conditions": {
          "shift": "构建跨版本并与维护重叠",
          "undo": "一次撤销联动变化"
        }
      },
      "remove": {
        "label": "删除一轮维护",
        "type": "Monica 独立新增",
        "origin": "每轮维护应能单独调整。",
        "expected": "删除只影响选中那轮，撤销后该轮恢复。",
        "source": "375947e521f",
        "owner": "Monica",
        "exit": "取消多轮维护时可申请退出。"
      }
    }
  },
  "M164": {
    "feature": "记分牌优先对照本版计划的目标值",
    "intent": "我想用本版承诺衡量表现，历史实际值保持不变。",
    "changes": {
      "target": {
        "label": "记分牌优先对照本版计划的目标值",
        "type": "Monica 独立新增",
        "origin": "同一个项目持续采集读数，记分牌用本版计划约定的目标看进展。",
        "expected": "优先显示当前计划的目标值，未承诺的指标沿用自身默认目标。没有读数显示「未知」，缺读数或缺可比较的目标都不判达标。没有当前版本时尝试读取最近一个已知版本的计划，读不到就用指标自身的默认目标，不借用更早版本的承诺。用项目已有周读数核对，不因换了目标重算历史值。没有计划目标也没有默认目标时，不借用其他指标的目标。",
        "source": "1087",
        "owner": "Monica",
        "exit": "项目不再提供「记分牌优先对照本版计划的目标值」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "plan": "当前计划优先",
          "default": "未承诺沿用指标默认",
          "missing": "没有读数",
          "latest": "无当前版本读最近已知计划",
          "fallback": "最近计划不可读",
          "none": "无可用目标",
          "history": "更换目标不重算历史"
        }
      }
    }
  },
  "M165": {
    "feature": "CodeHub 计划和验收各自打开对应评审",
    "intent": "我想分别核对当前版本的计划和验收是否合入。",
    "changes": {
      "review": {
        "label": "CodeHub 计划和验收各自打开对应评审",
        "type": "Monica 功能扩展",
        "origin": "同一版本的计划和验收分支各提一份合并请求，Monica 分别从 CodeHub 读回状态。",
        "expected": "两张卡分别打开本版计划和验收的 MR，源分支各自对应，目标都是项目主分支。「待合入」和「已合入」分开显示，失权后重新读取显示「状态未知」，可查原因。",
        "source": "283",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「CodeHub 计划和验收各自打开对应评审」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "plan": "计划卡打开计划 MR",
          "accept": "验收卡打开验收 MR",
          "status": "待合入与已合入区分",
          "unknown": "失权缓存到期后提示未知及原因"
        }
      }
    }
  },
  "M166": {
    "feature": "从版本任务打开已有工作区或新开工",
    "intent": "我想从版本任务回到已有工作区，确实没有时再开工。",
    "changes": {
      "match": {
        "label": "按版本和仓库选择工作区",
        "type": "Monica 功能扩展",
        "origin": "我想从版本任务回到已有工作区，确实没有时再开工。",
        "expected": "只匹配本仓本版本。唯一匹配直接打开，多个先选择。无匹配预填议题与版本，创建后再次操作能打开刚建的工作区。",
        "source": "389",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按版本和仓库选择工作区」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "one": "唯一匹配直接打开",
          "many": "多项匹配先选择",
          "create": "无匹配时创建后重新打开",
          "version": "另一版本同号",
          "repo": "另一仓库同号"
        }
      }
    }
  },
  "M167": {
    "feature": "在曾受阻的网段分别验证分享和用量上报",
    "intent": "我想在原来上传失败的网段分别确认页面分享和用量上报恢复。",
    "changes": {
      "gateway": {
        "label": "在曾受阻的网段分别验证分享和用量上报",
        "type": "Monica 功能扩展",
        "origin": "部分内网区域曾因网关证书问题无法上传，Monica 修复了分享和用量上报连接原网关时遇到的证书问题。",
        "expected": "同事能读到本次发布的内容，统计端能查到对应批次，两项各自核对。",
        "source": "987",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「在曾受阻的网段分别验证分享和用量上报」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "share": "另一设备读回本次分享",
          "usage": "统计端读回已同意上报的批次"
        },
        "dependencies": {
          "nativeShareService": "分享和用量共用网络服务，但必须分别核对下游读回。"
        }
      }
    }
  },
  "M168": {
    "feature": "图片打包后超过上限时明确提示",
    "intent": "我想知道是不是图片让页面超出限制，避免把上传失败当成成功。",
    "changes": {
      "size": {
        "label": "图片打包后超过上限时明确提示",
        "type": "Monica 功能扩展",
        "origin": "小文件嵌入图片后也可能过大，Monica 按打包后的大小检查，并识别服务端拒收。",
        "expected": "小图随链接打开。无论本机拦截还是服务拒收，都提示内容过大，不显示成功或发放新链接。",
        "source": "851",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「图片打包后超过上限时明确提示」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "small": "小图正常打开",
          "client": "打包后本机超限",
          "server": "测试服务上限更低拒收"
        }
      }
    }
  },
  "M169": {
    "feature": "在配对主机上管理原群",
    "intent": "我想在另一台配对主机上改成员，继续使用原群。",
    "changes": {
      "manage": {
        "label": "在配对主机管理成员",
        "type": "Orca 原生改造",
        "origin": "管理仍以建群主机可达的成员为准，删除权不转移。",
        "expected": "B 正确勾选两端原成员，C 不可选且有原因。A 的原群编号和历史不变，新成员可回复，投递状态不倒退，只有 A 能删群。",
        "source": "1123",
        "owner": "Monica",
        "exit": "原生支持远端原位管理、范围限制和删除权限时可接管。",
        "conditions": {
          "initial": "B 打开群核对 A、B 原成员",
          "scope": "仅 B 配对的 C 不可选且有原因",
          "save": "保存后在 A 核对编号和历史",
          "send": "新成员回复并检查投递状态",
          "delete": "只有 A 能删除"
        }
      }
    }
  },
  "M170": {
    "feature": "切换 Windows 上的 Antigravity 账户后核对登录身份",
    "intent": "我希望在 Windows 切换账户后，聊天和命令行使用同一身份。",
    "changes": {
      "identity": {
        "label": "按登录标记切换账户",
        "type": "Orca 原生改造",
        "origin": "曾适配新版登录记录，现由 Orca 按有效登录标记选用记录。",
        "expected": "启用统一登录且有新版标记时读新版，否则按旧版读取。仅有新版却无标记时不擅自认作新版已登录。切换后重启，Monica 和 agy 显示同一账户，并发变化不能盲目覆盖。",
        "source": "1083",
        "owner": "Orca",
        "exit": "确认原生在标记、并发写入与重启后双入口身份一致的场景均满足，再由人决定是否退出。",
        "conditions": {
          "legacy": "仅旧登录记录",
          "flag": "带标记的新版，含两版并存",
          "unmarked": "只有新版却无标记时核对实际登录状态",
          "race": "切换期间登录记录被外部修改"
        }
      }
    }
  },
  "M171": {
    "feature": "聊天里点议题或评审链接，选看任务详情或网页",
    "intent": "我想在聊天里查任务，也能用浏览器打开原评论。",
    "changes": {
      "open": {
        "label": "聊天中打开任务或原网址",
        "type": "Orca 原生改造",
        "origin": "我想在聊天里查任务，也能用浏览器打开原评论。",
        "expected": "任务详情匹配仓库、类型和编号。仓库未接入时留在聊天并提示原因。选浏览器保留参数和评论定位，切走聊天后迟到结果不抢焦点。",
        "source": "701",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「聊天中打开任务或原网址」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "打开 GitHub 议题",
          "issue": "打开 CodeHub 议题",
          "mr": "打开 CodeHub 合并请求",
          "unknown": "未接入仓库",
          "external": "浏览器打开含参数和评论定位的原网址",
          "leave": "加载期间切走聊天"
        }
      },
      "redirect": {
        "label": "从 GitHub 议题地址打开实际评审",
        "type": "Monica 功能扩展",
        "origin": "GitHub 议题和 PR 共用编号。",
        "expected": "GitHub 议题地址实际指向 PR 时打开同仓同号 PR，CodeHub 仍严格区分类型。",
        "source": "883",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「从 GitHub 议题地址打开实际评审」并满足上述结果时，可撤掉本地适配。"
      }
    }
  },
  "M172": {
    "feature": "新建工作区时搜索并关联 CodeHub 议题",
    "intent": "我想在新建工作区时找到本仓 CodeHub 议题。",
    "changes": {
      "search": {
        "label": "在创建器中关联本仓议题",
        "type": "Orca 原生改造",
        "origin": "我想在新建工作区时找到本仓 CodeHub 议题。",
        "expected": "只命中所选仓库的议题，创建后仍能打开同仓同号议题。",
        "source": "740",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「在创建器中关联本仓议题」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "search": "选仓后搜索",
          "open": "创建后重新打开关联项"
        }
      },
      "rename": {
        "label": "创建时保留手填名",
        "type": "Orca 原生改造",
        "origin": "我想在新建工作区时找到本仓 CodeHub 议题。",
        "expected": "改名后创建，侧栏保留手填名称。",
        "source": "907",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「创建时保留手填名」并满足上述结果时，可撤掉本地适配。"
      }
    }
  },
  "M173": {
    "feature": "从本版计划回看固定的上版验收",
    "intent": "我想按当时引用的上版验收回顾任务，不随之后的改动漂移。",
    "changes": {
      "history": {
        "label": "从本版计划回看固定的上版验收",
        "type": "Monica 独立新增",
        "origin": "上版后来又修改验收时，本版计划仍按当初引用的提交回顾，旧材料里的轮次也不会变成新的操作步骤。",
        "expected": "旧轮次只读，无切换入口。回顾中的遗留任务和会议待办来自固定版本与提交，来源失效时提示，不能改读最新内容。",
        "source": "441",
        "owner": "Monica",
        "exit": "项目不再提供「从本版计划回看固定的上版验收」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "round": "旧轮次只读无切换",
          "issues": "固定提交的遗留任务",
          "actions": "固定提交的会议待办",
          "missing": "来源失效不读最新版"
        }
      }
    }
  },
  "M174": {
    "feature": "任务关闭或状态未知时仍能看原备注",
    "intent": "我想在任务状态变化时仍能查到当初写的备注。",
    "changes": {
      "carry": {
        "label": "任务关闭或状态未知时仍能看原备注",
        "type": "Monica 独立新增",
        "origin": "验收时只给未关闭的任务改备注、标遗留，避免任务关掉或暂时查不到时丢失交接信息。",
        "expected": "两条分别列在未知和已关闭组，原备注可读、不可改，都不计入未关闭的遗留任务。恢复读取后，仍未关闭的任务可继续编辑。",
        "source": "633",
        "owner": "Monica",
        "exit": "项目不再提供「任务关闭或状态未知时仍能看原备注」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "unknown": "详情读取失败",
          "closed": "人关闭议题",
          "restore": "恢复读取未关闭任务"
        }
      }
    }
  },
  "M175": {
    "feature": "代理认证暂时失败时等待重连，避免重复发送",
    "intent": "我想让短暂代理故障自动恢复，又不重复发送已送达的内容。",
    "changes": {
      "retry": {
        "label": "等待代理隧道恢复",
        "type": "Monica 功能扩展",
        "origin": "仅在建立隧道时确认 CONNECT 407 才按 5、10、20、40、60 秒退避，之后每次最多一分钟。",
        "expected": "短时恢复后每份正文只送达一次。摘要和主请求从首次拒绝起共用五分钟，超时返回 407，客户端断开即停。上游 HTTP 407、正文可能已送达或已开始输出均不触发这种重发。",
        "source": "1086",
        "owner": "Monica",
        "exit": "原生具备同一重试边界、共享时限和取消能力时可接管。",
        "conditions": {
          "main": "普通请求短暂认证失败",
          "compact": "原生压缩遇认证失败",
          "summary": "中继摘要和主请求共享五分钟",
          "client": "客户端断开",
          "upstream": "上游直接返回 HTTP 407",
          "delivered": "可能已送达正文后断流",
          "output": "已开始输出后断流"
        }
      }
    }
  },
  "M176": {
    "feature": "等满一分钟看出 Codex 正在做什么",
    "intent": "我想在长时间等待时看出当前对话正在做什么。",
    "changes": {
      "notice": {
        "label": "查看当前回合等待提示",
        "type": "Monica 功能扩展",
        "origin": "按主回合和当前阶段显示，优化进展优先，独立于诊断开关。",
        "expected": "只提示对应主回合当前阶段，整理时有完整计数才列已覆盖项数和本次输入总项数，只有确认 CONNECT 407 才报代理认证失败。恢复或停止后收起，不重复提交。",
        "source": "1086",
        "owner": "Monica",
        "exit": "原生可按阶段显示进展，恢复、停止和切换后不残留时可接管。",
        "conditions": {
          "retry": "原生重试满一分钟",
          "queue": "排队满一分钟",
          "progress": "整理时计数完整或缺失",
          "proxy": "确认隧道认证失败，另对照上游 407",
          "switch": "切换到其他会话",
          "done": "恢复或停止"
        }
      }
    }
  },
  "M177": {
    "feature": "内网 Codex 重连帮助",
    "intent": "我想知道重连时何时等待、何时核实已执行的操作。",
    "changes": {
      "codex": {
        "label": "读取内网 Codex 重连章节",
        "type": "Monica 功能扩展",
        "origin": "连接中断后直接重发可能造成重复操作。",
        "expected": "能读到「内网 Codex 连接失败或反复重连」。指南说明仍在重试时先等待，本轮已停止时先核对已执行的操作，避免重复提交。排查时核对实际执行主机。",
        "source": "34aa42fff7c",
        "owner": "Monica",
        "exit": "随版指南不再承担内网 Codex 排障或原生提供同等内容后可申请退出。",
        "dependencies": {
          "skills get bw": "从 Bot 实际执行主机随版 CLI 查阅指南。"
        }
      }
    }
  },
  "M178": {
    "feature": "不先连接也能选评审主机",
    "intent": "我想在尚未连接时选择收件人，取消后不打扰对方。",
    "changes": {
      "select": {
        "label": "不先连接也能选评审主机",
        "type": "Monica 功能扩展",
        "origin": "Monica 用 Orca 保存的配对信息邀请可直达的主机，发邀请无需先连接，提交原型批注仍需连接。",
        "expected": "首次均显示已选 0 台，搜索可找出可直达主机，选择与清空会更新数量，空选时发送不可用，取消后两台收件箱均无新记录。",
        "source": "1098",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「不先连接也能选评审主机」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "code": "工作树首次打开和多选",
          "prototype": "原型首次打开和多选",
          "clear": "清空后发送禁用",
          "cancel": "取消后收件箱无新增"
        }
      }
    }
  },
  "M179": {
    "feature": "逐台核对代码和原型邀请是否送达",
    "intent": "我想知道哪些同事收到了邀请，重试时不多算一轮。",
    "changes": {
      "delivery": {
        "label": "逐台核对代码和原型邀请是否送达",
        "type": "Monica 功能扩展",
        "origin": "Monica 复用已有连接，未连接时向配对主机单次投递，让发件人知道谁已收到、谁还要重试。",
        "expected": "发件端逐台显示结果，收件端保存后才算送达。至少一台成功才记一轮，全失败后重试不多记一轮。连接偏好、项目墙和工作区不变。",
        "source": "1098",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「逐台核对代码和原型邀请是否送达」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "code": "工作树投递并重启收件端",
          "prototype": "原型投递并重启收件端",
          "partial": "部分主机离线",
          "failed": "全失败后重试",
          "preference": "原有连接偏好和工作区不变"
        },
        "dependencies": {
          "canSendDirectReview": "仅向可直达的配对身份发送单次邀请。"
        }
      }
    }
  },
  "M180": {
    "feature": "按上次名单重发并换掉失效主机",
    "intent": "我想沿用上次邀请名单，也能安全换掉失效主机。",
    "changes": {
      "repeat": {
        "label": "按上次名单重发并换掉失效主机",
        "type": "Monica 功能扩展",
        "origin": "Monica 记住上次邀请对象，按配对身份核对，避免同名新主机接到发给旧主机的评审。",
        "expected": "重发预选上次确认的名单，含投递失败的主机。新增主机不自动勾选，失效身份须移除或重新选择。原型全失败后换人只保留一轮，旧目标恢复后收不到这一轮。",
        "source": "1098",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「按上次名单重发并换掉失效主机」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "code": "工作树重发含失败对象",
          "prototype": "原型重发含失败对象",
          "new": "新增主机不默认勾选",
          "removed": "移除或重配旧主机",
          "retry": "原型全失败后换人重试"
        },
        "dependencies": {
          "reviewPeerKey": "配对身份决定能否沿用之前的选择，同名设备也要重新核对。"
        }
      }
    }
  },
  "M181": {
    "feature": "为新 Antigravity 聊天开关请求优化",
    "intent": "我想自己决定新聊天是否使用请求优化。",
    "changes": {
      "toggle": {
        "label": "选择新聊天使用的优化状态",
        "type": "Monica 功能扩展",
        "origin": "为本机聊天提供持久开关，启动时确定接入。",
        "expected": "默认开启，关闭或重新开启后重启仍保留。显式环境变量优先。新聊天按生效状态发送，既有聊天沿用启动时的选择。配对网页和远端目标不显示本机配置项。",
        "source": "1091",
        "owner": "Monica",
        "exit": "原生提供同样的本机开关、优先级和会话边界时可接管。",
        "conditions": {
          "default": "首次默认开启",
          "persist": "关闭和重新开启后重启",
          "override": "显式 MONICA_ANTIGRAVITY_GZIP_RELAY 覆盖设置",
          "running": "切换开关后原聊天不改接入",
          "web": "配对网页无本机项",
          "remote": "远端目标无本机项"
        }
      }
    }
  },
  "M182": {
    "feature": "长对话复用前文，减少传输量",
    "intent": "我想连续追问时复用相同前文，减少重复上传。",
    "changes": {
      "reuse": {
        "label": "复用前一轮内容",
        "type": "Monica 功能扩展",
        "origin": "本机中继复用相同前缀，未接入时保留直连。",
        "expected": "正常接入的两轮都有回复，诊断可比较原始和传输大小并看到复用命中。关闭优化或监听启动失败时仍可直接发送，自定义端点保持原目标。",
        "source": "1091",
        "owner": "Monica",
        "exit": "原生支持前缀复用和无法启用时正常直连后可接管。",
        "conditions": {
          "google": "Google 账号连续追问",
          "api": "Gemini API Key 连续追问",
          "disabled": "优化关闭",
          "failure": "本机监听启动失败",
          "custom": "自定义端点核对实际发送目标"
        }
      }
    }
  },
  "M183": {
    "feature": "按上下文长度自动压缩后继续发送",
    "intent": "我想控制长对话何时压缩，等待的消息也能继续发送。",
    "changes": {
      "threshold": {
        "label": "设置并跨过压缩阈值",
        "type": "Monica 功能扩展",
        "origin": "用当前上下文用量触发原生压缩，避免重复触发。",
        "expected": "默认 450K，可选 220K 或自定 50K 至 2000K 整数，越界不保存。新鲜用量达阈值只压缩一次，排队消息随后发出。失败后冷却，重启读回时不按过期用量重复触发。",
        "source": "1091",
        "owner": "Monica",
        "exit": "原生支持同一阈值范围、排队和失败冷却时可接管。",
        "conditions": {
          "input": "预设、自定整数和越界保存",
          "cross": "新鲜用量达到阈值且有等待发送的消息",
          "cooldown": "压缩失败后的冷却期",
          "restart": "重启读回日志并区分过期用量"
        }
      }
    }
  },
  "M184": {
    "feature": "关闭按长度压缩后，过大的请求与多图上下文仍受传输预算保护",
    "intent": "我想关闭按长度压缩后，仍能继续多图或大段文本的对话。",
    "changes": {
      "wire": {
        "label": "在关闭按长度压缩时保护传输大小",
        "type": "Monica 功能扩展",
        "origin": "按传输字节数独立判断，优先缩图再按需压缩会话。",
        "expected": "仅上下文变长不触发。默认预算下，普通或已 gzip 的 POST 传输达到 850,000 字节时，优先分级缩放重编码内联图片，必要时从最早历史图起替换为占位说明，尽量压回预算内。仍接近预算或裁剪了历史图片时，回合结束或续发前能看到按传输大小触发的自动压缩。",
        "source": "1207",
        "owner": "Monica",
        "exit": "原生独立保护两种编码、工具图片和纯文本的传输边界时可接管。",
        "conditions": {
          "length": "仅上下文变长",
          "plain": "未编码的大请求",
          "gzip": "已经 gzip 的大请求",
          "images": "连续内联图片和历史图片裁剪",
          "tool": "工具返回中的图片",
          "text": "不重复的大段纯文本"
        }
      }
    }
  },
  "M185": {
    "feature": "查看并清空 Antigravity 请求诊断",
    "intent": "我想知道一次优化有没有生效，并能清掉本机诊断。",
    "changes": {
      "diagnostics": {
        "label": "刷新和清空请求诊断",
        "type": "Monica 功能扩展",
        "origin": "本机提供可清空的请求和压缩摘要。",
        "expected": "显示大小、复用、触发原因和结果，记录不含正文、请求头、凭据和 URL 查询字段。清空后旧记录不再出现，重启也不保留历史。",
        "source": "1091",
        "owner": "Monica",
        "exit": "原生有同等观察值、脱敏和清理能力时可接管。",
        "conditions": {
          "detail": "有记录时刷新并核对压缩原因",
          "privacy": "正文、请求头、凭据及查询参数标记",
          "clear": "清空后重新打开",
          "restart": "有记录时重启应用"
        }
      }
    }
  },
  "M186": {
    "feature": "WeLink 群聊按发送者并行",
    "intent": "我想按群成员分开处理提问，在繁忙时仍能查看和管理会话。",
    "changes": {
      "mode": {
        "label": "切换群聊并行",
        "type": "Monica 独立新增",
        "origin": "允许按发送者分开会话。",
        "expected": "默认全群共享且不带 @。开启后每人新开会话，回复结构化 @ 发送者，助手来信不自动回提。关闭后首条消息开启全群共享的新会话。",
        "source": "1030",
        "owner": "Monica",
        "exit": "群聊并行取消或由原生等效承担时经确认撤销。",
        "conditions": {
          "default": "默认全群共享",
          "parallel": "开启后各发送者独立",
          "bot": "其他助手来信",
          "off": "关闭后的第一条消息"
        }
      },
      "queue": {
        "label": "满员时查看和取消当前任务",
        "type": "Monica 独立新增",
        "origin": "群和私聊共用同一助手的并发名额。",
        "expected": "四个名额占满后第五人收到排队回执。/status 与 /cancel 即时响应，/cancel 只停执行中回合，排队问题轮到后仍执行。",
        "source": "1222",
        "owner": "Monica",
        "exit": "取消排队或已有等效并发、回执和取消规则时经确认撤销。",
        "conditions": {
          "queue": "群内四人占满后第五人私聊",
          "status": "排队时立即查询",
          "cancel": "取消执行中回合后排队问题仍执行"
        }
      },
      "context": {
        "label": "按消息顺序管理上下文",
        "type": "Monica 独立新增",
        "origin": "WeLink 复用原生上下文命令。",
        "expected": "群聊和私聊可查 /help，/clear 按顺序清空上下文，/compact 按能力提交压缩，/new 让下一条消息新开会话。",
        "source": "5211ea88a1",
        "owner": "Monica",
        "exit": "不再支持这些命令或原生可按序操作时经确认撤销。",
        "conditions": {
          "group": "群聊按序清空",
          "private": "私聊按序清空",
          "compact": "按会话能力压缩",
          "new": "新会话续问"
        }
      },
      "model": {
        "label": "查看或切换当前会话模型",
        "type": "Monica 独立新增",
        "origin": "按当前会话展示模型和范围。",
        "expected": "/model 列出或选择当前会话模型，/status 显示会话范围和当前模型。",
        "source": "1294",
        "owner": "Monica",
        "exit": "模型管理撤除或由原生等效接管时经确认撤销。",
        "conditions": {
          "group": "群聊切模型和查范围",
          "private": "私聊切模型和查范围"
        }
      }
    }
  },
  "M187": {
    "feature": "用指定 WeLink 助手主动发消息",
    "intent": "我想用指定的 WeLink 助手向明确的收件人发消息和附件。",
    "changes": {
      "push": {
        "label": "指定助手与推送目标",
        "type": "Monica 独立新增",
        "origin": "只能使用指定助手的已建立会话。",
        "expected": "群按明确群 ID 收到消息，私聊仅目标人收到，发送人是指定助手。未知目标、身份或私聊不唯一、暂停时拒发，不改用个人账号。",
        "source": "1100",
        "owner": "Monica",
        "exit": "不再提供助手主动推送或已有等效目标校验时经确认撤销。",
        "conditions": {
          "group": "带群 ID 发往已聊过的群",
          "private": "省略群 ID 且只有一个私聊",
          "unknown": "目标群未见过",
          "ambiguous": "助手同名或私聊不唯一",
          "paused": "助手暂停"
        }
      },
      "mention": {
        "label": "在同群提醒已确认的助手",
        "type": "Monica 独立新增",
        "origin": "同群记住已核对的账号与姓名。",
        "expected": "复用同群已核实账号和姓名，正文显示 @名字，缺姓名仍以 @账号原生提醒。目标助手能回传测试码。",
        "source": "4dd3a35ae32",
        "owner": "Monica",
        "exit": "撤除群提醒需求或原生支持同群身份核对后经确认撤销。",
        "conditions": {
          "name": "已知姓名",
          "account": "缺姓名以账号提醒",
          "reply": "对方回传测试码"
        }
      },
      "file": {
        "label": "发送附件并引用说明",
        "type": "Monica 独立新增",
        "origin": "提及与附件需要分开发送并建立引用。",
        "expected": "带提及时先发附件，再用说明引用该附件，下载内容与原件一致。",
        "source": "c78302b39ae",
        "owner": "Monica",
        "exit": "撤除附件推送或已有等效引用投递后经确认撤销。"
      },
      "request": {
        "label": "在群中用一句话请求提醒",
        "type": "Monica 独立新增",
        "origin": "用自然语言要求提醒时也要核实同群身份，避免重复发送或只显示文本。",
        "expected": "目标唯一时实际收到一次原生提醒。遇到同名且无法核实时，在原群追问，核实前不发送提醒。",
        "source": "16f379b6e9c",
        "owner": "Monica",
        "exit": "不再支持自然语言群提醒或原生助手能核对同群身份并避免重复发送时可重审。",
        "conditions": {
          "unique": "同群唯一目标",
          "ambiguous": "同群存在重名且没有可区分的账号"
        }
      },
      "identity": {
        "label": "只询问助手当前的发送身份",
        "type": "Monica 独立新增",
        "origin": "同一对话中的网关连接状态可能变化，不能一直按首次连接时的身份回答。",
        "expected": "只解释当前助手身份和收件限制，不发消息。断开后下一轮说明连接状态，不自动改用个人账号。",
        "source": "346431e2470",
        "owner": "Monica",
        "exit": "助手不再回答推送身份问题或已有等效的逐轮状态同步后可重审。",
        "conditions": {
          "new": "新建助手询问发送方式",
          "existing": "已有助手会话中断开后再问"
        },
        "dependencies": {
          "bot-turn-rules-update.ts": "续接已有会话时也要将网关状态变化带到下一轮。"
        }
      }
    }
  },
  "M188": {
    "feature": "把本机技能复制给代理或交给 Bot 引用",
    "intent": "我想给代理复制技能，或让 Bot 直接读取原件。",
    "changes": {
      "copy": {
        "label": "收藏和复制本机技能",
        "type": "Monica 功能扩展",
        "origin": "向本机代理提供独立副本。",
        "expected": "来源数量与筛选相符，收藏可找回，两个代理各有独立副本，附属文件齐全且不覆盖同名目录。",
        "source": "1099",
        "owner": "Monica",
        "exit": "原生可筛选收藏并安全复制完整目录时可接管。",
        "conditions": {
          "filter": "来源数量与筛选和收藏",
          "codex": "复制到 Codex",
          "claude": "复制到 Claude",
          "duplicate": "已有同名副本"
        }
      },
      "link": {
        "label": "为 Bot 选择引用的技能",
        "type": "Monica 功能扩展",
        "origin": "Bot 继续引用原目录，每轮按最新选择读取。",
        "expected": "已有 Bot 下一轮按最新选择读取原件，新建时切换代理不丢选择。",
        "source": "1099",
        "owner": "Monica",
        "exit": "原生在会话续聊和新建切代理时保持引用语义后可接管。",
        "conditions": {
          "existing": "已有 Bot 增删后续聊",
          "new": "新建 Bot 选技能再切默认代理"
        }
      }
    }
  },
  "M189": {
    "feature": "从群聊和侧栏查看全体成员",
    "intent": "我想看清群里有哪些成员以及他们所在的主机。",
    "changes": {
      "members": {
        "label": "查看完整成员名单",
        "type": "Monica 功能扩展",
        "origin": "成员头像空间有限，增加名单和主页跳转。",
        "expected": "两处列出最新全体成员的主机、代理和状态，不混入群外 Bot，点在线成员打开对应主页。",
        "source": "1121",
        "owner": "Monica",
        "exit": "原生两入口均有完整实时名单和正确跳转时可接管。",
        "conditions": {
          "chat": "聊天顶部成员按钮",
          "panel": "群组面板页头头像",
          "refresh": "增删成员后重开",
          "open": "点击在线成员"
        }
      }
    }
  },
  "M190": {
    "feature": "重启后复用同一 Codex 会话的摘要",
    "intent": "我想重启后沿用已完成的整理，只补变化的历史。",
    "changes": {
      "cache": {
        "label": "沿用可核验的历史摘要",
        "type": "Monica 功能扩展",
        "origin": "本机按会话和请求类型保存，切换服务后新服务可能收到原摘要。",
        "expected": "两类请求各自沿用摘要，诊断显示沿用和新增覆盖项数，工具取自当前请求。历史变化后只沿用仍匹配的最长安全前缀，旧摘要能核验才迁移，否则重新整理。",
        "source": "1126",
        "owner": "Monica",
        "exit": "原生能跨重启安全复用匹配前缀并校验旧缓存时可接管。",
        "conditions": {
          "kind": "普通和原生压缩分别复用",
          "restart": "重启及更换账号、模型或服务",
          "tools": "工具定义变化",
          "short": "穿插短请求",
          "tail": "历史尾部工具结果改变",
          "legacy": "旧缓存可核验与不可核验"
        }
      }
    }
  },
  "M191": {
    "feature": "长会话交接",
    "intent": "我想在整理太久时选择继续等，或停止后换新会话接着问。",
    "changes": {
      "wait": {
        "label": "查看整理进度并继续等待",
        "type": "Monica 功能扩展",
        "origin": "按同一轮等待时间提示，区分重建和增量。",
        "expected": "小上限从头整理提示原因。各上限下从头和增量整理均显示已覆盖项数和本次输入总项数，默认继续。同轮重试恢复进度后无需再等一分钟。",
        "source": "1142",
        "owner": "Monica",
        "exit": "原生能保留同轮计时并显示完整进度时可接管。",
        "conditions": {
          "small": "0.1 MB 从头整理满一分钟",
          "incremental": "增量整理",
          "large": "1 MB 整理",
          "retry": "同轮重试恢复进度"
        }
      },
      "handoff": {
        "label": "停止并在新会话继续",
        "type": "Monica 功能扩展",
        "origin": "等原回合停止后再使用会话交接。",
        "expected": "可停止且支持交接时显示入口。确认原回合停止后，同工作区的 Codex 新会话接续本次问题，原记录保留。",
        "source": "1132",
        "owner": "Monica",
        "exit": "原生在同一工作区完成先停后续且保留原记录时可接管。",
        "conditions": {
          "available": "可停止且支持交接时出现入口",
          "stop": "确认原回合停止",
          "continue": "同工作区新会话接续且原记录保留"
        }
      }
    }
  },
  "M192": {
    "feature": "内网网页的浏览器配置",
    "intent": "我想打开内网链接时直接复用 W3，不影响普通网站。",
    "changes": {
      "links": {
        "label": "按目标域打开网页",
        "type": "Orca 原生改造",
        "origin": "只有普通本机共享范围的内网新链接应自动使用 W3。",
        "expected": "从终端或 Chat 新开 huawei.com 或其子域用 W3，新开外站用默认配置。同网址只复用同配置标签。",
        "source": "a57a6e07097",
        "owner": "Monica",
        "exit": "原生按目标域和配置身份打开并复用标签后可移除路由适配。",
        "conditions": {
          "terminal": "终端打开内网地址",
          "chat": "Chat 打开内网地址",
          "external": "新开外站",
          "reuse": "同网址已有其他配置标签"
        }
      },
      "blank": {
        "label": "从空白页首次提交地址",
        "type": "Orca 原生改造",
        "origin": "新标签打开时还不知道目标域，首次请求前才可选用 W3。",
        "expected": "空白页先用默认配置，首次手输内网地址先切到「W3 账户」再发请求。",
        "source": "3310ba1f653",
        "owner": "Monica",
        "exit": "原生首次导航可在发请求前切换配置时可撤掉适配。",
        "dependencies": {
          "navigate-browser-page-url.ts": "地址栏首次提交与新开链接分流，需看首个请求的身份。"
        }
      },
      "priority": {
        "label": "保留已有配置选择",
        "type": "Orca 原生改造",
        "origin": "自动路由必须尊重已选的浏览范围。",
        "expected": "显式选择、仓库绑定和非共享范围优先，页内跳转沿用来源配置。",
        "source": "a57a6e07097",
        "owner": "Monica",
        "exit": "上游域名路由保留这些选择时可撤掉本地优先级判断。",
        "conditions": {
          "explicit": "显式选择配置",
          "repository": "仓库已绑定",
          "private": "非共享范围",
          "page": "从页内链接跳转"
        }
      }
    }
  },
  "M195": {
    "feature": "不重启 Monica，让新终端和智能体读到 Windows 环境变化",
    "intent": "我希望改完 Windows 环境变量就能在新终端和智能体中使用。",
    "changes": {
      "env": {
        "label": "在新进程读取已保存环境",
        "type": "Orca 原生改造",
        "origin": "本机创建子进程时重读 Windows 持久环境。",
        "expected": "应用无需重启。新终端和新聊天可读新增或修改的变量，删除后新进程不再读到，已运行进程保持原值。",
        "source": "1071",
        "owner": "Monica",
        "exit": "原生在两个启动入口同样反映新增、修改、删除且不改变旧进程时可接管。",
        "conditions": {
          "terminal": "本机新终端",
          "chat": "新结构化智能体",
          "removed": "变量已删除后再启动",
          "running": "仍运行的原进程"
        }
      }
    }
  },
  "M196": {
    "feature": "点指标名称看所属特性的两张趋势图",
    "intent": "我想从指标名称进入所属特性，对照两条趋势。",
    "changes": {
      "feature": {
        "label": "点指标名称看所属特性的两张趋势图",
        "type": "Monica 独立新增",
        "origin": "从某个指标进入它所属的特性，把结果和影响结果的因素放在一起看。",
        "expected": "两次都打开同一特性，能对照它的滞后和引领趋势。点「计分表」可返回总表，切到另一特性后显示另一组图。选择各有一项滞后指标和对应引领指标的两个特性。同一特性有更多指标时，点名称也只切换到所属特性，不要求自动选中那一条。单特性项目直接显示详图。",
        "source": "1087",
        "owner": "Monica",
        "exit": "项目不再提供「点指标名称看所属特性的两张趋势图」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "lag": "滞后指标",
          "lead": "引领指标",
          "back": "返回总表",
          "other": "切换另一特性",
          "single": "单特性直接显示详图"
        }
      }
    }
  },
  "M201": {
    "feature": "在主窗口管理模型提供商，副窗只看脱敏状态",
    "intent": "我想在主窗口管理模型和凭据，在其他窗口安全地查看接入状态。",
    "changes": {
      "provider": {
        "label": "登记和编辑提供商及模型",
        "type": "Monica 功能扩展",
        "origin": "本机智能体可以选择自定义或建木内置提供商。",
        "expected": "主窗可登记、编辑提供商并获取和管理模型，点击智能体图标回到对应设置。",
        "source": "1129",
        "owner": "Monica",
        "exit": "原生支持同样的提供商登记与设置回跳时可接管。",
        "conditions": {
          "edit": "登记、编辑和获取模型",
          "back": "点击智能体图标返回"
        }
      },
      "test": {
        "label": "测试一个或一批模型",
        "type": "Monica 功能扩展",
        "origin": "长列表测试须能看到进度并随时停止。",
        "expected": "顶部进度线反映单项和批量测试，原位停止取消在途请求并保留已有结果。正常高度仅模型列表滚动。",
        "source": "1185",
        "owner": "Monica",
        "exit": "原生有相同的进度、取消和列表滚动行为时可接管。",
        "conditions": {
          "single": "单个模型测试",
          "batch": "批量测试期间停止",
          "scroll": "正常高度滚动长列表"
        }
      },
      "keys": {
        "label": "安全查看已保存的密钥",
        "type": "Monica 功能扩展",
        "origin": "按身份和版本预读，避免重复远端校验或失焦泄露。",
        "expected": "列表和预览不显示完整密钥。主窗按身份和版本读取，单项慢读或失败不影响其他行。就绪项默认显示流动方块，眼睛不再发请求。内置项仅当前建木用户可看不可改，切页不启动远端校验，仅确认失效才清除。失焦清掉编辑器明文，回焦仍隐藏。",
        "source": "1322",
        "owner": "Monica",
        "exit": "原生满足逐项预读、身份隔离、只读内置凭据和失焦清理时可接管。",
        "conditions": {
          "slow": "单项慢读或失败不拖慢其他行",
          "ready": "预读就绪后打开编辑器并点眼睛",
          "builtin": "当前建木用户查看内置项和切换两页",
          "invalid": "已知失效和暂时失败对照",
          "blur": "失焦并回到编辑器"
        }
      },
      "window": {
        "label": "在副窗查看接入状态",
        "type": "Orca 原生改造",
        "origin": "凭据读取和修改限主窗口。",
        "expected": "分离窗口仍可读取合法脱敏状态，读取完整凭据和修改接入均被拒绝。",
        "source": "c0fea6ec2c0",
        "owner": "Monica",
        "exit": "原生区分主窗管理和分离窗口脱敏读时可接管。",
        "conditions": {
          "read": "副窗可读合法脱敏状态",
          "secret": "副窗请求完整凭据",
          "write": "副窗尝试修改"
        },
        "dependencies": {
          "isAppWindowTopFrame": "接入凭据管理只接受主窗顶层请求，允许脱敏读取的接口另按受信应用窗口判断。"
        }
      }
    }
  },
  "M202": {
    "feature": "为已安装的智能体换模型，再恢复原配置",
    "intent": "我想为本机智能体换模型，停用后仍能恢复个人配置。",
    "changes": {
      "apply": {
        "label": "开启并解除模型接入",
        "type": "Monica 功能扩展",
        "origin": "使用客户端原生配置，限定受管字段。",
        "expected": "首次开启和关闭均先预览确认，取消保持原值。后续有效选项自动保存，新会话使用所选模型。解除时恢复受管字段并保留其他配置，Windows 默认 WSL 时隐藏入口。",
        "source": "1129",
        "owner": "Monica",
        "exit": "原生具备预览、可逆写入和新会话生效时可接管。",
        "conditions": {
          "enable": "首次开启并预览",
          "cancel": "取消预览",
          "save": "改有效选项后新建会话",
          "disable": "关闭前预览，确认后核对原配置",
          "wsl": "Windows 默认运行在 WSL"
        }
      },
      "clients": {
        "label": "检查各客户端的模型名单和配置",
        "type": "Monica 功能扩展",
        "origin": "客户端使用不同配置文件和可选模型范围。",
        "expected": "Claude 核对启动迁移、固定模型名单、顾问与 Fable 字段顺序、两处认证值都要遮住，已保存的差异可以再次打开查看。两版 OpenCode 共用模型名单，锁定默认与小模型，旧接入初次显示全选且不改文件。Copilot CLI 核对默认模型与登记双文件。Grok Build 使用专用密钥，保留 TOML 的原有模型。",
        "source": "1273",
        "owner": "Monica",
        "exit": "原生覆盖这些客户端的模型名单、旧数据和配置保护时可接管。",
        "conditions": {
          "claude": "Claude 启动迁移和模型字段",
          "auth": "Claude 两处认证值保密与只读差异",
          "open": "两版 OpenCode 的共同名单与锁定项",
          "legacy": "OpenCode 旧接入首次打开",
          "copilot": "Copilot CLI 两份文件",
          "grok": "Grok Build 专用密钥和原模型"
        }
      }
    }
  },
  "M203": {
    "feature": "模型接入确认前配置被改，保护外部修改",
    "intent": "我想确认模型接入时保留外部刚修改的配置。",
    "changes": {
      "conflict": {
        "label": "重新核对确认前的配置",
        "type": "Monica 功能扩展",
        "origin": "预览绑定原配置，确认时只能消费一次。",
        "expected": "同一字段变化时拒绝旧预览，刷新后显示新值。无关修改保留，发布竞争不覆盖外部内容，配置、接入记录和凭据文件一致。旧预览不能重用。",
        "source": "1129",
        "owner": "Monica",
        "exit": "原生能防止旧预览和并发发布覆盖外部改动时可接管。",
        "conditions": {
          "same": "外部改同一字段",
          "refresh": "刷新后重新预览",
          "other": "仅改无关字段",
          "race": "发布期间竞争写入",
          "reuse": "再次使用已消费的预览"
        }
      }
    }
  },
  "M204": {
    "feature": "远程终端文件",
    "intent": "我想切回文件就读到主机上的新内容。",
    "changes": {
      "junction": {
        "label": "切回联接指向的文件",
        "type": "Orca 原生改造",
        "origin": "树内文件经目录联接打开时可能只获得短期授权。",
        "expected": "切回后不必重新打开就能读到主机上的新内容，无授权过期提示。其他工作树和真正的外部文件仍受原授权限制，只读连接不能写入。",
        "source": "c5ee7532747",
        "owner": "Monica",
        "exit": "上游能按真实路径识别当前工作树文件且保留外部和只读限制时，可移除路径适配。",
        "conditions": {
          "current": "完全访问经联接重读树内文件",
          "other": "打开另一工作树文件",
          "outside": "打开真正的树外文件",
          "readonly": "只读连接尝试保存"
        },
        "dependencies": {
          "getRelativePathInsideWorktree": "编辑器和终端解析出的相对路径必须一致，才可按当前工作树打开。"
        }
      }
    }
  },
  "M206": {
    "feature": "与配对主机的 Bot 建群",
    "intent": "我想不用云连接也能邀请配对主机上的 Bot 入群。",
    "changes": {
      "create": {
        "label": "不用云连接创建跨主机群",
        "type": "Orca 同步回归修复",
        "origin": "停用云连接时，配对主机的群操作不能一直等云共享初始化。",
        "expected": "保存后退出建群窗口，群列表出现新群。重启后群编号和各主机成员不变，管理成员后仍为原群。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "原生无云连接时可以完成多主机构群和后续管理时可接管。",
        "conditions": {
          "one": "本机加一台配对主机",
          "many": "本机加两台配对主机",
          "restart": "重启后检查编号和成员",
          "edit": "保存成员后仍为原群"
        },
        "dependencies": {
          "setSharedHosts": "跳过云连接前须释放 sharedHostsReady 的等待，否则普通配对主机的建群流程也会卡住。"
        }
      }
    }
  },
  "M207": {
    "feature": "跨主机委派",
    "intent": "我想让另一台电脑执行任务，并在本机管理进度。",
    "changes": {
      "delegate": {
        "label": "在指定主机执行并管理任务",
        "type": "Orca 同步回归修复",
        "origin": "普通配对若一直等待云服务，委派就找不到目标。",
        "expected": "远端启动任务，本机可见对应进度。停止只结束该任务，重试仍在原目标主机执行。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游允许停用云共享并独立完成普通配对的主机查找和转发时，可撤掉这条初始化适配。",
        "conditions": {
          "start": "指定配对主机启动并读回进度",
          "stop": "停止运行中的远端任务",
          "retry": "停止后重试"
        },
        "dependencies": {
          "setSharedHosts": "桌面跳过云连接前须解除 sharedHostsReady 的等待，普通配对的查找也经过这里。"
        }
      }
    }
  },
  "M208": {
    "feature": "团队多人协作",
    "intent": "与同事的助手互发消息和请求，接单与向对方发送文件分开确认。",
    "changes": {
      "exchange": {
        "label": "接收并回复远端消息和请求",
        "type": "Orca 同步回归修复",
        "origin": "配对主机枚举受阻时，跨机消息和待处理请求都可能到不了对端。",
        "expected": "收件方读到对应消息，回复回到原会话。远端发出的请求在本机可处理，结果回到发起端。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游允许停用云共享并独立完成普通配对的主机查找和转发时，可撤掉这条初始化适配。",
        "conditions": {
          "outbound": "本机发出，远端回复",
          "inbound": "远端发出，本机回复",
          "ask": "本机处理远端请求"
        },
        "dependencies": {
          "setSharedHosts": "桌面跳过云连接前须解除 sharedHostsReady 的等待，普通配对的查找也经过这里。"
        }
      },
      "incoming": {
        "label": "确认只读电脑发来的任务",
        "type": "Orca 原生改造",
        "origin": "原生反向请求有待办，直连只读成员也需要在执行前确认。",
        "expected": "甲只读连接乙，乙允许一次只接当前任务，甲不能自批或改向普通会话与终端派新任务。重连保留来访电脑的许可和待办，重新配对不转发旧会话。",
        "source": "e958e9c81d2",
        "owner": "Monica",
        "exit": "原生两种方向均核对当前配对权限并提供接单待办。",
        "conditions": {
          "once": "允许一次只执行本次任务，来访者不能自行批准",
          "normal": "只读成员不能向普通会话或终端派任务",
          "reconnect": "重连保留待办和许可",
          "rePair": "重新配对不沿用旧会话"
        }
      },
      "files": {
        "label": "独立决定向配对电脑发文件",
        "type": "Orca 原生改造",
        "origin": "原生事项上传不涵盖普通消息和单向连接回传，消息许可不能扩大到文件。",
        "expected": "旧消息许可不放行文件，乙同意后按原会话回传，拒绝时甲收不到内容。取件和上传都要等目标会话认领后再报送达，取件或认领失败须告知两端，回执重试不重复投递。",
        "source": "e958e9c81d2",
        "owner": "Monica",
        "exit": "原生双向附件具备独立外发权限并能在同一配对上回传并确认附件接收结果。",
        "conditions": {
          "deny": "仅有消息许可或拒绝外发时收不到文件",
          "send": "另行批准后回到原会话，认领成功才显示送达",
          "failed": "取件或认领失败时双方都能发现",
          "retry": "回执重试没有重复附件"
        }
      },
      "owner": {
        "label": "请自己的助手提醒本人",
        "type": "Orca 原生改造",
        "origin": "现有助手推送需要额外确认本机登录人及私聊归属。",
        "expected": "只有待处理的本机决定可提醒本人，群聊或未知账号不推送。",
        "source": "e958e9c81d2",
        "owner": "Monica",
        "exit": "原生提醒可核实本机登录人与私聊归属。",
        "conditions": {
          "self": "仅待处理的本机决定可提醒已确认的本人",
          "others": "群聊和未知登录人不接收提醒"
        }
      }
    }
  },
  "M209": {
    "feature": "远端智能体和模型检测",
    "intent": "我想知道选中的电脑能用哪些智能体和模型。",
    "changes": {
      "probe": {
        "label": "读取目标主机的可用能力",
        "type": "Orca 同步回归修复",
        "origin": "远端检测需要先解析主机，停用云服务不能让检测一直等待。",
        "expected": "两类结果都与目标机直接查询一致，无法使用时能看到对应原因，不能拿本机清单代替。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游允许停用云共享并独立完成普通配对的主机查找和转发时，可撤掉这条初始化适配。",
        "conditions": {
          "agents": "查询安装的智能体",
          "models": "查询该智能体可用的模型"
        },
        "dependencies": {
          "setSharedHosts": "桌面跳过云连接前须解除 sharedHostsReady 的等待，普通配对的查找也经过这里。"
        }
      }
    }
  },
  "M210": {
    "feature": "跨主机工作区清理",
    "intent": "我想清理空文件夹时保住另一台电脑上仍在用的子工作区。",
    "changes": {
      "children": {
        "label": "清理前核实远端子工作区",
        "type": "Orca 同步回归修复",
        "origin": "清理依赖配对主机清单，未能取得远端关系也不能推断文件夹为空。",
        "expected": "在线时能识别远端子项。断连时无法确认的文件夹也不会被当作空文件夹清理。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游允许停用云共享并独立完成普通配对的主机查找和转发时，可撤掉这条初始化适配。",
        "conditions": {
          "online": "远端在线并能返回子项",
          "offline": "配对保留但远端无法应答"
        },
        "dependencies": {
          "setSharedHosts": "桌面跳过云连接前须解除 sharedHostsReady 的等待，普通配对的查找也经过这里。"
        }
      }
    }
  },
  "M211": {
    "feature": "配对主机上的 Markdown 标签页",
    "intent": "我想把改动保存回原来的远端文档。",
    "changes": {
      "document": {
        "label": "按当前配对读写原文档",
        "type": "Orca 同步回归修复",
        "origin": "远端文档要先找到标签所在的主机，再按当前配对授权读写。",
        "expected": "打开的是目标机内容，保存后只有目标机原文件更新。配对变更后旧授权不能再写入。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游允许停用云共享并独立完成普通配对的主机查找和转发时，可撤掉这条初始化适配。",
        "conditions": {
          "read": "从远端打开原文",
          "save": "保存后在目标机读回",
          "changed": "配对变更后沿用旧授权"
        },
        "dependencies": {
          "setSharedHosts": "桌面跳过云连接前须解除 sharedHostsReady 的等待，普通配对的查找也经过这里。",
          "expectedPairingRevision": "远端文件调用要核对打开时的配对版本。"
        }
      }
    }
  },
  "M212": {
    "feature": "配对主机的历史记录",
    "intent": "我想重启后找回原来的远端会话，也不误删归属不明的记录。",
    "changes": {
      "history": {
        "label": "按可确认的主机清单保留历史",
        "type": "Orca 同步回归修复",
        "origin": "停用云共享后，空清单不能证明旧档里的主机已被移除。",
        "expected": "有效配对重启后仍可用，原会话布局和转发保留。无旧档时按已知主机清理已移除项。有旧档时不连接云主机，暂缓依赖完整清单的清理。",
        "source": "693d89527c8",
        "owner": "Monica",
        "exit": "上游能在停用云共享时区分没有旧档和主机归属未知，并安全保留会话和转发后可撤掉适配。",
        "conditions": {
          "active": "重启后查看有效配对的会话与转发",
          "absent": "无旧档时移除配对再重启",
          "legacy": "有旧档时移除配对再重启"
        },
        "dependencies": {
          "readKnownRuntimeHostIds": "旧 shared-bot-hosts.json 存在时 keptEnvironmentIds 返回 null，避免据空表清理。"
        }
      }
    }
  },
  "M213": {
    "feature": "在 Claude 用量面板查看建木账户的上游剩余额度",
    "intent": "我想看当前建木渠道的剩余额度，同时分清本机估算消耗。",
    "changes": {
      "quota": {
        "label": "核对当前建木渠道额度",
        "type": "Monica 功能扩展",
        "origin": "按内置渠道和当前账号查上游额度，与本机用量分开。",
        "expected": "显示预置密钥所属渠道或集群的供应商额度、百分比、剩余、已用和单位，另列本机今日估算。无每日上限不显示 0% 条。断网保留旧值并提示过期，鉴权或登录失效清空并提示，切号不沿用。未匹配的自定义地址不请求上游，回退本机消耗或用量不可用。",
        "source": "1241",
        "owner": "Monica",
        "exit": "原生支持建木渠道识别、状态降级和账户隔离时可接管。",
        "conditions": {
          "pdu": "AI PDU Coding 读取和刷新",
          "gts": "GTS 专业智能体读取和刷新",
          "unlimited": "无每日上限",
          "offline": "断网",
          "auth": "鉴权或登录失效",
          "switch": "切换账号",
          "custom": "未匹配的自定义地址"
        }
      }
    }
  },
  "M214": {
    "feature": "启动助手会话时更新未改过的内置技能",
    "intent": "我想自动更新随助手提供的技能，但保留我的修改和删除。",
    "changes": {
      "upgrade": {
        "label": "新会话升级原装技能",
        "type": "Orca 原生改造",
        "origin": "更新前核对目录和已知旧版记录。",
        "expected": "只有与已知旧版完全一致的技能会更新。改过脚本或添加了文件的技能保持原样。已完成初始化的助手不会重新安装用户删掉的技能。",
        "source": "1222",
        "owner": "Monica",
        "exit": "原生能按目录识别旧版并尊重自定义和删除时可接管。",
        "conditions": {
          "original": "已知原装目录",
          "edited": "原脚本被修改",
          "added": "目录中有新增内容",
          "deleted": "初始化完成后删除已安装的技能"
        }
      },
      "seed": {
        "label": "在旧助手首次补齐 WeLink 技能",
        "type": "Monica 功能扩展",
        "origin": "旧助手没有选择记录，需要一次性补齐缺少的通用技能。",
        "expected": "未初始化的旧助手首次补齐缺少的通用 WeLink 技能，不覆盖已有内容。此后用户删除的技能不再补回。",
        "source": "1295",
        "owner": "Monica",
        "exit": "不再支持旧助手升级，或统一的技能升级流程能区分首次缺少与后来手动删除。",
        "conditions": {
          "initial": "首次初始化补齐缺少的技能",
          "remove": "补齐后手动删除再开会话"
        }
      }
    }
  },
  "M216": {
    "feature": "建木免密登录",
    "intent": "我想让建木随已确认的 W3 身份静默登录和续期。",
    "changes": {
      "auto": {
        "label": "启动补登和续期",
        "type": "Monica 独立新增",
        "origin": "配置建木时不应要求同一用户重复登录。",
        "expected": "后台补登不弹窗，同人核验通过才可使用。配置建木无需再次登录，跨过 25 分钟续期仍为同一人。",
        "source": "8758c5f0bec",
        "owner": "Monica",
        "exit": "产品不再提供建木免密补登与续期时可申请退出。",
        "conditions": {
          "startup": "已有 W3 登录后启动",
          "renew": "已授权建木跨过续期周期",
          "link": "重新登录 W3 后配置建木"
        },
        "dependencies": {
          "useW3AccountBootstrap": "确认 W3 身份并完成首装后才启动建木后台流程。"
        }
      },
      "profile": {
        "label": "按档案保留退出决定",
        "type": "Monica 独立新增",
        "origin": "退出或切换档案后不能接受旧身份的登录结果。",
        "expected": "主动退出后重启不自动登回，授权时切换档案不接受旧结果。",
        "source": "8758c5f0bec",
        "owner": "Monica",
        "exit": "取消档案间账号共享风险且不再自动登录后可申请退出。",
        "conditions": {
          "logout": "主动退出后重启",
          "switch": "授权中切换档案"
        }
      }
    }
  },
  "M217": {
    "feature": "父目录中的多仓项目",
    "intent": "我想重扫本机仓库，核对差异后再同步到团队。",
    "changes": {
      "scan": {
        "label": "重扫父目录",
        "type": "Orca 原生改造",
        "origin": "Windows 路径写法不同可能让已登记仓库重复出现。",
        "expected": "同一主机同一路径只登记一次，重扫后原卡片、名片和里程碑仍可访问。",
        "source": "275486b8061",
        "owner": "Monica",
        "exit": "原生重扫按同一主机和规范路径排重并保留项目身份后可撤掉适配。",
        "conditions": {
          "existing": "重扫已有仓库",
          "added": "新增仓库后连续重扫"
        }
      },
      "publish": {
        "label": "从原卡片更新团队仓库清单",
        "type": "Monica 功能扩展",
        "origin": "本机增删仓库不应直接改变团队统计或删除已有成果。",
        "expected": "在原墙卡弹窗核对，取消或成功后都留在墙上。确认后才调整团队统计，历史资料和工作区保留。后提交的旧清单被拒，刷新后能重新核对差异。",
        "source": "275486b8061",
        "owner": "Monica",
        "exit": "团队不再依靠共享清单统计仓库时可重审。",
        "conditions": {
          "add": "确认增加仓库",
          "cancel": "取消移除仓库",
          "remove": "确认移除仓库",
          "stale": "两机先后提交同一旧清单"
        },
        "dependencies": {
          "team-project-sharing.ts": "需核对已读取的清单版本，不能用后来的本地快照覆盖他机更新。"
        }
      }
    }
  },
  "M218": {
    "feature": "在任务页筛选父目录成员",
    "intent": "我想直接筛选父目录下的业务仓，只在开工确有需要时登记。",
    "changes": {
      "scope": {
        "label": "在任务页筛选父目录成员",
        "type": "Orca 原生改造",
        "origin": "Orca 只列已独立登记的仓库，Monica 在任务数据中补入父目录已有的本机仓库。",
        "expected": "全局可选有远端的成员，卡片只预选对应项目的同平台成员，可继续改选。浏览不增加侧栏项目。需要绑定版本的成员仓首次开工前提示添加业务仓，确认后核对来源再继续。",
        "source": "1248",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「在任务页筛选父目录成员」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "global": "全局查看有远端的成员",
          "card": "项目卡进入只预选本项目同平台成员",
          "manual": "手动改选",
          "browse": "仅浏览不新增项目",
          "start": "需要绑定时确认登记再继续"
        },
        "dependencies": {
          "taskSourceRepos": "只在任务来源集合中补入成员仓。"
        }
      }
    }
  },
  "M220": {
    "feature": "项目接入与项目资料",
    "intent": "我想从墙卡进入单仓或多仓项目，分别提交名片、里程碑，回到侧栏仍能辨认项目。",
    "changes": {
      "intake": {
        "label": "从项目墙添加父目录",
        "type": "Monica 独立新增",
        "origin": "复用原生扫描结果，在项目墙提供多仓项目入口。",
        "expected": "勾选子仓后保留已有工作区。单仓与多仓共用卡片、总览和操作位置，项目筛选正确。多仓显示名片名，代码仓菜单可选 A、B。单仓仍可更新代码和发起评审。",
        "source": "1248",
        "owner": "Monica",
        "exit": "原生入口支持同一项目墙管理单仓和父目录并保留已有工作区。",
        "conditions": {
          "import": "添加时保留已有工作区",
          "single": "进入单仓并更新或发起评审",
          "parent": "进入父目录项目并选择成员仓",
          "overview": "从总览进入并由侧栏返回"
        }
      },
      "charter": {
        "label": "提交名片",
        "type": "Monica 独立新增",
        "origin": "在项目设置侧栏把本机归档和通用区提交合为一步。",
        "expected": "修改可撤销。未登记群也能直接点「提交」，本机重启与通用区均可读回名片，不带出其他工作稿。上传失败仍能在侧栏重试。",
        "source": "b6b1efd5519",
        "owner": "Monica",
        "exit": "名片在原生侧栏具备相同的单份提交、撤销与重试能力。",
        "conditions": {
          "undo": "撤销名片修改",
          "both": "未登记群时提交，重启后对照本机和通用区",
          "other": "其他资料草稿留在本机",
          "retry": "上传失败后在原侧栏重试"
        }
      },
      "milestones": {
        "label": "提交里程碑",
        "type": "Monica 独立新增",
        "origin": "在里程碑编辑页复用自动保存的工作稿提交当前资料。",
        "expected": "点击「提交」包含最后一次编辑，本机与通用区内容一致，无需单独保存。单仓保留原评审入口。",
        "source": "b6b1efd5519",
        "owner": "Monica",
        "exit": "原生里程碑支持自动存稿与多仓单份提交，且保留单仓评审。",
        "conditions": {
          "last": "末次编辑随提交生效",
          "both": "重启读回并对照通用区",
          "review": "单仓仍可发起评审"
        }
      },
      "sidebar": {
        "label": "在版本侧栏辨认多仓项目",
        "type": "Monica 功能扩展",
        "origin": "多仓标题缺少图标，长名称还可能挤占同一行的其他空间。",
        "expected": "多仓项目标题带文件夹树图标，可折叠和展开。窄栏长标题截断，单仓和多仓的版本分组按项目层级缩进。",
        "source": "57770e9ebda",
        "owner": "Monica",
        "exit": "版本侧栏改用等效的原生分组标题、图标和缩进时可撤掉适配。",
        "conditions": {
          "icon": "多仓标题图标与折叠",
          "long": "窄栏长标题",
          "indent": "单仓与多仓分组缩进"
        },
        "dependencies": {
          "PROJECT_GROUP_HEADER_INDENT": "单仓侧栏和版本分组共用原生项目组缩进。"
        }
      }
    }
  },
  "M222": {
    "feature": "多仓版本计划",
    "intent": "我想把计划单独交给同事，其他未提交的稿子留在本机。",
    "changes": {
      "plan": {
        "label": "在计划板提交本版计划",
        "type": "Monica 独立新增",
        "origin": "计划板已有可核对的目标，移除重复预览和保存位置选择。",
        "expected": "点击一次即归档并发布本版计划，留在计划板。首次只附带必要的项目和仓库信息，不发布其他工作稿，不在业务仓发起计划评审。乙无需手动更新资料，墙卡、工作区及重启后读回同一版本和目标，两仓同号任务归属正确。",
        "source": "b6b1efd5519",
        "owner": "Monica",
        "exit": "原生计划板具备相同的单次提交和按版本隔离能力。",
        "conditions": {
          "local": "只编辑未提交时，草稿留在本机",
          "stay": "提交后仍在原板",
          "wall": "同事刷新墙卡",
          "workspace": "同事进工作区并重启",
          "other": "名片工作稿不外发",
          "business": "业务仓不产生计划评审",
          "first": "首次只附带必要的项目和仓库资料"
        },
        "dependencies": {
          "shareManagedMaterial": "提交路径限定本次共享的资料。"
        }
      },
      "retry": {
        "label": "恢复连接后重试",
        "type": "Monica 独立新增",
        "origin": "本机归档与通用区发布可能只有前者成功。",
        "expected": "通用区未确认时不显示已提交，本机资料保留，恢复后在原板重试能读回同一版。",
        "source": "b6b1efd5519",
        "owner": "Monica",
        "exit": "原生提交可区分部分失败并保留可重试的归档。"
      }
    }
  },
  "M223": {
    "feature": "成员仓任务刷新和改写不串仓",
    "intent": "我想改对仓库里的任务，移除成员后也不再读到过期结果。",
    "changes": {
      "identity": {
        "label": "成员仓任务刷新和改写不串仓",
        "type": "Orca 原生改造",
        "origin": "未独立登记的仓也能提供任务，列表、详情和写入必须一直携带原来的仓库身份。",
        "expected": "列表与详情始终对应原主机、仓和任务号。B 的更新不改 A，移除成员后旧缓存不再作为有效来源。",
        "source": "1248",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「成员仓任务刷新和改写不串仓」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "github": "GitHub 列表和详情",
          "codehub": "CodeHub 列表和详情",
          "editGitHub": "改写 GitHub 后两仓独立读回",
          "editCodeHub": "改写 CodeHub 后两仓独立读回",
          "removed": "移除成员后刷新"
        }
      }
    }
  },
  "M224": {
    "feature": "普通开工与带目标开工保持各自归属",
    "intent": "我想按任务实际归属开工，不因补加业务仓而误开另一项任务。",
    "changes": {
      "start": {
        "label": "普通开工与带目标开工保持各自归属",
        "type": "Orca 原生改造",
        "origin": "Orca 管理工作树。Monica 只在需要稳定业务仓身份时提示补加和核对目标。",
        "expected": "普通开工沿用 Orca 父项目和多仓工作树。取消不建树。确认后绑定实际业务仓、版本和目标，重启可读回。切走任务页不续开旧任务。",
        "source": "1248",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「普通开工与带目标开工保持各自归属」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "ordinary": "普通议题沿用父项目",
          "cancel": "取消补加",
          "create": "确认后新建并重启",
          "existing": "已有工作区补绑后重启",
          "leave": "查询期间切走任务页"
        },
        "dependencies": {
          "taskMemberWorkspaceTarget": "任务是否带明确目标决定开工时采用父目录还是实际业务仓。"
        }
      }
    }
  },
  "M225": {
    "feature": "多仓版本验收",
    "intent": "我想让同事看到确认验收时的计划，避免后来调整影响旧记录。",
    "changes": {
      "acceptance": {
        "label": "在验收板提交本版验收",
        "type": "Monica 独立新增",
        "origin": "在当前板直接提交人工结论，沿用计划修订核对和任务快照。",
        "expected": "计划未提交或修订变化时不能发布验收。正常提交无需再选保存位置，不自动确认目标或关闭任务。乙读回判断时的计划版本、目标、人工结论与任务快照，后续计划变动不改旧记录。",
        "source": "b6b1efd5519",
        "owner": "Monica",
        "exit": "原生验收具备等价的修订核验、人工确认和快照提交能力。",
        "conditions": {
          "local": "计划还没提交到通用区",
          "shared": "提交计划后由人确认并提交验收",
          "history": "后续改计划再查历史",
          "revision": "验收引用的计划修订已变",
          "manual": "提交不自动确认目标或关闭任务"
        },
        "dependencies": {
          "planRef": "共享端与本机的提交号可能不同，要将引用固定到对应资料版本。"
        }
      }
    }
  },
  "M226": {
    "feature": "共享项目级指标和任务统计",
    "intent": "我想让同事复查项目指标，并按正式仓库清单核数。",
    "changes": {
      "snapshot": {
        "label": "共享项目级指标和任务统计",
        "type": "Monica 独立新增",
        "origin": "Monica 共享指标定义和快照，业务任务仍按正式清单向各仓查询。",
        "expected": "成员读到同一项目快照。正式统计只随已提交清单改变，未检出 C 也统计 C。读取失败显示未知或失败，不报零项完成。",
        "source": "1248",
        "owner": "Monica",
        "exit": "项目不再提供「共享项目级指标和任务统计」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "metrics": "不执行他人的脚本读取指标快照",
          "before": "新增业务仓未确认清单",
          "after": "提交清单后未检出成员也计入",
          "failure": "单一来源读失败"
        }
      }
    }
  },
  "M227": {
    "feature": "并发提交与更新冲突可取消",
    "intent": "我想安全撤回冲突处理，保留双方可合并的修改。",
    "changes": {
      "conflict": {
        "label": "并发提交与更新冲突可取消",
        "type": "Monica 独立新增",
        "origin": "通用区校验发布基线，本机 Git 资料仓负责保存和合并工作稿。",
        "expected": "旧提交不覆盖甲。取消保留乙的修改，不同文件各自保留，重启读回。失败通知不自动新建会话。",
        "source": "1248",
        "owner": "Monica",
        "exit": "项目不再提供「并发提交与更新冲突可取消」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "stale": "旧基线提交被拒",
          "cancel": "取消更新保留本机修改",
          "separate": "不同文件修改重启后都保留",
          "notice": "失败通知不自动开会话"
        }
      }
    }
  },
  "M228": {
    "feature": "更新资料保留用户改回旧内容的工作稿",
    "intent": "我想保留自己主动改回旧内容的工作稿。",
    "changes": {
      "draft": {
        "label": "更新资料保留用户改回旧内容的工作稿",
        "type": "Monica 独立新增",
        "origin": "正式资料和工作稿的起点可能不同，不能只比较上次共享的内容。",
        "expected": "正式文件仍为 B，工作稿仍为 A，或在改写前明确提示冲突。不得静默覆盖。",
        "source": "1248",
        "owner": "Monica",
        "exit": "项目不再提供「更新资料保留用户改回旧内容的工作稿」且已处理存量资料时，可撤销该项看护。"
      }
    }
  },
  "M229": {
    "feature": "多仓项目缩为单仓",
    "intent": "我想暂时移除一个仓库后还能编辑已有的项目资料。",
    "changes": {
      "preserve": {
        "label": "从原卡片继续使用资料",
        "type": "Monica 功能扩展",
        "origin": "已有资料的父目录减到一仓，仍需和普通单仓区分。",
        "expected": "只剩一个业务仓时可从原卡片打开并编辑已有资料。普通文件夹不计为 Git 仓，重新扫回 B 后仍关联原资料，普通单仓行为不变。",
        "source": "275486b8061",
        "owner": "Monica",
        "exit": "原生能保留父目录身份和历史资料时可撤掉适配。",
        "conditions": {
          "reduced": "移除非锚点仓后重启",
          "restore": "从原目录重新扫描",
          "single": "普通单仓对照"
        }
      },
      "limit": {
        "label": "阻止提交不足两仓的清单",
        "type": "Monica 独立新增",
        "origin": "本机可以暂时少一个仓，但不能发布无效团队清单。",
        "expected": "清单差异仍可查看，提交禁用，团队仍登记 A、B。",
        "source": "275486b8061",
        "owner": "Monica",
        "exit": "团队清单允许单仓后可按新规则重审。"
      }
    }
  },
  "M231": {
    "feature": "本机资料超限后旧版本仍可读",
    "intent": "我想在资料仓超限时仍能读取旧版本。",
    "changes": {
      "limit": {
        "label": "本机资料超限后旧版本仍可读",
        "type": "Monica 独立新增",
        "origin": "Monica 本机资料仓有整树读取上限，单文件校验不能代替归档后的读回。",
        "expected": "若拒绝超限归档，主分支不前进，重启仍可读取旧版。",
        "source": "1248",
        "owner": "Monica",
        "exit": "项目不再提供「本机资料超限后旧版本仍可读」且已处理存量资料时，可撤销该项看护。",
        "conditions": {
          "head": "拒绝时主分支不前进",
          "restart": "重启后旧版仍可读"
        }
      }
    }
  },
  "M232": {
    "feature": "补加成员仓不重置手动筛选",
    "intent": "我想登记业务仓后继续只看手选的仓库。",
    "changes": {
      "selection": {
        "label": "补加后沿用手选仓库",
        "type": "Orca 原生改造",
        "origin": "真实仓库接替临时来源时，原来的手选集合容易被当作空选择。",
        "expected": "补加后仍然只选中 B，不会突然选中 A，也不会丢掉 B。重新从项目卡进入才按项目范围预选。",
        "source": "1248",
        "owner": "Monica",
        "exit": "Orca 能在相同入口和权限下完整支持「补加后沿用手选仓库」并满足上述结果时，可撤掉本地适配。",
        "conditions": {
          "replace": "补加后保留手选的 B",
          "return": "重新从项目卡进入恢复项目预选"
        }
      }
    }
  },
  "M234": {
    "feature": "Claude 外部网关会话可以继续发送",
    "intent": "我想沿用外部网关继续 Claude 会话，换模型后也能正常发消息。",
    "changes": {
      "send": {
        "label": "在外部网关继续发送",
        "type": "Orca 原生改造",
        "origin": "一令牌校验可能低于网关下限，识别这一特定拒绝并沿用会话模型配置。",
        "expected": "同模型不重复发校验；改选时生效，真实失败仍保留原始原因。",
        "source": "1314",
        "owner": "Monica",
        "exit": "上游避免重复探测、能切模型且不吞真实错误时可接管。",
        "conditions": {
          "chat": "Claude 聊天沿用模型",
          "execution": "已结束执行会话追加消息",
          "switch": "切换模型，网关拒绝一令牌探测",
          "error": "网关返回其他错误"
        }
      }
    }
  },
  "M239": {
    "feature": "Trae 原生聊天与 Bot",
    "intent": "让使用 Trae CLI 的人直接在聊天和 Bot 中使用已有账号。",
    "changes": {
      "traeChat": {
        "label": "Trae 原生聊天与 Bot",
        "type": "Monica 功能扩展",
        "origin": "通过 traecli acp serve 接入聊天，创建会话时按能力追加 Bot 身份。",
        "expected": "可选择 Trae 进行聊天或创建 Bot，连续回复按轮显示。",
        "source": "18d082fec5",
        "owner": "Monica",
        "exit": "Orca 原生支持 Trae 聊天和 Bot 后，复验权限、身份和多轮回复。",
        "conditions": {
          "chat": "新建 Trae 聊天，切换模型和权限并连续发送两轮",
          "bot": "创建指定身份的 Trae Bot，重开后核对身份和多轮回复"
        }
      }
    }
  },
  "M238": {
    "feature": "自定义模型提供商图标",
    "intent": "保存自定义图标，在设置与智能体的提供商选择器中识别同一提供商，重启后不依赖源文件或源站。",
    "changes": {
      "saveIcon": {
        "label": "设置自定义提供商图标并在重启后读回",
        "type": "Monica 功能扩展",
        "origin": "在提供商编辑器内上传、生成或获取图标；图片与提供商记录一起保存，不改原生接入配置。",
        "expected": "自动取图未就绪时仅在悬停或聚焦的提示中显示原因。上传 SVG 后得到静态图片；网站取图仅访问公开 HTTPS，逐跳遵守代理及绕过规则，代理失败不回退直连，不向源站发送凭据。只有保存才应用图标，取消和取图失败保留旧图标；可恢复默认。重启后列表与兼容智能体的选择器可离线读回，内置图标与导入更新不变。",
        "source": "0efc0fe555",
        "owner": "Monica",
        "exit": "等效入口能保留已有自定义图片并满足相同的下载边界和离线读回时再移除。"
      }
    }
  }
}
`)
globalThis.monicaBehaviors = `
M001	安装与升级	Windows 安装目录与 Monica 标识	先在无安装记录的 Windows 上打开新版向导，核对默认目录，再选择已有文件的新目标，分别尝试交互和静默安装。再仅保留 InstallLocation 登记，在该位置放入 .git 和哨兵文件，重复两种安装并核对文件内容。① 选同架构、同安装身份、产品版本不同的两个 Monica 安装包。在无安装记录的 Windows 上首次安装旧版，选择非默认目录，记录实际路径和可执行文件版本。② 手动运行新版安装包覆盖安装，沿用原安装范围和向导默认路径。安装后独立读回注册表的 InstallLocation 及该目录中可执行文件的版本。③ 检查安装包文件名、安装向导、开始菜单、桌面快捷方式和 Windows 已安装的应用列表，再启动新版，分别检查托盘悬停与右键菜单的「打开」项以及安装包和应用图标。		隔离 Windows 虚拟机，交互与静默安装均用专用目录、可回滚快照和两个版本的正式安装包。		297 817 874 484 1255	桌面构建、包身份与签名；Monica 显示名与版本身份	Orca 的 Windows 安装包默认一键安装。Monica 提供可选目录的安装向导，核对旧安装身份，沿用已登记路径，并为安装包、系统入口和托盘使用 Monica 标识。
M002	安装与升级	覆盖安装后沿用原配置	在同一个 Windows 账户下启动已安装的旧版 Monica，记录实际配置目录、已有项目、工作区和个人偏好。选用配置副本无分歧的样本，用新版安装包覆盖安装，重启后核对目录并逐项读回。同机也装有 Orca 时，用两边各有不同配置的样本对照。安装目录下另放普通项目文件夹和含多个 Git 仓与 worktree 的文件夹，升级时更换安装位置。另测旧安装根含 .git、安装失败和恢复时重名。		隔离 Windows 安装版、无冲突配置副本和可销毁的测试项目，另准备同账户 Orca。		77530a2fe2c 785 1150	桌面配置目录与首次工作区	Orca 升级后从自己的配置目录恢复。Monica 保留 workbench 配置，与同机 Orca 分开，升级时还保护旧安装目录里的用户项目。
M137	安装与升级	配置冲突时推荐哪份副本	用隔离配置准备两份含不同项目的副本。正常启动 Monica，分别检查 SQLite 较新、JSON 较新、时间相同及任一时间未知的情况。从同一冲突样本分别选择两份副本，重启后核对项目和归档。普通升级按 M002 复验。		交互启动隔离安装版，准备 SQLite 和 JSON 的冲突副本与已接受副本对照。		785 08967805efe	本机配置分歧时的启动恢复	Orca 提供配置冲突选择、归档和恢复，默认推荐 SQLite。Monica 按修改时间推荐，无法判断时默认退出。
M003	安装与升级	Windows 首次配置时的工作区文件夹与新建项目位置	Windows 首次启动分别测有、无 D 盘和安装在 D:/Monica、D:/MonicaSpace。核对工作区与新建项目位置，再从旧配置、备份、自选目录和本机工作树位置覆盖值启动。将工作区和本机覆盖分别指到安装根和子目录后重启。将同级 projects 联接到安装目录下的 resources，验证尚未创建的下级路径、失效联接和相似前缀目录。对照 M025。		隔离 Windows 正式包，分别准备有无 D 盘、旧配置、目录联接和远端对照。		623 1150 1255	桌面配置目录与首次工作区	Orca 默认使用 ~/orca/workspaces 和 ~/orca/projects。Monica 在 Windows 优先使用 D 盘，将工作区与安装目录分开，并按本机设置推荐项目位置。
M004	安装与升级	版本身份	检查主窗口菜单、关于、更新页及插件安装		产品版号与上游版号不同的安装版，准备能区分两种版本判定的插件。		398 813 912 1016	Monica 显示名与版本身份；桌面构建、包身份与签名	Orca 按应用版本显示版本信息并判断插件兼容性。Monica 分开展示产品版和 Orca 基线，插件按宿主版本判断。
M156	安装与升级	在 Monica 里升级到最新正式版	准备两份相同的旧版 Monica，使用正式渠道，开启更新提醒，无更新延迟或团队限制。记下已有项目、设置和最新可下载的 Monica 正式版号。① 启动后等待更新提示。② 另一份主动点「检查更新」（Windows 左侧导航的帮助菜单，macOS 的 Monica 菜单）。两次都按提示完成下载和安装，重启后查看「关于」、项目和设置。		两份相同的旧安装版，已含 #1117，有更高正式版可用，产品与内核版号不同，无团队限制或延迟。		398 693 401 1117	应用更新入口与会话保存	Orca 提供后台和手动更新。Monica 从自己的发布仓库按产品版本检查更新，Windows 读取 latest.yml。
M005	安装与升级	等最新正式版可以下载	在测试环境模拟两个比当前安装版更新的正式版，较早一版可下载，最新版暂缺当前平台的发布清单。在 Monica 检查更新，随后补齐最新清单并观察再次检查。		隔离安装版和受控发布源，可模拟清单延迟并记录检查次数。		693	应用更新入口与会话保存	Orca 在最新版尚不可下载时可回退到上一个可用版本。Monica 正式渠道等待最新版清单，提示稍后重查。
M136	安装与升级	下载断网后续传与恢复	在 Windows Monica 下载更新时断网，再恢复网络。另保留损坏的下载片段，分别让服务器返回剩余内容和忽略续传直接返回完整文件。		隔离 Windows 安装版和支持完整响应、分段响应的受控下载服务，记录请求与校验。		453 942	应用更新入口与会话保存	Orca 支持差分下载。Monica 在 Windows 上能保留中断的片段。若旧片段损坏，服务器已返回完整文件仍可能需要重新下载。
M006	安装与升级	手动下载后确认重启与保存失败	在 Windows 手动点击下载更新，下载完成后继续输入，再直接点击「升级并重启」，或最小化再展开后点击。模拟发起窗保存失败，分别重试和明确放弃。另试手动覆盖安装。在主窗和独立项目窗各留一条草稿，从主窗点击「升级并重启」，模拟副窗保存失败后重试。		Windows 两版安装包、主窗和独立项目窗，允许在隔离配置模拟保存失败并另启不同目录同名进程。		605 801 1140 1117 1151	应用更新入口与会话保存	Orca 手动下载完成后接着请求安装。Monica 等待用户选择重启，先检查各窗口的保存结果，再按目标目录处理安装。
M007	入门与帮助	首装添加项目、按需绑定 WeLink 群并进入工作区	首装分别跳过添加项目和成功添加项目。在团队设置中试选群、取消和绑定，点「去工作区」看第一条提示。		全新桌面配置首次启动，选群和绑定需登录 W3 并完成 WeLink 鉴权		1a95faad76 7b54f7fc7a 1369	首次设置与项目接入引导	Orca 以通知设置结束引导，无工作区时提示添加首个项目。Monica 在首装中加入项目和团队设置，从团队设置进入工作区。
M008	入门与帮助	初始设置里查看 CodeHub 和 WeLink，入门清单里核对连接状态	准备两组内网环境，分别只安装并登录 GitHub CLI 或 CodeHub CLI，记下各 CLI 的安装和登录状态。① 在初始设置里离开再返回「集成」，跳过 WeLink，稍后从「设置 → 集成」查看。② 打开「帮助 → Monica 入门」，查看任务与评审的准备项。		内网首装配置，另备两种代码托管工具均已安装的配置。		1a95faad764 415915f760c c2cc9710711 96586aa2dd5 87dfb5e41e8	首次设置与项目接入引导；Monica 使用助手与探索入口	Orca 向导已有 GitHub。Monica 增加 CodeHub CLI 和可选的 WeLink CLI。返回这一步是为了核对状态。GitHub、CodeHub 任一已安装且已登录即可满足入门清单要求，首次启动仍显示集成步骤，从帮助重开时可以跳过已满足的步骤。
M009	入门与帮助	跳过初始设置后，从帮助重新打开	首次打开时按 Esc 并确认退出。重启后打开帮助，选择「Monica 入门」中的「初始设置」。		桌面全新隔离配置		610 628 673 aafdd9cf6d9	首次设置与项目接入引导；Monica 使用助手与探索入口	Orca 提供原生向导和跳过机制，Monica 定制首次退出提示和帮助里的重开路径。
M010	入门与帮助	探索目录	从帮助进入探索，依次选择方向、计划、构建、验收、效果		桌面配置已有可打开的项目和版本。		cdbe3189252 e35720b4ba0 bde37191f58 4593c4a96ff e5557a7fcee f059fb286be 14a3b388e28	Monica 使用助手与探索入口	Orca 可从功能墙浏览功能和引导。Monica 按方向、计划、构建、验收和效果组织演示，提供进入实际页面的入口。
M157	入门与帮助	跟着引导操作	在有内容的网页、源代码管理和记分牌分别打开帮助，切换两个浏览器面板		桌面并排两张有内容的网页，代码仓有可见变更，项目已配置记分牌。		bde37191f58 4593c4a96ff	Monica 使用助手与探索入口	Orca 提供页面内分步提示。Monica 为网页批注、源代码管理和记分牌指定引导目标，要求定位到当前面板。
M011	入门与帮助	从帮助打开 Monica 专用答疑 Bot	从「帮助 → 问 Monica」打开答疑 Bot，首次选择可用智能体。再次打开，切换项目后再回来。试用已有回答中的页面、演示和跟做链接，包括同名目标。		专用配置、可用智能体、两个项目和可重复打开的测试回答。		c6fab3b1b35 669190e2fe8	Monica 使用助手与探索入口	Orca 提供智能体会话。Monica 指定答疑角色、复用对话并处理回答中的导航。随版指南可读性见 M012、M177。
M012	入门与帮助	答疑 Bot 能读到 Cursor 断线指南	从「帮助 → 问 Monica」打开专用答疑 Bot。在该 Bot 的执行环境用当前安装版自带的 Orca CLI 运行一次 skills get bw。M012 与 M177 共用这份输出，无需提问。		已安装 Monica，专用答疑 Bot 的实际执行主机可访问随版 CLI。		ad854db3a53 8071d4e1ab2 d1e2c3574fb	Monica 使用助手与探索入口；版本匹配的 CLI 指南与 Skill 分发	Orca CLI 可读取随版技能指南。Monica 的答疑 Bot 通过 skills get bw 查阅 Cursor Bot 网络中断的排障步骤。
M177	入门与帮助	答疑 Bot 能读到内网 Codex 重连指南	从「帮助 → 问 Monica」打开专用答疑 Bot。在该 Bot 的执行环境用当前安装版自带的 Orca CLI 运行一次 skills get bw。M012 与 M177 共用这份输出，无需提问。		已安装 Monica，专用答疑 Bot 的实际执行主机可访问随版 CLI。		34aa42fff7c 8071d4e1ab2 d1e2c3574fb	内网 Codex 排障；版本匹配的 CLI 指南与 Skill 分发	Orca CLI 可读取随版技能指南。Monica 的答疑 Bot 通过 skills get bw 区分内网 Codex 仍在重连和已停止的处理方式。
M013	入门与帮助	编辑本机知识库文档并保存到原仓库	先聚焦终端，再切到知识库，打开已登记的本机仓库中的 Markdown 文件，输入一段文字并保存		独立本机测试仓、可写 Markdown 文件和可观察输入的终端。		77530a2fe2c 0487670ece4	知识库文档编辑	Orca 可以在工作区编辑文件。Monica 从知识库打开已登记的本机仓库文档，编辑时接管输入并写回原文件。
M014	外观与反馈	使用 Monica 内置的象牙主题，再切换深色	在外观设置里选浅色和「Claude Warm（象牙）」，切换深色，重启后再切回浅色。		桌面		467 923	内置主题的装载与选择	Orca 提供主题选择和深浅模式。Monica 内置象牙配色，并让工作台自有界面跟随深浅模式。
M015	外观与反馈	从最左侧导航打开帮助和设置	展开再收起工作区列表，从帮助打开反馈并取消，再从设置进入分享链接。		桌面主窗口，左侧应用栏开启		811 813 f0bc018 1203	左侧导航的帮助与反馈挂载；全局能力与项目侧栏分区	Orca 按应用栏开关把帮助和设置放在原生应用栏或侧栏底部，Monica 在自有导航中复用原生菜单。
M138	外观与反馈	复制与撤回 Bot 和技能旧分享链接	用已有 Bot 和技能分享记录的账号打开「设置 → 分享链接」，分别找到两类旧记录，点击复制并读回剪贴板。用专用测试链接验证撤回，再从技能页打开技能库。		持有两类有效旧记录的专用测试账号及剪贴板，只撤回可销毁的测试分享。		78b0bd70176	Monica 壳的产品入口与服务出口	Orca 提供已发布 Bot 和技能链接的复制和撤回，Monica 保留这些操作并关闭新建社区云分享入口。
M016	外观与反馈	反馈去向	从帮助或崩溃说明打开反馈，用获授权的测试图片检查提交		内网专用测试环境，仅在明确授权的测试收集端提交脱敏图片。		2051cd81a5a b40d42cfc5d 98e2b0ed2f3 78b0bd70176	左侧导航的帮助与反馈挂载；Monica 壳的产品入口与服务出口；Monica 显示名与版本身份	Orca 提供桌面入口，Monica 调整了菜单及反馈、分享的服务去向。
M017	外观与反馈	项目墙刷新失败后的提示和详情	在隔离项目墙准备一个无旧读数且版本资料不可读的项目。让刷新汇总等待的项目分组读取动作延迟后整体失败，错误开头带阶段和合成凭据，后接超过 12,000 字符的正文。触发刷新，在失败通知中展开「查看详情」。		独立桌面测试项目，无旧读数，使用合成错误。		28df3b805bc 0763ff8f21c c7fcd091189	弹窗与通知提示的共用交互	Orca 提供通知和脱敏基础能力。Monica 为项目墙等业务操作补充失败提示、恢复指引和可展开的详情。
M158	外观与反馈	预览并上传诊断包	在获授权的内网测试环境打开「设置 → 隐私与遥测」，在诊断区启用诊断包。准备一条已写入本地追踪日志的近期失败记录，带阶段、检索标记、合成凭据和身份字段。生成并打开预览文件，搜索标记核对内容后发起上传并在确认框中确认。另试取消确认。		内网隔离配置与获准的测试 WeLink 群，仅使用合成身份和凭据。		2051cd81a5a c7fcd091189 bd9b5b7212a	弹窗与通知提示的共用交互；左侧导航的帮助与反馈挂载；Monica 壳的产品入口与服务出口；Monica 显示名与版本身份	Orca 提供生成、预览和确认上传的桌面流程。Monica 将这条诊断页的上传送往 WeLink 群空间并保存本地回执。反馈和崩溃入口见 M016。
M139	外观与反馈	在设置弹窗内展开保存失败详情	从项目墙打开团队设置，修改测试成员地址。用隔离夹具让保存返回具体错误，展开本次保存失败通知的详情，并在前一条通知消失前再次触发保存失败。		隔离桌面，准备测试团队目录和可控的保存失败。		bd9b5b7212a c8362461170 28df3b805bc	弹窗与通知提示的共用交互	Orca 提供弹窗和通知。Monica 让弹窗打开时的错误详情仍可点击，展开后多条通知自动重新排列。项目墙团队设置只是测试入口。
M018	账号与服务	W3 免密登录后复用会话，退出同时清理建木	Windows 内网测试账号。先登录普通外站，再在「设置 → 初始设置 → 内网账户」登录 W3，确认后点「打开首页」。从工作区链接另开一个已知可用 W3 登录的内网页。跨过 25 分钟续期后重开，再主动退出并重启。		Windows 内网专用账号，普通外站和建木均有可区分的测试登录。		2c79ea300a9 f3bd3f17099 8758c5f0bec	W3 登录与浏览器配置	Orca 可用不同浏览器配置隔离登录。Monica 增加 W3 免密和定时续期，主动退出时一并清理建木，保留普通外站登录。
M216	账号与服务	建木启动后台补登，并每 25 分钟静默续期	Windows 内网测试账号。分别准备已有 W3 登录、已授权建木和主动退出的档案。启动后独立读回双方身份，跨一次续期并重启。退出后重启，再登录 W3 并配置建木。另测授权时切换档案。		Windows 内网专用账号，已完成首装。旧档若没有退出记录，升级后可能自动登回一次。		8758c5f0bec	W3 登录与浏览器配置	Orca 提供桌面账号和配置管理。Monica 在确认 W3 后为同一人静默补登和续期建木，按档案记住主动退出。旧档无退出记录时升级后可能自动登回一次。
M019	账号与服务	打开同事的项目，四张集成卡仍显示本机状态	在 Monica 桌面 A 打开配对主机 B 的项目，准备两机可区分的工具或登录状态，在设置页头先后选 A、B，分别查看「集成」中的 GitHub、CodeHub、WeLink 和 CloudBuild。Windows 另以 PATH 仅有 npm 安装的 codehub-cli.cmd 验证。		两台已授权配对的测试机，使用可安装工具的独立用户，结束后还原。		5827bd81a0f 40f7425a8b7 4a1f13e0994	设置的宿主作用域；GitHub、CodeHub 与内部集成凭据	沿用 Orca 的主机设置，Monica 单独区分本机集成与远端工具。
M140	账号与服务	切换设置目标，Git 随主机，W3 留在本机	两台隔离测试机 A、B 使用同版 Monica。在 A 的设置页头切换 A、B，分别为 Codex 跨账号共享历史、按工作树隔离 Shell 历史、Git 自定义分支前缀设置不同值。重启 Monica、重连 B，逐机读回，查集成、W3 和已绑定可连接的 Bot，再恢复原值。		两台已配对测试机，使用可恢复的偏好与已绑定的测试 Bot。		e6ebf32872d 5827bd81a0f	设置的宿主作用域	沿用 Orca 的主机设置，Monica 单独区分本机集成与远端工具。
M020	账号与服务	推广版使用统计默认开启一次，可关闭	用新配置和升级前关闭统计的未迁移配置分别启动推广版。查看隐私页，关闭后执行可统计操作、重启并复查，再开启重复操作。对照本地采集记录与测试工件服务接收记录。		推广版测试配置、独立接收端，使用合成数据。		58490363986 840eed7eba9 639410468c3	Monica 使用上报与同意设置	复用 Orca 同意设置与事件管道。Monica 改为推广版一次默认开启并替换上传目标。使用独立测试配置与接收端。
M021	账号与服务	短暂断网时，使用统计保留已确认的 W3 姓名	在隔离测试配置登录 W3，短暂断网后恢复。另试主动退出和切换配置。独立核对脱敏的统计身份记录。		隔离的内网账号和统计服务，准备两个可区分的测试配置。		9b4f74542bb	Monica 使用上报与同意设置；W3 使用统计	Orca 的使用统计按同意设置采集事件。Monica 增加 W3 姓名归属，短暂断网时限时保留已核实的身份并复查。
M022	账号与服务	打开运营看板，比较用量并查看用户详情	用运营口令打开带路径前缀的工件服务运营看板，选日期、比较账号及安装用量，搜索用户后打开详情再返回。		带路径前缀的测试工件服务，跨日期合成数据和独立运营凭据。		c0cff57275d 3b4c0ae19c9 58490363986	W3 使用统计	Orca 可记录产品使用事件。Monica 在自管工件服务上提供运营看板，按账号和安装查看活跃、回访和用户详情，另需运营认证。
M023	账号与服务	核对看板计数，重传不重复、共享主机算给操作者	开启统计，让测试账号在本机和他人共享的主机创建工作区、新建及恢复会话、发送多条聊天消息。另用未登录操作和系统恢复作对照。重放一份已接收批次，独立读回批次和报表。		测试服务、两台已配对电脑、可切换登录的独立账号。		58490363986 9eaeda4c17d e44ece548fe	Monica 使用上报与同意设置	复用 Orca 事件管道与采样。Monica 补充动作、W3 归组、批次去重与运营汇总。看板导航见 M022。
M192	账号与服务	内网链接用 W3 账户，外站和空白标签用默认配置	本机共享配置、无仓库绑定、W3 已登录。在普通空白新标签首次输入 huawei.com 或子域，从终端或 Chat 打开同一地址作对照，再试外站、页内链接、同网址跨配置复用、显式绑定和非共享配置。		本机已登录 W3，有可查看初次访问身份的内网测试页和外站。		a57a6e07097 3310ba1f653	W3 登录与浏览器配置	Orca 支持浏览器配置和仓库绑定。Monica 在本机共享范围按目标域选用 W3，空白标签首次手输内网地址也在请求前切换。
M217	项目接入与项目墙	父目录多仓项目重扫与增删仓库	从项目墙导入 A、B，保存名片和里程碑，重扫一次。先共享 A、B，再放入 C，重扫两次并提交清单。移除 C，先取消再提交。两台机器从同一清单分别增仓和删仓，先后确认。		Windows 父目录含 A、B，备可加入的 C。两台获授权电脑共用测试团队清单。		275486b8061	项目纳入与本机克隆	Orca 维护父目录成员，Windows 重扫可能因斜杠差异重复添加。Monica 按规范路径排重，沿用项目墙展示多仓资料。
M218	任务与开工	在任务页筛选父目录成员	准备两个只以目录加入的 Git 仓和一个无关仓。打开全局任务页，再从项目卡进入版本任务，选择单仓并从 Issue 开工。		桌面 / 内网		1248	任务来源、详情与工作区开工；任务页项目筛选	Orca 的任务筛选面向已经登记的仓库。Monica 也列出以父目录加入的本机成员仓，浏览时不用先把它们逐个添加为项目。
M219	共享主机	首次绑定单个群后继续登记	在未绑定群的项目墙打开「团队设置」，分别试首次绑定一个群和多个群。单群绑定后继续登记多仓项目。		两份未绑定群的专用配置，内网 W3 和 WeLink 已登录，测试群有可读写的群空间。准备名片名与目录名不同的多仓项目。		1248	团队配对、重连与访问等级	Orca 没有 WeLink 群登记。Monica 在项目墙接入群空间，首次只选一个群就继续登记，选多个群则批量绑定。
M220	项目接入与项目墙	单仓与父目录项目共用入口	对照单仓和父目录项目，从墙卡进入工作区，检查项目筛选和代码仓菜单。从总览编辑名片与里程碑，各点一次「提交」。重启后对照两处资料，收窄侧栏并展开版本。		桌面，已有单仓和含 A、B 两个 Git 子仓的父目录，未登记群，通用区可用。多仓名片使用长名称，单仓接入可评审的测试远端。		1248 b6b1efd5519 275486b8061 57770e9ebda	项目纳入与本机克隆；版本材料与协作	Orca 可扫描父目录和打开子仓。项目墙、资料仓与通用区提交由 Monica 提供。
M221	共享主机	通过群和已连接主机发现同一个多仓项目	甲分别通过项目设置和群登记共享多仓项目。乙不克隆业务仓，先只连主机，再只看群，最后同时使用两条来源并重启。		两台获授权的内网电脑、专用 WeLink 群和通用区。乙单独验证每条来源时使用没有项目缓存的测试配置。		1248	团队配对、重连与访问等级；项目纳入与本机克隆	Orca 提供父目录项目和主机连接。Monica 让同事从主机或群找到同一份已提交资料。
M222	计划与协作	多仓版本计划只提交所选资料	甲为 A、B 同号任务指定不同目标，留下未提交的名片稿。在计划板点「提交」，断网后恢复并重试。乙刷新项目墙、进入工作区并重启。		双机 / 内网，多仓项目已有本版工作稿，另有未提交的其他资料。		1248 b6b1efd5519	版本材料与协作；版本侧栏、固定工作区与绑定	Orca 原生工作区没有 Monica 版本计划和按资料发布的通用区。
M223	任务与开工	成员仓任务刷新和改写不串仓	在 A、B 准备同号测试 Issue，B 仅登记为父目录成员。分别在 GitHub 和 CodeHub 中切换筛选，打开详情、编辑测试标题、刷新列表，再恢复原题。移除 B 后重新打开任务页并刷新。		桌面 / 内网		1248	任务来源、详情与工作区开工；任务页项目筛选	Orca 在已登记仓库中查询和编辑任务。Monica 把这条路径延伸到仅随父目录加入的仓库，确保同号任务按所属仓读取和写回。
M224	任务与开工	普通开工与带目标开工保持各自归属	对仅登记为成员的 B 先从普通 Issue 打开创建器，再从明确关联目标的 Issue 开工。先取消补加，再确认并核对绑定。另选已有工作区补绑并重启。重置夹具，再试补加后等待查询时切到另一任务页。		桌面 / 内网		1248	任务来源、详情与工作区开工；版本侧栏、固定工作区与绑定	Orca 可从议题创建工作区。Monica 在带版本目标开工时补齐业务仓身份并绑定目标，普通开工仍走父项目工作树。
M225	验收与发布	共享验收引用已提交的计划	对尚未提交到通用区的计划尝试提交验收。提交计划后，从版本侧栏进入验收，由人确认结论并点「提交」。更新计划后，乙重新打开历史验收。		双机 / 内网，甲有仅本机归档的计划和可读取的关联任务。		1248 b6b1efd5519	验收与发布；版本材料与协作	Orca 原生工作区不提供 Monica 的版本验收、计划引用或任务快照。
M226	指标与版本总览	共享项目级指标和任务统计	甲在总览配置指标并提交快照。乙不运行甲的脚本，更新资料查看记分牌。甲新增含一条本版 Issue 的 C，分别在确认清单前后对照双方任务数，再仅断开 C 的任务来源并刷新。		双机 / 内网		1248	版本总览与项目级指标；任务来源、详情与工作区开工	Orca 能查看各个仓库的任务。Monica 还共享项目指标快照，并按已提交的业务仓清单统计任务，包含本机没检出的仓。
M227	计划与协作	并发提交与更新冲突可取消	甲乙从同一版修改同一字段。甲先提交，乙用旧版提交，再更新资料并取消冲突。另用不同文件各改一处，更新后重启。		双机 / 内网		1248	版本材料与协作；团队配对、重连与访问等级	Orca 通过 Git 管理工作树变更。Monica 共享项目资料前还核对双方的发布基线，更新冲突可以取消并留下工作稿。
M228	计划与协作	更新资料保留用户改回旧内容的工作稿	两端同步内容 A。甲仅本机归档 B，再把工作稿改回 A。乙提交相同的 B。甲更新资料并分别读取正式文件与工作稿。		双机 / 内网		1248	版本材料与协作	Orca 能区分工作树修改与已提交文件。Monica 更新共享资料时还要分别核对本机归档与团队同步的起点，保留用户主动改回旧值的工作稿。
M229	项目接入与项目墙	双仓缩为单仓时保住已有资料入口	未共享的 A、B 项目先归档本机资料。保留一个普通文件夹，移除非锚点 B，重启查看项目墙和原资料。再从原父目录重扫 B。另测普通单仓项目。已共享的 A、B 项目移除 B 后打开清单差异，核对提交禁用且团队仍为 A、B。		两组 A、B 父目录测试项目，一组共享，一组本机。另备普通单仓。		275486b8061	项目纳入与本机克隆；版本材料与协作	Orca 允许移除成员，Monica 新建多仓项目需要至少两个有效 Git 仓，已有资料或团队标识的父目录保留原入口。
M230	共享主机	GitHub 仓库大小写不同仍识别同一项目	甲登记双仓项目。乙用新配置分别更改一个仓和两个仓的 GitHub 路径大小写，配对识别并登记。再换带端口的 CodeHub 地址对照。		两台获授权的内网电脑、专用群、通用区及隔离的测试仓。每次登记前乙的父目录均未关联共享编号。		1248	团队配对、重连与访问等级；项目纳入与本机克隆	Orca 记录 Git 远端。Monica 让本机清单和通用区按同样的规则认出多仓项目。
M231	计划与协作	本机资料超限后旧版本仍可读	在隔离资料仓连续归档不同版本，单文件均合法，累计超过 16 MiB 前记录主分支提交。再次归档后独立读回提交和旧版。		桌面		1248	版本材料与协作	Orca 可以查看 Git 历史文件。Monica 自管的项目资料仓另有整树读取上限，拒绝超限归档后仍要能打开旧版。
M237	智能体与历史	聊天图片预览返回原会话	在本机聊天输入草稿并粘贴图片，点缩略图预览，分别点击「关闭预览」和按 Esc，核对原会话、文字及图片。		桌面		db65f4f4284	聊天图片预览返回原会话	Orca v1.4.310 在预览右上角显示与 Windows 窗口关闭按钮相似的 ×。
M234	智能体与历史	Claude 外部网关会话可以继续发送	在 Claude 聊天或已结束的执行会话中追加消息，再换一个可用模型发送。		Windows，Claude CLI 和已配置的外部网关		1314	Claude 外部网关继续发送	Orca 在 Claude 切换模型时可用一令牌请求探测。Monica 在外部网关避免重复校验，单独处理网关拒绝过小探测的情况，不改变发送出口。
M232	任务与开工	补加成员仓不重置手动筛选	从版本任务进入 A、B，手动只选未独立登记的 B。不打开详情直接从列表开工，确认添加 B 后返回任务页。		桌面 / 内网	待恢复	1248	任务页项目筛选；任务来源、详情与工作区开工	Orca 按仓库编号维护任务选择。Monica 把父目录成员补加为独立仓时，还需将用户手选的成员对应到正式仓库编号。
M024	项目接入与项目墙	首次添加留在项目墙，常规添加进入工作区	从空墙添加第一个本机 Git 仓，再添加普通文件夹并加入团队仓库，核对各自类型与主机，分别点项目名和主机或成员继续工作。		空项目墙、本机测试仓和普通文件夹、已授权团队仓。		8c4cccd2ba9 90952d9bee1 5921f8684ae 229166f4d67	项目纳入与本机克隆	Orca 提供添加入口。Monica 把项目按类型和主机放上项目墙，首次添加后留在墙上。
M141	项目接入与项目墙	只移除所选主机的项目登记	在两台电脑登记同名测试项目并移除一端，随后从侧栏打开确认，在确认前替换该登记，最后从两端独立读回。		两台授权测试电脑均登记同名项目，记录各自目录和登记身份。		5921f8684ae e6ebf32872d d1e2c3574fb	移除项目与宿主身份	Orca 提供移除入口。Monica 在确认时核对所选主机和项目登记，防止同名或过期确认误移除。
M025	项目接入与项目墙	从链接或墙卡克隆到本机	对照新建项目，从 URL 与远端墙卡分别克隆到本机。覆盖 M003 新预设、D:/builders-workbench/workspaces、~/orca/workspaces、E:/team/workspaces、E:/code 和本机覆盖。分别测试清空和修改后克隆。		独立新旧安装配置、可写测试盘及配对远端仓库。		075d9dcac2d db4445f7c70 cf271d90972 dd939786156	项目纳入与本机克隆	Orca 提供克隆与目录选择。Monica 让链接和远端墙卡都能克隆到本机，并区分两端来源。 两个本机克隆入口复用新建项目推荐。
M026	项目接入与项目墙	克隆到 100% 后的两段提示	从 Monica 克隆可观察到收尾阶段的仓库，依次观察 Git 到 100%、导入提示与窗口关闭。		本机隔离仓，能观察最终检出、Git 退出和项目就绪的先后。		3ce1c405047 c05af03d869	项目纳入与本机克隆	Orca 显示 Git 进度。Monica 在本机进度到 100% 后区分 Git 收尾和项目导入。
M027	项目接入与项目墙	从 SSH 地址打开 CodeHub 网页	打开带 CodeHub SSH 网关远端的墙卡，点击代码仓入口，并核对信息、克隆和设置入口。		已授权的 CodeHub 内网测试仓，SSH 网关与网页域名不同。		e9560ba56d8 339a86c5626	项目墙与名片	Orca 可登记 Git 远端并打开仓库设置。Monica 在墙卡上把 CodeHub 克隆网关换成对应网页主机，保留原仓库路径。
M028	项目接入与项目墙	按项目来源查看名片	展开两台主机上内容不同的同仓名片，编辑后切换来源，再分别试未配置和读取失败。		双机配对，同仓不同内容，另备未配置和读取失败的来源。		8c4cccd2ba9 841bcdc8e1b b3dd97937a6 635a6dfb74f 229166f4d67 cb5808167bd	项目墙与名片	Orca 可从不同主机打开仓库。Monica 按所选主机的主检出读取项目名片，分开保存同仓不同来源的草稿。
M159	项目接入与项目墙	保存名片或提交评审	分别修改无远端仓库和需评审仓库的名片，再试没有访问权限或已不存在的仓库。		无远端和需评审的专用仓，获准创建测试评审。		8c4cccd2ba9 841bcdc8e1b cb5808167bd 46ad28197e0	项目墙与名片	Orca 支持仓库文件编辑和评审。Monica 在名片保存时先确认远端状态，再选择本地写入或提交评审，探测失败时保护原文。
M029	项目接入与项目墙	从组卡加仓、移组和筛选	从组卡登记仓库，跨组移动时先取消再确认，随后分别点组卡和成员。		两个可编辑的测试项目组及可移动的现有仓。		737cf6459dc 020fb6979c9	项目墙与名片	Orca 管理项目分组。Monica 在墙上提供加仓和移组入口，并让组卡和成员按不同范围筛选工作区。
M030	项目接入与项目墙	返回项目墙后刷新版本读数	展开同仓的两个宿主来源，选择成员进入总览再返回，刷新并对照各版本的读数。		两机同仓，准备不同版本的已知读数、缺失读数和有无发布日期的资料。		3a83941681e 0763ff8f21c 5c023dfe063 06a836d784d ece1d72698d 229166f4d67	项目墙与名片	Orca 可按主机查看项目和工作区。Monica 在墙卡汇总版本读数，往返总览记住所选主机，刷新期间保留已有信息。
M031	项目接入与项目墙	主动更新计划与验收材料	用主干和发布跟踪分支分离的仓库分别进入计划与验收，观察进入时行为，主动更新，再以本地改动制造冲突。		主干与发布分支各有独立跟踪目标的可恢复测试仓。		ef22fe18808 092c730cf96	fork 项目向主仓评审	Orca 可以更新 Git 工作树。Monica 将查看计划和验收与取回代码分开，主动更新时按各流程分支的跟踪关系获取材料。
M032	总览与里程碑	总览先显示已读到的排期和指标	用主干和项目材料工作树排期不同、含慢指标的项目，调窄再拉宽项目墙和总览，展开再收起名片。		桌面项目材料工作树和主干排期不同，延迟一个指标和工作树读取。		e48ea2885a8 8c4cccd2ba9 e124535f256 cfbc1a4c944 635a6dfb74f	项目总览与里程碑	Orca 提供项目窗口和标题栏。Monica 在窗口下展示项目墙和总览，先显示可用排期和已计算指标，再补齐较慢的资料。
M033	总览与里程碑	先排日期，再从侧栏新建同名版本	在「规划里程碑」的空周填版本名，拖动后撤销，定位今天和指定日期。评审合入并更新主检出后，从侧栏新建同名版本，再改预排日期。		可提审并获准合入的隔离测试仓，有空周和可识别的正式周期。		ddf06c45486 5e99a41969b e7f8772fe13 375947e521f c052c154117	项目总览与里程碑	Orca 可以创建分支和工作树。Monica 支持不建计划先排期，正式建版时沿用同名预排的日期和版本标识。
M163	总览与里程碑	跨版本调整构建和多轮维护	在「规划里程碑」给特性添加两轮维护，把构建末端拖到下一版与维护重叠，撤销后再删一轮维护并撤销。		两个版本、多个特性，准备一轮冲突和一轮不冲突的维护。		e7f8772fe13 375947e521f 5e99a41969b	项目总览与里程碑	Orca 通过项目和工作树组织开发工作。Monica 在里程碑中按特性跨版本编排构建和多轮维护，只顺延冲突项。
M034	总览与里程碑	合入旧评审，保留后改的排期	在「规划里程碑」改关键里程碑日期，输入时和打开核对面板时分别等后台刷新、切回窗口。项目材料工作树另有改动时提审，再改日期。合入旧评审后，在页头和里程碑各点「更新代码」。		获准提审与合入的测试仓，材料工作树另有无关改动。		af335e3dd19 c052c154117 5c56db6239d 3a27d0966b6	项目总览与里程碑	Orca 可提交变更并更新工作树。Monica 将里程碑单独送审，合入旧评审或后台刷新时保留后来编辑的排期。
M035	总览与里程碑	对照里程碑与版本总览里的正式结果	选已合入验收记录的版本，在里程碑勾选「显示实际」并对照版本总览。另在「设置 → 实验性功能 → 按项目设置 → 版本总览统计」为本机项目开启 AI 生产力统计，让有效报告只出现在 CodeHub 讨论第 2 页，依次测首次缺页、成功、刷新缺页。		有正式验收记录和预排版本的本机项目，CodeHub 两页讨论和可控缺页。		336f0ffd148 3e552924af7 e7f8772fe13	项目总览与里程碑；版本总览与项目级指标	Orca 可查看代码评审和讨论。Monica 从正式计划和验收记录生成里程碑与版本总览的实际结果，另为生产力统计核对多页评审报告。
M036	工作区与版本侧栏	在独立栏或工作区列表底部找回 Monica 导航	首次启动或升级后，在设置的实验性选项中切换应用栏。查看各窗口、打开全局页、收放侧栏、使用前进和返回，重启核对选择。		桌面新旧测试配置、带固定工作区与版本的长名称项目、Bot 和可打开的独立窗口。项目设置对照 v1.5.1，保持窗口宽度和缩放一致。		356 523 597 785 888 904 703 1203 1277 1276	全局能力与项目侧栏分区；版本侧栏、固定工作区与绑定	Orca 提供应用栏和工作区列表，旧档缺失的开关补关闭。Monica 首次升级开启左侧导航和活动中心，在两种布局中加入项目和版本入口。
M037	工作区与版本侧栏	列表为空时也能打开工作区选项	按项目分组，筛选到没有匹配工作区，移开鼠标，打开工作区选项，改为无分组再清除筛选。再按状态和评审分组，用键盘进入选项，恢复后切换排序、卡片样式和主机范围。		桌面工作区列表		779 7733879886d	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 已在顶栏提供工作区选项，通常悬停后出现。Monica 将它保持可见。
M142	工作区与版本侧栏	悬停或用键盘找版本栏的帮助和新建按钮	移入再移出工作区侧栏，用 Tab 聚焦版本标题并折叠展开，再分别用 Tab 聚焦并激活「版本工作区帮助」和「新建版本」后移开鼠标。		桌面侧栏，有鼠标键盘和无悬停能力的测试环境。		df26a072fbf	版本侧栏、固定工作区与绑定	Orca 侧栏提供悬停时显示操作的区域。Monica 在版本标题增加帮助和新建，并在键盘聚焦、引导及新建期间保持可操作。
M038	工作区与版本侧栏	按项目和主机筛选固定项、普通工作区与活动	从工作区选项与活动分别筛选项目、切换主机，再清除筛选。焦点移出输入框，按 Ctrl 或 ⌘ 加数字切换工作区。		本机两个项目各有普通和已固定工作树。归并和主机范围另需两台有同仓项目及活动的已授权主机，文件夹含同组与无关项。		625 996 1041 351 1096 1119	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 用仓库记录筛选。Monica 按项目合并各主机可见来源，工作区和活动共用项目选项。
M205	工作区与版本侧栏	选择项目层级样式	按项目分组，打开设置的外观页选择「强调」，查看项目和工作区，再切到其他分组并恢复默认。		桌面主窗口		1171 1201	工作区列表的主机分组与行展示；侧栏显示偏好	Orca 提供侧栏分组与卡片样式，Monica 另加按项目分组时的层级样式开关。
M039	工作区与版本侧栏	卡片标题只出现一次，悬停即可固定、睡眠或删除	切换默认卡片的分支显示，悬停或聚焦普通树和主树，对照右键菜单试固定、睡眠和删除，并检查改名中、删除中和主机不可达的卡片。		桌面		656 921 1151	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 默认卡片用修饰键切换快捷删除，Monica 直接提供删除操作并保留原生限制。
M040	工作区与版本侧栏	用「显示当前项」找回固定或折叠的工作区	选中绑定版本的工作树，折叠它所在的分组，点「显示当前项」。再分别试固定工作树和隐藏版本目录。分别开关应用栏和收起列表。让项目筛选排除当前工作区，再取消和确认调整。		桌面主窗口		777 1041 1147 1151 1203	版本侧栏、固定工作区与绑定	Orca 支持查找当前工作区和调整筛选，Monica 补齐版本目录和已固定区的定位。
M041	工作区与版本侧栏	按主机分组、隐藏版本目录，再从独立项目窗查看	打开工作区选项，按状态分组，切换合并显示多个主机。关闭显示版本目录，重启并在新窗口打开项目。回到主窗口，允许显示当前项并重启。		本机临时项目含已固定和未固定版本工作树。按主机分组需两台已授权主机及状态相同的工作区。		1037 1147 1151	工作区列表的主机分组与行展示；侧栏显示偏好	Orca 按主机分段并限制项目窗口范围。Monica 可跨主机合组，主窗版本目录开关不限制独立项目窗内的工作树。
M042	工作区与版本侧栏	切到第四版时露出版本标题，主动定位时展开到工作树	在有四个版本的项目中展开更多，折叠第四版并收起更多。从另一版切到第四版的固定树，再选第四版未固定的树，折叠后连续两次用「显示当前项」找回它。		本机项目，第四版已有合入计划，版本目录开启。		599 1151 777 319aa5dc16e	版本侧栏、固定工作区与绑定	Orca 定位工作区行，Monica 还需区分所属版本标题和版本中的具体工作树。
M043	工作区与版本侧栏	未合入计划排在前，改旧计划不打乱已合入顺序	选一个未合入和已合入计划各有两版以上、另有时间或状态未知的项目，记下顺序，重新编辑较早合入的计划后刷新。		本机测试仓，准备多棵同版计划树和部分缺失时间的记录。		0ce285b086b 23ed23bf8ba 582c3cc7ceb	版本侧栏、固定工作区与绑定	Orca 的工作树排序不代表版本顺序，Monica 另查计划是否合入以及新增时间。
M044	工作区与版本侧栏	绑定、改绑和解除工作树，议题写回失败不留新绑定	右键工作树绑定版本，从版本目录改绑到另一版，再解除。分别试流程分支、已关联议题和普通树。对关联议题更改归属，查看议题和工作区。		绑定和解除用本机项目。议题读写用获授权的 GitHub 或 CodeHub 测试仓和只读对照账号。		389 441 809	版本侧栏、固定工作区与绑定；任务来源、详情与工作区开工	Orca 提供工作树及右键菜单，Monica 记录版本归属并按读回的议题写计划标签和标题。
M233	工作区与版本侧栏	只关闭同组右侧标签	分屏后右键中间的标签，选择「关闭右侧标签」，先取消再确认，最后查看最右标签的菜单。		桌面		1307	终端与工作区的分栏布局	Orca 已有按方向选择标签和批量确认，Monica 增加右键入口。
M045	工作区与版本侧栏	折叠版本栏后新建版本，重进计划和验收	折叠版本栏，点「＋」核对项目并创建版本。分别进入计划和验收，切走再回来，查看业务板和终端，使用分屏与历史。		本机两个独立项目，允许建立临时工作树。历史恢复需已有可恢复的原生会话。		275 437 996 389 441	版本侧栏、固定工作区与绑定；终端与工作区的分栏布局	Monica 根据项目筛选创建两个流程工作区，进入后沿用 Orca 原生终端和会话。
M160	工作区与版本侧栏	同名版本下打开工作树和任务不串项目	同时筛选两个有同名版本的独立项目，依次展开版本，进入各自绑定的工作树，查看版本任务，再从任务切回工作区。		本机两个独立项目。同名版本各有不同的绑定树和议题，任务核对需要可读的测试仓。		455 996 389	版本侧栏、固定工作区与绑定；终端与工作区的分栏布局	Orca 提供项目筛选和工作区切换，Monica 将项目身份带入版本目录和任务范围。
M046	工作区与版本侧栏	旧工作树保留资料，未绑定草稿不自动接管	从普通列表打开未绑定的旧计划树，核对文件、会话和自动化配置，再从版本总览查看已有合入记录的版本。		旧的未绑定计划树有文件、会话和定时配置，主干另有已合入计划和验收。		434354cd9f4	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿	Orca 管理原工作树和会话，Monica 按绑定和已合入材料决定业务板能读什么。
M047	工作区与版本侧栏	同版草稿选哪台主机，就在哪台读写	点「计划」切换两台主机上标记不同的同版草稿并保存，再在缺流程树的版本确认来源后点「初始化工作区」，核对两端文件和工作树，再分别用首选端缺该版和首选端断开的样本刷新。		已配对双机，同仓同版的草稿各有区分标记，另备缺少流程树的版本。		434354cd9f4 0763ff8f21c	版本侧栏、固定工作区与绑定；团队配对、重连与访问等级	Orca 提供不同主机的仓库访问，Monica 为版本选择具体的读写来源。
M048	工作区与版本侧栏	找回远端计划或验收分支，来源不明时停止	从版本行点击「初始化工作区」，检查计划和验收的目录、绑定与提交。再试两个远端同名、一个远端不可读，以及已绑定树改分支名后补齐另一棵缺失的树。		临时 Git 项目，本地没有目标分支或远端跟踪记录。可用本机临时仓库模拟多个 Git 远端。		547 730 298 389	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿	Orca 提供工作树创建，Monica 在创建前核对真实绑定与同名远端分支。
M161	工作区与版本侧栏	已打开的计划发现本机工作树被删除	保持原计划板可见，从另一原生客户端删除同一本机运行时的测试工作树，等同一板面对原树自动读取两轮后查看诊断，再用同一轮询依次模拟缺失、成功、缺失。		隔离本机运行时、可删除的测试树和第二个原生客户端，另备可控轮询应答。		3ef53bd2b5b	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿	Orca 移除本机工作树后，Monica 的业务板还需区分持续缺失和短暂读取失败。
M049	计划与协作	同一份计划两处修改，冲突时由人选	让页面和会话从同一版计划读到相同内容，改同一目标，轮流先保存，分别尝试两种冲突处理并重开。		桌面		276 265 266 283	版本材料与协作	Orca 允许编辑器和会话处理同一工作树中的文件。Monica 另在计划保存时比对文件版本，冲突由人选择保留哪份。
M143	计划与协作	保存未结束时继续输入或切版	在计划页改目标，趁保存未结束再补一句，先等保存完成后重开，再重复操作并立即切版后切回。		桌面		420	版本计划与验收的会话草稿	Orca 能切换工作树和编辑文件。Monica 的计划页还要把未保存的目标输入留给原版本，避免较早返回的保存结果盖掉后续输入。
M050	计划与协作	重存旧计划保留额外字段，验收损坏不挡读计划	打开已绑定工作树、带额外字段的可编辑旧计划（格式 3），改目标后重开核对文件，再分别查看验收缺失、损坏和所引计划读不出的版本。		桌面		47b1339359d 270 295	版本材料与协作	Orca 可以直接打开工作树文件。Monica 按计划和验收各自的格式读取材料，重存旧计划保留额外字段，并单独报告验收读取错误。
M051	计划与协作	计划目标按版本保存，任务按目标归类	在计划页改 G1 并切版再切回，对照本版 G1、本版 G2 和别版 G1 的任务，再请助手改已确认的纪要。		桌面		399 272 276 277 441 771	版本材料与协作	Orca 能按条件查看议题。Monica 把版本标签和标题里的目标编号对应到计划板，按版本保存目标并保护已确认纪要。
M173	计划与协作	从本版计划回看固定的上版验收	让本版计划固定上版含旧轮次的验收 A，上版正式更新为 B 后从「验收回顾」点「打开验收屏」，再让本版计划指向无法读取的上版验收。		桌面		441 276 277 382 394	版本材料与协作	Orca 可以回看 Git 提交。Monica 从本版计划直接打开指定提交中的上版验收，原会议待办和遗留任务不会随最新版漂移。
M052	计划与协作	开始计划、开始验收和配置指标只预填草稿	更换目标主机的默认智能体，在尚未开始的计划和验收页分别点「开始计划」「开始验收」，到项目总览点「配置指标」，再试准备中途切换工作树。		桌面		521 505 270 279 288 433	版本计划与验收的会话草稿；版本匹配的 CLI 指南与 Skill 分发	Orca 提供原生智能体会话和输入框。Monica 从计划、验收和指标入口选好目标工作树与技能，只填入可编辑草稿，等人发送。
M053	计划与协作	计划助手核对 GitHub 任务后提交评审	在 GitHub 版本计划会话中让助手新增并改名目标，试关联归属不符的任务，纠正后授权归档并重开计划卡。		桌面		688 291 350 369	版本计划与验收的会话草稿；版本材料与协作	Orca 能查看 GitHub 任务和提交 PR。Monica 的计划助手还要保持目标编号稳定，归档前核对真实议题，再把本版计划提交评审。
M165	计划与协作	CodeHub 计划和验收各自打开对应评审	在本机 CodeHub 同仓项目授权助手归档计划，合入并固定计划后点验收卡「发起归档」并授权，重开两卡核对，再换无权账号等缓存过期后刷新。		内网		283 350 399	版本材料与协作	Orca 能打开代码评审。Monica 分别为计划和验收匹配 CodeHub 的合并请求，各自显示对应分支的评审状态。
M054	计划与协作	计划和验收分开批注，只清已发送的一屏	用 Alt+A 分别在计划和验收中批注，从验收 G2 的标准角标打开意见，按 Esc 后让验收批注发送失败一次，再恢复会话重发。		桌面		414 506 407 430	版本计划与验收的会话草稿	Orca 能在浏览器或编辑器中批注并发送意见。Monica 把批注位置细化到计划和验收的目标字段，发送成功只清空当前一屏。
M055	计划与协作	收起再展开会话，保留栏宽和输入	在未最大化的 Windows 窗口分别打开计划和验收，输入文字后拖分隔条，点「收起会话」「展开会话」，再用「切换侧边栏」恢复左栏、开关右栏并拖动标题栏。		Windows 未最大化窗口		348 513 1059	版本计划与验收的会话草稿；终端与工作区的分栏布局	Orca 能并排显示工作区内容并调整分栏。Monica 在计划和验收页收起会话时保留输入和栏宽，也保留顶部侧栏开关与窗口拖动区。
M056	计划与协作	里程碑提审只提交排期文件	在 bw/project 工作树留下三类无关改动，从项目总览点「规划里程碑」，调整已有版本排期并点「提交评审」，核对提交和工作树。		桌面		600 706	项目总览与里程碑	Orca 支持在工作树提交代码并发起评审。Monica 从里程碑排期页提审时只提交排期文件，原版本编号和其他文件状态不变。
M057	验收与发布	切换工作树后核对固定计划，回看历史验收纪要	在侧栏切到另一工作树再回原版「验收」看 Showcase，然后打开没有绑定工作树的历史版本「验收」查看纪要。		桌面		580 269 394 522 441	验收与发布	Orca 支持切换工作树、查看文件和提交。Monica 验收时固定计划依据，即使历史版本没有工作树，也能只读回看该版纪要。
M058	验收与发布	由人判定目标、确认和解锁验收纪要	在 Showcase 判定目标，让验收助手用材料命令改纪要和人工结论，点「标记人工确认」后试改并撤销确认，再让助手更换候选版本。		桌面		290 394 269 279 522 667	验收与发布	Orca 的智能体可在工作树编辑文件。Monica 明确保留人的目标判定与纪要确认权，助手只能整理允许修改的内容。
M174	验收与发布	任务关闭或状态未知时仍能看原备注	在 Showcase 展开目标，给两条未关闭任务写备注并标遗留，保留版本标签，保持本版任务列表可读，只让一条详情读取失败、另一条由人关闭后刷新。		桌面		633 394 420	验收与发布	Orca 能查看议题的当前状态。Monica 在验收页保留任务的交接备注，状态未知或已关闭时只读，也不再计作未关闭遗留。
M059	验收与发布	聚合并打开本版验收证据报告	固定候选后在「验收准备」点「聚合」并选会话，点「已生成」查看报告，再尝试登记缺失文件并移走原报告后重开。		桌面		532 584	验收与发布	Orca 能查看议题、评审和 HTML 文件。Monica 按目标汇集证据，在验收页登记并打开本版最近的报告，缺证据时留待核对。
M060	验收与发布	从验收页启动出包，下载平台最新制品	在 GitHub 非默认验收分支和已接入的内网 CodeHub 项目分别进「验收准备」，选流水线点「出包」，核对构建记录后点「下载」并选目录。		桌面 / 内网。限专用项目，CodeHub 需已接入项目的流水线和浏览器制品访问权限。		360 366	验收与发布；GitHub、CodeHub 与内部集成凭据	Orca 能在终端执行项目构建命令。Monica 在验收页直接提供 GitHub 和指定 CloudDragon 项目的出包与下载入口，分别核对运行和最新制品。
M061	验收与发布	打开原仓归档评审，核对版本发布状态	在「归档 PR 及发版本」点旧记录中仅写 owner/repo 的归档编号，核对原仓和编号，再对照四种发布状态并打开已发布的链接。		桌面		468 770	验收与发布；评审讨论与来源宿主	Orca 能在仓库里查看 PR。Monica 让验收记录指回原仓评审，再按记录的标签单独查询发布页和资产状态。
M062	验收与发布	向验收助手请求发布，授权后核对发布结果	在允许试发的项目进入验收页，点「发布」并选验收会话，核对预检后明确授权，再打开发布页、下载资产并重开验收。		发布环境		468 378 394	验收与发布；桌面构建、包身份与签名	Orca 能让智能体执行项目命令。Monica 的验收会话先对照候选包和发布提交、说明遗留风险，取得授权后再发布并独立读回。
M063	指标与版本总览	配置项目指标，给本版目标设承诺	在项目总览记分牌和计划的「本版目标」分别点「配置指标」，再回到可编辑的计划添加两项指标承诺、填写目标值，移除一项并保存后重开计划。另试不支持历史回溯的脚本。		桌面。已有两项可用指标和历史归档，另备不支持历史回溯的脚本。		278 521 657 1080 268 292 377 533	版本总览与项目级指标	Orca 可在工作树中配置脚本和发起会话。Monica 从总览或计划进入项目共用的指标配置，单独为每版目标记录指标承诺。
M144	指标与版本总览	在计分表比较近 13 周的指标	首次打开有多个特性的项目总览，在记分牌上悬停两个带样本和来源的周格，再看一个空周。		桌面		1087 1080	版本总览与项目级指标	Orca 可查看仓库内的指标文件。Monica 把项目的滞后与引领指标放进同一张十三周计分表，逐周对照目标、样本和来源。
M164	指标与版本总览	记分牌优先对照本版计划的目标值	在项目总览打开本版有指标承诺的特性，对照计划与项目默认值不同的那一项，再看未承诺和没有读数的指标。		桌面		1087 411	版本总览与项目级指标	Orca 能查看项目文件里的目标和读数。Monica 在记分牌优先采用本版计划的承诺，缺少可比目标时不判断达标。
M064	指标与版本总览	分清指标还在读、没有样本和采集失败	首次打开有慢指标、无样本指标和采集失败指标的项目总览，在记分牌展开失败详情，再点记分牌的「刷新」。		首次读取用没有缓存的项目。分别准备响应慢、成功返回空历史和采集脚本报错的指标。		900 294 295	版本总览与项目级指标	Orca 可在终端运行脚本并查看输出。Monica 在项目记分牌区分正在读、无样本和采集失败，支持查看原因与重试。
M065	指标与版本总览	计划和验收 PR 从创建到合入用了多久	打开本仓项目总览的「Monica PR 交付效率」，刷新记分牌，悬停「PR 合入周期（P50）」有跨周合入的周点，与 GitHub 记录对照。		桌面。本仓 GitHub 已知合入记录，选最近 500 条覆盖的完整周，按项目时区核算。		2e17f5e560f 277 292 645 1087	版本总览与项目级指标	Orca 能查看单个 GitHub PR 的状态。Monica 在本项目筛出计划和验收 PR，按合入周计算创建到合入的中位耗时与样本数。
M066	指标与版本总览	在项目墙和版本总览查看计划与验收进度	在项目墙悬停计划和验收状态，再分别点这两个状态进入同一版本的总览，对照尚未提交归档评审和已有归档评审的两份材料。		桌面		660 352 474 663	版本总览与项目级指标	Orca 可查看工作树文件和单个评审状态。Monica 在项目墙及版本总览同时展示材料阶段与归档评审进度，保留两者各自的读取结果。
M067	指标与版本总览	跨主机核对版本任务，按项目开关统计	在两台主机各打开一个同名但不同仓的项目，从版本总览点「目标任务」和「查看版本任务」核对同号任务，再在同一客户端的「设置 → 实验性 → 版本总览统计」切换两个项目，只给一个开启统计。移出一条任务的本版标签并刷新，再试单一来源失效。		双机。全新设置，另备两项名称可区分的项目。		666 573 633	版本总览与项目级指标；任务来源、详情与工作区开工	Orca 支持跨主机选择仓库和查看任务。Monica 的版本总览按目标汇总任务，并允许按项目独立开启过程和生产力统计。
M196	指标与版本总览	点指标名称看所属特性的两张趋势图	在多特性项目的「计分表」点一个滞后指标名称，返回「计分表」再点其下的引领指标名称，最后切到另一个特性页签。		桌面		1087 1080	版本总览与项目级指标	Orca 能打开项目中的报告文件。Monica 在计分表里点指标名就能进入所属特性，对照结果和引领指标的趋势。
M068	任务与开工	项目、全局和版本各看哪些任务	从项目墙、全局任务和版本目标分别进入任务页，在版本里改筛选后回全局，再从设置的任务页去集成。		桌面		913 896 267 356	任务来源与集成设置；任务页项目筛选	Orca 任务页可选择仓库和任务来源。Monica 按项目归并同仓来源，支持从项目墙和版本目标带筛选进入，版本筛选不改全局偏好。
M069	任务与开工	补装 CodeHub 工具或登录 GitHub 后刷新任务	在 Windows 打开未装工具的 CodeHub 项目，按集成提示安装后回任务页刷新，再用未登录的 GitHub 项目重复登录恢复流程。		Windows / 内网		346 1109 960 357 878 353	Windows GitHub 任务身份；任务来源与集成设置	Orca 会检查 GitHub 工具和登录状态。Monica 增加 CodeHub 安装提示和 Windows 脚本识别，补装或重新登录后可在原页刷新恢复。
M070	任务与开工	重进项目后恢复 CodeHub 任务	从项目墙的 CodeHub 项目打开任务，返回项目墙再进一次，并重启后重复进入。		桌面		9d4d8a2 357	任务来源与集成设置	Orca 会恢复任务来源和仓库选择。Monica 还按实际远端身份识别 CodeHub，重新进入项目时不被记住的 GitHub 来源覆盖。
M071	任务与开工	队友项目用本机账号读任务	进入队友的 CodeHub 项目，打开一个与本机仓同号的议题，再切回该项目的工作区打开终端。		双机		642 878 143f433	任务来源、详情与工作区开工；团队配对、重连与访问等级	Orca 可连接队友主机并使用其工作区。Monica 固定用查看者本机的 CodeHub 账号查队友项目的任务，终端仍在队友主机运行。
M072	任务与开工	跨平台搜任务，部分项目失败仍能看结果	混选两平台项目，清除平台专属筛选，在第一页分别搜议题和评审，轮流让一边读取失败再恢复刷新。		桌面 / 内网		1105 a3a7bb3425 449 464	任务来源、详情与工作区开工	Orca 能跨仓搜索 GitHub 任务。Monica 在同页合列 CodeHub 结果，按项目报告部分失败并保留可用结果。
M073	任务与开工	CodeHub 标签筛选和议题编辑	在任务页切换两个 CodeHub 仓库并按标签筛选议题和评审，再改一个议题的负责人和状态后重开详情。		内网		472 566 517 985 280 267 442 353	任务来源、详情与工作区开工	Orca 提供任务筛选和议题编辑界面。Monica 接入 CodeHub 的仓库标签、单选负责人和状态写回，保持议题和评审操作列对齐。
M074	任务与开工	Windows 长议题和长评论能完整读回	在 Windows 任务页向两平台测试仓新建长议题，给议题和已有评审加长评论，再选原因关闭 CodeHub 议题并重开详情。另验两平台新建评审的超长正文并单记结果。GitHub 长议题和评论作对照。		Windows / 内网		1011 726	CodeHub 任务和评审	Orca 支持在 Windows 提交 GitHub 长议题和评论。Monica 让 CodeHub 长正文、评论和关闭说明也能避开命令行长度限制。
M075	任务与开工	版本任务归属与关闭计数	在版本计划查看目标任务与未分类项，从目标打开任务页并关闭一个测试议题，然后刷新并对照项目墙。		桌面		633 373	任务来源、详情与工作区开工	Orca 能查看并关闭真实议题。Monica 还按版本标签和目标段整理任务，从议题状态推导项目墙完成数，保留人工目标判断。
M076	任务与开工	终端里按住 Alt 点链接，直接看任务详情	将「文件与 URL 链接点击」的单击设为「显示操作」，在主窗口终端先单击，再按住 Alt（Mac 用 Option）单击 GitHub 议题、CodeHub 合并请求和普通网址。		桌面 / 内网		936 701 883	终端链接菜单与任务入口	Orca 可以从终端打开网址。Monica 增加任务菜单项和 Alt 或 Option 单击直达任务详情，普通网址仍照原方式处理。
M171	任务与开工	聊天里点议题或评审链接，选看任务详情或网页	将链接单击设为「显示操作」，在主窗口的智能体聊天中点带评论定位的议题或评审链接，分别选「在任务中打开」和系统浏览器，再试同站未接入的仓库和加载中切走聊天。		桌面 / 内网		701 883	终端链接菜单与任务入口	Orca 可从聊天打开网页。Monica 还能在主窗口直接查看已接入仓库的议题和评审，选浏览器时保留原评论定位。
M145	任务与开工	终端文件在同组新标签打开	将终端单击行为设为显示操作，单击本地文件路径，选择「在新标签页中打开」。		桌面		928 936	终端链接菜单与任务入口	Orca 已能在终端同组打开文件，Monica 补齐文件菜单行的图标。
M077	任务与开工	从议题开工时保留任务与工作区标题	清空议题命令，在 GitHub 和 CodeHub 各做两次。① 从未绑定、标题为纯中文的编号议题详情启动工作区，保留名称与分支默认值。② 从同样条件的议题详情启动，手填工作区名 issue-编号（替换为该议题编号），分支留空。每次核对侧栏标题、分支短名、关联议题和终端。		桌面 / 内网		455 907 0934138e0df 724 288 740	任务来源、详情与工作区开工	Orca 支持从 GitHub 议题开工。Monica 补上 CodeHub，将工作区标题与分支短名分开，未配置命令时不向终端自动发送议题文本。
M172	任务与开工	新建工作区时搜索并关联 CodeHub 议题	点「新建工作区」，选 CodeHub 仓库和 CodeHub 来源，搜索并选中该仓议题，改名创建后重新打开关联项。		内网		740 907	任务来源、详情与工作区开工	Orca 的新建工作区表单可关联原生任务。Monica 也让用户搜索所选 CodeHub 仓库的议题，创建后仍保留关联和手填名称。
M166	任务与开工	从版本任务打开已有工作区或新开工	从版本目标打开任务列表，对计划里有一个、多个和没有匹配工作区的议题分别点行内工作区操作，再试其他版本或仓库的同号关联。		桌面		389	任务来源、详情与工作区开工	Orca 可从议题找到关联工作区。Monica 从版本任务进入时再核对仓库和版本，多项供选择，没有匹配时预填开工。
M146	任务与开工	给已有工作区补关联 CodeHub 议题	在已有 CodeHub 工作区配置的「关联工作」中搜索本仓议题，保存后重开，再试跨仓链接和仓库身份未加载时的关联。另粘贴本仓完整议题链接。		内网		861	任务来源、详情与工作区开工	Orca 允许编辑已有工作区的关联任务。Monica 增加 CodeHub 议题搜索和本仓校验，防止把另一仓的同号议题关联进来。
M078	评审与通知	从工作树发送评审并打开对应请求	分别右键带有开放、草稿、已关闭、已合入或状态未知 PR 的工作树，核对首次和重复打开的菜单与弹窗。另试开放的 CodeHub MR，实际邀请同事并从通知打开。		桌面，跨机投递另需配对主机和可访问的仓库		e3d4452 979 6b3fa14 ae65410	工作树发送评审；评审讨论与来源宿主	Orca 已在工作树卡片展示关联的 PR 和状态。Monica 的发送评审菜单沿用这份结果。
M178	评审与通知	不先连接也能选评审主机	用没有历史名单的工作树评审和本机 HTML 原型，分别点「发送评审」和「邀请评审」，搜索并多选两台已配对但未连接的收件主机，试清空和取消。		三台已配对的专用测试主机，重发换人时另备一台；测试代码评审和本机 HTML 原型。		1098	工作树发送评审；团队配对、重连与访问等级	Orca 会保存已配对主机。Monica 的代码及原型邀请可从这些主机中直接选收件人，无需预先建立工作区连接。
M179	评审与通知	逐台核对代码和原型邀请是否送达	让发件主机保持断开偏好，从工作树和本机 HTML 各邀请两台收件主机，分别试两台、一台和零台在线，再重启收件端核对通知。		三台已配对的专用测试主机，重发换人时另备一台；测试代码评审和本机 HTML 原型。		1098	工作树发送评审；团队配对、重连与访问等级	Orca 能通过配对连接访问主机。Monica 还可单次投递评审邀请，逐台确认入箱，保留原有连接偏好和邀请轮次。
M180	评审与通知	按上次名单重发并换掉失效主机	先向两台主机发出邀请，再添加第三台并移除或重配一台旧主机后打开重发；另让原型首次全失败，再换收件主机重试。		三台已配对的专用测试主机，重发换人时另备一台；测试代码评审和本机 HTML 原型。		1098	工作树发送评审；团队配对、重连与访问等级	Orca 能识别配对主机。Monica 重发评审邀请时核对上次收件名单和配对身份，阻止失效主机被同名新机替代。
M079	评审与通知	从个人仓向团队主仓提评审	在本机项目设置选团队主仓和可写的个人派生仓，分别提普通 GitHub PR 和名片或里程碑评审，再点「更新代码」。另在同仓比较 Feature 和 feature，再试完全同名。		桌面		919 1151	fork 项目向主仓评审	Orca 支持推送分支并创建评审。Monica 允许将个人派生仓与团队评审仓分开配置，更新代码时也按这两个角色取回分支。
M080	评审与通知	查看 CodeHub 评审检查、文件和讨论	在任务页打开 CodeHub 合并请求，查看检查和文件，分别筛选用户和机器人讨论，回复后刷新，再用缺工单的测试请求试合入。		内网		409 478 881 390 442	评审讨论与来源宿主；CodeHub 任务和评审	Orca 提供 GitHub 的检查、差异和讨论界面。Monica 接入 CodeHub 合并请求，支持按作者类型查看和回复讨论，并解释工单门禁。
M081	评审与通知	删除待评审通知后还能收到新邀请	在「待我评审」删除一条通知，重启后请同事重邀，再刷新已合入、已关闭和暂时读不到状态的请求。		双机		723	评审讨论与来源宿主	Orca 能读取 PR 状态和讨论。Monica 另有跨主机的待我评审收件箱，收件人可移除旧提醒，保留发送记录和新邀请。
M082	评审与通知	只读同事提交原型批注，由持有人转给模型	邀请已连接的只读同事评审 HTML 原型，请对方从通知打开并向发起者提交一条批注，再由发起者转给模型。		双机		756 772	网页批注的滚动锚点与草稿边界；评审讨论与来源宿主	Orca 预览页面时可给元素写批注并发给智能体。Monica 允许只读同事把意见交回持有人，由持有人决定是否发送给自己的模型。
M083	评审与通知	远程原型重开后加载样式和图片	从评审通知打开引用其他目录样式、工作树根级文件和缺失图片目录的 HTML，关闭重开，再补回目录重试。		双机		902 1116	缺失目录入口文档的预览恢复	Orca 能预览工作树文档并管理资源目录授权。Monica 重开远程评审时按引用加载子目录资源，在读取工作树根级文件前单独确认。
M207	共享主机	向配对主机委派智能体	重启桌面后指定配对电脑发起任务，查看进度，停止后重试，对照两端任务记录。		两台同版测试桌面已授权配对，Monica 停用 Orca Cloud。远端装有可启动的测试智能体。		693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 的主机查找会等待云共享初始化。Monica 跳过云连接时登记空的共享主机表，让普通配对继续可用。
M208	共享主机	与配对主机上的智能体通信	双方互发消息并回复。甲只读连接乙并发起请求，乙批准后用原会话回传文件，分别撤销两种许可。		两台同版已配对的测试桌面，各有可用 Bot，乙可选配 WeLink 私聊。		693d89527c8 e958e9c81d2	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 在服务器请求客户端时使用接单待办，事项可向服务器上传附件。Monica 将待办用于只读直连，分别确认接单与外发，支持原会话回传和主人提醒。普通配对必须能在云共享停用时完成主机查找和回复。
M209	共享主机	从本机检测远端智能体和模型	从本机查询所选配对主机上的智能体和模型，再到目标机直接查询并对照。		两台同版测试桌面已授权配对，Monica 停用 Orca Cloud。两机的工具或模型配置可区分。		693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 的主机查找会等待云共享初始化。Monica 跳过云连接时登记空的共享主机表，让普通配对继续可用。
M210	共享主机	清理工作区前核对配对主机的子工作区	保持配对，分别在远端在线、断连时查看清理候选，不执行删除。		两台同版测试桌面已授权配对，Monica 停用 Orca Cloud。测试文件夹只含远端子工作区，另备真正的空文件夹作对照。		693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 的主机查找会等待云共享初始化。Monica 跳过云连接时登记空的共享主机表，让普通配对继续可用。
M211	共享主机	读写配对主机的 Markdown 标签页	打开目标主机的 Markdown 文档，编辑保存后在主机读回。再变更配对，尝试用旧标签的原授权保存。		两台同版测试桌面已授权配对，Monica 停用 Orca Cloud。使用支持远端 Markdown 标签页的客户端和可写测试文件。		693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 的主机查找会等待云共享初始化。Monica 跳过云连接时登记空的共享主机表，让普通配对继续可用。
M212	共享主机	重启后保留配对主机的历史会话	重启查看有效配对和历史，再移除测试配对并重启，复查布局、转发与云连接。		两台同版测试桌面已授权配对，Monica 停用 Orca Cloud。分别准备无旧云共享档案和有旧档案的专用配置，留下可区分的会话布局和转发。		693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接	Orca 将配对和云共享主机合并判断去留。Monica 跳过云服务，有旧档案时保留无法判定的记录。
M240	共享主机	打开远程浏览器时提醒登录风险	完全访问时连续新开两个远程浏览器页面，分别确认后切回第一页，再打开本机页面。		桌面		a8c0617d81	团队配对、重连与访问等级	两个远程新页均提醒密码和登录风险，切回和本机页不提示。
M084	共享主机	重启后复制原配对地址	打开设置里的「共享此电脑」，生成访问链接，重启后从原行复制。另试撤销、到期和团队长期链接首次连接。		复制和撤销用本机专用配置与测试剪贴板，系统密钥库可用。团队首次连接需两台获授权的内网电脑和专用 WeLink 群。完整链接只在内存中比对，截图和报告不得包含地址或令牌。即使中途失败，也要清空用过的测试剪贴板、回收测试授权并恢复改动的测试群目录。		381 772 1117 1321	团队配对、重连与访问等级	Orca 可生成、校验和撤销配对链接。Monica 还用系统密钥库保管可找回的原链接，并让已发布的团队长期链接在重启后能接收首次连接。
M085	共享主机	掉线后找回原主机，手动断开后保持断开	在 Windows 重开客户端，打开已配对的远程工作区。分别试断网恢复、重新配对、主动断开后重启，再手动连接。		两台获授权的测试电脑，客户端使用 Windows。核对错误主机另需独立测试主机身份。网页版另用隔离浏览器。		503 592 718	团队配对、重连与访问等级	Orca 已有断网恢复、重新配对校验和 Windows 原生文件权限处理。Monica 另外记住直连主机的手动断开选择，桌面重启或网页重载后继续生效。
M086	共享主机	只替换选中的团队	在项目墙进入「团队设置」，打开一个已绑定团队，改动内容但先不保存。点「修改团队」，选一个群后分别试取消、读取失败和确认修改。		内网测试账号已登录 WeLink，能读取对应群和群空间。需两个已绑定的测试群、可替换的同名候选群、专用失败样本，以及可验证的已有主机连接。		795 823 926 1119 86979394838	团队配对、重连与访问等级	Orca 提供主机连接。按 WeLink 群选择团队、保存多份本机绑定和替换指定团队由 Monica 提供。
M087	共享主机	旧稿不能覆盖别人刚保存的群目录	在两台电脑同时打开同一群的团队设置，分别保存不同成员的地址，再用同一成员的两份草稿修改同一地址，保存失败后点「重试」并重新打开。		两台获授权的内网测试机、专用 WeLink 群和 OneBox 群空间。冲突用同一成员的两个登录配置。限流和读回失败需可控的测试服务。		772 793 1119 445420ca758 c878e00f24c	团队配对、重连与访问等级	Orca 管理主机连接。Monica 把成员主机和项目登记写入 WeLink 群空间，保存前核对并合并最新目录，保存后再确认。
M088	共享主机	发现同事的主机，不自动连接	从左下角主机浮窗搜索、切群和重试，再从状态栏菜单刷新团队主机。分别核对目录变慢、更新成功、限流和登录失效时的名单与连接。		两组专用 WeLink 群，访客和同事的两台测试主机。另备旧版个人直连记录、同名对照、可单独中断读取的群。状态栏另备可延迟名片和模拟目录错误的隔离环境。		772 850 1033 752 1119 1308 1320 fe237b394d2 1316	团队配对、重连与访问等级	Orca 保存并连接远程主机。Monica 还从多个 WeLink 群发现设备、按来源筛选和刷新记录，不替用户发起连接。
M089	共享主机	在主机名旁看只读权限	首次进入只读工作区，缩窄窗口，切到旧主机再切回，重启后查看说明，请主人在线切换权限。		两台获授权的测试机，同一隔离配置可重启。另需能访问但不回报权限的旧主机版本。		862	远程工作区的持续只读	Orca 提供远程主机状态。Monica 在当前工作区核实权限后，在底部显示主机名、只读标识和说明。
M090	共享主机	群目录加载失败后恢复读取	从项目墙打开团队设置，断网后恢复读取。分别在查到成员后第 30 秒和第 61 秒重开同群，再用已登录的 W3 账号打开会话过期的群列表。		内网		c8362461170 3bfac7bd318 901 bcd5ad61ca9 eb724f10ead 1097 1119 c878e00f24c 78f7e85bf1f 06b3a2b65c2 1bf3ccc770c	团队配对、重连与访问等级	Orca 没有 WeLink 群目录。Monica 保留已绑定群，按账号复用成员名单，重新读取群空间目录。
M091	共享主机	查看团队成员，在线切换权限	持有人在共享此电脑里查看原有成员，给在线成员单独升权再降权，核对终端、可选主机和访问日志，分别撤销设备与链接。		使用获授权的测试主机及独立客户端。甲乙分别用不同的 WeLink 成员账号连接同一群，丙使用另一群的独立账号。		b6442465af3 397c4ee60e6 985cdcd7374 1117 1151 1218 32e20f2760a 87d26fb9c58	团队配对、重连与访问等级；远程工作区的持续只读	Orca 管理共享链接。Monica 在链接下按成员显示授权，实时控制访问级别，并在主机侧拒绝只读成员的敏感操作。
M092	共享主机	只读操作被拒时，在原处说明结果	先以完全访问打开同事的工作区，降为只读后发送消息、处理待办、提交已打开的创建表单，再观察后台刷新。		双机		397c4ee60e6	远程工作区的持续只读	Orca 返回远程操作错误。Monica 分辨主机只读拒绝，在主动操作处说明失败，保留可继续编辑的消息。
M204	共享主机	切回远程文件时能读到主机上的新内容	从远端终端经联接打开树内文件，切走十分钟以上，在主机改写后切回。另试其他工作树、树外文件和只读保存。		配对 Windows 测试主机，准备指回当前工作树的树外目录联接、另一工作树和真实树外文件，分别使用完全访问和只读授权。		c5ee7532747	团队配对、重连与访问等级	Orca 可临时授权绝对路径。Monica 核对实际路径后，允许当前工作树内可写的文件继续用工作树权限。
M193	共享主机	用群 ID 和群空间 ID 核对绑定	在项目墙打开「团队设置」，按群 ID 分别选两个同名群，核对详情并进入「修改团队」。		内网专用账号已绑定两个同名 WeLink 群，群号和群空间号均不同，两份目录可读。		1097 1119 7733879886d	团队配对、重连与访问等级	Orca 管理主机连接。Monica 在项目墙区分同名群，并把群和存放目录的群空间一起展示。
M194	共享主机	只读同伴只能列出团队类型的项目	同伴以只读权限连接，在「工作区选项 → 选择范围 → 项目」查看主机项目。主机先移除群登记，再改成个人项目，每次刷新核对。		两台获授权的测试电脑，主机有带不同图标的团队、个人和未设置类型的项目，可独立读回项目列表响应。		1096 1117 1119	远程工作区的持续只读	Orca 按连接权限提供项目列表。Monica 在主机端为团队只读连接另行筛选项目和图标，群目录只决定分区。
M093	工作树交接	把未推送的提交和本地改动一起复制到另一台机器	右击单棵工作树，选「复制到其他机器…」，选定同仓项目，按默认方式复制并启动。		有远端身份的 Git 工作树。实际传输用授权配对的可读来源和可写目标，使用无敏感内容的临时仓。		995 1007	跨主机复制并继续	Orca 有工作树菜单和会话交接，未提供从只读主机导出完整现场并在另一台主机建树的流程。
M094	工作树交接	只带走会话，从目标分支重新开始	在「复制并继续」里改选「仅交接会话」，选择来源会话、目标起始分支和智能体，交接并启动。		配对测试主机，同仓目标可建树且可启动授权智能体，来源有可读历史。		1007 1019 1117 1151	跨主机复制并继续	Orca 能在另一智能体继续会话，Monica 增加跨主机只传会话、从目标项目建树和中文交接。
M095	工作树交接	并行复制工作树，Bot 接管失败后原地重试	从不同工作树向同一项目发起复制，选择交给 Bot，遇到拒绝时从通知重试接管。		两台授权测试主机，同仓目标可写并有测试 Bot，可核对目标建树和会话历史。		1007 1018	跨主机复制并继续	Orca 有交给 Bot 和新会话入口，Monica 在复制时异步启动并隔离并发任务与接管重试。
M215	内置浏览器	Markdown 文件预览显示内嵌图片	打开 Markdown 文件预览，对照 Markdown 和 HTML 两种内嵌图片，再检查非图片数据和跳转链接。		本机工作树。准备 Base64 编码的 SVG、PNG、JPEG、GIF、WebP 或 AVIF 图片和普通链接。		1263	链接和文件预览的侧边标签页	Orca v1.4.310 的 Markdown 文件预览过滤内嵌数据。Monica 只为指定的 Base64 图片来源放行。
M096	内置浏览器	链接与 HTML 预览的展示位置	在「设置 → 浏览器 → 链接与预览展示方式」切换当前窗格和分屏，分别从编辑器预览、文件树右键、验收报告和状态栏常用链接打开。再用旧配置升级并重启。		桌面内置浏览器，准备本地 HTML、验收报告和项目常用链接。另备旧版开启、关闭分屏的配置。		674 681 917 1128 1198	链接和文件预览的侧边标签页	Orca 默认分屏，支持选择标签页或分屏。Monica 默认在当前窗格打开，并迁移旧开关。
M147	内置浏览器	按项目保存的状态栏常用链接	在状态栏右键启用常用链接，核对默认项，在两个项目分别增删改并重开。升级有旧列表的项目，再修改和重启。换到同仓另一工作树，清理临时工作树后再读回。另用损坏的副本和不可写环境检查提示。		隔离应用数据、两个测试项目和一棵可清理的临时工作树。一个本机项目保留旧链接文件，另一个没有。另备 W3 已登录与未登录配置。		681 11ef59ae17b	常用链接的状态栏入口	Orca 没有 Monica 的项目常用链接。Monica 从状态栏按项目管理，保存到应用数据，旧项目文件只作首次迁移来源。
M097	内置浏览器	聊天里的 HTML 和 Markdown 在哪打开	从聊天依次点击本地 HTML 与 Markdown，切换展示方式后重试。再在文件打开过程中切到另一工作树点击新文件。		桌面原生聊天，本地工作树，内置浏览器可用。准备同名但正文不同的文件。		1014 1128 1198	链接和文件预览的侧边标签页	Orca 按通用链接偏好打开 HTML，文件默认在旁边打开。Monica 聊天优先在应用内看 HTML，文件跟随展示设置。
M098	内置浏览器	站点图标随网页切换	在内置浏览器打开有图标的网页，刷新并打开协议、域名和端口都相同的链接，再访问会跳转到另一域名的链接。		内置浏览器，目标站延迟返回新图标		7a3b818e8cf b90c743851b	内置浏览器导航与刷新	沿用 Orca 的站点图标处理，让同一来源的网页切换保持图标，换来源时及时清掉旧图标。
M241	内置浏览器	本机 HTML 自动加载跨目录资源	打开引用上级目录样式和字体的本机 HTML，检查显示及跨目录 iframe。		桌面		0f3abe8c50	内置浏览器导航与刷新	Orca v1.4.310 限制页面目录，Monica 对匹配的本机静态资源自动放行。
M099	内置浏览器	F5 刷新当前网页	点一下内置网页正文，分别按 F5 和 Ctrl+R（Mac 用 Cmd+R）。再编辑地址，先不提交，按 F5。		桌面内置浏览器，默认快捷键，网页正文能区分刷新前后。		722 1104	内置浏览器导航与刷新	Orca 默认用 Ctrl+R（Mac 用 Cmd+R）。Monica 额外允许单按 F5 刷新网页。
M100	内置浏览器	内网站点证书确认	在内置浏览器访问签发机构未获信任的测试域名，核对证书后分别尝试临时继续与永久信任。重启后在设置的浏览器页面导入和撤销测试证书。		隔离本机配置和专用 HTTPS 服务。准备回环与普通测试域名、可替换证书和测试 CA。只使用测试证书，不改系统信任。		379 406 969 1247	HTTPS 站点证书确认	Orca v1.4.310 已支持回环地址的会话级继续。Monica 允许普通 HTTPS 域名确认，增加站点信任、证书导入和撤销。
M101	内置浏览器	首次引导和新标签页说明如何保持登录	在首次浏览器引导中查看「保持登录」。打开新标签页，悬停「导入浏览器数据」，再点开入口。		桌面新配置，显示登录引导和导入提示。只核对说明和入口，不要求登录或导入真实数据。		929	内置浏览器首次登录引导	Orca 首次提示介绍导入，新标签提示提供设置路径。Monica 补充直接登录和当前配置内保留登录的说明。
M102	网页批注	在地址栏一键开关网页批注	在设置的浏览器页切换「独立显示注释页面元素快捷按钮」，开关前后试用各工具，关闭后重启。		新建 Monica 和 Orca 桌面配置，准备宽窄两种网页窗和文档预览。		a4e729b88fc 43a4aa24892	网页批注的滚动锚点与草稿边界	Orca 默认合并批注、抓取和绘制。Monica 默认另显网页批注按钮，文档预览沿用原入口。
M103	网页批注	滚动时跟随目标，刷新后找回批注	在内层滚动区保存批注，滚出再滚回，另选元素输入文字并贴图，取消编辑后在同一批注模式下再点该元素，刷新原页再换文档。		桌面内置浏览器，准备有内层滚动区的网页和测试图片。		7a3b818e8cf ccd7b82a5e9	网页批注的滚动锚点与草稿边界	Orca 支持选取元素和贴图，Monica 让标记跟随网页内层滚动，并在同一网址刷新时保留已保存的批注。
M162	网页批注	核对会话收到的网页来源、选文和意见	在两个网页分别选文批注，用「发送到」发给同一测试会话，再由原型持有人转发已同步的同事批注，打开该会话逐条核对。		桌面测试会话，另有配对同事同步过的原型批注。		b6442465af3 7a3b818e8cf	网页批注的滚动锚点与草稿边界	Orca 从当前页发送批注，遇到多个来源时按页面分组。Monica 在远程原型评审中保留意见署名。
M148	网页批注	收起批注托盘后继续操作网页	先保存一条批注，再编辑另一条并选择意图，点击托盘标题收起，点一下原来被挡住的网页，再点击标题展开。		内置浏览器打开有可点击内容的测试网页。		32043a81044 7a3b818e8cf	网页批注的滚动锚点与草稿边界	Monica 曾为继续查看网页增加托盘折叠，当前 Orca 已支持同一操作。
M104	网页批注	把批注带到改进会话，等人发送	查看「发送到 → 新代理」名单，在批注浮窗点「交给助手」并在导入失败后原样重试，再分别试新提单和已有 Workbench 议题链接的「开始修复」。		桌面配置已启用的默认智能体，准备可启动与不可启动代理、测试议题和可恢复的导入失败。		9926122c73c 4d2719115d0 da1af6f1015 9a3047325dd	网页批注的滚动锚点与草稿边界；会话筛选与批注发送	Orca 可把批注发给会话。Monica 的浮窗用已启用的默认智能体准备改进草稿，只有「发送到 → 新代理」按能否启动筛选。
M105	发布与评审工件	发布机关机后仍能看，删除分享后旧链接失效	分享一份 HTML，关闭发布电脑后用另一台设备打开链接，再重启发布电脑，从设置的产物列表核对并删除原链接，换设备在新标签重开。		内网		691 682 987	自管产物分享与链接批注	Orca 可把工件发布到云端并记录分享链接。Monica 让 HTML 由自管服务托管，关机后仍能访问，发布者可在设置里撤回。
M167	发布与评审工件	在曾受阻的网段分别验证分享和用量上报	在曾受阻的网段分享测试页，并用已同意上报的账号产生一批用量，请同事打开页面并在统计端核对这批记录。		内网		987	自管产物分享与链接批注；Monica 使用上报与同意设置	Orca 的工件使用原有云端服务。Monica 的分享和已获同意的用量上报都经过自管网关，在曾受阻网段需分别确认两项送达。
M106	发布与评审工件	分享的页面带上样式、字体、图片和脚本	从本机和远程预览分别分享带相对样式、字体、图片、非模块脚本和外链的页面，在普通段落后放一张可读图片和一张无权读取的远程图片，换电脑打开。		内网		794 851 866 1116 3979242	自管产物分享与链接批注	Orca 能从预览发布 HTML。Monica 自管分享还会内嵌相对路径依赖，远程资源受当前预览授权限制，外链仍从原站读取。
M168	发布与评审工件	图片打包后超过上限时明确提示	从 HTML 预览先分享含小图的页面，再换成打包后超限的多张图片，另在上传上限更低的测试服务重试。		内网		851	自管产物分享与链接批注	Orca 可以发布工件并提示上传失败。Monica 按图片嵌入后的页面大小检查上限，区分本机超限与自管服务拒收。
M107	发布与评审工件	首次分享与更新成功后自动复制本次链接	先复制一段对照文字，对未分享文件点「生成链接」完成首次分享；再修改内容点「更新已分享内容」，分别试正常更新、旧链接失效、缺图后继续和断网失败，每次粘贴核对。		内网		1216 1034 1117	自管产物分享与链接批注	Orca 发布或更新后可在链接面板手动复制。Monica 成功后直接复制本次返回的链接，并在剪贴板不可用时保留手动入口。
M108	发布与评审工件	换浏览器后仍能管理自己的批注	在分享页写批注，先让另一普通账号试改删，再换浏览器用本人账号改删，最后用有无旧凭据的浏览器对照匿名批注。		内网		963 763	自管产物分享与链接批注	Orca 提供桌面批注和工件分享。Monica 的网页批注按 W3 身份识别作者，跨浏览器仍可管理本人内容，旧匿名记录沿用原凭据。
M109	发布与评审工件	逐个元素写批注，换目标后能找回草稿	在分享页给两个元素写不同草稿，取消后不刷新页面就重选，分别提交、编辑和断网重试，再对照桌面批注的意图和旧记录。		内网		953 1068	自管产物分享与链接批注	Orca 能在桌面预览里选元素写意见。Monica 分享页按目标分别保留未交草稿，和桌面使用相同的四种批注意图。
M149	发布与评审工件	第一次批注就能点选元素并就近填写	在没有批注的交互分享页缩小窗口，点右下角批注按钮，选底边元素，用 Ctrl 或 Cmd 加回车提交，再点列表中的批注。		内网		804	自管产物分享与链接批注	Orca 支持在桌面预览里点选批注目标。Monica 分享页在尚无批注时也能一键进入选取，编辑框靠近目标且不超出窗口。
M110	发布与评审工件	在分享页找到批注目标，在两端复制清单	在分享页点原生折叠区内的批注，试目标重复、展开仍不可见和已删除的情况，再分别从分享页和桌面浏览器托盘复制全部批注并粘贴。		内网		1062 1130 941 855	自管产物分享与链接批注	Orca 桌面批注托盘支持复制意见。Monica 将清单复制和定位带到分享页，还能展开折叠区、标记唯一目标并在定位失败时还原。
M111	智能体与历史	搜索未安装的智能体，断网后接着安装	在设置搜索中点击一个未安装智能体的命中项，点击安装，受控断网后恢复网络并重试。		桌面托管智能体，同版资产、支持分段下载的受控服务和 Windows 占用夹具。		860 942 1048	托管 Agent 运行时恢复	Orca 可查看和安装托管智能体。Monica 收起次要分组，搜索时展开命中项，断网后可从匹配的下载片段继续。
M150	智能体与历史	从侧栏查看哪些智能体需要处理	新档从主窗浏览和搜索实验设置，启用「智能体仪表盘」，从侧栏打开，切换显示方式，再回到窗口内模式关闭功能。另记录受限工作区窗口实际入口。		桌面主窗全新配置、真实会话和受限工作区窗口对照。		785	Agent 看板的启用入口	Orca 按既往启用记录展示会话看板实验入口。Monica 让新配置也能看到并搜索到开关，开启后的分组和弹窗沿用原生。
M151	智能体与历史	在活动中心筛选不同工作区的请求	用新档和未迁移的旧档（包括已保存的各开关组合）启动，从左侧打开活动中心并筛选请求。迁移后单独关闭活动中心并重启，再关闭应用栏并重启，分别核对入口。		桌面主窗口，新档、未迁移旧档和两个各有请求的工作区。		957 1277	Activity 收件箱	Orca 和 Monica 新配置默认开启活动中心。Orca 旧配置缺少开关时补为关闭，Monica 首次迁移统一开启应用栏与活动中心，此后保留用户选择。
M112	智能体与历史	按主机找回已卸载智能体的会话	在会话历史切换主机并筛选已卸载的智能体，在原主机重装后选中旧记录点「继续」。		两个工作主机，同名不同 ID 的会话，原主机有已载入历史且可恢复 CLI。		1048 939	会话筛选与批注发送	Orca 可以按智能体筛选历史。Monica 只列所选主机已安装或已有历史记录的智能体，卸载后仍能找回旧记录。
M170	智能体与历史	切换 Windows 上的 Antigravity 账户后核对登录身份	在 Windows 设置 → AI 提供商账户 → Antigravity 切到第二个测试账户，重启后用新聊天和 agy 核对身份。		同一 Windows 用户、同一运行模式，准备隔离的两套测试登录记录和 agy。		1083 1117	Windows Antigravity 凭据目标兼容	Orca 在 Windows 按登录标记选择 Antigravity 登录记录。Monica 曾适配新版登录记录，现沿用 Orca 的选择与切换流程。
M181	智能体与历史	为新 Antigravity 聊天开关请求优化	在本机设置 → 智能体 → 已安装 → Antigravity → 请求优化切换开关，重启后新建聊天并核对诊断。		本机已安装 Antigravity，另备显式环境变量、配对网页和远端目标。		1091	Antigravity 请求优化	Orca 可以启动 Antigravity 聊天。Monica 为本机新聊天增加请求优化开关，记住选择并尊重显式环境变量。
M182	智能体与历史	长对话复用前文，减少传输量	在 Antigravity 新聊天连续发送两轮共享长前文的消息，再到设置 → 智能体 → 已安装 → Antigravity → 请求优化点「查看诊断」。		本机隔离聊天，分别用 Google 账号、Gemini API Key 和受控自定义端点。		1091	Antigravity 请求优化	Orca 使用 Antigravity 的原有请求通路。Monica 在本机压缩请求并复用相同前文，未启用或无法启动时保留直连。
M183	智能体与历史	按上下文长度自动压缩后继续发送	在设置 → 智能体 → 已安装 → Antigravity → 请求优化把「自动压缩阈值」设为 220K，让长对话跨过阈值并续发，再点「查看诊断」。		本机长会话，能区分新鲜和过期的上下文用量，保留重启前会话日志。		1091	Antigravity 请求优化	Orca 支持会话压缩。Monica 还可按 Antigravity 的上下文长度触发原生压缩，完成后继续发送排队消息。
M184	智能体与历史	关闭按长度压缩后，过大的请求与多图上下文仍受传输预算保护	在设置 → 智能体 → 已安装 → Antigravity → 请求优化保持优化开启，把「自动压缩阈值」设为「关闭」，续发大段不重复内容或连续读图/贴图使单次请求超过 850,000 字节后点「查看诊断」。		本机默认传输预算，受控明文或 gzip 请求，图片包括 inlineData、inline_data 与 functionResponse.parts。		1091 1207	Antigravity 请求优化	Orca 支持 Antigravity 会话与图片输入。Monica 还按实际传输大小处理超限图片并触发压缩，关闭按长度压缩时仍生效。
M185	智能体与历史	查看并清空 Antigravity 请求诊断	在 Antigravity 聊天触发一次压缩后，到设置 → 智能体 → 已安装 → Antigravity → 请求优化点「查看诊断」，刷新、清空并重开。		本机用无敏感信息的测试标记，清空前停止产生新请求。		1091	Antigravity 请求优化	Orca 可在会话中发送消息和执行压缩。Monica 另提供本机请求大小、复用和压缩结果的诊断，可刷新和清空。
M201	智能体与历史	在主窗口管理模型提供商，副窗只看脱敏状态	在 AI 提供商账户登记、编辑提供商和模型，再从智能体图标返回设置。配置并获取模型；核对批量或单模型测试的顶部进度线、原位停止、已收结果保留和在途取消，以及正常高度只滚模型列表。用隔离测试密钥核对启动预读：单项慢读或失败不影响其他行；就绪项打开编辑即默认显示流动方块，眼睛不发新请求；内置项切换两页不启动远端校验；已知失效才清除，窗口失焦清除编辑器明文，回焦仍默认隐藏。核对分离窗口的合法只读状态。再从分离窗口尝试读取完整测试凭据和修改接入。		隔离主窗和分离项目窗，使用可撤销测试凭据、可控制延迟的提供商和两个建木测试身份。严禁记录明文。		1129 1117 1185 1322 c0fea6ec2c0	智能体模型接入	Orca 提供智能体和账户设置。Monica 增加自定义模型提供商和建木内置渠道，允许主窗口管理凭据，其他窗口只看脱敏状态。
M202	智能体与历史	为已安装的智能体换模型，再恢复原配置	在主窗设置 → 智能体 → 已安装打开支持项，开启模型接入并确认预览，修改模型、新开会话，再关闭并确认。		本机支持的客户端与兼容模型，隔离配置，另备 Windows 默认 WSL 环境。		1129 1117 1273	智能体模型接入	Orca 可选择已安装的智能体及其可用模型。Monica 可预览并写入不同智能体的本机配置，解除接入时恢复受管字段。
M203	智能体与历史	模型接入确认前配置被改，保护外部修改	在主窗设置 → 智能体 → 已安装打开模型接入预览，在外部改同一字段后确认旧预览，再点「已安装」旁的刷新并重新预览。		隔离项目，控制预览后与发布期间的外部写入，核对原配置、接入记录和测试凭据文件。		1129 1117	智能体模型接入	Orca 支持对本机智能体进行设置。Monica 在确认模型接入时重新核对预览对应的客户端配置，防止覆盖外部修改。
M113	智能体与历史	在 Windows 启动 DSH，重启后回到原目录继续	在目标工作树选 DSH，发送含独特文本的消息，重启后打开会话历史搜索该文本并点击继续。		Windows 本机，两棵工作树各有不同文件，DSH CLI、后端、账号和 DSH_HOME 已配置。		581 939 1151	DSH 启动与 Windows 历史恢复	Orca 支持从工作树启动终端智能体并查找历史。Monica 接入 Windows 本机 DSH 的首条消息、日志搜索和原目录续聊。
M152	智能体与历史	从超长 DSH 日志续回原会话	打开 Windows 会话历史，选中一条有超长压缩日志的 DSH 会话并点击继续。		Windows，保留有效会话头和真实对话，后接解码超过 10 MiB 的记录，准备压缩和明文两份。		939	DSH 启动与 Windows 历史恢复	Orca 提供会话历史和继续入口。Monica 读取 DSH 明文及压缩日志时保留会话编号和原目录，超长记录截断后仍能继续。
M114	智能体与历史	从终端启动 CodeAgent 并续回原会话	在新建终端中选择 CodeAgent，发送一条独特消息，关闭后从会话历史选中记录并点击继续。		内网测试账号、CodeAgent CLI 和可读的 ~/.cac/projects。		964	CodeAgent 终端启动与历史恢复	Orca 提供终端启动和会话历史。Monica 接入内网 CodeAgent，读取其独立日志并按原会话编号继续。
M115	智能体与历史	重启后关闭远端文件，保留本地草稿	在配对主机打开两个文件，镜像端修改其中一个并重启，在原端关闭两份文件，再反向关闭另一个未修改的镜像。		双机配对，干净镜像与本地草稿各一份，另备只有终端或浏览器的恢复快照。		393 631	团队配对、重连与访问等级	Orca 可以在配对设备间同步编辑器标签。Monica 额外区分不提供编辑器清单的快照，关闭镜像文件时保护本地草稿。
M153	智能体与历史	切换工作树后分栏和键盘输入回到原终端	在 A 拆分终端并分别输入标记，切到 B 输入后回 A，收起和展开资源管理器。对照普通、版本和指标视图的页头与分栏按钮。		桌面两个本机工作树，另备版本和指标视图。远程终端及升级后首次激活旧布局分别记录。		785	终端与工作区的分栏布局	Orca 负责分栏和焦点恢复。Monica 根据版本或指标页头决定是否为收起的资源管理器开关预留空间。
M195	智能体与历史	不重启 Monica，让新终端和智能体读到 Windows 环境变化	应用保持开启，保存 Windows 用户与系统测试变量，再点新建终端和新建结构化智能体并比较新旧进程读数。		Windows 本机，隔离账户和无敏感内容的用户、系统测试变量。排除 WSL 和 SSH，先启动旧进程，测试后恢复。		1071	Windows 本机环境变量刷新	Orca 会为终端和智能体创建本机子进程。Monica 在原生 Windows 上启动新进程时重新读取已保存的环境变量。
M116	Cursor 与 Claude	Windows 上 Cursor 和 Claude 共用工具钩子	升级后启动 Monica 两次并对照配置，让同一 Cursor 会话读文件再执行 echo ok，核对两次调用的事件记录，再对 Claude 的操作先拒绝后允许。		Windows，Cursor 已启用 Claude 配置导入，两个 CLI 已登录，隔离配置含旧版和自定义钩子		975 578	Windows Cursor 读取 Claude 共享钩子	Orca 分开保存钩子命令和参数。Cursor 导入 Claude 配置时只读命令，Monica 将启动参数写入命令并避免重复上报。
M117	Cursor 与 Claude	Windows 上 Cursor 沿用企业证书	在「设置 → 智能体 → Cursor」查看环境变量，用新配置启动本机 Cursor 终端发消息，删掉默认值重启，再对照升级前已用小写变量名的旧配置。		Windows 本机宿主，已登录 Cursor，办公网络实际重签 Cursor 流量，Windows 已信任企业根证书		959	Windows Cursor 系统证书配置	Orca 允许手动设置环境变量。Monica 首次为 Windows 本机 Cursor 启用系统证书，保留已有设置和手动删除。
M118	Cursor 与 Claude	Cursor 用量归属和历史会话续接	在「设置 → 账号 → Cursor」刷新用量，分别在请求期间切号和登出，再登录并重启，从右侧栏「智能体会话历史」分别继续一条终端和一条聊天记录。		桌面，用量请求可延迟，两个已记录套餐和用量差异的测试账号，终端和原生聊天各留一条可辨认的 Cursor 历史		578 1151	Cursor 额度的执行账户归属	Orca 能刷新用量和继续会话。Monica 让用量跟随当前执行账号，区分 Cursor 终端与原生聊天的历史续接。
M119	Codex	托管目录太深时仍能启动 Codex	在 Windows 用控制套接字路径超限的托管账号启动 Codex 并发消息，将同一托管配置换回普通路径再启动，对照用户原配置。		Windows 本机可切换长短托管目录的测试账号和可用 Codex。		646	Codex 托管配置与历史读取	Orca 已能在托管路径超限时关闭守护进程自启，换回普通路径再移除标记。Monica 早期移植该保护，现沿用原生实现。
M120	Codex	设置 Codex 每次请求的上传上限	在 Windows 安装版「设置 → 代理 → Codex」启用请求优化，轮试 0.1 MB、1 MB 和自定义上限，重启后用摘要覆盖持续增加和停滞的长历史发消息，另改无关配置再关闭优化。		Windows 安装版，隔离共享配置、受控网关和可测量实际上传大小的长会话。		990 998 1047 1126	Codex 请求优化	Orca 可以配置和启动 Codex，由 Codex 决定何时压缩上下文。Monica 还限制摘要和主请求每次实际上传的字节数。
M121	Codex	查看每次 Codex 请求的优化诊断	在 Windows 安装版的 Codex 请求优化中开启诊断，分别发送普通、超长多步、缺线程和会话标识、上游收到正文后断流的请求，展开重试记录再停采。		Windows 安装版，受控上游能返回已知用量并在收到正文后断流。		1002 1027 1058 1126	Codex 请求优化	Orca 提供 Codex 会话和用量信息。Monica 增加逐次请求诊断，区分整理、重试、实际传输和上游真实用量。
M175	Codex	代理认证暂时失败时等待重连，避免重复发送	在 Windows 让普通请求、原生压缩和中继摘要分别遇到短暂及持续的 CONNECT 407，再让上游返回 HTTP 407、收到正文后断开或输出中途断开。		Windows 内网，受控代理和上游，独立计数收到的正文并可中断客户端。		1086 1126	Codex 请求优化	Orca 沿用 Codex 的请求与重试流程。Monica 在确认代理隧道认证失败时按 5、10、20、40、60 秒退避，之后每次最多等一分钟，不重发可能已送达的正文。
M176	Codex	等满一分钟看出 Codex 正在做什么	在 Windows 原生 Codex 关闭诊断，分别让当前主回合的原生重试、排队、分段整理和 CONNECT 407 各持续一分钟，再切换会话、恢复或停止。		Windows 原生 Codex，关闭诊断，准备可控制等待阶段的测试代理和两个会话。		1086 1126 1124	Codex 原生会话重试提示	Orca 的 Codex 聊天可显示运行状态。Monica 在输入区按当前主回合提示等待阶段，优先显示新进展，关闭诊断也可见。
M122	Codex	借用局域网设备的 Codex 额度与出口	在两台 Windows 电脑主窗先分选再合用额度和出口，保持借入端旧服务运行并原地升级，提供方沿用原绑定再次复制对应链接，用旧链接请求后试离线、恢复、撤销重启和副窗管理。		两台 Windows 测试机和授权账号，隔离剪贴板，保留借入端旧服务。不得记录链接、证书私钥或令牌。		1056 74690c5 1141	Codex 局域网共享	Orca 支持配对主机并切换执行环境。Monica 可分别借用另一台电脑的 Codex 账号额度和网络出口，升级后按原绑定恢复共享。
M123	Bots 与自动化	分辨不同主机上的同名 Bot	在侧栏展开 Bots，对照同名助手的序号和主机名，筛选主机，再切换紧凑模式并展开一位助手。		本机准备不同名助手。同名助手分布在已配对的不同主机上。		785 830 905 906	原生 Bots 与内外部连接；同名 Bot 的显示身份；紧凑模式的 Bot 聊天行	Orca 提供 Bot 和群列表。Monica 增加多主机标识、主机筛选、重名序号和紧凑模式下的独立折叠。
M206	Bots 与自动化	与配对主机的 Bot 建群	在未启用云连接的 Monica 中，本机与一台在线配对主机各选一个 Bot 建群。再用本机与两台在线配对主机各一个 Bot 建群（两端可在另一台机器上运行两个隔离的配对服务）。重启后查看两群，再管理群成员并保存。		本机与一至两个在线配对服务，关闭云连接。两个独立服务可在同一台远端电脑运行。		693d89527c8	原生 Bots 与内外部连接	Orca 提供 Bot 群聊和配对主机。Monica 停用云连接时仍允许直接选取配对主机的 Bot 建群，无需等待云共享初始化。
M169	Bots 与自动化	在配对主机上管理原群	A、B 双向配对后在 A 建群发消息，到 B 管理群组，替换 A、B 两端成员并尝试选只与 B 配对的 C，保存后回 A @新成员。		A、B 双向配对，C 只与 B 配对。各有不同测试 Bot。		785 1123	原生 Bots 与内外部连接	Orca 可跨主机群聊，管理限同机。Monica 允许从配对主机更改成员，群和删除权仍留在建群主机。
M189	Bots 与自动化	从群聊和侧栏查看全体成员	在至少四人的群聊点顶部成员按钮和右侧群组面板页头头像，增删成员后重开两处并点在线成员。		桌面至少四人群聊，有在线成员和群外 Bot。		1121	原生 Bots 与内外部连接	Orca 以群头像展示部分成员。Monica 从聊天和群组面板都能查看全体成员、所属主机、代理和状态。
M124	Bots 与自动化	从 Bot 连接器进入本机集成	打开 Bot 设置，分别从「连接器」和空的「谁可以提问」打开本机集成。再查看 Bot 侧面板的连接器。		桌面。准备可编辑的本机 Bot，远端和只读场景另需配对或共享。		822 892	Bot 连接器与集成映射	Orca 提供连接器和账号管理。Monica 的 Bot 入口说明集成归属，仅可编辑的本机 Bot 可跳到本机集成。
M125	Bots 与自动化	聊天与 Bot 分别授权 MCP 工具	在执行机的 MCP 设置中启用工具，指定工作区，再比较两个工作区的新聊天。在一个 Bot 的工具设置中启用主机 MCP 服务，对照另一个未启用的 Bot。		使用隔离主机、两个工作区、两个 Bot 和仅回报固定测试值的工具。		822 892 957	原生 Bots 与内外部连接；Bot 连接器与集成映射	Orca v1.4.310 已按启用状态与工作区筛选宿主工具，Bot 另行授权。Monica 沿用此范围。
M214	Bots 与自动化	启动助手会话时更新未改过的内置技能	让旧助手分别保留原装技能、修改脚本、添加目录和删除技能，升级后开启新会话。再在尚未初始化的旧助手中检查通用 WeLink 技能，首次补齐后手动删除一项并再开会话。		本机项目助手或会议助手。准备已完成初始化和从未初始化过通用技能的两种旧助手。		1222 1295	原生 Bots 与内外部连接	Orca 同步助手已有技能。Monica 先核对整个技能目录，并为尚未初始化的旧助手补一次通用 WeLink 技能。
M187	Bots 与自动化	用指定 WeLink 助手主动发消息	从项目助手模板新建 Bot，在授权测试群里只说「帮我 @ 张三」，核对原生提醒和发送次数。另试同名目标。对新建和已有 Bot 只问「你会怎么发」，断开测试连接后在下一轮再问。用 welink-push 指定助手名，在授权群核对目标助手账号并结构化 @ 对方回传测试码，试发文件并核对下载内容，带群 ID 向聊过的群发短码，再省略群 ID 发给唯一私聊，再试陌生群、同名助手、多个私聊和暂停状态。		授权内网测试群与私聊，专用助手和可核对内容的测试文件。只在获准的测试目标发送。		1100 1222 1283 16f379b6e9c 346431e2470 c78302b39ae 4dd3a35ae32	本机 Bot 接入 WeLink	Orca 提供 Bot 会话和连接器。Monica 增加以指定 WeLink 助手身份向已聊过的群或唯一私聊推送、提醒和发送附件。
M126	Bots 与自动化	多个 Bot 分别收发 WeLink 消息	从模板库选择 WeLink 项目助手并选本机项目。为已有 Bot 和空白 Bot 在各自的 WeLink 设置中配置助手，分别发消息，再暂停、恢复和重启。发送图片、混合附件和失效附件，核对原群的对应回复。		表单可用临时项目。收发需授权的内网测试助手、不同测试会话和独立配置。		944 971 1055 1222	本机 Bot 接入 WeLink	Orca 提供 Bot 与模板。Monica 增加逐个 Bot 的 WeLink 接入、项目绑定和会话续接。
M154	Bots 与自动化	在窄窗配置 WeLink 并看连接状态	打开本机 Bot 设置里的 WeLink，缩窄窗口，悬停或用键盘聚焦状态图标，保存 AK 和 SK 后重启。		内网隔离 Bot 和测试凭据，截图不显示完整凭据。		1078	本机 Bot 接入 WeLink	Orca 提供 Bot 设置。Monica 增加 WeLink 连接配置，窄面板中也能在同一行查看状态、输入凭据并保存。
M186	Bots 与自动化	WeLink 群聊按发送者并行	让两人在同群提问，打开「群聊并行」让四人同时在群里提问，再让第五人私聊同一 Bot，排队时发 /status 和 /cancel，空闲时分别在群聊和私聊发 /help、/model、/model 模型ID、/status、/clear、/compact 和 /new，再关闭并行让两人续问。		内网专用 Bot、授权群、至少四位群成员与第五位私聊者，可控制长回合。		1030 1222 5211ea88a1 1294	本机 Bot 接入 WeLink	Orca 提供 Bot 对话与上下文命令。Monica 的 WeLink 群默认共享会话，可按发送者分开，群聊和私聊共用并发名额并支持模型与上下文命令。
M127	Bots 与自动化	让 Bot 评审 GitHub PR 和 CodeHub MR	从模板库搜索 CodeHub，选择 PR / MR 评审并查看携带的技能。在聊天中提及 Bot 或从工作树交给 Bot，明确要求评审。		模板可在隔离本机查看。真实评审需有授权的测试项目、模型、执行机 CLI 登录及评论权限。		1029	Bot 评审模板	Orca 有通用 PR 评审模板。Monica 另提供用户指定目标的 GitHub 和 CodeHub 评审模板。
M128	Bots 与自动化	Monica Fix 定时逐单维护项目	给 Monica Fix 选测试项目并启用定时任务，给两张开放单加标签，等到点执行后重启并观察空队列。		授权测试 GitHub 项目，两个带 bw-bot-fix 的开放单，专用 Bot 与真实定时任务。		93b3cb908e1	原生 Bots 与内外部连接	Orca 提供 Bot 和定时触发能力。Monica Fix 按标签领取本机登记项目的开放 Issue，逐单隔离处理并回原会话报告。
M129	Bots 与自动化	按授权方筛选自动化主机	准备两个授权方共超过 50 项，打开自动化的「筛选器 → 主机」，搜索同名目标，选中后清空搜索，再分别筛选两方未分配的旧任务。		桌面准备一个和两个授权方的样本，超过 50 项，包括同名主机和未分配任务。		652 890	原生自动化草稿与单次运行	Orca 可按主机筛选自动化。Monica 按授权方分组，区分同名主机与各自未分配的旧任务。
M188	Bots 与自动化	把本机技能复制给代理或交给 Bot 引用	在 Windows「设置 → 技能 → 复制本机技能」筛选并收藏网络智能体工作台技能，复制到两个代理，给 Bot 增删技能后在原会话续聊，再新建 Bot 选技能并切换默认代理。		Windows 隔离 Codex、Claude 配置及测试 Bot，准备含附属文件与同名目标的技能。		1099	本机技能复用	Orca 支持智能体和 Bot 使用技能。Monica 汇总本机技能，可复制独立副本给 Codex 或 Claude，也可让 Bot 引用原目录。
M130	Bots 与自动化	保存后才创建计划和验收自动化	进入版本计划和验收，先取消自动化配置再重新配置保存，另给已有任务设置特定时间，重开页面并等一次到点执行。		桌面隔离项目、指定测试主机和允许真实到点触发的任务。		270 826	原生自动化草稿与单次运行；版本计划与验收的会话草稿	Orca 可以创建定时自动化。Monica 为版本计划和验收提供配置入口，显式保存才创建任务，更新托管提示时保留个人调度设置。
M131	Bots 与自动化	核对安装版指南和三个工作流的随包技能	用安装包内的命令行查看 orca skills get bw，再在同一项目依次打开计划、验收和配置指标，重启后重开。		安装包内 CLI 与隔离测试项目，三个工作流可各自准备工作树。		297 521 810 e989dd0f706	版本匹配的 CLI 指南与 Skill 分发	Orca 提供命令行技能查询和新会话草稿。Monica 随包提供对应版本的项目指南，分别准备计划、验收与指标配置的完整技能和工作树。
M132	会议与纪要	用 WeLink 会议助手预订单场会议	打开未绑定项目的「WeLink 会议助手」，给出主题、时间、时区和测试名单，补齐缺失账号或明确移除该人后确认预订，再按会议 ID 查回。		内网。Bot 执行机在内网且 WeLink 用户令牌有效。使用唯一主题、有授权的测试人员和可复核的名单。		822 968	固定例会准备与纪要	Orca 可用 Bot 模板启动专用助手。Monica 提供不依赖项目的 WeLink 会议助手，确认参会人后预订并按会议 ID 核对。
M133	会议与纪要	保存例会安排，确认本次订会和纪要草稿	在「WeLink 会议助手」保存例会并核对本次预览，确认两次后查看会议和测试群，再提供会后速记并确认全文，到会议系统查看草稿。		内网。Bot 执行机内网且已登录 WeLink，使用获授权的测试群。纪要需一场真实会议的 32 位 enMeetingId 和已登录的独立 Chrome 或 Edge 窗口。		968	固定例会准备与纪要	Orca 的 Bot 可以保存配置并执行任务。Monica 的会议助手记住例会安排，每次明确确认后才预订、通知和写入会后纪要草稿。
M134	会议与纪要	从同一会议的多段录制中选取转写	在计划或验收会话提供会议 ID，请助手列出录制，先按完整名称或序号取一段，再取全部并核对来源和内容。		内网。对照慢加载、无语音、登录失效及错误会议。使用原生工作树内输出，记录实际取稿范围。		689 9c70305 1117	会议助手与版本纪要	Orca 能在工作树中打开内置浏览器。Monica 增加 eMeeting 录制清单和转写读取，用户可指定一段或全部并保存到当前工作树。
M135	会议与纪要	整理计划和验收纪要，把验收纪要写入会议草稿	在同一版本的计划和验收屏分别点「整理纪要」，重开核对，再在已登记会议的验收屏点「同步会议纪要」，确认预览后到会议系统读回草稿。		内网。预订获授权的测试会议并登记到本版验收材料，另用相邻版本的会议核对不会串写。更换会议或草稿须重新预览，板面确认由人完成。		522 410 507 1117	会议助手与版本纪要	Orca 可以在会话中整理文字。Monica 分别保存计划和验收纪要，经人确认后将验收纪要写入本版登记会议的草稿。
M190	Codex	重启后复用同一 Codex 会话的摘要	在 Windows 用优化和诊断为同一长会话生成多段摘要，分别触发普通请求和原生压缩，重启换账号、模型或服务，变更工具、穿插短请求、改尾部工具结果，再试升级旧缓存。		Windows 安装版启用优化和诊断，使用允许跨服务共享的合成历史与测试账号。		1126 1132	Codex 请求优化	Orca 支持恢复 Codex 会话。Monica 在本机按会话及请求类型保存整理摘要，重启后复用可核验的前缀。换账号、模型或服务时新服务可能收到历史摘要。
M191	Codex	长会话交接	关闭诊断，设为 0.1 MB。让少量发言、含多次工具调用的会话从头整理满一分钟，先等待再点击「停止并在新会话继续」。再试增量整理、1 MB 和同轮重试		Windows 安装版，诊断关闭，同一工作区支持停止与交接，准备少量发言和多次工具调用。		785 1126 1132 1124 1142	Codex 原生会话重试提示	Orca 提供停止当前回合和会话交接。Monica 在 Codex 长时间整理时展示进度与交接入口，确认原回合停止后在同一工作区继续。
M198	共享主机	一次连接多个群，只重试失败的群	首次连接团队时跨搜索词多选群，分别试全部成功、部分失败和全部失败。重试后重启，再尝试追加已有群。		内网专用 W3、WeLink 身份和可控测试群。能在选群解析成功后单独让指定群的目录读取失败，并核对每次提交读取了哪些群。		1119	团队配对、重连与访问等级	Orca 管理主机配对。Monica 允许一次绑定多个 WeLink 群，逐群保存读回成功的绑定。
M199	共享主机	登记到哪个群，就在哪个群展示项目	在项目墙的「团队设置」向不同群登记同仓项目，切换主机查看各群的卡片。再试并发修改、登记受限和写后无法确认。		分区可用本机两个临时项目。群登记需内网专用 WeLink 群、可读写的群空间及两台已授权主机。异常用可控测试目录。		1119 1256 1300 1331	团队配对、重连与访问等级	Orca 提供仓库和主机来源，Monica 按每个群的登记目录归并墙卡，并在保存前后校验目录。
M200	共享主机	按团队、主机和项目一起筛工作区	在主窗口「版本工作区」打开「工作区选项」，组合选择团队、主机、项目，再分别打开不同主机的同名工作树。		内网两台已授权测试主机、两个已绑定的群。同仓不同主机有同名分支和可区分的文件。		1119	团队配对、重连与访问等级	Orca 提供工作树列表和原有筛选，Monica 在工作区选项中加入团队，按登记来源限定列表。
M213	智能体与历史	在 Claude 用量面板查看建木账户的上游剩余额度	登录建木并使用 AI PDU Coding 或 GTS 专业智能体接入 Claude；从状态栏打开 Claude 用量详情，核对正常读取、刷新、无每日上限、断网、鉴权失败、切号和自定义 base URL 回退。		内网建木测试账户、两类内置 Claude 渠道与自定义地址，受控网络和鉴权失败。		1241	智能体模型接入	Orca 提供 Claude 账户用量面板。Monica 为匹配建木内置渠道的账户增加上游剩余额度，官方订阅和未匹配账户保留原有路径。
M236	安装与升级	Windows 上区分 Monica 与 Orca 窗口	启动 Windows 安装版 Monica，打开副窗口并刷新标题，对照本安装和其他目标的旧快捷方式。		Windows		4a89a1b4615	桌面构建、包身份与签名；Monica 显示名与版本身份	Orca v1.4.310 使用 Orca 名称和 com.stablyai.orca，Monica 按自身安装标识分组。
M235	Bots 与自动化	Bot 主聊天清理已退出残留运行并保护存活任务下的 /clear	打开 Bot 主聊天，制造停止结果不明的本机后台运行，将同一运行推进到一小时后再试停止并输入 /clear；确认该进程退出后重试停止和 /clear；另对照活跃回合、查询失败及仅余空标记的情况。		桌面		1323	Bot 主聊天后台运行清理与 /clear 恢复	Orca v1.4.310 的当前运行栏会过滤超过一小时的未知态；Monica 保留本机未结清运行的重试入口，不把超时视为已退出。
M239	智能体与历史	Trae 原生聊天与 Bot	在本机使用 Trae 聊天并创建指定身份的 Bot，核对多轮回复。		桌面		18d082fec5	Trae 原生聊天与 Bot	Orca 基线仅提供 Trae 终端。
M238	智能体与历史	保存自定义模型提供商图标并离线读回	在「设置 → AI 提供商账户」添加自定义提供商，上传 SVG 或从名称生成图标；填入当前协议的 HTTPS Base URL 后尝试自动取图，核对取消、恢复默认和重启读回。		桌面		0efc0fe555	智能体模型接入	Monica 在设置和兼容智能体的提供商选择器中显示同一图标，取图与模型端点请求分开。
`
