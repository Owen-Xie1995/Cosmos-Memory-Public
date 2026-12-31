"""A1-0: explicit, read-only SQLite projection into the unchanged B0 contract.

External reviews are caller-authorized data, not authenticated identities. Raw
memory text, source strings, database status and link names never create review
authority. No default DB, repair, model, retrieval or Context integration.
"""
from dataclasses import dataclass
import hashlib
import json
from pathlib import Path
import sqlite3

from evidence import (EvidenceScope, EvidenceRecord, ClaimAnnotation, RelationAnnotation,
                      EvidenceAssessment, EvidenceInputError, assess_evidence)

MEMORY_FIELDS = ("id", "galaxy", "kind", "title", "content", "source", "status", "privacy",
                 "tags", "created_at", "updated_at")
LINK_FIELDS = ("from_id", "to_id", "relation", "created_at")
PRIVACY = ("public", "internal", "private")
STATUSES = ("draft", "confirmed", "deprecated")
RELATIONS = ("supports", "depends_on", "contradicts", "supersedes", "related")


class EvidenceAdapterError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__("Evidence adapter rejected operation: " + code)


@dataclass(frozen=True)
class EvidenceReadRequest:
    namespace: str
    galaxies: tuple[str, ...]
    privacy: tuple[str, ...]
    statuses: tuple[str, ...]
    memory_ids: tuple[str, ...]
    required_claims: tuple[str, ...]


@dataclass(frozen=True)
class MemoryReview:
    namespace: str
    memory_id: str
    source_version: str
    source_assessment: str = "unassessed"
    source_review_id: str = ""
    validity: str = "unassessed"
    validity_review_id: str = ""
    event_time: str | None = None
    claims: tuple[ClaimAnnotation, ...] = ()


@dataclass(frozen=True)
class RelationReview:
    namespace: str
    from_id: str
    to_id: str
    relation: str
    from_version: str
    to_version: str
    link_version: str
    claim_ids: tuple[str, ...]
    reviewed: bool = False
    review_id: str = ""


@dataclass(frozen=True)
class ReviewBundle:
    namespace: str
    galaxies: tuple[str, ...]
    privacy: tuple[str, ...]
    statuses: tuple[str, ...]
    required_claims: tuple[str, ...]
    memories: tuple[MemoryReview, ...] = ()
    relations: tuple[RelationReview, ...] = ()


@dataclass(frozen=True)
class MemoryVersion:
    memory_id: str
    source_version: str


@dataclass(frozen=True)
class RawRelation:
    from_id: str
    to_id: str
    relation: str
    created_at: str
    link_version: str


@dataclass(frozen=True)
class EvidenceProjection:
    scope: EvidenceScope
    statuses: tuple[str, ...]
    required_claims: tuple[str, ...]
    evidence: tuple[EvidenceRecord, ...]
    annotations: tuple[ClaimAnnotation, ...]
    relations: tuple[RelationAnnotation, ...]
    raw_relations: tuple[RawRelation, ...]
    versions: tuple[MemoryVersion, ...]
    projection_sha256: str
    assessment: EvidenceAssessment
    read_only: bool = True
    snapshot_extent: str = "selected_authorized_db_projection"
    namespace_binding: str = "caller_supplied_logical_namespace"


def _require(condition, code):
    if not condition:
        raise EvidenceAdapterError(code)


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _ids(value, *, empty=False):
    return (isinstance(value, tuple) and (empty or bool(value)) and all(_text(v) for v in value)
            and len(set(value)) == len(value))


def _hash(value):
    raw = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def memory_source_version(namespace, row):
    """Pure full-row content binding, not proof of physical DB or reviewer identity."""
    try:
        _require(_text(namespace) and all(isinstance(row[k], str) for k in MEMORY_FIELDS), "INVALID_REQUEST")
        return _hash({"recipe": "cosmos-evidence-row-v1", "namespace": namespace,
                      "row": {k: row[k] for k in MEMORY_FIELDS}})
    except (KeyError, TypeError, ValueError) as exc:
        if isinstance(exc, EvidenceAdapterError):
            raise
        raise EvidenceAdapterError("INVALID_REQUEST") from None


