"""Cross-process engineering regression on a temporary synthetic store.

The named MCP clients below are protocol test processes, not native Codex or
Claude conversations and not generative-model inference. No external client
configuration, user store, model runner or network endpoint is used.
"""
from contextlib import contextmanager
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
SKILL = ROOT / "skills/cosmos-memory/scripts/memory.py"
MCP = ROOT / "cosmos-memory/adapters/mcp_server.py"
DESKTOP = ROOT / "cosmos-memory/adapters/local_memory.py"
PROJECT = "local12 synthetic starport"


class ProtocolClient:
    def __init__(self, database, name, project=PROJECT):
        self.process = subprocess.Popen(
            [sys.executable, "-I", "-S", "-B", str(MCP),
             "--database", str(database), "--project", project],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1)
        self.sequence = 0
        self.request("initialize", {"protocolVersion": "2025-11-25",
            "capabilities": {}, "clientInfo": {"name": name, "version": "engineering-test"}})
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0",
            "method": "notifications/initialized"}) + "\n")
        self.process.stdin.flush()

    def request(self, method, params):
        self.sequence += 1
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", "id": self.sequence,
            "method": method, "params": params}, ensure_ascii=False) + "\n")
        self.process.stdin.flush()
        if not select.select([self.process.stdout], [], [], 20)[0]:
            raise AssertionError("MCP response timed out; no mutation is retried")
        line = self.process.stdout.readline()
        if not line:
            raise AssertionError("MCP process stopped; no mutation is retried")
        response = json.loads(line)
        if response.get("id") != self.sequence or "error" in response:
            raise AssertionError(response)
        return response["result"]

    def tool(self, name, **arguments):
        result = self.request("tools/call", {"name": name, "arguments": arguments})
        value = json.loads(result["content"][0]["text"])
        if result.get("isError") or not value.get("ok"):
            raise AssertionError(value)
        return value

    def close(self):
        self.process.stdin.close()
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=5)
        self.process.stdout.close()
        self.process.stderr.close()


class SharedFlowTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix="cosmos-local12-protocol-")
        self.addCleanup(self.temporary.cleanup)
        self.base = Path(self.temporary.name).resolve()
        self.store = self.base / "synthetic-memory"
        self.database = self.store / "memory.sqlite3"
        self.skill("init")
        self.binding = self.base / "synthetic-binding.json"
        self.binding.write_text(json.dumps({"format": "cosmos-daily-binding-v1",
            "database": str(self.database), "galaxy": "cosmos-memory-project",
            "index": str(self.base / "unused-index.sqlite3"), "python": sys.executable}))
        self.binding.chmod(0o600)

    def skill(self, *arguments, request=None):
        process = subprocess.run([sys.executable, "-I", "-S", "-B", str(SKILL),
            "--data-dir", str(self.store), *arguments],
            input=json.dumps(request, ensure_ascii=False) if request is not None else None,
            text=True, capture_output=True, timeout=30)
        self.assertEqual(process.returncode, 0, process.stderr or process.stdout)
        return process.stdout

    @contextmanager
    def client(self, name, project=PROJECT):
        client = ProtocolClient(self.database, name, project)
        try:
            yield client
        finally:
            client.close()

    def snapshot(self):
        before = hashlib.sha256(self.database.read_bytes()).hexdigest()
        process = subprocess.run([sys.executable, "-I", "-S", "-B", str(DESKTOP), "reader"],
            input=json.dumps({"database": str(self.database), "galaxy": "*",
                "scope": {"privacy": ["public", "internal", "private"],
                          "statuses": ["draft", "confirmed"]},
                "query": "Starport", "budget": 12000}),
            text=True, capture_output=True, timeout=30,
            env={**os.environ, "COSMOS_MEMORY_BINDING": str(self.binding)})
        self.assertEqual(process.returncode, 0, process.stderr or process.stdout)
        value = json.loads(process.stdout)
        self.assertTrue(value["ok"], value)
        self.assertEqual(before, hashlib.sha256(self.database.read_bytes()).hexdigest())
        self.assertEqual(value["source_sha256"], before)
        self.assertEqual(value["snapshot_id"], value["graph_snapshot_id"])
        self.assertEqual(value["snapshot_id"], value["timeline_snapshot_id"])
        return value

    def proposal(self, row, name, targets=()):
        return {"memory_id": row["id"], "row_version": row["row_version"],
            "classification": {"kind": row["kind"], "domain": "Engineering",
                "topic": "Cross-client continuity", "subtopic": "local12 regression",
                "tags": [], "summary": row["content"]},
            "evidence": [{"memory_id": item["id"], "row_version": item["row_version"],
                "excerpt": item["content"]} for item in (row, *targets)],
            "analyzer": {"engine": "rules", "name": name + " (protocol fixture; not AI)"},
            "relations": [{"to_id": item["id"], "to_row_version": item["row_version"],
                "relation": "related", "reason": "Synthetic handoff progression"}
                for item in targets]}

    def test_two_mcp_clients_fresh_skill_and_desktop_share_saved_classification(self):
        draft_a = {"request_id": "local12-client-a-draft", "memory": {
            "title": "Starport reviewed decision", "kind": "decision",
            "content": "Starport uses one SQLite store; client B should save its progress.",
            "source": "synthetic:local12/protocol-client-a"}}
        with self.client("Codex-protocol-regression") as a:
            client_a_pid = a.process.pid
            first = a.tool("cosmos_save_draft", **draft_a)["record"]
            submitted = a.tool("cosmos_submit_classifications",
                request_id="local12-client-a-analysis",
                proposals=[self.proposal(first, "Client A")])
            proposal_a = submitted["proposals"][0]["proposal_id"]
            self.assertEqual(a.tool("cosmos_list", filters={"topic": "Cross-client continuity"})["records"], [])
            saved = a.tool("cosmos_apply_classification", proposal_id=proposal_a,
                approved=True, reviewer="Synthetic test approval")
            self.assertEqual(saved["receipt"]["status"], "saved")
            first = a.tool("cosmos_show", memory_id=first["id"])["record"]
            self.assertEqual(first["analysis"]["status"], "saved")
            self.assertEqual(first["status"], "draft")
        before = self.snapshot()
        self.assertEqual(len(before["nodes"]), 1)

        with self.client("Claude-protocol-regression") as b:
            self.assertNotEqual(client_a_pid, b.process.pid)
            found = b.tool("cosmos_list", filters={"topic": "Cross-client continuity"})["records"]
            self.assertEqual([row["id"] for row in found], [first["id"]])
            self.assertEqual(found[0]["row_version"], first["row_version"])
            self.assertEqual(found[0]["source"], draft_a["memory"]["source"])
            second = b.tool("cosmos_save_draft", request_id="local12-client-b-draft", memory={
                "title": "Starport second-client progress", "kind": "task",
                "content": "Client B read the stored decision and completed the synthetic handoff.",
                "source": "synthetic:local12/protocol-client-b"})["record"]
            submitted = b.tool("cosmos_submit_classifications",
                request_id="local12-client-b-analysis",
                proposals=[self.proposal(second, "Client B", (first,))])
            b.tool("cosmos_apply_classification",
                proposal_id=submitted["proposals"][0]["proposal_id"],
                approved=True, reviewer="Synthetic test approval")
            second = b.tool("cosmos_show", memory_id=second["id"])["record"]
            links = b.tool("cosmos_versions", memory_id=second["id"])["links"]
            self.assertEqual(len(links), 1)
            self.assertEqual((links[0]["from_id"], links[0]["to_id"], links[0]["relation"]),
                             (second["id"], first["id"], "related"))
        # The fresh Skill process receives only a bounded lookup, no prior body.
        recalled = json.loads(self.skill("organize", "--project", PROJECT, request={
            "action": "list", "filters": {"topic": "Cross-client continuity"}}))
        by_id = {row["id"]: row for row in recalled["records"]}
        self.assertEqual(set(by_id), {first["id"], second["id"]})
        for row in (first, second):
            self.assertEqual(by_id[row["id"]]["row_version"], row["row_version"])
            self.assertEqual(by_id[row["id"]]["source"], row["source"])
            self.assertIn("topic:Cross-client continuity", by_id[row["id"]]["tags"])
        versions = json.loads(self.skill("organize", "--project", PROJECT,
            request={"action": "versions", "memory_id": second["id"]}))
        self.assertEqual(versions["links"], links)

        after = self.snapshot()
        self.assertEqual(len(after["nodes"]), 2)
        self.assertNotEqual(after["source_sha256"], before["source_sha256"])
        self.assertNotEqual(after["snapshot_id"], before["snapshot_id"])
        self.assertEqual({row["id"] for row in after["nodes"]}, set(by_id))
        for row in after["nodes"]:
            self.assertEqual(row["row_version"], by_id[row["id"]]["row_version"])
            self.assertIn("topic:Cross-client continuity", row["tags"])
        self.assertEqual(after["links"][0]["link_version"], links[0]["link_version"])
        self.assertEqual(after["links"][0]["assessment"], "Unassessed")

        with self.client("Fresh-replay-protocol-regression") as c:
            replay = c.tool("cosmos_save_draft", **draft_a)
            self.assertTrue(replay["idempotent_replay"])
            self.assertEqual(replay["record"]["id"], first["id"])
            self.assertEqual(len(c.tool("cosmos_list")["records"]), 2)
        with self.client("Scope-protocol-regression", project="Other synthetic project") as other:
            self.assertEqual(other.tool("cosmos_list")["records"], [])


if __name__ == "__main__":
    unittest.main()
