"""A1-1: pure caller-controlled acceptance, not authentication or fact checking.

No I/O, clock, environment, database access or Context integration. Current
bindings and the independently supplied control pin are caller assertions.
Accepted policy data never implies Evidence Supported or Answer Correct.
"""
from dataclasses import asdict, dataclass, fields, replace
from datetime import datetime
import hashlib
import json
import re

from evidence import ClaimAnnotation
from evidence_adapter import MemoryReview, MemoryVersion, RelationReview, ReviewBundle


FORMAT = "cosmos-review-acceptance-canonical-v1"
PURPOSES = ("claim-spec", "review-bundle", "policy", "receipt")
REVIEW_TYPES = ("source", "validity", "claim_support", "supersedes", "contradicts")


class ReviewPolicyInputError(ValueError):
    code = "MALFORMED_INPUT"

    def __init__(self):
        super().__init__("Malformed review acceptance input")


@dataclass(frozen=True)
class DatabaseBinding:
    binding_id: str
    namespace: str


@dataclass(frozen=True)
class ReviewScope:
    galaxies: tuple[str, ...]
    privacy: tuple[str, ...]
    statuses: tuple[str, ...]


@dataclass(frozen=True)
class ClaimDefinition:
    claim_id: str
    requirement: str


@dataclass(frozen=True)
class ClaimSpec:
    query: str
    claims: tuple[ClaimDefinition, ...]
    temporal_requirement: str
    semantic_scope: str


@dataclass(frozen=True)
class AcceptanceRequest:
    database: DatabaseBinding
    scope: ReviewScope
    claim_spec: ClaimSpec
    memory_ids: tuple[str, ...]
    as_of: str | None
    required_assurance: str = "caller_controlled"


@dataclass(frozen=True)
class MemoryBinding:
    namespace: str
    memory_id: str
    galaxy: str
    privacy: str
    status: str
    row_version: str | None
    source_revision: str | None
    source_digest: str | None


@dataclass(frozen=True)
class RelationBinding:
    namespace: str
    from_id: str
    to_id: str
    relation: str
    from_version: str | None
    to_version: str | None
    link_version: str | None


@dataclass(frozen=True)
class BindingSnapshot:
    database: DatabaseBinding
    memories: tuple[MemoryBinding, ...]
    relations: tuple[RelationBinding, ...]


@dataclass(frozen=True)
class SourceBinding:
    namespace: str
    memory_id: str
    row_version: str | None
    revision: str | None
    digest: str | None


@dataclass(frozen=True)
class ReviewEnvelope:
    database: DatabaseBinding
    claim_spec_digest: str
    bundle: ReviewBundle
    source_bindings: tuple[SourceBinding, ...]
    reviewed_at: str | None
    expires_at: str | None


@dataclass(frozen=True)
class ReviewPolicy:
    policy_id: str
    policy_version: str
    database: DatabaseBinding
    scope: ReviewScope
    claim_spec_digest: str
    required_claims: tuple[str, ...]
    approved_bundle_digest: str
    allowed_review_types: tuple[str, ...]
    valid_from: str | None
    expires_at: str | None


@dataclass(frozen=True)
class AcceptanceControl:
    policy_id: str
    policy_version: str
    accepted_policy_digest: str | None
    accepted_at: str | None
    expires_at: str | None
    revocation_known: bool
    revoked_policy_ids: tuple[str, ...] = ()
    revoked_bundle_digests: tuple[str, ...] = ()


@dataclass(frozen=True)
class AcceptanceReceipt:
    format_version: int
    state: str
    reason_codes: tuple[str, ...]
    database: DatabaseBinding
    scope: ReviewScope
    claim_spec_digest: str
    required_claims: tuple[str, ...]
    as_of: str | None
    policy_id: str | None
    policy_version: str | None
    policy_digest: str | None
    bundle_digest: str | None
    accepted_at: str | None
    expires_at: str | None
    memory_versions: tuple[MemoryVersion, ...]
    relation_versions: tuple[RelationBinding, ...]
    source_bindings: tuple[SourceBinding, ...]
    acceptance_basis: str
    reviewer_identity: str
    source_authenticity: str
    rollback_protection: str
    evidence_evaluation: str
    receipt_digest: str


@dataclass(frozen=True)
class ReviewAcceptanceResult:
    receipt: AcceptanceReceipt
    accepted_reviews: ReviewBundle | None


def _require(ok):
    if not ok:
        raise ReviewPolicyInputError()


def _text(value):
    return type(value) is str and bool(value.strip())


