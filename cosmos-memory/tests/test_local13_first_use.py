"""Actual subprocess first-use persistence on an isolated, user-created store.

The payloads are authorized synthetic fixtures. MCP sessions are engineering
processes, never new native Codex/Claude conversations or model inference.
No global Skill, installed app, client configuration or real HOME is selected.
"""
import hashlib
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
INITIALIZER = ROOT / "cosmos-memory/adapters/user_store_adapter.py"
SKILL = ROOT / "skills/cosmos-memory/scripts/memory.py"
MCP = ROOT / "cosmos-memory/adapters/mcp_server.py"
DESKTOP = ROOT / "cosmos-memory/adapters/local_memory.py"
PROJECT = "local13 first-use synthetic project"


class EngineeringMCP:
    def __init__(self, database, project, environment):
        self.sequence = 0
        self.process = subprocess.Popen(
            [sys.executable, "-I", "-S", "-B", str(MCP),
             "--database", str(database), "--project", project],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf8", bufsize=1, env=environment)
        self.request("initialize", {"protocolVersion": "2025-11-25",
            "capabilities": {}, "clientInfo": {
                "name": "local13-engineering-process", "version": "first-use-test"}})
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0",
            "method": "notifications/initialized"}) + "\n")
        self.process.stdin.flush()

    def request(self, method, params):
        self.sequence += 1
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.sequence,
            "method": method, "params": params}, ensure_ascii=False) + "\n")
        self.process.stdin.flush()
        if not select.select([self.process.stdout], [], [], 15)[0]:
            raise AssertionError("MCP response unconfirmed; no write retry")
        line = self.process.stdout.readline()
        if not line:
            raise AssertionError("MCP stopped; no write retry")
        response = json.loads(line)
        if response.get("id") != self.sequence or "error" in response:
            raise AssertionError(response)
        return response["result"]

    def tool(self, name, **arguments):
        response = self.request("tools/call", {"name": name, "arguments": arguments})
        return json.loads(response["content"][0]["text"])

    def close(self):
        if self.process.stdin and not self.process.stdin.closed:
            self.process.stdin.close()
        try:
            self.process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=4)
        self.process.stdout.close()
        self.process.stderr.close()


class FirstUseProcessTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="cosmos-local13-first-use-")
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name).resolve()
        self.home = self.base / "isolated-home"
        self.home.mkdir(mode=0o700)
        self.store = self.base / "explicit-new-private-store"
        self.database = self.store / "memory.sqlite3"
        self.environment = {"PATH": "/usr/bin:/bin", "HOME": str(self.home),
            "LANG": "en_US.UTF-8", "PYTHONIOENCODING": "utf-8",
            "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1",
            "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "DO_NOT_TRACK": "1"}
        # A pre-existing conventional path must never be discovered or adopted.
        self.decoy = self.home / ".cosmos-memory"
        self.decoy.mkdir(mode=0o700)
        self.decoy_database = self.decoy / "cosmos.db"
        self.decoy_database.write_bytes(b"synthetic decoy, never open or initialize")
        self.decoy_digest = hashlib.sha256(self.decoy_database.read_bytes()).hexdigest()

    def run_json(self, executable, request, *arguments, environment=None):
        result = subprocess.run([sys.executable, "-I", "-S", "-B", str(executable), *arguments],
            input=json.dumps(request, ensure_ascii=False), text=True, encoding="utf8",
            capture_output=True, timeout=30, env=environment or self.environment)
        try:
            value = json.loads(result.stdout)
        except ValueError:
            self.fail("No bounded JSON outcome; no mutation retry: " +
                      (result.stderr or result.stdout)[:1200])
        return result.returncode, value

    def initialize(self, approved=True):
        code, value = self.run_json(INITIALIZER, {"action": "initialize",
            "directory": str(self.store), "project": PROJECT, "approved": approved})
        if approved:
            self.assertEqual(code, 0, value)
            self.assertTrue(value.get("ok"), value)
        return code, value

    def skill(self, request, project=PROJECT):
        if request.get("action") in ("save_draft", "submit", "apply", "reject") and "store_binding" not in request:
            status_code, status = self.run_json(SKILL, {"action": "status"},
                "--data-dir", str(self.store), "organize", "--project", project)
            self.assertEqual(status_code, 0, status)
            self.assertTrue(status.get("ok"), status)
            self.assertEqual(set(status["store_binding"]), {"store_id", "generation"})
            request = {**request, "store_binding": status["store_binding"]}
        code, value = self.run_json(SKILL, request, "--data-dir", str(self.store),
                                   "organize", "--project", project)
        self.assertEqual(code, 0, value)
        self.assertTrue(value.get("ok"), value)
        return value

    def snapshot(self):
        binding = self.base / "explicit-synthetic-test-binding.json"
        if not binding.exists():
            binding.write_text(json.dumps({"format": "cosmos-daily-binding-v1",
                "database": str(self.database), "galaxy": "cosmos-memory-project",
                "index": str(self.base / "unused-index.sqlite3"), "python": sys.executable}))
            binding.chmod(0o600)
        environment = {**self.environment, "COSMOS_MEMORY_BINDING": str(binding)}
        code, value = self.run_json(DESKTOP, {"database": str(self.database),
            "galaxy": "*", "scope": {"privacy": ["public", "internal", "private"],
                "statuses": ["draft", "confirmed"]}, "query": "SQLite", "budget": 12000},
            "reader", environment=environment)
        self.assertEqual(code, 0, value)
        self.assertTrue(value.get("ok"), value)
        return value

    def test_real_first_use_save_classify_close_and_fresh_process_reopen(self):
        _, initial = self.initialize()
        self.assertEqual(initial["first_project"], PROJECT)
        self.assertEqual(initial["state"], "READY")
        code, reopened_status = self.run_json(INITIALIZER, {"action": "status", "database": str(self.database)})
        self.assertEqual(code, 0, reopened_status)
        self.assertEqual(reopened_status["first_project"], PROJECT)
        self.assertFalse((self.store / "synthetic-origin-v1.json").exists())
        self.assertEqual(self.skill({"action": "list"})["records"], [])
        created = self.skill({"action": "save_draft", "request_id": "first-use-save",
            "memory": {"title": "Synthetic persistence decision",
                "content": "Use SQLite for source versions and transactional persistence.",
                "source": "synthetic:local13/first-use/decision-v1", "kind": "decision"}})["record"]
        client = EngineeringMCP(self.database, PROJECT, self.environment)
        self.addCleanup(client.close)
        from_mcp = client.tool("cosmos_show", memory_id=created["id"])
        self.assertTrue(from_mcp["ok"], from_mcp)
        self.assertEqual(from_mcp["record"]["row_version"], created["row_version"])
        suggestion = {"memory_id": created["id"], "row_version": created["row_version"],
            "classification": {"kind": "decision", "domain": "工程", "topic": "持久性",
                "summary": "採用 SQLite 保存來源版本。", "tags": []},
            "evidence": [{"memory_id": created["id"], "row_version": created["row_version"],
                "excerpt": created["content"]}],
            "analyzer": {"engine": "rules", "name": "Explicit synthetic test fixture; no model"},
            "relations": []}
        submitted = client.tool("cosmos_submit_classifications", request_id="first-use-analysis",
                                proposals=[suggestion])
        self.assertTrue(submitted["ok"], submitted)
        applied = client.tool("cosmos_apply_classification",
            proposal_id=submitted["proposals"][0]["proposal_id"],
            reviewer="User-authorized synthetic test", approved=True)
        self.assertTrue(applied["ok"], applied)
        client.close()
        expected = applied["record"]
        self.assertNotEqual(expected["row_version"], created["row_version"])
        before_hash = hashlib.sha256(self.database.read_bytes()).hexdigest()
        before_identity = (self.database.stat().st_dev, self.database.stat().st_ino)
        reopened = self.skill({"action": "show", "memory_id": created["id"]})["record"]
        for key in ("id", "source", "content", "row_version", "tags", "created_at"):
            self.assertEqual(reopened[key], expected[key], key)
        self.assertEqual(reopened["analysis"]["status"], "saved")
        first_snapshot, restarted_snapshot = self.snapshot(), self.snapshot()
        self.assertNotEqual(first_snapshot["reader_pid"], restarted_snapshot["reader_pid"])
        # Snapshot IDs include the read timestamp. Stable Store content must
        # survive a process restart even when the read crosses a second.
        for field in ("source_sha256", "database_identity", "nodes", "links", "timeline"):
            self.assertEqual(first_snapshot[field], restarted_snapshot[field], field)
        for snap in (first_snapshot, restarted_snapshot):
            for view in ("context", "graph", "timeline"):
                self.assertEqual(snap[f"{view}_snapshot_id"], snap["snapshot_id"])
            self.assertEqual(len(snap["nodes"]), 1)
            self.assertEqual(snap["nodes"][0]["id"], expected["id"])
            self.assertEqual(snap["nodes"][0]["source"], expected["source"])
            self.assertEqual(snap["nodes"][0]["row_version"], expected["row_version"])
            self.assertIn("topic:持久性", snap["nodes"][0]["tags"])
        self.assertEqual(hashlib.sha256(self.database.read_bytes()).hexdigest(), before_hash)
        self.assertEqual((self.database.stat().st_dev, self.database.stat().st_ino), before_identity)
        self.assertEqual(hashlib.sha256(self.decoy_database.read_bytes()).hexdigest(), self.decoy_digest)

    def test_repeated_initialization_cannot_replace_existing_memory(self):
        self.initialize()
        record = self.skill({"action": "save_draft", "request_id": "never-replace",
            "memory": {"title": "Synthetic retained source", "content": "Keep this exact record.",
                "source": "synthetic:local13/retained"}})["record"]
        before = self.database.read_bytes()
        identity = self.database.stat().st_ino
        code, value = self.run_json(INITIALIZER, {"action": "initialize",
            "directory": str(self.store), "project": "another project", "approved": True})
        self.assertNotEqual(code, 0, value)
        self.assertFalse(value.get("ok"), value)
        self.assertEqual(self.database.read_bytes(), before)
        self.assertEqual(self.database.stat().st_ino, identity)
        self.assertEqual(self.skill({"action": "show", "memory_id": record["id"]})["record"]["source"],
                         record["source"])

    def test_corrupt_existing_store_stops_without_reset_or_replacement(self):
        self.initialize()
        original_inode = self.database.stat().st_ino
        self.database.write_bytes(b"synthetic damaged SQLite payload; do not repair silently")
        damaged = self.database.read_bytes()
        code, status = self.run_json(INITIALIZER, {"action": "status", "database": str(self.database)})
        self.assertNotEqual(code, 0, status)
        self.assertFalse(status.get("ok"), status)
        code, outcome = self.run_json(INITIALIZER, {"action": "initialize",
            "directory": str(self.store), "project": PROJECT, "approved": True})
        self.assertNotEqual(code, 0, outcome)
        self.assertEqual(self.database.read_bytes(), damaged)
        self.assertEqual(self.database.stat().st_ino, original_inode)

    def test_missing_approval_does_not_create_or_discover_any_store(self):
        code, value = self.initialize(approved=False)
        self.assertNotEqual(code, 0, value)
        self.assertFalse(value.get("ok"), value)
        self.assertFalse(self.store.exists())
        self.assertEqual(hashlib.sha256(self.decoy_database.read_bytes()).hexdigest(), self.decoy_digest)
        self.assertEqual(sorted(p.name for p in self.home.iterdir()), [".cosmos-memory"])

    def test_fresh_other_project_cannot_read_selected_project_record(self):
        self.initialize()
        record = self.skill({"action": "save_draft", "request_id": "scope-only",
            "memory": {"title": "Synthetic scoped decision", "content": "Explicit project scope.",
                "source": "synthetic:local13/scope"}})["record"]
        other = EngineeringMCP(self.database, "unapproved-other-project", self.environment)
        self.addCleanup(other.close)
        result = other.tool("cosmos_show", memory_id=record["id"])
        self.assertFalse(result["ok"], result)
        self.assertEqual(result["code"], "MEMORY_NOT_IN_SCOPE")
        empty = other.tool("cosmos_list", limit=5)
        self.assertTrue(empty["ok"], empty)
        self.assertEqual(empty["records"], [])


if __name__ == "__main__":
    unittest.main()
