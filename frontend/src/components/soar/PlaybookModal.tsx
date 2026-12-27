"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui";
import { ApiError, apiPatch, apiPost } from "@/services/api";
import type { SoarPlaybook, SoarPlaybookStep } from "@/types/sentinel";

interface PlaybookModalProps {
  open: boolean;
  mode: "create" | "edit";
  playbook: SoarPlaybook | null;
  availableActions: string[];
  authHeaders: Record<string, string>;
  onClose: () => void;
  onSaved: (detail: string) => void;
  onError: (detail: string) => void;
}

export function PlaybookModal({
  open,
  mode,
  playbook,
  availableActions,
  authHeaders,
  onClose,
  onSaved,
  onError,
}: PlaybookModalProps) {
  const [pbUid, setPbUid] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [requireApproval, setRequireApproval] = useState(true);
  const [autoRollback, setAutoRollback] = useState(true);
  const [minSeverity, setMinSeverity] = useState("HIGH");
  const [minRiskScore, setMinRiskScore] = useState(70);
  const [categoriesText, setCategoriesText] = useState("");
  const [steps, setSteps] = useState<SoarPlaybookStep[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && playbook) {
      setPbUid(playbook.playbook_uid);
      setName(playbook.name);
      setDescription(playbook.description);
      setEnabled(playbook.enabled);
      setRequireApproval(playbook.require_approval);
      setAutoRollback(playbook.auto_rollback_on_failure);
      setMinSeverity(playbook.conditions.min_severity ?? "HIGH");
      setMinRiskScore(playbook.conditions.min_risk_score ?? 65);
      setCategoriesText((playbook.conditions.categories ?? []).join(", "));
      setSteps(playbook.steps);
    } else {
      setPbUid("");
      setName("");
      setDescription("Automated multi-step synthetic containment workflow");
      setEnabled(true);
      setRequireApproval(true);
      setAutoRollback(true);
      setMinSeverity("HIGH");
      setMinRiskScore(70);
      setCategoriesText("");
      setSteps([
        {
          step_order: 1,
          action_type: "apply_firewall_rule",
          target_strategy: "source_node",
          require_human_approval: true,
        },
        {
          step_order: 2,
          action_type: "isolate_node",
          target_strategy: "source_node",
          require_human_approval: true,
        },
      ]);
    }
  }, [open, mode, playbook]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const categories = categoriesText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const normalizedSteps = steps.map((s, idx) => ({ ...s, step_order: idx + 1 }));
      const conditions = {
        min_severity: minSeverity,
        min_risk_score: minRiskScore,
        ...(categories.length > 0 ? { categories } : {}),
      };

      if (mode === "edit" && playbook) {
        await apiPatch<SoarPlaybook>(
          `soar/playbooks/${encodeURIComponent(playbook.playbook_uid)}`,
          {
            name,
            description,
            enabled,
            require_approval: requireApproval,
            auto_rollback_on_failure: autoRollback,
            conditions,
            steps: normalizedSteps,
          },
          authHeaders,
        );
        onSaved(`Playbook ${playbook.playbook_uid} updated.`);
      } else {
        const created = await apiPost<SoarPlaybook>(
          "soar/playbooks",
          {
            playbook_uid: pbUid.trim() || undefined,
            name,
            description,
            enabled,
            trigger_event_type: "detection",
            require_approval: requireApproval,
            auto_rollback_on_failure: autoRollback,
            conditions,
            steps: normalizedSteps,
          },
          authHeaders,
        );
        onSaved(`Playbook ${created.playbook_uid} created.`);
      }
      onClose();
    } catch (err) {
      onError(err instanceof ApiError ? err.detail : "Failed to save playbook");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      title={mode === "edit" ? `Configure SOAR Playbook · ${playbook?.playbook_uid}` : "Create Automated SOAR Playbook"}
      subtitle="Define event triggers, severity/risk conditions, ordered defensive actions, human approval gates, and rollback behavior."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="max-h-[75vh] space-y-3 overflow-y-auto pr-1 text-xs">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="pbUidInput">Playbook UID</label>
            <input
              id="pbUidInput"
              className="input font-mono text-xs"
              value={pbUid}
              disabled={mode === "edit"}
              onChange={(e) => setPbUid(e.target.value)}
              placeholder="PB-CUSTOM-LOCK"
            />
          </div>
          <div>
            <label className="label" htmlFor="pbNameInput">Playbook Name</label>
            <input id="pbNameInput" required className="input text-xs" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label" htmlFor="pbDescInput">Description</label>
          <textarea id="pbDescInput" rows={2} className="input text-xs" value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>

        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="label" htmlFor="pbMinSev">Min Severity</label>
            <select id="pbMinSev" className="input text-xs" value={minSeverity} onChange={(e) => setMinSeverity(e.target.value)}>
              {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pbMinRisk">Min Risk Score</label>
            <input
              id="pbMinRisk"
              type="number"
              min={0}
              max={100}
              className="input font-mono text-xs"
              value={minRiskScore}
              onChange={(e) => setMinRiskScore(Number(e.target.value))}
            />
          </div>
          <div>
            <label className="label" htmlFor="pbCats">Categories (comma sep)</label>
            <input
              id="pbCats"
              className="input text-xs"
              value={categoriesText}
              onChange={(e) => setCategoriesText(e.target.value)}
              placeholder="Any or e.g. Unusual data transfer"
            />
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-border/70 bg-void/40 p-3">
          <div className="flex items-center justify-between">
            <span className="label mb-0">Ordered Playbook Steps ({steps.length})</span>
            <button
              type="button"
              onClick={() =>
                setSteps([
                  ...steps,
                  {
                    step_order: steps.length + 1,
                    action_type: "increase_monitoring",
                    target_strategy: "source_node",
                    require_human_approval: true,
                  },
                ])
              }
              className="btn-ghost px-2 py-1 text-[10px]"
            >
              <Plus className="h-3 w-3" /> Add Step
            </button>
          </div>
          {steps.map((st, idx) => (
            <div key={idx} className="grid grid-cols-12 items-center gap-1.5 rounded border border-border/50 bg-void/60 p-2">
              <span className="col-span-1 font-mono text-[10px] text-cyan-glow">#{idx + 1}</span>
              <select
                className="input col-span-5 py-1 text-[11px]"
                value={st.action_type}
                onChange={(e) => {
                  const next = [...steps];
                  next[idx] = { ...st, action_type: e.target.value };
                  setSteps(next);
                }}
              >
                {availableActions.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
              <select
                className="input col-span-4 py-1 text-[11px]"
                value={st.target_strategy}
                onChange={(e) => {
                  const next = [...steps];
                  next[idx] = { ...st, target_strategy: e.target.value as SoarPlaybookStep["target_strategy"] };
                  setSteps(next);
                }}
              >
                <option value="source_node">Source Asset</option>
                <option value="destination_node">Destination Asset</option>
                <option value="connection">Active Link</option>
                <option value="synthetic_account">Synthetic Account</option>
                <option value="synthetic_file">Synthetic File</option>
              </select>
              <button
                type="button"
                disabled={steps.length <= 1}
                onClick={() => setSteps(steps.filter((_, j) => j !== idx))}
                className="btn-ghost col-span-2 px-1.5 py-1 text-[10px] text-rose-glow"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-4 pt-1">
          <label className="flex items-center gap-1.5 text-xs text-ice">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="accent-cyan-400" />
            Playbook Enabled
          </label>
          <label className="flex items-center gap-1.5 text-xs text-ice">
            <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} className="accent-amber-400" />
            Require Human Approval
          </label>
          <label className="flex items-center gap-1.5 text-xs text-ice">
            <input type="checkbox" checked={autoRollback} onChange={(e) => setAutoRollback(e.target.checked)} className="accent-emerald-400" />
            Auto-Rollback on Failure
          </label>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={saving}>
            {saving ? "Saving..." : mode === "edit" ? "Save Playbook" : "Create Playbook"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
