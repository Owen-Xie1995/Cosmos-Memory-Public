"""Synthetic export boundary regressions; never open a user's memory database."""

import contextlib
import importlib.util
import io
import itertools
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "cosmos.py"
SPEC = importlib.util.spec_from_file_location("cosmos_export_regressions", SCRIPT)
cosmos = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cosmos)
HAS_NUMPY = importlib.util.find_spec("numpy") is not None


def export_payload(page):
    """Decode the actual embedded JSON without executing user-provided content."""
    match = re.search(r"const (?:cosmos|universe)\s*=\s*", page)
    if not match:
        raise AssertionError("Export has no recognizable data assignment")
    return json.JSONDecoder().raw_decode(page[match.end():])[0]


class ExportRegressions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.db = self.root / "synthetic.db"
        self.con = cosmos.connect(self.db)

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def star(self, title, privacy="public", galaxy="synthetic", marker=None):
        marker = marker or title
        args = SimpleNamespace(
            galaxy=galaxy, title=title, content="synthetic content " + marker,
            source="synthetic-demo:" + marker, kind="fact", privacy=privacy,
            tags="synthetic," + marker,
        )
        with contextlib.redirect_stdout(io.StringIO()):
            cosmos.add(self.con, args)
        return self.con.execute(
            "SELECT id FROM memory WHERE title=?", (title,)
        ).fetchone()[0]

    def export(self, dimensions, internal=False, private=False, vectors=None):
        output = self.root / f"map-{dimensions}d.html"
        args = SimpleNamespace(
            output=str(output), include_internal=internal,
            include_private=private, vector_file=vectors,
        )
        with contextlib.redirect_stdout(io.StringIO()):
            (cosmos.cmd_export3d if dimensions == 3 else cosmos.cmd_export)(
                self.con, args
            )
        page = output.read_text(encoding="utf-8")
        return page, export_payload(page)

    def test_privacy_flags_filter_nodes_links_and_galaxy_centers(self):
        markers = {
            "public": "SYNTHETIC_PUBLIC_MARKER",
            "internal": "SYNTHETIC_INTERNAL_MARKER",
            "private": "SYNTHETIC_PRIVATE_MARKER",
        }
        ids = {}
        for privacy, marker in markers.items():
            ids[privacy] = {
                self.star(f"{marker}-{i}", privacy, marker, marker)
                for i in range(2)
            }
        all_ids = set().union(*ids.values())
        for one, two in itertools.permutations(sorted(all_ids), 2):
            self.con.execute("INSERT INTO link VALUES(?,?,?,?)",
                             (one, two, "related", cosmos.now()))
        self.con.commit()

        for dimensions, internal, private in itertools.product(
            (2, 3), (False, True), (False, True)
        ):
            with self.subTest(dimensions=dimensions, internal=internal,
                              private=private):
                permitted = {"public"}
                if internal:
                    permitted.add("internal")
                if private:
                    permitted.add("private")
                page, data = self.export(dimensions, internal, private)
                expected_ids = set().union(*(ids[p] for p in permitted))
                self.assertEqual({n["id"] for n in data["nodes"]}, expected_ids)
                self.assertEqual({n["privacy"] for n in data["nodes"]}, permitted)
                self.assertEqual(
                    {(l["from_id"], l["to_id"], l["relation"])
                     for l in data["links"]},
                    {(one, two, "related")
                     for one, two in itertools.permutations(expected_ids, 2)},
                )
                if dimensions == 3:
                    self.assertEqual(set(data["centers"]),
                                     {markers[p] for p in permitted})
                for privacy, marker in markers.items():
                    if privacy in permitted:
                        self.assertIn(marker, page)
                    else:
                        # Check the entire document, including centers and details.
                        self.assertNotIn(marker, page)

    def test_html_script_termination_is_escaped_and_text_is_preserved(self):
        attack = '</script><img src=x onerror="alert(1)">中文 & "quoted"'
        self.star(attack)
        for dimensions in (2, 3):
            with self.subTest(dimensions=dimensions):
                page, data = self.export(dimensions)
                self.assertEqual(data["nodes"][0]["title"], attack)
                self.assertEqual(data["nodes"][0]["content"],
                                 "synthetic content " + attack)
                self.assertNotIn(attack, page)
                self.assertNotIn("<img src=x", page)
                self.assertIn("\\u003c/script>", page)
                self.assertEqual(len(re.findall(r"</script\s*>", page,
                                                flags=re.I)), 1)

    def test_empty_public_export_with_empty_vector_map_succeeds(self):
        vector_file = self.root / "empty-vectors.json"
        vector_file.write_text("{}", encoding="utf-8")
        for only_private in (False, True):
            if only_private:
                self.star("SYNTHETIC_HIDDEN_ONLY", "private",
                          "SYNTHETIC_HIDDEN_GALAXY")
            with self.subTest(only_private=only_private):
                output = self.root / "empty-3d.html"
                with contextlib.redirect_stdout(io.StringIO()):
                    result = cosmos.main([
                        "--db", str(self.db), "export3d", "--output", str(output),
                        "--vector-file", str(vector_file),
                    ])
                self.assertEqual(result, 0)
                page = output.read_text(encoding="utf-8")
                data = export_payload(page)
                self.assertEqual(data["nodes"], [])
                self.assertEqual(data["links"], [])
                self.assertEqual(data["centers"], {})
                self.assertEqual(data["embedding_dimensions"], 0)
                self.assertEqual(data["layout_mode"], "pca-from-vectors")
                self.assertNotIn("SYNTHETIC_HIDDEN", page)

    def test_exports_refuse_database_output_and_filesystem_aliases(self):
        self.star("synthetic-source-must-survive")
        for dimensions, alias in itertools.product(
            (2, 3), ("same-path", "hardlink", "symlink")
        ):
            with self.subTest(dimensions=dimensions, alias=alias):
                source = self.root / f"source-{dimensions}-{alias}.db"
                shutil.copyfile(self.db, source)
                output = source
                if alias != "same-path":
                    output = self.root / f"output-{dimensions}-{alias}.html"
                    if alias == "hardlink":
                        output.hardlink_to(source)
                    else:
                        output.symlink_to(source)
                before = source.read_bytes()
                con = cosmos.connect(source)
                try:
                    args = SimpleNamespace(
                        output=str(output), include_internal=False,
                        include_private=False, vector_file=None,
                    )
                    with contextlib.redirect_stdout(io.StringIO()):
                        with self.assertRaises(ValueError):
                            (cosmos.cmd_export3d if dimensions == 3
                             else cosmos.cmd_export)(con, args)
                    self.assertEqual(source.read_bytes(), before)
                    self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0],
                                     "ok")
                finally:
                    con.close()

    @unittest.skipUnless(HAS_NUMPY, "NumPy is optional; no dependency installation")
    def test_3d_export_refuses_overwriting_vector_input_or_alias(self):
        mid = self.star("synthetic-preserved-vector-input")
        for alias in ("same-path", "hardlink", "symlink"):
            with self.subTest(alias=alias):
                source = self.root / f"vectors-{alias}.json"
                source.write_text(json.dumps({mid: [1, 2, 3, 4]}), encoding="utf-8")
                output = source
                if alias != "same-path":
                    output = self.root / f"vector-output-{alias}.html"
                    if alias == "hardlink":
                        output.hardlink_to(source)
                    else:
                        output.symlink_to(source)
                before = source.read_bytes()
                args = SimpleNamespace(
                    output=str(output), include_internal=False,
                    include_private=False, vector_file=str(source),
                )
                with contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaises(ValueError):
                        cosmos.cmd_export3d(self.con, args)
                self.assertEqual(source.read_bytes(), before)

    def test_export_does_not_cap_or_allow_private_rows_to_displace_public(self):
        # The one oldest public record used to disappear behind the 100k cap.
        # Keep this fixture out of FTS/audit: only the export boundary is tested.
        self.con.executemany(
            """INSERT INTO memory(id,galaxy,kind,title,content,source,status,
                                  privacy,tags,created_at,updated_at)
               VALUES(?, 'synthetic', 'fact', 'synthetic', 'x',
                      'synthetic-demo:bulk', 'draft', ?, '[]', ?, ?)""",
            ((f"bulk-{index:06d}", "public" if index == 100000 else "private",
              "2020-01-01", "2020-01-01" if index == 100000 else "2021-01-01")
             for index in range(100001)),
        )
        self.con.commit()
        _, one_public = self.export(2)
        self.assertEqual([n["id"] for n in one_public["nodes"]], ["bulk-100000"])
        self.con.execute("UPDATE memory SET privacy='public'")
        self.con.commit()
        _, all_public = self.export(2)
        self.assertEqual(len(all_public["nodes"]), 100001)
        self.assertEqual(len({n["id"] for n in all_public["nodes"]}), 100001)

    @unittest.skipUnless(HAS_NUMPY, "NumPy is optional; no dependency installation")
    def test_high_dimensional_vectors_stay_out_of_html(self):
        ids = [self.star(f"synthetic-vector-{i}") for i in range(3)]
        sentinel = 987654321.125
        vectors = {mid: [sentinel + i] + [float((i + j) % 7) for j in range(63)]
                   for i, mid in enumerate(ids)}
        vector_file = self.root / "vectors.json"
        vector_file.write_text(json.dumps(vectors), encoding="utf-8")
        page, data = self.export(3, vectors=str(vector_file))
        self.assertEqual(data["embedding_dimensions"], 64)
        self.assertEqual(data["layout_mode"], "pca-from-vectors")
        for node in data["nodes"]:
            self.assertEqual(len(node["position"]), 3)
            self.assertNotIn("embedding", node)
            self.assertNotIn("vector", node)
        for vector in vectors.values():
            self.assertNotIn(str(vector[0]), page)
            self.assertNotIn(json.dumps(vector), page)

    @unittest.skipUnless(HAS_NUMPY, "NumPy is optional; no dependency installation")
    def test_excluded_private_vectors_cannot_change_public_projection(self):
        public_ids = [self.star(f"synthetic-public-pca-{i}") for i in range(3)]
        private_id = self.star("SYNTHETIC_EXCLUDED_VECTOR", "private",
                               "SYNTHETIC_EXCLUDED_GALAXY")
        vectors = {mid: [float(i), float(i * i), 0.0, 1.0]
                   for i, mid in enumerate(public_ids)}
        vector_file = self.root / "public-vectors.json"
        vector_file.write_text(json.dumps(vectors), encoding="utf-8")
        _, public_only = self.export(3, vectors=str(vector_file))
        # An excluded vector need not be present or even valid. It must never
        # participate in fitting the public projection or its galaxy centers.
        vectors[private_id] = [float("nan"), float("inf"), 1e300]
        vector_file.write_text(json.dumps(vectors), encoding="utf-8")
        page, with_excluded = self.export(3, vectors=str(vector_file))
        self.assertEqual(with_excluded["nodes"], public_only["nodes"])
        self.assertEqual(with_excluded["centers"], public_only["centers"])
        self.assertEqual(with_excluded["embedding_dimensions"], 4)
        self.assertNotIn("SYNTHETIC_EXCLUDED", page)

    @unittest.skipUnless(shutil.which("node"), "Optional Node.js runtime unavailable")
    def test_2d_special_galaxy_names_produce_real_points(self):
        galaxies = ["__proto__", "constructor", "toString", "普通星系"]
        for index, galaxy in enumerate(galaxies):
            self.star(f"synthetic-prototype-{index}", galaxy=galaxy)
        page, data = self.export(2)
        scripts = re.findall(r"<script>(.*?)</script>", page, flags=re.S)
        self.assertEqual(len(scripts), 1)
        # Execute the exported script, using no-op graphics only. The tested
        # grouping, coordinates and iteration are the production JavaScript.
        harness = r"""
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = JSON.parse(fs.readFileSync(0, 'utf8'));
const gradient = {addColorStop() {}};
const ctx = new Proxy({createRadialGradient() { return gradient; }}, {
  get(target, key) { return key in target ? target[key] : () => {}; }
});
function element() {
  return {value: '', textContent: '', append() {}, addEventListener() {},
          getContext() { return ctx; }};
}
const elements = new Map();
const sandbox = {
  document: {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    createElement() { return element(); }
  },
  innerWidth: 800, innerHeight: 600, devicePixelRatio: 1,
  addEventListener() {}
};
vm.createContext(sandbox);
vm.runInContext(source.script, sandbox, {timeout: 2000});
const actual = vm.runInContext(
  'JSON.stringify(cosmos.nodes.map(n => ({id:n.id, p:points.get(n.id)})))', sandbox);
const points = JSON.parse(actual);
assert.deepEqual(points.map(n => n.id).sort(), source.ids.sort());
for (const {p} of points) {
  assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));
}
assert.equal(vm.runInContext('centers.size', sandbox), source.galaxies.length);
"""
        result = subprocess.run(
            [shutil.which("node"), "-e", harness],
            input=json.dumps({"script": scripts[0],
                              "ids": [n["id"] for n in data["nodes"]],
                              "galaxies": galaxies}),
            text=True, capture_output=True, timeout=10, check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)


