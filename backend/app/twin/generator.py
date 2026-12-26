"""Deterministic Enterprise Digital Twin generator for 128 to 1,000+ assets."""

from __future__ import annotations

import ipaddress
from typing import Any

import numpy as np
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.sentinel import (
    Department,
    NetworkConnection,
    NetworkNode,
    NetworkSubnet,
    NetworkZone,
    TopologySnapshot,
)

TOPOLOGY_SPEC_VERSION = "2.0.0"

DEFAULT_COMPOSITION: tuple[tuple[str, int, int], ...] = (
    ("gateway", 6, 0),
    ("cloud", 14, 1),
    ("server", 28, 2),
    ("database", 24, 3),
    ("endpoint", 56, 4),
)

PREFIXES = {"gateway": "GW", "cloud": "CLD", "server": "SRV", "database": "DB", "endpoint": "EPT"}
CRITICALITY = {"gateway": 5, "cloud": 4, "server": 4, "database": 5, "endpoint": 2}
EXPOSURE = {"gateway": 0.85, "cloud": 0.65, "server": 0.50, "database": 0.35, "endpoint": 0.40}

DEPARTMENT_SPECS = (
    ("DEPT-SEC", "Security Operations", "Cyber Defense", "Elena Vance", "secops@nexus-sentinel.local", 5),
    ("DEPT-IAM", "Identity & Access", "Security & Identity", "Marcus Sterling", "iam@nexus-sentinel.local", 5),
    ("DEPT-OPS", "Cloud & Infrastructure", "Core Platform", "Priya Nair", "infra@nexus-sentinel.local", 5),
    ("DEPT-ENG", "Platform Engineering", "Product Engineering", "Devon Brooks", "eng@nexus-sentinel.local", 4),
    ("DEPT-FIN", "Corporate Finance", "Finance & Risk", "claire.chen", "finance@nexus-sentinel.local", 4),
    ("DEPT-EXEC", "Executive Leadership", "Corporate", "Arthur Pendelton", "exec@nexus-sentinel.local", 3),
)

ZONE_SPECS = (
    ("perimeter", "Perimeter DMZ", 2, "10.10.0.0/20", "dmz_filtered", "External ingress gateways, WAFs, and VPN concentrators."),
    ("cloud-fabric", "Cloud Fabric", 3, "10.20.0.0/20", "zero_trust_mesh", "Cloud API gateways, Kubernetes ingress, and SaaS connectors."),
    ("core-services", "Core Services", 4, "10.30.0.0/20", "zero_trust_mesh", "Internal identity, ERP, CI/CD, and application servers."),
    ("data-vault", "Data Vault", 5, "10.40.0.0/20", "restricted_vault", "Restricted transactional databases, warehouses, and key vaults."),
    ("workforce", "Workforce Network", 1, "10.50.0.0/16", "workforce_egress", "Corporate endpoints segmented from direct data-vault access."),
)

SUBNET_SPECS = (
    ("perimeter", "10.10.1.0/24", 101, "DMZ Edge Ingress"),
    ("cloud-fabric", "10.20.0.0/23", 201, "Cloud Public Ingress"),
    ("cloud-fabric", "10.20.2.0/23", 202, "Cloud Service Mesh"),
    ("core-services", "10.30.0.0/22", 301, "Core Identity & Auth"),
    ("core-services", "10.30.4.0/22", 302, "Core Business Apps"),
    ("data-vault", "10.40.0.0/22", 401, "Primary OLTP Vault"),
    ("data-vault", "10.40.4.0/22", 402, "Analytics & Secret Vault"),
    ("workforce", "10.50.0.0/22", 501, "Engineering Workstations"),
    ("workforce", "10.50.4.0/22", 502, "Finance & Operations Endpoints"),
    ("workforce", "10.50.8.0/22", 503, "Executive & General Endpoints"),
)

NODE_TYPE_ZONE = {
    "gateway": "perimeter",
    "cloud": "cloud-fabric",
    "server": "core-services",
    "database": "data-vault",
    "endpoint": "workforce",
}

