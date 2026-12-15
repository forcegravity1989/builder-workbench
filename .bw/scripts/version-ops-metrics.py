#!/usr/bin/env python3
"""关键项目版本运作 —— 可回溯指标采集脚本 (retro = true)。

数据源: 固定 Git 数据提交 (BW_METRICS_DATA_COMMIT / HEAD) 下的 .bw/planning/v*/data.json
与 acceptance.json，以及可选的 GitHub 已合入 PR 时间（用于计算分段耗时与首 PR 合入耗时）。

支持两个指标 (--metric):
- e2e-cycle: 版本端到端周期 (制定→验收 Check，天) + 副指标 版本全流程闭环率 (%) 与分段耗时
  (制定→末个 PR 合入 / 末个 PR 合入→验收 Check)
- milestone-trace: 版本关键节点留痕率 (%) [建版本 → 拆目标 → 关联工作区/PR → 预约/完成验收]
  + 副指标 制定版本→首 PR 合入耗时 (天)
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

sys.path.insert(0, str(Path(__file__).resolve().parent))
from metric_source import read_source_text

SCRIPT_ROOT = Path(__file__).resolve().parent.parent.parent
FETCH_LIMIT = 500
GITHUB_REMOTE_RE = re.compile(
    r"^(?:https://github\.com/|git@github\.com:)([^/]+)/([^/]+?)(?:\.git)?$"
)
LINK_RE = re.compile(
    r"^[ \t]*关联[ \t]*(#[0-9]+(?:[ \t]*[、,，][ \t]*#[0-9]+)*)", re.MULTILINE
)
CLOSE_RE = re.compile(
    r"\b(?:fix(?:es)?|close[sd]?)[ \t]*[:：]?[ \t]*"
    r"(#[0-9]+(?:[ \t]*[、,，]?[ \t]*#[0-9]+)*)",
    re.IGNORECASE,
)
HASH_RE = re.compile(r"#(\d+)")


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


def iter_buckets(granularity: str, since: dt.date, until: dt.date, tz: ZoneInfo):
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


def list_planning_files(data_root: Path, revision: str) -> list[str]:
    proc = subprocess.run(
        ["git", "-C", str(data_root), "ls-tree", "-r", "--name-only", revision, ".bw/planning"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        stdin=subprocess.DEVNULL,
    )
    if proc.returncode != 0:
        return []
    return [line.strip() for line in proc.stdout.splitlines() if line.strip()]


def load_version_materials(data_root: Path, revision: str) -> list[tuple[str, dict, dict | None]]:
    files = list_planning_files(data_root, revision)
    by_version: dict[str, dict[str, str]] = {}
    for rel in files:
        parts = Path(rel).parts
        if len(parts) == 4 and parts[0] == ".bw" and parts[1] == "planning":
            ver, name = parts[2], parts[3]
            if name in ("data.json", "acceptance.json"):
                by_version.setdefault(ver, {})[name] = rel

    loaded: list[tuple[str, dict, dict | None]] = []
    for ver in sorted(by_version):
        entry = by_version[ver]
        if "data.json" not in entry:
            continue
        try:
            plan = json.loads(read_source_text(data_root, entry["data.json"], revision))
        except (RuntimeError, json.JSONDecodeError):
            continue
        acceptance = None
        if "acceptance.json" in entry:
            try:
                acceptance = json.loads(
                    read_source_text(data_root, entry["acceptance.json"], revision)
                )
            except (RuntimeError, json.JSONDecodeError):
                acceptance = None
        if isinstance(plan, dict):
            loaded.append((ver, plan, acceptance if isinstance(acceptance, dict) else None))
    return loaded


def linked_issue_numbers(body: object) -> list[int]:
    if not isinstance(body, str):
        return []
    numbers: list[int] = []
    for match in (*LINK_RE.finditer(body), *CLOSE_RE.finditer(body)):
        for num in HASH_RE.findall(match.group(1)):
            val = int(num)
            if val not in numbers:
                numbers.append(val)
    return numbers


def fetch_merged_prs_optional(data_root: Path) -> list[dict]:
    """Best-effort fetch of merged PRs for segmented dev/acceptance timing; never blocks version metrics."""
    proc = subprocess.run(
        ["git", "-C", str(data_root), "remote", "get-url", "origin"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        stdin=subprocess.DEVNULL,
    )
    if proc.returncode != 0:
        return []
    match = GITHUB_REMOTE_RE.match(proc.stdout.strip())
    if not match:
        return []
    repo = f"{match.group(1)}/{match.group(2)}"
    try:
        gh_proc = subprocess.run(
            [
                "gh",
                "pr",
                "list",
                "--state",
                "merged",
                "--repo",
                repo,
                "--json",
                "number,createdAt,mergedAt,body",
                "--limit",
                str(FETCH_LIMIT),
            ],
            capture_output=True,
            text=True,
            encoding="utf-8",
            stdin=subprocess.DEVNULL,
            timeout=20,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if gh_proc.returncode != 0:
        return []
    try:
        items = json.loads(gh_proc.stdout)
    except json.JSONDecodeError:
        return []
    return items if isinstance(items, list) else []


def extract_version_facts(
    materials: list[tuple[str, dict, dict | None]],
    merged_prs: list[dict],
    tz: ZoneInfo,
) -> list[dict]:
    prs_by_issue: dict[int, list[tuple[int, dt.datetime]]] = {}
    pr_merged_by_number: dict[int, dt.datetime] = {}
    for pr in merged_prs:
        if not isinstance(pr, dict):
            continue
        number = pr.get("number")
        merged_at = parse_instant(pr.get("mergedAt"))
        if not isinstance(number, int) or merged_at is None:
            continue
        pr_merged_by_number[number] = merged_at
        for issue_num in linked_issue_numbers(pr.get("body")):
            prs_by_issue.setdefault(issue_num, []).append((number, merged_at))

    facts: list[dict] = []
    for folder_ver, plan, acc in materials:
        version = str(plan.get("version") or folder_ver)
        tw = plan.get("timeWindow") if isinstance(plan.get("timeWindow"), dict) else {}
        tw_start_str = tw.get("start") if isinstance(tw.get("start"), str) else None
        plan_wf = plan.get("workflow") if isinstance(plan.get("workflow"), dict) else {}
        plan_at = parse_instant(plan_wf.get("updatedAt"))
        if tw_start_str:
            try:
                tw_date = dt.date.fromisoformat(tw_start_str)
                tw_anchor = dt.datetime.combine(tw_date, dt.time(9, 0), tz)
            except ValueError:
                tw_anchor = None
        else:
            tw_anchor = None
        if plan_at is None:
            plan_at = tw_anchor
        if plan_at is None:
            continue

        # Acceptance Check instant
        check_at: dt.datetime | None = None
        acc_wf = acc.get("workflow") if isinstance(acc, dict) and isinstance(acc.get("workflow"), dict) else {}
        acc_min = acc.get("minutes") if isinstance(acc, dict) and isinstance(acc.get("minutes"), dict) else {}
        results = acc.get("results") if isinstance(acc, dict) and isinstance(acc.get("results"), list) else []
        if acc:
            check_at = parse_instant(acc_min.get("confirmedAt"))
            if check_at is None:
                decided_times = [
                    parse_instant(r.get("decision", {}).get("recordedAt"))
                    for r in results
                    if isinstance(r, dict)
                    and isinstance(r.get("decision"), dict)
                    and r.get("decision", {}).get("outcome") in ("met", "not-met")
                ]
                valid_times = [t for t in decided_times if t is not None]
                if valid_times:
                    check_at = max(valid_times)
            if check_at is None:
                check_at = parse_instant(acc_wf.get("updatedAt"))

        goals = plan.get("goals") if isinstance(plan.get("goals"), list) else []
        tasks = plan.get("tasks") if isinstance(plan.get("tasks"), list) else []
        task_snapshot = (
            acc.get("taskSnapshot")
            if isinstance(acc, dict) and isinstance(acc.get("taskSnapshot"), list)
            else []
        )

        # Collect linked issue numbers
        issue_nums: set[int] = set()
        for t in tasks:
            if isinstance(t, dict) and isinstance(t.get("number"), int):
                issue_nums.add(t["number"])
        for snap in task_snapshot:
            if isinstance(snap, dict):
                ref = snap.get("reference")
                if isinstance(ref, dict) and isinstance(ref.get("number"), int):
                    issue_nums.add(ref["number"])

        code_pr_merges: list[dt.datetime] = []
        for issue_num in issue_nums:
            for _, merged_at in prs_by_issue.get(issue_num, []):
                if merged_at >= plan_at and (check_at is None or merged_at <= check_at):
                    code_pr_merges.append(merged_at)
        code_pr_merges.sort()

        archive_pr_num = (
            acc_wf.get("archivePr", {}).get("number")
            if isinstance(acc_wf.get("archivePr"), dict)
            else None
        )
        plan_archive_pr_num = (
            plan_wf.get("archivePr", {}).get("number")
            if isinstance(plan_wf.get("archivePr"), dict)
            else None
        )

        # 4 traceability checkpoints
        cp_created = bool(version and (tw_start_str or plan_wf.get("updatedAt")))
        cp_goals = len(goals) > 0 and any(
            isinstance(g, dict) and bool(g.get("acceptance") or g.get("deliverable") or g.get("title"))
            for g in goals
        )
        cp_linked = bool(
            len(tasks) > 0
            or len(task_snapshot) > 0
            or archive_pr_num
            or plan_archive_pr_num
            or len(code_pr_merges) > 0
        )
        decided_count = sum(
            1
            for r in results
            if isinstance(r, dict)
            and isinstance(r.get("decision"), dict)
            and r.get("decision", {}).get("outcome") in ("met", "not-met")
        )
        cp_acceptance = bool(
            acc is not None
            and (acc.get("meeting") or acc_min.get("confirmed") or decided_count > 0)
        )
        trace_passed = sum([cp_created, cp_goals, cp_linked, cp_acceptance])

        all_goals_decided = len(goals) > 0 and decided_count >= len(goals)
        is_archived = acc_wf.get("stage") == "archive" or bool(archive_pr_num)
        closed_loop = bool(acc is not None and all_goals_decided and is_archived)

        e2e_days = (
            (check_at - plan_at).total_seconds() / 86400
            if check_at is not None and check_at >= plan_at
            else None
        )
        dev_days = (
            (code_pr_merges[-1] - plan_at).total_seconds() / 86400
            if code_pr_merges and check_at is not None
            else None
        )
        acc_days = (
            (check_at - code_pr_merges[-1]).total_seconds() / 86400
            if code_pr_merges and check_at is not None and check_at >= code_pr_merges[-1]
            else None
        )
        first_pr_days = (
            (code_pr_merges[0] - plan_at).total_seconds() / 86400
            if code_pr_merges
            else None
        )

        facts.append(
            {
                "version": version,
                "plan_at": plan_at.astimezone(tz),
                "plan_anchor": (tw_anchor or plan_at).astimezone(tz),
                "check_at": check_at.astimezone(tz) if check_at else None,
                "e2e_days": e2e_days,
                "dev_days": dev_days,
                "acc_days": acc_days,
                "first_pr_days": first_pr_days,
                "closed_loop": closed_loop,
                "trace_passed": trace_passed,
                "trace_total": 4,
            }
        )
    return facts


def build_e2e_points(
    facts: list[dict],
    granularity: str,
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
) -> list[dict]:
    points: list[dict] = []
    for key, label, span_start, span_end, nat_start, nat_end in iter_buckets(
        granularity, since, until, tz
    ):
        if span_start >= min(span_end, now):
            continue
        in_bucket = [
            f
            for f in facts
            if f["check_at"] is not None
            and f["e2e_days"] is not None
            and span_start <= f["check_at"] < span_end
        ]
        if not in_bucket:
            continue
        val = median_round([f["e2e_days"] for f in in_bucket], 1)
        closed_n = sum(1 for f in in_bucket if f["closed_loop"])
        closure_rate = round(closed_n / len(in_bucket) * 100, 1)
        devs = [f["dev_days"] for f in in_bucket if f["dev_days"] is not None]
        accs = [f["acc_days"] for f in in_bucket if f["acc_days"] is not None]
        seg = ""
        if devs and accs:
            seg = f" · 开发 {median_round(devs, 1)}天/验收 {median_round(accs, 1)}天"
        sub = f"全流程闭环 {closure_rate}%{seg}"
        versions_str = "、".join(f["version"] for f in in_bucket)
        detail = (
            f"{versions_str} 端到端 {val}天 · 闭环 {closed_n}/{len(in_bucket)}"
            f"{seg} · 来源：.bw/planning + GitHub PR"
        )
        point: dict = {key: label, "value": val, "sub": sub, "detail": detail}
        cov = coverage_if_partial(span_start, span_end, nat_start, nat_end, now)
        if cov:
            point["coverage"] = cov
        points.append(point)
    return points


def build_trace_points(
    facts: list[dict],
    granularity: str,
    since: dt.date,
    until: dt.date,
    tz: ZoneInfo,
    now: dt.datetime,
) -> list[dict]:
    points: list[dict] = []
    for key, label, span_start, span_end, nat_start, nat_end in iter_buckets(
        granularity, since, until, tz
    ):
        if span_start >= min(span_end, now):
            continue
        in_bucket = [
            f for f in facts if span_start <= f["plan_anchor"] < span_end
        ]
        if not in_bucket:
            continue
        passed_sum = sum(f["trace_passed"] for f in in_bucket)
        total_sum = sum(f["trace_total"] for f in in_bucket)
        rate = round(passed_sum / total_sum * 100, 1)
        first_prs = [f["first_pr_days"] for f in in_bucket if f["first_pr_days"] is not None]
        if first_prs:
            first_pr_med = median_round(first_prs, 1)
            sub = f"首 PR 合入 {first_pr_med}天 · 留痕 {passed_sum}/{total_sum}"
            first_pr_desc = f" · 制定→首 PR 合入 {first_pr_med}天"
        else:
            sub = f"关键节点留痕 {passed_sum}/{total_sum}"
            first_pr_desc = ""
        versions_str = "、".join(f["version"] for f in in_bucket)
        detail = (
            f"{versions_str} 留痕率 {rate}%（{passed_sum}/{total_sum}）"
            f"{first_pr_desc} · 来源：.bw/planning + GitHub PR"
        )
        point: dict = {key: label, "value": rate, "sub": sub, "detail": detail}
        cov = coverage_if_partial(span_start, span_end, nat_start, nat_end, now)
        if cov:
            point["coverage"] = cov
        points.append(point)
    return points


def main() -> int:
    sys.stderr.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--metric", required=True, choices=("e2e-cycle", "milestone-trace"))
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
    revision = os.environ.get("BW_METRICS_DATA_COMMIT", "").strip() or "HEAD"
    materials = load_version_materials(data_root, revision)
    if not materials:
        die(f"在 {revision} 下未找到 .bw/planning 版本材料")
    merged_prs = fetch_merged_prs_optional(data_root)
    facts = extract_version_facts(materials, merged_prs, tz)
    now = dt.datetime.now(tz)

    if args.metric == "e2e-cycle":
        points = build_e2e_points(facts, args.granularity, since, until, tz, now)
    else:
        points = build_trace_points(facts, args.granularity, since, until, tz, now)

    if not points:
        json.dump(
            {"points": [], "note": "当前窗口暂无可用版本运作样本"},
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
