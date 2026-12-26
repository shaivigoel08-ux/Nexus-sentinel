"""Stage 2B.3 tests: bounded BFS reachability, modes, directionality, legacy edges, and 1,000-node scale."""

from __future__ import annotations

from contextlib import contextmanager

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.database.base import Base
from app.models.sentinel import NetworkConnection, NetworkNode, NetworkZone, SegmentationPolicy
from app.twin.reachability import HARD_MAX_HOPS, compute_reachability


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


def _setup_reachability_graph(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'reach.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, expire_on_commit=False)
    db = Sess()

    z_wf = NetworkZone(code="workforce", name="WF", security_level=1, cidr_block="10.50.0.0/16", isolation_policy="workforce_egress", description="wf")
    z_srv = NetworkZone(code="core-services", name="SRV", security_level=4, cidr_block="10.30.0.0/20", isolation_policy="zero_trust_mesh", description="srv")
    z_db = NetworkZone(code="data-vault", name="DB", security_level=5, cidr_block="10.40.0.0/20", isolation_policy="restricted_vault", description="db")
    db.add_all([z_wf, z_srv, z_db])
    db.flush()

    pol_wf_srv = SegmentationPolicy(
        rule_uid="POL-WF-SRV", name="WF->SRV", source_zone_id=z_wf.id, target_zone_id=z_srv.id,
        action="allow", allowed_protocols=["HTTPS"], allowed_ports=[443], min_trust_level="internal", priority=10,
    )
    pol_srv_db = SegmentationPolicy(
        rule_uid="POL-SRV-DB", name="SRV->DB", source_zone_id=z_srv.id, target_zone_id=z_db.id,
        action="restrict", allowed_protocols=["PostgreSQL"], allowed_ports=[5432], min_trust_level="privileged", priority=10,
    )
    pol_wf_db = SegmentationPolicy(
        rule_uid="POL-WF-DB", name="Deny WF->DB", source_zone_id=z_wf.id, target_zone_id=z_db.id,
        action="deny", priority=10,
    )
    db.add_all([pol_wf_srv, pol_srv_db, pol_wf_db])
    db.flush()

    n_ept = NetworkNode(code="NS-EPT-001", name="E1", node_type="endpoint", zone="workforce", zone_id=z_wf.id, synthetic_ip="10.50.0.10", tier=4)
    n_srv = NetworkNode(code="NS-SRV-001", name="S1", node_type="server", zone="core-services", zone_id=z_srv.id, synthetic_ip="10.30.0.10", tier=2)
    n_db = NetworkNode(code="NS-DB-001", name="D1", node_type="database", zone="data-vault", zone_id=z_db.id, synthetic_ip="10.40.0.10", tier=3)
    n_iso = NetworkNode(code="NS-SRV-002", name="S2", node_type="server", status="isolated", zone="core-services", zone_id=z_srv.id, synthetic_ip="10.30.0.11", tier=2)
    db.add_all([n_ept, n_srv, n_db, n_iso])
    db.flush()

    # Permitted unidirectional: EPT -> SRV
    c1 = NetworkConnection(
        source_id=n_ept.id, target_id=n_srv.id, active=True, direction="unidirectional",
        allowed_protocols=["HTTPS"], allowed_ports=[443], trust_level="internal",
        policy_status="permitted", enforcement_state="unblocked",
    )
    # Restricted unidirectional: SRV -> DB (compliant on PostgreSQL:5432)
    c2 = NetworkConnection(
        source_id=n_srv.id, target_id=n_db.id, active=True, direction="unidirectional",
        allowed_protocols=["PostgreSQL"], allowed_ports=[5432], trust_level="privileged",
        policy_status="restricted", enforcement_state="restricted",
    )
    # Legacy prohibited but unblocked direct edge: EPT -> DB
    c_legacy = NetworkConnection(
        source_id=n_ept.id, target_id=n_db.id, active=True, direction="bidirectional",
        allowed_protocols=["PostgreSQL"], allowed_ports=[5432], trust_level="internal",
        policy_status="prohibited", is_legacy=True, enforcement_state="unblocked",
    )
    db.add_all([c1, c2, c_legacy])
    db.commit()
    return eng, db, (n_ept, n_srv, n_db, n_iso), (c1, c2, c_legacy)


def test_reachability_modes_legacy_direction_and_filters(tmp_path):
    eng, db, (n_ept, n_srv, n_db, n_iso), (c1, c2, c_legacy) = _setup_reachability_graph(tmp_path)
    try:
        # 1. Effective mode sees direct legacy prohibited edge (1 hop) AND 2-hop path
        with count_queries(eng) as qc:
            res_eff = compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="effective", max_paths=5)
        assert qc["queries"] <= 3
        assert res_eff.reachable is True
        assert any(p.connection_ids == [c_legacy.id] for p in res_eff.paths)

        # 2. permitted_only excludes BOTH legacy prohibited edge AND restricted c2 edge
        res_perm = compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="permitted_only")
        assert res_perm.reachable is False

        # 3. permitted_only DOES reach NS-SRV-001 (1 hop via c1)
        res_perm_srv = compute_reachability(db, source=n_ept.id, destination=n_srv.id, mode="permitted_only")
        assert res_perm_srv.reachable is True
        assert res_perm_srv.paths[0].node_codes == ["NS-EPT-001", "NS-SRV-001"]

        # 4. Unidirectional c1 cannot be traversed in reverse (SRV -> EPT)
        res_rev = compute_reachability(db, source="NS-SRV-001", destination="NS-EPT-001", mode="permitted_only")
        assert res_rev.reachable is False

        # 5. policy_compliant excludes legacy prohibited edge, allows 2-hop path via verified restricted c2!
        with count_queries(eng) as qc2:
            res_comp = compute_reachability(db, source="NS-EPT-001", destination="NS-DB-001", mode="policy_compliant")
        assert qc2["queries"] <= 3
        assert res_comp.reachable is True
        assert len(res_comp.paths) == 1
        assert res_comp.paths[0].connection_ids == [c1.id, c2.id]
        assert res_comp.paths[0].hop_count == 2

        # 6. Protocol / port filtering
        assert compute_reachability(db, source="NS-EPT-001", destination="NS-SRV-001", mode="permitted_only", protocol="SSH", destination_port=22).reachable is False
        assert compute_reachability(db, source="NS-EPT-001", destination="NS-SRV-001", mode="permitted_only", protocol="HTTPS", destination_port=443).reachable is True

        # 7. Isolated node & missing node
        assert compute_reachability(db, source="NS-EPT-001", destination="NS-SRV-002", mode="effective").reachable is False
        assert compute_reachability(db, source="NS-MISSING", destination="NS-SRV-001", mode="effective").reachable is False

        # 8. Blocked or inactive edge exclusion
        c1.enforcement_state = "blocked"
        db.commit()
        assert compute_reachability(db, source="NS-EPT-001", destination="NS-SRV-001", mode="effective").reachable is False
        c1.enforcement_state = "unblocked"
        c1.active = False
        db.commit()
        assert compute_reachability(db, source="NS-EPT-001", destination="NS-SRV-001", mode="effective").reachable is False
    finally:
        db.close()
        eng.dispose()