ROLE_TEMPLATES: dict[str, tuple[tuple[str, str, list[str], str], ...]] = {
    "gateway": (
        ("edge-fw", "VyOS 1.4", ["perimeter-firewall", "bgp-edge"], "DEPT-OPS"),
        ("waf-gw", "NGINX Plus / Alpine", ["waf", "tls-terminator"], "DEPT-SEC"),
        ("vpn-gw", "StrongSwan / Ubuntu 24.04", ["vpn-concentrator", "mfa-relay"], "DEPT-IAM"),
    ),
    "cloud": (
        ("api-gw", "Amazon Linux 2023", ["api-gateway", "rate-limiter"], "DEPT-OPS"),
        ("k8s-ing", "Talos Linux 1.7", ["k8s-ingress", "envoy-proxy"], "DEPT-ENG"),
        ("saas-brk", "Ubuntu 24.04 LTS", ["saas-connector", "webhook-relay"], "DEPT-OPS"),
    ),
    "server": (
        ("idp-auth", "Ubuntu 24.04 LTS", ["auth-idp", "ldap", "oidc-provider"], "DEPT-IAM"),
        ("erp-app", "RHEL 9.4", ["erp-core", "grpc-api"], "DEPT-FIN"),
        ("ci-runner", "Debian 12", ["ci-cd", "artifact-registry"], "DEPT-ENG"),
        ("siem-col", "Ubuntu 24.04 LTS", ["telemetry-collector", "syslog-ng"], "DEPT-SEC"),
    ),
    "database": (
        ("pg-vault", "Debian 12", ["postgresql-primary", "oltp-store"], "DEPT-FIN"),
        ("dw-store", "Ubuntu 24.04 LTS", ["analytics-dw", "parquet-engine"], "DEPT-ENG"),
        ("kms-hsm", "Hardened Debian 12", ["secret-vault", "kms-signer"], "DEPT-IAM"),
    ),
    "endpoint": (
        ("eng-ws", "macOS 15.1", ["developer-workstation", "ssh-client"], "DEPT-ENG"),
        ("fin-ws", "Windows 11 Enterprise", ["finance-terminal", "erp-client"], "DEPT-FIN"),
        ("sec-ws", "Ubuntu 24.04 Desktop", ["soc-console", "edr-agent"], "DEPT-SEC"),
        ("exec-ws", "macOS 15.1", ["executive-laptop", "sso-client"], "DEPT-EXEC"),
    ),
}

EDGE_POLICIES: dict[tuple[str, str], tuple[list[str], list[int], str, str, str]] = {
    ("gateway", "cloud"): (["HTTPS", "TLS"], [443, 8443], "bidirectional", "perimeter_ingress", "dmz"),
    ("gateway", "gateway"): (["TLS", "gRPC"], [443, 179], "bidirectional", "ha_failover", "dmz"),
    ("cloud", "cloud"): (["gRPC", "TLS"], [443, 9090], "bidirectional", "mesh_sync", "internal"),
    ("cloud", "server"): (["HTTPS", "gRPC"], [443, 8443], "bidirectional", "api_upstream", "internal"),
    ("cloud", "database"): (["PostgreSQL"], [5432], "unidirectional", "cloud_data_query", "privileged"),
    ("server", "server"): (["gRPC", "HTTPS"], [443, 9090], "bidirectional", "service_mesh", "internal"),
    ("server", "database"): (["PostgreSQL", "gRPC"], [5432, 9090], "unidirectional", "data_query", "privileged"),
    ("endpoint", "gateway"): (["HTTPS", "TLS"], [443], "unidirectional", "vpn_tunnel", "internal"),
    ("endpoint", "server"): (["HTTPS", "DNS", "SSH"], [443, 53, 22], "unidirectional", "workforce_access", "internal"),
}


def _ensure_reference_entities(db: Session) -> tuple[dict[str, Department], dict[str, NetworkZone], dict[str, list[NetworkSubnet]]]:
    dept_map = {d.code: d for d in db.scalars(select(Department)).all()}
    for code, name, bu, owner_name, owner_email, crit in DEPARTMENT_SPECS:
        if code not in dept_map:
            dept = Department(
                code=code,
                name=name,
                business_unit=bu,
                owner_name=owner_name,
                owner_email=owner_email,
                criticality_tier=crit,
            )
            db.add(dept)
            dept_map[code] = dept

    zone_map = {z.code: z for z in db.scalars(select(NetworkZone)).all()}
    for code, name, level, cidr_block, policy, desc in ZONE_SPECS:
        if code not in zone_map:
            zone = NetworkZone(
                code=code,
                name=name,
                security_level=level,
                cidr_block=cidr_block,
                isolation_policy=policy,
                description=desc,
            )
            db.add(zone)
            zone_map[code] = zone
    db.flush()

    subnet_by_cidr = {s.cidr: s for s in db.scalars(select(NetworkSubnet)).all()}
    subnets_by_zone: dict[str, list[NetworkSubnet]] = {z: [] for z in zone_map}
    for zone_code, cidr, vlan_id, name in SUBNET_SPECS:
        subnet = subnet_by_cidr.get(cidr)
        if subnet is None:
            net = ipaddress.ip_network(cidr)
            gateway_ip = str(next(net.hosts()))
            subnet = NetworkSubnet(
                zone_id=zone_map[zone_code].id,
                cidr=cidr,
                vlan_id=vlan_id,
                name=name,
                gateway_ip=gateway_ip,
            )
            db.add(subnet)
            subnet_by_cidr[cidr] = subnet
        subnets_by_zone.setdefault(zone_code, []).append(subnet)
    db.flush()
    return dept_map, zone_map, subnets_by_zone


