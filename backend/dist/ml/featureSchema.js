import { clamp, roundTo } from "../utils/security.js";
export const FEATURE_NAMES = [
    "traffic_bytes",
    "connection_frequency",
    "failed_connections",
    "auth_failures",
    "cpu_utilization",
    "memory_utilization",
    "packet_loss_pct",
    "bytes_out_ratio",
];
export const FEATURE_LABELS = {
    traffic_bytes: "Traffic Volume (bytes)",
    connection_frequency: "Connection Rate (/min)",
    failed_connections: "Failed Connections",
    auth_failures: "Authentication Failures",
    cpu_utilization: "CPU Utilization (%)",
    memory_utilization: "Memory Utilization (%)",
    packet_loss_pct: "Packet Loss (%)",
    bytes_out_ratio: "Outbound Byte Ratio",
};
export const FEATURE_BOUNDS = {
    traffic_bytes: [0, 50_000_000],
    connection_frequency: [0, 20_000],
    failed_connections: [0, 5_000],
    auth_failures: [0, 2_000],
    cpu_utilization: [0, 100],
    memory_utilization: [0, 100],
    packet_loss_pct: [0, 100],
    bytes_out_ratio: [0, 1],
};
export const NODE_TYPE_BASELINES = {
    gateway: {
        mean: {
            traffic_bytes: 185000,
            connection_frequency: 115,
            failed_connections: 2.2,
            auth_failures: 0.7,
            cpu_utilization: 34,
            memory_utilization: 42,
            packet_loss_pct: 0.25,
            bytes_out_ratio: 0.48,
        },
        std: {
            traffic_bytes: 42000,
            connection_frequency: 26,
            failed_connections: 1.4,
            auth_failures: 0.6,
            cpu_utilization: 8,
            memory_utilization: 7,
            packet_loss_pct: 0.16,
            bytes_out_ratio: 0.08,
        },
    },
    cloud: {
        mean: {
            traffic_bytes: 135000,
            connection_frequency: 82,
            failed_connections: 1.6,
            auth_failures: 0.5,
            cpu_utilization: 38,
            memory_utilization: 49,
            packet_loss_pct: 0.2,
            bytes_out_ratio: 0.44,
        },
        std: {
            traffic_bytes: 32000,
            connection_frequency: 19,
            failed_connections: 1.1,
            auth_failures: 0.5,
            cpu_utilization: 9,
            memory_utilization: 8,
            packet_loss_pct: 0.14,
            bytes_out_ratio: 0.07,
        },
    },
    server: {
        mean: {
            traffic_bytes: 96000,
            connection_frequency: 64,
            failed_connections: 1.4,
            auth_failures: 0.6,
            cpu_utilization: 32,
            memory_utilization: 46,
            packet_loss_pct: 0.18,
            bytes_out_ratio: 0.39,
        },
        std: {
            traffic_bytes: 24000,
            connection_frequency: 15,
            failed_connections: 1.0,
            auth_failures: 0.5,
            cpu_utilization: 8,
            memory_utilization: 8,
            packet_loss_pct: 0.12,
            bytes_out_ratio: 0.07,
        },
    },
    database: {
        mean: {
            traffic_bytes: 118000,
            connection_frequency: 52,
            failed_connections: 0.8,
            auth_failures: 0.4,
            cpu_utilization: 29,
            memory_utilization: 56,
            packet_loss_pct: 0.12,
            bytes_out_ratio: 0.35,
        },
        std: {
            traffic_bytes: 26000,
            connection_frequency: 12,
            failed_connections: 0.7,
            auth_failures: 0.4,
            cpu_utilization: 7,
            memory_utilization: 8,
            packet_loss_pct: 0.08,
            bytes_out_ratio: 0.06,
        },
    },
    endpoint: {
        mean: {
            traffic_bytes: 42000,
            connection_frequency: 28,
            failed_connections: 1.0,
            auth_failures: 0.5,
            cpu_utilization: 26,
            memory_utilization: 41,
            packet_loss_pct: 0.28,
            bytes_out_ratio: 0.32,
        },
        std: {
            traffic_bytes: 12000,
            connection_frequency: 8,
            failed_connections: 0.8,
            auth_failures: 0.5,
            cpu_utilization: 8,
            memory_utilization: 9,
            packet_loss_pct: 0.18,
            bytes_out_ratio: 0.07,
        },
    },
    global: {
        mean: {
            traffic_bytes: 95000,
            connection_frequency: 60,
            failed_connections: 1.3,
            auth_failures: 0.55,
            cpu_utilization: 31,
            memory_utilization: 46,
            packet_loss_pct: 0.2,
            bytes_out_ratio: 0.38,
        },
        std: {
            traffic_bytes: 38000,
            connection_frequency: 24,
            failed_connections: 1.1,
            auth_failures: 0.5,
            cpu_utilization: 9,
            memory_utilization: 9,
            packet_loss_pct: 0.15,
            bytes_out_ratio: 0.08,
        },
    },
};
export const SCENARIO_TO_CATEGORY = {
    normal: "Normal activity",
    credential_storm: "Suspicious authentication activity",
    exfiltration_surge: "Unusual data transfer",
    resource_hijack: "Abnormal resource utilization",
    network_flood: "Unexpected connection patterns",
    packet_loss_anomaly: "Anomalous network behavior",
};
export function generateEventFeatures(scenario, nodeType, rng, intensity = 1.6) {
    const spec = NODE_TYPE_BASELINES[nodeType in NODE_TYPE_BASELINES ? nodeType : "server"];
    const f = {};
    for (const key of FEATURE_NAMES) {
        const val = spec.mean[key] + rng.normal(0, spec.std[key]);
        const [lo, hi] = FEATURE_BOUNDS[key];
        f[key] = clamp(val, lo, hi);
    }
    const boost = Math.max(0.5, intensity);
    if (scenario === "credential_storm") {
        f.auth_failures = clamp(24 * boost + rng.uniform(8, 22), 0, 2000);
        f.failed_connections = clamp(32 * boost + rng.uniform(10, 28), 0, 5000);
        f.connection_frequency = clamp(f.connection_frequency * (1.8 + 0.3 * boost), 0, 20000);
    }
    else if (scenario === "exfiltration_surge") {
        f.traffic_bytes = clamp(1_150_000 * boost + rng.uniform(200_000, 900_000), 0, 50_000_000);
        f.bytes_out_ratio = clamp(0.84 + rng.uniform(0.05, 0.14), 0, 1);
        f.cpu_utilization = clamp(f.cpu_utilization + 14 * boost, 0, 100);
    }
    else if (scenario === "resource_hijack") {
        f.cpu_utilization = clamp(86 + rng.uniform(4, 13), 0, 100);
        f.memory_utilization = clamp(84 + rng.uniform(4, 14), 0, 100);
        f.traffic_bytes = clamp(f.traffic_bytes * (2.2 + 0.5 * boost), 0, 50_000_000);
    }
    else if (scenario === "network_flood") {
        f.connection_frequency = clamp(680 * boost + rng.uniform(140, 420), 0, 20000);
        f.traffic_bytes = clamp(820_000 * boost + rng.uniform(100_000, 500_000), 0, 50_000_000);
        f.packet_loss_pct = clamp(4.5 * boost + rng.uniform(1.0, 4.5), 0, 100);
    }
    else if (scenario === "packet_loss_anomaly") {
        f.packet_loss_pct = clamp(14.0 * boost + rng.uniform(4, 12), 0, 100);
        f.failed_connections = clamp(45 * boost + rng.uniform(12, 30), 0, 5000);
        f.bytes_out_ratio = clamp(f.bytes_out_ratio * 0.5, 0, 1);
    }
    for (const key of FEATURE_NAMES) {
        f[key] = roundTo(f[key], key === "bytes_out_ratio" ? 4 : 2);
    }
    return f;
}
export function coerceAndValidateFeatures(input, nodeType) {
    const baseline = NODE_TYPE_BASELINES[nodeType in NODE_TYPE_BASELINES ? nodeType : "global"].mean;
    const out = {};
    const missingFeatures = [];
    for (const key of FEATURE_NAMES) {
        const raw = input[key];
        const num = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
        if (!Number.isFinite(num)) {
            out[key] = baseline[key];
            missingFeatures.push(key);
        }
        else {
            const [lo, hi] = FEATURE_BOUNDS[key];
            out[key] = clamp(num, lo, hi);
        }
    }
    return {
        features: out,
        missingFeatures,
        validationFallback: missingFeatures.length > 0,
    };
}
export function featuresToVector(f) {
    return FEATURE_NAMES.map((k) => f[k]);
}
