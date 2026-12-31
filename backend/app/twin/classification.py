"""Non-destructive legacy and topology connection classification service."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkConnection, NetworkNode, SegmentationPolicy
from app.twin.policy import PolicyEvaluationResult, evaluate_policy

_STATUS_STRICTNESS = {
    "permitted": 0,
    "restricted": 1,
    "unclassified": 2,
    "prohibited": 3,
}
MAX_BATCH_SIZE = 1000
MAX_VIOLATION_SAMPLES = 50


@dataclass(frozen=True)
class ClassificationSummary:
    permitted: int
    restricted: int
    prohibited: int
    unclassified: int
    total_evaluated: int
    legacy_connections: int
    unchanged_connections: int
    violations: list[dict[str, Any]]

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _evaluate_connection_record(
    db: Session,
    conn: NetworkConnection,
    src: NetworkNode,
    dst: NetworkNode,
    policies: list[SegmentationPolicy],
) -> PolicyEvaluationResult:
    protos = [str(p).strip() for p in (conn.allowed_protocols or []) if str(p).strip()]
    ports = [int(p) for p in (conn.allowed_ports or [])]

    if not protos or not ports:
        return evaluate_policy(
            db,
            source_node=src,
            destination_node=dst,
            protocol=protos[0] if protos else None,
            destination_port=ports[0] if ports else None,
            direction=conn.direction,
            source_trust_level=conn.trust_level,
            current_enforcement_state=conn.enforcement_state,
            policies=policies,
        )

    # Evaluate declared protocol/port combinations and keep the strictest outcome.
    strictest: PolicyEvaluationResult | None = None
    for proto in protos:
        for port in ports:
            res = evaluate_policy(
                db,
                source_node=src,
                destination_node=dst,
                protocol=proto,
                destination_port=port,
                direction=conn.direction,
                source_trust_level=conn.trust_level,
                current_enforcement_state=conn.enforcement_state,
                policies=policies,
            )
            if strictest is None or _STATUS_STRICTNESS[res.policy_status] > _STATUS_STRICTNESS[strictest.policy_status]:
                strictest = res
                if strictest.policy_status == "prohibited":
                    return strictest
    assert strictest is not None
    return strictest


def classify_connections(
    db: Session,
    *,
    batch_size: int = 500,
    offset: int = 0,
    reevaluate: bool = False,
    mark_legacy: bool = True,
    commit: bool = False,
) -> ClassificationSummary:
    """Classify NetworkConnection rows non-destructively using evaluate_policy().

    Never deletes connections, never alters source/target/direction/active/enforcement_state,
    and respects caller-owned transactions when commit=False.
    """
    limit = min(MAX_BATCH_SIZE, max(1, int(batch_size)))
    off = max(0, int(offset))
    now = datetime.now(timezone.utc)

    nodes_by_id = {n.id: n for n in db.scalars(select(NetworkNode)).all()}
    policies = list(
        db.scalars(
            select(SegmentationPolicy)
            .where(SegmentationPolicy.enabled.is_(True))
            .order_by(SegmentationPolicy.priority.asc(), SegmentationPolicy.id.asc())
        ).all()
    )

    conn_query = select(NetworkConnection).order_by(NetworkConnection.id.asc())
    if not reevaluate:
        conn_query = conn_query.where(NetworkConnection.evaluated_at.is_(None))
    connections = list(db.scalars(conn_query.offset(off).limit(limit)).all())

    counts = {"permitted": 0, "restricted": 0, "prohibited": 0, "unclassified": 0}
    unchanged = 0
    legacy_count = 0
    violations: list[dict[str, Any]] = []

    try:
        for conn in connections:
            src = nodes_by_id.get(conn.source_id)
            dst = nodes_by_id.get(conn.target_id)
            prev_sig = (conn.policy_status, conn.policy_rule_id, conn.violation_reason)

            if src is None or dst is None:
                new_status = "unclassified"
                new_rule_id = None
                new_reason = "Missing source or destination node."
                new_eval_at = now
            else:
                res = _evaluate_connection_record(db, conn, src, dst, policies)
                new_status = res.policy_status
                new_rule_id = res.matched_policy_id
                new_reason = res.violation_reason
                new_eval_at = res.evaluated_at

            if (new_status, new_rule_id, new_reason) == prev_sig and conn.evaluated_at is not None:
                unchanged += 1

            conn.policy_status = new_status
            conn.policy_rule_id = new_rule_id
            conn.violation_reason = new_reason
            conn.evaluated_at = new_eval_at
            if mark_legacy and not conn.is_legacy:
                conn.is_legacy = True

            if conn.is_legacy:
                legacy_count += 1
            counts[new_status] += 1

            if new_status in ("prohibited", "restricted", "unclassified") and len(violations) < MAX_VIOLATION_SAMPLES:
                violations.append(
                    {
                        "connection_id": conn.id,
                        "policy_status": new_status,
                        "violation_reason": new_reason,
                        "is_legacy": conn.is_legacy,
                        "enforcement_state": conn.enforcement_state,
                    }
                )

        if commit:
            db.commit()
        else:
            db.flush()
    except Exception:
        if commit:
            db.rollback()
        raise

    if not connections and not reevaluate:
        unchanged = int(db.scalar(select(func.count(NetworkConnection.id))) or 0)

    return ClassificationSummary(
        permitted=counts["permitted"],
        restricted=counts["restricted"],
        prohibited=counts["prohibited"],
        unclassified=counts["unclassified"],
        total_evaluated=len(connections),
        legacy_connections=legacy_count,
        unchanged_connections=unchanged,
        violations=violations,
    )
