"""Phase 2A tests: Enterprise Digital Twin models, deterministic seeding, APIs, scale, and migration 0003."""

from __future__ import annotations

import ipaddress
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, event, func, inspect, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.sentinel import (
    Department,
    NetworkConnection,
    NetworkNode,
    NetworkSubnet,
    NetworkZone,
    TopologySnapshot,
)
from app.services.queries import build_topology, list_departments_out, list_subnets_out, list_zones_out
from app.services.seed import ensure_seeded, reset_and_reseed
from app.twin.generator import TOPOLOGY_SPEC_VERSION, backfill_enterprise_twin, seed_enterprise_twin


@contextmanager
def count_queries(engine):
    counts = {"queries": 0}

    def before(_conn, _cursor, _stmt, _params, _ctx, _exec):
        counts["queries"] += 1

    event.listen(engine, "before_cursor_execute", before)
    try:
        yield counts
    finally:
        event.remove(engine, "before_cursor_execute", before)


def test_enterprise_twin_metadata_and_segmentation(db):
    nodes = list(db.scalars(select(NetworkNode).order_by(NetworkNode.id)).all())
    assert len(nodes) == 128

    codes = {n.code for n in nodes}
    for required in ("NS-GW-001", "NS-CLD-002", "NS-SRV-003", "NS-DB-002", "NS-EPT-014"):
        assert required in codes

    subnets = {s.id: s for s in db.scalars(select(NetworkSubnet)).all()}
    assert len(subnets) == 10
    assert (db.scalar(select(func.count(Department.id))) or 0) == 6
    assert (db.scalar(select(func.count(NetworkZone.id))) or 0) == 5

    macs = set()
    uids = set()
    for node in nodes:
        assert node.asset_uid and node.asset_uid not in uids
        uids.add(node.asset_uid)
        assert node.hostname and node.hostname.endswith(".nexus.local")
        assert node.mac_address and node.mac_address not in macs
        macs.add(node.mac_address)
        assert node.os_name
        assert isinstance(node.service_roles, list) and len(node.service_roles) >= 1
        assert node.lifecycle_status == "active"
        assert node.department_id is not None
        assert node.zone_id is not None
        assert node.subnet_id in subnets
        net = ipaddress.ip_network(subnets[node.subnet_id].cidr)
        assert ipaddress.IPv4Address(node.synthetic_ip) in net

    node_types = {n.id: n.node_type for n in nodes}
    connections = list(db.scalars(select(NetworkConnection)).all())
    assert len(connections) > 128
    for conn in connections:
        assert len(conn.allowed_protocols) >= 1
        assert len(conn.allowed_ports) >= 1
        assert conn.direction in ("unidirectional", "bidirectional")
        assert conn.purpose
        assert conn.trust_level in ("untrusted", "dmz", "internal", "privileged")
        # Segmentation rule: no direct endpoint <-> database edges
        assert {node_types[conn.source_id], node_types[conn.target_id]} != {"endpoint", "database"}


def test_deterministic_seed_reproducibility(db):
    reset_and_reseed(db, seed=42)
    snap1 = [
        (n.code, n.asset_uid, n.hostname, n.mac_address, n.synthetic_ip, n.department_id, n.subnet_id)
        for n in db.scalars(select(NetworkNode).order_by(NetworkNode.code)).all()
    ]
    reset_and_reseed(db, seed=42)
    snap2 = [
        (n.code, n.asset_uid, n.hostname, n.mac_address, n.synthetic_ip, n.department_id, n.subnet_id)
        for n in db.scalars(select(NetworkNode).order_by(NetworkNode.code)).all()
    ]
    assert snap1 == snap2


