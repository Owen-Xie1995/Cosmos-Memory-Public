"""Read-only exact cosine and lexical/RRF recall over an explicit v0.2 scope.

No model is selected, loaded or downloaded by this module. Pass a local adapter
explicitly; unavailable vectors degrade to sourced lexical recall with a reason.
Legacy cosmos.py search/context behavior and the source format stay unchanged.
"""

from dataclasses import dataclass
import json
import math
from numbers import Real
import re
import sqlite3

import embeddings
from vector_index import (
    IndexFormatError, IndexModelMismatchError, IndexStaleError,
    IndexUnavailableError, VectorIndex, embedding_identity,
)


RRF_K = 60


class RecallError(RuntimeError):
    pass


class RecallInputError(ValueError):
    pass


class InvalidVectorError(RecallError):
    pass


@dataclass(frozen=True)
class RecallHit:
    memory_id: str
    title: str
    text: str
    source: str
    galaxy: str
    status: str
    privacy: str
    score: float
    cosine_score: float | None
    semantic_rank: int | None
    lexical_rank: int | None
    chunk_index: int | None
    char_start: int | None
    char_end: int | None
    model_key: str | None
    generation_id: int | None


@dataclass(frozen=True)
class RecallResult:
    hits: tuple[RecallHit, ...]
    requested_mode: str
    mode: str
    fallback_reason: str | None
    score_kind: str
    model_key: str | None
    generation_id: int | None


def _values(vector):
    try:
        if hasattr(vector, "tolist"):
            vector = vector.tolist()
        if isinstance(vector, (str, bytes, dict)):
            raise ValueError()
        values = tuple(vector)
        if not values or any(isinstance(v, bool) or not isinstance(v, Real) for v in values):
            raise ValueError()
        values = tuple(float(v) for v in values)
        if not all(math.isfinite(v) for v in values) or not any(values):
            raise ValueError()
        return values
    except Exception:
        raise InvalidVectorError("Cosine requires nonzero, finite numeric vectors") from None


def _unit(values):
    # Scaling first preserves very large and subnormal finite input values.
    scale = max(abs(v) for v in values)
    scaled = tuple(v / scale for v in values)
    norm = math.hypot(*scaled)
    return tuple(v / norm for v in scaled)


def cosine_similarity(one, two):
    """Cosine in the original dimensions, with stable scaling and no 3D projection."""
    one, two = _values(one), _values(two)
    if len(one) != len(two):
        raise InvalidVectorError("Cosine vectors must have equal dimensions")
    score = math.fsum(a * b for a, b in zip(_unit(one), _unit(two)))
    return max(-1.0, min(1.0, score))


def _tags_text(raw):
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return " ".join(str(t) for t in parsed)
        except ValueError:
            pass
    return str(raw or "")


def _current_text_matches(query, records):
    """Strong lexical evidence from current scoped rows, independent of FTS.

    Use the same Unicode whole-query/all-token scan as the existing fallback.
    A partial OR hit alone is useful for lexical recall, but is not corroboration
    of the complete query. Source labels are text, never paths to open.
    """
    folded_query = query.casefold()
    tokens = [token.casefold() for token in re.findall(r"\w+", query, flags=re.UNICODE)]
    matches = set()
    for mid, record in records.items():
        row = record["row"]
        haystack = " ".join((row["title"], row["content"], row["source"], _tags_text(row["tags"]))).casefold()
        if folded_query in haystack or (tokens and all(token in haystack for token in tokens)):
            matches.add(mid)
    return matches


