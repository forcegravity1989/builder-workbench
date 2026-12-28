# 记分牌分域快照与内网 Bot 对接契约（`bw/metrics-snapshot/v1`）

> **读者与时机**：配置或运维内网多人协作指标定时回写 Bot、扩展新采集域或排查快照校验失败时读取。
> **职责与边界**：本文只规定 `.bw/metrics/snapshots/` 目录的分域文件规范、JSON Schema、独立采集/校验/写入命令与提交防冲突规则；记分牌产品交互与指标业务定义见 [spec.md](spec.md) 与 `.bw/metrics.toml`。

## 1. 分域目录规范

快照固化在主干 `main` 的 `.bw/metrics/snapshots/` 目录，按采集域拆文件，公网与内网通道互不触碰同一文件：

| 文件路径                                  | 采集域 (`sourceDomain`) | 覆盖指标                                        | 回写通道                                                   |
| ----------------------------------------- | ----------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| `.bw/metrics/snapshots/pr-delivery.json`  | `pr-delivery`           | `PR 合入周期（P50）`、`PR 首检/首评耗时（P50）` | GitHub Actions（`.github/workflows/metrics-snapshot.yml`） |
| `.bw/metrics/snapshots/version-ops.json`  | `version-ops`           | `版本端到端周期`、`版本关键节点留痕率`          | GitHub Actions（`.github/workflows/metrics-snapshot.yml`） |
| `.bw/metrics/snapshots/collab-usage.json` | `collab-usage`          | `多人协作周调用量`、`活跃协作特性数`            | 内网定时 Bot（仅触碰此域文件）                             |
| `.bw/metrics/snapshots/manifest.json`     | 索引（可选）            | 各域 `generatedAt`、`sha256` 与指标名清单       | 可选随写入刷新，客户端不强依赖                             |

## 2. 快照 JSON Schema（`bw/metrics-snapshot/v1`）

`collab-usage.json` 标准载荷示例（其余域结构完全一致）：

```json
{
  "schema": "bw/metrics-snapshot/v1",
  "sourceDomain": "collab-usage",
  "generatedAt": "2026-12-23T06:00:00+08:00",
  "timezone": "Asia/Shanghai",
  "generator": {
    "mode": "bot",
    "scriptRevision": "sha256:<optional>"
  },
  "dataTarget": {
    "repository": "forcegravity1989/builder-workbench",
    "dataCommit": "<40-char-sha>",
    "configurationCommit": "<40-char-sha>"
  },
  "freshnessPolicy": {
    "staleAfterHours": 36
  },
  "metrics": [
    {
      "name": "多人协作周调用量",
      "definitionHash": "sha256:<optional-from-metrics-toml>",
      "unit": "次",
      "status": "ready",
      "note": null,
      "series": {
        "week": [
          {
            "week": "2026-W50",
            "value": 118,
            "sub": "协作活跃占比 42.5%（17/40 人）",
            "detail": "周调用 118 次 · 协作活跃占比 42.5%（17/40 人） · 活跃特性 5/11"
          },
          {
            "week": "2026-W52",
            "value": 64,
            "sub": "协作活跃占比 35.0%（14/40 人）",
            "detail": "周调用 64 次 · 本周截至 12-23 06:00",
            "coverage": {
              "start": "2026-12-21T00:00:00+08:00",
              "end": "2026-12-23T06:00:00+08:00"
            }
          }
        ]
      }
    },
    {
      "name": "活跃协作特性数",
      "unit": "/11",
      "status": "ready",
      "note": null,
      "series": {
        "week": [
          {
            "week": "2026-W50",
            "value": 5,
            "sub": "共享→会话转化 75.0%（9/12）",
            "detail": "活跃协作特性 5/11 · 共享→会话转化 75.0%（9/12）"
          }
        ]
      }
    }
  ]
}
```

### 字段硬约束

- `schema`：固定 `"bw/metrics-snapshot/v1"`。
- `sourceDomain`：小写字母/数字/`-`/`_`，必须与文件名（不含 `.json`）一致。
- `generatedAt`：带时区偏移的 ISO 8601 时间戳（如 `+08:00` 或 `Z`）。
- `timezone`：合法 IANA 时区（默认 `Asia/Shanghai`）。
- `metrics[].name`：必须与 `.bw/metrics.toml` 中的指标 `name` 完全一致，同一文件内不可重复。
- `metrics[].series.week[]`：每条点位须包含 `week`（`YYYY-Www`）与有限数值或非空字符串 `value`；不可有重复周桶；进行中的自然周须携带 `coverage.start` 与 `coverage.end`（带时区 ISO 8601），无样本的周直接省略，绝不补 `0`。
- 不写入红绿灯颜色字段：红绿灯由客户端结合版本目标或 `.bw/metrics.toml` 的 `target` 实时推导。

## 3. 内网 Bot 两种接入命令

脚本入口：`.bw/scripts/metrics-snapshot.py`（Python 3.11+，Windows 需安装 `tzdata`）。

### 方式 A：直接调用脚本采集并写入（推荐）

在内网定时任务/Bot 环境中配置遥测口令（或本地 `usage-batches` 目录）：

```bash
export BW_SHARE_OPERATIONS_PASSWORD="<your-operations-password>"
# 可选：export BW_SHARE_OPERATIONS_URL="<internal-telemetry-base-url>"
# 或使用本地数据目录：export BW_SHARE_USAGE_DATA_DIR="/path/to/usage-data"

python .bw/scripts/metrics-snapshot.py collect \
  --domain collab-usage \
  --weeks 26 \
  --timezone Asia/Shanghai \
  --mode bot \
  --skip-if-unchanged
```

### 方式 B：Bot 自行组装 JSON 后通过契约写入

如果 Bot 已自行汇总出 `bw/metrics-snapshot/v1` JSON，使用 `write-domain` 校验并原子落盘：

```bash
python .bw/scripts/metrics-snapshot.py write-domain \
  --domain collab-usage \
  --input /tmp/collab-usage.json \
  --skip-if-unchanged
```

### 校验命令（提交前必跑）

```bash
python .bw/scripts/metrics-snapshot.py validate --file .bw/metrics/snapshots/collab-usage.json --domain collab-usage
```

校验通过退出码为 `0`；字段不合规范时退出码为 `2` 并在 stderr 逐条列出问题。

## 4. Bot 提交与防冲突规范

1. **只暂存自己的域文件**：`git add .bw/metrics/snapshots/collab-usage.json`（不修改 `pr-delivery.json`、`version-ops.json`，不强制改 `manifest.json`，从而与 GitHub Actions 物理零冲突）。
2. **无变更不提交**：使用 `--skip-if-unchanged`，`git diff --cached --quiet` 为真时直接结束。
3. **提交信息带 `[skip ci]`**：
   ```text
   chore(metrics): refresh collab-usage snapshot [skip ci]
   ```
4. **推前 rebase 重试**：推送 `main` 前执行 `git fetch origin main && git rebase origin/main`，遇并发冲突最多重试 3 次。
5. **凭据隔离**：运营遥测口令仅保存在 Bot 运行环境的安全凭据中，绝不写入仓库文件或客户端配置。
