"""Unit tests for the three key-feature metric collectors (offline, deterministic)."""

import contextlib
import datetime as dt
import importlib.util
import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo

sys_path = str(Path(__file__).parent)
import sys

sys.dont_write_bytecode = True
if sys_path not in sys.path:
    sys.path.insert(0, sys_path)


def load_module(filename: str):
    spec = importlib.util.spec_from_file_location(
        filename.replace("-", "_"), Path(__file__).with_name(filename + ".py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


pr_mod = load_module("pr-delivery-metrics")
collab_mod = load_module("collab-usage-metrics")
ver_mod = load_module("version-ops-metrics")
TZ = ZoneInfo("Asia/Shanghai")


class PrDeliveryMetricsTests(unittest.TestCase):
    def test_plan_or_acceptance_pr_filter(self):
        self.assertTrue(pr_mod.is_plan_or_acceptance_pr({"headRefName": "bw/v1.5.0/plan"}))
        self.assertTrue(pr_mod.is_plan_or_acceptance_pr({"headRefName": "bw/v1.4.0/acceptance"}))
        self.assertTrue(pr_mod.is_plan_or_acceptance_pr({"headRefName": "bw/week-plan"}))
        self.assertTrue(pr_mod.is_plan_or_acceptance_pr({"headRefName": "bw/week-acceptance"}))
        self.assertTrue(
            pr_mod.is_plan_or_acceptance_pr(
                {"headRefName": "custom/archive", "title": "chore(version-plan): 归档 v1.6 计划"}
            )
        )
        self.assertTrue(
            pr_mod.is_plan_or_acceptance_pr(
                {"headRefName": "custom/archive", "title": "计划：v1.6 版本目标与验收标准"}
            )
        )
        self.assertTrue(
            pr_mod.is_plan_or_acceptance_pr(
                {
                    "headRefName": "custom/branch",
                    "title": "update v1.6",
                    "files": [{"path": ".bw/planning/v1.6/data.json"}],
                }
            )
        )
        # Normal feature PRs, bw/project milestone PRs, and mixed code+.bw/planning PRs are excluded.
        self.assertFalse(
            pr_mod.is_plan_or_acceptance_pr(
                {"headRefName": "feat/overview-scoreboard", "title": "feat: scoreboard"}
            )
        )
        self.assertFalse(
            pr_mod.is_plan_or_acceptance_pr(
                {"headRefName": "bw/project", "title": "项目里程碑与版本排期"}
            )
        )
        self.assertFalse(
            pr_mod.is_plan_or_acceptance_pr(
                {
                    "headRefName": "feat/mixed",
                    "title": "feat: mixed change",
                    "files": [
                        {"path": ".bw/planning/v1.6/data.json"},
                        {"path": "src/renderer/index.tsx"},
                    ],
                }
            )
        )

    def test_merge_cycle_and_first_feedback_weekly_aggregation(self):
        prs = [
            {
                "number": 1,
                "headRefName": "bw/v1.1/plan",
                "title": "chore(version-plan): v1.1 版本计划归档",
                "createdAt": "2026-11-16T02:00:00Z",
                "mergedAt": "2026-11-16T04:00:00Z",
                "reviews": [{"submittedAt": "2026-11-16T03:00:00Z", "state": "APPROVED"}],
                "statusCheckRollup": [
                    {"conclusion": "SUCCESS", "completedAt": "2026-11-16T02:30:00Z"}
                ],
            },
            {
                "number": 2,
                "headRefName": "bw/v1.1/acceptance",
                "title": "chore(version-acceptance): v1.1 验收材料",
                "createdAt": "2026-11-17T02:00:00Z",
                "mergedAt": "2026-11-17T06:00:00Z",
                "reviews": [{"submittedAt": "2026-11-17T03:30:00Z", "state": "CHANGES_REQUESTED"}],
                "statusCheckRollup": [
                    {"conclusion": "FAILURE", "completedAt": "2026-11-17T02:20:00Z"},
                    {"conclusion": "SUCCESS", "completedAt": "2026-11-17T04:00:00Z"},
                ],
            },
            {
                "number": 99,
                "headRefName": "feat/non-planning-pr",
                "title": "feat: unrelated feature PR excluded from merge-cycle",
                "createdAt": "2026-11-18T00:00:00Z",
                "mergedAt": "2026-11-19T12:00:00Z",
                "reviews": [],
                "statusCheckRollup": [],
            },
            {
                "number": 3,
                "headRefName": "bw/v1.5.0/plan",
                "title": "计划：v1.5.0 版本目标与验收标准",
                "createdAt": "2026-12-14T01:00:00Z",
                "mergedAt": "2026-12-14T02:00:00Z",
                "reviews": [],
                "statusCheckRollup": [
                    {"conclusion": "SUCCESS", "completedAt": "2026-12-14T01:12:00Z"}
                ],
            },
        ]
        now = dt.datetime(2026, 12, 14, 15, 0, tzinfo=TZ)
        merge_pts = pr_mod.build_merge_cycle_points(
            prs, "org/repo", "week", dt.date(2026, 11, 16), dt.date(2026, 12, 21), TZ, now
        )
        self.assertEqual([p["week"] for p in merge_pts], ["2026-W47", "2026-W51"])
        # W47: PR #1 (2h) and PR #2 (4h) -> median 3.0h; PR #99 (36h feature PR) excluded
        self.assertEqual(merge_pts[0]["value"], 3.0)
        self.assertEqual(merge_pts[0]["sub"], "周合入计划/验收 2 个")
        self.assertNotIn("coverage", merge_pts[0])
        # W51 is in progress -> has coverage
        self.assertEqual(merge_pts[1]["value"], 1.0)
        self.assertIn("coverage", merge_pts[1])

        fb_pts = pr_mod.build_first_feedback_points(
            prs, "org/repo", "week", dt.date(2026, 11, 16), dt.date(2026, 12, 21), TZ, now
        )
        self.assertEqual([p["week"] for p in fb_pts], ["2026-W47", "2026-W51"])
        # PR #1 first feedback: 0.5h (CI SUCCESS); PR #2 first feedback: 1.5h (review before SUCCESS) -> median 1.0h
        self.assertEqual(fb_pts[0]["value"], 1.0)
        self.assertEqual(fb_pts[0]["sub"], "一次过检 50.0%（1/2）")
        self.assertEqual(fb_pts[1]["value"], 0.2)
        self.assertEqual(fb_pts[1]["sub"], "一次过检 100.0%（1/1）")


class CollabUsageMetricsTests(unittest.TestCase):
    def test_local_batches_and_summary_extraction(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            day_dir = root / "usage-batches" / "2026-12-08"
            day_dir.mkdir(parents=True)
            rows = [
                {
                    "id": "e1",
                    "install": "i1",
                    "user": "alice",
                    "at": "2026-12-08T02:00:00Z",
                    "event": "bw_usage_action",
                    "attributes": {"action_id": "host.connect"},
                },
                {
                    "id": "e2",
                    "install": "i1",
                    "user": "alice",
                    "at": "2026-12-08T02:05:00Z",
                    "event": "bw_usage_action",
                    "attributes": {"action_id": "session.create", "host_type": "shared"},
                },
                {
                    "id": "e3",
                    "install": "i2",
                    "user": "bob",
                    "at": "2026-12-08T03:00:00Z",
                    "event": "bw_usage_action",
                    "attributes": {"action_id": "artifact.share"},
                },
                {
                    "id": "e4",
                    "install": "i3",
                    "user": "carol",
                    "at": "2026-12-08T04:00:00Z",
                    "event": "meaningful_activity_day",
                    "attributes": {},
                },
            ]
            (day_dir / "batch.ndjson").write_text(
                "\n".join(json.dumps(r) for r in rows), encoding="utf-8"
            )
            now = dt.datetime(2026, 12, 14, 15, 0, tzinfo=TZ)
            calls = collab_mod.build_points(
                "weekly-calls",
                "week",
                dt.date(2026, 12, 7),
                dt.date(2026, 12, 14),
                TZ,
                now,
                lambda s, e: collab_mod.summarize_local_usage_dir(root, s, e, TZ),
                "本地测试",
            )
            self.assertEqual(len(calls), 1)
            self.assertEqual(calls[0]["week"], "2026-W50")
            self.assertEqual(calls[0]["value"], 3)
            self.assertIn("66.7%（2/3 人）", calls[0]["sub"])

            active = collab_mod.build_points(
                "active-features",
                "week",
                dt.date(2026, 12, 7),
                dt.date(2026, 12, 14),
                TZ,
                now,
                lambda s, e: collab_mod.summarize_local_usage_dir(root, s, e, TZ),
                "本地测试",
            )
            self.assertEqual(active[0]["value"], 3)
            self.assertIn("共享→会话转化 100.0%（1/1）", active[0]["sub"])

    def test_empty_summary_skips_bucket_honestly(self):
        self.assertIsNone(collab_mod.extract_collab_metrics({"receivedEvents": 0, "features": []}))

    def test_cli_unconfigured_exits_zero_with_empty_points_and_neutral_note(self):
        script = str(Path(__file__).with_name("collab-usage-metrics.py"))
        env = {k: v for k, v in os.environ.items() if k not in ("BW_SHARE_OPERATIONS_PASSWORD", "BW_SHARE_USAGE_DATA_DIR")}
        env["BW_METRICS_TIMEZONE"] = "Asia/Shanghai"
        for metric in ("weekly-calls", "active-features"):
            proc = subprocess.run(
                [sys.executable, script, "--metric", metric, "--since", "2026-11-16", "--until", "2026-12-21", "--granularity", "week"],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            payload = json.loads(proc.stdout)
            self.assertEqual(payload["points"], [])
            self.assertIn("BW_SHARE_OPERATIONS_PASSWORD", payload.get("note", ""))

    def test_cli_empty_local_batches_exits_zero_and_missing_dir_exits_two(self):
        script = str(Path(__file__).with_name("collab-usage-metrics.py"))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "usage-batches").mkdir(parents=True)
            env = {k: v for k, v in os.environ.items() if k != "BW_SHARE_OPERATIONS_PASSWORD"}
            env["BW_METRICS_TIMEZONE"] = "Asia/Shanghai"
            env["BW_SHARE_USAGE_DATA_DIR"] = str(root)
            proc = subprocess.run(
                [sys.executable, script, "--metric", "weekly-calls", "--since", "2026-12-07", "--until", "2026-12-14", "--granularity", "week"],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            payload = json.loads(proc.stdout)
            self.assertEqual(payload["points"], [])
            self.assertIn("暂无", payload.get("note", ""))

            env["BW_SHARE_USAGE_DATA_DIR"] = str(root / "nonexistent")
            err_proc = subprocess.run(
                [sys.executable, script, "--metric", "weekly-calls", "--since", "2026-12-07", "--until", "2026-12-14", "--granularity", "week"],
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertEqual(err_proc.returncode, 2)


class VersionOpsMetricsTests(unittest.TestCase):
    def test_e2e_cycle_and_milestone_traceability(self):
        materials = [
            (
                "v1.4.0",
                {
                    "version": "v1.4.0",
                    "timeWindow": {"start": "2026-12-07", "end": "2026-12-11"},
                    "goals": [{"goalId": "G1", "title": "Goal 1", "acceptance": "Done"}],
                    "tasks": [{"number": 100}],
                    "workflow": {"stage": "archive", "updatedAt": "2026-12-08T00:00:00Z"},
                },
                {
                    "version": "v1.4.0",
                    "taskSnapshot": [{"reference": {"number": 100}}],
                    "results": [
                        {
                            "goalId": "G1",
                            "decision": {
                                "outcome": "met",
                                "recordedAt": "2026-12-11T12:00:00Z",
                            },
                        }
                    ],
                    "minutes": {"confirmed": True, "confirmedAt": "2026-12-14T00:00:00Z"},
                    "workflow": {"stage": "archive", "updatedAt": "2026-12-14T00:00:00Z"},
                },
            )
        ]
        merged_prs = [
            {
                "number": 201,
                "createdAt": "2026-12-08T12:00:00Z",
                "mergedAt": "2026-12-09T00:00:00Z",
                "body": "关联 #100",
            },
            {
                "number": 202,
                "createdAt": "2026-12-10T00:00:00Z",
                "mergedAt": "2026-12-11T00:00:00Z",
                "body": "关联 #100",
            },
        ]
        facts = ver_mod.extract_version_facts(materials, merged_prs, TZ)
        now = dt.datetime(2026, 12, 14, 15, 0, tzinfo=TZ)
        e2e = ver_mod.build_e2e_points(
            facts, "week", dt.date(2026, 12, 7), dt.date(2026, 12, 21), TZ, now
        )
        self.assertEqual([p["week"] for p in e2e], ["2026-W51"])
        self.assertEqual(e2e[0]["value"], 6.0)
        self.assertIn("全流程闭环 100.0%", e2e[0]["sub"])
        self.assertIn("开发 3.0天/验收 3.0天", e2e[0]["sub"])

        trace = ver_mod.build_trace_points(
            facts, "week", dt.date(2026, 12, 7), dt.date(2026, 12, 21), TZ, now
        )
        self.assertEqual([p["week"] for p in trace], ["2026-W50"])
        self.assertEqual(trace[0]["value"], 100.0)
        self.assertIn("首 PR 合入 1.0天", trace[0]["sub"])


if __name__ == "__main__":
    unittest.main()