@unittest.skipUnless(HAS_NUMPY, "NumPy is optional; no dependency installation")
class PcaBoundaryRegressions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.vector_file = Path(self.tmp.name) / "synthetic-vectors.json"

    def tearDown(self):
        self.tmp.cleanup()

    def layout(self, vectors):
        self.vector_file.write_text(json.dumps(vectors), encoding="utf-8")
        rows = [{"id": mid, "galaxy": "synthetic"} for mid in vectors]
        result = cosmos.layout_embeddings_pca(rows, str(self.vector_file))
        return rows, result

    def test_empty_single_pair_and_identical_vectors_have_finite_coordinates(self):
        cases = [
            {},
            {"star-one": [1, 2, 3, 4]},
            {"star-one": [1, 2, 3, 4], "star-two": [2, 0, -1, 5]},
            {f"star-{i}": [4, 4, 4, 4] for i in range(3)},
        ]
        for vectors in cases:
            with self.subTest(count=len(vectors)):
                rows, (centers, dimensions) = self.layout(vectors)
                self.assertEqual(dimensions, 4 if vectors else 0)
                self.assertEqual(set(centers), {"synthetic"} if vectors else set())
                for row in rows:
                    self.assertEqual(len(row["position"]), 3)
                    self.assertTrue(all(math.isfinite(v) for v in row["position"]))
                    self.assertLessEqual(math.dist(row["position"], [0, 0, 0]),
                                         430.00002)
                if len(vectors) in (1, 3):
                    self.assertTrue(all(row["position"] == [0, 0, 0]
                                        for row in rows))

    def test_invalid_dimensions_ragged_and_nonfinite_vectors_are_rejected(self):
        cases = [
            {"star-one": []},
            {"star-one": [1, 2]},
            {"star-one": [1, 2, 3], "star-two": [1, 2, 3, 4]},
            {"star-one": [[1, 2, 3]]},
            {"star-one": [1, 2, float("nan")]},
            {"star-one": [1, 2, float("inf")]},
            {"star-one": [1, 2, "not-a-number"]},
        ]
        for vectors in cases:
            with self.subTest(vectors=vectors):
                with self.assertRaises(ValueError):
                    self.layout(vectors)


if __name__ == "__main__":
    unittest.main()
