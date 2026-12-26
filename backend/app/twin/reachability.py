"""Bounded enterprise network reachability engine (BFS, O(V + E), max 6 hops)."""

from __future__ import annotations

from collections import deque
from dataclasses import asdict, dataclass
from typing import Any, Literal, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.sentinel import NetworkConnection, NetworkNode, SegmentationPolicy
from app.twin.policy import evaluate_policy

ReachabilityMode = Literal["effective", "permitted_only", "policy_compliant"]
VALID_MODES = {"effective", "permitted_only", "policy_compliant"}
HARD_MAX_HOPS = 6
MAX_RETURNED_PATHS = 20
MAX_EXCLUSIONS = 25


@dataclass(frozen=True)
class ReachabilityEdgeStep:
    connection_id: int
    source_code: str
    target_code: str
    direction: str
    policy_status: str
    enforcement_state: str
    allowed_protocols: list[str]
    allowed_ports: list[int]
    is_legacy: bool


@dataclass(frozen=True)
class ReachabilityPath:
    hop_count: int
    node_codes: list[str]
    connection_ids: list[int]
    edges: list[ReachabilityEdgeStep]


@dataclass(frozen=True)
class ReachabilityResult:
    source_code: str | None
    destination_code: str | None
    mode: str
    reachable: bool
    max_hops_applied: int
    paths: list[ReachabilityPath]
    exclusions: list[dict[str, Any]]
    query_count_note: str = "Bulk O(1) SQL load (2-3 queries)"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _resolve_node(identifier: int | str, by_id: dict[int, NetworkNode], by_code: dict[str, NetworkNode]) -> NetworkNode | None:
    if isinstance(identifier, int):
        return by_id.get(identifier)
    raw = str(identifier).strip()
    if raw.isdigit():
        return by_id.get(int(raw))
    return by_code.get(raw)


def _matches_protocol_port(
    conn: NetworkConnection, protocol: str | None, destination_port: int | None
) -> tuple[bool, str | None]:
    protos = {str(p).strip().upper() for p in (conn.allowed_protocols or []) if str(p).strip()}
    ports = {int(p) for p in (conn.allowed_ports or [])}
    if protocol is not None:
        if not protos or protocol.strip().upper() not in protos:
            return False, f"protocol '{protocol}' not allowed by connection"
    if destination_port is not None:
        if not ports or int(destination_port) not in ports:
            return False, f"port {destination_port} not allowed by connection"
    return True, None


def _is_restricted_edge_compliant(
    db: Session,
    conn: NetworkConnection,
    src_node: NetworkNode,
    dst_node: NetworkNode,
    protocol: str | None,
    destination_port: int | None,
    policies: Sequence[SegmentationPolicy],
) -> tuple[bool, str | None]:
    if protocol is not None and destination_port is not None:
        res = evaluate_policy(
            db,
            source_node=src_node,
            destination_node=dst_node,
            protocol=protocol,
            destination_port=destination_port,
            direction=conn.direction,
            source_trust_level=conn.trust_level,
            current_enforcement_state=conn.enforcement_state,
            policies=policies,
        )
        if res.policy_status in ("permitted", "restricted"):
            return True, None
        return False, res.violation_reason or "restricted edge failed policy evaluation"

    protos = [str(p).strip() for p in (conn.allowed_protocols or []) if str(p).strip()]
    ports = [int(p) for p in (conn.allowed_ports or [])]
    if not protos or not ports:
        return False, "restricted edge lacks protocol/port metadata"

    check_proto = protocol.strip() if protocol else protos[0]
    check_port = int(destination_port) if destination_port is not None else ports[0]
    res = evaluate_policy(
        db,
        source_node=src_node,
        destination_node=dst_node,
        protocol=check_proto,
        destination_port=check_port,
        direction=conn.direction,
        source_trust_level=conn.trust_level,
        current_enforcement_state=conn.enforcement_state,
        policies=policies,
    )
    if res.policy_status in ("permitted", "restricted"):
        return True, None
    return False, res.violation_reason or "restricted edge failed policy evaluation"


