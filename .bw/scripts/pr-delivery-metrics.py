#!/usr/bin/env python3
"""Monica PR 交付效率 —— 可回溯指标采集脚本 (retro = true)。

支持两个指标 (--metric):
- merge-cycle: PR 合入周期 (P50 小时) + 副指标 周合入计划/验收 PR 数 (个/周)
  仅统计版本计划与验收本身的 PR（bw/<版本>/plan|acceptance、bw/week-plan|acceptance、
  版本计划/验收归档标题或纯 .bw/planning/ 变更 PR），按 PR mergedAt 所在自然周/日分桶，
  计算 (mergedAt - createdAt) 的中位数。
- first-feedback: PR 首次过检/首评耗时 (P50 小时) + 副指标 PR 一次过检率 (%)
  按 PR createdAt 所在自然周/日分桶：
  - 首次反馈 = 最早完成的 SUCCESS CI 检查或最早一次 Review 的时刻 (>= createdAt)；
  - 一次过检率 = 有已完成检查的 PR 中，全部已完成检查均无失败且无 CHANGES_REQUESTED 评审的比例。

依赖: Python >= 3.11; gh 已认证; Windows 需 pip install tzdata。
"""

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

SCRIPT_ROOT = Path(__file__).resolve().parent.parent.parent
FETCH_LIMIT = 500
GITHUB_REMOTE_RE = re.compile(
    r"^(?:https://github\.com/|git@github\.com:)([^/]+)/([^/]+?)(?:\.git)?$"
)
FAILED_CHECK_CONCLUSIONS = {
    "FAILURE",
    "TIMED_OUT",
    "CANCELLED",
    "ACTION_REQUIRED",
    "STARTUP_FAILURE",
    "ERROR",
}
SUCCESS_CHECK_CONCLUSIONS = {"SUCCESS", "NEUTRAL", "SKIPPED"}
PLANNING_ACCEPTANCE_BRANCH_RE = re.compile(
    r"^bw/(?:week-(?:plan|acceptance)|[^/]+/(?:plan|acceptance))$",
    re.IGNORECASE,
)
PLANNING_ACCEPTANCE_TITLE_RE = re.compile(
    r"^(?:(?:chore|docs)\((?:version-)?(?:plan|planning|acceptance)\)\s*[:：]|"
    r"(?:计划|验收)\s*[:：]|"
    r"归档\s+v\d+(?:\.\d+)*\s*(?:版本)?(?:计划|验收))",
    re.IGNORECASE,
)


def is_plan_or_acceptance_pr(pr: dict) -> bool:
    """Return True if PR is a version planning or acceptance PR itself (not a feature/bugfix PR)."""
    branch = str(pr.get("headRefName") or "").strip()
    if branch and PLANNING_ACCEPTANCE_BRANCH_RE.match(branch):
        return True
    title = str(pr.get("title") or "").strip()
    if title and PLANNING_ACCEPTANCE_TITLE_RE.match(title):
        return True
    files = pr.get("files")
    if isinstance(files, list) and files:
        paths = [
            str(entry.get("path") if isinstance(entry, dict) else entry).strip()
            for entry in files
        ]
        paths = [p for p in paths if p]
        if paths and all(p.startswith(".bw/planning/") for p in paths):
            return True
    return False


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(2)


def parse_instant(value: object) -> dt.datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        when = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return when if when.tzinfo is not None else None


def median_round(values: list[float], digits: int = 1) -> float:
    ordered = sorted(values)
    mid = len(ordered) // 2
    val = ordered[mid] if len(ordered) % 2 else (ordered[mid - 1] + ordered[mid]) / 2
    return round(val, digits)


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


