"""Offline unit tests for .bw/scripts/metrics-snapshot.py and PR files enrichment."""

import datetime as dt
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from zoneinfo import ZoneInfo

sys.dont_write_bytecode = True


def load_module(filename: str):
    spec = importlib.util.spec_from_file_location(
        filename.replace("-", "_"), Path(__file__).with_name(filename + ".py")
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


snap_mod = load_module("metrics-snapshot")
pr_mod = load_module("pr-delivery-metrics")
TZ = ZoneInfo("Asia/Shanghai")


def sample_snapshot(domain: str = "collab-usage", value: int = 118, generated_at: str = "2026-12-23T06:00:00+08:00") -> dict:
    return {
        "schema": "bw/metrics-snapshot/v1",
        "sourceDomain": domain,
        "generatedAt": generated_at,
        "timezone": "Asia/Shanghai",
        "generator": {"mode": "bot"},
        "freshnessPolicy": {"staleAfterHours": 36},
        "metrics": [
            {
                "name": "多人协作周调用量",
                "unit": "次",
                "status": "ready",
                "note": None,
                "series": {
                    "week": [
                        {
                            "week": "2026-W50",
                            "value": value,
                            "sub": "协作活跃占比 42.5%（17/40 人）",
                        }
                    ]
                },
            }
        ],
    }


class MetricsSnapshotTests(unittest.TestCase):
    def test_validate_accepts_valid_and_rejects_malformed(self):
        self.assertEqual(snap_mod.validate_snapshot_payload(sample_snapshot(), "collab-usage"), [])

        bad = sample_snapshot()
        bad["schema"] = "bw/metrics-snapshot/v99"
        bad["generatedAt"] = "2026-12-23 06:00:00"
        bad["metrics"][0]["series"]["week"].append({"week": "2026-W50", "value": 99})
        errs = snap_mod.validate_snapshot_payload(bad, "pr-delivery")
        self.assertTrue(any("schema" in e for e in errs))
        self.assertTrue(any("sourceDomain" in e for e in errs))
        self.assertTrue(any("generatedAt" in e for e in errs))
        self.assertTrue(any("重复时间桶" in e for e in errs))

    def test_write_domain_skip_if_unchanged_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp) / "snapshots"
            first = sample_snapshot(generated_at="2026-12-22T06:00:00+08:00")
            self.assertTrue(snap_mod.write_domain_snapshot(out_dir, "collab-usage", first, True))

            # Same semantic data with newer generatedAt should skip overwrite
            second = sample_snapshot(generated_at="2026-12-23T06:00:00+08:00")
            self.assertFalse(snap_mod.write_domain_snapshot(out_dir, "collab-usage", second, True))

            # Changed metric value should overwrite
            third = sample_snapshot(value=142, generated_at="2026-12-23T06:00:00+08:00")
            self.assertTrue(snap_mod.write_domain_snapshot(out_dir, "collab-usage", third, True))

            manifest_path = snap_mod.rebuild_manifest(out_dir, "2026-12-23T06:00:00+08:00")
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            self.assertEqual(manifest["schema"], "bw/metrics-snapshot-manifest/v1")
            self.assertIn("collab-usage", manifest["domains"])
            self.assertEqual(manifest["domains"]["collab-usage"]["metrics"], ["多人协作周调用量"])

    def test_definition_hash_matches_metrics_toml(self):
        repo_root = Path(__file__).resolve().parent.parent.parent
        defs = snap_mod.load_metric_definitions(repo_root)
        self.assertIn("PR 合入周期（P50）", defs)
        self.assertTrue(defs["PR 合入周期（P50）"]["definitionHash"].startswith("sha256:"))
        self.assertEqual(len(defs["PR 合入周期（P50）"]["definitionHash"]), 71)

    def test_enrich_merged_pr_files_detects_pure_planning_pr_and_excludes_mixed(self):
        prs = [
            {
                "number": 101,
                "headRefName": "custom/update-plan",
                "title": "update",
                "createdAt": "2026-12-14T01:00:00Z",
                "mergedAt": "2026-12-14T21:00:00Z",
            },
            {
                "number": 102,
                "headRefName": "feat/mixed-change",
                "title": "feat: mixed",
                "createdAt": "2026-12-14T01:00:00Z",
                "mergedAt": "2026-12-14T11:00:00Z",
            },
        ]
        graphql_resp = {
            "data": {
                "repository": {
                    "pr_101": {
                        "files": {
                            "totalCount": 1,
                            "nodes": [{"path": ".bw/planning/v1.6/data.json"}],
                        }
                    },
                    "pr_102": {
                        "files": {
                            "totalCount": 2,
                            "nodes": [
                                {"path": ".bw/planning/v1.6/data.json"},
                                {"path": "src/main/index.ts"},
                            ],
                        }
                    },
                }
            }
        }
        fake_proc = subprocess.CompletedProcess(
            args=["gh"], returncode=0, stdout=json.dumps(graphql_resp), stderr=""
        )
        now = dt.datetime(2026, 12, 20, 12, 0, tzinfo=TZ)
        with mock.patch.object(pr_mod.subprocess, "run", return_value=fake_proc):
            pr_mod.enrich_merged_pr_files(
                "org/repo", prs, dt.date(2026, 12, 14), dt.date(2026, 12, 21), TZ, now
            )
        pts = pr_mod.build_merge_cycle_points(
            prs, "org/repo", "week", dt.date(2026, 12, 14), dt.date(2026, 12, 21), TZ, now
        )
        self.assertEqual(len(pts), 1)
        self.assertEqual(pts[0]["week"], "2026-W51")
        self.assertEqual(pts[0]["value"], 20.0)
        self.assertEqual(pts[0]["sub"], "周合入计划/验收 1 个")


if __name__ == "__main__":
    unittest.main()