def relation_source_version(namespace, link, from_version, to_version):
    try:
        _require(_text(namespace) and all(isinstance(link[k], str) for k in LINK_FIELDS)
                 and _text(from_version) and _text(to_version), "INVALID_REQUEST")
        return _hash({"recipe": "cosmos-evidence-link-v1", "namespace": namespace,
                      "link": {k: link[k] for k in LINK_FIELDS},
                      "from_version": from_version, "to_version": to_version})
    except (KeyError, TypeError, ValueError) as exc:
        if isinstance(exc, EvidenceAdapterError):
            raise
        raise EvidenceAdapterError("INVALID_REQUEST") from None


def _request(request):
    _require(isinstance(request, EvidenceReadRequest) and _text(request.namespace), "INVALID_REQUEST")
    _require(all(_ids(v) for v in (request.galaxies, request.privacy, request.statuses, request.required_claims))
             and _ids(request.memory_ids, empty=True), "INVALID_REQUEST")
    _require(all(p in PRIVACY for p in request.privacy) and all(s in STATUSES for s in request.statuses), "INVALID_REQUEST")
    return EvidenceReadRequest(request.namespace, tuple(sorted(request.galaxies)), tuple(sorted(request.privacy)),
        tuple(sorted(request.statuses)), tuple(sorted(request.memory_ids)), tuple(sorted(request.required_claims)))


def _bundle_scope(bundle, request):
    if bundle is None:
        return
    _require(isinstance(bundle, ReviewBundle), "REVIEW_REJECTED")
    _require(all(_ids(getattr(bundle, k)) for k in ("galaxies", "privacy", "statuses", "required_claims"))
             and bundle.namespace == request.namespace, "REVIEW_REJECTED")
    _require(all(tuple(sorted(getattr(bundle, k))) == getattr(request, k) for k in
                 ("galaxies", "privacy", "statuses", "required_claims")), "REVIEW_REJECTED")
    _require(isinstance(bundle.memories, tuple) and isinstance(bundle.relations, tuple), "REVIEW_REJECTED")


def _source(path):
    _require(isinstance(path, (str, Path)) and bool(str(path)), "INVALID_REQUEST")
    path = Path(path)
    _require(path.is_absolute(), "INVALID_REQUEST")
    try:
        _require(not path.is_symlink(), "SOURCE_UNSUPPORTED")
        path = path.resolve(strict=True)
        _require(path.is_file(), "SOURCE_UNAVAILABLE")
        companions = [Path(str(path) + suffix) for suffix in ("-journal", "-wal", "-shm")]
        _require(not any(p.exists() or p.is_symlink() for p in companions), "SOURCE_UNSUPPORTED")
        identity = path.stat()
        with path.open("rb") as stream:
            header = stream.read(100)
        _require(header[:16] == b"SQLite format 3\x00", "SOURCE_INVALID")
        _require(header[18:20] == b"\x01\x01", "SOURCE_UNSUPPORTED")
        return path, (identity.st_dev, identity.st_ino)
    except EvidenceAdapterError:
        raise
    except (OSError, ValueError):
        raise EvidenceAdapterError("SOURCE_UNAVAILABLE") from None


def _schema(con):
    for table, fields in (("memory", MEMORY_FIELDS), ("link", LINK_FIELDS)):
        entry = con.execute("SELECT type,sql FROM sqlite_master WHERE name=?", (table,)).fetchone()
        _require(entry is not None and entry["type"] == "table" and
                 isinstance(entry["sql"], str) and "VIRTUAL" not in entry["sql"].upper(), "SOURCE_INVALID")
        info = list(con.execute('PRAGMA table_info("' + table + '")'))
        names = tuple(row["name"] for row in info)
        _require(set(names) == set(fields), "SOURCE_INVALID")
        expected_pk = ((1, "id"),) if table == "memory" else ((1, "from_id"), (2, "to_id"), (3, "relation"))
        _require(tuple(sorted((r["pk"], r["name"]) for r in info if r["pk"])) == expected_pk, "SOURCE_INVALID")


