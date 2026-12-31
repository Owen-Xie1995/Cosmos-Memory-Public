"""A1-3 pure evidence delivery preview; no production Context/CLI integration.

Only caller-controlled A1-2 structured consistency is checked. This cannot
authenticate the caller, reconstruct the original source image or fact-check
natural language. Budget never promotes evidence or discards one conflict side.
"""
from dataclasses import dataclass, fields
import hashlib
import json
import math
import re

import evidence as ev
import evidence_adapter as ea
import evidence_context as ec
import review_policy as rp
from retrieval import RecallHit, RecallResult


FORMAT = "cosmos-evidence-context-delivery-v1"
LIMITATIONS = ("caller_controlled_provenance", "hashes_do_not_authenticate",
              "claim_spec_text_unavailable", "snapshot_and_row_hash_not_reverified",
              "no_natural_language_fact_check", "no_llm_injection_guarantee")
CITATION_SEMANTICS = "only evidence entries contain delivered source bodies; omitted IDs are metadata only"


class EvidenceContextInputError(ValueError):
    def __init__(self, code="INVALID_RESULT"):
        self.code = code
        super().__init__("Evidence context rejected operation: " + code)


class EvidenceContextBudgetTooSmall(ValueError):
    code = "BUDGET_TOO_SMALL"

    def __init__(self):
        super().__init__("Evidence context rejected operation: BUDGET_TOO_SMALL")


@dataclass(frozen=True)
class AssessmentSummary:
    state: str
    scope: ev.EvidenceScope
    required_claims: tuple[str, ...]
    claims: tuple[ev.ClaimAssessment, ...]
    missing_claims: tuple[str, ...]
    unassessed_claims: tuple[str, ...]
    reason_codes: tuple[str, ...]
    unresolved: tuple[ev.EvidenceDiagnostic, ...]
    basis: str
    assessment_extent: str


@dataclass(frozen=True)
class AtomicEvidenceGroup:
    group_id: str
    memory_ids: tuple[str, ...]
    claim_ids: tuple[str, ...]
    relation_keys: tuple[tuple[str, str, str], ...]
    reason_codes: tuple[str, ...]


@dataclass(frozen=True)
class RetrievalSummary:
    requested_mode: str
    mode: str
    fallback_reason: str | None
    score_kind: str
    model_key: str | None
    generation_id: int | None
    lexical_basis: str
    fts_status: str


@dataclass(frozen=True)
class DeliverySummary:
    status: str
    delivered_ids: tuple[str, ...]
    omitted_ids: tuple[str, ...]
    required_group_ids: tuple[str, ...]
    delivered_group_ids: tuple[str, ...]
    omitted_group_ids: tuple[str, ...]
    reason_codes: tuple[str, ...]


@dataclass(frozen=True)
class Answerability:
    can_answer: bool
    reason_codes: tuple[str, ...]


@dataclass(frozen=True)
class DeliveredEvidence:
    memory_id: str
    row_version: str
    origin: str
    source: str
    title: str
    text: str
    status: str
    galaxy: str
    privacy: str
    roles: tuple[str, ...]
    claim_ids: tuple[str, ...]
    citation: ev.EvidenceCitation


@dataclass(frozen=True)
class DeliveryDocument:
    format: str
    format_version: int
    input_basis: str
    snapshot_id: str
    database: rp.DatabaseBinding
    retrieval_scope: rp.ReviewScope
    diagnostic_scope: rp.ReviewScope
    assessment: AssessmentSummary
    policy_receipt: rp.AcceptanceReceipt
    graph: ec.GraphDiagnostic
    versions: tuple[ea.MemoryVersion, ...]
    groups: tuple[AtomicEvidenceGroup, ...]
    relation_reviews: tuple[ea.RelationReview, ...]
    retrieval: RetrievalSummary
    diagnostics: tuple[str, ...]
    delivery: DeliverySummary
    answerability: Answerability
    evidence: tuple[DeliveredEvidence, ...]
    citation_semantics: str = CITATION_SEMANTICS
    limitations: tuple[str, ...] = LIMITATIONS


