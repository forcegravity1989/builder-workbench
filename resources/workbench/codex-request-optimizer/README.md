# Windows 独立读图工具来源

供维护 Monica 请求优化的开发者在更新读图工具时核对来源。更新固定版本、文件或本地适配时同步本表，产品行为以特性规格为准。

来源为 [codex-request-optimizer](https://github.com/qzz1008-glitch/codex-request-optimizer/tree/d9fa3ad908a28727676c43525bcb9d6c9470440b) 的提交 d9fa3ad908a28727676c43525bcb9d6c9470440b。许可随本目录的 LICENSE 分发。

| 本地文件                | 上游路径                                 | 本地差异 |
| ----------------------- | ---------------------------------------- | -------- |
| isolated_image_tool.ps1 | packet_inspector/isolated_image_tool.ps1 | 原样引入 |
| compress_image.ps1      | packet_inspector/compress_image.ps1      | 原样引入 |

两份脚本必须位于同一目录。前者通过 stdio 提供 analyze_image；后者处理独立会话所需的图片尺寸与大小。更新时核对 MCP 初始化、工具自述、单张图的文字回传和子会话退出清理。
