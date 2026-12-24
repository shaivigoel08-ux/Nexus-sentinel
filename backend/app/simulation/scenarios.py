"""Deterministic, local-only defensive simulation scenario catalog."""

from __future__ import annotations

SCENARIO_CATALOG = {
    "credential_storm": {
        "name": "Credential Storm",
        "description": "Synthetic burst of authentication failures and failed connections from a target node.",
        "expected_category": "Suspicious authentication activity",
        "default_target": "NS-SRV-003",
    },
    "exfiltration_surge": {
        "name": "Exfiltration Surge",
        "description": "Synthetic spike in outbound byte volume and egress ratio.",
        "expected_category": "Unusual data transfer",
        "default_target": "NS-CLD-002",
    },
    "resource_hijack": {
        "name": "Resource Hijack",
        "description": "Synthetic abnormal CPU and memory utilization with elevated traffic.",
        "expected_category": "Abnormal resource utilization",
        "default_target": "NS-EPT-014",
    },
    "network_flood": {
        "name": "Network Flood",
        "description": "Synthetic unexpected connection frequency burst.",
        "expected_category": "Unexpected connection patterns",
        "default_target": "NS-GW-001",
    },
    "packet_loss_anomaly": {
        "name": "Packet Loss Anomaly",
        "description": "Synthetic elevated packet loss and failed connection rate.",
        "expected_category": "Anomalous network behavior",
        "default_target": "NS-DB-002",
    },
}


def get_scenario(name: str) -> dict[str, str]:
    return SCENARIO_CATALOG.get(name, SCENARIO_CATALOG["credential_storm"])