def resolve_github_repo(data_root: Path) -> str:
    proc = subprocess.run(
        ["git", "-C", str(data_root), "remote", "get-url", "origin"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        stdin=subprocess.DEVNULL,
    )
    if proc.returncode != 0:
        die(f"读不到 {data_root} 的 origin 远端:{proc.stderr.strip()[:200]}")
    url = proc.stdout.strip()
    match = GITHUB_REMOTE_RE.match(url)
    if not match:
        die(f"origin 不是 GitHub 远端({url})，无法采集 GitHub PR 指标")
    return f"{match.group(1)}/{match.group(2)}"


def fetch_prs(repo: str, include_checks: bool, state: str = "all") -> list[dict]:
    field_list = ["number", "title", "headRefName", "createdAt", "mergedAt", "state"]
    if include_checks:
        field_list.extend(["reviews", "statusCheckRollup"])
    fields = ",".join(field_list)
    cmd = [
        "gh",
        "pr",
        "list",
        "--state",
        state,
        "--repo",
        repo,
        "--json",
        fields,
        "--limit",
        str(FETCH_LIMIT),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            stdin=subprocess.DEVNULL,
        )
    except OSError as error:
        die(f"gh 无法启动:{error}")
    if proc.returncode != 0:
        die(f"gh 调用失败(未认证或网络不通):{(proc.stderr or proc.stdout).strip()[:300]}")
    try:
        items = json.loads(proc.stdout)
    except json.JSONDecodeError:
        die("gh 输出不是合法 JSON (PR)")
    if not isinstance(items, list) or any(not isinstance(item, dict) for item in items):
        die("gh 输出不是 PR 数组")
    return items


def enrich_merged_pr_files(
    repo: str,
    prs: list[dict],
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
    batch_size: int = 40,
) -> None:
    """Batch-fetch changed file paths via GraphQL for merged PRs in window not already matched by branch/title."""
    if "/" not in repo:
        return
    owner, name = repo.split("/", 1)
    span_start = dt.datetime.combine(since, dt.time.min, tz)
    span_end = dt.datetime.combine(until, dt.time.min, tz)

    candidates: list[dict] = []
    for pr in prs:
        if "files" in pr or is_plan_or_acceptance_pr(pr):
            continue
        number = pr.get("number")
        merged = parse_instant(pr.get("mergedAt"))
        if not isinstance(number, int) or not merged or merged > now:
            continue
        merged_local = merged.astimezone(tz)
        if span_start <= merged_local < span_end:
            candidates.append(pr)

    for offset in range(0, len(candidates), batch_size):
        chunk = candidates[offset : offset + batch_size]
        aliases = "\n".join(
            f"pr_{pr['number']}: pullRequest(number: {pr['number']}) {{ files(first: 100) {{ totalCount nodes {{ path }} }} }}"
            for pr in chunk
        )
        query = f"query($owner: String!, $name: String!) {{ repository(owner: $owner, name: $name) {{ {aliases} }} }}"
        try:
            proc = subprocess.run(
                [
                    "gh",
                    "api",
                    "graphql",
                    "-f",
                    f"query={query}",
                    "-F",
                    f"owner={owner}",
                    "-F",
                    f"name={name}",
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                stdin=subprocess.DEVNULL,
                timeout=30,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if proc.returncode != 0:
            continue
        try:
            data = json.loads(proc.stdout)
        except json.JSONDecodeError:
            continue
        repo_data = (data.get("data") or {}).get("repository") or {}
        for pr in chunk:
            pr_node = repo_data.get(f"pr_{pr['number']}")
            if not isinstance(pr_node, dict):
                continue
            files_conn = pr_node.get("files") or {}
            nodes = files_conn.get("nodes") or []
            total = files_conn.get("totalCount")
            if isinstance(total, int) and total > len(nodes):
                # More than 100 files changed; mark with sentinel so it won't falsely match pure .bw/planning/.
                pr["files"] = [{"path": "__truncated_non_planning__"}]
            else:
                pr["files"] = [
                    {"path": str(n["path"])}
                    for n in nodes
                    if isinstance(n, dict) and isinstance(n.get("path"), str)
                ]


def first_feedback_instant(pr: dict, created_at: dt.datetime) -> dt.datetime | None:
    candidates: list[dt.datetime] = []
    for review in pr.get("reviews") or []:
        if not isinstance(review, dict):
            continue
        submitted = parse_instant(review.get("submittedAt"))
        if submitted and submitted >= created_at:
            candidates.append(submitted)
    for check in pr.get("statusCheckRollup") or []:
        if not isinstance(check, dict):
            continue
        conclusion = str(check.get("conclusion") or check.get("state") or "").upper()
        if conclusion != "SUCCESS":
            continue
        completed = parse_instant(check.get("completedAt") or check.get("startedAt"))
        if completed and completed >= created_at:
            candidates.append(completed)
    return min(candidates) if candidates else None


def check_first_pass(pr: dict) -> bool | None:
    """Return True if PR passed all completed checks without CHANGES_REQUESTED, False if failed, None if unchecked."""
    checks = [c for c in (pr.get("statusCheckRollup") or []) if isinstance(c, dict)]
    conclusions = [
        str(c.get("conclusion") or c.get("state") or "").upper()
        for c in checks
        if c.get("conclusion") or c.get("state")
    ]
    completed = [c for c in conclusions if c in FAILED_CHECK_CONCLUSIONS or c in SUCCESS_CHECK_CONCLUSIONS]
    if not completed:
        return None
    if any(c in FAILED_CHECK_CONCLUSIONS for c in completed):
        return False
    for review in pr.get("reviews") or []:
        if isinstance(review, dict) and str(review.get("state") or "").upper() == "CHANGES_REQUESTED":
            return False
    return True


def iter_buckets(
    granularity: str, since: dt.date, until: dt.date, tz: ZoneInfo
):
    if granularity == "week":
        monday = since - dt.timedelta(days=since.weekday())
        while monday < until:
            week_end = monday + dt.timedelta(days=7)
            iso = monday.isocalendar()
            yield (
                "week",
                f"{iso.year}-W{iso.week:02d}",
                dt.datetime.combine(max(monday, since), dt.time.min, tz),
                dt.datetime.combine(min(week_end, until), dt.time.min, tz),
                dt.datetime.combine(monday, dt.time.min, tz),
                dt.datetime.combine(week_end, dt.time.min, tz),
            )
            monday = week_end
    else:
        day = since
        while day < until:
            start = dt.datetime.combine(day, dt.time.min, tz)
            end = start + dt.timedelta(days=1)
            yield ("day", day.isoformat(), start, end, start, end)
            day += dt.timedelta(days=1)


def build_merge_cycle_points(
    prs: list[dict],
    repo: str,
    granularity: str,
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
) -> list[dict]:
    merged_records: list[tuple[dt.datetime, float]] = []
    for pr in prs:
        if not is_plan_or_acceptance_pr(pr):
            continue
        created = parse_instant(pr.get("createdAt"))
        merged = parse_instant(pr.get("mergedAt"))
        if not created or not merged or merged < created or merged > now:
            continue
        merged_records.append((merged.astimezone(tz), (merged - created).total_seconds() / 3600))

    points: list[dict] = []
    unit_prefix = "周合入计划/验收" if granularity == "week" else "日合入计划/验收"
    for key, label, span_start, span_end, nat_start, nat_end in iter_buckets(
        granularity, since, until, tz
    ):
        if span_start >= min(span_end, now):
            continue
        bucket = [hrs for m_at, hrs in merged_records if span_start <= m_at < span_end]
        if not bucket:
            continue
        p50 = median_round(bucket, 1)
        sub = f"{unit_prefix} {len(bucket)} 个"
        detail = f"计划/验收 PR P50 {p50}h · {unit_prefix} {len(bucket)} 个 PR · 来源：GitHub PR ({repo})"
        point: dict = {key: label, "value": p50, "sub": sub, "detail": detail}
        cov = coverage_if_partial(span_start, span_end, nat_start, nat_end, now)
        if cov:
            point["coverage"] = cov
        points.append(point)
    return points


def build_first_feedback_points(
    prs: list[dict],
    repo: str,
    granularity: str,
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
) -> list[dict]:
    records: list[tuple[dt.datetime, float | None, bool | None]] = []
    for pr in prs:
        created = parse_instant(pr.get("createdAt"))
        if not created or created > now:
            continue
        fb = first_feedback_instant(pr, created)
        hrs = (fb - created).total_seconds() / 3600 if fb and fb <= now else None
        passed = check_first_pass(pr)
        records.append((created.astimezone(tz), hrs, passed))

    points: list[dict] = []
    for key, label, span_start, span_end, nat_start, nat_end in iter_buckets(
        granularity, since, until, tz
    ):
        if span_start >= min(span_end, now):
            continue
        in_bucket = [r for r in records if span_start <= r[0] < span_end]
        durations = [r[1] for r in in_bucket if r[1] is not None]
        if not durations:
            continue
        p50 = median_round(durations, 1)
        checked = [r[2] for r in in_bucket if r[2] is not None]
        if checked:
            ok_count = sum(1 for c in checked if c)
            rate = round(ok_count / len(checked) * 100, 1)
            sub = f"一次过检 {rate}%（{ok_count}/{len(checked)}）"
            pass_desc = f"一次过检 {rate}%（{ok_count}/{len(checked)}）"
        else:
            sub = f"有效反馈样本 {len(durations)} 个"
            pass_desc = "暂无已完成 CI 样本"
        detail = (
            f"首检/首评 P50 {p50}h（样本 {len(durations)}） · {pass_desc} · "
            f"来源：GitHub PR Checks & Reviews ({repo})"
        )
        point: dict = {key: label, "value": p50, "sub": sub, "detail": detail}
        cov = coverage_if_partial(span_start, span_end, nat_start, nat_end, now)
        if cov:
            point["coverage"] = cov
        points.append(point)
    return points


def main() -> int:
    sys.stderr.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--metric", required=True, choices=("merge-cycle", "first-feedback"))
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

    data_root = Path(os.environ.get("BW_METRICS_DATA_ROOT") or SCRIPT_ROOT)
    repo = resolve_github_repo(data_root)
    now = dt.datetime.now(tz)
    if args.metric == "merge-cycle":
        prs = fetch_prs(repo, include_checks=False, state="merged")
        enrich_merged_pr_files(repo, prs, since, until, tz, now)
        points = build_merge_cycle_points(prs, repo, args.granularity, since, until, tz, now)
    else:
        prs = fetch_prs(repo, include_checks=True, state="all")
        points = build_first_feedback_points(prs, repo, args.granularity, since, until, tz, now)

    if not points:
        json.dump(
            {"points": [], "note": "当前窗口暂无可用 PR 样本"},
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
