"""Health, CORS, database, and network API tests."""

from __future__ import annotations

from sqlalchemy import func, select

from app.models.sentinel import NetworkConnection, NetworkNode


def test_health_endpoint(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"]["connected"] is True
    assert body["ml_model"]["loaded"] is True
    assert body["synthetic_environment"] is True


def test_openapi_and_cors(client):
    spec = client.get("/openapi.json")
    assert spec.status_code == 200
    assert "/api/v1/network/nodes" in spec.json()["paths"]
    preflight = client.options(
        "/api/v1/network/nodes",
        headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"},
    )
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == "http://localhost:3000"
    disallowed = client.options(
        "/api/v1/network/nodes",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in disallowed.headers


def test_database_seed_counts(db):
    assert db.scalar(select(func.count(NetworkNode.id))) == 128
    assert db.scalar(select(func.count(NetworkConnection.id))) > 128
    types = set(db.scalars(select(NetworkNode.node_type)).all())
    assert types == {"gateway", "cloud", "server", "database", "endpoint"}


def test_network_endpoints(client):
    nodes = client.get("/api/v1/network/nodes?page_size=128")
    assert nodes.status_code == 200
    assert nodes.json()["pagination"]["total"] == 128
    assert len(nodes.json()["items"]) == 128
    node_id = nodes.json()["items"][0]["id"]

    single = client.get(f"/api/v1/network/nodes/{node_id}")
    assert single.status_code == 200
    assert single.json()["id"] == node_id

    topology = client.get("/api/v1/network/topology")
    assert topology.status_code == 200
    assert len(topology.json()["nodes"]) == 128
    assert len(topology.json()["connections"]) > 128

    filtered = client.get("/api/v1/network/nodes?node_type=gateway")
    assert filtered.status_code == 200
    assert all(item["node_type"] == "gateway" for item in filtered.json()["items"])

    intel = client.get(f"/api/v1/network/nodes/{node_id}/intelligence")
    assert intel.status_code == 200
    assert "connected_systems" in intel.json()
    assert "potential_exposure" in intel.json()
    assert client.get("/api/v1/network/nodes/999999").status_code == 404
