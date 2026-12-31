#!/usr/bin/env python3
"""Portable, opt-in daily CLI over the unchanged Cosmos Memory Core.

The installer bundles Core under scripts/core; repository execution resolves
the same source files. No engine, model client, or database schema is added.
"""
import argparse
from contextlib import ExitStack, closing
from dataclasses import asdict
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import threading
import time

FORMAT = "cosmos-daily-store-v1"
MARKER = "store-v1.json"
DATABASE = "memory.sqlite3"
MAX_OUTPUT = 1024 * 1024
MAX_ERROR = 64 * 1024
TIMEOUT = 30
ID = re.compile(r"star-[0-9a-f]{12}")


class Blocked(ValueError):
    @property
    def code(self):
        return str(self)


def require(condition, code):
    if not condition:
        raise Blocked(code)


def default_directory(platform=None, environ=None, home=None):
    platform = sys.platform if platform is None else platform
    env = os.environ if environ is None else environ
    home = Path.home() if home is None else Path(home)
    if env.get("COSMOS_MEMORY_HOME"):
        return Path(env["COSMOS_MEMORY_HOME"]).expanduser()
    if platform == "win32":
        return Path(env.get("LOCALAPPDATA") or home / "AppData" / "Local") / "CosmosMemory"
    if platform == "darwin":
        return home / "Library" / "Application Support" / "CosmosMemory"
    return Path(env.get("XDG_DATA_HOME") or home / ".local" / "share") / "cosmos-memory"


def safe_directory(value):
    path = Path(value).expanduser().absolute()
    require(not any(p.is_symlink() for p in (path, *path.parents)), "SYMLINK_STORE_REJECTED")
    require(not path.exists() or path.is_dir(), "STORE_DIRECTORY_REQUIRED")
    return path


def core_path():
    here = Path(__file__).resolve().parent
    bundled = here / "core" / "cosmos.py"
    if bundled.is_file():
        return bundled
    source = here.parents[2] / "cosmos-memory" / "scripts" / "cosmos.py"
    require(source.is_file(), "CORE_NOT_INSTALLED")
    return source

def operation_lease(database, expected_binding=None, read_only=False):
    here=Path(__file__).resolve().parent
    helper=here/'core'/'memory_store_lock.py'
    if not helper.is_file(): helper=here.parents[2]/'cosmos-memory'/'adapters'/'memory_store_lock.py'
    require(helper.is_file(),'STORE_COORDINATOR_NOT_INSTALLED')
    import importlib.util
    spec=importlib.util.spec_from_file_location('cosmos_memory_store_lock',helper)
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    return module.store_lease(database, expected_binding=expected_binding, read_only=read_only)


