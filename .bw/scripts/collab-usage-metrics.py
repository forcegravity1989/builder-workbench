#!/usr/bin/env python3
"""多人协作优化 —— 可回溯指标采集脚本 (retro = true)。

对接 Monica 运营遥测数据（services/bw-share 提供的 /api/usage-summary 或本地 usage-batches）。
支持两个指标 (--metric):
- weekly-calls: 多人协作特性周调用总量 (次/周) + 副指标 协作活跃人数占比 (%)
- active-features: 活跃协作特性数 / 已上线协作特性总数 (/11) + 副指标 共享主机→开启会话转化率 (%)

协作特性清单 (共 11 项，与 services/bw-share/usage-action-catalog.json 对齐):
- 分享与协作 (9 项): host.share_enable, host.connect, artifact.share, artifact.update,
  session.create_shared, host.project_open, worktree.create_shared,
  host.project_regroup, artifact.unshare
- 项目/评审协作 (2 项): review.request, review.notes_send

数据源优先级:
1. 环境变量 BW_SHARE_USAGE_DATA_DIR 指向的本地 usage-batches 根目录；
2. 环境变量 BW_SHARE_OPERATIONS_PASSWORD 认证访问
   {BW_SHARE_OPERATIONS_URL}/api/usage-summary (默认 https://ai.maas.gts.huawei.com/monica)。
未配置本地目录与口令时，以退出码 0 返回空 points 与中性提示 note，不伪造数字、不触发采集失败告警；
已配置口令但认证失败、网络故障或目录异常时，以退出码 2 返回明确诊断。
"""

import argparse
import base64
import datetime as dt
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_OPERATIONS_BASE_URL = "https://ai.maas.gts.huawei.com/monica"
INTERNAL_GATEWAY_HOST = "ai.maas.gts.huawei.com"

COLLAB_ACTIONS: tuple[tuple[str, str], ...] = (
    ("host.share_enable", "开启主机网络共享"),
    ("host.connect", "连接共享主机"),
    ("artifact.share", "分享工件"),
    ("artifact.update", "更新已分享工件"),
    ("session.create_shared", "在共享主机开启会话"),
    ("host.project_open", "查看共享主机项目"),
    ("worktree.create_shared", "在共享主机创建工作树"),
    ("host.project_regroup", "调整共享主机项目分组"),
    ("artifact.unshare", "撤销工件分享"),
    ("review.request", "发起评审通知"),
    ("review.notes_send", "向 Agent 发送评审意见"),
)
COLLAB_ACTION_IDS = {action_id for action_id, _ in COLLAB_ACTIONS}
COLLAB_ACTION_NAMES = dict(COLLAB_ACTIONS)
TOTAL_COLLAB_FEATURES = len(COLLAB_ACTIONS)


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(2)


def coverage_if_partial(
    span_start: dt.datetime,
    span_end: dt.datetime,
    natural_start: dt.datetime,
    natural_end: dt.datetime,
    now: dt.datetime,
) -> dict | None:
    if span_start == natural_start and span_end == natural_end and span_end <= now:
        return None
    return {
        "start": span_start.isoformat(timespec="seconds"),
        "end": min(span_end, now).isoformat(timespec="seconds"),
    }


def iter_buckets(granularity: str, since: dt.date, until: dt.date, tz: ZoneInfo):
    if granularity == "week":
        monday = since - dt.timedelta(days=since.weekday())
        while monday < until:
            week_end = monday + dt.timedelta(days=7)
            iso = monday.isocalendar()
            yield (
                "week",
                f"{iso.year}-W{iso.week:02d}",
                max(monday, since),
                min(week_end, until),
                dt.datetime.combine(max(monday, since), dt.time.min, tz),
                dt.datetime.combine(min(week_end, until), dt.time.min, tz),
                dt.datetime.combine(monday, dt.time.min, tz),
                dt.datetime.combine(week_end, dt.time.min, tz),
            )
            monday = week_end
    else:
        day = since
        while day < until:
            next_day = day + dt.timedelta(days=1)
            start = dt.datetime.combine(day, dt.time.min, tz)
            end = dt.datetime.combine(next_day, dt.time.min, tz)
            yield ("day", day.isoformat(), day, next_day, start, end, start, end)
            day = next_day


