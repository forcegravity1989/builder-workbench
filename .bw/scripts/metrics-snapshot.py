#!/usr/bin/env python3
"""Builder Workbench 记分牌分域快照采集、校验与写入工具 (bw/metrics-snapshot/v1)。

子命令:
- collect      按采集域运行指标脚本并生成 .bw/metrics/snapshots/<domain>.json
- validate     校验单个快照文件或整个快照目录是否符合 bw/metrics-snapshot/v1 契约
- write-domain 供内网 Bot/外部定时任务使用：校验输入 JSON 并原子写入目标域快照文件

依赖: Python >= 3.11 (使用标准库 tomllib/zoneinfo); Windows 需 pip install tzdata。
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import tomllib
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

SCHEMA_VERSION = "bw/metrics-snapshot/v1"
MANIFEST_SCHEMA_VERSION = "bw/metrics-snapshot-manifest/v1"
DEFAULT_TIMEZONE = "Asia/Shanghai"
DEFAULT_WEEKS = 26
DEFAULT_STALE_AFTER_HOURS = 36
DEFAULT_SNAPSHOT_DIR = ".bw/metrics/snapshots"
METRICS_TOML_PATH = ".bw/metrics.toml"

ISO_WEEK_RE = re.compile(r"^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$")
ISO_DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DOMAIN_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")

DOMAIN_SPECS: dict[str, dict] = {
    "pr-delivery": {
        "script": ".bw/scripts/pr-delivery-metrics.py",
        "metrics": [
            ("PR 合入周期（P50）", "merge-cycle"),
            ("PR 首检/首评耗时（P50）", "first-feedback"),
        ],
    },
    "version-ops": {
        "script": ".bw/scripts/version-ops-metrics.py",
        "metrics": [
            ("版本端到端周期", "e2e-cycle"),
            ("版本关键节点留痕率", "milestone-trace"),
        ],
    },
    "collab-usage": {
        "script": ".bw/scripts/collab-usage-metrics.py",
        "metrics": [
            ("多人协作周调用量", "weekly-calls"),
            ("活跃协作特性数", "active-features"),
        ],
    },
}

PUBLIC_DOMAINS = ("pr-delivery", "version-ops")
ALL_DOMAINS = ("pr-delivery", "version-ops", "collab-usage")


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(2)


def repo_root_from_script() -> Path:
    return Path(__file__).resolve().parent.parent.parent


def sha256_bytes(data: bytes) -> str:
    return f"sha256:{hashlib.sha256(data).hexdigest()}"


def compute_definition_hash(definition: dict) -> str:
    """Match src/main/workbench/metrics/definitions.ts metricDefinitionHash() byte-for-byte."""
    fields = [
        definition["name"],
        definition["def"],
        definition["unit"],
        definition["role"],
        definition["feature"],
        definition.get("leads") or "",
        definition["collect"]["kind"],
        definition["collect"]["run"],
        bool(definition["collect"]["retro"]),
    ]
    payload = json.dumps(fields, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return sha256_bytes(payload)


def load_metric_definitions(repo_root: Path) -> dict[str, dict]:
    toml_path = repo_root / METRICS_TOML_PATH
    if not toml_path.is_file():
        return {}
    raw = tomllib.loads(toml_path.read_text(encoding="utf-8"))
    entries: list[tuple[str, dict]] = []
    if isinstance(raw.get("north_star"), dict):
        entries.append(("north_star", raw["north_star"]))
    for role in ("lagging", "leading"):
        for item in raw.get(role) or []:
            if isinstance(item, dict):
                entries.append((role, item))

    parsed: list[dict] = []
    for role, item in entries:
        collect = item.get("collect") or {}
        run = collect.get("run") or []
        if not item.get("name") or not run:
            continue
        parsed.append(
            {
                "role": role,
                "name": str(item["name"]).strip(),
                "def": str(item.get("def") or "").strip(),
                "unit": str(item.get("unit") or ""),
                "feature": str(item.get("feature") or "").strip(),
                "leads": str(item["leads"]).strip() if item.get("leads") else None,
                "collect": {
                    "kind": str(collect.get("kind") or "script"),
                    "run": [str(tok) for tok in run],
                    "retro": bool(collect.get("retro", False)),
                },
            }
        )

    # Resolve implicit `leads` just like definitions.ts
    for entry in parsed:
        if entry["role"] == "leading" and not entry["leads"]:
            targets = [
                t for t in parsed if t["role"] == "lagging" and t["feature"] == entry["feature"]
            ]
            if len(targets) == 1:
                entry["leads"] = targets[0]["name"]

    result: dict[str, dict] = {}
    for entry in parsed:
        entry["definitionHash"] = compute_definition_hash(entry)
        result[entry["name"]] = entry
    return result


def git_stdout(repo_root: Path, args: list[str]) -> str | None:
    try:
        proc = subprocess.run(
            ["git", "-C", str(repo_root), *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            stdin=subprocess.DEVNULL,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    return proc.stdout.strip() if proc.returncode == 0 else None


def resolve_repo_slug(repo_root: Path) -> str | None:
    url = git_stdout(repo_root, ["remote", "get-url", "origin"])
    if not url:
        return None
    m = re.match(r"^(?:https://github\.com/|git@github\.com:)([^/]+)/([^/]+?)(?:\.git)?$", url)
    return f"{m.group(1)}/{m.group(2)}" if m else None


def parse_iso_datetime_with_offset(value: object) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return False
    return parsed.tzinfo is not None


def validate_snapshot_payload(payload: object, expected_domain: str | None = None) -> list[str]:
    errors: list[str] = []
    if not isinstance(payload, dict):
        return ["快照根节点必须是 JSON 对象"]

    if payload.get("schema") != SCHEMA_VERSION:
        errors.append(f"schema 必须为 {SCHEMA_VERSION!r}，实际为 {payload.get('schema')!r}")

    domain = payload.get("sourceDomain")
    if not isinstance(domain, str) or not DOMAIN_RE.match(domain):
        errors.append(f"sourceDomain 无效: {domain!r}")
    elif expected_domain and domain != expected_domain:
        errors.append(f"sourceDomain 必须为 {expected_domain!r}，实际为 {domain!r}")

    if not parse_iso_datetime_with_offset(payload.get("generatedAt")):
        errors.append("generatedAt 必须是带时区偏移的 ISO 8601 时间戳")

    tz_name = payload.get("timezone")
    if not isinstance(tz_name, str) or not tz_name.strip():
        errors.append("timezone 必须是非空 IANA 时区")
    else:
        try:
            ZoneInfo(tz_name)
        except ZoneInfoNotFoundError:
            errors.append(f"timezone 无效或缺少 tzdata: {tz_name!r}")

    fp = payload.get("freshnessPolicy")
    if fp is not None:
        if not isinstance(fp, dict):
            errors.append("freshnessPolicy 必须是对象")
        else:
            stale = fp.get("staleAfterHours")
            if not isinstance(stale, (int, float)) or isinstance(stale, bool) or stale <= 0:
                errors.append("freshnessPolicy.staleAfterHours 必须是正数")

    metrics = payload.get("metrics")
    if not isinstance(metrics, list):
        errors.append("metrics 必须是数组")
        return errors

    seen_names: set[str] = set()
    for idx, entry in enumerate(metrics):
        prefix = f"metrics[{idx}]"
        if not isinstance(entry, dict):
            errors.append(f"{prefix} 必须是对象")
            continue
        name = entry.get("name")
        if not isinstance(name, str) or not name.strip():
            errors.append(f"{prefix}.name 必须是非空字符串")
        elif name in seen_names:
            errors.append(f"{prefix}.name 重复: {name!r}")
        else:
            seen_names.add(name)

        status = entry.get("status", "ready")
        if status not in ("ready", "unknown"):
            errors.append(f"{prefix}.status 必须是 'ready' 或 'unknown'")

        series = entry.get("series")
        if not isinstance(series, dict):
            errors.append(f"{prefix}.series 必须是对象")
            continue

        for grain, pattern in (("week", ISO_WEEK_RE), ("day", ISO_DAY_RE)):
            points = series.get(grain)
            if points is None:
                continue
            if not isinstance(points, list):
                errors.append(f"{prefix}.series.{grain} 必须是数组")
                continue
            seen_buckets: set[str] = set()
            for p_idx, pt in enumerate(points):
                p_prefix = f"{prefix}.series.{grain}[{p_idx}]"
                if not isinstance(pt, dict):
                    errors.append(f"{p_prefix} 必须是对象")
                    continue
                bucket = pt.get(grain)
                other_grain = "day" if grain == "week" else "week"
                if not isinstance(bucket, str) or not pattern.match(bucket):
                    errors.append(f"{p_prefix}.{grain} 格式无效: {bucket!r}")
                elif bucket in seen_buckets:
                    errors.append(f"{p_prefix}.{grain} 重复时间桶: {bucket!r}")
                else:
                    seen_buckets.add(bucket)
                if pt.get(other_grain) is not None:
                    errors.append(f"{p_prefix} 不得同时包含 {other_grain}")

                val = pt.get("value")
                if isinstance(val, bool) or not (
                    (isinstance(val, (int, float)) and math.isfinite(val))
                    or (isinstance(val, str) and val.strip())
                ):
                    errors.append(f"{p_prefix}.value 必须是有限数值或非空字符串")

                cov = pt.get("coverage")
                if cov is not None:
                    if (
                        not isinstance(cov, dict)
                        or not parse_iso_datetime_with_offset(cov.get("start"))
                        or not parse_iso_datetime_with_offset(cov.get("end"))
                    ):
                        errors.append(f"{p_prefix}.coverage 必须包含带时区的 start/end")

    return errors


def semantic_fingerprint(payload: dict) -> str:
    """Stable comparison key ignoring volatile timestamps/run metadata."""
    core = {
        "schema": payload.get("schema"),
        "sourceDomain": payload.get("sourceDomain"),
        "timezone": payload.get("timezone"),
        "freshnessPolicy": payload.get("freshnessPolicy"),
        "metrics": payload.get("metrics"),
    }
    return sha256_bytes(json.dumps(core, ensure_ascii=False, sort_keys=True).encode("utf-8"))


def write_json_atomic(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(payload, ensure_ascii=False, indent=2) + "\n"
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(path)


def rebuild_manifest(snapshot_dir: Path, now_iso: str) -> Path:
    domains: dict[str, dict] = {}
    if snapshot_dir.is_dir():
        for file_path in sorted(snapshot_dir.glob("*.json")):
            if file_path.name == "manifest.json":
                continue
            try:
                raw_bytes = file_path.read_bytes()
                data = json.loads(raw_bytes.decode("utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if validate_snapshot_payload(data):
                continue
            domain = data["sourceDomain"]
            domains[domain] = {
                "file": file_path.name,
                "generatedAt": data["generatedAt"],
                "sha256": sha256_bytes(raw_bytes),
                "metrics": [m["name"] for m in data.get("metrics", [])],
            }
    manifest = {
        "schema": MANIFEST_SCHEMA_VERSION,
        "updatedAt": now_iso,
        "domains": domains,
    }
    manifest_path = snapshot_dir / "manifest.json"
    write_json_atomic(manifest_path, manifest)
    return manifest_path


def rolling_week_window(weeks: int, tz: ZoneInfo, now: dt.datetime) -> tuple[str, str]:
    today = now.date()
    this_monday = today - dt.timedelta(days=today.weekday())
    since = this_monday - dt.timedelta(days=(weeks - 1) * 7)
    until = this_monday + dt.timedelta(days=7)
    return since.isoformat(), until.isoformat()


def run_collector_script(
    repo_root: Path,
    script_rel: str,
    metric_arg: str,
    since: str,
    until: str,
    tz_name: str,
    data_commit: str | None,
) -> dict:
    script_path = repo_root / script_rel
    if not script_path.is_file():
        die(f"采集脚本不存在: {script_path}")
    env = dict(os.environ)
    env["BW_METRICS_TIMEZONE"] = tz_name
    env["BW_METRICS_DATA_ROOT"] = str(repo_root)
    if data_commit:
        env["BW_METRICS_DATA_COMMIT"] = data_commit
    proc = subprocess.run(
        [
            sys.executable,
            str(script_path),
            "--metric",
            metric_arg,
            "--since",
            since,
            "--until",
            until,
            "--granularity",
            "week",
        ],
        cwd=str(repo_root),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        stdin=subprocess.DEVNULL,
    )
    if proc.returncode != 0:
        die(
            f"执行 {script_rel} --metric {metric_arg} 失败 (exit {proc.returncode}): "
            f"{(proc.stderr or proc.stdout).strip()[:400]}"
        )
    try:
        output = json.loads(proc.stdout)
    except json.JSONDecodeError as err:
        die(f"{script_rel} --metric {metric_arg} 输出不是合法 JSON: {err}")
    if not isinstance(output, dict) or not isinstance(output.get("points"), list):
        die(f"{script_rel} --metric {metric_arg} 输出缺少 points 数组")
    return output


def collect_domain(
    repo_root: Path,
    domain: str,
    weeks: int,
    tz_name: str,
    tz: ZoneInfo,
    now: dt.datetime,
    mode: str,
    workflow: str | None,
    run_url: str | None,
    stale_after_hours: int,
    definitions: dict[str, dict],
) -> dict:
    spec = DOMAIN_SPECS[domain]
    script_rel = spec["script"]
    script_bytes = (repo_root / script_rel).read_bytes()
    data_commit = git_stdout(repo_root, ["rev-parse", "HEAD"])
    repo_slug = resolve_repo_slug(repo_root)
    since, until = rolling_week_window(weeks, tz, now)

    metrics_entries: list[dict] = []
    for metric_name, metric_arg in spec["metrics"]:
        out = run_collector_script(
            repo_root, script_rel, metric_arg, since, until, tz_name, data_commit
        )
        points = out.get("points") or []
        note = out.get("note")
        defn = definitions.get(metric_name)
        entry: dict = {
            "name": metric_name,
            "unit": defn["unit"] if defn else "",
            "status": "ready" if points else "unknown",
            "note": note if note else None,
            "series": {
                "week": points,
            },
        }
        if defn and defn.get("definitionHash"):
            entry["definitionHash"] = defn["definitionHash"]
        metrics_entries.append(entry)

    generator: dict = {
        "mode": mode,
        "scriptRevision": sha256_bytes(script_bytes),
    }
    if workflow:
        generator["workflow"] = workflow
    if run_url:
        generator["runUrl"] = run_url

    data_target: dict = {}
    if repo_slug:
        data_target["repository"] = repo_slug
    if data_commit:
        data_target["dataCommit"] = data_commit
        data_target["configurationCommit"] = data_commit

    return {
        "schema": SCHEMA_VERSION,
        "sourceDomain": domain,
        "generatedAt": now.isoformat(timespec="seconds"),
        "timezone": tz_name,
        "generator": generator,
        "dataTarget": data_target,
        "freshnessPolicy": {
            "staleAfterHours": stale_after_hours,
        },
        "metrics": metrics_entries,
    }


def write_domain_snapshot(
    output_dir: Path,
    domain: str,
    payload: dict,
    skip_if_unchanged: bool,
) -> bool:
    errors = validate_snapshot_payload(payload, expected_domain=domain)
    if errors:
        die(f"快照校验失败 ({domain}):\n- " + "\n- ".join(errors))

    target = output_dir / f"{domain}.json"
    if skip_if_unchanged and target.is_file():
        try:
            existing = json.loads(target.read_text(encoding="utf-8"))
            if semantic_fingerprint(existing) == semantic_fingerprint(payload):
                print(f"[unchanged] {target}")
                return False
        except (OSError, json.JSONDecodeError):
            pass

    write_json_atomic(target, payload)
    print(f"[written] {target}")
    return True


def cmd_collect(args: argparse.Namespace) -> int:
    repo_root = Path(args.repo_root).resolve() if args.repo_root else repo_root_from_script()
    try:
        tz = ZoneInfo(args.timezone)
    except ZoneInfoNotFoundError:
        die(f"无效时区: {args.timezone}（Windows 需 pip install tzdata）")

    if args.domain == "all-public":
        domains = list(PUBLIC_DOMAINS)
    elif args.domain == "all":
        domains = list(ALL_DOMAINS)
    else:
        domains = [args.domain]

    mode = args.mode
    if not mode:
        mode = "github-actions" if os.environ.get("GITHUB_ACTIONS") == "true" else "manual"

    now = dt.datetime.now(tz)
    definitions = load_metric_definitions(repo_root)
    output_dir = Path(args.output_dir)
    if not output_dir.is_absolute():
        output_dir = repo_root / output_dir

    changed = False
    for domain in domains:
        payload = collect_domain(
            repo_root=repo_root,
            domain=domain,
            weeks=args.weeks,
            tz_name=args.timezone,
            tz=tz,
            now=now,
            mode=mode,
            workflow=args.workflow,
            run_url=args.run_url,
            stale_after_hours=args.stale_after_hours,
            definitions=definitions,
        )
        if write_domain_snapshot(output_dir, domain, payload, args.skip_if_unchanged):
            changed = True

    if args.write_manifest and (changed or not (output_dir / "manifest.json").is_file()):
        manifest_path = rebuild_manifest(output_dir, now.isoformat(timespec="seconds"))
        print(f"[manifest] {manifest_path}")
    return 0


def cmd_validate(args: argparse.Namespace) -> int:
    repo_root = Path(args.repo_root).resolve() if args.repo_root else repo_root_from_script()
    files: list[Path] = []
    if args.file:
        files.append(Path(args.file))
    else:
        snapshot_dir = Path(args.snapshot_dir)
        if not snapshot_dir.is_absolute():
            snapshot_dir = repo_root / snapshot_dir
        if not snapshot_dir.is_dir():
            die(f"快照目录不存在: {snapshot_dir}")
        files = sorted(p for p in snapshot_dir.glob("*.json") if p.name != "manifest.json")
        if not files:
            die(f"快照目录为空: {snapshot_dir}")

    failed = False
    for path in files:
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as err:
            print(f"[FAIL] {path}: 无法读取或解析 JSON ({err})", file=sys.stderr)
            failed = True
            continue
        expected_domain = path.stem if not args.file else args.domain
        errors = validate_snapshot_payload(payload, expected_domain=expected_domain)
        if errors:
            print(f"[FAIL] {path}:", file=sys.stderr)
            for err in errors:
                print(f"  - {err}", file=sys.stderr)
            failed = True
        else:
            count = len(payload.get("metrics") or [])
            print(f"[OK] {path} (domain={payload['sourceDomain']}, metrics={count})")

    return 2 if failed else 0


def cmd_write_domain(args: argparse.Namespace) -> int:
    repo_root = Path(args.repo_root).resolve() if args.repo_root else repo_root_from_script()
    if args.input == "-":
        raw_text = sys.stdin.read()
    else:
        raw_text = Path(args.input).read_text(encoding="utf-8")
    try:
        payload = json.loads(raw_text)
    except json.JSONDecodeError as err:
        die(f"输入不是合法 JSON: {err}")

    output_dir = Path(args.output_dir)
    if not output_dir.is_absolute():
        output_dir = repo_root / output_dir

    changed = write_domain_snapshot(output_dir, args.domain, payload, args.skip_if_unchanged)
    if args.write_manifest and (changed or not (output_dir / "manifest.json").is_file()):
        tz_name = payload.get("timezone") or DEFAULT_TIMEZONE
        try:
            tz = ZoneInfo(tz_name)
        except ZoneInfoNotFoundError:
            tz = dt.timezone.utc
        manifest_path = rebuild_manifest(output_dir, dt.datetime.now(tz).isoformat(timespec="seconds"))
        print(f"[manifest] {manifest_path}")
    return 0


def main() -> int:
    sys.stderr.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(encoding="utf-8")

    parser = argparse.ArgumentParser(description="Builder Workbench 指标快照工具")
    parser.add_argument("--repo-root", default=None, help="项目仓根目录（默认脚本所在仓库）")
    sub = parser.add_subparsers(dest="command", required=True)

    p_collect = sub.add_parser("collect", help="采集并生成分域快照 JSON")
    p_collect.add_argument(
        "--domain",
        required=True,
        choices=(*ALL_DOMAINS, "all-public", "all"),
        help="采集域：pr-delivery | version-ops | collab-usage | all-public | all",
    )
    p_collect.add_argument("--weeks", type=int, default=DEFAULT_WEEKS, help="保留滚动周数（默认 26）")
    p_collect.add_argument("--timezone", default=DEFAULT_TIMEZONE, help="IANA 时区（默认 Asia/Shanghai）")
    p_collect.add_argument("--output-dir", default=DEFAULT_SNAPSHOT_DIR, help="输出目录")
    p_collect.add_argument("--mode", default=None, help="generator.mode（github-actions|bot|manual）")
    p_collect.add_argument("--workflow", default=None, help="generator.workflow")
    p_collect.add_argument("--run-url", default=None, help="generator.runUrl")
    p_collect.add_argument(
        "--stale-after-hours",
        type=int,
        default=DEFAULT_STALE_AFTER_HOURS,
        help="过期阈值小时数（默认 36）",
    )
    p_collect.add_argument(
        "--skip-if-unchanged",
        action="store_true",
        help="语义内容未变化时跳过覆写，避免噪声提交",
    )
    p_collect.add_argument("--write-manifest", action="store_true", help="同步更新 manifest.json")
    p_collect.set_defaults(func=cmd_collect)

    p_val = sub.add_parser("validate", help="校验快照 JSON 是否符合 bw/metrics-snapshot/v1 契约")
    p_val.add_argument("--snapshot-dir", default=DEFAULT_SNAPSHOT_DIR, help="快照目录")
    p_val.add_argument("--file", default=None, help="仅校验单个文件")
    p_val.add_argument("--domain", default=None, help="单文件校验时期望的 sourceDomain")
    p_val.set_defaults(func=cmd_validate)

    p_write = sub.add_parser("write-domain", help="校验外部 JSON 载荷并写入目标域快照文件")
    p_write.add_argument("--domain", required=True, help="目标域名称（如 collab-usage）")
    p_write.add_argument("--input", required=True, help="输入 JSON 路径（- 表示 stdin）")
    p_write.add_argument("--output-dir", default=DEFAULT_SNAPSHOT_DIR, help="输出目录")
    p_write.add_argument("--skip-if-unchanged", action="store_true", help="语义未变化时跳过覆写")
    p_write.add_argument("--write-manifest", action="store_true", help="同步更新 manifest.json")
    p_write.set_defaults(func=cmd_write_domain)

    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