@dataclass(frozen=True)
class EvidenceContextDelivery:
    document: DeliveryDocument
    text: str
    character_count: int
    budget: int


_INPUT_TYPES = (ec.SnapshotEvidenceResult, rp.DatabaseBinding, rp.ReviewScope,
    RecallResult, RecallHit, ec.GraphDiagnostic, ea.RawRelation, ec.EvidenceItem,
    rp.ReviewAcceptanceResult, rp.AcceptanceReceipt, ea.ReviewBundle, ea.MemoryReview,
    ea.RelationReview, ea.MemoryVersion, rp.SourceBinding, rp.RelationBinding,
    ev.EvidenceAssessment, ev.EvidenceScope, ev.ClaimAssessment, ev.EvidenceCitation,
    ev.EvidenceDiagnostic, ev.ClaimAnnotation)
_OUTPUT_TYPES = (AssessmentSummary, AtomicEvidenceGroup, RetrievalSummary,
    DeliverySummary, Answerability, DeliveredEvidence, DeliveryDocument)


def _require(condition):
    if not condition:
        raise EvidenceContextInputError()


def _plain(value):
    """Exact immutable types only; never deepcopy or call supplied hooks."""
    if type(value) in _INPUT_TYPES + _OUTPUT_TYPES:
        return {field.name: _plain(getattr(value, field.name)) for field in fields(value)}
    if type(value) is tuple:
        return [_plain(item) for item in value]
    if type(value) is str:
        value.encode("utf-8")
        return value
    if value is None or type(value) in (bool, int):
        return value
    if type(value) is float and math.isfinite(value):
        return value
    raise EvidenceContextInputError()


def _text(value):
    return type(value) is str and bool(value.strip())


def _ids(value, *, empty=True):
    return (type(value) is tuple and (empty or bool(value))
            and all(_text(item) for item in value) and len(set(value)) == len(value))


def _digest(value):
    return type(value) is str and re.fullmatch("[0-9a-f]{64}", value) is not None


def _claim_ids(claim):
    return set(claim.support_ids + claim.outdated_ids + claim.unassessed_ids
               + claim.does_not_support_ids + tuple(mid for pair in claim.conflict_pairs for mid in pair))


def _replay(result, items, bundle):
    """Replay explicit annotations only, without re-reading or inferring text."""
    namespace = result.database.namespace
    required = result.assessment.required_claims
    reviews = {} if bundle is None else {review.memory_id: review for review in bundle.memories}
    link_reviews = {} if bundle is None else {
        (review.from_id, review.to_id, review.relation): review for review in bundle.relations}
    records, annotations, relations = [], [], []
    for mid, item in sorted(items.items()):
        review = reviews.get(mid)
        options = {} if review is None else {key: getattr(review, key) for key in
            ("source_assessment", "source_review_id", "validity", "validity_review_id", "event_time")}
        records.append(ev.EvidenceRecord(mid, namespace, item.galaxy, item.privacy,
            item.status, item.source, text=item.text, **options))
        if review is not None:
            annotations.extend(review.claims)
    for link in result.graph.links:
        review = link_reviews.get((link.from_id, link.to_id, link.relation))
        checked = review is not None and review.reviewed and _text(review.review_id)
        relations.append(ev.RelationAnnotation(namespace, link.from_id, link.to_id,
            link.relation, tuple(sorted(review.claim_ids)) if checked else required,
            reviewed=bool(checked), review_id=review.review_id if review is not None else ""))
    assessment = ev.assess_evidence(scope=result.assessment.scope, required_claims=required,
        evidence=tuple(records), annotations=tuple(annotations), relations=tuple(relations))
    guards = (() if result.graph.complete else ("graph_incomplete",)) + (
        () if result.acceptance.receipt.state == "Accepted" else ("policy_unaccepted",))
    return ec._guard_assessment(assessment, guards)