def _mac_for(tier: int, ordinal: int) -> str:
    return f"02:4e:53:{tier:02x}:{(ordinal >> 8) & 0xff:02x}:{ordinal & 0xff:02x}"


def _build_node_metadata(
    node_type: str,
    tier: int,
    index: int,
    zone_code: str,
    dept_map: dict[str, Department],
    subnet: NetworkSubnet,
    host_offset: int,
) -> dict[str, Any]:
    templates = ROLE_TEMPLATES[node_type]
    role_slug, os_name, roles, dept_code = templates[(index - 1) % len(templates)]
    dept = dept_map[dept_code]
    net = ipaddress.ip_network(subnet.cidr)
    # Reserve .1 for gateway_ip and start host IPs at .10
    ip_addr = str(ipaddress.IPv4Address(int(net.network_address) + 10 + host_offset))
    prefix = PREFIXES[node_type]
    zone_short = zone_code.split("-")[0]
    return {
        "asset_uid": f"AST-{prefix}-{index:04d}",
        "hostname": f"{role_slug}-{prefix.lower()}-{index:03d}.{zone_short}.nexus.local",
        "mac_address": _mac_for(tier, index),
        "os_name": os_name,
        "service_roles": list(roles),
        "lifecycle_status": "active",
        "owner": dept.owner_name,
        "department_id": dept.id,
        "zone_id": subnet.zone_id,
        "subnet_id": subnet.id,
        "synthetic_ip": ip_addr,
    }


def _policy_for_edge(src_type: str, dst_type: str) -> tuple[list[str], list[int], str, str, str]:
    if (src_type, dst_type) in EDGE_POLICIES:
        return EDGE_POLICIES[(src_type, dst_type)]
    if (dst_type, src_type) in EDGE_POLICIES:
        return EDGE_POLICIES[(dst_type, src_type)]
    return (["HTTPS"], [443], "bidirectional", "service_traffic", "internal")


