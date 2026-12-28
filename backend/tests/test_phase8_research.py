"""Phase 8.3: Research validity, leakage prevention, calibration, and post-inference metrics."""

from __future__ import annotations

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.base import Base
from app.services.phase8_evaluation import DEFAULT_SCENARIO_CATALOG, Phase8ScenarioRunner, compute_post_inference_metrics
from app.services.seed import ensure_seeded
from app.telemetry_engine.validation import assert_no_ground_truth_leakage
from app.threat_intelligence.ml_adapter import get_phase5_ml_adapter


def _make_db():
    eng = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    @event.listens_for(eng, "connect")
    def _fk(dbapi_conn, _rec):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    import app.models.sentinel  # noqa: F401
    import app.threat_intelligence.models  # noqa: F401
    import app.services.phase8_integration.models  # noqa: F401

    Base.metadata.create_all(bind=eng)
    Sess = sessionmaker(bind=eng, autoflush=False, autocommit=False, expire_on_commit=False)
    with Sess() as db:
        ensure_seeded(db)
    return eng, Sess


def test_phase83_post_inference_research_metrics_and_provenance() -> None:
    eng, Sess = _make_db()
    try:
        adapter = get_phase5_ml_adapter()
        status = adapter.status()
        assert status["training_dataset_id"] == "DS-P44-DEV-4600"
        assert status["training_seed"] == 4600
        assert status["calibration_method"] == "platt"
        assert status["is_fallback"] is False

        runner = Phase8ScenarioRunner()
        all_records = []
        with Sess() as db:
            for defn in DEFAULT_SCENARIO_CATALOG:
                out = runner.run_scenario(db, defn, processing_scope="p83-research")
                all_records.extend(out["records"])
            db.commit()

            metrics = compute_post_inference_metrics(db, all_records)
            assert metrics["sample_count"] == len(all_records)
            assert metrics["positive_count"] > 0
            assert metrics["negative_count"] > 0
            assert metrics["roc_auc"] is not None
            assert metrics["pr_auc"] is not None
            assert 0.0 <= metrics["roc_auc"] <= 1.0
            assert 0.0 <= metrics["pr_auc"] <= 1.0
    finally:
        eng.dispose()


def test_phase83_leakage_guard_rejects_ground_truth_fields() -> None:
    for forbidden in ("synthetic_label", "ground_truth_category", "campaign_uid", "campaign_stage"):
        try:
            assert_no_ground_truth_leakage({"traffic_bytes": 100.0, forbidden: "bad"})
            raise AssertionError(f"Expected leakage guard failure for {forbidden}")
        except ValueError:
            pass