def _validate(result):
    try:
        _require(type(result) is ec.SnapshotEvidenceResult)
        _plain(result)
        rp._database(result.database)
        scope, retrieval = rp._scope(result.diagnostic_scope), rp._scope(result.retrieval_scope)
        _require(scope == result.diagnostic_scope and retrieval == result.retrieval_scope
            and scope.galaxies == retrieval.galaxies and scope.privacy == retrieval.privacy
            and set(retrieval.statuses) <= set(scope.statuses))
        _require(_digest(result.snapshot_id) and result.snapshot_extent == "authorized_diagnostic_scope"
            and result.lexical_basis == "scoped_scan"
            and result.fts_status in ("unavailable", "stale", "scope_unverifiable")
            and _ids(result.diagnostics))
        assessment, receipt, graph = result.assessment, result.acceptance.receipt, result.graph
        _require(type(assessment) is ev.EvidenceAssessment and type(receipt) is rp.AcceptanceReceipt
                 and type(graph) is ec.GraphDiagnostic and type(result.recall) is RecallResult)
        required = assessment.required_claims
        _require(_ids(required, empty=False) and required == tuple(sorted(required)))
        _require(assessment.scope == ev.EvidenceScope(result.database.namespace, scope.galaxies, scope.privacy)
            and tuple(claim.claim_id for claim in assessment.claims) == required)
        _require(receipt.database == result.database and receipt.scope == scope
            and receipt.required_claims == required and type(receipt.format_version) is int
            and receipt.format_version == 1 and _digest(receipt.claim_spec_digest)
            and _digest(receipt.receipt_digest)
            and rp.acceptance_receipt_digest(receipt) == receipt.receipt_digest
            and receipt.state in ("Accepted", "Rejected", "Unassessed") and _ids(receipt.reason_codes, empty=False))
        _require((receipt.acceptance_basis, receipt.reviewer_identity, receipt.source_authenticity,
            receipt.rollback_protection, receipt.evidence_evaluation) == (
                "caller_controlled_acceptance", "not_authenticated", "not_verified", "not_provided", "not_performed"))
        rp._time(receipt.as_of)
        _require(type(graph.complete) is bool and _ids(graph.seeds) and _ids(graph.memory_ids)
            and graph.memory_ids == tuple(sorted(graph.memory_ids)) and _ids(graph.reason_codes))
        _require((graph.complete and not graph.reason_codes) or (not graph.complete
            and "graph_incomplete" in graph.reason_codes
            and bool(set(graph.reason_codes) & {"max_nodes", "max_edges", "max_depth"})
            and set(graph.reason_codes) <= {"graph_incomplete", "max_nodes", "max_edges", "max_depth"}))
        _require(all(type(item) is ec.EvidenceItem for item in result.items))
        items = {item.memory_id: item for item in result.items}
        _require(len(items) == len(result.items) and tuple(items) == graph.memory_ids)
        for mid, item in items.items():
            _require(_text(mid) and _digest(item.row_version) and item.galaxy in scope.galaxies
                and item.privacy in scope.privacy and item.status in scope.statuses
                and all(type(getattr(item, name)) is str for name in ("source", "title", "text"))
                and item.origin == ("retrieved" if mid in graph.seeds else "relation_derived"))
        recall = result.recall
        _require(recall.requested_mode in ("lexical", "semantic", "hybrid")
            and recall.mode in ("lexical", "semantic", "hybrid") and _text(recall.score_kind)
            and (recall.fallback_reason is None or _text(recall.fallback_reason))
            and (recall.model_key is None or _text(recall.model_key))
            and (recall.generation_id is None or type(recall.generation_id) is int))
        _require(all(type(hit) is RecallHit for hit in recall.hits)
            and tuple(hit.memory_id for hit in recall.hits) == graph.seeds
            and (not graph.complete or set(graph.seeds) <= set(items)))
        for hit in recall.hits:
            _require(_text(hit.memory_id) and hit.galaxy in retrieval.galaxies
                and hit.privacy in retrieval.privacy and hit.status in retrieval.statuses)
            if hit.memory_id in items:
                item = items[hit.memory_id]
                _require(all(getattr(hit, name) == getattr(item, name) for name in
                    ("title", "source", "galaxy", "privacy", "status")))
                if hit.chunk_index is None:
                    _require(hit.text == item.text)
            if hit.chunk_index is not None:
                _require(type(hit.text) is str and type(hit.chunk_index) is int and hit.chunk_index >= 0
                    and type(hit.char_start) is int and type(hit.char_end) is int
                    and 0 <= hit.char_start <= hit.char_end and len(hit.text) == hit.char_end - hit.char_start
                    and type(hit.semantic_rank) is int and hit.semantic_rank > 0
                    and type(hit.cosine_score) in (int, float) and math.isfinite(hit.cosine_score)
                    and -1.0001 <= hit.cosine_score <= 1.0001
                    and hit.model_key == recall.model_key and hit.generation_id == recall.generation_id)
        links = {}
        for link in graph.links:
            _require(type(link) is ea.RawRelation and link.from_id in items and link.to_id in items
                and link.relation in ("supersedes", "contradicts") and type(link.created_at) is str)
            key = (link.from_id, link.to_id, link.relation)
            _require(key not in links and _digest(link.link_version))
            _require(link.link_version == ea.relation_source_version(result.database.namespace,
                {name: getattr(link, name) for name in ea.LINK_FIELDS},
                items[link.from_id].row_version, items[link.to_id].row_version))
            links[key] = link
        _require(tuple(links) == tuple(sorted(links)))
        citations = {citation.evidence_id: citation for citation in assessment.evidence}
        _require(len(citations) == len(assessment.evidence) and tuple(citations) == tuple(items))
        for mid, citation in citations.items():
            item = items[mid]
            _require(type(citation) is ev.EvidenceCitation and citation.namespace == result.database.namespace
                and all(getattr(citation, name) == getattr(item, name) for name in
                        ("source", "status", "galaxy", "privacy")))
        for claim in assessment.claims:
            _require(type(claim) is ev.ClaimAssessment and _claim_ids(claim) <= set(items))
        _require(set(assessment.missing_claims) <= set(required)
            and set(assessment.unassessed_claims) <= set(required))
        for diagnostic in assessment.unresolved:
            _require(type(diagnostic) is ev.EvidenceDiagnostic and diagnostic.claim_id in required
                     and _ids(diagnostic.evidence_ids) and set(diagnostic.evidence_ids) <= set(items))
        bundle = result.acceptance.accepted_reviews
        if receipt.state == "Accepted":
            _require(type(bundle) is ea.ReviewBundle)
            request = ea.EvidenceReadRequest(result.database.namespace, scope.galaxies, scope.privacy,
                scope.statuses, tuple(items), required)
            ea._bundle_scope(bundle, request)
            _require(all(_text(getattr(receipt, key)) for key in ("policy_id", "policy_version"))
                and _digest(receipt.policy_digest) and _digest(receipt.bundle_digest))
            for timestamp in (receipt.as_of, receipt.accepted_at, receipt.expires_at):
                _require(timestamp is not None)
                rp._time(timestamp)
            _require(receipt.accepted_at <= receipt.as_of < receipt.expires_at)
            used, reviews = set(), set()
            for review in bundle.memories:
                _require(type(review) is ea.MemoryReview and review.namespace == result.database.namespace
                    and review.memory_id in items and review.memory_id not in reviews
                    and review.source_version == items[review.memory_id].row_version)
                _require(review.source_assessment in ("verified", "unassessed", "unavailable")
                    and review.validity in ("current", "expired", "unassessed")
                    and type(review.source_review_id) is str and type(review.validity_review_id) is str
                    and (review.event_time is None or type(review.event_time) is str))
                reviews.add(review.memory_id)
                used.add(review.memory_id)
                _require(all(type(claim) is ev.ClaimAnnotation and claim.namespace == result.database.namespace
                    and claim.memory_id == review.memory_id and claim.claim_id in required for claim in review.claims))
            reviewed_links, expected_bindings = set(), []
            for review in bundle.relations:
                _require(type(review) is ea.RelationReview and review.namespace == result.database.namespace
                    and type(review.reviewed) is bool and type(review.review_id) is str
                    and _ids(review.claim_ids, empty=False) and set(review.claim_ids) <= set(required))
                key = (review.from_id, review.to_id, review.relation)
                _require(key in links and key not in reviewed_links)
                link = links[key]
                _require((review.from_version, review.to_version, review.link_version) == (
                    items[link.from_id].row_version, items[link.to_id].row_version, link.link_version))
                reviewed_links.add(key)
                used.update((link.from_id, link.to_id))
                expected_bindings.append(rp.RelationBinding(result.database.namespace, *key,
                    review.from_version, review.to_version, review.link_version))
            _require(receipt.memory_versions == tuple(ea.MemoryVersion(mid, items[mid].row_version) for mid in sorted(used))
                and receipt.relation_versions == tuple(expected_bindings))
            _require(tuple(source.memory_id for source in receipt.source_bindings) == tuple(sorted(used)))
            for source in receipt.source_bindings:
                _require(type(source) is rp.SourceBinding and source.namespace == result.database.namespace
                    and source.row_version == items[source.memory_id].row_version
                    and _text(source.revision) and _digest(source.digest))
        else:
            _require(bundle is None and receipt.memory_versions == () and receipt.relation_versions == ()
                and receipt.source_bindings == () and all(getattr(receipt, name) is None for name in
                    ("policy_id", "policy_version", "policy_digest", "bundle_digest", "accepted_at", "expires_at")))
        _require(_replay(result, items, bundle) == assessment)
        guards = (() if graph.complete else ("graph_incomplete",)) + (
            () if receipt.state == "Accepted" else ("policy_unaccepted",))
        fixed = set(graph.reason_codes + receipt.reason_codes + guards)
        observed = set(result.diagnostics)
        _require(fixed <= observed and observed <= fixed | {
            "external_observation_unknown", "external_observation_version_mismatch"})
        return items, citations
    except (ValueError, TypeError, AttributeError, KeyError, IndexError, RecursionError, UnicodeError):
        raise EvidenceContextInputError() from None