def fetch_usage_summary(
    base_url: str, password: str, start_day: str, end_day: str
) -> dict:
    base = base_url.rstrip("/")
    url = f"{base}/api/usage-summary?start={urllib.parse.quote(start_day)}&end={urllib.parse.quote(end_day)}"
    parsed = urllib.parse.urlparse(url)
    token = base64.b64encode(f"operations:{password}".encode("utf-8")).decode("ascii")
    req = urllib.request.Request(
        url,
        headers={
            "Authorization": f"Basic {token}",
            "Accept": "application/json",
        },
    )
    context = (
        ssl._create_unverified_context()
        if parsed.hostname == INTERNAL_GATEWAY_HOST
        else None
    )
    try:
        with urllib.request.urlopen(req, context=context, timeout=12) as resp:
            body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as err:
        if err.code in (401, 403):
            die(f"运营看板认证失败（HTTP {err.code}），请核对 BW_SHARE_OPERATIONS_PASSWORD")
        if err.code == 404:
            die(f"运营看板汇总接口未开启（HTTP 404）：{url}")
        die(f"运营看板接口返回 HTTP {err.code}：{err.reason}")
    except (urllib.error.URLError, TimeoutError, OSError) as err:
        die(f"无法连接运营看板接口（内网不可达或离线）：{err}")
    try:
        data = json.loads(body)
    except json.JSONDecodeError:
        die("运营看板返回内容不是合法 JSON")
    if not isinstance(data, dict):
        die("运营看板返回结构异常")
    return data


def match_local_collab_actions(row: dict) -> list[str]:
    event = row.get("event")
    attrs = row.get("attributes") or {}
    if not isinstance(attrs, dict):
        attrs = {}
    matched: list[str] = []
    if event == "bw_usage_action":
        action_id = attrs.get("action_id")
        if action_id in COLLAB_ACTION_IDS:
            matched.append(action_id)
        if action_id == "worktree.create" and attrs.get("host_type") == "shared":
            matched.append("worktree.create_shared")
        if action_id == "session.create" and attrs.get("host_type") == "shared":
            matched.append("session.create_shared")
    elif event == "agent_started":
        if (
            attrs.get("request_kind") == "new"
            and attrs.get("launch_source") not in ("orchestration", "cli", "unknown")
            and attrs.get("host_type") == "shared"
        ):
            matched.append("session.create_shared")
    return matched


def summarize_local_usage_dir(
    data_dir: Path, start_day: str, end_day: str, tz: ZoneInfo
) -> dict:
    batches_root = data_dir / "usage-batches"
    if not batches_root.is_dir():
        die(f"本地遥测目录不存在 usage-batches：{batches_root}")
    observed: set[tuple[str, str]] = set()
    active_users: set[str] = set()
    collab_users: set[str] = set()
    feature_events: dict[str, int] = {aid: 0 for aid in COLLAB_ACTION_IDS}
    feature_users: dict[str, set[str]] = {aid: set() for aid in COLLAB_ACTION_IDS}
    received_events = 0

    for day_dir in sorted(batches_root.iterdir()):
        if not day_dir.is_dir():
            continue
        for file_path in sorted(day_dir.glob("*.ndjson")):
            for line in file_path.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line:
                    continue
                row = json.loads(line)
                ident = (str(row.get("install", "")), str(row.get("id", "")))
                if ident in observed:
                    continue
                observed.add(ident)
                at_raw = row.get("at")
                if not isinstance(at_raw, str):
                    continue
                at_dt = dt.datetime.fromisoformat(at_raw.replace("Z", "+00:00")).astimezone(tz)
                day_str = at_dt.date().isoformat()
                if day_str < start_day or day_str > end_day:
                    continue
                received_events += 1
                user = row.get("user")
                if isinstance(user, str) and user:
                    active_users.add(user)
                for action_id in match_local_collab_actions(row):
                    feature_events[action_id] += 1
                    if isinstance(user, str) and user:
                        feature_users[action_id].add(user)
                        collab_users.add(user)

    return {
        "receivedEvents": received_events,
        "activeUsers": len(active_users) if received_events else None,
        "exactCollabUsers": len(collab_users),
        "features": [
            {
                "id": aid,
                "name": COLLAB_ACTION_NAMES[aid],
                "events": feature_events[aid] or None,
                "users": len(feature_users[aid]) or None,
            }
            for aid, _ in COLLAB_ACTIONS
        ],
    }


