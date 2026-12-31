"""B0: deterministic assessment of explicit caller-reviewed annotations.

No I/O, natural-language inference, retrieval integration, confidence score or
database mutation. Inputs must already be authorized by the caller. Text is
opaque data and is never parsed for instructions or verification metadata.
"""
from dataclasses import dataclass


class EvidenceInputError(ValueError):
    """Malformed visible contract input; messages never echo supplied data."""


@dataclass(frozen=True)
class EvidenceScope:
    namespace: str
    galaxies: tuple[str, ...]
    privacy: tuple[str, ...] = ("public",)


@dataclass(frozen=True)
class EvidenceRecord:
    memory_id: str
    namespace: str
    galaxy: str
    privacy: str
    status: str
    source: str
    source_assessment: str = "unassessed"
    source_review_id: str = ""
    validity: str = "unassessed"
    validity_review_id: str = ""
    text: str = ""
    event_time: str | None = None
    updated_at: str | None = None
    cosine_score: float | None = None


@dataclass(frozen=True)
class ClaimAnnotation:
    namespace: str
    memory_id: str
    claim_id: str
    assessment: str = "unassessed"
    reviewed: bool = False
    review_id: str = ""


@dataclass(frozen=True)
class RelationAnnotation:
    namespace: str
    from_id: str
    to_id: str
    relation: str
    claim_ids: tuple[str, ...]
    reviewed: bool = False
    review_id: str = ""


@dataclass(frozen=True)
class EvidenceDiagnostic:
    claim_id: str
    evidence_ids: tuple[str, ...]
    code: str


@dataclass(frozen=True)
class EvidenceCitation:
    evidence_id: str
    namespace: str
    source: str
    status: str
    galaxy: str
    privacy: str
    source_assessment: str
    validity: str
    event_time: str | None
    review_ids: tuple[str, ...]
    roles: tuple[str, ...]


@dataclass(frozen=True)
class ClaimAssessment:
    claim_id: str
    support_ids: tuple[str, ...]
    outdated_ids: tuple[str, ...]
    unassessed_ids: tuple[str, ...]
    does_not_support_ids: tuple[str, ...]
    conflict_pairs: tuple[tuple[str, str], ...]
    blocking_reasons: tuple[str, ...]


@dataclass(frozen=True)
class EvidenceAssessment:
    state: str
    scope: EvidenceScope
    required_claims: tuple[str, ...]
    claims: tuple[ClaimAssessment, ...]
    missing_claims: tuple[str, ...]
    unassessed_claims: tuple[str, ...]
    evidence: tuple[EvidenceCitation, ...]
    reason_codes: tuple[str, ...]
    unresolved: tuple[EvidenceDiagnostic, ...]
    basis: str = "explicit_caller_annotations_v1"
    assessment_extent: str = "provided_authorized_projection"


def _require(condition):
    if not condition:
        raise EvidenceInputError("Invalid evidence contract input")


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _ids(value):
    return (isinstance(value, tuple) and bool(value) and all(_text(x) for x in value)
            and len(set(value)) == len(value))


def _reviewed(annotation):
    return annotation is not None and annotation.reviewed is True and _text(annotation.review_id)


def _source_ok(record):
    return record.source_assessment == "verified" and _text(record.source) and _text(record.source_review_id)


def _validity(record):
    return record.validity if _text(record.validity_review_id) else "unassessed"