def _groups(result):
    parent = {mid: mid for mid in result.graph.memory_ids}
    def find(mid):
        while parent[mid] != mid:
            parent[mid] = parent[parent[mid]]
            mid = parent[mid]
        return mid
    def join(ids):
        ordered = sorted(ids)
        for mid in ordered[1:]:
            parent[find(mid)] = find(ordered[0])
    for claim in result.assessment.claims:
        join(_claim_ids(claim))
    for link in result.graph.links:
        join((link.from_id, link.to_id))
    for diagnostic in result.assessment.unresolved:
        join(diagnostic.evidence_ids)
    components = {}
    for mid in sorted(parent):
        components.setdefault(find(mid), []).append(mid)
    groups = []
    for ids in sorted(tuple(members) for members in components.values()):
        members = set(ids)
        claims = {claim.claim_id for claim in result.assessment.claims if _claim_ids(claim) & members}
        claims.update(d.claim_id for d in result.assessment.unresolved if set(d.evidence_ids) & members)
        reasons = {reason for claim in result.assessment.claims if claim.claim_id in claims
                   for reason in claim.blocking_reasons}
        reasons.update(d.code for d in result.assessment.unresolved if set(d.evidence_ids) & members)
        payload = {"recipe": "cosmos-evidence-delivery-group-v1", "snapshot_id": result.snapshot_id,
                   "memory_ids": list(ids)}
        digest = hashlib.sha256(json.dumps(payload, ensure_ascii=False, sort_keys=True,
            separators=(",", ":"), allow_nan=False).encode("utf-8")).hexdigest()
        keys = tuple((link.from_id, link.to_id, link.relation) for link in result.graph.links
                     if link.from_id in members and link.to_id in members)
        groups.append(AtomicEvidenceGroup(digest, ids, tuple(sorted(claims)), keys, tuple(sorted(reasons))))
    return tuple(groups)