def _lexical_ids(snapshot, query, records, current_matches=None):
    """Current whole-query/all-token matches first, then weaker FTS OR hits.

    Preserve BM25 order within each tier. Strong rows absent from FTS (missing or
    stale entries) still precede weak OR hits, ordered by recency then ID. Neither
    an unavailable nor stale FTS table requires a write or source repair.
    """
    tokens = re.findall(r"\w+", query, flags=re.UNICODE)
    found, seen = [], set()
    if tokens and records:
        filters, params = [], []
        for field in ("galaxy", "privacy", "status"):
            values = sorted({record["row"][field] for record in records.values()})
            filters.append("m." + field + " IN (" + ",".join("?" for _ in values) + ")")
            params.extend(values)
        expression = " OR ".join('"' + token.replace('"', '""') + '"' for token in tokens)
        try:
            cursor = snapshot.connection.execute(
                "SELECT m.id FROM memory_fts JOIN memory AS m ON m.id=memory_fts.id "
                "AND memory_fts.title=m.title AND memory_fts.content=m.content AND memory_fts.tags=m.tags "
                "WHERE memory_fts MATCH ? AND " + " AND ".join(filters)
                + " ORDER BY bm25(memory_fts),m.updated_at DESC,m.id", (expression, *params),
            )
            for row in cursor:
                mid = row[0]
                if mid in records and mid not in seen:
                    found.append(mid)
                    seen.add(mid)
        except sqlite3.OperationalError:
            # Missing/broken FTS: scan the same authorized current source rows.
            found, seen = [], set()
    if current_matches is None:
        current_matches = _current_text_matches(query, records)
    strong = [mid for mid in found if mid in current_matches]
    weak = [mid for mid in found if mid not in current_matches]
    ordered = sorted(sorted(records), key=lambda mid: records[mid]["row"]["updated_at"], reverse=True)
    for mid in ordered:
        if mid not in seen and mid in current_matches:
            strong.append(mid)
    return strong + weak