def _prepare(scope, required_claims, evidence, annotations, relations):
    _require(isinstance(scope, EvidenceScope) and _text(scope.namespace)
             and _ids(scope.galaxies) and _ids(scope.privacy)
             and all(x in ("public", "internal", "private") for x in scope.privacy))
    _require(_ids(required_claims))
    _require(all(isinstance(x, tuple) for x in (evidence, annotations, relations)))
    records = {}
    for record in evidence:
        _require(isinstance(record, EvidenceRecord))
        # Scope before payload validation, including before duplicate-ID checks.
        if (record.namespace != scope.namespace or record.galaxy not in scope.galaxies
                or record.privacy not in scope.privacy):
            continue
        _require(_text(record.memory_id) and record.memory_id not in records)
        _require(record.status in ("draft", "confirmed", "deprecated")
                 and record.source_assessment in ("verified", "unassessed", "unavailable")
                 and record.validity in ("current", "expired", "unassessed"))
        _require(all(isinstance(getattr(record, name), str) for name in
                     ("source", "source_review_id", "validity_review_id", "text")))
        _require(all(value is None or isinstance(value, str) for value in (record.event_time, record.updated_at)))
        _require(record.cosine_score is None or (isinstance(record.cosine_score, (int, float))
                                                and not isinstance(record.cosine_score, bool)))
        records[record.memory_id] = record
    claims = tuple(sorted(required_claims))
    ann = {}
    for annotation in annotations:
        _require(isinstance(annotation, ClaimAnnotation))
        if (annotation.namespace != scope.namespace or not isinstance(annotation.memory_id, str)
                or annotation.memory_id not in records):
            continue
        _require(_text(annotation.claim_id))
        if annotation.claim_id not in claims:
            continue
        key = (annotation.memory_id, annotation.claim_id)
        _require(key not in ann and annotation.assessment in ("supports", "does_not_support", "unassessed")
                 and isinstance(annotation.reviewed, bool) and isinstance(annotation.review_id, str))
        ann[key] = annotation
    visible_relations, seen = [], set()
    for relation in relations:
        _require(isinstance(relation, RelationAnnotation))
        if (relation.namespace != scope.namespace or not isinstance(relation.from_id, str)
                or not isinstance(relation.to_id, str) or relation.from_id not in records or relation.to_id not in records):
            continue
        _require(_ids(relation.claim_ids))
        if not any(c in claims for c in relation.claim_ids):
            continue
        _require(relation.relation in ("supersedes", "contradicts") and isinstance(relation.reviewed, bool)
                 and isinstance(relation.review_id, str))
        for claim in relation.claim_ids:
            if claim in claims:
                key = (relation.from_id, relation.to_id, relation.relation, claim)
                _require(key not in seen)
                seen.add(key)
        visible_relations.append(relation)
    normalized_scope = EvidenceScope(scope.namespace, tuple(sorted(scope.galaxies)), tuple(sorted(scope.privacy)))
    return normalized_scope, claims, records, ann, visible_relations


def _components(edges):
    neighbors = {}
    for new, old in edges:
        neighbors.setdefault(new, set()).add(old)
        neighbors.setdefault(old, set()).add(new)
    remaining = set(neighbors)
    while remaining:
        todo, component = [min(remaining)], set()
        while todo:
            node = todo.pop()
            if node not in component:
                component.add(node)
                todo.extend(neighbors[node] - component)
        remaining -= component
        yield component


def _graph_issue(component, edges):
    outgoing = {n: set() for n in component}
    incoming = {n: 0 for n in component}
    for new, old in edges:
        if new in component:
            outgoing[new].add(old)
    for neighbors in outgoing.values():
        for node in neighbors:
            incoming[node] += 1
    heads = {n for n, count in incoming.items() if count == 0}
    queue, visited = list(heads), 0
    while queue:
        new = queue.pop()
        visited += 1
        for old in outgoing[new]:
            incoming[old] -= 1
            if incoming[old] == 0:
                queue.append(old)
    if visited != len(component):
        return "supersedes_cycle"
    return "supersedes_multihead" if len(heads) != 1 else None