def _strings(value, *, empty=False):
    _require(type(value) is tuple and (empty or bool(value)) and all(_text(x) for x in value))
    _require(len(set(value)) == len(value))
    return tuple(sorted(value))


def _digest(value, *, optional=False):
    _require((optional and value is None) or
             (type(value) is str and re.fullmatch(r"[0-9a-f]{64}", value) is not None))


def _time(value):
    if value is None:
        return None
    _require(type(value) is str and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", value) is not None)
    try:
        return datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError:
        raise ReviewPolicyInputError() from None


def _window(start, end):
    one, two = _time(start), _time(end)
    _require(one is None or two is None or one < two)


def _json_value(value):
    kind = type(value)
    if value is None or kind in (str, bool):
        return
    if kind is int:
        _require(abs(value) <= 9007199254740991)
    elif kind in (tuple, list):
        for item in value:
            _json_value(item)
    elif kind is dict:
        _require(all(type(k) is str for k in value))
        for item in value.values():
            _json_value(item)
    else:
        raise ReviewPolicyInputError()


def canonical_digest(purpose, payload):
    """Fixed, purpose-separated JSON recipe; not a signature or full RFC 8785."""
    _require(type(purpose) is str and purpose in PURPOSES)
    try:
        _json_value(payload)
        raw = json.dumps({"format": FORMAT, "purpose": purpose, "payload": payload},
                         ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()
    except ReviewPolicyInputError:
        raise
    except (ValueError, TypeError, UnicodeError, RecursionError, OverflowError):
        raise ReviewPolicyInputError() from None


def _database(value):
    _require(type(value) is DatabaseBinding and _text(value.binding_id) and _text(value.namespace))
    return value


def _scope(value):
    _require(type(value) is ReviewScope)
    galaxies, privacy, statuses = (_strings(getattr(value, k)) for k in ("galaxies", "privacy", "statuses"))
    _require(all(x in ("public", "internal", "private") for x in privacy)
             and all(x in ("draft", "confirmed", "deprecated") for x in statuses))
    return ReviewScope(galaxies, privacy, statuses)


def _spec(value):
    _require(type(value) is ClaimSpec and all(_text(getattr(value, k)) for k in
             ("query", "temporal_requirement", "semantic_scope")))
    _require(type(value.claims) is tuple and bool(value.claims))
    _require(all(type(c) is ClaimDefinition and _text(c.claim_id) and _text(c.requirement) for c in value.claims))
    _require(len({c.claim_id for c in value.claims}) == len(value.claims))
    return replace(value, claims=tuple(sorted(value.claims, key=lambda c: c.claim_id)))


def claim_spec_digest(spec):
    return canonical_digest("claim-spec", asdict(_spec(spec)))


def _request(value):
    _require(type(value) is AcceptanceRequest and _text(value.required_assurance))
    _time(value.as_of)
    return replace(value, database=_database(value.database), scope=_scope(value.scope),
                   claim_spec=_spec(value.claim_spec), memory_ids=_strings(value.memory_ids, empty=True))


def _snapshot_shell(value):
    _require(type(value) is BindingSnapshot and type(value.memories) is tuple and type(value.relations) is tuple)
    _database(value.database)


def _snapshot(request, value):
    _snapshot_shell(value)
    records, links = {}, {}
    for record in value.memories:
        _require(type(record) is MemoryBinding)
        selectors = (record.namespace, record.memory_id, record.galaxy, record.privacy, record.status)
        if (not all(type(x) is str for x in selectors) or record.namespace != request.database.namespace
                or record.memory_id not in request.memory_ids or record.galaxy not in request.scope.galaxies
                or record.privacy not in request.scope.privacy or record.status not in request.scope.statuses):
            continue
        _require(_text(record.memory_id) and record.memory_id not in records)
        _digest(record.row_version, optional=True)
        _digest(record.source_digest, optional=True)
        _require(record.source_revision is None or _text(record.source_revision))
        records[record.memory_id] = record
    for link in value.relations:
        _require(type(link) is RelationBinding)
        if (type(link.namespace) is not str or type(link.from_id) is not str or type(link.to_id) is not str
                or link.namespace != request.database.namespace or link.from_id not in records or link.to_id not in records):
            continue
        _require(type(link.relation) is str and link.relation in ("supports", "depends_on", "contradicts", "supersedes", "related"))
        key = (link.from_id, link.to_id, link.relation)
        _require(key not in links)
        for version in (link.from_version, link.to_version, link.link_version):
            _digest(version, optional=True)
        links[key] = link
    return records, links


def _policy(value):
    _require(type(value) is ReviewPolicy and _text(value.policy_id) and _text(value.policy_version))
    _database(value.database)
    _digest(value.claim_spec_digest)
    _digest(value.approved_bundle_digest)
    kinds = _strings(value.allowed_review_types, empty=True)
    _require(all(x in REVIEW_TYPES for x in kinds))
    _window(value.valid_from, value.expires_at)
    return replace(value, scope=_scope(value.scope), required_claims=_strings(value.required_claims), allowed_review_types=kinds)


def policy_digest(policy):
    return canonical_digest("policy", asdict(_policy(policy)))


def _control(value):
    _require(type(value) is AcceptanceControl and _text(value.policy_id) and _text(value.policy_version)
             and type(value.revocation_known) is bool)
    _digest(value.accepted_policy_digest, optional=True)
    _window(value.accepted_at, value.expires_at)
    ids = _strings(value.revoked_policy_ids, empty=True)
    bundles = _strings(value.revoked_bundle_digests, empty=True)
    for digest in bundles:
        _digest(digest)
    return replace(value, revoked_policy_ids=ids, revoked_bundle_digests=bundles)


def _envelope_shell(value):
    _require(type(value) is ReviewEnvelope and type(value.bundle) is ReviewBundle and type(value.source_bindings) is tuple)
    _database(value.database)
    _digest(value.claim_spec_digest)
    _window(value.reviewed_at, value.expires_at)
    bundle = value.bundle
    _require(_text(bundle.namespace) and type(bundle.memories) is tuple and type(bundle.relations) is tuple)
    scope = _scope(ReviewScope(bundle.galaxies, bundle.privacy, bundle.statuses))
    claims = _strings(bundle.required_claims)
    return replace(value, bundle=replace(bundle, galaxies=scope.galaxies, privacy=scope.privacy,
                                        statuses=scope.statuses, required_claims=claims))


def _projection(request, value, records):
    value = _envelope_shell(value)
    bundle = value.bundle
    memories, relations, sources, used = {}, {}, {}, set()
    for review in bundle.memories:
        _require(type(review) is MemoryReview)
        if (type(review.namespace) is not str or type(review.memory_id) is not str
                or review.namespace != request.database.namespace or review.memory_id not in records):
            continue
        _require(review.memory_id not in memories)
        _digest(review.source_version)
        _require(type(review.source_assessment) is str and review.source_assessment in ("verified", "unassessed", "unavailable")
                 and type(review.validity) is str and review.validity in ("current", "expired", "unassessed")
                 and type(review.source_review_id) is str and type(review.validity_review_id) is str
                 and (review.event_time is None or type(review.event_time) is str) and type(review.claims) is tuple)
        annotations = {}
        for claim in review.claims:
            _require(type(claim) is ClaimAnnotation and type(claim.namespace) is str
                     and type(claim.memory_id) is str and claim.namespace == request.database.namespace
                     and claim.memory_id == review.memory_id and type(claim.claim_id) is str
                     and claim.claim_id in tuple(c.claim_id for c in request.claim_spec.claims)
                     and claim.claim_id not in annotations and type(claim.assessment) is str
                     and claim.assessment in ("supports", "does_not_support", "unassessed")
                     and type(claim.reviewed) is bool and type(claim.review_id) is str)
            annotations[claim.claim_id] = claim
        memories[review.memory_id] = replace(review, claims=tuple(annotations[k] for k in sorted(annotations)))
        used.add(review.memory_id)
    for review in bundle.relations:
        _require(type(review) is RelationReview)
        if (type(review.namespace) is not str or type(review.from_id) is not str or type(review.to_id) is not str
                or review.namespace != request.database.namespace or review.from_id not in records or review.to_id not in records):
            continue
        _require(type(review.relation) is str and review.relation in ("supersedes", "contradicts"))
        key = (review.from_id, review.to_id, review.relation)
        _require(key not in relations and type(review.reviewed) is bool and type(review.review_id) is str)
        claim_ids = _strings(review.claim_ids)
        _require(set(claim_ids) <= {c.claim_id for c in request.claim_spec.claims})
        for version in (review.from_version, review.to_version, review.link_version):
            _digest(version)
        relations[key] = replace(review, claim_ids=claim_ids)
        used.update((review.from_id, review.to_id))
    for source in value.source_bindings:
        _require(type(source) is SourceBinding)
        if (type(source.namespace) is not str or type(source.memory_id) is not str
                or source.namespace != request.database.namespace or source.memory_id not in used):
            continue
        _require(source.memory_id not in sources and (source.revision is None or _text(source.revision)))
        _digest(source.row_version, optional=True)
        _digest(source.digest, optional=True)
        sources[source.memory_id] = source
    projected = ReviewBundle(bundle.namespace, bundle.galaxies, bundle.privacy, bundle.statuses, bundle.required_claims,
                             tuple(memories[k] for k in sorted(memories)), tuple(relations[k] for k in sorted(relations)))
    return replace(value, bundle=projected, source_bindings=tuple(sources[k] for k in sorted(sources))), tuple(sorted(used))


def review_bundle_digest(request, envelope, snapshot):
    request = _request(request)
    records, _ = _snapshot(request, snapshot)
    projected, _ = _projection(request, envelope, records)
    return canonical_digest("review-bundle", asdict(projected))


def acceptance_receipt_digest(receipt):
    _require(type(receipt) is AcceptanceReceipt)
    _require(type(receipt.receipt_digest) is str and type(receipt.format_version) is int and receipt.format_version == 1)
    # Never dataclasses.asdict an unvalidated receipt: it deep-copies arbitrary
    # objects before canonical validation. Traverse only exact known types.
    def plain(value):
        if value is None or type(value) in (str, bool, int):
            return value
        if type(value) is tuple:
            return tuple(plain(x) for x in value)
        if type(value) in (DatabaseBinding, ReviewScope, MemoryVersion, RelationBinding, SourceBinding):
            return {f.name: plain(getattr(value, f.name)) for f in fields(value)}
        raise ReviewPolicyInputError()
    try:
        payload = {f.name: plain(getattr(receipt, f.name)) for f in fields(receipt) if f.name != "receipt_digest"}
    except RecursionError:
        raise ReviewPolicyInputError() from None
    return canonical_digest("receipt", payload)


def _receipt(request, state, reason, *, policy=None, control=None, projected=None, records=None, links=None, used=()):
    fields = dict(format_version=1, state=state, reason_codes=(reason,), database=request.database, scope=request.scope,
        claim_spec_digest=claim_spec_digest(request.claim_spec), required_claims=tuple(c.claim_id for c in request.claim_spec.claims),
        as_of=request.as_of, policy_id=None, policy_version=None, policy_digest=None, bundle_digest=None,
        accepted_at=None, expires_at=None, memory_versions=(), relation_versions=(), source_bindings=(),
        acceptance_basis="caller_controlled_acceptance", reviewer_identity="not_authenticated",
        source_authenticity="not_verified", rollback_protection="not_provided", evidence_evaluation="not_performed",
        receipt_digest="")
    if state == "Accepted":
        fields.update(policy_id=policy.policy_id, policy_version=policy.policy_version, policy_digest=policy_digest(policy),
            bundle_digest=canonical_digest("review-bundle", asdict(projected)), accepted_at=control.accepted_at,
            expires_at=min(policy.expires_at, control.expires_at, projected.expires_at),
            memory_versions=tuple(MemoryVersion(mid, records[mid].row_version) for mid in used),
            relation_versions=tuple(links[(r.from_id, r.to_id, r.relation)] for r in projected.bundle.relations),
            source_bindings=projected.source_bindings)
    receipt = AcceptanceReceipt(**fields)
    return ReviewAcceptanceResult(replace(receipt, receipt_digest=acceptance_receipt_digest(receipt)),
                                  projected.bundle if state == "Accepted" else None)


def _binding_reason(actual, expected):
    if actual.namespace != expected.namespace:
        return "namespace_mismatch"
    if actual.binding_id != expected.binding_id:
        return "database_binding_mismatch"
    return None


def _review_types(bundle):
    kinds = {r.relation for r in bundle.relations}
    for review in bundle.memories:
        if review.source_assessment != "unassessed" or review.source_review_id:
            kinds.add("source")
        if review.validity != "unassessed" or review.validity_review_id:
            kinds.add("validity")
        if review.claims:
            kinds.add("claim_support")
    return kinds


def accept_reviews(request, *, snapshot, envelope=None, policy=None, control=None):
    """Accept one scoped bundle atomically, using an explicit caller control pin.

    Versions are supplied observations, not live DB/source verification. Failure
    never returns any raw/partial bundle and never changes memory status.
    """
    request = _request(request)
    _snapshot_shell(snapshot)
    def result(state, reason):
        return _receipt(request, state, reason)
    mismatch = _binding_reason(snapshot.database, request.database)
    if mismatch:
        return result("Rejected", mismatch)
    records, links = _snapshot(request, snapshot)
    if request.required_assurance != "caller_controlled":
        return result("Unassessed", "assurance_unavailable")
    if request.as_of is None:
        return result("Unassessed", "as_of_unknown")
    if policy is None:
        return result("Unassessed", "policy_missing")
    if control is None:
        return result("Unassessed", "acceptance_missing")
    policy, control = _policy(policy), _control(control)
    if control.accepted_policy_digest is None:
        return result("Unassessed", "acceptance_missing")
    if envelope is None:
        return result("Unassessed", "review_missing")
    envelope = _envelope_shell(envelope)
    spec_digest = claim_spec_digest(request.claim_spec)
    required_claims = tuple(c.claim_id for c in request.claim_spec.claims)
    for binding in (policy.database, envelope.database):
        mismatch = _binding_reason(binding, request.database)
        if mismatch:
            return result("Rejected", mismatch)
    if envelope.bundle.namespace != request.database.namespace:
        return result("Rejected", "namespace_mismatch")
    bundle_scope = ReviewScope(envelope.bundle.galaxies, envelope.bundle.privacy, envelope.bundle.statuses)
    if policy.scope != request.scope or bundle_scope != request.scope:
        return result("Rejected", "scope_mismatch")
    if (policy.claim_spec_digest != spec_digest or envelope.claim_spec_digest != spec_digest
            or policy.required_claims != required_claims or envelope.bundle.required_claims != required_claims):
        return result("Rejected", "claim_spec_mismatch")
    projected, used = _projection(request, envelope, records)
    if control.policy_id != policy.policy_id:
        return result("Rejected", "policy_identity_mismatch")
    if control.policy_version != policy.policy_version:
        return result("Rejected", "policy_version_mismatch")
    if control.accepted_policy_digest != policy_digest(policy):
        return result("Rejected", "policy_digest_mismatch")
    digest = canonical_digest("review-bundle", asdict(projected))
    if not control.revocation_known:
        return result("Unassessed", "revocation_unknown")
    if policy.policy_id in control.revoked_policy_ids:
        return result("Rejected", "policy_revoked")
    if digest in control.revoked_bundle_digests:
        return result("Rejected", "bundle_revoked")
    times = (policy.valid_from, policy.expires_at, control.accepted_at, control.expires_at,
             projected.reviewed_at, projected.expires_at)
    if any(t is None for t in times):
        return result("Unassessed", "validity_window_unknown")
    if request.as_of < max(policy.valid_from, control.accepted_at, projected.reviewed_at):
        return result("Rejected", "not_yet_valid")
    if request.as_of >= min(policy.expires_at, control.expires_at, projected.expires_at):
        return result("Rejected", "expired")
    if control.accepted_at < projected.reviewed_at:
        return result("Rejected", "acceptance_predates_review")
    if not projected.bundle.memories and not projected.bundle.relations:
        return result("Unassessed", "no_visible_reviews")
    if digest != policy.approved_bundle_digest:
        return result("Rejected", "bundle_digest_mismatch")
    if not _review_types(projected.bundle) <= set(policy.allowed_review_types):
        return result("Rejected", "review_type_not_allowed")
    for review in projected.bundle.memories:
        current = records[review.memory_id]
        if current.row_version is None:
            return result("Unassessed", "row_version_unknown")
        if review.source_version != current.row_version:
            return result("Rejected", "row_version_mismatch")
    for review in projected.bundle.relations:
        link = links.get((review.from_id, review.to_id, review.relation))
        if link is None:
            return result("Rejected", "relation_missing")
        if any(v is None for v in (link.from_version, link.to_version, link.link_version,
                                  records[review.from_id].row_version, records[review.to_id].row_version)):
            return result("Unassessed", "relation_version_unknown")
        if ((review.from_version, review.to_version, review.link_version) != (link.from_version, link.to_version, link.link_version)
                or link.from_version != records[review.from_id].row_version or link.to_version != records[review.to_id].row_version):
            return result("Rejected", "relation_version_mismatch")
    sources = {s.memory_id: s for s in projected.source_bindings}
    for mid in used:
        current, source = records[mid], sources.get(mid)
        if (source is None or any(v is None for v in (source.row_version, source.revision, source.digest,
                                                     current.row_version, current.source_revision, current.source_digest))):
            return result("Unassessed", "external_source_unknown")
        if (source.row_version, source.revision, source.digest) != (current.row_version, current.source_revision, current.source_digest):
            return result("Rejected", "external_source_version_mismatch")
    return _receipt(request, "Accepted", "explicit_policy_acceptance", policy=policy, control=control,
                    projected=projected, records=records, links=links, used=used)