def extract_collab_metrics(summary: dict) -> dict | None:
    received = summary.get("receivedEvents")
    if not isinstance(received, int) or received <= 0:
        return None
    by_id: dict[str, dict] = {}
    for item in summary.get("features") or []:
        if isinstance(item, dict) and item.get("id") in COLLAB_ACTION_IDS:
            by_id[item["id"]] = item

    total_calls = 0
    active_feature_names: list[str] = []
    max_feature_users = 0
    for aid, name in COLLAB_ACTIONS:
        entry = by_id.get(aid) or {}
        events = entry.get("events") or 0
        users = entry.get("users") or 0
        if isinstance(events, int) and events > 0:
            total_calls += events
            active_feature_names.append(name)
        if isinstance(users, int) and users > max_feature_users:
            max_feature_users = users

    active_users = summary.get("activeUsers") or 0
    exact_collab_users = summary.get("exactCollabUsers")
    collab_users = exact_collab_users if isinstance(exact_collab_users, int) else max_feature_users
    users_is_lower_bound = not isinstance(exact_collab_users, int)

    shared_sessions = int((by_id.get("session.create_shared") or {}).get("events") or 0)
    host_connects = int((by_id.get("host.connect") or {}).get("events") or 0)

    return {
        "total_calls": total_calls,
        "active_users": int(active_users),
        "collab_users": int(collab_users),
        "users_is_lower_bound": users_is_lower_bound,
        "active_feature_count": len(active_feature_names),
        "active_feature_names": active_feature_names,
        "shared_sessions": shared_sessions,
        "host_connects": host_connects,
    }


def build_points(
    metric: str,
    granularity: str,
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
    fetch_bucket,
    source_label: str,
) -> list[dict]:
    points: list[dict] = []
    today_date = now.date()
    for (
        key,
        label,
        start_d,
        end_d_exclusive,
        span_start,
        span_end,
        nat_start,
        nat_end,
    ) in iter_buckets(granularity, since, until, tz):
        if span_start >= min(span_end, now):
            continue
        end_d_inclusive = min(end_d_exclusive - dt.timedelta(days=1), today_date)
        if end_d_inclusive < start_d:
            continue
        summary = fetch_bucket(start_d.isoformat(), end_d_inclusive.isoformat())
        metrics = extract_collab_metrics(summary)
        if metrics is None:
            continue
        if metric == "weekly-calls":
            total_calls = metrics["total_calls"]
            active_users = metrics["active_users"]
            collab_users = metrics["collab_users"]
            prefix = "≥" if metrics["users_is_lower_bound"] and collab_users > 0 else ""
            if active_users > 0:
                share = round(min(100.0, collab_users / active_users * 100), 1)
                sub = f"协作活跃占比 {prefix}{share}%（{prefix}{collab_users}/{active_users} 人）"
            else:
                sub = "活跃人数暂无样本"
            detail = (
                f"周调用 {total_calls} 次 · {sub} · "
                f"活跃特性 {metrics['active_feature_count']}/{TOTAL_COLLAB_FEATURES} · "
                f"来源：Monica 运营遥测（{source_label}）"
            )
            value = total_calls
        else:
            active_cnt = metrics["active_feature_count"]
            shared_sessions = metrics["shared_sessions"]
            host_connects = metrics["host_connects"]
            if host_connects > 0:
                conv = round(shared_sessions / host_connects * 100, 1)
                sub = f"共享→会话转化 {conv}%（{shared_sessions}/{host_connects}）"
            else:
                sub = f"共享会话 {shared_sessions} 次 · 暂无连接基数"
            top_names = "、".join(metrics["active_feature_names"][:4])
            if len(metrics["active_feature_names"]) > 4:
                top_names += " 等"
            active_desc = f"{active_cnt}/{TOTAL_COLLAB_FEATURES}" + (
                f"（{top_names}）" if top_names else ""
            )
            detail = (
                f"活跃协作特性 {active_desc} · {sub} · "
                f"来源：Monica 运营遥测（{source_label}）"
            )
            value = active_cnt

        point: dict = {key: label, "value": value, "sub": sub, "detail": detail}
        cov = coverage_if_partial(span_start, span_end, nat_start, nat_end, now)
        if cov:
            point["coverage"] = cov
        points.append(point)
    return points