def assess_evidence(*, scope, required_claims, evidence, annotations=(), relations=()):
    """Assess reviewed structured evidence in the supplied authorized projection.

    A caller-provided annotation is the trust boundary, not an inferred truth.
    Missing reviews never count as support; scores and raw text are ignored.
    """
    scope, claims, records, ann, relations = _prepare(scope, required_claims, evidence, annotations, relations)
    reasons, diagnostics = set(), set()
    roles = {mid: set() for mid in records}
    reviews = {mid: set() for mid in records}
    blocking = {claim: set() for claim in claims}
    bad_nodes = {claim: set() for claim in claims}
    superseded = {claim: set() for claim in claims}
    contradictions = {claim: set() for claim in claims}

    def note(claim, ids, code, *, block=False):
        ids = tuple(sorted(set(ids)))
        reasons.add(code)
        diagnostics.add((claim, ids, code))
        if block:
            blocking[claim].add(code)

    def supports(mid, claim):
        annotation = ann.get((mid, claim))
        return _reviewed(annotation) and annotation.assessment == "supports"

    for claim in claims:
        edges = set()
        for relation in relations:
            if claim not in relation.claim_ids:
                continue
            new, old = records[relation.from_id], records[relation.to_id]
            ids = (new.memory_id, old.memory_id)
            if relation.relation == "supersedes" and new.status == "deprecated" and old.status == "confirmed":
                # B0 has no effective/revoked history. Do not revive old data by
                # pretending a deprecated successor never existed.
                note(claim, ids, "unassessed_relation", block=True)
                continue
            if new.status != "confirmed" or old.status != "confirmed":
                # A Draft/deprecated successor cannot retire a confirmed record.
                continue
            if ((relation.relation == "contradicts" and new.memory_id == old.memory_id)
                    or new.galaxy != old.galaxy or not _reviewed(relation)
                    or not _source_ok(new) or not _source_ok(old)
                    or not supports(new.memory_id, claim) or not supports(old.memory_id, claim)):
                note(claim, ids, "unassessed_relation", block=True)
                continue
            for mid in ids:
                reviews[mid].add(relation.review_id)
            if relation.relation == "supersedes":
                edges.add(ids)
            else:
                contradictions[claim].add(tuple(sorted(ids)))
        for component in _components(edges):
            issue = _graph_issue(component, edges)
            if issue:
                bad_nodes[claim].update(component)
                note(claim, component, issue, block=True)
            else:
                superseded[claim].update(old for new, old in edges if new in component)

    results = []
    for claim in claims:
        current, historical, unknown, negative = set(), set(), set(), set()
        for mid, record in sorted(records.items()):
            annotation = ann.get((mid, claim))
            if _source_ok(record):
                reviews[mid].add(record.source_review_id)
            if _validity(record) != "unassessed":
                reviews[mid].add(record.validity_review_id)
            if _reviewed(annotation):
                reviews[mid].add(annotation.review_id)
            if record.status == "draft":
                roles[mid].add("excluded_draft")
                continue
            if not _reviewed(annotation) or annotation.assessment == "unassessed":
                unknown.add(mid)
                roles[mid].add("unassessed")
                note(claim, (mid,), "semantic_unassessed")
                continue
            if annotation.assessment == "does_not_support":
                negative.add(mid)
                roles[mid].add("does_not_support")
                continue
            if not _source_ok(record):
                unknown.add(mid)
                roles[mid].add("unassessed")
                note(claim, (mid,), "source_unassessed")
                continue
            if not record.event_time:
                note(claim, (mid,), "event_time_unknown")
            if mid in bad_nodes[claim]:
                unknown.add(mid)
                roles[mid].add("unassessed_graph")
            elif record.status == "deprecated" or mid in superseded[claim] or _validity(record) == "expired":
                historical.add(mid)
                roles[mid].add("outdated")
            elif _validity(record) == "current":
                current.add(mid)
                roles[mid].add("supports")
            else:
                unknown.add(mid)
                roles[mid].add("unassessed")
                note(claim, (mid,), "validity_unassessed")
        conflicts = tuple(sorted(pair for pair in contradictions[claim] if all(mid in current for mid in pair)))
        for pair in conflicts:
            for mid in pair:
                roles[mid].add("conflicting")
            note(claim, pair, "verified_conflict")
        results.append(ClaimAssessment(claim, tuple(sorted(current)), tuple(sorted(historical)),
            tuple(sorted(unknown)), tuple(sorted(negative)), conflicts, tuple(sorted(blocking[claim]))))
    missing = tuple(r.claim_id for r in results if not r.support_ids or r.conflict_pairs or r.blocking_reasons)
    unassessed = tuple(r.claim_id for r in results if r.unassessed_ids or r.blocking_reasons)
    covered = tuple(r.claim_id for r in results if r.claim_id not in missing)
    if any(r.conflict_pairs for r in results):
        state, main_reason = "Conflicting", "verified_conflict"
    elif any(r.blocking_reasons for r in results):
        state, main_reason = "Insufficient Evidence", "insufficient_verified_coverage"
    elif not missing:
        state, main_reason = "Supported", "complete_verified_coverage"
    elif covered:
        state, main_reason = "Partially Supported", "partial_verified_coverage"
    elif all(r.outdated_ids and not r.unassessed_ids for r in results):
        state, main_reason = "Outdated", "explicitly_outdated_only"
    else:
        state, main_reason = "Insufficient Evidence", "insufficient_verified_coverage"
    reasons.add(main_reason)
    citations = tuple(EvidenceCitation(mid, scope.namespace, record.source, record.status, record.galaxy,
        record.privacy, "verified" if _source_ok(record) else "unavailable" if record.source_assessment == "unavailable" else "unassessed",
        _validity(record), record.event_time, tuple(sorted(reviews[mid])), tuple(sorted(roles[mid])))
        for mid, record in sorted(records.items()))
    return EvidenceAssessment(state, scope, claims, tuple(results), missing, unassessed, citations,
        tuple(sorted(reasons)), tuple(EvidenceDiagnostic(*d) for d in sorted(diagnostics)))
