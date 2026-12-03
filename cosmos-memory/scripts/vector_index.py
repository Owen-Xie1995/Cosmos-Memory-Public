"""Rebuildable SQLite sidecar with resumable, per-memory vector checkpoints.

All paths and the indexing scope are explicit. The v0.2 source is opened read-only;
this module never initializes it or imports an embedding/model dependency.
"""

from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timezone
import errno
import hashlib
import json
import math
from numbers import Real
import os
from pathlib import Path
import sqlite3
import stat
import struct


APPLICATION_ID = 0x434D4958  # CMIX
FORMAT_VERSION = 1
INPUT_FORMAT_VERSION = "cosmos-memory-text-v1"
COMPANIONS = ("", "-journal", "-wal", "-shm")


class VectorIndexError(RuntimeError):
    pass


class IndexPathError(VectorIndexError):
    pass


class IndexFormatError(VectorIndexError):
    pass


class IndexBuildError(VectorIndexError):
    pass


class IndexBusyError(VectorIndexError):
    pass


class SourceChangedError(VectorIndexError):
    pass


class IndexModelMismatchError(VectorIndexError):
    pass


class IndexUnavailableError(VectorIndexError):
    pass


class IndexStaleError(VectorIndexError):
    pass


@dataclass(frozen=True)
class SourceSnapshot:
    """Scoped source records and their pinned, read-only SQLite connection.

    Valid only inside ``VectorIndex.source_snapshot()``. Offsets and input
    hashes refer to compose_memory_text(), as in the index builder.
    """

    records: dict
    snapshot_hash: str
    connection: sqlite3.Connection


@dataclass(frozen=True)
class VectorSnapshot:
    metadata: dict
    chunks: tuple


@dataclass(frozen=True)
class IndexScope:
    galaxies: tuple[str, ...]
    privacy: tuple[str, ...] = ("public",)
    statuses: tuple[str, ...] = ("confirmed",)

    def __post_init__(self):
        for field, choices in (("galaxies", None), ("privacy", {"public", "internal", "private"}),
                               ("statuses", {"confirmed", "draft"})):
            values = getattr(self, field)
            if (not isinstance(values, (tuple, list)) or not values
                    or any(not isinstance(v, str) or not v.strip() for v in values)
                    or (choices is not None and any(v not in choices for v in values))):
                raise IndexBuildError("Index scope requires explicit galaxies and valid privacy/status lists")
            object.__setattr__(self, field, tuple(sorted(set(values))))

    def as_dict(self):
        return {"galaxies": self.galaxies, "privacy": self.privacy, "statuses": self.statuses}


@dataclass(frozen=True)
class SyncReport:
    generation_id: int
    embedded_memories: int
    reused_memories: int
    deleted_memories: int
    resumed: bool
    noop: bool


@dataclass(frozen=True)
class IndexedChunk:
    memory_id: str
    chunk_index: int
    char_start: int
    char_end: int
    token_count: int
    vector: tuple[float, ...]
    input_hash: str
    chunk_hash: str
    generation_id: int
    model_key: str
    text: str
    source: str
    status: str
    privacy: str
    galaxy: str