def main() -> int:
    sys.stderr.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--metric", required=True, choices=("weekly-calls", "active-features"))
    ap.add_argument("--since", required=True)
    ap.add_argument("--until", required=True)
    ap.add_argument("--granularity", default="week")
    args = ap.parse_args()

    tz_name = os.environ.get("BW_METRICS_TIMEZONE", "").strip()
    if not tz_name:
        die("BW_METRICS_TIMEZONE 未设置：归周边界必须是明确时区，不猜")
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        die(f"BW_METRICS_TIMEZONE 不是有效 IANA 时区:{tz_name}（Windows 需 pip install tzdata）")
    try:
        since = dt.date.fromisoformat(args.since)
        until = dt.date.fromisoformat(args.until)
    except ValueError as e:
        die(f"--since/--until 要 YYYY-MM-DD:{e}")
    if args.granularity not in ("week", "day"):
        die(f"只支持 --granularity week|day，收到 {args.granularity}")
    if until <= since:
        die(f"窗口左闭右开，--until 必须晚于 --since:{since}..{until}")

    now = dt.datetime.now(tz)
    local_dir = os.environ.get("BW_SHARE_USAGE_DATA_DIR", "").strip()
    if local_dir:
        data_path = Path(local_dir)
        points = build_points(
            args.metric,
            args.granularity,
            since,
            until,
            tz,
            now,
            lambda s, e: summarize_local_usage_dir(data_path, s, e, tz),
            "本地 usage-batches",
        )
    else:
        password = os.environ.get("BW_SHARE_OPERATIONS_PASSWORD", "").strip()
        base_url = (
            os.environ.get("BW_SHARE_OPERATIONS_URL", "").strip()
            or DEFAULT_OPERATIONS_BASE_URL
        )
        if not password:
            json.dump(
                {
                    "points": [],
                    "note": "待配置运营看板认证（BW_SHARE_OPERATIONS_PASSWORD）",
                },
                sys.stdout,
                ensure_ascii=False,
            )
            print(file=sys.stdout)
            return 0
        points = build_points(
            args.metric,
            args.granularity,
            since,
            until,
            tz,
            now,
            lambda s, e: fetch_usage_summary(base_url, password, s, e),
            "monica/operations",
        )

    if not points:
        json.dump(
            {"points": [], "note": "当前窗口暂无协作遥测样本"},
            sys.stdout,
            ensure_ascii=False,
        )
        print(file=sys.stdout)
        return 0

    json.dump({"points": points}, sys.stdout, ensure_ascii=False)
    print(file=sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