def compute_reachability(
    db: Session,
    *,
    source: int | str,
    destination: int | str,
    mode: ReachabilityMode = "effective",
    protocol: str | None = None,
    destination_port: int | None = None,
    max_hops: int = 4,
    max_paths: int = 5,
) -> ReachabilityResult:
    """Compute bounded BFS reachability between two assets in O(V + E) time."""
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported reachability mode '{mode}'. Expected one of {sorted(VALID_MODES)}.")

    hops_cap = min(HARD_MAX_HOPS, max(1, int(max_hops)))
    paths_cap = min(MAX_RETURNED_PATHS, max(1, int(max_paths)))

    nodes = list(db.scalars(select(NetworkNode)).all())
    by_id = {n.id: n for n in nodes}
    by_code = {n.code: n for n in nodes}

    src_node = _resolve_node(source, by_id, by_code)
    dst_node = _resolve_node(destination, by_id, by_code)
    if src_node is None or dst_node is None:
        return ReachabilityResult(
            source_code=src_node.code if src_node else None,
            destination_code=dst_node.code if dst_node else None,
            mode=mode,
            reachable=False,
            max_hops_applied=hops_cap,
            paths=[],
            exclusions=[{"reason": "Source or destination node not found"}],
        )

    if src_node.status == "isolated" or dst_node.status == "isolated":
        return ReachabilityResult(
            source_code=src_node.code,
            destination_code=dst_node.code,
            mode=mode,
            reachable=False,
            max_hops_applied=hops_cap,
            paths=[],
            exclusions=[{"reason": "Source or destination node is isolated"}],
        )

    if src_node.id == dst_node.id:
        return ReachabilityResult(
            source_code=src_node.code,
            destination_code=dst_node.code,
            mode=mode,
            reachable=True,
            max_hops_applied=hops_cap,
            paths=[ReachabilityPath(hop_count=0, node_codes=[src_node.code], connection_ids=[], edges=[])],
            exclusions=[],
        )

    connections = list(db.scalars(select(NetworkConnection).order_by(NetworkConnection.id)).all())
    policies: list[SegmentationPolicy] = []
    if mode == "policy_compliant":
        policies = list(
            db.scalars(
                select(SegmentationPolicy)
                .where(SegmentationPolicy.enabled.is_(True))
                .order_by(SegmentationPolicy.priority.asc(), SegmentationPolicy.id.asc())
            ).all()
        )

    adjacency: dict[int, list[tuple[int, NetworkConnection]]] = {}
    exclusions: list[dict[str, Any]] = []

    def add_exclusion(conn_id: int, reason: str) -> None:
        if len(exclusions) < MAX_EXCLUSIONS:
            exclusions.append({"connection_id": conn_id, "reason": reason})

    for conn in connections:
        if not conn.active:
            add_exclusion(conn.id, "inactive connection")
            continue
        if conn.enforcement_state == "blocked":
            add_exclusion(conn.id, "enforcement_state is blocked")
            continue

        s_node = by_id.get(conn.source_id)
        d_node = by_id.get(conn.target_id)
        if s_node is None or d_node is None:
            continue
        if s_node.status == "isolated" or d_node.status == "isolated":
            add_exclusion(conn.id, "endpoint node is isolated")
            continue

        proto_ok, proto_reason = _matches_protocol_port(conn, protocol, destination_port)
        if not proto_ok:
            add_exclusion(conn.id, proto_reason or "protocol/port filter mismatch")
            continue

        if mode == "effective":
            if conn.enforcement_state not in ("unblocked", "restricted"):
                add_exclusion(conn.id, f"enforcement_state '{conn.enforcement_state}' excluded")
                continue
        elif mode == "permitted_only":
            if conn.policy_status != "permitted":
                add_exclusion(conn.id, f"policy_status '{conn.policy_status}' excluded in permitted_only mode")
                continue
        elif mode == "policy_compliant":
            if conn.policy_status in ("prohibited", "unclassified"):
                add_exclusion(conn.id, f"policy_status '{conn.policy_status}' excluded in policy_compliant mode")
                continue
            if conn.policy_status == "restricted":
                ok, reason = _is_restricted_edge_compliant(
                    db, conn, s_node, d_node, protocol, destination_port, policies
                )
                if not ok:
                    add_exclusion(conn.id, reason or "restricted edge non-compliant")
                    continue

        adjacency.setdefault(conn.source_id, []).append((conn.target_id, conn))
        # Respect direction explicitly: only bidirectional edges traverse in reverse.
        if conn.direction == "bidirectional":
            adjacency.setdefault(conn.target_id, []).append((conn.source_id, conn))

    found_paths: list[ReachabilityPath] = []
    # Track best hop depth per node to prevent exponential blowup on dense graphs while allowing multiple shortest paths.
    best_depth: dict[int, int] = {src_node.id: 0}
    queue: deque[tuple[int, list[int], list[ReachabilityEdgeStep]]] = deque(
        [(src_node.id, [src_node.id], [])]
    )

    while queue and len(found_paths) < paths_cap:
        curr_id, node_path, edge_steps = queue.popleft()
        curr_hops = len(edge_steps)
        if curr_hops >= hops_cap:
            continue

        for next_id, conn in adjacency.get(curr_id, ()):
            if next_id in node_path:
                continue
            next_hops = curr_hops + 1
            prev_best = best_depth.get(next_id)
            if prev_best is not None and next_hops > prev_best:
                continue

            step = ReachabilityEdgeStep(
                connection_id=conn.id,
                source_code=by_id[curr_id].code,
                target_code=by_id[next_id].code,
                direction=conn.direction,
                policy_status=conn.policy_status,
                enforcement_state=conn.enforcement_state,
                allowed_protocols=list(conn.allowed_protocols or []),
                allowed_ports=list(conn.allowed_ports or []),
                is_legacy=conn.is_legacy,
            )
            new_nodes = [*node_path, next_id]
            new_edges = [*edge_steps, step]

            if next_id == dst_node.id:
                found_paths.append(
                    ReachabilityPath(
                        hop_count=next_hops,
                        node_codes=[by_id[nid].code for nid in new_nodes],
                        connection_ids=[e.connection_id for e in new_edges],
                        edges=new_edges,
                    )
                )
                if len(found_paths) >= paths_cap:
                    break
                continue

            if prev_best is None or next_hops < prev_best:
                best_depth[next_id] = next_hops
            queue.append((next_id, new_nodes, new_edges))

    return ReachabilityResult(
        source_code=src_node.code,
        destination_code=dst_node.code,
        mode=mode,
        reachable=len(found_paths) > 0,
        max_hops_applied=hops_cap,
        paths=found_paths,
        exclusions=exclusions,
    )