def test_phase2a_readonly_endpoints_and_query_counts(client, test_engine):
    for path in (
        "/api/v1/network/zones",
        "/api/v1/network/subnets",
        "/api/v1/network/subnets?zone_code=data-vault",
        "/api/v1/network/departments",
        "/api/v1/network/topology/metadata",
        "/api/v1/network/topology",
        "/api/v1/network/nodes?page_size=128",
    ):
        with count_queries(test_engine) as counter:
            res = client.get(path)
        assert res.status_code == 200, f"{path} failed: {res.text}"
        assert counter["queries"] <= 8, f"{path} executed {counter['queries']} queries"

    zones = client.get("/api/v1/network/zones").json()
    assert zones["total"] == 5
    assert sum(z["node_count"] for z in zones["items"]) == 128

    subnets = client.get("/api/v1/network/subnets?zone_code=data-vault").json()
    assert subnets["pagination"]["total"] == 2
    assert all(s["zone_code"] == "data-vault" for s in subnets["items"])

    depts = client.get("/api/v1/network/departments").json()
    assert depts["total"] == 6
    assert sum(d["asset_count"] for d in depts["items"]) == 128

    meta = client.get("/api/v1/network/topology/metadata").json()
    assert meta["version"] == TOPOLOGY_SPEC_VERSION
    assert meta["node_count"] == 128
    assert meta["seed"] == 42