def bounded_core(database, arguments):
    """Drain both pipes using threads (Windows pipes are not select-able)."""
    core = core_path()
    # A relocatable Python with Python._pth excludes the script directory.
    # Add only the intended Core directory and keep environment and site isolation.
    launch = """import pathlib, runpy, sys
core = pathlib.Path(sys.argv.pop(1))
sys.path.insert(0, str(core.parent))
sys.stdout.reconfigure(encoding='utf-8')
sys.stderr.reconfigure(encoding='utf-8')
runpy.run_path(str(core), run_name='__main__')
"""
    env = dict(os.environ)
    for name in ("PYTHONPATH", "PYTHONHOME", "COSMOS_MEMORY_DB"):
        env.pop(name, None)
    env.update(PYTHONNOUSERSITE="1", PYTHONDONTWRITEBYTECODE="1",
               PYTHONIOENCODING="utf-8",
               HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", DO_NOT_TRACK="1")
    proc = subprocess.Popen([sys.executable, "-I", "-S", "-B", "-c", launch, str(core), "--db", str(database), *arguments],
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            cwd=str(core.parent), env=env, shell=False, close_fds=True)
    buffers = [bytearray(), bytearray()]
    failures = []

    def drain(pipe, target, limit):
        try:
            while True:
                chunk = pipe.read(16384)
                if not chunk:
                    return
                target.extend(chunk)
                if len(target) > limit:
                    failures.append("CORE_OUTPUT_LIMIT_NO_RETRY")
                    proc.kill()
                    return
        except OSError:
            failures.append("CORE_PIPE_FAILED_NO_RETRY")

    threads = [threading.Thread(target=drain, args=(pipe, buf, limit), daemon=True)
               for pipe, buf, limit in zip((proc.stdout, proc.stderr), buffers, (MAX_OUTPUT, MAX_ERROR))]
    started = time.monotonic()
    for thread in threads:
        thread.start()
    try:
        proc.wait(timeout=TIMEOUT)
        for thread in threads:
            thread.join(timeout=max(.1, TIMEOUT - (time.monotonic() - started)))
        require(not any(t.is_alive() for t in threads), "CORE_PIPE_TIMEOUT_NO_RETRY")
        require(not failures, failures[0] if failures else "CORE_CAPTURE_FAILED")
        return proc.returncode, bytes(buffers[0]), bytes(buffers[1])
    except subprocess.TimeoutExpired:
        raise Blocked("CORE_TIMEOUT_NO_RETRY") from None
    finally:
        if proc.poll() is None:
            proc.kill()
        try:
            proc.wait(timeout=2)
        except subprocess.TimeoutExpired:
            pass
        for thread in threads:
            thread.join(timeout=1)
        for pipe in (proc.stdout, proc.stderr):
            pipe.close()


def read_store(directory, *, defer_integrity=False):
    marker, database = directory / MARKER, directory / DATABASE
    require(directory.is_dir() and marker.is_file() and database.is_file(), "STORE_MISSING_RUN_INIT_ONLY_FOR_NEW_STORE")
    require(not marker.is_symlink() and not database.is_symlink(), "SYMLINK_STORE_REJECTED")
    require(marker.stat().st_size <= 4096, "STORE_MARKER_INVALID")
    data = json.loads(marker.read_text(encoding="utf-8"))
    require(data == {"format": FORMAT, "database": DATABASE, "state": "ready"}, "STORE_IDENTITY_INVALID")
    with database.open("rb") as stream:
        header = stream.read(20)
        require(header[:16] == b"SQLite format 3\x00", "DATABASE_FORMAT_INVALID")
        require(header[18:20] != b"\x02\x02", "USER_STORE_JOURNAL_UNSUPPORTED")
        require(header[18:20] == b"\x01\x01", "DATABASE_FORMAT_INVALID")
    for ext in ("-wal", "-shm", "-journal"):
        sidecar = Path(str(database) + ext)
        require(not sidecar.exists() and not sidecar.is_symlink(),
                "DATABASE_BUSY_OR_RECOVERY_REQUIRED" if ext == "-journal" else "USER_STORE_JOURNAL_UNSUPPORTED")
    if not defer_integrity:
        check_integrity(database)
    return database


def check_integrity(database):
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as con:
        con.execute("PRAGMA query_only=ON")
        con.execute("PRAGMA trusted_schema=OFF")
        require(con.execute("PRAGMA quick_check").fetchall() == [("ok",)], "DATABASE_INTEGRITY_FAILED")
        columns = {r[1] for r in con.execute("PRAGMA table_info(memory)")}
        require({"id", "galaxy", "source", "content", "status", "privacy", "created_at", "updated_at"} <= columns,
                "DATABASE_SCHEMA_INVALID")


def initialize(directory):
    # Exclusive directory ownership means partial initialization never resets
    # an existing store, even when its DB is missing or damaged.
    directory.mkdir(mode=0o700, parents=True, exist_ok=False)
    marker, database = directory / MARKER, directory / DATABASE
    with marker.open("x", encoding="utf-8") as stream:
        json.dump({"format": FORMAT, "database": DATABASE, "state": "initializing"}, stream)
    if os.name != "nt":
        marker.chmod(0o600)
    code, output, errors = bounded_core(database, ["init"])
    require(code == 0 and not errors, "SETUP_INCOMPLETE_NO_RETRY")
    if os.name != "nt":
        database.chmod(0o600)
    marker.write_text(json.dumps({"format": FORMAT, "database": DATABASE, "state": "ready"}) + "\n", encoding="utf-8")
    read_store(directory)
    return code, output, errors


def record(database, memory_id, project):
    require(ID.fullmatch(memory_id) is not None, "INVALID_MEMORY_ID")
    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as con:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA query_only=ON")
        con.execute("PRAGMA trusted_schema=OFF")
        row = con.execute("SELECT * FROM memory WHERE id=? AND galaxy=?", (memory_id, project)).fetchone()
        require(row is not None, "MEMORY_PROJECT_MISMATCH_OR_MISSING")
        return dict(row)


def nonempty(value, *, preserve=False):
    require(type(value) is str and value.strip() and len(value) <= 20000 and "\x00" not in value,
            "NONEMPTY_BOUNDED_TEXT_REQUIRED")
    return value if preserve else value.strip()



# Optional classification clues are exact catalog filters over the existing
# lexical Core result. They never select a model or create a second ranker.
CLASSIFICATION_ROWS = 2000
CLASSIFICATION_LINKS = 4000
CLASSIFICATION_NAMESPACE = "local-memory"


def classification_filters(args):
    tags = []
    for name in ("domain", "topic", "subtopic", "tag"):
        for value in getattr(args, name, ()) or ():
            require(type(value) is str and value.strip() and not re.search(r"[\x00-\x1f,]", value),
                    "INVALID_CLASSIFICATION_FILTER")
            tag = (name + ":" if name != "tag" else "") + value.strip()
            require(len(tag) <= 60, "INVALID_CLASSIFICATION_FILTER")
            if tag not in tags:
                tags.append(tag)
    require(len(tags) <= 8, "CLASSIFICATION_FILTER_LIMIT")
    return tuple(tags)


def stored_tags(row):
    tags = json.loads(row["tags"]) if isinstance(row["tags"], str) else row["tags"]
    require(type(tags) is list and all(type(tag) is str for tag in tags), "CLASSIFICATION_TAGS_INVALID")
    return tags


def classification_origin(tags):
    if "classification:manual" in tags:
        return "user_corrected_unassessed"
    if any(tag.startswith(("classification:local-model", "classification:ai")) for tag in tags):
        return "model_suggested_unassessed"
    if "classification:local-rule-v1" in tags:
        return "local_rules_suggested_unassessed"
    return "Unknown"


def classified_read(database, args, project, filters):
    """Pin real source rows while the unchanged Core performs lexical ranking.

    The bounded, opt-in envelope distinguishes filtered preview coverage from
    formal Evidence. Actual row/link versions reuse the frozen hash functions;
    classifications and hashes establish no truth or identity authority.
    """
    scripts = core_path().parent
    sys.path.insert(0, str(scripts))
    try:
        from cosmos import iter_memories
        from context_builder import build_context
        from retrieval import RecallHit, RecallResult, RecallEngine
        from vector_index import VectorIndex, IndexScope
        from dataclasses import asdict
        from evidence_adapter import memory_source_version, relation_source_version
    except ImportError:
        raise Blocked("CLASSIFICATION_HELPERS_NOT_INSTALLED") from None
    require(database.stat().st_size <= 32 * 1024 * 1024, "CLASSIFICATION_SOURCE_LIMIT")
    before_identity = database.stat()
    before_hash = hashlib.sha256(database.read_bytes()).hexdigest()
    con = sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)
    try:
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA query_only=ON")
        con.execute("PRAGMA trusted_schema=OFF")
        con.execute("PRAGMA busy_timeout=3000")
        con.execute("BEGIN")
        rows = []
        statuses = (("confirmed",) if args.confirmed_only else ("confirmed", "draft")) if args.command == "context" else (args.status,)
        for selected_status in statuses:
            # Core applies project/status predicates before returning any row.
            for raw in iter_memories(con, project, selected_status):
                require(raw["privacy"] in ("public", "internal", "private"), "CLASSIFICATION_SOURCE_INVALID")
                rows.append(dict(raw))
                require(len(rows) <= CLASSIFICATION_ROWS, "CLASSIFICATION_SCAN_LIMIT")
        by_id = {row["id"]: row for row in rows}
        matches = {mid: row for mid, row in by_id.items() if all(tag in stored_tags(row) for tag in filters)}
        versions = {mid: memory_source_version(CLASSIFICATION_NAMESPACE, row) for mid, row in by_id.items()}
        if args.command == "list":
            found = list(matches.values())[:100]
            records = []
            for row in found:
                item = ({k: row[k] for k in ("id", "galaxy", "title", "source", "status", "privacy", "created_at", "updated_at")}
                        if args.brief else dict(row))
                item.update(tags=stored_tags(row), row_version=versions[row["id"]],
                            classification_origin=classification_origin(stored_tags(row)), evidence_state="Unassessed")
                records.append(item)
            value = {"format": "cosmos-classification-list-v1", "project": project,
                     "filter_tags": filters, "filter_logic": "AND_exact_stored_tags", "matched_count": len(matches),
                     "returned_count": len(records), "complete": len(records) == len(matches), "limit": 100,
                     "records": records, "semantic_retrieval": False}
            output = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf8")
        else:
            require(150 <= args.budget <= 64000 and 1 <= args.top_k <= 32, "CONTEXT_LIMIT")
            query = nonempty(args.query)
            scope = IndexScope(galaxies=(project,), privacy=("public", "internal", "private"),
                               statuses=("confirmed",) if args.confirmed_only else ("confirmed", "draft"))
            index = VectorIndex(database, database.parent / "unbuilt-sidecar.sqlite3", scope)
            recalled = asdict(RecallEngine(index).recall(query, top_k=CLASSIFICATION_ROWS, mode="lexical",
                                                       include_draft=not args.confirmed_only))
            require(recalled["mode"] == "lexical" and recalled["requested_mode"] == "lexical", "CLASSIFICATION_RECALL_MODE_MISMATCH")
            all_hits = tuple(RecallHit(**hit) for hit in recalled["hits"])
            require(all(hit.memory_id in by_id and hit.galaxy == project and hit.source == by_id[hit.memory_id]["source"]
                        and hit.status == by_id[hit.memory_id]["status"] and hit.text == by_id[hit.memory_id]["content"]
                        and hit.title == by_id[hit.memory_id]["title"] and hit.privacy == by_id[hit.memory_id]["privacy"]
                        for hit in all_hits), "CLASSIFICATION_RECALL_SOURCE_MISMATCH")
            eligible = tuple(hit for hit in all_hits if hit.memory_id in matches)
            selected = eligible[:args.top_k]
            ranked = RecallResult(selected, **{key: recalled[key] for key in ("requested_mode", "mode", "fallback_reason", "score_kind", "model_key", "generation_id")})
            # Keep relation metadata scoped to this same read transaction.
            status_sql = "a.status='confirmed' AND b.status='confirmed'" if args.confirmed_only else "a.status IN ('confirmed','draft') AND b.status IN ('confirmed','draft')"
            raw_links = [dict(row) for row in con.execute(
                "SELECT l.* FROM link l JOIN memory a ON a.id=l.from_id JOIN memory b ON b.id=l.to_id "
                "WHERE a.galaxy=? AND b.galaxy=? AND " + status_sql +
                " AND a.privacy IN ('public','internal','private') AND b.privacy IN ('public','internal','private') "
                "ORDER BY l.from_id,l.to_id,l.relation LIMIT ?", (project, project, CLASSIFICATION_LINKS + 1))]
            require(len(raw_links) <= CLASSIFICATION_LINKS, "CLASSIFICATION_RELATION_LIMIT")
            links = [link for link in raw_links if link["from_id"] in by_id and link["to_id"] in by_id]
            remaining_budget = args.budget
            value = None
            # Pure formatting retries only: whole Core excerpts are omitted when
            # their complete classification/version metadata does not fit.
            for _ in range(args.top_k + 4):
                try:
                    context = build_context(ranked, budget=remaining_budget, include_draft=not args.confirmed_only)
                except ValueError:
                    raise Blocked("CLASSIFIED_CONTEXT_BUDGET_TOO_SMALL") from None
                delivered_ids = {hit.memory_id for hit in context.selected_hits}
                metadata = [{"memory_id": hit.memory_id, "tags": stored_tags(by_id[hit.memory_id]),
                             "classification_origin": classification_origin(stored_tags(by_id[hit.memory_id])),
                             "row_version": versions[hit.memory_id], "updated_at": by_id[hit.memory_id]["updated_at"],
                             "evidence_state": "Unassessed"} for hit in context.selected_hits]
                delivered_links = [{**link, "from_row_version": versions[link["from_id"]],
                                    "to_row_version": versions[link["to_id"]],
                                    "link_version": relation_source_version(CLASSIFICATION_NAMESPACE, link,
                                        versions[link["from_id"]], versions[link["to_id"]]), "assessment": "Unassessed"}
                                   for link in links if link["from_id"] in delivered_ids and link["to_id"] in delivered_ids]
                omitted_links = sum(1 for link in links if (link["from_id"] in delivered_ids or link["to_id"] in delivered_ids)
                                    and not (link["from_id"] in delivered_ids and link["to_id"] in delivered_ids))
                footer = ("\nClassification filters (AND exact tags; not semantic recall): " + json.dumps(filters, ensure_ascii=False)
                          + "\nMatched stored records: " + str(len(matches)) + "; query matches: " + str(len(eligible))
                          + "; selected whole records: " + str(len(context.selected_hits)) + "\n"
                          + "Classifications are suggestions or user metadata, not verified truth.\n"
                          + "Source SHA-256: " + before_hash + "; one rollback read lock.\n")
                for item in metadata:
                    footer += "Classification/version: " + json.dumps(item, ensure_ascii=False, separators=(",", ":")) + "\n"
                for link in delivered_links:
                    footer += "Stored relation: " + json.dumps(link, ensure_ascii=False, separators=(",", ":")) + "\n"
                footer += ("Relations with omitted endpoints: " + str(omitted_links)
                           + "; omitted evidence prevents inferring the latest valid decision.\n")
                text = context.text + footer
                if len(text) <= args.budget:
                    value = asdict(context)
                    value.update(format="cosmos-classified-context-v1", text=text, characters=len(text), budget=args.budget,
                                 query=query, project=project, filter_tags=filters, filter_logic="AND_exact_stored_tags",
                                 matched_count=len(matches), query_match_count=len(eligible), classification=metadata,
                                 links=delivered_links, omitted_relation_endpoint_count=omitted_links,
                                 candidate_limit=CLASSIFICATION_ROWS, candidate_scan_complete=True,
                                 delivery="bounded_preview_not_formal_evidence", evidence_state="Unassessed",
                                 can_answer=False, adoption_allowed=False, semantic_retrieval=False,
                                 top_k_omitted_count=max(0, len(eligible)-len(selected)))
                    break
                remaining_budget -= len(text) - args.budget
                require(remaining_budget > 0, "CLASSIFIED_CONTEXT_BUDGET_TOO_SMALL")
            require(value is not None, "CLASSIFIED_CONTEXT_BUDGET_TOO_SMALL")
            output = ((json.dumps(value, ensure_ascii=False, indent=2) + "\n") if args.format == "json" else value["text"]).encode("utf8")
        after_identity = database.stat()
        require((before_identity.st_dev, before_identity.st_ino) == (after_identity.st_dev, after_identity.st_ino)
                and before_hash == hashlib.sha256(database.read_bytes()).hexdigest()
                and not any(Path(str(database) + suffix).exists() or Path(str(database) + suffix).is_symlink()
                            for suffix in ("-journal", "-wal", "-shm")),
                "CLASSIFICATION_SOURCE_CHANGED_DURING_READ")
        if args.command == "list" or args.format == "json":
            value["source_sha256"] = before_hash
            value["read_consistency"] = "same_rollback_read_lock"
            output = (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf8")
        require(len(output) <= MAX_OUTPUT, "CLASSIFIED_CONTEXT_OUTPUT_LIMIT")
        return 0, output, b""
    finally:
        con.close()

def project_context(database, project, args, state):
    """Use the same source rows as MCP inside the CLI's existing store lease."""
    directory = core_path().parent
    sys.path.insert(0, str(directory))
    import classification_store as store

    request = dict(action="recall", budget=args.budget, cursor=args.cursor,
                   limit=args.top_k, confirmed_only=args.confirmed_only)
    if args.command == "handoff":
        request["handoff"] = True
    else:
        # A page token binds the original query supplied to either client.
        request["query"] = nonempty(args.query, preserve=True)
        if args.topic_hint is not None:
            request["topic_hint"] = args.topic_hint
        if args.history:
            request["version_scope"] = "history"
    binding = None
    if isinstance(state, dict) and state.get("synthetic") is False and state.get("store_id") is not None:
        binding = {key: state[key] for key in ("store_id", "generation")}
    if args.page_token is not None:
        request["page_token"] = args.page_token
    return store.dispatch(database, project, request, store_binding=binding)


def print_project_context(args, result):
    import classification_store as store
    if args.command == "handoff":
        print(store.encoded(result))
        return

    # CLI context has always budgeted the quoted text. Keep its public shape
    # and expose pagination/ambiguity, without serializing the records twice.
    text = result.pop("context")
    if args.format == "text":
        sys.stdout.write(text)
        if result.get("warnings") or result.get("truncated"):
            print(store.encoded({k: result.get(k) for k in
                  ("warnings", "next_cursor", "next_page_token", "skipped_memory_ids")}), file=sys.stderr)
        return
    rows = result.pop("records")
    for rank, row in enumerate(rows, args.cursor + result["skipped_for_budget"] + 1):
        row.update(text=row.pop("content"), score=row["lexical_score"], lexical_rank=rank,
                   cosine_score=None, semantic_rank=None, chunk_index=None,
                   char_start=None, char_end=None, model_key=None, generation_id=None)
    result.update(format="cosmos-current-context-v2", text=text, characters=len(text),
                  selected_hits=rows, skipped_count=result["skipped_for_budget"],
                  requested_mode="lexical", mode="lexical", fallback_reason=None,
                  score_kind="lexical", model_key=None, generation_id=None)
    print(store.encoded(result))


def parser():
    sys.path.insert(0, str(core_path().parent))
    from cosmos import ScopeArgument
    root = argparse.ArgumentParser(description="User-approved portable project memory; Python standard library only.",
                                   allow_abbrev=False)
    root.add_argument("--data-dir", action=ScopeArgument, help="Explicit absolute directory shared by all conversations; never auto-replaced")
    root.add_argument("--store-id", action=ScopeArgument, help="User-store identity returned by organize status; pair with --generation")
    root.add_argument("--generation", action=ScopeArgument, type=int, help="Expected user-store generation; stale clients must read back and review")
    commands = root.add_subparsers(dest="command", required=True)
    for name in ("location", "init", "projects"):
        commands.add_parser(name)
    item = commands.add_parser("organize", help="Structured version-bound Agent classification; shared Core ledger, no second model")
    item.add_argument("--request-json", default="-", help="Bounded JSON object, or - to read stdin; action status/list/show/submit/apply/reject/categories/versions")
    item = commands.add_parser("list")
    item.add_argument("--brief", action="store_true")
    item.add_argument("--status", choices=("draft", "confirmed", "deprecated"))
    item = commands.add_parser("context")
    item.add_argument("--query", required=True)
    item.add_argument("--topic-hint", action=ScopeArgument,
        help="Explicit subject of a follow-up question in this project (1 to 120 characters)")
    item.add_argument("--budget", type=int, default=6000)
    item.add_argument("--top-k", type=int, default=10)
    item.add_argument("--confirmed-only", action="store_true")
    item.add_argument("--format", choices=("json", "text"), default="json")
    item.add_argument("--cursor", type=int, default=0)
    item.add_argument("--history", action="store_true", help="Include replaced and ambiguous records")
    item.add_argument("--legacy", action="store_true", help="Original literal context with no version filtering")
    item = commands.add_parser("handoff", help="Resume the selected project read-only, without an ID")
    item.add_argument("--budget", type=int, default=6000)
    item.add_argument("--top-k", type=int, default=10)
    item.add_argument("--cursor", type=int, default=0)
    item.add_argument("--confirmed-only", action="store_true")
    item = commands.add_parser("remember")
    for name in ("title", "content", "source"):
        item.add_argument("--" + name, required=True)
    item.add_argument("--kind", choices=("fact", "decision", "task", "hypothesis"), default="fact")
    item.add_argument("--tags", default="", help="Explicit comma-separated topics/tags; does not infer relationships")
    for name in ("show", "confirm", "delete"):
        item = commands.add_parser(name)
        item.add_argument("--id", required=True, action=ScopeArgument)
        if name == "delete":
            item.add_argument("--yes", action="store_true")
    item = commands.add_parser("relate")
    item.add_argument("--from", dest="from_id", required=True)
    item.add_argument("--to", dest="to_id", required=True)
    item.add_argument("--relation", choices=("supports", "depends_on", "contradicts", "supersedes", "related"), required=True)
    for name, command in commands.choices.items():
        command.allow_abbrev = False
        if name not in ("location", "init", "projects"):
            command.add_argument("--project", required=True, action=ScopeArgument, help="Explicit project/Galaxy name")
    for name in ("handoff", "context"):
        commands.choices[name].add_argument("--page-token", action=ScopeArgument,
            help="Use next_page_token with the previous page's next_cursor to check continuity")
    for name in ("list", "context"):
        for field in ("domain", "topic", "subtopic", "tag"):
            commands.choices[name].add_argument("--" + field, action="append", default=[],
                help="Optional exact stored classification filter; repeatable AND, no semantic inference")
    return root


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    mutation_dispatched = False
    try:
        args = parser().parse_args()
        with ExitStack() as leases:
            require((args.store_id is None)==(args.generation is None), "USER_STORE_BINDING_PAIR_REQUIRED")
            expected_binding={"store_id":args.store_id,"generation":args.generation} if args.store_id is not None else None
            bound=Path(__file__).resolve().parents[1]/'store-binding-v1.json'
            bound_directory=None
            if not args.data_dir and not os.environ.get('COSMOS_MEMORY_HOME') and (bound.exists() or bound.is_symlink()):
                require(bound.is_file() and not bound.is_symlink() and bound.stat().st_size<=4096,'SKILL_BINDING_INVALID')
                value=json.loads(bound.read_text(encoding='utf-8'))
                require(type(value) is dict and set(value)=={'format','data_directory'}
                        and value['format']=='cosmos-skill-store-binding-v1'
                        and type(value['data_directory']) is str and bool(value['data_directory'].strip()),
                        'SKILL_BINDING_INVALID')
                bound_directory=value['data_directory']
            raw = args.data_dir or bound_directory or default_directory()
            require(Path(raw).expanduser().is_absolute(), "ABSOLUTE_DATA_DIRECTORY_REQUIRED")
            directory = safe_directory(raw)
            if args.command == "location":
                print(json.dumps({"data_directory": str(directory), "database": str(directory / DATABASE),
                                  "initialized": (directory / MARKER).is_file(), "model_or_network_calls": False}))
                return 0
            if args.command == "init":
                code, output, errors = initialize(directory)
            else:
                state=None
                if args.command!="organize":
                    read_only = args.command in ("projects", "list", "show", "context", "handoff")
                    state = leases.enter_context(operation_lease(directory / DATABASE, expected_binding, read_only))
                    if type(state) is dict and state.get("synthetic") is False and args.command in ("remember","confirm","delete","relate"):
                        require(expected_binding is not None or bool(os.environ.get("COSMOS_MEMORY_EXPECTED_USER_STORE")),"USER_STORE_BINDING_REQUIRED_READ_FIRST")
                database = read_store(directory, defer_integrity=args.command == "organize")
                # Project names are exact SQLite keys, including outer spaces.
                project = nonempty(args.project, preserve=True) if hasattr(args, "project") else None
                if project is not None:
                    require(len(project) <= 160, "PROJECT_TOO_LONG")
                if args.command == "organize":
                    core_directory=core_path().parent
                    adapter_directory=core_directory if (core_directory/"agent_memory.py").is_file() else core_directory.parent/"adapters"
                    require((adapter_directory/"agent_memory.py").is_file(),"SHARED_AGENT_ADAPTER_NOT_INSTALLED")
                    sys.path.insert(0,str(core_directory));sys.path.insert(0,str(adapter_directory))
                    from agent_memory import execute,strict_json
                    raw_request = sys.stdin.buffer.read(512*1024+1) if args.request_json == "-" else args.request_json.encode("utf-8")
                    require(len(raw_request) <= 512*1024, "ORGANIZER_INPUT_LIMIT")
                    value = execute(str(database), project, strict_json(raw_request),
                                    expected_store_binding=expected_binding, preflight=check_integrity)
                    encoded_value = (json.dumps(value, ensure_ascii=False, separators=(",", ":"))+"\n").encode("utf-8")
                    require(len(encoded_value) <= 2*1024*1024, "ORGANIZER_OUTPUT_LIMIT_NO_RETRY")
                    sys.stdout.buffer.write(encoded_value)
                    return 0 if value.get("ok") else 10
                filters = classification_filters(args) if args.command in ("list", "context") else ()
                if args.command == "context" and (filters or args.legacy):
                    require(not args.history and args.cursor == 0 and args.page_token is None
                            and args.topic_hint is None, "LEGACY_CONTEXT_OPTIONS_INVALID")
                elif args.command in ("context", "handoff"):
                    require(1000 <= args.budget <= 64000 and 1 <= args.top_k <= 32, "CONTEXT_LIMIT")
                    result = project_context(database, project, args, state)
                    leases.close()  # Do not publish a result before its scope is rechecked.
                    print_project_context(args, result)
                    return 0
                if filters:
                    code, output, errors = classified_read(database, args, project, filters)
                    leases.close()
                    sys.stdout.buffer.write(output)
                    sys.stderr.buffer.write(errors)
                    return code
                if args.command == "projects" or (args.command == "list" and args.brief):
                    with closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as con:
                        con.row_factory = sqlite3.Row
                        con.execute("PRAGMA query_only=ON")
                        con.execute("PRAGMA trusted_schema=OFF")
                        if args.command == "projects":
                            records = [dict(r) for r in con.execute("SELECT galaxy AS project,COUNT(*) AS memories FROM memory GROUP BY galaxy ORDER BY galaxy")]
                        else:
                            clause = " AND status=?" if args.status else ""
                            values = (project, args.status) if args.status else (project,)
                            records = [dict(r) for r in con.execute("SELECT id,galaxy,title,source,status,privacy,created_at,updated_at FROM memory WHERE galaxy=?" + clause + " ORDER BY updated_at DESC,id LIMIT 100", values)]
                    leases.close()
                    print(json.dumps(records, ensure_ascii=False, indent=2))
                    return 0
                if args.command == "list":
                    arguments = ["list", f"--galaxy={project}"]
                    if args.status:
                        arguments.append(f"--status={args.status}")
                elif args.command == "remember":
                    if type(state) is dict and state.get('synthetic') is False:
                        with closing(sqlite3.connect(database.as_uri()+"?mode=ro",uri=True)) as capacity:
                            capacity.execute('PRAGMA query_only=ON')
                            require(capacity.execute('SELECT COUNT(*) FROM memory').fetchone()[0] < 2000,"MEMORY_CAPACITY_LIMIT")
                    arguments = ["add", f"--galaxy={project}", f"--kind={args.kind}", f"--title={nonempty(args.title)}",
                                 f"--content={nonempty(args.content)}", f"--source={nonempty(args.source)}", "--privacy=private"]
                    if args.tags:
                        tags = [tag.strip() for tag in args.tags.split(',')]
                        require(len(tags) <= 20 and all(tag and len(tag) <= 60 and not re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\r\n]", tag) for tag in tags), "INVALID_TAGS")
                        arguments.append(f"--tags={','.join(tags)}")
                elif args.command == "context":
                    require(150 <= args.budget <= 64000 and 1 <= args.top_k <= 32, "CONTEXT_LIMIT")
                    arguments = ["context", "--mode=lexical", f"--index={directory / 'unbuilt-sidecar.sqlite3'}",
                                 f"--galaxy={project}", f"--query={nonempty(args.query)}", f"--budget={args.budget}",
                                 f"--top-k={args.top_k}", f"--format={args.format}", "--include-private", "--include-internal"]
                    if not args.confirmed_only:
                        arguments.append("--include-draft")
                elif args.command in ("show", "confirm", "delete"):
                    saved = record(database, args.id, project)
                    if args.command == "confirm":
                        require(saved["status"] == "draft", "DRAFT_REQUIRED")
                    if args.command == "delete":
                        require(args.yes, "EXPLICIT_DELETION_REQUIRED")
                    arguments = [{"show": "show", "confirm": "approve", "delete": "delete"}[args.command], f"--id={args.id}"]
                    if args.command == "show":
                        arguments.append(f"--galaxy={project}")
                    if args.command == "delete":
                        arguments.append("--yes")
                else:
                    record(database, args.from_id, project)
                    record(database, args.to_id, project)
                    require(args.from_id != args.to_id, "DISTINCT_ENDPOINTS_REQUIRED")
                    arguments = ["relate", f"--from={args.from_id}", f"--to={args.to_id}", f"--relation={args.relation}"]
                mutation_dispatched = args.command in ("remember", "confirm", "delete", "relate")
                code, output, errors = bounded_core(database, arguments)
                if mutation_dispatched and code < 0:
                    raise Blocked("CORE_PROCESS_INTERRUPTED")
        sys.stdout.buffer.write(output)
        sys.stderr.buffer.write(errors)
        return code
    except (Blocked, OSError, ValueError, sqlite3.Error, subprocess.SubprocessError) as error:
        if mutation_dispatched:
            message = "LOCAL_WRITE_OUTCOME_UNKNOWN_NO_RETRY"
        elif isinstance(error, Blocked) or type(error).__name__ == "ClassificationError":
            message = str(error)
        else:
            message = getattr(error, "code", "LOCAL_OPERATION_FAILED_NO_RETRY")
        sys.stderr.write("Cosmos Memory: " + message + "\n")
        return 10


if __name__ == "__main__":
    raise SystemExit(main())