def _roles(item, citation):
    mapping = {"supports": "supporting", "conflicting": "conflicting", "outdated": "historical",
        "unassessed": "unassessed", "unassessed_graph": "unassessed", "excluded_draft": "unassessed",
        "does_not_support": "non_supporting"}
    roles = {mapping[role] for role in citation.roles if role in mapping}
    if item.origin == "relation_derived":
        roles.add("relation_derived")
    return tuple(sorted(roles))


def _document(result, items, citations, groups, *, complete):
    ids = tuple(items)
    group_ids = tuple(group.group_id for group in groups)
    reasons = set()
    if not complete:
        reasons.add("insufficient_delivery")
    if result.assessment.state != "Supported":
        reasons.add("evidence_not_supported")
    if not result.graph.complete:
        reasons.add("graph_incomplete")
    if result.acceptance.receipt.state != "Accepted":
        reasons.add("policy_unaccepted")
    answerability = Answerability(not reasons,
        tuple(sorted(reasons)) if reasons else ("complete_supported_delivery",))
    delivery = DeliverySummary("complete" if complete else "blocked", ids if complete else (),
        () if complete else ids, group_ids, group_ids if complete else (),
        () if complete else group_ids, () if complete else ("insufficient_delivery",))
    summary = AssessmentSummary(**{field.name: getattr(result.assessment, field.name)
                                  for field in fields(AssessmentSummary)})
    membership = {mid: group for group in groups for mid in group.memory_ids}
    evidence = tuple(DeliveredEvidence(mid, item.row_version, item.origin, item.source, item.title,
        item.text, item.status, item.galaxy, item.privacy, _roles(item, citations[mid]),
        membership[mid].claim_ids, citations[mid]) for mid, item in items.items()) if complete else ()
    recall = result.recall
    retrieval = RetrievalSummary(recall.requested_mode, recall.mode, recall.fallback_reason,
        recall.score_kind, recall.model_key, recall.generation_id, result.lexical_basis, result.fts_status)
    reviews = result.acceptance.accepted_reviews
    return DeliveryDocument(FORMAT, 1, "caller_controlled_a1_2_structural_validation", result.snapshot_id,
        result.database, result.retrieval_scope, result.diagnostic_scope, summary,
        result.acceptance.receipt, result.graph,
        tuple(ea.MemoryVersion(mid, item.row_version) for mid, item in items.items()), groups,
        () if reviews is None else reviews.relations, retrieval, result.diagnostics,
        delivery, answerability, evidence)