def test_empty_database_twin_queries_safe(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'empty.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)
    with Sess() as empty_db:
        assert list_zones_out(empty_db) == []
        assert list_subnets_out(empty_db) == ([], 0)
        assert list_departments_out(empty_db) == []
        topo = build_topology(empty_db)
        assert topo == {"nodes": [], "connections": []}
    eng.dispose()


def test_scale_600_assets_generation(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'scale.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)
    scale_comp = (
        ("gateway", 16, 0),
        ("cloud", 60, 1),
        ("server", 140, 2),
        ("database", 104, 3),
        ("endpoint", 280, 4),
    )
    with Sess() as sdb:
        nodes = seed_enterprise_twin(sdb, seed=99, composition=scale_comp)
        assert len(nodes) == 600
        topo = build_topology(sdb)
        assert len(topo["nodes"]) == 600
        assert len(topo["connections"]) > 600
        snap = sdb.scalar(select(TopologySnapshot).order_by(TopologySnapshot.id.desc()))
        assert snap is not None and snap.node_count == 600
    eng.dispose()


def test_phase2a_migration_upgrade_and_downgrade(tmp_path):
    backend_dir = Path(__file__).resolve().parents[1]
    db_url = f"sqlite:///{tmp_path / 'mig2a.db'}"
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    with patch("app.core.config.Settings.effective_database_url", new=db_url):
        command.upgrade(cfg, "c8a12f4e9102")
        eng = create_engine(db_url)
        insp = inspect(eng)
        assert "departments" not in insp.get_table_names()
        eng.dispose()

        command.upgrade(cfg, "head")
        eng = create_engine(db_url)
        insp = inspect(eng)
        tables = set(insp.get_table_names())
        assert {"departments", "network_zones", "network_subnets", "topology_snapshots"}.issubset(tables)
        node_cols = {c["name"] for c in insp.get_columns("network_nodes")}
        assert {"asset_uid", "hostname", "mac_address", "os_name", "service_roles", "lifecycle_status", "subnet_id"}.issubset(node_cols)
        conn_cols = {c["name"] for c in insp.get_columns("network_connections")}
        assert {"allowed_protocols", "allowed_ports", "direction", "purpose", "trust_level"}.issubset(conn_cols)
        eng.dispose()

        command.downgrade(cfg, "c8a12f4e9102")
        eng = create_engine(db_url)
        insp = inspect(eng)
        assert "departments" not in insp.get_table_names()
        node_cols_after = {c["name"] for c in insp.get_columns("network_nodes")}
        assert "asset_uid" not in node_cols_after
        eng.dispose()


def test_partial_backfill_preserves_metadata_and_avoids_collisions(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'partial.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng)

    with Sess() as p_db:
        # 1. Fully populated node with custom IP and hostname
        n_full = NetworkNode(
            code="NS-SRV-001",
            name="Server Node 001",
            node_type="server",
            status="healthy",
            zone="core-services",
            criticality=4,
            exposure=0.5,
            synthetic_ip="10.30.0.10",
            tier=2,
            asset_uid="AST-SRV-0002",  # intentionally occupies #2 to test UID collision avoidance
            hostname="custom-srv-001.nexus.local",
            mac_address="02:4e:53:02:00:99",
            os_name="Custom Linux 6.1",
            service_roles=["custom-api"],
            lifecycle_status="maintenance",
            owner="Custom Owner",
        )
        # 2. Node missing only asset_uid (custom IP & hostname must be preserved)
        n_no_uid = NetworkNode(
            code="NS-SRV-002",
            name="Server Node 002",
            node_type="server",
            status="healthy",
            zone="core-services",
            criticality=4,
            exposure=0.5,
            synthetic_ip="10.30.0.99",
            tier=2,
            asset_uid=None,
            hostname="keep-me.nexus.local",
        )
        # 3. Node missing only subnet_id (asset_uid & custom IP must be preserved)
        n_no_sub = NetworkNode(
            code="NS-SRV-003",
            name="Server Node 003",
            node_type="server",
            status="healthy",
            zone="core-services",
            criticality=4,
            exposure=0.5,
            synthetic_ip="10.30.4.77",
            tier=2,
            asset_uid="AST-SRV-0001",  # occupies #1 too
            subnet_id=None,
        )
        # 4. Node with empty synthetic_ip and mixed missing fields (must avoid 10.30.0.10 collision)
        n_empty_ip = NetworkNode(
            code="NS-SRV-004",
            name="Server Node 004",
            node_type="server",
            status="healthy",
            zone="core-services",
            criticality=4,
            exposure=0.5,
            synthetic_ip="",
            tier=2,
            asset_uid=None,
        )
        p_db.add_all([n_full, n_no_uid, n_no_sub, n_empty_ip])
        p_db.commit()

        ids_before = (n_full.id, n_no_uid.id, n_no_sub.id, n_empty_ip.id)
        backfill_enterprise_twin(p_db, seed=42)
        # Repeated backfill must be idempotent
        backfill_enterprise_twin(p_db, seed=42)
        # ensure_seeded on populated DB must not recreate or wipe nodes
        res = ensure_seeded(p_db, seed=42)
        assert res["seeded"] is False

        p_db.expire_all()
        f_after = p_db.get(NetworkNode, ids_before[0])
        u_after = p_db.get(NetworkNode, ids_before[1])
        s_after = p_db.get(NetworkNode, ids_before[2])
        e_after = p_db.get(NetworkNode, ids_before[3])

        # Custom & existing values preserved
        assert f_after.asset_uid == "AST-SRV-0002"
        assert f_after.hostname == "custom-srv-001.nexus.local"
        assert f_after.synthetic_ip == "10.30.0.10"
        assert f_after.os_name == "Custom Linux 6.1"
        assert f_after.service_roles == ["custom-api"]
        assert f_after.lifecycle_status == "maintenance"
        assert f_after.owner == "Custom Owner"
        assert f_after.subnet_id is not None

        assert u_after.synthetic_ip == "10.30.0.99"
        assert u_after.hostname == "keep-me.nexus.local"
        assert u_after.asset_uid is not None
        assert u_after.asset_uid not in {"AST-SRV-0001", "AST-SRV-0002"}

        assert s_after.asset_uid == "AST-SRV-0001"
        assert s_after.synthetic_ip == "10.30.4.77"
        assert s_after.subnet_id is not None

        assert e_after.synthetic_ip != "10.30.0.10"
        assert e_after.synthetic_ip != ""
        assert e_after.asset_uid not in {"AST-SRV-0001", "AST-SRV-0002", u_after.asset_uid}
        assert len({f_after.asset_uid, u_after.asset_uid, s_after.asset_uid, e_after.asset_uid}) == 4
        assert len({f_after.synthetic_ip, u_after.synthetic_ip, s_after.synthetic_ip, e_after.synthetic_ip}) == 4
    eng.dispose()