def _json(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _hash(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def compose_memory_text(row):
    """Offsets refer to this reproducible title/content/tags input, not source paths."""
    try:
        tags = json.loads(row["tags"]) if isinstance(row["tags"], str) else row["tags"]
        if (not isinstance(tags, list) or any(not isinstance(t, str) for t in tags)
                or not isinstance(row["title"], str) or not isinstance(row["content"], str)):
            raise ValueError("Invalid memory fields")
        return "Title: " + row["title"] + "\n\nContent: " + row["content"] + "\n\nTags: " + _json(sorted(set(tags)))
    except (ValueError, KeyError, TypeError):
        raise IndexFormatError("The selected source contains unsupported memory fields or tags") from None


def _clean_recipe(raw):
    try:
        if not isinstance(raw, dict):
            raise ValueError("Recipe must be an object")
        keys = ("model_id", "revision", "revision_verified", "model_fingerprint", "dimensions",
                "max_tokens", "query_prefix", "passage_prefix", "normalization", "pooling", "dtype",
                "device", "chunking_version", "overlap_tokens", "backend", "config_fingerprint")
        recipe = {key: raw[key] for key in keys if key in raw}
        for key in ("model_id", "revision", "model_fingerprint", "query_prefix", "passage_prefix",
                    "pooling", "chunking_version", "backend"):
            if not isinstance(recipe[key], str) or not recipe[key]:
                raise ValueError("Incomplete model recipe")
        for key in ("dimensions", "max_tokens"):
            if isinstance(recipe[key], bool) or not isinstance(recipe[key], int) or recipe[key] <= 0:
                raise ValueError("Invalid model sizes")
        if recipe["dimensions"] > 65536 or recipe["dtype"] != "float32" or recipe["normalization"] != "l2":
            raise ValueError("Unsupported vector format")
        overlap = recipe["overlap_tokens"]
        if isinstance(overlap, bool) or not isinstance(overlap, int) or overlap < 0:
            raise ValueError("Invalid overlap")
        if any(not isinstance(v, (str, int, bool, type(None))) for v in recipe.values()):
            raise ValueError("Unsupported recipe metadata")
        recipe["input_format_version"] = INPUT_FORMAT_VERSION
        _json(recipe)
        return recipe
    except Exception:
        raise ValueError("Unsupported recipe") from None


def _canonical_recipe(adapter):
    try:
        recipe = _clean_recipe(adapter.metadata())
        serialized = _json(recipe)
        return recipe, serialized, _hash(serialized)
    except Exception:
        raise IndexBuildError("Unable to obtain a supported local embedding recipe; no remote fallback was used") from None


def embedding_identity(adapter):
    """Return the same validated recipe/key used for indexing, without trusting a cached key."""
    # Provider availability errors retain their types for read-time fallback.
    metadata = adapter.metadata()
    try:
        recipe = _clean_recipe(metadata)
        return recipe, _hash(_json(recipe))
    except Exception:
        raise IndexBuildError("The adapter metadata is not a supported embedding recipe") from None


@contextmanager
def _transaction(con):
    con.execute("BEGIN IMMEDIATE")
    try:
        yield
        con.commit()
    except BaseException:
        con.rollback()
        raise


def _same_file(one, two):
    return one == two or (one.exists() and two.exists() and one.samefile(two))


def _pack_vector(vector, dimensions):
    try:
        if hasattr(vector, "tolist"):
            vector = vector.tolist()
        if len(vector) != dimensions or any(isinstance(v, bool) or not isinstance(v, Real) for v in vector):
            raise ValueError("Wrong vector shape")
        values = tuple(float(v) for v in vector)
        if not all(math.isfinite(v) for v in values) or not math.isclose(math.hypot(*values), 1, abs_tol=1e-4):
            raise ValueError("Vector must be a finite unit vector")
        return struct.pack("<" + "f" * dimensions, *values)
    except Exception:
        raise IndexBuildError("The adapter returned invalid dimensions, normalization, or vector values") from None


def _unpack_vector(blob, dimensions):
    try:
        if not isinstance(blob, bytes) or len(blob) != dimensions * 4:
            raise ValueError("Invalid vector length")
        values = struct.unpack("<" + "f" * dimensions, blob)
        if not all(math.isfinite(v) for v in values) or not math.isclose(math.hypot(*values), 1, abs_tol=1e-4):
            raise ValueError("Invalid vector norm")
        return values
    except Exception:
        raise IndexFormatError("The sidecar contains an invalid float32 vector; the source was not repaired or changed") from None


class VectorIndex:
    def __init__(self, source_db, index_db, scope: IndexScope):
        if not isinstance(scope, IndexScope):
            raise IndexBuildError("An explicit IndexScope is required")
        if not source_db or not index_db:
            raise IndexPathError("Explicit source and sidecar paths are required")
        self.source_db = Path(source_db).expanduser().resolve()
        self.index_db = Path(index_db).expanduser().resolve()
        self.scope = scope
        self._source_key = _hash(str(self.source_db))
        self._scope_json = _json(scope.as_dict())

    def _guard_paths(self):
        try:
            sources = [Path(str(self.source_db) + suffix) for suffix in COMPANIONS]
            outputs = [Path(str(self.index_db) + suffix) for suffix in (*COMPANIONS, ".lock")]
            if any(_same_file(a, b) for a in sources for b in outputs):
                raise IndexPathError("The index and its journals must be separate from the source and its journals")
            if self.index_db.exists() and self.index_db.stat().st_nlink > 1:
                raise IndexPathError("Hard-linked index databases are not supported")
            lock_path = outputs[-1]
            if any(_same_file(lock_path, path) for path in outputs[:-1]):
                raise IndexPathError("The writer lock must be separate from index storage")
        except OSError:
            raise IndexPathError("Unable to validate separate source/index paths") from None

    @contextmanager
    def source_snapshot(self):
        """Pin source rows and FTS reads together; never initialize or write the source."""
        self._guard_paths()
        con = None
        try:
            # ro SQLite connections can create WAL auxiliary files. This stage
            # supports v0.2's default rollback-journal source only; never use
            # immutable=1 to bypass locks or ignore uncheckpointed WAL contents.
            with self.source_db.open("rb") as handle:
                header = handle.read(100)
            if header[:16] != b"SQLite format 3\x00":
                raise IndexFormatError("The source is not an initialized SQLite database")
            if header[18:20] != b"\x01\x01":
                raise IndexFormatError("This stage requires a rollback-journal source; WAL mode is not supported")
            con = sqlite3.connect(self.source_db.as_uri() + "?mode=ro", uri=True)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA busy_timeout=3000")
            con.execute("BEGIN")
            filters, params = [], []
            for field, values in (("galaxy", self.scope.galaxies), ("privacy", self.scope.privacy),
                                  ("status", self.scope.statuses)):
                filters.append(field + " IN (" + ",".join("?" for _ in values) + ")")
                params.extend(values)
            rows = [dict(row) for row in con.execute(
                "SELECT id,galaxy,kind,title,content,source,status,privacy,tags,created_at,updated_at "
                "FROM memory WHERE " + " AND ".join(filters) + " ORDER BY id", params)]
            snapshot_hash = _hash(_json(rows))
            records = {}
            for row in rows:
                if not isinstance(row["id"], str) or not row["id"]:
                    raise IndexFormatError("Selected source memory IDs must be nonempty strings")
                text = compose_memory_text(row)
                records[row["id"]] = {"row": row, "text": text, "input_hash": _hash(text)}
            snapshot = SourceSnapshot(records, snapshot_hash, con)
        except (OSError, sqlite3.Error, ValueError, TypeError):
            if con is not None:
                con.close()
            raise IndexFormatError("Unable to read the explicitly selected v0.2 source; no initialization or repair was attempted") from None
        except BaseException:
            if con is not None:
                con.close()
            raise
        try:
            yield snapshot
        finally:
            con.close()

    def _source_snapshot(self):
        with self.source_snapshot() as snapshot:
            return snapshot.records, snapshot.snapshot_hash

    def _validate_index(self, con):
        if (con.execute("PRAGMA application_id").fetchone()[0] != APPLICATION_ID
                or con.execute("PRAGMA user_version").fetchone()[0] != FORMAT_VERSION):
            raise IndexFormatError("Unrecognized sidecar format/version; existing files are never overwritten or migrated")
        if [row[0] for row in con.execute("PRAGMA quick_check")] != ["ok"]:
            raise IndexFormatError("Sidecar integrity check failed; use a new explicit index path")
        if con.execute("PRAGMA foreign_key_check").fetchone() is not None:
            raise IndexFormatError("The sidecar has orphaned vector data; no automatic repair was attempted")
        bound = con.execute("SELECT value FROM index_meta WHERE key='source_key'").fetchone()
        if bound is None or bound[0] != self._source_key:
            raise IndexPathError("This sidecar is bound to a different source path")
        # Compare the complete schema, including unexpected tables/triggers.
        expected = sqlite3.connect(":memory:", isolation_level=None)
        try:
            self._create_tables(expected)
            sql = "SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name"
            if [tuple(r) for r in con.execute(sql)] != expected.execute(sql).fetchall():
                raise IndexFormatError("The sidecar schema does not match its declared version")
        finally:
            expected.close()
        pointer = con.execute("SELECT value FROM index_meta WHERE key='active_generation'").fetchone()
        if pointer is not None and self._active(con) is None:
            raise IndexFormatError("The sidecar has an invalid active generation pointer")
        for generation in con.execute("SELECT * FROM generation"):
            self._recipe(generation)

    @contextmanager
    def _reader(self):
        self._guard_paths()
        if not self.index_db.exists():
            yield None
            return
        con = None
        try:
            with self.index_db.open("rb") as handle:
                header = handle.read(100)
            if header[:16] != b"SQLite format 3\x00" or header[18:20] != b"\x01\x01":
                raise IndexFormatError("The sidecar must be an initialized rollback-journal SQLite database")
            con = sqlite3.connect(self.index_db.as_uri() + "?mode=ro", uri=True, isolation_level=None)
            con.row_factory = sqlite3.Row
            con.execute("BEGIN")
            self._validate_index(con)
            yield con
        except (OSError, sqlite3.Error):
            raise IndexFormatError("Unable to read the sidecar; interrupted journal recovery requires sync, not source repair") from None
        finally:
            if con is not None:
                con.close()

    @contextmanager
    def _writer(self):
        # Keep flock on a separate guard: on macOS, flock on the main database
        # can conflict with SQLite's own locks even within the same process.
        # SQLite transactions separately provide durable, atomic checkpoints.
        try:
            import fcntl
        except ImportError:
            raise IndexBuildError("Safe sidecar writer locking currently requires macOS/POSIX") from None
        self._guard_paths()
        fd, index_fd, con, locked = None, None, None, False
        try:
            self.index_db.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
            lock_path = Path(str(self.index_db) + ".lock")
            fd = os.open(lock_path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
            lock_stat = os.fstat(fd)
            if (not stat.S_ISREG(lock_stat.st_mode) or lock_stat.st_nlink != 1 or lock_stat.st_size != 0):
                raise IndexPathError("The index lock must be a dedicated empty file")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                locked = True
            except OSError as exc:
                if exc.errno in (errno.EACCES, errno.EAGAIN):
                    raise IndexBusyError("Another index writer is active; retry after it finishes") from None
                raise
            os.fchmod(fd, 0o600)
            try:
                index_fd = os.open(self.index_db, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600)
                created = True
            except FileExistsError:
                index_fd = os.open(self.index_db, os.O_RDWR | getattr(os, "O_NOFOLLOW", 0))
                created = False
            con = sqlite3.connect(str(self.index_db), isolation_level=None)
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            con.execute("PRAGMA busy_timeout=3000")
            if created:
                con.execute("PRAGMA journal_mode=DELETE")
                self._initialize_index(con)
            else:
                self._validate_index(con)
            os.fchmod(index_fd, 0o600)
            if con.execute("PRAGMA journal_mode").fetchone()[0] != "delete":
                raise IndexFormatError("The managed sidecar must use DELETE journal mode")
            con.execute("PRAGMA synchronous=FULL")
            con.execute("PRAGMA secure_delete=ON")
            yield con
        except sqlite3.Error:
            raise IndexFormatError("Sidecar storage failed; no source repair or automatic replacement was attempted") from None
        except OSError:
            raise IndexPathError("Unable to open or lock the selected sidecar") from None
        finally:
            if con is not None:
                con.close()
            if index_fd is not None:
                os.close(index_fd)
            if fd is not None:
                if locked:
                    fcntl.flock(fd, fcntl.LOCK_UN)
                os.close(fd)

    def _initialize_index(self, con):
        with _transaction(con):
            con.execute("PRAGMA application_id=" + str(APPLICATION_ID))
            con.execute("PRAGMA user_version=" + str(FORMAT_VERSION))
            self._create_tables(con)
            con.execute("INSERT INTO index_meta VALUES('source_key',?)", (self._source_key,))

    @staticmethod
    def _create_tables(con):
        con.execute("CREATE TABLE index_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)")
        con.execute("""CREATE TABLE generation(
                id INTEGER PRIMARY KEY AUTOINCREMENT,model_key TEXT NOT NULL,model_json TEXT NOT NULL,
                scope_json TEXT NOT NULL,source_snapshot_hash TEXT NOT NULL,state TEXT NOT NULL
                CHECK(state IN ('building','active')),created_at TEXT NOT NULL)""")
        con.execute("""CREATE TABLE entry(
                generation_id INTEGER NOT NULL REFERENCES generation(id) ON DELETE CASCADE,
                memory_id TEXT NOT NULL,input_hash TEXT NOT NULL,chunk_count INTEGER NOT NULL CHECK(chunk_count>0),
                PRIMARY KEY(generation_id,memory_id))""")
        con.execute("""CREATE TABLE chunk(
                generation_id INTEGER NOT NULL,memory_id TEXT NOT NULL,chunk_index INTEGER NOT NULL,
                char_start INTEGER NOT NULL,char_end INTEGER NOT NULL,token_count INTEGER NOT NULL,
                chunk_hash TEXT NOT NULL,vector BLOB NOT NULL,
                PRIMARY KEY(generation_id,memory_id,chunk_index),
                FOREIGN KEY(generation_id,memory_id) REFERENCES entry(generation_id,memory_id) ON DELETE CASCADE)""")

    @staticmethod
    def _active(con):
        return con.execute("SELECT * FROM generation WHERE id=(SELECT value FROM index_meta WHERE key='active_generation') AND state='active'").fetchone()

    @staticmethod
    def _recipe(generation):
        try:
            value = json.loads(generation["model_json"])
            if value != _clean_recipe(value) or _hash(_json(value)) != generation["model_key"]:
                raise ValueError("Changed recipe")
            return value
        except (TypeError, ValueError):
            raise IndexFormatError("The sidecar model recipe is invalid") from None

    def _decode_entry(self, con, generation, record, memory_id):
        entry = con.execute("SELECT * FROM entry WHERE generation_id=? AND memory_id=?",
                            (generation["id"], memory_id)).fetchone()
        if entry is None or entry["input_hash"] != record["input_hash"]:
            return None
        recipe = self._recipe(generation)
        stored = con.execute("SELECT * FROM chunk WHERE generation_id=? AND memory_id=? ORDER BY chunk_index",
                             (generation["id"], memory_id)).fetchall()
        if (not isinstance(entry["chunk_count"], int) or entry["chunk_count"] <= 0
                or len(stored) != entry["chunk_count"] or not stored):
            raise IndexFormatError("The sidecar has incomplete memory chunks")
        result, previous_start, previous_end = [], -1, 0
        row, text = record["row"], record["text"]
        for i, item in enumerate(stored):
            start, end, count = item["char_start"], item["char_end"], item["token_count"]
            if (any(not isinstance(v, int) for v in (item["chunk_index"], start, end, count))
                    or item["chunk_index"] != i or not 0 <= start < end <= len(text)
                    or start <= previous_start or end <= previous_end or start > previous_end
                    or not 0 < count <= recipe["max_tokens"] or (i == 0 and start != 0)):
                raise IndexFormatError("The sidecar has invalid chunk boundaries")
            part = text[start:end]
            if _hash(part) != item["chunk_hash"]:
                raise IndexFormatError("The sidecar chunk fingerprint does not match current input")
            result.append(IndexedChunk(memory_id, i, start, end, count,
                _unpack_vector(item["vector"], recipe["dimensions"]), record["input_hash"],
                item["chunk_hash"], generation["id"], generation["model_key"], part,
                row["source"], row["status"], row["privacy"], row["galaxy"]))
            previous_start, previous_end = start, end
        if previous_end != len(text):
            raise IndexFormatError("The sidecar does not cover the complete input")
        return result

    @staticmethod
    def _event(progress, event, generation_id, memory_id=None):
        if progress is not None:
            info = {"generation_id": generation_id}
            if memory_id is not None:
                info["memory_id"] = memory_id
            progress(event, info)

    @staticmethod
    def _encode_record(adapter, record, recipe):
        try:
            result = list(adapter.embed_passages(record["text"]))
            prepared, previous_start, previous_end = [], -1, 0
            for i, item in enumerate(result):
                chunk = item.chunk
                start, end, count = chunk.char_start, chunk.char_end, chunk.token_count
                if (any(isinstance(v, bool) or not isinstance(v, int) for v in (start, end, count))
                        or chunk.index != i or not 0 <= start < end <= len(record["text"])
                        or start <= previous_start or end <= previous_end or start > previous_end
                        or (i == 0 and start != 0) or not 0 < count <= recipe["max_tokens"]
                        or chunk.text != record["text"][start:end]):
                    raise ValueError("Invalid chunks")
                prepared.append((i, start, end, count, _hash(chunk.text),
                                 _pack_vector(item.vector, recipe["dimensions"])))
                previous_start, previous_end = start, end
            if not prepared or previous_end != len(record["text"]):
                raise ValueError("Incomplete chunks")
            return prepared
        except Exception:
            raise IndexBuildError("Embedding failed or returned incomplete/invalid chunks; completed checkpoints were retained") from None

    def sync(self, adapter, *, progress=None):
        records, snapshot_hash = self._source_snapshot()
        recipe, model_json, model_key = _canonical_recipe(adapter)
        try:
            with self._writer() as con:
                # A different writer may have published while metadata loaded.
                # Never purge a newer cache using an older source snapshot.
                if self._source_snapshot()[1] != snapshot_hash:
                    raise SourceChangedError("Source changed before indexing acquired the writer lock; retry")
                active = self._active(con)
                old_ids = set() if active is None else {r[0] for r in con.execute(
                    "SELECT memory_id FROM entry WHERE generation_id=?", (active["id"],))}
                deleted = len(old_ids - records.keys())
                # Purge stale/deleted/out-of-scope entries from all managed
                # generations, even if a later embedding attempt is interrupted.
                with _transaction(con):
                    for row in con.execute("SELECT generation_id,memory_id,input_hash FROM entry").fetchall():
                        current = records.get(row["memory_id"])
                        if current is None or row["input_hash"] != current["input_hash"]:
                            con.execute("DELETE FROM entry WHERE generation_id=? AND memory_id=?",
                                        (row["generation_id"], row["memory_id"]))
                if (active is not None and active["model_key"] == model_key
                        and active["scope_json"] == self._scope_json
                        and active["source_snapshot_hash"] == snapshot_hash):
                    if all(self._decode_entry(con, active, record, mid) is not None for mid, record in records.items()):
                        with _transaction(con):
                            con.execute("DELETE FROM generation WHERE id<>?", (active["id"],))
                        return SyncReport(active["id"], 0, len(records), deleted, False, True)
                pending = con.execute("SELECT * FROM generation WHERE state='building' AND model_key=? AND scope_json=? AND source_snapshot_hash=? ORDER BY id DESC LIMIT 1",
                                      (model_key, self._scope_json, snapshot_hash)).fetchone()
                resumed = pending is not None
                with _transaction(con):
                    if pending is None:
                        cur = con.execute("INSERT INTO generation(model_key,model_json,scope_json,source_snapshot_hash,state,created_at) VALUES(?,?,?,?,'building',?)",
                            (model_key, model_json, self._scope_json, snapshot_hash, datetime.now(timezone.utc).isoformat()))
                        generation_id = cur.lastrowid
                    else:
                        generation_id = pending["id"]
                    con.execute("DELETE FROM generation WHERE state='building' AND id<>?", (generation_id,))
                    if not resumed and active is not None and active["model_key"] == model_key:
                        for mid, record in records.items():
                            if self._decode_entry(con, active, record, mid) is not None:
                                con.execute("INSERT INTO entry SELECT ?,memory_id,input_hash,chunk_count FROM entry WHERE generation_id=? AND memory_id=?",
                                            (generation_id, active["id"], mid))
                                con.execute("INSERT INTO chunk SELECT ?,memory_id,chunk_index,char_start,char_end,token_count,chunk_hash,vector FROM chunk WHERE generation_id=? AND memory_id=?",
                                            (generation_id, active["id"], mid))
                pending = con.execute("SELECT * FROM generation WHERE id=?", (generation_id,)).fetchone()
                self._event(progress, "generation_started", generation_id)
                embedded, reused = 0, 0
                for mid, record in records.items():
                    if self._decode_entry(con, pending, record, mid) is not None:
                        reused += 1
                        continue
                    chunks = self._encode_record(adapter, record, recipe)
                    with _transaction(con):
                        con.execute("INSERT INTO entry VALUES(?,?,?,?)", (generation_id, mid, record["input_hash"], len(chunks)))
                        for i, chunk in enumerate(chunks):
                            con.execute("INSERT INTO chunk VALUES(?,?,?,?,?,?,?,?)", (generation_id, mid, *chunk))
                            if i == 0:
                                self._event(progress, "record_writing", generation_id, mid)
                    embedded += 1
                    self._event(progress, "record_committed", generation_id, mid)
                self._event(progress, "before_activate", generation_id)
                if self._source_snapshot()[1] != snapshot_hash:
                    raise SourceChangedError("Source changed during indexing; retry against a fresh snapshot")
                if _canonical_recipe(adapter)[2] != model_key:
                    raise IndexBuildError("Embedding identity changed during indexing; generation was not activated")
                with _transaction(con):
                    con.execute("DELETE FROM generation WHERE id<>?", (generation_id,))
                    con.execute("UPDATE generation SET state='active' WHERE id=?", (generation_id,))
                    con.execute("INSERT INTO index_meta VALUES('active_generation',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                                (str(generation_id),))
                return SyncReport(generation_id, embedded, reused, deleted, resumed, False)
        except VectorIndexError:
            raise
        except Exception:
            raise IndexBuildError("Indexing interrupted; completed sidecar checkpoints were retained and the source was not changed") from None

    def active_metadata(self):
        with self._reader() as con:
            active = None if con is None else self._active(con)
            if active is None:
                return None
            return {**self._recipe(active), "model_key": active["model_key"], "generation_id": active["id"]}

    def read_vectors(self, snapshot, *, expected_model_key=None):
        """Read one complete active generation against an already pinned source.

        A changed scope, source snapshot or incomplete entry refuses vector
        ranking. Callers may then use the same source snapshot for lexical
        fallback. This method never builds, activates or repairs an index.
        """
        with self._reader() as con:
            active = None if con is None else self._active(con)
            if active is None:
                raise IndexUnavailableError("No active sidecar generation is available")
            if (active["scope_json"] != self._scope_json
                    or active["source_snapshot_hash"] != snapshot.snapshot_hash):
                raise IndexStaleError("The active sidecar does not cover the current source scope and snapshot")
            if expected_model_key is not None and expected_model_key != active["model_key"]:
                raise IndexModelMismatchError("Active vectors belong to a different embedding recipe")
            chunks = []
            for mid, record in snapshot.records.items():
                current = self._decode_entry(con, active, record, mid)
                if current is None:
                    raise IndexStaleError("The active sidecar has missing or stale memory entries")
                chunks.extend(current)
            return VectorSnapshot(
                {**self._recipe(active), "model_key": active["model_key"], "generation_id": active["id"]},
                tuple(chunks),
            )

    def current_chunks(self, *, expected_model_key=None):
        records, _ = self._source_snapshot()
        with self._reader() as con:
            active = None if con is None else self._active(con)
            if active is None:
                return []
            if expected_model_key is not None and expected_model_key != active["model_key"]:
                raise IndexModelMismatchError("Active vectors belong to a different embedding recipe")
            result = []
            for mid, record in records.items():
                chunks = self._decode_entry(con, active, record, mid)
                if chunks is not None:
                    result.extend(chunks)
            return result

    def status(self):
        records, _ = self._source_snapshot()
        with self._reader() as con:
            active = None if con is None else self._active(con)
            ready, old_ids = 0, set()
            if active is not None:
                old_ids = {row[0] for row in con.execute("SELECT memory_id FROM entry WHERE generation_id=?", (active["id"],))}
                ready = sum(self._decode_entry(con, active, record, mid) is not None for mid, record in records.items())
            building = [] if con is None else [dict(row) for row in con.execute(
                "SELECT id,model_key FROM generation WHERE state='building' ORDER BY id")]
            return {"active_generation": None if active is None else active["id"],
                    "model_key": None if active is None else active["model_key"],
                    "ready_memories": ready, "missing_memories": len(records.keys() - old_ids),
                    "stale_memories": len(old_ids) - ready, "building_generations": building}