def seed_enterprise_twin(
    db: Session,
    seed: int = 42,
    composition: tuple[tuple[str, int, int], ...] | None = None,
) -> list[NetworkNode]:
    """Deterministically seed enterprise departments, zones, subnets, nodes, and policy-compliant links."""
    rng = np.random.default_rng(seed)
    comp = composition or DEFAULT_COMPOSITION
    dept_map, zone_map, subnets_by_zone = _ensure_reference_entities(db)

    subnet_offsets: dict[int, int] = {s.id: 0 for subs in subnets_by_zone.values() for s in subs}
    nodes: list[NetworkNode] = []
    by_type: dict[str, list[NetworkNode]] = {}

    for node_type, count, tier in comp:
        by_type[node_type] = []
        zone_code = NODE_TYPE_ZONE[node_type]
        zone_subnets = subnets_by_zone[zone_code]
        for i in range(1, count + 1):
            subnet = zone_subnets[(i - 1) % len(zone_subnets)]
            offset = subnet_offsets[subnet.id]
            subnet_offsets[subnet.id] = offset + 1
            meta = _build_node_metadata(node_type, tier, i, zone_code, dept_map, subnet, offset)
            node = NetworkNode(
                code=f"NS-{PREFIXES[node_type]}-{i:03d}",
                name=f"{node_type.title()} Node {i:03d}",
                node_type=node_type,
                status="healthy",
                zone=zone_code,
                criticality=CRITICALITY[node_type],
                exposure=EXPOSURE[node_type],
                risk_score=round(float(rng.uniform(3.0, 12.0)), 2),
                tier=tier,
                **meta,
            )
            nodes.append(node)
            by_type[node_type].append(node)

    db.add_all(nodes)
    db.flush()

    # Bind primary gateway node to each subnet for topology traceability.
    gateways = by_type.get("gateway", [])
    if gateways:
        all_subnets = [s for subs in subnets_by_zone.values() for s in subs]
        for idx, subnet in enumerate(all_subnets):
            subnet.gateway_node_id = gateways[idx % len(gateways)].id

    pair_keys: set[tuple[int, int]] = set()
    connections: list[NetworkConnection] = []

    def link(src: NetworkNode, dst: NetworkNode) -> None:
        if src.id == dst.id:
            return
        # Segmentation rule: never create direct workforce <-> data-vault edges.
        if {src.node_type, dst.node_type} == {"endpoint", "database"}:
            return
        key = (min(src.id, dst.id), max(src.id, dst.id))
        if key in pair_keys:
            return
        pair_keys.add(key)
        protocols, ports, direction, purpose, trust = _policy_for_edge(src.node_type, dst.node_type)
        connections.append(
            NetworkConnection(
                source_id=src.id,
                target_id=dst.id,
                link_type="backbone" if src.tier <= 1 else "service",
                bandwidth_mbps=int(rng.choice([1000, 2000, 10000])),
                latency_ms=round(float(rng.uniform(0.8, 8.0)), 2),
                active=True,
                allowed_protocols=protocols,
                allowed_ports=ports,
                direction=direction,
                purpose=purpose,
                trust_level=trust,
            )
        )

    # Hierarchical, policy-compliant connectivity:
    # - gateway <-> cloud
    # - cloud <-> server
    # - server -> database (and limited cloud -> database)
    # - endpoint -> server (primary) and occasional endpoint -> gateway (VPN)
    for cld in by_type.get("cloud", []):
        for gw in rng.choice(gateways, size=min(2, len(gateways)), replace=False):
            link(gw, cld)

    clouds = by_type.get("cloud", [])
    servers = by_type.get("server", [])
    databases = by_type.get("database", [])
    endpoints = by_type.get("endpoint", [])

    for srv in servers:
        if clouds:
            for cld in rng.choice(clouds, size=min(2, len(clouds)), replace=False):
                link(cld, srv)
        if len(servers) > 2 and rng.random() < 0.25:
            link(srv, servers[int(rng.integers(0, len(servers)))])

    for db_node in databases:
        if servers:
            for srv in rng.choice(servers, size=min(2, len(servers)), replace=False):
                link(srv, db_node)
        if clouds and rng.random() < 0.25:
            link(clouds[int(rng.integers(0, len(clouds)))], db_node)

    for ept in endpoints:
        if servers:
            for srv in rng.choice(servers, size=min(2, len(servers)), replace=False):
                link(ept, srv)
        if gateways and rng.random() < 0.20:
            link(ept, gateways[int(rng.integers(0, len(gateways)))])

    for idx in range(len(gateways) - 1):
        link(gateways[idx], gateways[idx + 1])

    db.add_all(connections)
    db.flush()

    db.add(
        TopologySnapshot(
            version=TOPOLOGY_SPEC_VERSION,
            seed=seed,
            node_count=len(nodes),
            connection_count=len(connections),
            parameters={
                "composition": [[nt, cnt, tier] for nt, cnt, tier in comp],
                "departments": len(dept_map),
                "zones": len(zone_map),
                "subnets": sum(len(v) for v in subnets_by_zone.values()),
            },
        )
    )
    db.commit()
    return nodes