class RecallEngine:
    """Recall within an explicit index scope; confirmed only unless draft is opted in.

    Exact scans intentionally have no hidden candidate cap. Chunk maxima avoid
    rewarding long memories merely for having more chunks. Hybrid scores use
    reciprocal rank fusion with a current-text evidence gate, not a sum of
    incomparable BM25/cosine values. Partial OR hits remain available in lexical
    mode but cannot supply a second hybrid vote just for sharing a generic term.
    """

    def __init__(self, index: VectorIndex, adapter=None):
        if not isinstance(index, VectorIndex):
            raise RecallInputError("Recall requires an explicit VectorIndex and scope")
        self.index = index
        self.adapter = adapter

    def recall(self, query, *, top_k=20, mode="hybrid", include_draft=False):
        if not isinstance(query, str) or not query.strip() or "\x00" in query:
            raise RecallInputError("Recall requires a nonempty text query without NUL")
        if isinstance(top_k, bool) or not isinstance(top_k, int) or top_k <= 0:
            raise RecallInputError("top_k must be a positive integer")
        if not isinstance(mode, str) or mode not in ("lexical", "semantic", "hybrid"):
            raise RecallInputError("mode must be lexical, semantic or hybrid")
        if not isinstance(include_draft, bool):
            raise RecallInputError("include_draft must be a boolean")
        query = query.strip()
        with self.index.source_snapshot() as snapshot:
            statuses = {"confirmed", "draft"} if include_draft else {"confirmed"}
            records = {mid: record for mid, record in snapshot.records.items()
                       if record["row"]["status"] in statuses}
            current_matches = _current_text_matches(query, records)
            lexical = _lexical_ids(snapshot, query, records, current_matches)
            if mode == "lexical" or not records:
                return self._result(records, lexical, {}, top_k, mode, mode, None, None)
            if self.adapter is None:
                return self._result(records, lexical, {}, top_k, mode, "lexical", "model_unavailable", None)
            try:
                vectors = self.index.read_vectors(snapshot)
            except IndexUnavailableError:
                reason = "index_unavailable"
            except IndexStaleError:
                reason = "index_stale"
            except IndexModelMismatchError:
                reason = "model_mismatch"
            except IndexFormatError:
                reason = "index_invalid"
            else:
                reason = None
            if reason:
                return self._result(records, lexical, {}, top_k, mode, "lexical", reason, None)
            try:
                recipe, key = embedding_identity(self.adapter)
                if key != vectors.metadata["model_key"]:
                    return self._result(records, lexical, {}, top_k, mode, "lexical", "model_mismatch", None)
                query_vector = _values(self.adapter.embed_query(query))
                if (len(query_vector) != recipe["dimensions"]
                        or not math.isclose(math.hypot(*query_vector), 1.0, abs_tol=1e-4)):
                    raise InvalidVectorError("The query adapter must return a unit vector of the indexed dimensions")
                if embedding_identity(self.adapter)[1] != key:
                    return self._result(records, lexical, {}, top_k, mode, "lexical", "model_mismatch", None)
            except (embeddings.MissingModelError, embeddings.MissingDependencyError, embeddings.ModelLoadError):
                reason = "model_unavailable"
            except (InvalidVectorError, embeddings.InvalidEmbeddingError):
                reason = "invalid_query_vector"
            except Exception:
                # Never return provider exception strings, prompts or local paths.
                reason = "embedding_failed"
            else:
                reason = None
            if reason:
                return self._result(records, lexical, {}, top_k, mode, "lexical", reason, None)
            best = {}
            for chunk in vectors.chunks:
                if chunk.memory_id not in records:
                    continue
                score = cosine_similarity(query_vector, chunk.vector)
                old = best.get(chunk.memory_id)
                if old is None or (-score, chunk.chunk_index) < (-old[0], old[1].chunk_index):
                    best[chunk.memory_id] = (score, chunk)
            return self._result(records, lexical, best, top_k, mode, mode, None, vectors.metadata,
                                lexical_support=current_matches)

    @staticmethod
    def _result(records, lexical, best, top_k, requested, mode, reason, metadata, *, lexical_support=()):
        lexical_ranks = {mid: rank for rank, mid in enumerate(lexical, 1)}
        semantic = sorted(best, key=lambda mid: (-best[mid][0], mid))
        semantic_ranks = {mid: rank for rank, mid in enumerate(semantic, 1)}
        if mode == "lexical":
            scores = {mid: 1.0 / (RRF_K + rank) for mid, rank in lexical_ranks.items()}
        elif mode == "semantic":
            scores = {mid: best[mid][0] for mid in semantic}
        else:
            # A full-query/all-token current-text match corroborates lexical
            # evidence. A weak OR hit retains its diagnostic lexical_rank but
            # contributes zero: two weak ranks must not swamp semantic-only hits.
            scores = {mid: (1.0 / (RRF_K + semantic_ranks[mid]) if mid in semantic_ranks else 0.0)
                      + (1.0 / (RRF_K + lexical_ranks[mid]) if mid in lexical_support else 0.0)
                      for mid in set(semantic) | set(lexical)}
        # Preserve lexical order for its single-channel reciprocal-rank score.
        selected = sorted(scores, key=lambda mid: (-scores[mid], mid))[:top_k]
        hits = []
        for mid in selected:
            row = records[mid]["row"]
            semantic_hit = best.get(mid) if mode != "lexical" else None
            chunk = None if semantic_hit is None else semantic_hit[1]
            hits.append(RecallHit(
                memory_id=mid, title=row["title"], text=row["content"] if chunk is None else chunk.text,
                source=row["source"], galaxy=row["galaxy"], status=row["status"], privacy=row["privacy"],
                score=scores[mid], cosine_score=None if chunk is None else semantic_hit[0],
                semantic_rank=semantic_ranks.get(mid) if chunk is not None else None,
                lexical_rank=lexical_ranks.get(mid), chunk_index=None if chunk is None else chunk.chunk_index,
                char_start=None if chunk is None else chunk.char_start,
                char_end=None if chunk is None else chunk.char_end,
                model_key=None if chunk is None else chunk.model_key,
                generation_id=None if chunk is None else chunk.generation_id,
            ))
        return RecallResult(tuple(hits), requested, mode, reason, "cosine" if mode == "semantic" else "rrf",
                            None if metadata is None else metadata["model_key"],
                            None if metadata is None else metadata["generation_id"])