def _snapshot_event(stage):
    """No-op seam for synthetic interruption tests; never exposes a connection."""


def _project(request, rows, links, reviews):
    versions = {row["id"]: memory_source_version(request.namespace, row) for row in rows}
    selected = {row["id"]: row for row in rows}
    raw = tuple(RawRelation(link["from_id"], link["to_id"], link["relation"], link["created_at"],
                relation_source_version(request.namespace, link, versions[link["from_id"]], versions[link["to_id"]])) for link in links)
    raw_by_key = {(r.from_id, r.to_id, r.relation): r for r in raw}
    memory_reviews, relation_reviews = {}, {}
    if reviews is not None:
        for review in reviews.memories:
            _require(isinstance(review, MemoryReview), "REVIEW_REJECTED")
            if (review.namespace != request.namespace or not isinstance(review.memory_id, str)
                    or review.memory_id not in selected):
                continue
            _require(review.memory_id not in memory_reviews and review.source_version == versions[review.memory_id], "REVIEW_REJECTED")
            _require(review.source_assessment in ("verified", "unassessed", "unavailable")
                     and review.validity in ("current", "expired", "unassessed")
                     and isinstance(review.source_review_id, str) and isinstance(review.validity_review_id, str)
                     and (review.event_time is None or isinstance(review.event_time, str))
                     and isinstance(review.claims, tuple), "REVIEW_REJECTED")
            seen_claims = set()
            for claim in review.claims:
                _require(isinstance(claim, ClaimAnnotation) and claim.namespace == request.namespace
                         and claim.memory_id == review.memory_id and isinstance(claim.claim_id, str)
                         and claim.claim_id in request.required_claims and claim.claim_id not in seen_claims,
                         "REVIEW_REJECTED")
                seen_claims.add(claim.claim_id)
            memory_reviews[review.memory_id] = review
        for review in reviews.relations:
            _require(isinstance(review, RelationReview), "REVIEW_REJECTED")
            if (review.namespace != request.namespace or not isinstance(review.from_id, str) or not isinstance(review.to_id, str)
                    or review.from_id not in selected or review.to_id not in selected):
                continue
            _require(isinstance(review.relation, str), "REVIEW_REJECTED")
            key = (review.from_id, review.to_id, review.relation)
            _require(key in raw_by_key and key not in relation_reviews and review.relation in ("supersedes", "contradicts"), "REVIEW_REJECTED")
            _require(review.from_version == versions[review.from_id] and review.to_version == versions[review.to_id]
                     and review.link_version == raw_by_key[key].link_version, "REVIEW_REJECTED")
            _require(_ids(review.claim_ids) and set(review.claim_ids) <= set(request.required_claims)
                     and isinstance(review.reviewed, bool) and isinstance(review.review_id, str), "REVIEW_REJECTED")
            relation_reviews[key] = review
    records, annotations, relations = [], [], []
    for mid, row in sorted(selected.items()):
        review = memory_reviews.get(mid)
        options = {} if review is None else {k: getattr(review, k) for k in
                   ("source_assessment", "source_review_id", "validity", "validity_review_id", "event_time")}
        records.append(EvidenceRecord(mid, request.namespace, row["galaxy"], row["privacy"], row["status"], row["source"],
                                      text=row["content"], updated_at=row["updated_at"], **options))
        if review is not None:
            annotations.extend(review.claims)
    for link in raw:
        if link.relation not in ("supersedes", "contradicts"):
            continue
        review = relation_reviews.get((link.from_id, link.to_id, link.relation))
        checked = review is not None and review.reviewed and _text(review.review_id)
        relations.append(RelationAnnotation(request.namespace, link.from_id, link.to_id, link.relation,
            tuple(sorted(review.claim_ids)) if checked else request.required_claims,
            reviewed=bool(checked), review_id=review.review_id if review is not None else ""))
    scope = EvidenceScope(request.namespace, request.galaxies, request.privacy)
    records, annotations, relations = tuple(records), tuple(sorted(annotations, key=lambda a: (a.memory_id, a.claim_id))), tuple(relations)
    try:
        assessment = assess_evidence(scope=scope, required_claims=request.required_claims,
                                     evidence=records, annotations=annotations, relations=relations)
    except EvidenceInputError:
        raise EvidenceAdapterError("REVIEW_REJECTED") from None
    digest = _hash({"recipe": "cosmos-evidence-projection-v1", "namespace": request.namespace,
                   "galaxies": request.galaxies, "privacy": request.privacy, "statuses": request.statuses,
                   "required_claims": request.required_claims, "rows": rows, "links": links})
    return EvidenceProjection(scope, request.statuses, request.required_claims, records, annotations, relations,
        raw, tuple(MemoryVersion(mid, version) for mid, version in sorted(versions.items())), digest, assessment)


