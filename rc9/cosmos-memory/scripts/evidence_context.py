"""A1-2 detached authorized source image, not a Context/CLI entry point.

Policy acceptance is caller-controlled. Hashes bind bytes, not identity or truth.
Only an explicitly supplied synthetic/authorized index is read; no defaults,
repinning, source fetching, database writes or automatic model selection.
"""
from collections import deque
from dataclasses import dataclass, fields, replace
import hashlib
import json
import math
import sqlite3

import evidence_adapter as ea
import review_policy as rp
from evidence import EvidenceAssessment, EvidenceDiagnostic
from recall_snapshot import (RecallCapture, CapturedRecallRecord, RecallEngine,
                       RecallInputError, RecallResult, rank_captured)
from vector_index import (VectorIndex, SourceSnapshot, IndexedChunk,
                          VectorIndexError, compose_memory_text)


class EvidenceSnapshotError(ValueError):
    def __init__(self, code):
        self.code = code
        super().__init__("Evidence snapshot rejected operation: " + code)


@dataclass(frozen=True)
class GraphLimits:
    max_nodes: int = 128
    max_edges: int = 512
    max_depth: int = 16


@dataclass(frozen=True)
class CaptureLimits:
    max_rows: int = 10000
    max_links: int = 50000
    max_characters: int = 10000000
    max_vector_chunks: int = 100000


@dataclass(frozen=True)
class SnapshotQuery:
    database: rp.DatabaseBinding
    diagnostic_scope: rp.ReviewScope
    claim_spec: rp.ClaimSpec
    as_of: str | None
    top_k: int = 20
    mode: str = "hybrid"
    include_draft: bool = False
    graph_limits: GraphLimits = GraphLimits()
    capture_limits: CaptureLimits = CaptureLimits()
    required_assurance: str = "caller_controlled"


@dataclass(frozen=True)
class ExternalSourceObservation:
    namespace: str
    memory_id: str
    row_version: str | None
    revision: str | None
    digest: str | None


@dataclass(frozen=True)
class SnapshotRow:
    id: str
    galaxy: str
    kind: str
    title: str
    content: str
    source: str
    status: str
    privacy: str
    tags: str
    created_at: str
    updated_at: str


@dataclass(frozen=True)
class EvidenceSnapshot:
    request: SnapshotQuery
    retrieval_scope: rp.ReviewScope
    rows: tuple[SnapshotRow, ...]
    links: tuple[ea.RawRelation, ...]
    versions: tuple[ea.MemoryVersion, ...]
    recall_capture: RecallCapture
    snapshot_id: str


@dataclass(frozen=True)
class GraphDiagnostic:
    seeds: tuple[str, ...]
    memory_ids: tuple[str, ...]
    links: tuple[ea.RawRelation, ...]
    complete: bool
    reason_codes: tuple[str, ...]


@dataclass(frozen=True)
class EvidenceItem:
    memory_id: str
    origin: str
    row_version: str
    source: str
    status: str
    galaxy: str
    privacy: str
    title: str
    text: str


@dataclass(frozen=True)
class SnapshotEvidenceResult:
    snapshot_id: str
    database: rp.DatabaseBinding
    retrieval_scope: rp.ReviewScope
    diagnostic_scope: rp.ReviewScope
    recall: RecallResult
    lexical_basis: str
    fts_status: str
    graph: GraphDiagnostic
    items: tuple[EvidenceItem, ...]
    acceptance: rp.ReviewAcceptanceResult
    assessment: EvidenceAssessment
    diagnostics: tuple[str, ...]
    snapshot_extent: str = "authorized_diagnostic_scope"


def _require(ok, code="INVALID_REQUEST"):
    if not ok:
        raise EvidenceSnapshotError(code)


def _snapshot_event(stage):
    """No-op synthetic observer; connections and paths are never passed out."""