def render_document(document):
    """One reversible JSON preview; every rendered character consumes budget."""
    try:
        _require(type(document) is DeliveryDocument)
        raw = json.dumps(_plain(document), ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False)
        escaped = []
        for character in raw:
            code = ord(character)
            if (character in "<>&`" or 0x7F <= code <= 0x9F or code == 0x061C
                    or 0x200B <= code <= 0x200F or 0x2028 <= code <= 0x202E
                    or 0x2066 <= code <= 0x2069 or code == 0xFEFF):
                escaped.append("\\u" + format(code, "04x"))
            else:
                escaped.append(character)
        return "".join(escaped) + "\n"
    except (ValueError, TypeError, AttributeError, RecursionError, UnicodeError):
        raise EvidenceContextInputError() from None


def build_evidence_context(result, *, budget):
    if type(budget) is not int or budget <= 0:
        raise EvidenceContextInputError("INVALID_BUDGET")
    items, citations = _validate(result)
    groups = _groups(result)
    full = _document(result, items, citations, groups, complete=True)
    full_text = render_document(full)
    if len(full_text) <= budget:
        return EvidenceContextDelivery(full, full_text, len(full_text), budget)
    blocked = _document(result, items, citations, groups, complete=False)
    blocked_text = render_document(blocked)
    if len(blocked_text) > budget:
        raise EvidenceContextBudgetTooSmall()
    return EvidenceContextDelivery(blocked, blocked_text, len(blocked_text), budget)


def delivery_as_dict(delivery):
    """Machine context is the same budgeted document, without hidden payloads."""
    try:
        _require(type(delivery) is EvidenceContextDelivery)
        _require(type(delivery.budget) is int and delivery.budget > 0
            and type(delivery.character_count) is int and type(delivery.text) is str
            and delivery.character_count == len(delivery.text) <= delivery.budget
            and render_document(delivery.document) == delivery.text)
        return json.loads(delivery.text)
    except (ValueError, TypeError, AttributeError, RecursionError, UnicodeError):
        raise EvidenceContextInputError() from None