def read_evidence_snapshot(source_db, request, reviews=None):
    """Read only the explicit authorized ID intersection, then apply external reviews."""
    request = _request(request)
    _bundle_scope(reviews, request)
    path, identity = _source(source_db)
    con = None
    try:
        con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA query_only=ON")
        con.execute("PRAGMA busy_timeout=1000")
        con.execute("PRAGMA trusted_schema=OFF")
        con.execute("BEGIN")
        _schema(con)
        clauses, parameters = [], []
        for field, values in (("galaxy", request.galaxies), ("privacy", request.privacy),
                              ("status", request.statuses), ("id", request.memory_ids)):
            clauses.append(field + " IN (" + ",".join("?" for _ in values) + ")" if values else "0")
            parameters.extend(values)
        rows = [dict(row) for row in con.execute("SELECT " + ",".join(MEMORY_FIELDS)
                 + " FROM memory WHERE " + " AND ".join(clauses) + " ORDER BY id", parameters)]
        _require(all(all(isinstance(row[k], str) for k in MEMORY_FIELDS) and _text(row["id"]) for row in rows), "SOURCE_INVALID")
        ids = tuple(row["id"] for row in rows)
        _require(len(ids) == len(set(ids)), "SOURCE_INVALID")
        _snapshot_event("rows_read")
        # Both endpoints must be in the already authorized, selected snapshot.
        if ids:
            placeholders = ",".join("?" for _ in ids)
            links = [dict(row) for row in con.execute("SELECT " + ",".join(LINK_FIELDS)
                     + " FROM link WHERE from_id IN (" + placeholders + ") AND to_id IN (" + placeholders
                     + ") ORDER BY from_id,to_id,relation", (*ids, *ids))]
        else:
            links = []
        _require(all(all(isinstance(link[k], str) for k in LINK_FIELDS) and link["relation"] in RELATIONS for link in links), "SOURCE_INVALID")
        _require(len(links) == len({(r["from_id"], r["to_id"], r["relation"]) for r in links}), "SOURCE_INVALID")
        _snapshot_event("links_read")
        result = _project(request, rows, links, reviews)
        now = path.stat()
        _require(not path.is_symlink() and (now.st_dev, now.st_ino) == identity, "SOURCE_CHANGED")
        _snapshot_event("projection_ready")
        return result
    except EvidenceAdapterError:
        raise
    except (sqlite3.Error, OSError, ValueError, TypeError, KeyError):
        raise EvidenceAdapterError("SOURCE_INVALID") from None
    finally:
        if con is not None:
            con.close()
