"""A1-2 detached snapshot ranking seam; production retrieval stays byte-identical.

This isolated internal API reuses the existing cosine, RRF and result builder.
It has no CLI/Context integration and performs no automatic model selection.
"""
from dataclasses import dataclass
import math
import sqlite3

import embeddings
from retrieval import (RecallEngine as _LegacyRecallEngine, RecallInputError,
                       RecallResult, InvalidVectorError, cosine_similarity,
                       _values, _current_text_matches, _lexical_ids)
from vector_index import (VectorIndex, IndexedChunk, embedding_identity,
                          IndexFormatError, IndexModelMismatchError,
                          IndexStaleError, IndexUnavailableError)


@dataclass(frozen=True)
class CapturedRecallRecord:
    """Detached row and embedding input, with no live connection or mapping."""

    memory_id: str
    row: tuple[tuple[str, str], ...]
    text: str
    input_hash: str


@dataclass(frozen=True)
class RecallCapture:
    """Internal A1-2 ranking inputs copied from one caller-owned read transaction.

    The caller must supply an authorized source snapshot. This value is neither
    an authorization token nor a persisted format. Inference happens only in
    rank_captured(), after the caller has released its source transaction.
    """

    query: str
    top_k: int
    requested_mode: str
    records: tuple[CapturedRecallRecord, ...]
    lexical_ids: tuple[str, ...]
    lexical_support: tuple[str, ...]
    vector_metadata: tuple[tuple[str, str | int | bool | None], ...]
    vector_chunks: tuple[IndexedChunk, ...]
    fallback_reason: str | None
    vector_status: str
    fts_status: str
    lexical_basis: str
    source_snapshot_hash: str


def _scoped_fts_status(snapshot, records):
    """Inspect only selected IDs; never inspect global FTS corpus statistics.

    A current row match cannot prove BM25 scope isolation: FTS5's average
    document length and document frequencies use the entire FTS table. The new
    isolated capture therefore uses the existing current-row scan regardless
    of this diagnostic. No FTS repairs or writes are attempted.
    """
    try:
        snapshot.connection.execute("SELECT title,content,tags FROM memory_fts WHERE 0")
        ordered_ids = sorted(records)
        if not ordered_ids:
            return "scope_unverifiable"
        found = {}
        for offset in range(0, len(ordered_ids), 500):
            batch = ordered_ids[offset:offset + 500]
            placeholders = ",".join("?" for _ in batch)
            for mid, title, content, tags in snapshot.connection.execute(
                f"SELECT id,title,content,tags FROM memory_fts WHERE id IN ({placeholders})", batch,
            ):
                found.setdefault(mid, []).append((title, content, tags))
        for mid in ordered_ids:
            stored = found.get(mid, ())
            row = records[mid]["row"]
            if (len(stored) != 1
                    or stored[0] != tuple(row[key] for key in ("title", "content", "tags"))):
                return "stale"
    except sqlite3.Error:
        return "unavailable"
    return "scope_unverifiable"


def _capture_records(records):
    result = []
    for mid in sorted(records):
        record = records[mid]
        row = record["row"]
        if (not isinstance(mid, str) or not mid
                or any(not isinstance(key, str) or not isinstance(value, str)
                       for key, value in row.items())
                or not isinstance(record["text"], str)
                or not isinstance(record["input_hash"], str)):
            raise RecallInputError("Snapshot records must contain immutable source text values")
        result.append(CapturedRecallRecord(
            mid, tuple(sorted(row.items())), record["text"], record["input_hash"],
        ))
    return tuple(result)


def _capture_vectors(vectors):
    metadata = tuple(sorted(vectors.metadata.items()))
    if any(not isinstance(key, str) or type(value) not in (str, int, bool, type(None))
           for key, value in metadata):
        raise IndexFormatError("The captured sidecar metadata is unsupported")
    chunks = tuple(IndexedChunk(
        chunk.memory_id, chunk.chunk_index, chunk.char_start, chunk.char_end,
        chunk.token_count, tuple(chunk.vector), chunk.input_hash, chunk.chunk_hash,
        chunk.generation_id, chunk.model_key, chunk.text, chunk.source,
        chunk.status, chunk.privacy, chunk.galaxy,
    ) for chunk in vectors.chunks)
    return metadata, chunks


