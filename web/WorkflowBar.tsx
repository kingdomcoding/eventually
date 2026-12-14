import { memo } from "react";
import type { Workflow } from "@schema/document.js";

export type WorkflowBarProps = {
  workflows: readonly Workflow[];
  activeWorkflowId: string | null;
  /** Events in the active workflow (calls expanded); null when showing the whole model. */
  eventCount: number | null;
  onSelect: (workflowId: string | null) => void;
  onNew: () => void;
};

function WorkflowBarComponent({ workflows, activeWorkflowId, eventCount, onSelect, onNew }: WorkflowBarProps) {
  const active = workflows.find((s) => s.id === activeWorkflowId);
  const calls = active
    ? active.steps.flatMap((st) => ("workflow" in st ? [workflows.find((s) => s.id === st.workflow)?.name ?? st.workflow] : []))
    : [];

  return (
    <section className="workflow-bar" aria-label="Workflows">
      <div className="workflow-bar__chips" role="tablist">
        <span className="workflow-bar__label">Workflow</span>
        <button
          type="button"
          role="tab"
          aria-selected={activeWorkflowId === null}
          className={`workflow-chip${activeWorkflowId === null ? " workflow-chip--active" : ""}`}
          onClick={() => onSelect(null)}
        >
          Whole model
        </button>
        {workflows.map((workflow) => (
          <button
            key={workflow.id}
            type="button"
            role="tab"
            aria-selected={workflow.id === activeWorkflowId}
            className={`workflow-chip${workflow.id === activeWorkflowId ? " workflow-chip--active" : ""}`}
            onClick={() => onSelect(workflow.id)}
          >
            {workflow.name}
          </button>
        ))}
        <button type="button" className="workflow-chip workflow-bar__new" onClick={onNew}>
          + New workflow
        </button>
      </div>
      <p className="workflow-bar__message">
        {active ? (
          <>
            {eventCount} event{eventCount === 1 ? "" : "s"}
            {calls.length ? ` · includes ${calls.join(", ")}` : ""}
            {active.description ? ` · ${active.description}` : ""}
          </>
        ) : (
          "Pick a workflow to focus the timeline on one path through the model."
        )}
      </p>
    </section>
  );
}

export const WorkflowBar = memo(WorkflowBarComponent);
