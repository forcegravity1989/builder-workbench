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
        "expected": "按 Esc 先询问是否退出。确认后进入工作台，重启不再自动弹出向导。",
        "source": "aafdd9cf6d9",
        "owner": "Monica",
        "exit": "原生退出提示准确说明重开方式，确认退出后重启不重复打扰。"
      },
      "replay": {
        "label": "从帮助的入门清单重开向导",
        "type": "Orca 原生改造",
        "origin": "在 Monica 的帮助菜单中保留初始设置入口，方便跳过后再回来。",
        "expected": "从帮助打开 Monica 入门，点初始设置后重新显示向导，可从第一步继续。",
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
        "origin": "从当前项目文件读取常用链接，新增时写回该项目。",
        "expected": "新增后列表和计数同步更新。切换项目只显示当前项目的链接和计数，切回时仍能读到各自保存的名称和地址。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生状态栏能按项目保存并读回已有链接后，核对项目切换和旧文件再移除。"
      },
      "manage": {
        "label": "编辑和删除常用链接",
        "type": "Monica 功能扩展",
        "origin": "直接维护当前项目的常用地址，重启后沿用保存的结果。",
        "expected": "编辑后名称和地址更新，原链接身份不变。删除后计数减少，重开列表及重启后都能读回正确内容，删除最后一条后显示空列表且文件可读。",
        "source": "681",
        "owner": "Monica",
        "exit": "原生编辑与删除能读回已有文件，正常重启后两个项目的结果仍正确时，可撤掉本地维护逻辑。",
        "conditions": {
          "edit": "编辑名称地址后重开列表和重启",
          "remove": "删除最后一条后重开列表和重启",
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
  }
}
`)
globalThis.monicaBehaviors = `
M001	安装与升级	Windows 安装目录与 Monica 标识					297 817 874 484 1255	桌面构建、包身份与签名；Monica 显示名与版本身份
M002	安装与升级	覆盖安装后沿用原配置					77530a2fe2c 785 1150	桌面配置目录与首次工作区
M137	安装与升级	配置冲突时推荐哪份副本					785 08967805efe	本机配置分歧时的启动恢复
M003	安装与升级	Windows 首次配置时的工作区文件夹与新建项目位置					623 1150 1255	桌面配置目录与首次工作区
M004	安装与升级	版本身份					398 813 912 1016	Monica 显示名与版本身份；桌面构建、包身份与签名
M156	安装与升级	在 Monica 里升级到最新正式版					398 693 401 1117	应用更新入口与会话保存
M005	安装与升级	等最新正式版可以下载					693	应用更新入口与会话保存
M136	安装与升级	下载断网后续传与恢复					453 942	应用更新入口与会话保存
M006	安装与升级	手动下载后确认重启与保存失败					605 801 1140 1117 1151	应用更新入口与会话保存
M007	入门与帮助	首装添加个人与团队项目					628 1097 1a95faad76	首次设置与项目接入引导
M008	入门与帮助	初始设置里查看 CodeHub 和 WeLink，入门清单里核对连接状态					628 673 934 423 1a95faad76	首次设置与项目接入引导；Monica 使用助手与探索入口
M009	入门与帮助	跳过初始设置后，从帮助重新打开	首次打开时按 Esc 并确认退出。重启后打开帮助，选择「Monica 入门」中的「初始设置」。		桌面全新隔离配置		610 628 673 aafdd9cf6d9	首次设置与项目接入引导；Monica 使用助手与探索入口	Orca 提供原生向导和跳过机制，Monica 定制首次退出提示和帮助里的重开路径。
M010	入门与帮助	探索目录					635 640 648 664 667 669 758	Monica 使用助手与探索入口
M157	入门与帮助	跟着引导操作					664 669	Monica 使用助手与探索入口
M011	入门与帮助	从帮助打开 Monica 专用答疑 Bot					815 819	Monica 使用助手与探索入口
M012	入门与帮助	答疑 Bot 能读到 Cursor 断线指南					810 1028 1117	Monica 使用助手与探索入口；版本匹配的 CLI 指南与 Skill 分发
M177	入门与帮助	答疑 Bot 能读到内网 Codex 重连指南					810 1086	内网 Codex 排障；版本匹配的 CLI 指南与 Skill 分发
M013	入门与帮助	编辑本机知识库文档并保存到原仓库					244	知识库文档编辑
M014	外观与反馈	使用 Monica 内置的象牙主题，再切换深色	在外观设置里选浅色和「Claude Warm（象牙）」，切换深色，重启后再切回浅色。		桌面		467 923	内置主题的装载与选择	Orca 提供主题选择和深浅模式。Monica 内置象牙配色，并让工作台自有界面跟随深浅模式。
M015	外观与反馈	从最左侧导航打开帮助和设置	展开再收起工作区列表，从帮助打开反馈并取消，再从设置进入分享链接。		桌面主窗口，左侧应用栏开启		811 813 f0bc018 1203	左侧导航的帮助与反馈挂载；全局能力与项目侧栏分区	Orca 按应用栏开关把帮助和设置放在原生应用栏或侧栏底部，Monica 在自有导航中复用原生菜单。
M138	外观与反馈	复制与撤回 Bot 和技能旧分享链接					811	Monica 壳的产品入口与服务出口
M016	外观与反馈	反馈去向					613 799 811 1016	左侧导航的帮助与反馈挂载；Monica 壳的产品入口与服务出口；Monica 显示名与版本身份
M017	外观与反馈	项目墙刷新失败后的提示和详情					612 657	弹窗与通知提示的共用交互
M158	外观与反馈	预览并上传诊断包					612 613 901	弹窗与通知提示的共用交互；左侧导航的帮助与反馈挂载；Monica 壳的产品入口与服务出口；Monica 显示名与版本身份
M139	外观与反馈	在设置弹窗内展开保存失败详情					657 901 793	弹窗与通知提示的共用交互
M018	账号与服务	W3 免密登录后复用会话，退出同时清理建木					766 925	W3 登录与浏览器配置
M216	账号与服务	建木启动后台补登，并每 25 分钟静默续期					1278	W3 登录与浏览器配置
M019	账号与服务	打开同事的项目，四张集成卡仍显示本机状态					358 863 966 1109	设置的宿主作用域；GitHub、CodeHub 与内部集成凭据
M140	账号与服务	切换设置目标，Git 随主机，W3 留在本机					785 863	设置的宿主作用域
M020	账号与服务	推广版使用统计默认开启一次，可关闭					615 987 958	Monica 使用上报与同意设置
M021	账号与服务	短暂断网时，使用统计保留已确认的 W3 姓名					1009	Monica 使用上报与同意设置；W3 使用统计
M022	账号与服务	打开运营看板，比较用量并查看用户详情					958 966 c0cff57	W3 使用统计
M023	账号与服务	核对看板计数，重传不重复、共享主机算给操作者					1043 732	Monica 使用上报与同意设置
M192	账号与服务	内网链接用 W3 账户，外站和空白标签用默认配置					1089 1162	W3 登录与浏览器配置
M217	项目接入与项目墙	父目录多仓项目重扫与增删仓库					1248	项目纳入与本机克隆
M218	任务与开工	在任务页筛选父目录成员					1248	任务来源、详情与工作区开工；任务页项目筛选
M219	共享主机	首次绑定单个群后继续登记	在未绑定群的项目墙打开「团队设置」，分别试首次绑定一个群和多个群。单群绑定后继续登记多仓项目。		两份未绑定群的专用配置，内网 W3 和 WeLink 已登录，测试群有可读写的群空间。准备名片名与目录名不同的多仓项目。		1248	团队配对、重连与访问等级	Monica 在项目墙接入 WeLink 群空间，按首次所选群数决定是否继续留在详情。
M220	项目接入与项目墙	单仓与父目录项目共用入口					1248	项目纳入与本机克隆；版本材料与协作
M221	共享主机	通过群和已连接主机发现同一个多仓项目	甲分别通过项目设置和群登记共享多仓项目。乙不克隆业务仓，先只连主机，再只看群，最后同时使用两条来源并重启。		两台获授权的内网电脑、专用 WeLink 群和通用区。乙单独验证每条来源时使用没有项目缓存的测试配置。		1248	团队配对、重连与访问等级；项目纳入与本机克隆	Orca 提供父目录项目和主机连接。Monica 让同事从主机或群找到同一份已提交资料。
M222	计划与协作	多仓版本计划只提交所选资料					1248	版本材料与协作；版本侧栏、固定工作区与绑定
M223	任务与开工	成员仓任务刷新和改写不串仓					1248	任务来源、详情与工作区开工；任务页项目筛选
M224	任务与开工	普通开工与带目标开工保持各自归属					1248	任务来源、详情与工作区开工；版本侧栏、固定工作区与绑定
M225	验收与发布	共享验收引用已提交的计划					1248	验收与发布；版本材料与协作
M226	指标与版本总览	共享项目级指标和任务统计					1248	版本总览与项目级指标；任务来源、详情与工作区开工
M227	计划与协作	并发提交与更新冲突可取消					1248	版本材料与协作；团队配对、重连与访问等级
M228	计划与协作	更新资料保留用户改回旧内容的工作稿					1248	版本材料与协作
M229	项目接入与项目墙	双仓缩为单仓时保住已有资料入口					1248	项目纳入与本机克隆；版本材料与协作
M230	共享主机	GitHub 仓库大小写不同仍识别同一项目	甲登记双仓项目。乙用新配置分别更改一个仓和两个仓的 GitHub 路径大小写，配对识别并登记。再换带端口的 CodeHub 地址对照。		两台获授权的内网电脑、专用群、通用区及隔离的测试仓。每次登记前乙的父目录均未关联共享编号。		1248	团队配对、重连与访问等级；项目纳入与本机克隆	Orca 记录 Git 远端。Monica 让本机清单和通用区按同样的规则认出多仓项目。
M231	计划与协作	本机资料超限后旧版本仍可读					1248	版本材料与协作
M237	智能体与历史	聊天图片预览返回原会话	在本机聊天输入草稿并粘贴图片，点缩略图预览，分别点击「关闭预览」和按 Esc，核对原会话、文字及图片。		桌面		db65f4f4284	聊天图片预览返回原会话	Orca v1.4.310 在预览右上角显示与 Windows 窗口关闭按钮相似的 ×。
M234	智能体与历史	Claude 外部网关会话可以继续发送					1312	Claude 外部网关继续发送
M232	任务与开工	补加成员仓不重置手动筛选				待恢复	1248	任务页项目筛选；任务来源、详情与工作区开工
M024	项目接入与项目墙	首次添加留在项目墙，常规添加进入工作区					455 595 709 351	项目纳入与本机克隆
M141	项目接入与项目墙	只移除所选主机的项目登记					785 1117	移除项目与宿主身份
M025	项目接入与项目墙	从链接或墙卡克隆到本机					694 918 954 1255	项目纳入与本机克隆
M026	项目接入与项目墙	克隆到 100% 后的两段提示					629 1104	项目纳入与本机克隆
M027	项目接入与项目墙	从 SSH 地址打开 CodeHub 网页					903 e9560ba	项目墙与名片
M028	项目接入与项目墙	按项目来源查看名片					285 326 395 545 351	项目墙与名片
M159	项目接入与项目墙	保存名片或提交评审					326 395	项目墙与名片
M029	项目接入与项目墙	从组卡加仓、移组和筛选					875 996	项目墙与名片
M030	项目接入与项目墙	返回项目墙后刷新版本读数					365 367 620 713 666 351 434	项目墙与名片
M031	项目接入与项目墙	主动更新计划与验收材料					359 632 294	fork 项目向主仓评审
M032	总览与里程碑	总览先显示已读到的排期和指标					274 411 545 708	项目总览与里程碑
M033	总览与里程碑	先排日期，再从侧栏新建同名版本					572 593 624 683 706	项目总览与里程碑
M163	总览与里程碑	跨版本调整构建和多轮维护					572 593 683	项目总览与里程碑
M034	总览与里程碑	合入旧评审，保留后改的排期					477 526 706 775	项目总览与里程碑
M035	总览与里程碑	对照里程碑与版本总览里的正式结果					531 572	项目总览与里程碑；版本总览与项目级指标
M036	工作区与版本侧栏	在独立栏或工作区列表底部找回 Monica 导航	首次启动或升级后，在设置的实验性选项中切换应用栏。查看各窗口、打开全局页、收放侧栏、使用前进和返回，重启核对选择。		桌面新旧测试配置、带固定工作区与版本的长名称项目、Bot 和可打开的独立窗口。项目设置对照 v1.5.1，保持窗口宽度和缩放一致。		356 523 597 785 888 904 703 1203 1277 1276	全局能力与项目侧栏分区；版本侧栏、固定工作区与绑定	Orca 提供应用栏和工作区列表，旧档缺失的开关补关闭。Monica 首次升级开启左侧导航和活动中心，在两种布局中加入项目和版本入口。
M037	工作区与版本侧栏	列表为空时也能打开工作区选项	按项目分组，筛选到没有匹配工作区，移开鼠标，打开工作区选项，改为无分组再清除筛选。再按状态和评审分组，用键盘进入选项，恢复后切换排序、卡片样式和主机范围。		桌面工作区列表		779 7733879886d	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 已在顶栏提供工作区选项，通常悬停后出现。Monica 将它保持可见。
M142	工作区与版本侧栏	悬停或用键盘找版本栏的帮助和新建按钮					1075	版本侧栏、固定工作区与绑定
M038	工作区与版本侧栏	按项目和主机筛选固定项、普通工作区与活动	从工作区选项与活动分别筛选项目、切换主机，再清除筛选。焦点移出输入框，按 Ctrl 或 ⌘ 加数字切换工作区。		本机两个项目各有普通和已固定工作树。归并和主机范围另需两台有同仓项目及活动的已授权主机，文件夹含同组与无关项。		625 996 1041 351 1096 1119	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 用仓库记录筛选。Monica 按项目合并各主机可见来源，工作区和活动共用项目选项。
M205	工作区与版本侧栏	选择项目层级样式	按项目分组，打开设置的外观页选择「强调」，查看项目和工作区，再切到其他分组并恢复默认。		桌面主窗口		1171 1201	工作区列表的主机分组与行展示；侧栏显示偏好	Orca 提供侧栏分组与卡片样式，Monica 另加按项目分组时的层级样式开关。
M039	工作区与版本侧栏	卡片标题只出现一次，悬停即可固定、睡眠或删除	切换默认卡片的分支显示，悬停或聚焦普通树和主树，对照右键菜单试固定、睡眠和删除，并检查改名中、删除中和主机不可达的卡片。		桌面		656 921 1151	版本侧栏、固定工作区与绑定；工作区列表的主机分组与行展示	Orca 默认卡片用修饰键切换快捷删除，Monica 直接提供删除操作并保留原生限制。
M040	工作区与版本侧栏	用「显示当前项」找回固定或折叠的工作区	选中绑定版本的工作树，折叠它所在的分组，点「显示当前项」。再分别试固定工作树和隐藏版本目录。分别开关应用栏和收起列表。让项目筛选排除当前工作区，再取消和确认调整。		桌面主窗口		777 1041 1147 1151 1203	版本侧栏、固定工作区与绑定	Orca 支持查找当前工作区和调整筛选，Monica 补齐版本目录和已固定区的定位。
M041	工作区与版本侧栏	按主机分组、隐藏版本目录，再从独立项目窗查看	打开工作区选项，按状态分组，切换合并显示多个主机。关闭显示版本目录，重启并在新窗口打开项目。回到主窗口，允许显示当前项并重启。		本机临时项目含已固定和未固定版本工作树。按主机分组需两台已授权主机及状态相同的工作区。		1037 1147 1151	工作区列表的主机分组与行展示；侧栏显示偏好	Orca 按主机分段并限制项目窗口范围。Monica 可跨主机合组，主窗版本目录开关不限制独立项目窗内的工作树。
M042	工作区与版本侧栏	切到第四版时露出版本标题，主动定位时展开到工作树	在有四个版本的项目中展开更多，折叠第四版并收起更多。从另一版切到第四版的固定树，再选第四版未固定的树，折叠后连续两次用「显示当前项」找回它。		本机项目，第四版已有合入计划，版本目录开启。		599 1151 777 319aa5dc16e	版本侧栏、固定工作区与绑定	Orca 定位工作区行，Monica 还需区分所属版本标题和版本中的具体工作树。
M043	工作区与版本侧栏	未合入计划排在前，改旧计划不打乱已合入顺序					725 23ed23b 704	版本侧栏、固定工作区与绑定
M044	工作区与版本侧栏	绑定、改绑和解除工作树，议题写回失败不留新绑定	右键工作树绑定版本，从版本目录改绑到另一版，再解除。分别试流程分支、已关联议题和普通树。对关联议题更改归属，查看议题和工作区。		绑定和解除用本机项目。议题读写用获授权的 GitHub 或 CodeHub 测试仓和只读对照账号。		389 441 809	版本侧栏、固定工作区与绑定；任务来源、详情与工作区开工	Orca 提供工作树及右键菜单，Monica 记录版本归属并按读回的议题写计划标签和标题。
M233	工作区与版本侧栏	只关闭同组右侧标签	分屏后右键中间的标签，选择「关闭右侧标签」，先取消再确认，最后查看最右标签的菜单。		桌面		1307	终端与工作区的分栏布局	Orca 已有按方向选择标签和批量确认，Monica 增加右键入口。
M045	工作区与版本侧栏	折叠版本栏后新建版本，重进计划和验收	折叠版本栏，点「＋」核对项目并创建版本。分别进入计划和验收，切走再回来，查看业务板和终端，使用分屏与历史。		本机两个独立项目，允许建立临时工作树。历史恢复需已有可恢复的原生会话。		275 437 996 389 441	版本侧栏、固定工作区与绑定；终端与工作区的分栏布局	Monica 根据项目筛选创建两个流程工作区，进入后沿用 Orca 原生终端和会话。
M160	工作区与版本侧栏	同名版本下打开工作树和任务不串项目	同时筛选两个有同名版本的独立项目，依次展开版本，进入各自绑定的工作树，查看版本任务，再从任务切回工作区。		本机两个独立项目。同名版本各有不同的绑定树和议题，任务核对需要可读的测试仓。		455 996 389	版本侧栏、固定工作区与绑定；终端与工作区的分栏布局	Orca 提供项目筛选和工作区切换，Monica 将项目身份带入版本目录和任务范围。
M046	工作区与版本侧栏	旧工作树保留资料，未绑定草稿不自动接管					685	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿
M047	工作区与版本侧栏	同版草稿选哪台主机，就在哪台读写					685 666	版本侧栏、固定工作区与绑定；团队配对、重连与访问等级
M048	工作区与版本侧栏	找回远端计划或验收分支，来源不明时停止	从版本行点击「初始化工作区」，检查计划和验收的目录、绑定与提交。再试两个远端同名、一个远端不可读，以及已绑定树改分支名后补齐另一棵缺失的树。		临时 Git 项目，本地没有目标分支或远端跟踪记录。可用本机临时仓库模拟多个 Git 远端。		547 730 298 389	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿	Orca 提供工作树创建，Monica 在创建前核对真实绑定与同名远端分支。
M161	工作区与版本侧栏	已打开的计划发现本机工作树被删除					730	版本侧栏、固定工作区与绑定；版本计划与验收的会话草稿
M049	计划与协作	同一份计划两处修改，冲突时由人选					265 266 283	版本材料与协作
M143	计划与协作	保存未结束时继续输入或切版					420	版本计划与验收的会话草稿
M050	计划与协作	重存旧计划保留额外字段，验收损坏不挡读计划					270 295 745	版本材料与协作
M051	计划与协作	计划目标按版本保存，任务按目标归类					272 276 277 399 441 771	版本材料与协作
M173	计划与协作	从本版计划回看固定的上版验收					276 277 382 394 441	版本材料与协作
M052	计划与协作	开始计划、开始验收和配置指标只预填草稿					270 279 288 433 521 505	版本计划与验收的会话草稿；版本匹配的 CLI 指南与 Skill 分发
M053	计划与协作	计划助手核对 GitHub 任务后提交评审					291 350 688 369	版本计划与验收的会话草稿；版本材料与协作
M165	计划与协作	CodeHub 计划和验收各自打开对应评审					283 350 399	版本材料与协作
M054	计划与协作	计划和验收分开批注，只清已发送的一屏					407 414 430 506	版本计划与验收的会话草稿
M055	计划与协作	收起再展开会话，保留栏宽和输入					348 513 1059	版本计划与验收的会话草稿；终端与工作区的分栏布局
M056	计划与协作	里程碑提审只提交排期文件					600 706	项目总览与里程碑
M057	验收与发布	切换工作树后核对固定计划，回看历史验收纪要					269 394 522 580 4a3ac72 441	验收与发布
M058	验收与发布	由人判定目标、确认和解锁验收纪要					269 279 290 394 522 667	验收与发布
M174	验收与发布	任务关闭或状态未知时仍能看原备注					394 420 633	验收与发布
M059	验收与发布	聚合并打开本版验收证据报告					532 584	验收与发布
M060	验收与发布	从验收页启动出包，下载平台最新制品					360 366	验收与发布；GitHub、CodeHub 与内部集成凭据
M061	验收与发布	打开原仓归档评审，核对版本发布状态					468 770	验收与发布；评审讨论与来源宿主
M062	验收与发布	向验收助手请求发布，授权后核对发布结果					378 394 468	验收与发布；桌面构建、包身份与签名
M063	指标与版本总览	配置项目指标，给本版目标设承诺					268 278 292 377 521 533	版本总览与项目级指标
M144	指标与版本总览	在计分表比较近 13 周的指标					1080 1087	版本总览与项目级指标
M164	指标与版本总览	记分牌优先对照本版计划的目标值					411 440 1087	版本总览与项目级指标
M064	指标与版本总览	分清指标还在读、没有样本和采集失败					294 295 900	版本总览与项目级指标
M065	指标与版本总览	计划和验收 PR 从创建到合入用了多久					277 292 645 1087	版本总览与项目级指标
M066	指标与版本总览	在项目墙和版本总览查看计划与验收进度					352 474 660 663	版本总览与项目级指标
M067	指标与版本总览	跨主机核对版本任务，按项目开关统计					573 633 666	版本总览与项目级指标；任务来源、详情与工作区开工
M196	指标与版本总览	点指标名称看所属特性的两张趋势图					1080 1087	版本总览与项目级指标
M068	任务与开工	项目、全局和版本各看哪些任务					244 267 356 896 913	任务来源与集成设置；任务页项目筛选
M069	任务与开工	补装 CodeHub 工具或登录 GitHub 后刷新任务					346 357 878 960 353 1109	Windows GitHub 任务身份；任务来源与集成设置
M070	任务与开工	重进项目后恢复 CodeHub 任务					357 9d4d8a2	任务来源与集成设置
M071	任务与开工	队友项目用本机账号读任务					642 878 143f433	任务来源、详情与工作区开工；团队配对、重连与访问等级
M072	任务与开工	跨平台搜任务，部分项目失败仍能看结果					449 464 a3a7bb3425 1105	任务来源、详情与工作区开工
M073	任务与开工	CodeHub 标签筛选和议题编辑					280 472 517 566 985 267 442 353	任务来源、详情与工作区开工
M074	任务与开工	Windows 长议题和长评论能完整读回					726 1011	CodeHub 任务和评审
M075	任务与开工	版本任务归属与关闭计数					373 633	任务来源、详情与工作区开工
M076	任务与开工	终端里按住 Alt 点链接，直接看任务详情					701 883 936	终端链接菜单与任务入口
M171	任务与开工	聊天里点议题或评审链接，选看任务详情或网页					701 883	终端链接菜单与任务入口
M145	任务与开工	终端文件在同组新标签打开	将终端单击行为设为显示操作，单击本地文件路径，选择「在新标签页中打开」。		桌面		928 936	终端链接菜单与任务入口	Orca 已能在终端同组打开文件，Monica 补齐文件菜单行的图标。
M077	任务与开工	从议题开工时保留任务与工作区标题					288 455 724 740 907 0934138e0df	任务来源、详情与工作区开工
M172	任务与开工	新建工作区时搜索并关联 CodeHub 议题					740 907	任务来源、详情与工作区开工
M166	任务与开工	从版本任务打开已有工作区或新开工					389	任务来源、详情与工作区开工
M146	任务与开工	给已有工作区补关联 CodeHub 议题					861	任务来源、详情与工作区开工
M078	评审与通知	从工作树发送评审并打开对应请求	分别右键带有开放、草稿、已关闭、已合入或状态未知 PR 的工作树，核对首次和重复打开的菜单与弹窗。另试开放的 CodeHub MR，实际邀请同事并从通知打开。		桌面，跨机投递另需配对主机和可访问的仓库		e3d4452 979 6b3fa14 ae65410	工作树发送评审；评审讨论与来源宿主	Orca 已在工作树卡片展示关联的 PR 和状态。Monica 的发送评审菜单沿用这份结果。
M178	评审与通知	不先连接也能选评审主机					1098	工作树发送评审；团队配对、重连与访问等级
M179	评审与通知	逐台核对代码和原型邀请是否送达					1098	工作树发送评审；团队配对、重连与访问等级
M180	评审与通知	按上次名单重发并换掉失效主机					1098	工作树发送评审；团队配对、重连与访问等级
M079	评审与通知	从个人仓向团队主仓提评审					919 1151	fork 项目向主仓评审
M080	评审与通知	查看 CodeHub 评审检查、文件和讨论					390 409 442 881 478	评审讨论与来源宿主；CodeHub 任务和评审
M081	评审与通知	删除待评审通知后还能收到新邀请					723	评审讨论与来源宿主
M082	评审与通知	只读同事提交原型批注，由持有人转给模型					756 772	网页批注的滚动锚点与草稿边界；评审讨论与来源宿主
M083	评审与通知	远程原型重开后加载样式和图片					902 1116	缺失目录入口文档的预览恢复
M207	共享主机	向配对主机委派智能体					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M208	共享主机	与配对主机上的智能体通信					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M209	共享主机	从本机检测远端智能体和模型					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M210	共享主机	清理工作区前核对配对主机的子工作区					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M211	共享主机	读写配对主机的 Markdown 标签页					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M212	共享主机	重启后保留配对主机的历史会话					693d89527c8	团队配对、重连与访问等级；原生 Bots 与内外部连接
M084	共享主机	重启后复制原配对地址	打开设置里的「共享此电脑」，生成访问链接，重启后从原行复制。另试撤销、到期和团队长期链接首次连接。		复制和撤销用本机专用配置与测试剪贴板，系统密钥库可用。团队首次连接需两台获授权的内网电脑和专用 WeLink 群。完整链接只在内存中比对，截图和报告不得包含地址或令牌。即使中途失败，也要清空用过的测试剪贴板、回收测试授权并恢复改动的测试群目录。		381 772 1117 1321	团队配对、重连与访问等级	Orca 可生成、校验和撤销配对链接。Monica 还用系统密钥库保管可找回的原链接，并让已发布的团队长期链接在重启后能接收首次连接。
M085	共享主机	掉线后找回原主机，手动断开后保持断开	在 Windows 重开客户端，打开已配对的远程工作区。分别试断网恢复、重新配对、主动断开后重启，再手动连接。		两台获授权的测试电脑，客户端使用 Windows。核对错误主机另需独立测试主机身份。网页版另用隔离浏览器。		503 592 718	团队配对、重连与访问等级	Orca 已有断网恢复、重新配对校验和 Windows 原生文件权限处理。Monica 另外记住直连主机的手动断开选择，桌面重启或网页重载后继续生效。
M086	共享主机	只替换选中的团队	在项目墙进入「团队设置」，打开一个已绑定团队，改动内容但先不保存。点「修改团队」，选一个群后分别试取消、读取失败和确认修改。		内网测试账号已登录 WeLink，能读取对应群和群空间。需两个已绑定的测试群、可替换的同名候选群、专用失败样本，以及可验证的已有主机连接。		795 823 926 1119 86979394838	团队配对、重连与访问等级	Orca 提供主机连接。按 WeLink 群选择团队、保存多份本机绑定和替换指定团队由 Monica 提供。
M087	共享主机	旧稿不能覆盖别人刚保存的群目录	在两台电脑同时打开同一群的团队设置，分别保存不同成员的地址，再用同一成员的两份草稿修改同一地址，保存失败后点「重试」并重新打开。		两台获授权的内网测试机、专用 WeLink 群和 OneBox 群空间。冲突用同一成员的两个登录配置。限流和读回失败需可控的测试服务。		772 793 1119 445420ca758 c878e00f24c	团队配对、重连与访问等级	Orca 管理主机连接。Monica 把成员主机和项目登记写入 WeLink 群空间，保存前核对并合并最新目录，保存后再确认。
M088	共享主机	发现同事的主机，不自动连接	从左下角主机浮窗搜索、切群和重试，再从状态栏菜单刷新团队主机。分别核对目录变慢、更新成功、限流和登录失效时的名单与连接。		两组专用 WeLink 群，访客和同事的两台测试主机。另备旧版个人直连记录、同名对照、可单独中断读取的群。状态栏另备可延迟名片和模拟目录错误的隔离环境。		772 850 1033 752 1119 1308 1320 fe237b394d2 1316	团队配对、重连与访问等级	Orca 保存并连接远程主机。Monica 还从多个 WeLink 群发现设备、按来源筛选和刷新记录，不替用户发起连接。
M089	共享主机	在主机名旁看只读权限	首次进入只读工作区，缩窄窗口，切到旧主机再切回，重启后查看说明，请主人在线切换权限。		两台获授权的测试机，同一隔离配置可重启。另需能访问但不回报权限的旧主机版本。		862	远程工作区的持续只读	Orca 提供远程主机状态。Monica 在当前工作区核实权限后，在底部显示主机名、只读标识和说明。
M090	共享主机	群目录加载失败后恢复读取	从项目墙打开团队设置，断网后恢复读取。分别在查到成员后第 30 秒和第 61 秒重开同群，再用已登录的 W3 账号打开会话过期的群列表。		内网		c8362461170 3bfac7bd318 901 bcd5ad61ca9 eb724f10ead 1097 1119 c878e00f24c 78f7e85bf1f 06b3a2b65c2 1bf3ccc770c	团队配对、重连与访问等级	Orca 没有 WeLink 群目录。Monica 保留已绑定群，按账号复用成员名单，重新读取群空间目录。
M091	共享主机	查看团队成员，在线切换权限	持有人在共享此电脑里查看原有成员，给在线成员单独升权再降权，核对终端、可选主机和访问日志，分别撤销设备与链接。		使用获授权的测试主机及独立客户端。甲乙分别用不同的 WeLink 成员账号连接同一群，丙使用另一群的独立账号。		b6442465af3 397c4ee60e6 985cdcd7374 1117 1151 1218 32e20f2760a 87d26fb9c58	团队配对、重连与访问等级；远程工作区的持续只读	Orca 管理共享链接。Monica 在链接下按成员显示授权，实时控制访问级别，并在主机侧拒绝只读成员的敏感操作。
M092	共享主机	只读操作被拒时，在原处说明结果	先以完全访问打开同事的工作区，降为只读后发送消息、处理待办、提交已打开的创建表单，再观察后台刷新。		双机		397c4ee60e6	远程工作区的持续只读	Orca 返回远程操作错误。Monica 分辨主机只读拒绝，在主动操作处说明失败，保留可继续编辑的消息。
M204	共享主机	切回远程文件时能读到主机上的新内容					c5ee753	团队配对、重连与访问等级
M193	共享主机	用群 ID 和群空间 ID 核对绑定	在项目墙打开「团队设置」，按群 ID 分别选两个同名群，核对详情并进入「修改团队」。		内网专用账号已绑定两个同名 WeLink 群，群号和群空间号均不同，两份目录可读。		1097 1119 7733879886d	团队配对、重连与访问等级	Orca 管理主机连接。Monica 在项目墙区分同名群，并把群和存放目录的群空间一起展示。
M194	共享主机	只读同伴只能列出团队类型的项目	同伴以只读权限连接，在「工作区选项 → 选择范围 → 项目」查看主机项目。主机先移除群登记，再改成个人项目，每次刷新核对。		两台获授权的测试电脑，主机有带不同图标的团队、个人和未设置类型的项目，可独立读回项目列表响应。		1096 1117 1119	远程工作区的持续只读	Orca 按连接权限提供项目列表。Monica 在主机端为团队只读连接另行筛选项目和图标，群目录只决定分区。
M093	工作树交接	把未推送的提交和本地改动一起复制到另一台机器	右击单棵工作树，选「复制到其他机器…」，选定同仓项目，按默认方式复制并启动。		有远端身份的 Git 工作树。实际传输用授权配对的可读来源和可写目标，使用无敏感内容的临时仓。		995 1007	跨主机复制并继续	Orca 有工作树菜单和会话交接，未提供从只读主机导出完整现场并在另一台主机建树的流程。
M094	工作树交接	只带走会话，从目标分支重新开始	在「复制并继续」里改选「仅交接会话」，选择来源会话、目标起始分支和智能体，交接并启动。		配对测试主机，同仓目标可建树且可启动授权智能体，来源有可读历史。		1007 1019 1117 1151	跨主机复制并继续	Orca 能在另一智能体继续会话，Monica 增加跨主机只传会话、从目标项目建树和中文交接。
M095	工作树交接	并行复制工作树，Bot 接管失败后原地重试	从不同工作树向同一项目发起复制，选择交给 Bot，遇到拒绝时从通知重试接管。		两台授权测试主机，同仓目标可写并有测试 Bot，可核对目标建树和会话历史。		1007 1018	跨主机复制并继续	Orca 有交给 Bot 和新会话入口，Monica 在复制时异步启动并隔离并发任务与接管重试。
M215	内置浏览器	Markdown 文件预览显示内嵌图片	打开 Markdown 文件预览，对照 Markdown 和 HTML 两种内嵌图片，再检查非图片数据和跳转链接。		本机工作树。准备 Base64 编码的 SVG、PNG、JPEG、GIF、WebP 或 AVIF 图片和普通链接。		1263	链接和文件预览的侧边标签页	Orca v1.4.310 的 Markdown 文件预览过滤内嵌数据。Monica 只为指定的 Base64 图片来源放行。
M096	内置浏览器	链接与 HTML 预览的展示位置	在「设置 → 浏览器 → 链接与预览展示方式」切换当前窗格和分屏，分别从编辑器预览、文件树右键、验收报告和状态栏常用链接打开。再用旧配置升级并重启。		桌面内置浏览器，准备本地 HTML、验收报告和项目常用链接。另备旧版开启、关闭分屏的配置。		674 681 917 1128 1198	链接和文件预览的侧边标签页	Orca 默认分屏，支持选择标签页或分屏。Monica 默认在当前窗格打开，并迁移旧开关。
M147	内置浏览器	按项目保存的状态栏常用链接	在状态栏右键启用「常用链接」，在两个项目分别新增链接，来回切换。再试打开、复制、编辑、删除，每次修改后重开列表，重启后复核两个项目。		桌面，两个有写权限的项目		681	常用链接的状态栏入口	Monica 在 Orca 状态栏挂载常用链接，按项目读写 .bw/quick-links.json。
M097	内置浏览器	聊天里的 HTML 和 Markdown 在哪打开	从聊天依次点击本地 HTML 与 Markdown，切换展示方式后重试。再在文件打开过程中切到另一工作树点击新文件。		桌面原生聊天，本地工作树，内置浏览器可用。准备同名但正文不同的文件。		1014 1128 1198	链接和文件预览的侧边标签页	Orca 按通用链接偏好打开 HTML，文件默认在旁边打开。Monica 聊天优先在应用内看 HTML，文件跟随展示设置。
M098	内置浏览器	站点图标随网页切换					579 592	内置浏览器导航与刷新
M099	内置浏览器	F5 刷新当前网页	点一下内置网页正文，分别按 F5 和 Ctrl+R（Mac 用 Cmd+R）。再编辑地址，先不提交，按 F5。		桌面内置浏览器，默认快捷键，网页正文能区分刷新前后。		722 1104	内置浏览器导航与刷新	Orca 默认用 Ctrl+R（Mac 用 Cmd+R）。Monica 额外允许单按 F5 刷新网页。
M100	内置浏览器	内网站点证书确认	在内置浏览器访问签发机构未获信任的测试域名，核对证书后分别尝试临时继续与永久信任。重启后在设置的浏览器页面导入和撤销测试证书。		隔离本机配置和专用 HTTPS 服务。准备回环与普通测试域名、可替换证书和测试 CA。只使用测试证书，不改系统信任。		379 406 969 1247	HTTPS 站点证书确认	Orca v1.4.310 已支持回环地址的会话级继续。Monica 允许普通 HTTPS 域名确认，增加站点信任、证书导入和撤销。
M101	内置浏览器	首次引导和新标签页说明如何保持登录	在首次浏览器引导中查看「保持登录」。打开新标签页，悬停「导入浏览器数据」，再点开入口。		桌面新配置，显示登录引导和导入提示。只核对说明和入口，不要求登录或导入真实数据。		929	内置浏览器首次登录引导	Orca 首次提示介绍导入，新标签提示提供设置路径。Monica 补充直接登录和当前配置内保留登录的说明。
M102	网页批注	在地址栏一键开关网页批注					1060 1114	网页批注的滚动锚点与草稿边界
M103	网页批注	滚动时跟随目标，刷新后找回批注					579 711	网页批注的滚动锚点与草稿边界
M162	网页批注	核对会话收到的网页来源、选文和意见					579	网页批注的滚动锚点与草稿边界
M148	网页批注	收起批注托盘后继续操作网页					511 579	网页批注的滚动锚点与草稿边界
M104	网页批注	把批注带到改进会话，等人发送					784 800 910 1048 797	网页批注的滚动锚点与草稿边界；会话筛选与批注发送
M105	发布与评审工件	发布机关机后仍能看，删除分享后旧链接失效					682 691 987	自管产物分享与链接批注
M167	发布与评审工件	在曾受阻的网段分别验证分享和用量上报					987	自管产物分享与链接批注；Monica 使用上报与同意设置
M106	发布与评审工件	分享的页面带上样式、字体、图片和脚本					794 851 866 3979242 1116	自管产物分享与链接批注
M168	发布与评审工件	图片打包后超过上限时明确提示					851	自管产物分享与链接批注
M107	发布与评审工件	首次分享与更新成功后自动复制本次链接					1034 1117 1216	自管产物分享与链接批注
M108	发布与评审工件	换浏览器后仍能管理自己的批注					763 963	自管产物分享与链接批注
M109	发布与评审工件	逐个元素写批注，换目标后能找回草稿					953 1068	自管产物分享与链接批注
M149	发布与评审工件	第一次批注就能点选元素并就近填写					804	自管产物分享与链接批注
M110	发布与评审工件	在分享页找到批注目标，在两端复制清单					855 941 1062 1130	自管产物分享与链接批注
M111	智能体与历史	搜索未安装的智能体，断网后接着安装					860 942 1048	托管 Agent 运行时恢复
M150	智能体与历史	从侧栏查看哪些智能体需要处理					785	Agent 看板的启用入口
M151	智能体与历史	在活动中心筛选不同工作区的请求					957 1277	Activity 收件箱
M112	智能体与历史	按主机找回已卸载智能体的会话					1048 939	会话筛选与批注发送
M170	智能体与历史	切换 Windows 上的 Antigravity 账户后核对登录身份					1083 1117	Windows Antigravity 凭据目标兼容
M181	智能体与历史	为新 Antigravity 聊天开关请求优化					1091	Antigravity 请求优化
M182	智能体与历史	长对话复用前文，减少传输量					1091	Antigravity 请求优化
M183	智能体与历史	按上下文长度自动压缩后继续发送					1091	Antigravity 请求优化
M184	智能体与历史	关闭按长度压缩后，过大的请求与多图上下文仍受传输预算保护					1091	Antigravity 请求优化
M185	智能体与历史	查看并清空 Antigravity 请求诊断					1091	Antigravity 请求优化
M201	智能体与历史	在主窗口管理模型提供商，副窗只看脱敏状态					1129 1117	智能体模型接入
M202	智能体与历史	为已安装的智能体换模型，再恢复原配置					1129 1117	智能体模型接入
M203	智能体与历史	模型接入确认前配置被改，保护外部修改					1129 1117	智能体模型接入
M113	智能体与历史	在 Windows 启动 DSH，重启后回到原目录继续					581 939 1151	DSH 启动与 Windows 历史恢复
M152	智能体与历史	从超长 DSH 日志续回原会话					939	DSH 启动与 Windows 历史恢复
M114	智能体与历史	从终端启动 CodeAgent 并续回原会话					964	CodeAgent 终端启动与历史恢复
M115	智能体与历史	重启后关闭远端文件，保留本地草稿					393 631	团队配对、重连与访问等级
M153	智能体与历史	切换工作树后分栏和键盘输入回到原终端					785	终端与工作区的分栏布局
M195	智能体与历史	不重启 Monica，让新终端和智能体读到 Windows 环境变化					1071	Windows 本机环境变量刷新
M116	Cursor 与 Claude	Windows 上 Cursor 和 Claude 共用工具钩子					975 578	Windows Cursor 读取 Claude 共享钩子
M117	Cursor 与 Claude	Windows 上 Cursor 沿用企业证书					959	Windows Cursor 系统证书配置
M118	Cursor 与 Claude	Cursor 用量归属和历史会话续接					578 1151	Cursor 额度的执行账户归属
M119	Codex	托管目录太深时仍能启动 Codex					646	Codex 托管配置与历史读取
M120	Codex	设置 Codex 每次请求的上传上限					990 998 1047 1126	Codex 请求优化
M121	Codex	查看每次 Codex 请求的优化诊断					1002 1027 1058 1126	Codex 请求优化
M175	Codex	代理认证暂时失败时等待重连，避免重复发送					1086 1126	Codex 请求优化
M176	Codex	等满一分钟看出 Codex 正在做什么					1086 1126 1124	Codex 原生会话重试提示
M122	Codex	借用局域网设备的 Codex 额度与出口					1056 74690c5 1141	Codex 局域网共享
M123	Bots 与自动化	分辨不同主机上的同名 Bot	在侧栏展开 Bots，对照同名助手的序号和主机名，筛选主机，再切换紧凑模式并展开一位助手。		本机准备不同名助手。同名助手分布在已配对的不同主机上。		785 830 905 906	原生 Bots 与内外部连接；同名 Bot 的显示身份；紧凑模式的 Bot 聊天行	Orca 提供 Bot 和群列表。Monica 增加多主机标识、主机筛选、重名序号和紧凑模式下的独立折叠。
M206	Bots 与自动化	与配对主机的 Bot 建群					693d89527c8	原生 Bots 与内外部连接
M169	Bots 与自动化	在配对主机上管理原群					785 1123	原生 Bots 与内外部连接
M189	Bots 与自动化	从群聊和侧栏查看全体成员					1111 1121	原生 Bots 与内外部连接
M124	Bots 与自动化	从 Bot 连接器进入本机集成	打开 Bot 设置，分别从「连接器」和空的「谁可以提问」打开本机集成。再查看 Bot 侧面板的连接器。		桌面。准备可编辑的本机 Bot，远端和只读场景另需配对或共享。		822 892	Bot 连接器与集成映射	Orca 提供连接器和账号管理。Monica 的 Bot 入口说明集成归属，仅可编辑的本机 Bot 可跳到本机集成。
M125	Bots 与自动化	聊天与 Bot 分别授权 MCP 工具	在执行机的 MCP 设置中启用工具，指定工作区，再比较两个工作区的新聊天。在一个 Bot 的工具设置中启用主机 MCP 服务，对照另一个未启用的 Bot。		使用隔离主机、两个工作区、两个 Bot 和仅回报固定测试值的工具。		822 892 957	原生 Bots 与内外部连接；Bot 连接器与集成映射	Orca v1.4.310 已按启用状态与工作区筛选宿主工具，Bot 另行授权。Monica 沿用此范围。
M214	Bots 与自动化	启动助手会话时更新未改过的内置技能					1222	原生 Bots 与内外部连接
M187	Bots 与自动化	用指定 WeLink 助手主动发消息					1100 1222 1328	本机 Bot 接入 WeLink
M126	Bots 与自动化	多个 Bot 分别收发 WeLink 消息	从模板库选择 WeLink 项目助手并选本机项目。为已有 Bot 和空白 Bot 在各自的 WeLink 设置中配置助手，分别发消息，再暂停、恢复和重启。发送图片、混合附件和失效附件，核对原群的对应回复。		表单可用临时项目。收发需授权的内网测试助手、不同测试会话和独立配置。		944 971 1055 1222	本机 Bot 接入 WeLink	Orca 提供 Bot 与模板。Monica 增加逐个 Bot 的 WeLink 接入、项目绑定和会话续接。
M154	Bots 与自动化	在窄窗配置 WeLink 并看连接状态					1078	本机 Bot 接入 WeLink
M186	Bots 与自动化	WeLink 群聊按发送者并行					1030 1222 5211ea88a1 1294	本机 Bot 接入 WeLink
M127	Bots 与自动化	让 Bot 评审 GitHub PR 和 CodeHub MR	从模板库搜索 CodeHub，选择 PR / MR 评审并查看携带的技能。在聊天中提及 Bot 或从工作树交给 Bot，明确要求评审。		模板可在隔离本机查看。真实评审需有授权的测试项目、模型、执行机 CLI 登录及评论权限。		1029	Bot 评审模板	Orca 有通用 PR 评审模板。Monica 另提供用户指定目标的 GitHub 和 CodeHub 评审模板。
M128	Bots 与自动化	Monica Fix 定时逐单维护项目					820	原生 Bots 与内外部连接
M129	Bots 与自动化	按授权方筛选自动化主机					652 890	原生自动化草稿与单次运行
M188	Bots 与自动化	把本机技能复制给代理或交给 Bot 引用					1099	本机技能复用
M130	Bots 与自动化	保存后才创建计划和验收自动化					270 826	原生自动化草稿与单次运行；版本计划与验收的会话草稿
M131	Bots 与自动化	核对安装版指南和三个工作流的随包技能					297 298 521 810 238	版本匹配的 CLI 指南与 Skill 分发
M132	会议与纪要	用 WeLink 会议助手预订单场会议					822 968	固定例会准备与纪要
M133	会议与纪要	保存例会安排，确认本次订会和纪要草稿					968	固定例会准备与纪要
M134	会议与纪要	从同一会议的多段录制中选取转写					689 9c70305 1117	会议助手与版本纪要
M135	会议与纪要	整理计划和验收纪要，把验收纪要写入会议草稿					410 507 522 1117	会议助手与版本纪要
M190	Codex	重启后复用同一 Codex 会话的摘要					1126 1132	Codex 请求优化
M191	Codex	长会话交接					785 1126 1132 1124 1142	Codex 原生会话重试提示
M198	共享主机	一次连接多个群，只重试失败的群	首次连接团队时跨搜索词多选群，分别试全部成功、部分失败和全部失败。重试后重启，再尝试追加已有群。		内网专用 W3、WeLink 身份和可控测试群。能在选群解析成功后单独让指定群的目录读取失败，并核对每次提交读取了哪些群。		1119	团队配对、重连与访问等级	Orca 管理主机配对。Monica 允许一次绑定多个 WeLink 群，逐群保存读回成功的绑定。
M199	共享主机	登记到哪个群，就在哪个群展示项目	在项目墙的「团队设置」向不同群登记同仓项目，切换主机查看各群的卡片。再试并发修改、登记受限和写后无法确认。		分区可用本机两个临时项目。群登记需内网专用 WeLink 群、可读写的群空间及两台已授权主机。异常用可控测试目录。		1119 1256 1300 1331	团队配对、重连与访问等级	Orca 提供仓库和主机来源，Monica 按每个群的登记目录归并墙卡，并在保存前后校验目录。
M200	共享主机	按团队、主机和项目一起筛工作区	在主窗口「版本工作区」打开「工作区选项」，组合选择团队、主机、项目，再分别打开不同主机的同名工作树。		内网两台已授权测试主机、两个已绑定的群。同仓不同主机有同名分支和可区分的文件。		1119	团队配对、重连与访问等级	Orca 提供工作树列表和原有筛选，Monica 在工作区选项中加入团队，按登记来源限定列表。
M213	智能体与历史	在 Claude 用量面板查看建木账户的上游剩余额度					1240 1241	智能体模型接入
M236	安装与升级	Windows 上区分 Monica 与 Orca 窗口	启动 Windows 安装版 Monica，打开副窗口并刷新标题，对照本安装和其他目标的旧快捷方式。		Windows		4a89a1b4615	桌面构建、包身份与签名；Monica 显示名与版本身份	Orca v1.4.310 使用 Orca 名称和 com.stablyai.orca，Monica 按自身安装标识分组。
M235	Bots 与自动化	Bot 主聊天清理已退出残留运行并保护存活任务下的 /clear	打开 Bot 主聊天，制造停止结果不明的本机后台运行，将同一运行推进到一小时后再试停止并输入 /clear；确认该进程退出后重试停止和 /clear；另对照活跃回合、查询失败及仅余空标记的情况。		桌面		1323	Bot 主聊天后台运行清理与 /clear 恢复	Orca v1.4.310 的当前运行栏会过滤超过一小时的未知态；Monica 保留本机未结清运行的重试入口，不把超时视为已退出。
`
