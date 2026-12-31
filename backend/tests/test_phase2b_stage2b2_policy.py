"""Stage 2B.2 tests: segmentation policy evaluation engine, semantics, and query efficiency."""

from __future__ import annotations

from contextlib import contextmanager

from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.sentinel import NetworkConnection, NetworkNode, NetworkZone, SegmentationPolicy
from app.twin.policy import evaluate_policy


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


def _setup_policy_fixture(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'policy_eval.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, expire_on_commit=False)
    db = Sess()

    z_wf = NetworkZone(code="workforce", name="Workforce", security_level=1, cidr_block="10.50.0.0/16", isolation_policy="workforce_egress", description="wf")
    z_srv = NetworkZone(code="core-services", name="Core", security_level=4, cidr_block="10.30.0.0/20", isolation_policy="zero_trust_mesh", description="srv")
    z_db = NetworkZone(code="data-vault", name="Vault", security_level=5, cidr_block="10.40.0.0/20", isolation_policy="restricted_vault", description="db")
    z_dmz = NetworkZone(code="perimeter", name="Perimeter", security_level=2, cidr_block="10.10.0.0/20", isolation_policy="dmz_filtered", description="dmz")
    db.add_all([z_wf, z_srv, z_db, z_dmz])
    db.flush()

    n_wf = NetworkNode(code="NS-EPT-001", name="E1", node_type="endpoint", zone="workforce", zone_id=z_wf.id, synthetic_ip="10.50.0.10", tier=4)
    n_srv = NetworkNode(code="NS-SRV-001", name="S1", node_type="server", zone="core-services", zone_id=z_srv.id, synthetic_ip="10.30.0.10", tier=2)
    n_db = NetworkNode(code="NS-DB-001", name="D1", node_type="database", zone="data-vault", zone_id=z_db.id, synthetic_ip="10.40.0.10", tier=3)
    n_dmz = NetworkNode(code="NS-GW-001", name="G1", node_type="gateway", zone="perimeter", zone_id=z_dmz.id, synthetic_ip="10.10.1.10", tier=0)
    n_nozone = NetworkNode(code="NS-SRV-999", name="Unzoned", node_type="server", zone="core-services", zone_id=None, synthetic_ip="10.30.0.99", tier=2)
    db.add_all([n_wf, n_srv, n_db, n_dmz, n_nozone])
    db.flush()

    # Track a real connection to verify side-effect-free evaluation
    conn = NetworkConnection(source_id=n_wf.id, target_id=n_db.id, active=True, policy_status="unclassified", enforcement_state="unblocked")
    db.add(conn)
    db.commit()
    return eng, db, (z_wf, z_srv, z_db, z_dmz), (n_wf, n_srv, n_db, n_dmz, n_nozone), conn


def test_policy_allow_restrict_deny_and_unclassified(tmp_path):
    eng, db, (z_wf, z_srv, z_db, z_dmz), (n_wf, n_srv, n_db, n_dmz, n_nozone), conn = _setup_policy_fixture(tmp_path)
    try:
        p_allow = SegmentationPolicy(
            rule_uid="POL-ALLOW-WF-SRV",
            name="Workforce to Core",
            source_zone_id=z_wf.id,
            target_zone_id=z_srv.id,
            action="allow",
            allowed_protocols=["HTTPS", "SSH"],
            allowed_ports=[443, 22],
            min_trust_level="internal",
            priority=50,
        )
        p_restrict = SegmentationPolicy(
            rule_uid="POL-REST-DMZ-SRV",
            name="DMZ to Core",
            source_zone_id=z_dmz.id,
            target_zone_id=z_srv.id,
            action="restrict",
            allowed_protocols=["HTTPS"],
            allowed_ports=[443],
            min_trust_level="dmz",
            priority=50,
        )
        p_deny = SegmentationPolicy(
            rule_uid="POL-DENY-WF-DB",
            name="Deny Workforce to Vault",
            source_zone_id=z_wf.id,
            target_zone_id=z_db.id,
            action="deny",
            allowed_protocols=[],
            allowed_ports=[],
            min_trust_level="privileged",
            priority=10,
        )
        db.add_all([p_allow, p_restrict, p_deny])
        db.commit()

        # 1. Allow match (query count <= 1)
        with count_queries(eng) as qc:
            res_allow = evaluate_policy(db, source_node=n_wf, destination_node=n_srv, protocol="https", destination_port=443)
        assert qc["queries"] <= 1
        assert res_allow.policy_status == "permitted"
        assert res_allow.matched_rule_uid == "POL-ALLOW-WF-SRV"
        assert res_allow.violation_reason is None

        # 2. Restrict match (satisfied)
        res_rest = evaluate_policy(db, source_node=n_dmz, destination_node=n_srv, protocol="HTTPS", destination_port=443)
        assert res_rest.policy_status == "restricted"
        assert res_rest.matched_rule_uid == "POL-REST-DMZ-SRV"

        # 3. Restrict unmet (wrong port -> prohibited, not compliant)
        res_rest_fail = evaluate_policy(db, source_node=n_dmz, destination_node=n_srv, protocol="HTTPS", destination_port=22)
        assert res_rest_fail.policy_status == "prohibited"
        assert "port 22" in (res_rest_fail.violation_reason or "")

        # 4. Deny match
        res_deny = evaluate_policy(db, source_node=n_wf, destination_node=n_db, protocol="PostgreSQL", destination_port=5432)
        assert res_deny.policy_status == "prohibited"
        assert res_deny.matched_rule_uid == "POL-DENY-WF-DB"

        # 5. No matching policy -> unclassified
        res_unclass = evaluate_policy(db, source_node=n_srv, destination_node=n_dmz, protocol="HTTPS", destination_port=443)
        assert res_unclass.policy_status == "unclassified"
        assert res_unclass.matched_policy_id is None

        # 6. Missing zone -> unclassified
        res_nozone = evaluate_policy(db, source_node=n_nozone, destination_node=n_srv, protocol="HTTPS", destination_port=443)
        assert res_nozone.policy_status == "unclassified"
        assert "Missing source or destination zone" in (res_nozone.violation_reason or "")

        # 7. NetworkConnection must remain completely unmutated
        db.refresh(conn)
        assert conn.policy_status == "unclassified"
        assert conn.enforcement_state == "unblocked"
        assert conn.policy_rule_id is None
    finally:
        db.close()
        eng.dispose()


def test_priority_tiebreak_disabled_empty_lists_and_trust(tmp_path):
    eng, db, (z_wf, z_srv, z_db, z_dmz), (n_wf, n_srv, n_db, n_dmz, _), _ = _setup_policy_fixture(tmp_path)
    try:
        # Disabled higher-priority rule must be skipped
        p_disabled = SegmentationPolicy(
            rule_uid="POL-DISABLED",
            name="Disabled allow",
            source_zone_id=z_wf.id,
            target_zone_id=z_srv.id,
            action="allow",
            allowed_protocols=["HTTPS"],
            allowed_ports=[443],
            min_trust_level="internal",
            priority=1,
            enabled=False,
        )
        p_active = SegmentationPolicy(
            rule_uid="POL-ACTIVE-DENY",
            name="Active deny",
            source_zone_id=z_wf.id,
            target_zone_id=z_srv.id,
            action="deny",
            priority=20,
            enabled=True,
        )
        # Empty protocol/port allow rule must NOT grant access
        p_empty = SegmentationPolicy(
            rule_uid="POL-EMPTY",
            name="Empty allow",
            source_zone_id=z_srv.id,
            target_zone_id=z_db.id,
            action="allow",
            allowed_protocols=[],
            allowed_ports=[],
            min_trust_level="internal",
            priority=10,
        )
        # Trust-gated allow rule
        p_trust = SegmentationPolicy(
            rule_uid="POL-TRUST",
            name="Privileged only",
            source_zone_id=z_dmz.id,
            target_zone_id=z_db.id,
            action="allow",
            allowed_protocols=["PostgreSQL"],
            allowed_ports=[5432],
            min_trust_level="privileged",
            priority=10,
        )
        db.add_all([p_disabled, p_active, p_empty, p_trust])
        db.commit()

        res_skip = evaluate_policy(db, source_node=n_wf, destination_node=n_srv, protocol="HTTPS", destination_port=443)
        assert res_skip.matched_rule_uid == "POL-ACTIVE-DENY"
        assert res_skip.policy_status == "prohibited"

        res_empty = evaluate_policy(db, source_node=n_srv, destination_node=n_db, protocol="PostgreSQL", destination_port=5432)
        assert res_empty.policy_status == "prohibited"
        assert "empty allowed_protocols" in (res_empty.violation_reason or "")

        # Trust failure (dmz < privileged)
        res_low_trust = evaluate_policy(db, source_node=n_dmz, destination_node=n_db, protocol="PostgreSQL", destination_port=5432)
        assert res_low_trust.policy_status == "prohibited"
        assert "below required 'privileged'" in (res_low_trust.violation_reason or "")

        # Trust pass when explicit trust='privileged'
        res_ok_trust = evaluate_policy(
            db,
            source_node=n_dmz,
            destination_node=n_db,
            protocol="PostgreSQL",
            destination_port=5432,
            source_trust_level="privileged",
        )
        assert res_ok_trust.policy_status == "permitted"

        # Missing protocol/port cannot satisfy allow
        res_missing = evaluate_policy(
            db,
            source_node=n_dmz,
            destination_node=n_db,
            protocol=None,
            destination_port=None,
            source_trust_level="privileged",
        )
        assert res_missing.policy_status == "prohibited"
        assert "protocol is missing" in (res_missing.violation_reason or "")

        # Equal-priority deterministic tie-break by id ASC (in-memory preloaded list)
        tie1 = SegmentationPolicy(id=10, rule_uid="POL-TIE-1", name="T1", source_zone_id=z_dmz.id, target_zone_id=z_srv.id, action="deny", priority=5, enabled=True)
        tie2 = SegmentationPolicy(id=20, rule_uid="POL-TIE-2", name="T2", source_zone_id=z_dmz.id, target_zone_id=z_srv.id, action="allow", allowed_protocols=["HTTPS"], allowed_ports=[443], priority=5, enabled=True)
        res_tie = evaluate_policy(
            db, source_node=n_dmz, destination_node=n_srv, protocol="HTTPS", destination_port=443, policies=[tie2, tie1]
        )
        assert res_tie.matched_rule_uid == "POL-TIE-1"
        assert res_tie.policy_status == "prohibited"
    finally:
        db.close()
        eng.dispose()