def _plain(value):
    """Traverse only exact known immutable shapes; never invoke user hooks."""
    allowed = (GraphLimits, CaptureLimits, SnapshotQuery, SnapshotRow,
               rp.DatabaseBinding, rp.ReviewScope, rp.ClaimSpec, rp.ClaimDefinition,
               ea.RawRelation, ea.MemoryVersion, RecallCapture,
               CapturedRecallRecord, IndexedChunk)
    if type(value) in allowed:
        return {f.name: _plain(getattr(value, f.name)) for f in fields(value)}
    if type(value) is tuple:
        return [_plain(v) for v in value]
    if value is None or type(value) in (str, int, bool):
        return value
    if type(value) is float and math.isfinite(value):
        return value
    raise EvidenceSnapshotError("SNAPSHOT_INVALID")


def snapshot_digest(snapshot):
    try:
        _require(type(snapshot) is EvidenceSnapshot, "SNAPSHOT_INVALID")
        payload = {f.name: _plain(getattr(snapshot, f.name)) for f in fields(snapshot)
                   if f.name != "snapshot_id"}
        raw = json.dumps({"recipe": "cosmos-evidence-source-snapshot-v1", "payload": payload},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()
    except (TypeError, ValueError, UnicodeError, RecursionError) as exc:
        if isinstance(exc, EvidenceSnapshotError):
            raise
        raise EvidenceSnapshotError("SNAPSHOT_INVALID") from None


def _request(request, retrieval_scope):
    try:
        _require(type(request) is SnapshotQuery)
        rp._database(request.database)
        scope = rp._scope(request.diagnostic_scope)
        rs = rp._scope(retrieval_scope)
        rp._spec(request.claim_spec)
        rp._time(request.as_of)
        _require(request.diagnostic_scope == scope and retrieval_scope == rs)
        _require(rs.galaxies == scope.galaxies and rs.privacy == scope.privacy
                 and set(rs.statuses) <= set(scope.statuses))
        _require(type(request.top_k) is int and request.top_k > 0
                 and type(request.mode) is str and request.mode in ("lexical", "semantic", "hybrid")
                 and type(request.include_draft) is bool
                 and type(request.required_assurance) is str and bool(request.required_assurance.strip())
                 and "\x00" not in request.claim_spec.query)
        _require(type(request.graph_limits) is GraphLimits and type(request.capture_limits) is CaptureLimits)
        g = request.graph_limits
        _require(type(g.max_nodes) is int and g.max_nodes > 0
                 and type(g.max_edges) is int and g.max_edges >= 0
                 and type(g.max_depth) is int and g.max_depth >= 0)
        _require(all(type(getattr(request.capture_limits, f.name)) is int
                     and getattr(request.capture_limits, f.name) > 0 for f in fields(CaptureLimits)))
        _plain(request)
    except (rp.ReviewPolicyInputError, TypeError, AttributeError):
        raise EvidenceSnapshotError("INVALID_REQUEST") from None
    return request


def _scope_sql(scope, alias=""):
    prefix = alias + "." if alias else ""
    clauses, params = [], []
    for field in ("galaxy", "privacy", "status"):
        values = getattr(scope, {"galaxy": "galaxies", "status": "statuses"}.get(field, field))
        clauses.append(prefix + field + " IN (" + ",".join("?" for _ in values) + ")")
        params.extend(values)
    return " AND ".join(clauses), params


def _row_dict(row):
    return {key: getattr(row, key) for key in ea.MEMORY_FIELDS}


def capture_snapshot(index, request, *, adapter=None):
    """Read one authorized transaction, detach it, then release every DB handle."""
    _require(type(index) is VectorIndex)
    scope = rp.ReviewScope(index.scope.galaxies, index.scope.privacy, index.scope.statuses)
    request = _request(request, scope)
    con = None
    try:
        index._guard_paths()
        path, identity = ea._source(index.source_db)
        con = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA query_only=ON")
        con.execute("PRAGMA trusted_schema=OFF")
        con.execute("PRAGMA busy_timeout=1000")
        con.execute("BEGIN")
        ea._schema(con)
        where, params = _scope_sql(request.diagnostic_scope)
        rows = [dict(row) for row in con.execute("SELECT " + ",".join(ea.MEMORY_FIELDS)
            + " FROM memory WHERE " + where + " ORDER BY id LIMIT ?",
            (*params, request.capture_limits.max_rows + 1))]
        _require(len(rows) <= request.capture_limits.max_rows, "SNAPSHOT_LIMIT_EXCEEDED")
        _require(all(all(type(row[k]) is str for k in ea.MEMORY_FIELDS)
                     and bool(row["id"].strip()) for row in rows), "SOURCE_INVALID")
        _require(len({row["id"] for row in rows}) == len(rows), "SOURCE_INVALID")
        characters = sum(len(value) for row in rows for value in row.values())
        _require(characters <= request.capture_limits.max_characters, "SNAPSHOT_LIMIT_EXCEEDED")
        # Validate visible texts only. Hidden rows are neither counted nor parsed.
        texts = {row["id"]: compose_memory_text(row) for row in rows}
        _snapshot_event("rows_read")
        retrieval_rows = [row for row in rows if row["status"] in scope.statuses]
        records = {row["id"]: {"row": row, "text": texts[row["id"]],
                   "input_hash": hashlib.sha256(texts[row["id"]].encode("utf-8")).hexdigest()}
                   for row in retrieval_rows}
        raw_json = json.dumps(retrieval_rows, ensure_ascii=False, sort_keys=True,
                              separators=(",", ":"), allow_nan=False)
        source_hash = hashlib.sha256(raw_json.encode("utf-8")).hexdigest()
        source = SourceSnapshot(records, source_hash, con)
        recall_capture = RecallEngine(index, adapter).capture_snapshot(source, request.claim_spec.query,
            top_k=request.top_k, mode=request.mode, include_draft=request.include_draft, isolated_fts=True)
        _require(len(recall_capture.vector_chunks) <= request.capture_limits.max_vector_chunks,
                 "SNAPSHOT_LIMIT_EXCEEDED")
        _snapshot_event("recall_captured")
        left, lp = _scope_sql(request.diagnostic_scope, "a")
        right, rparams = _scope_sql(request.diagnostic_scope, "b")
        links = [dict(link) for link in con.execute(
            "SELECT l.from_id,l.to_id,l.relation,l.created_at FROM link AS l "
            "JOIN memory AS a ON a.id=l.from_id JOIN memory AS b ON b.id=l.to_id "
            "WHERE l.relation IN ('supersedes','contradicts') AND " + left + " AND " + right
            + " ORDER BY l.from_id,l.to_id,l.relation LIMIT ?",
            (*lp, *rparams, request.capture_limits.max_links + 1))]
        _require(len(links) <= request.capture_limits.max_links, "SNAPSHOT_LIMIT_EXCEEDED")
        _require(all(all(type(link[k]) is str for k in ea.LINK_FIELDS) for link in links), "SOURCE_INVALID")
        characters += sum(len(value) for link in links for value in link.values())
        _require(characters <= request.capture_limits.max_characters, "SNAPSHOT_LIMIT_EXCEEDED")
        versions = {row["id"]: ea.memory_source_version(request.database.namespace, row) for row in rows}
        raw_links = tuple(ea.RawRelation(link["from_id"], link["to_id"], link["relation"], link["created_at"],
            ea.relation_source_version(request.database.namespace, link,
                versions[link["from_id"]], versions[link["to_id"]])) for link in links)
        _snapshot_event("links_read")
        current = path.stat()
        _require((current.st_dev, current.st_ino) == identity, "SOURCE_CHANGED")
        image = EvidenceSnapshot(request, scope, tuple(SnapshotRow(**row) for row in rows), raw_links,
            tuple(ea.MemoryVersion(mid, ver) for mid, ver in sorted(versions.items())), recall_capture, "")
        image = replace(image, snapshot_id=snapshot_digest(image))
    except ea.EvidenceAdapterError as exc:
        raise EvidenceSnapshotError(exc.code if exc.code.startswith("SOURCE_") else "SOURCE_INVALID") from None
    except (sqlite3.Error, VectorIndexError, RecallInputError, ValueError, TypeError, OSError) as exc:
        if isinstance(exc, EvidenceSnapshotError):
            raise
        raise EvidenceSnapshotError("SOURCE_INVALID") from None
    finally:
        if con is not None:
            con.close()
    _snapshot_event("transaction_closed")
    return image


def _graph(snapshot, seeds):
    limits = snapshot.request.graph_limits
    included = set(seeds[:limits.max_nodes])
    queue = deque((mid, 0) for mid in seeds[:limits.max_nodes])
    selected, reasons = {}, set()
    if len(seeds) > limits.max_nodes:
        reasons.add("max_nodes")
    adjacency = {row.id: [] for row in snapshot.rows}
    for link in snapshot.links:
        adjacency[link.from_id].append(link)
        if link.to_id != link.from_id:
            adjacency[link.to_id].append(link)
    while queue:
        mid, depth = queue.popleft()
        for link in adjacency[mid]:
            key = (link.from_id, link.to_id, link.relation)
            if key in selected:
                continue
            other = link.to_id if mid == link.from_id else link.from_id
            if len(selected) >= limits.max_edges:
                reasons.add("max_edges")
                continue
            if other not in included:
                if depth >= limits.max_depth:
                    reasons.add("max_depth")
                    continue
                if len(included) >= limits.max_nodes:
                    reasons.add("max_nodes")
                    continue
                included.add(other)
                queue.append((other, depth + 1))
            selected[key] = link
    return GraphDiagnostic(seeds, tuple(sorted(included)), tuple(selected[k] for k in sorted(selected)),
                           not reasons, tuple(sorted(reasons | ({"graph_incomplete"} if reasons else set()))))


def _observed_bindings(snapshot, graph, observations):
    _require(type(observations) is tuple, "REVIEW_INPUT_INVALID")
    rows = {row.id: row for row in snapshot.rows if row.id in graph.memory_ids}
    versions = {v.memory_id: v.source_version for v in snapshot.versions}
    seen, diagnostics = {}, set()
    for observation in observations:
        _require(type(observation) is ExternalSourceObservation, "REVIEW_INPUT_INVALID")
        if (type(observation.namespace) is not str or type(observation.memory_id) is not str
                or observation.namespace != snapshot.request.database.namespace or observation.memory_id not in rows):
            continue
        _require(observation.memory_id not in seen, "REVIEW_INPUT_INVALID")
        try:
            rp._digest(observation.row_version, optional=True)
            rp._digest(observation.digest, optional=True)
            _require(observation.revision is None or (type(observation.revision) is str
                     and bool(observation.revision.strip())), "REVIEW_INPUT_INVALID")
        except rp.ReviewPolicyInputError:
            raise EvidenceSnapshotError("REVIEW_INPUT_INVALID") from None
        seen[observation.memory_id] = observation
    memories = []
    for mid, row in sorted(rows.items()):
        obs = seen.get(mid)
        revision, digest = None, None
        if obs is None or obs.row_version is None:
            diagnostics.add("external_observation_unknown")
        elif obs.row_version != versions[mid]:
            diagnostics.add("external_observation_version_mismatch")
        else:
            revision, digest = obs.revision, obs.digest
            if revision is None or digest is None:
                diagnostics.add("external_observation_unknown")
        memories.append(rp.MemoryBinding(snapshot.request.database.namespace, mid, row.galaxy,
            row.privacy, row.status, versions[mid], revision, digest))
    relations = tuple(rp.RelationBinding(snapshot.request.database.namespace, link.from_id,
        link.to_id, link.relation, versions[link.from_id], versions[link.to_id], link.link_version)
        for link in graph.links)
    return rp.BindingSnapshot(snapshot.request.database, tuple(memories), relations), tuple(sorted(diagnostics))


def _guard_assessment(assessment, reasons):
    if not reasons:
        return assessment
    return replace(assessment, state="Insufficient Evidence", missing_claims=assessment.required_claims,
        unassessed_claims=assessment.required_claims,
        claims=tuple(replace(claim, blocking_reasons=tuple(sorted(set(claim.blocking_reasons) | set(reasons))))
                     for claim in assessment.claims),
        reason_codes=tuple(sorted((set(assessment.reason_codes)
            - {"complete_verified_coverage", "partial_verified_coverage", "explicitly_outdated_only"})
            | set(reasons) | {"insufficient_verified_coverage"})),
        unresolved=assessment.unresolved + tuple(EvidenceDiagnostic(claim, (), reason)
            for claim in assessment.required_claims for reason in reasons))


def analyze_snapshot(snapshot, *, adapter=None, source_observations=(), envelope=None, policy=None, control=None):
    """Rank detached inputs and assess only an explicitly accepted review bundle."""
    _require(type(snapshot) is EvidenceSnapshot, "SNAPSHOT_INVALID")
    _require(snapshot_digest(snapshot) == snapshot.snapshot_id, "SNAPSHOT_INVALID")
    _request(snapshot.request, snapshot.retrieval_scope)
    recall = rank_captured(snapshot.recall_capture, adapter)
    _snapshot_event("ranked")
    graph = _graph(snapshot, tuple(hit.memory_id for hit in recall.hits))
    bindings, observation_diagnostics = _observed_bindings(snapshot, graph, source_observations)
    request = snapshot.request
    acceptance_request = rp.AcceptanceRequest(request.database, request.diagnostic_scope, request.claim_spec,
        graph.memory_ids, request.as_of, request.required_assurance)
    try:
        acceptance = rp.accept_reviews(acceptance_request, snapshot=bindings,
            envelope=envelope, policy=policy, control=control)
        selected = [row for row in snapshot.rows if row.id in graph.memory_ids]
        required = tuple(sorted(claim.claim_id for claim in request.claim_spec.claims))
        read_request = ea.EvidenceReadRequest(request.database.namespace, request.diagnostic_scope.galaxies,
            request.diagnostic_scope.privacy, request.diagnostic_scope.statuses, graph.memory_ids, required)
        projection = ea._project(read_request, [_row_dict(row) for row in selected],
            [{key: getattr(link, key) for key in ea.LINK_FIELDS} for link in graph.links],
            acceptance.accepted_reviews if acceptance.receipt.state == "Accepted" else None)
    except (rp.ReviewPolicyInputError, ea.EvidenceAdapterError, TypeError, AttributeError, ValueError):
        raise EvidenceSnapshotError("REVIEW_INPUT_INVALID") from None
    _snapshot_event("policy_checked")
    guards = (() if graph.complete else ("graph_incomplete",)) + (
        () if acceptance.receipt.state == "Accepted" else ("policy_unaccepted",))
    assessment = _guard_assessment(projection.assessment, guards)
    versions = {v.memory_id: v.source_version for v in snapshot.versions}
    seeds = set(graph.seeds)
    items = tuple(EvidenceItem(row.id, "retrieved" if row.id in seeds else "relation_derived",
        versions[row.id], row.source, row.status, row.galaxy, row.privacy, row.title, row.content) for row in selected)
    diagnostics = tuple(sorted(set(graph.reason_codes + observation_diagnostics
                        + acceptance.receipt.reason_codes + guards)))
    return SnapshotEvidenceResult(snapshot.snapshot_id, request.database, snapshot.retrieval_scope,
        request.diagnostic_scope, recall, snapshot.recall_capture.lexical_basis,
        snapshot.recall_capture.fts_status, graph, items, acceptance, assessment, diagnostics)


def inspect_evidence(index, request, *, adapter=None, source_observations=(), envelope=None, policy=None, control=None):
    image = capture_snapshot(index, request, adapter=adapter)
    return analyze_snapshot(image, adapter=adapter, source_observations=source_observations,
                            envelope=envelope, policy=policy, control=control)