class RecallEngine(_LegacyRecallEngine):
    """Opt-in detached capture; inherits unchanged legacy Recall behavior."""

    def capture_snapshot(self, snapshot, query, *, top_k=20, mode="hybrid",
                         include_draft=False, isolated_fts=False):
        """Capture ranking data in an already pinned, authorized transaction.

        The A1-2 coordinator can read diagnostic rows and links on the same
        connection before closing it. This method never calls adapter metadata
        or inference, never opens the source, and never retains its connection.
        The legacy recall() implementation and its ranking remain unchanged.
        """
        if not isinstance(query, str) or not query.strip() or "\x00" in query:
            raise RecallInputError("Recall requires a nonempty text query without NUL")
        if isinstance(top_k, bool) or not isinstance(top_k, int) or top_k <= 0:
            raise RecallInputError("top_k must be a positive integer")
        if not isinstance(mode, str) or mode not in ("lexical", "semantic", "hybrid"):
            raise RecallInputError("mode must be lexical, semantic or hybrid")
        if not isinstance(include_draft, bool):
            raise RecallInputError("include_draft must be a boolean")
        if not isinstance(isolated_fts, bool):
            raise RecallInputError("isolated_fts must be a boolean")
        if not snapshot.connection.in_transaction:
            raise RecallInputError("Capture requires an active source read transaction")
        query = query.strip()
        statuses = {"confirmed", "draft"} if include_draft else {"confirmed"}
        records = {mid: record for mid, record in snapshot.records.items()
                   if record["row"]["status"] in statuses}
        current_matches = _current_text_matches(query, records)
        if isolated_fts:
            fts_status = _scoped_fts_status(snapshot, records)
            ordered = sorted(sorted(records), key=lambda mid: records[mid]["row"]["updated_at"], reverse=True)
            lexical = [mid for mid in ordered if mid in current_matches]
            lexical_basis = "scoped_scan"
        else:
            fts_status = "not_assessed"
            lexical = _lexical_ids(snapshot, query, records, current_matches)
            lexical_basis = "legacy_fts_with_current_scan"
        metadata, chunks, reason, vector_status = (), (), None, "not_requested"
        if mode != "lexical" and records:
            if self.adapter is None:
                reason = "model_unavailable"
            else:
                try:
                    vectors = self.index.read_vectors(snapshot)
                    metadata, chunks = _capture_vectors(vectors)
                except IndexUnavailableError:
                    reason = "index_unavailable"
                except IndexStaleError:
                    reason = "index_stale"
                except IndexModelMismatchError:
                    reason = "model_mismatch"
                except IndexFormatError:
                    reason = "index_invalid"
            vector_status = reason or "ready"
        return RecallCapture(
            query, top_k, mode, _capture_records(records), tuple(lexical),
            tuple(sorted(current_matches)), metadata, chunks, reason,
            vector_status, fts_status, lexical_basis, snapshot.snapshot_hash,
        )


    def rank_capture(self, capture):
        """Finish a detached capture without rereading source or sidecar files."""
        return rank_captured(capture, self.adapter)



def rank_captured(capture, adapter=None):
    """Run the unchanged ranking arithmetic over detached A1-2 inputs.

    No source, FTS or sidecar read occurs here. An explicitly supplied embedding
    adapter may perform its own local model work; its identity is checked both
    before and after query inference against the captured generation.
    """
    if not isinstance(capture, RecallCapture):
        raise RecallInputError("Ranking requires an explicit RecallCapture")
    records = {item.memory_id: {"row": dict(item.row), "text": item.text,
                                "input_hash": item.input_hash} for item in capture.records}
    mode = capture.requested_mode
    if mode == "lexical" or not records:
        return RecallEngine._result(records, capture.lexical_ids, {}, capture.top_k,
                                    mode, mode, None, None)
    reason = capture.fallback_reason
    if reason is None and adapter is None:
        reason = "model_unavailable"
    if reason:
        return RecallEngine._result(records, capture.lexical_ids, {}, capture.top_k,
                                    mode, "lexical", reason, None)
    metadata = dict(capture.vector_metadata)
    try:
        recipe, key = embedding_identity(adapter)
        if key != metadata["model_key"]:
            return RecallEngine._result(records, capture.lexical_ids, {}, capture.top_k,
                                        mode, "lexical", "model_mismatch", None)
        query_vector = _values(adapter.embed_query(capture.query))
        if (len(query_vector) != recipe["dimensions"]
                or not math.isclose(math.hypot(*query_vector), 1.0, abs_tol=1e-4)):
            raise InvalidVectorError("The query adapter must return a unit vector of the indexed dimensions")
        if embedding_identity(adapter)[1] != key:
            return RecallEngine._result(records, capture.lexical_ids, {}, capture.top_k,
                                        mode, "lexical", "model_mismatch", None)
    except (embeddings.MissingModelError, embeddings.MissingDependencyError, embeddings.ModelLoadError):
        reason = "model_unavailable"
    except (InvalidVectorError, embeddings.InvalidEmbeddingError):
        reason = "invalid_query_vector"
    except Exception:
        reason = "embedding_failed"
    else:
        reason = None
    if reason:
        return RecallEngine._result(records, capture.lexical_ids, {}, capture.top_k,
                                    mode, "lexical", reason, None)
    best = {}
    for chunk in capture.vector_chunks:
        if chunk.memory_id not in records:
            continue
        score = cosine_similarity(query_vector, chunk.vector)
        old = best.get(chunk.memory_id)
        if old is None or (-score, chunk.chunk_index) < (-old[0], old[1].chunk_index):
            best[chunk.memory_id] = (score, chunk)
    return RecallEngine._result(records, capture.lexical_ids, best, capture.top_k,
                                mode, mode, None, metadata,
                                lexical_support=capture.lexical_support)