def test_reachability_cycles_max_hops_and_1000_node_scale(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path / 'scale_reach.db'}", connect_args={"check_same_thread": False})
    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, expire_on_commit=False)
    db = Sess()
    try:
        nodes = [
            NetworkNode(code=f"NS-N-{i:04d}", name=f"N{i}", node_type="server", synthetic_ip=f"10.30.{i // 250}.{i % 250 + 1}", tier=2)
            for i in range(1000)
        ]
        db.add_all(nodes)
        db.flush()

        # Chain + cycle + cross-links across 1,000 nodes
        conns = []
        for i in range(999):
            conns.append(
                NetworkConnection(
                    source_id=nodes[i].id, target_id=nodes[i + 1].id, active=True,
                    direction="bidirectional", allowed_protocols=["HTTPS"], allowed_ports=[443],
                    policy_status="permitted", enforcement_state="unblocked",
                )
            )
        # Add unidirectional cycle 5 -> 0
        conns.append(
            NetworkConnection(
                source_id=nodes[5].id, target_id=nodes[0].id, active=True,
                direction="unidirectional", allowed_protocols=["HTTPS"], allowed_ports=[443],
                policy_status="permitted", enforcement_state="unblocked",
            )
        )
        db.add_all(conns)
        db.commit()

        # Hard cap of 6 hops even if max_hops=10 is requested
        res_6 = compute_reachability(db, source="NS-N-0000", destination="NS-N-0006", mode="permitted_only", max_hops=10)
        assert res_6.max_hops_applied == HARD_MAX_HOPS
        assert res_6.reachable is True
        assert res_6.paths[0].hop_count == 6

        # 7 hops away must be unreachable due to HARD_MAX_HOPS=6
        with count_queries(eng) as qc:
            res_7 = compute_reachability(db, source="NS-N-0000", destination="NS-N-0007", mode="permitted_only", max_hops=10)
        assert qc["queries"] <= 3
        assert res_7.reachable is False
    finally:
        db.close()
        eng.dispose()
