"""Side-effect-free enterprise network segmentation policy evaluation service."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any, Sequence

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkNode, NetworkZone, SegmentationPolicy

TRUST_RANK: dict[str, int] = {
    "untrusted": 0,
    "dmz": 1,
    "internal": 2,
    "privileged": 3,
}

DEFAULT_ZONE_TRUST: dict[str, str] = {
    "perimeter": "dmz",
    "workforce": "internal",
    "cloud-fabric": "internal",
    "core-services": "privileged",
    "data-vault": "privileged",
}

_STATUS_SEVERITY_ORDER: dict[str, int] = {
    "permitted": 0,
    "restricted": 1,
    "unclassified": 2,
    "prohibited": 3,
}


@dataclass(frozen=True)
class PolicyEvaluationResult:
    policy_status: str
    matched_policy_id: int | None
    matched_rule_uid: str | None
    enforcement_state: str
    violation_reason: str | None
    explanation: str
    evaluated_at: datetime
    source_node_id: int
    source_code: str
    destination_node_id: int
    destination_code: str
    protocol: str | None
    destination_port: int | None
    direction: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def resolve_source_trust(source_node: NetworkNode, explicit_trust: str | None = None) -> str:
    if explicit_trust is not None:
        return explicit_trust.strip().lower()
    return DEFAULT_ZONE_TRUST.get(source_node.zone or "", "untrusted")


def _evaluate_single_direction(
    *,
    src_zone_id: int,
    dst_zone_id: int,
    source_node: NetworkNode,
    destination_node: NetworkNode,
    protocol: str | None,
    destination_port: int | None,
    direction: str,
    src_trust: str,
    current_enforcement_state: str,
    rules: Sequence[SegmentationPolicy],
    now: datetime,
) -> PolicyEvaluationResult:
    matching = sorted(
        (r for r in rules if r.enabled and r.source_zone_id == src_zone_id and r.target_zone_id == dst_zone_id),
        key=lambda r: (r.priority, r.id),
    )

    if not matching:
        reason = f"No enabled segmentation policy matches zone pair ({src_zone_id} -> {dst_zone_id})."
        return PolicyEvaluationResult(
            policy_status="unclassified",
            matched_policy_id=None,
            matched_rule_uid=None,
            enforcement_state=current_enforcement_state,
            violation_reason=reason,
            explanation=(
                f"Traffic from {source_node.code} to {destination_node.code} is unclassified: {reason}"
            ),
            evaluated_at=now,
            source_node_id=source_node.id,
            source_code=source_node.code,
            destination_node_id=destination_node.id,
            destination_code=destination_node.code,
            protocol=protocol,
            destination_port=destination_port,
            direction=direction,
        )

    rule = matching[0]
    if rule.action == "deny":
        reason = f"Policy {rule.rule_uid} ({rule.name}) explicitly denies traffic ({src_zone_id} -> {dst_zone_id})."
        return PolicyEvaluationResult(
            policy_status="prohibited",
            matched_policy_id=rule.id,
            matched_rule_uid=rule.rule_uid,
            enforcement_state=current_enforcement_state,
            violation_reason=reason,
            explanation=f"Matched {rule.rule_uid} (priority {rule.priority}, action=deny): {reason}",
            evaluated_at=now,
            source_node_id=source_node.id,
            source_code=source_node.code,
            destination_node_id=destination_node.id,
            destination_code=destination_node.code,
            protocol=protocol,
            destination_port=destination_port,
            direction=direction,
        )

    failures: list[str] = []
    allowed_protos = {str(p).strip().upper() for p in (rule.allowed_protocols or []) if str(p).strip()}
    allowed_ports = {int(p) for p in (rule.allowed_ports or [])}

    if not allowed_protos:
        failures.append("policy has empty allowed_protocols (no implicit wildcard)")
    elif not protocol or not protocol.strip():
        failures.append("protocol is missing")
    elif protocol.strip().upper() not in allowed_protos:
        failures.append(f"protocol '{protocol}' not in allowed {sorted(allowed_protos)}")

    if not allowed_ports:
        failures.append("policy has empty allowed_ports (no implicit wildcard)")
    elif destination_port is None:
        failures.append("destination port is missing")
    elif int(destination_port) not in allowed_ports:
        failures.append(f"port {destination_port} not in allowed {sorted(allowed_ports)}")

    src_rank = TRUST_RANK.get(src_trust, -1)
    min_rank = TRUST_RANK.get(rule.min_trust_level, 999)
    if src_rank < min_rank:
        failures.append(f"source trust '{src_trust}' below required '{rule.min_trust_level}'")

    if failures:
        reason = "; ".join(failures)
        return PolicyEvaluationResult(
            policy_status="prohibited",
            matched_policy_id=rule.id,
            matched_rule_uid=rule.rule_uid,
            enforcement_state=current_enforcement_state,
            violation_reason=reason,
            explanation=(
                f"Matched {rule.rule_uid} (priority {rule.priority}, action={rule.action}), "
                f"but traffic is prohibited due to unmet requirements: {reason}."
            ),
            evaluated_at=now,
            source_node_id=source_node.id,
            source_code=source_node.code,
            destination_node_id=destination_node.id,
            destination_code=destination_node.code,
            protocol=protocol,
            destination_port=destination_port,
            direction=direction,
        )

    final_status = "restricted" if rule.action == "restrict" else "permitted"
    return PolicyEvaluationResult(
        policy_status=final_status,
        matched_policy_id=rule.id,
        matched_rule_uid=rule.rule_uid,
        enforcement_state=current_enforcement_state,
        violation_reason=None,
        explanation=(
            f"Matched {rule.rule_uid} (priority {rule.priority}, action={rule.action}); "
            f"protocol={protocol}, port={destination_port}, trust='{src_trust}' satisfied -> {final_status}."
        ),
        evaluated_at=now,
        source_node_id=source_node.id,
        source_code=source_node.code,
        destination_node_id=destination_node.id,
        destination_code=destination_node.code,
        protocol=protocol,
        destination_port=destination_port,
        direction=direction,
    )


def evaluate_policy(
    db: Session,
    *,
    source_node: NetworkNode,
    destination_node: NetworkNode,
    protocol: str | None,
    destination_port: int | None,
    direction: str = "unidirectional",
    source_trust_level: str | None = None,
    current_enforcement_state: str = "unblocked",
    policies: Sequence[SegmentationPolicy] | None = None,
) -> PolicyEvaluationResult:
    """Evaluate zone-to-zone segmentation policy without mutating database state."""
    now = datetime.now(timezone.utc)
    if source_node.zone_id is None or destination_node.zone_id is None:
        reason = "Missing source or destination zone assignment."
        return PolicyEvaluationResult(
            policy_status="unclassified",
            matched_policy_id=None,
            matched_rule_uid=None,
            enforcement_state=current_enforcement_state,
            violation_reason=reason,
            explanation=f"Traffic from {source_node.code} to {destination_node.code} is unclassified: {reason}",
            evaluated_at=now,
            source_node_id=source_node.id,
            source_code=source_node.code,
            destination_node_id=destination_node.id,
            destination_code=destination_node.code,
            protocol=protocol,
            destination_port=destination_port,
            direction=direction,
        )

    src_z = source_node.zone_id
    dst_z = destination_node.zone_id
    if policies is None:
        zone_filter = (
            or_(
                (SegmentationPolicy.source_zone_id == src_z) & (SegmentationPolicy.target_zone_id == dst_z),
                (SegmentationPolicy.source_zone_id == dst_z) & (SegmentationPolicy.target_zone_id == src_z),
            )
            if direction == "bidirectional"
            else (SegmentationPolicy.source_zone_id == src_z) & (SegmentationPolicy.target_zone_id == dst_z)
        )
        rules = list(
            db.scalars(
                select(SegmentationPolicy)
                .where(SegmentationPolicy.enabled.is_(True), zone_filter)
                .order_by(SegmentationPolicy.priority.asc(), SegmentationPolicy.id.asc())
            ).all()
        )
    else:
        rules = policies

    src_trust = resolve_source_trust(source_node, source_trust_level)
    forward = _evaluate_single_direction(
        src_zone_id=src_z,
        dst_zone_id=dst_z,
        source_node=source_node,
        destination_node=destination_node,
        protocol=protocol,
        destination_port=destination_port,
        direction=direction,
        src_trust=src_trust,
        current_enforcement_state=current_enforcement_state,
        rules=rules,
        now=now,
    )
    if direction != "bidirectional" or src_z == dst_z:
        return forward

    dst_trust = resolve_source_trust(destination_node, source_trust_level)
    reverse = _evaluate_single_direction(
        src_zone_id=dst_z,
        dst_zone_id=src_z,
        source_node=destination_node,
        destination_node=source_node,
        protocol=protocol,
        destination_port=destination_port,
        direction=direction,
        src_trust=dst_trust,
        current_enforcement_state=current_enforcement_state,
        rules=rules,
        now=now,
    )
    if _STATUS_SEVERITY_ORDER[reverse.policy_status] > _STATUS_SEVERITY_ORDER[forward.policy_status]:
        return PolicyEvaluationResult(
            policy_status=reverse.policy_status,
            matched_policy_id=reverse.matched_policy_id,
            matched_rule_uid=reverse.matched_rule_uid,
            enforcement_state=current_enforcement_state,
            violation_reason=reverse.violation_reason,
            explanation=f"Bidirectional check failed on reverse path: {reverse.explanation}",
            evaluated_at=now,
            source_node_id=source_node.id,
            source_code=source_node.code,
            destination_node_id=destination_node.id,
            destination_code=destination_node.code,
            protocol=protocol,
            destination_port=destination_port,
            direction=direction,
        )
    return forward


DEFAULT_POLICY_SPECS: tuple[tuple[str, str, str, str, str, list[str], list[int], str, int, str], ...] = (
    ("POL-001", "Perimeter to Cloud Fabric", "perimeter", "cloud-fabric", "allow", ["HTTPS", "TLS"], [443, 8443], "dmz", 20, "Allow DMZ ingress to cloud fabric"),
    ("POL-002", "Perimeter HA Failover", "perimeter", "perimeter", "allow", ["TLS", "gRPC"], [443, 179], "dmz", 20, "Allow gateway HA failover"),
    ("POL-003", "Cloud Fabric Mesh", "cloud-fabric", "cloud-fabric", "allow", ["gRPC", "TLS"], [443, 9090], "internal", 30, "Allow cloud fabric mesh sync"),
    ("POL-004", "Cloud Fabric to Core Services", "cloud-fabric", "core-services", "allow", ["HTTPS", "gRPC"], [443, 8443], "internal", 30, "Allow cloud upstream calls to core services"),
    ("POL-005", "Cloud Fabric to Data Vault", "cloud-fabric", "data-vault", "restrict", ["PostgreSQL"], [5432], "privileged", 40, "Restricted cloud connector query access"),
    ("POL-006", "Core Services Mesh", "core-services", "core-services", "allow", ["gRPC", "HTTPS"], [443, 9090], "internal", 30, "Allow core service mesh"),
    ("POL-007", "Core Services to Data Vault", "core-services", "data-vault", "allow", ["PostgreSQL", "gRPC"], [5432, 9090], "privileged", 20, "Allow core services database queries"),
    ("POL-008", "Workforce to Core Services", "workforce", "core-services", "allow", ["HTTPS", "DNS", "SSH"], [443, 53, 22], "internal", 30, "Allow workforce access to core services"),
    ("POL-009", "Workforce to Perimeter VPN", "workforce", "perimeter", "restrict", ["HTTPS", "TLS"], [443], "internal", 40, "Restricted workforce VPN gateway access"),
    ("POL-010", "Deny Workforce to Data Vault", "workforce", "data-vault", "deny", [], [], "privileged", 10, "Prohibit direct workforce access to data vault"),
    ("POL-011", "Deny Perimeter to Data Vault", "perimeter", "data-vault", "deny", [], [], "privileged", 10, "Prohibit direct perimeter access to data vault"),
)


def ensure_default_policies(db: Session, commit: bool = False) -> int:
    """Idempotently seed default enterprise zone-to-zone segmentation policies."""
    zones = {z.code: z.id for z in db.scalars(select(NetworkZone)).all()}
    if not zones:
        return 0
    existing = set(db.scalars(select(SegmentationPolicy.rule_uid)).all())
    created = 0
    for uid, name, src_code, dst_code, action, protos, ports, trust, prio, desc in DEFAULT_POLICY_SPECS:
        if uid in existing or src_code not in zones or dst_code not in zones:
            continue
        db.add(
            SegmentationPolicy(
                rule_uid=uid,
                name=name,
                source_zone_id=zones[src_code],
                target_zone_id=zones[dst_code],
                action=action,
                allowed_protocols=list(protos),
                allowed_ports=list(ports),
                min_trust_level=trust,
                priority=prio,
                enabled=True,
                description=desc,
            )
        )
        created += 1
    if created:
        if commit:
            db.commit()
        else:
            db.flush()
    return created
