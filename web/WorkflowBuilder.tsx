import { useMemo, useState } from "react";
import type { BlueprintDocument, Workflow } from "@schema/document.js";
import { orderedNarrativeEventIds } from "../src/narrativeOrder.js";
import { suggestWorkflowEvents } from "./workflowDraft";

export type WorkflowBuilderProps = {
  doc: BlueprintDocument;
  /** Event to start from (e.g. the one currently open). */
  initialAnchorId: string | null;
  /** Resolves to an error message, or null when saved. */
  onSave: (workflow: Workflow) => Promise<string | null>;
  onCancel: () => void;
};

function slug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function WorkflowBuilder({ doc, initialAnchorId, onSave, onCancel }: WorkflowBuilderProps) {
  const events = useMemo(() => {
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    return orderedNarrativeEventIds(doc).flatMap((id) => {
      const n = byId.get(id);
      return n ? [n] : [];
    });
  }, [doc]);
  const nameOf = (id: string) => doc.nodes.find((n) => n.id === id)?.name ?? id;
  const statusOf = (id: string) => doc.nodes.find((n) => n.id === id)?.status;

  const [anchorId, setAnchorId] = useState<string>(initialAnchorId ?? "");
  const [steps, setSteps] = useState<string[]>(() =>
    initialAnchorId ? suggestWorkflowEvents(doc, initialAnchorId) : [],
  );
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const pickAnchor = (id: string) => {
    setAnchorId(id);
    setSteps(id ? suggestWorkflowEvents(doc, id) : []);
  };
  const move = (i: number, by: -1 | 1) =>
    setSteps((cur) => {
      const j = i + by;
      if (j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const addable = events.filter((e) => !steps.includes(e.id));

  const existing = new Set(doc.workflows.map((s) => s.id));
  const baseId = `workflow-${slug(name) || "untitled"}`;
  let id = baseId;
  for (let n = 2; existing.has(id); n++) id = `${baseId}-${n}`;
  const canSave = name.trim().length > 0 && steps.length > 0 && !saving;

  const save = async () => {
    setSaving(true);
    setError(null);
    const workflow: Workflow = {
      id,
      name: name.trim(),
      ...(description.trim() ? { description: description.trim() } : {}),
      steps: steps.map((event) => ({ event })),
    };
    const err = await onSave(workflow);
    setSaving(false);
    if (err) setError(err);
  };

  return (
    <div className="workflow-builder__backdrop" role="dialog" aria-label="New workflow">
      <div className="workflow-builder">
        <h2 className="workflow-builder__title">New workflow</h2>

        <label className="workflow-builder__field">
          <span>Start from an event</span>
          <select value={anchorId} onChange={(e) => pickAnchor(e.target.value)}>
            <option value="">Choose an event…</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        <p className="workflow-builder__hint">
          The steps below are a first draft from the events causally linked to it. Remove, add and reorder
          until the workflow reads right.
        </p>

        <ol className="workflow-builder__steps">
          {steps.map((stepId, i) => (
            <li key={stepId} className="workflow-builder__step">
              <span className="workflow-builder__step-name">
                {nameOf(stepId)}
                {statusOf(stepId) === "new" ? <em className="workflow-builder__new">new</em> : null}
              </span>
              <span className="workflow-builder__step-actions">
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Move down"
                  disabled={i === steps.length - 1}
                  onClick={() => move(i, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${nameOf(stepId)}`}
                  onClick={() => setSteps((cur) => cur.filter((s) => s !== stepId))}
                >
                  ✕
                </button>
              </span>
            </li>
          ))}
          {steps.length === 0 ? <li className="workflow-builder__empty">No steps yet.</li> : null}
        </ol>

        <label className="workflow-builder__field">
          <span>Add another event</span>
          <select
            value=""
            onChange={(e) => {
              const v = e.target.value;
              if (v) setSteps((cur) => [...cur, v]);
            }}
          >
            <option value="">Add an event…</option>
            {addable.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>

        <label className="workflow-builder__field">
          <span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Study group join" />
        </label>
        <label className="workflow-builder__field">
          <span>Description (optional)</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>

        {error ? <p className="workflow-builder__error">{error}</p> : null}
        <div className="workflow-builder__buttons">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="workflow-builder__save" disabled={!canSave} onClick={save}>
            {saving ? "Saving…" : "Save workflow"}
          </button>
        </div>
      </div>
    </div>
  );
}