def backfill_enterprise_twin(db: Session, seed: int = 42) -> None:
    """Non-destructively populate missing Phase 2 twin metadata on an existing database.

    Preserves every existing non-null/non-empty field (including custom synthetic_ip,
    hostname, asset_uid, mac_address, owner, department_id, zone_id, subnet_id) and
    avoids UID/IP/MAC collisions on partially populated databases.
    """
    dept_map, zone_map, subnets_by_zone = _ensure_reference_entities(db)
    nodes = list(db.scalars(select(NetworkNode).order_by(NetworkNode.tier, NetworkNode.id)).all())
    all_subnets = [s for subs in subnets_by_zone.values() for s in subs]
    subnet_by_id = {s.id: s for s in all_subnets}

    used_uids: set[str] = {n.asset_uid for n in nodes if n.asset_uid}
    used_ips: set[str] = {n.synthetic_ip for n in nodes if n.synthetic_ip}
    used_macs: set[str] = {n.mac_address for n in nodes if n.mac_address}
    subnet_offsets: dict[int, int] = {s.id: 0 for s in all_subnets}
    type_counters: dict[str, int] = {}

    gateways = [n for n in nodes if n.node_type == "gateway"]
    if gateways:
        for idx, sub in enumerate(all_subnets):
            if sub.gateway_node_id is None:
                sub.gateway_node_id = gateways[idx % len(gateways)].id

    def next_free_uid(prefix: str, start_idx: int) -> str:
        cand = start_idx
        while True:
            uid = f"AST-{prefix}-{cand:04d}"
            if uid not in used_uids:
                used_uids.add(uid)
                return uid
            cand += 1

    def next_free_ip(subnet: NetworkSubnet) -> str:
        net = ipaddress.ip_network(subnet.cidr)
        offset = subnet_offsets[subnet.id]
        base = int(net.network_address) + 10
        broadcast = int(net.broadcast_address)
        while base + offset < broadcast:
            ip_str = str(ipaddress.IPv4Address(base + offset))
            offset += 1
            if ip_str not in used_ips:
                subnet_offsets[subnet.id] = offset
                used_ips.add(ip_str)
                return ip_str
        subnet_offsets[subnet.id] = offset
        return str(ipaddress.IPv4Address(base))

    def next_free_mac(tier: int, start_idx: int) -> str:
        cand = start_idx
        while True:
            mac = _mac_for(tier, cand)
            if mac not in used_macs:
                used_macs.add(mac)
                return mac
            cand += 1

    for node in nodes:
        type_counters[node.node_type] = type_counters.get(node.node_type, 0) + 1
        idx = type_counters[node.node_type]
        zone_code = NODE_TYPE_ZONE.get(node.node_type, "core-services")
        zone_obj = zone_map[zone_code]
        zone_subs = subnets_by_zone[zone_code]
        templates = ROLE_TEMPLATES.get(node.node_type, ROLE_TEMPLATES["server"])
        role_slug, os_name, roles, dept_code = templates[(idx - 1) % len(templates)]
        dept = dept_map[dept_code]
        prefix = PREFIXES.get(node.node_type, "AST")
        zone_short = zone_code.split("-")[0]

        if node.zone_id is None:
            node.zone_id = zone_obj.id

        subnet = subnet_by_id.get(node.subnet_id) if node.subnet_id is not None else None
        if subnet is None:
            subnet = zone_subs[(idx - 1) % len(zone_subs)]
            node.subnet_id = subnet.id

        if node.department_id is None:
            node.department_id = dept.id
        if not node.owner:
            node.owner = dept.owner_name
        if node.asset_uid is None:
            node.asset_uid = next_free_uid(prefix, idx)
        if not node.synthetic_ip:
            node.synthetic_ip = next_free_ip(subnet)
        if not node.hostname:
            node.hostname = f"{role_slug}-{prefix.lower()}-{idx:03d}.{zone_short}.nexus.local"
        if not node.mac_address:
            node.mac_address = next_free_mac(node.tier, idx)
        if not node.os_name:
            node.os_name = os_name
        if not node.service_roles:
            node.service_roles = list(roles)
        if not node.lifecycle_status:
            node.lifecycle_status = "active"

    node_types = {n.id: n.node_type for n in nodes}
    for conn in db.scalars(select(NetworkConnection)).all():
        if not conn.allowed_protocols:
            src_t = node_types.get(conn.source_id, "server")
            dst_t = node_types.get(conn.target_id, "server")
            protocols, ports, direction, purpose, trust = _policy_for_edge(src_t, dst_t)
            conn.allowed_protocols = protocols
            conn.allowed_ports = ports
            conn.direction = direction
            conn.purpose = purpose
            conn.trust_level = trust

    if (db.scalar(select(func.count(TopologySnapshot.id))) or 0) == 0:
        conn_count = db.scalar(select(func.count(NetworkConnection.id))) or 0
        db.add(
            TopologySnapshot(
                version=TOPOLOGY_SPEC_VERSION,
                seed=seed,
                node_count=len(nodes),
                connection_count=int(conn_count),
                parameters={"backfilled": True, "departments": len(dept_map), "zones": len(zone_map)},
            )
        )
    db.commit()
