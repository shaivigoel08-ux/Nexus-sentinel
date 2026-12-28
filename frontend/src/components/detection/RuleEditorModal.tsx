"use client";

import { useState } from "react";
import { Modal } from "@/components/ui";
import { ApiError, apiPatch, apiPost } from "@/services/api";
import type { DetectionRule } from "@/types/sentinel";

interface RuleEditorModalProps {
  open: boolean;
  mode: "create" | "edit";
  rule: DetectionRule | null;
  authHeaders: Record<string, string>;
  onClose: () => void;
  onSaved: (msg: string) => void;
  onError: (msg: string) => void;
}

export function RuleEditorModal(props: RuleEditorModalProps) {
  const formKey = `${props.open ? "open" : "closed"}:${props.mode}:${props.rule?.rule_uid ?? ""}`;
  return <RuleEditorModalForm key={formKey} {...props} />;
}

function RuleEditorModalForm({
  open,
  mode,
  rule,
  authHeaders,
  onClose,
  onSaved,
  onError,
}: RuleEditorModalProps) {
  const initialRule = mode === "edit" ? rule : null;
  const [ruleUid, setRuleUid] = useState(initialRule?.rule_uid ?? "");
  const [name, setName] = useState(initialRule?.name ?? "");
  const [description, setDescription] = useState(initialRule?.description ?? "User-configured threshold detection rule");
  const [ruleType, setRuleType] = useState<DetectionRule["rule_type"]>(initialRule?.rule_type ?? "threshold");
  const [category, setCategory] = useState(initialRule?.category ?? "Suspicious authentication activity");
  const [severity, setSeverity] = useState<DetectionRule["severity"]>(initialRule?.severity ?? "HIGH");
  const [windowSec, setWindowSec] = useState(initialRule?.window_seconds ?? 300);
  const [suppSec, setSuppSec] = useState(initialRule?.suppression_window_seconds ?? 60);
  const [mitre, setMitre] = useState(initialRule?.mitre_technique ?? "T1110 Brute Force");
  const [recInv, setRecInv] = useState(
    initialRule?.recommended_investigation ?? "Review source authentication activity and correlated destination incidents.",
  );
  const [enabled, setEnabled] = useState(initialRule?.enabled ?? true);
  const [minAuthFailures, setMinAuthFailures] = useState(
    initialRule?.conditions.min_auth_failures !== undefined
      ? String(initialRule.conditions.min_auth_failures)
      : initialRule
        ? ""
        : "10",
  );
  const [minConnFreq, setMinConnFreq] = useState(
    initialRule?.conditions.min_conn_freq === undefined ? "" : String(initialRule.conditions.min_conn_freq),
  );
  const [minBytesRatio, setMinBytesRatio] = useState(
    initialRule?.conditions.min_bytes_out_ratio === undefined ? "" : String(initialRule.conditions.min_bytes_out_ratio),
  );
  const [minCpu, setMinCpu] = useState(
    initialRule?.conditions.min_cpu === undefined ? "" : String(initialRule.conditions.min_cpu),
  );
  const [anomalyThreshold, setAnomalyThreshold] = useState(
    initialRule?.conditions.anomaly_threshold === undefined ? "" : String(initialRule.conditions.anomaly_threshold),
  );
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const conditions: Record<string, number | boolean> = {};
      if (minAuthFailures.trim() !== "") conditions.min_auth_failures = Number(minAuthFailures);
      if (minConnFreq.trim() !== "") conditions.min_conn_freq = Number(minConnFreq);
      if (minBytesRatio.trim() !== "") conditions.min_bytes_out_ratio = Number(minBytesRatio);
      if (minCpu.trim() !== "") conditions.min_cpu = Number(minCpu);
      if (anomalyThreshold.trim() !== "") conditions.anomaly_threshold = Number(anomalyThreshold);

      if (mode === "edit" && rule) {
        await apiPatch<DetectionRule>(
          `detection/rules/${encodeURIComponent(rule.rule_uid)}`,
          {
            name,
            description,
            category,
            severity,
            enabled,
            window_seconds: windowSec,
            suppression_window_seconds: suppSec,
            mitre_technique: mitre,
            recommended_investigation: recInv,
            conditions,
          },
          authHeaders,
        );
        onSaved(`Updated rule ${rule.rule_uid}`);
      } else {
        const created = await apiPost<DetectionRule>(
          "detection/rules",
          {
            rule_uid: ruleUid.trim() || undefined,
            name,
            description,
            rule_type: ruleType,
            category,
            severity,
            enabled,
            window_seconds: windowSec,
            suppression_window_seconds: suppSec,
            mitre_technique: mitre,
            recommended_investigation: recInv,
            conditions,
          },
          authHeaders,
        );
        onSaved(`Created custom rule ${created.rule_uid}`);
      }
      onClose();
    } catch (err) {
      onError(err instanceof ApiError ? err.detail : "Failed to save rule");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={mode === "edit" ? `Configure Rule · ${rule?.rule_uid}` : "Create Custom Detection Rule"}
      subtitle="Configure thresholds, correlation windows, duplicate suppression cooldowns, and investigation playbooks."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="max-h-[75vh] space-y-3 overflow-y-auto pr-1 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ruleUidInput">Rule UID</label>
            <input
              id="ruleUidInput"
              className="input font-mono text-xs"
              value={ruleUid}
              disabled={mode === "edit"}
              onChange={(e) => setRuleUid(e.target.value)}
              placeholder="RULE-CUSTOM-AUTH"
            />
          </div>
          <div>
            <label className="label" htmlFor="ruleTypeSelect">Engine Type</label>
            <select
              id="ruleTypeSelect"
              className="input text-xs"
              value={ruleType}
              disabled={mode === "edit"}
              onChange={(e) => setRuleType(e.target.value as DetectionRule["rule_type"])}
            >
              <option value="threshold">Threshold</option>
              <option value="signature">Signature</option>
              <option value="correlation">Correlation</option>
              <option value="anomaly">Behavioral ML</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ruleNameInput">Rule Name</label>
            <input id="ruleNameInput" required className="input text-xs" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="ruleSeveritySelect">Severity Classification</label>
            <select
              id="ruleSeveritySelect"
              className="input text-xs"
              value={severity}
              onChange={(e) => setSeverity(e.target.value as DetectionRule["severity"])}
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="CRITICAL">CRITICAL</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ruleCategoryInput">Event Category</label>
            <input id="ruleCategoryInput" className="input text-xs" value={category} onChange={(e) => setCategory(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="ruleMitreInput">MITRE ATT&CK</label>
            <input id="ruleMitreInput" className="input font-mono text-xs" value={mitre} onChange={(e) => setMitre(e.target.value)} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ruleWindowSec">Correlation Window (s)</label>
            <input
              id="ruleWindowSec"
              type="number"
              min={10}
              className="input font-mono text-xs"
              value={windowSec}
              onChange={(e) => setWindowSec(Number(e.target.value))}
            />
          </div>
          <div>
            <label className="label" htmlFor="ruleSuppSec">Duplicate Suppression (s)</label>
            <input
              id="ruleSuppSec"
              type="number"
              min={0}
              className="input font-mono text-xs"
              value={suppSec}
              onChange={(e) => setSuppSec(Number(e.target.value))}
            />
          </div>
        </div>

        <div className="rounded-lg border border-border/70 bg-void/40 p-3">
          <p className="label">Threshold & Condition Parameters (leave blank if unused)</p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="font-mono text-[10px] text-muted" htmlFor="condAuth">min_auth_failures</label>
              <input id="condAuth" type="number" className="input mt-1 font-mono text-xs" value={minAuthFailures} onChange={(e) => setMinAuthFailures(e.target.value)} />
            </div>
            <div>
              <label className="font-mono text-[10px] text-muted" htmlFor="condConn">min_conn_freq</label>
              <input id="condConn" type="number" className="input mt-1 font-mono text-xs" value={minConnFreq} onChange={(e) => setMinConnFreq(e.target.value)} />
            </div>
            <div>
              <label className="font-mono text-[10px] text-muted" htmlFor="condRatio">min_bytes_out_ratio</label>
              <input id="condRatio" type="number" step="0.05" className="input mt-1 font-mono text-xs" value={minBytesRatio} onChange={(e) => setMinBytesRatio(e.target.value)} />
            </div>
            <div>
              <label className="font-mono text-[10px] text-muted" htmlFor="condCpu">min_cpu (%)</label>
              <input id="condCpu" type="number" className="input mt-1 font-mono text-xs" value={minCpu} onChange={(e) => setMinCpu(e.target.value)} />
            </div>
            <div>
              <label className="font-mono text-[10px] text-muted" htmlFor="condAnom">anomaly_threshold</label>
              <input id="condAnom" type="number" step="0.02" className="input mt-1 font-mono text-xs" value={anomalyThreshold} onChange={(e) => setAnomalyThreshold(e.target.value)} />
            </div>
          </div>
        </div>

        <div>
          <label className="label" htmlFor="ruleDesc">Rule Description</label>
          <textarea id="ruleDesc" rows={2} className="input text-xs" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        <div>
          <label className="label" htmlFor="ruleRecInv">Recommended Investigation Playbook</label>
          <textarea id="ruleRecInv" rows={2} className="input text-xs" value={recInv} onChange={(e) => setRecInv(e.target.value)} />
        </div>

        <label className="flex items-center gap-2 text-xs text-ice">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-cyan-400" />
          Rule Active in Detection Pipeline
        </label>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving..." : mode === "edit" ? "Save Rule Configuration" : "Create Detection Rule"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
