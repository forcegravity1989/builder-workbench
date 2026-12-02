# Claude Warm for Orca

- Claude Warm（象牙） (light) — `themes/ivory.json`
- Claude Warm · 终端 (light terminal) — `terminal/light.json`

在 Workbench「设置 → 外观」里选择界面主题「Claude Warm（象牙）」；同名的终端配色「Claude Warm · 终端」会一并可选，用于浅色终端。

## 配色思路

以 GitHub Light High Contrast 为基准：文字 / 线条 / 主色 / 链接全部保留
`#0E1116` / `#20252C` / `#055D20` / `#0349B4`，只把「面 / 填充」统一暖化为象牙色：

- 背景 `#FBFAF6`，卡片 / 侧栏 `#F5F3EC`，浮层 / 编辑器 `#F8F5EC`
- 次级 `#DDD6C5`，悬停 `#EFE9DB`

状态徽章与 tooltip 保持 Orca 原生，不改。

## Attribution

配色衍生自 GitHub 的 VS Code 主题 [GitHub Theme](https://github.com/primer/github-vscode-theme)（GitHub Light High Contrast，MIT）。上游许可声明保留在 [LICENSE](LICENSE)。
