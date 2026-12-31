import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseServerClient, isServerSupabaseConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function paginate<T>(items: T[], page = 1, pageSize = 25) {
  const total = items.length;
  const start = (page - 1) * pageSize;
  const slice = items.slice(start, start + pageSize);
  return {
    items: slice,
    total,
    page,
    page_size: pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

function parsePage(req: NextRequest) {
  const p = Math.max(1, Number(req.nextUrl.searchParams.get("page") ?? 1) || 1);
  const ps = Math.min(200, Math.max(1, Number(req.nextUrl.searchParams.get("page_size") ?? 25) || 25));
  return { page: p, pageSize: ps };
}

function requireDb() {
  const sb = getSupabaseServerClient();
  if (!sb) {
    return {
      db: null,
      error: NextResponse.json(
        { detail: "Supabase is not configured on this server (missing SUPABASE_SECRET_KEY)." },
        { status: 503 },
      ),
    };
  }
  return { db: sb, error: null };
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> },
) {
  const { slug } = await context.params;
  const route = slug.join("/");
  const { page, pageSize } = parsePage(req);

  // Health & status probes
  if (route === "status") {
    return NextResponse.json({
      status: "ok",
      synthetic_environment: true,
      analyst_auth_required: false,
      supabase_configured: isServerSupabaseConfigured(),
      runtime: "nextjs-supabase-api",
      api_version: "v1",
    });
  }

  if (route === "auth/status") {
    return NextResponse.json({
      auth_required: false,
      mode: isServerSupabaseConfigured() ? "supabase_connected" : "local_sandbox",
      supabase_configured: isServerSupabaseConfigured(),
    });
  }

  if (route === "auth/supabase/health") {
    const sb = getSupabaseServerClient();
    if (!sb) {
      return NextResponse.json({ configured: false, connected: false, latencyMs: null });
    }
    const t0 = Date.now();
    const { error } = await sb.from("system_settings").select("key").limit(1);
    return NextResponse.json({
      configured: true,
      connected: !error,
      latencyMs: Date.now() - t0,
      ...(error ? { error: error.message } : {}),
    });
  }

  if (route === "voice/status") {
    return NextResponse.json({
      elevenlabs_configured: Boolean(process.env.ELEVENLABS_API_KEY?.trim()),
      voice_id: process.env.ELEVENLABS_VOICE_ID?.trim() || "UgBBYS2sOqTuMpoF3BR0",
      model_id: process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_multilingual_v2",
      max_chars: 600,
      rate_limit_per_minute: 20,
    });
  }

  const { db, error } = requireDb();
  if (error || !db) return error!;

  try {
    if (route === "dashboard/overview") {
      const [nodesRes, incRes, detRes, telRes, pbRes, simRes] = await Promise.all([
        db.from("network_nodes").select("id,status,risk_score,zone"),
        db.from("security_incidents").select("*").order("id", { ascending: false }).limit(20),
        db.from("threat_detections").select("*").order("id", { ascending: false }).limit(50),
        db.from("telemetry_events").select("id,severity", { count: "exact", head: true }),
        db.from("soar_playbooks").select("id,enabled"),
        db.from("simulation_sessions").select("*").order("id", { ascending: false }).limit(1),
      ]);
      const nodes = nodesRes.data ?? [];
      const incidents = incRes.data ?? [];
      const detections = detRes.data ?? [];
      const playbooks = pbRes.data ?? [];
      const healthyNodes = nodes.filter((n) => n.status === "healthy").length;
      const compromisedNodes = nodes.filter((n) => n.status === "compromised").length;
      const criticalInc = incidents.filter((i) => String(i.severity).toUpperCase() === "CRITICAL").length;
      const activeInc = incidents.filter((i) => !["closed", "resolved"].includes(String(i.status).toLowerCase())).length;
      const avgRisk = nodes.length ? nodes.reduce((a, b) => a + Number(b.risk_score ?? 0), 0) / nodes.length : 0;

      return NextResponse.json({
        total_nodes: nodes.length,
        healthy_nodes: healthyNodes,
        compromised_nodes: compromisedNodes,
        isolated_nodes: nodes.filter((n) => n.status === "isolated").length,
        network_health_score: nodes.length ? Number(((healthyNodes / nodes.length) * 100).toFixed(1)) : 100,
        active_incidents: activeInc,
        critical_incidents: criticalInc,
        total_detections: detections.length,
        suppressed_duplicates: detections.reduce((a, b) => a + Number(b.suppressed_count ?? 0), 0),
        total_telemetry_events: telRes.count ?? 0,
        threat_exposure_score: Number(Math.min(100, avgRisk * 1.4).toFixed(1)),
        security_posture: criticalInc > 0 ? "CRITICAL" : activeInc > 0 ? "ELEVATED" : "HEALTHY",
        recent_incidents: incidents.slice(0, 6),
        recent_detections: detections.slice(0, 6),
        simulation_status: simRes.data?.[0]?.status ?? "idle",
        response_automation: {
          playbooks_total: playbooks.length,
          playbooks_active: playbooks.filter((p) => Boolean(p.enabled)).length,
          pending_approvals: 0,
          completed_responses: 0,
          failed_actions: 0,
        },
        source: "supabase_postgresql",
        synthetic_environment: true,
      });
    }

    if (route === "network/topology") {
      const [nodes, conns, zones] = await Promise.all([
        db.from("network_nodes").select("*").order("id", { ascending: true }),
        db.from("network_connections").select("*").order("id", { ascending: true }),
        db.from("network_zones").select("*").order("id", { ascending: true }),
      ]);
      return NextResponse.json({
        nodes: nodes.data ?? [],
        connections: conns.data ?? [],
        zones: zones.data ?? [],
        source: "supabase_postgresql",
      });
    }

    if (route === "network/zones") {
      const { data } = await db.from("network_zones").select("*").order("id", { ascending: true });
      const items = data ?? [];
      return NextResponse.json({ items, total: items.length });
    }

    if (route === "network/nodes" || route === "network/assets") {
      const { data } = await db.from("network_nodes").select("*").order("id", { ascending: true });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "network/policies") {
      const { data } = await db.from("segmentation_policies").select("*").order("priority", { ascending: true });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "network/summary") {
      const { data } = await db.from("network_nodes").select("status,zone,risk_score");
      const nodes = data ?? [];
      const healthy = nodes.filter((n) => n.status === "healthy").length;
      return NextResponse.json({
        total_nodes: nodes.length,
        healthy_nodes: healthy,
        at_risk_nodes: nodes.filter((n) => Number(n.risk_score ?? 0) >= 40).length,
        compromised_nodes: nodes.filter((n) => n.status === "compromised").length,
        isolated_nodes: nodes.filter((n) => n.status === "isolated").length,
        health_score: nodes.length ? Number(((healthy / nodes.length) * 100).toFixed(1)) : 100,
      });
    }

    if (route === "telemetry/events") {
      const { data } = await db.from("telemetry_events").select("*").order("id", { ascending: false }).limit(250);
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "telemetry/stats") {
      const { count } = await db.from("telemetry_events").select("id", { count: "exact", head: true });
      const { count: detCount } = await db.from("threat_detections").select("id", { count: "exact", head: true });
      return NextResponse.json({
        total_events: count ?? 0,
        anomalous_scenario_events: 0,
        ml_detections: detCount ?? 0,
        source: "supabase_postgresql",
      });
    }

    if (route === "detection/threats") {
      const { data } = await db.from("threat_detections").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "detection/rules") {
      const { data } = await db.from("detection_rules").select("*").order("id", { ascending: true });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "detection/stats") {
      const { data } = await db.from("threat_detections").select("severity,status");
      const items = data ?? [];
      return NextResponse.json({
        total: items.length,
        critical: items.filter((d) => String(d.severity).toUpperCase() === "CRITICAL").length,
        high: items.filter((d) => String(d.severity).toUpperCase() === "HIGH").length,
        open: items.filter((d) => String(d.status).toLowerCase() === "open").length,
      });
    }

    if (route === "incidents" || route === "incidents/unified") {
      const { data } = await db.from("security_incidents").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "threat-intel/indicators") {
      const { data } = await db.from("threat_indicators").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "threat-intel/sources") {
      const { data } = await db.from("threat_intel_sources").select("*").order("id", { ascending: true });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "threat-intel/correlations") {
      const { data } = await db.from("threat_correlations").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "threat-intel/incidents") {
      const { data } = await db.from("phase5_incidents").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "threat-intel/ml/status") {
      return NextResponse.json({
        active_model: "ConditionedMahalanobisDetector",
        model_version: "2.0.0-ts",
        ready: true,
        calibration_status: "calibrated",
        source: "supabase_postgresql",
      });
    }

    if (route === "soar/playbooks") {
      const { data } = await db.from("soar_playbooks").select("*").order("id", { ascending: true });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "soar/playbook-runs") {
      const { data } = await db.from("soar_playbook_runs").select("*").order("id", { ascending: false });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "soar/controls") {
      const { data } = await db.from("soar_sandbox_controls").select("*").order("id", { ascending: false });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "simulation/status") {
      const { data } = await db.from("simulation_sessions").select("*").order("id", { ascending: false }).limit(1);
      return NextResponse.json(data?.[0] ?? { status: "idle", scenario: "normal", tick_count: 0 });
    }

    if (route === "simulation/scenarios") {
      const { data } = await db.from("simulation_scenarios").select("*").order("id", { ascending: true });
      return NextResponse.json({ items: data ?? [] });
    }

    if (route === "audit/events") {
      const { data } = await db.from("audit_logs").select("*").order("id", { ascending: false });
      return NextResponse.json(paginate(data ?? [], page, pageSize));
    }

    if (route === "audit/summary") {
      const { data } = await db.from("audit_logs").select("outcome");
      const items = data ?? [];
      return NextResponse.json({
        total_events: items.length,
        success_count: items.filter((a) => a.outcome === "success").length,
        denied_count: items.filter((a) => a.outcome === "denied").length,
      });
    }

    if (route === "events/recent") {
      const { data } = await db.from("platform_events").select("*").order("id", { ascending: false }).limit(50);
      return NextResponse.json({ items: data ?? [], source: "supabase_postgresql" });
    }

    return NextResponse.json({ detail: `Endpoint GET /api/v1/${route} not yet ported to Next.js Supabase API.` }, { status: 404 });
  } catch (err) {
    return NextResponse.json(
      { detail: err instanceof Error ? err.message : "Supabase query failed." },
      { status: 500 },
    );
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> },
) {
  const { slug } = await context.params;
  const route = slug.join("/");

  // ElevenLabs TTS proxy (server-only key, free-tier premade George fallback)
  if (route === "voice/tts") {
    const key = process.env.ELEVENLABS_API_KEY?.trim();
    if (!key) {
      return NextResponse.json({ detail: "ElevenLabs API key not configured on server." }, { status: 503 });
    }
    const body = (await req.json().catch(() => ({}))) as { text?: string };
    const text = (body.text ?? "").trim().slice(0, 600);
    if (!text) return NextResponse.json({ detail: "Empty text." }, { status: 422 });

    const voiceId = process.env.ELEVENLABS_VOICE_ID?.trim() || "UgBBYS2sOqTuMpoF3BR0";
    const modelId = process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_multilingual_v2";
    const call = (vid: string) =>
      fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}`, {
        method: "POST",
        headers: { "xi-api-key": key, "Content-Type": "application/json", Accept: "audio/mpeg" },
        body: JSON.stringify({ text, model_id: modelId }),
      });

    let up = await call(voiceId);
    if (up.status === 402 && voiceId !== "JBFqnCBsd6RMkjVDRZzb") {
      up = await call("JBFqnCBsd6RMkjVDRZzb");
    }
    if (!up.ok) {
      return NextResponse.json({ detail: `ElevenLabs TTS failed (HTTP ${up.status}).` }, { status: 502 });
    }
    const buf = Buffer.from(await up.arrayBuffer());
    return new NextResponse(buf, {
      status: 200,
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  }

  return NextResponse.json(
    { detail: `Endpoint POST /api/v1/${route} requires the stateful backend or a dedicated handler.` },
    { status: 501 },
  );
}
