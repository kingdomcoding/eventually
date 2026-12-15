import type { BlueprintDocument, Workflow } from "./document.js";

export function workflowById(doc: BlueprintDocument, id: string): Workflow | undefined {
  return doc.workflows.find((s) => s.id === id);
}

/**
 * Event ids of a workflow in order, with called workflows expanded in place.
 * Cycles are cut (a workflow already being expanded is skipped) and repeats keep their first position.
 */
export function workflowEventIds(doc: BlueprintDocument, workflowId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();

  const walk = (id: string) => {
    if (visiting.has(id)) return;
    const workflow = workflowById(doc, id);
    if (!workflow) return;
    visiting.add(id);
    for (const step of workflow.steps) {
      if ("event" in step) {
        if (!seen.has(step.event)) {
          seen.add(step.event);
          out.push(step.event);
        }
      } else {
        walk(step.workflow);
      }
    }
    visiting.delete(id);
  };

  walk(workflowId);
  return out;
}

/**
 * Events this workflow shows on their own (`eventOnly` steps), without what produces them or what they feed.
 * An event that is also a full step anywhere in the workflow, called workflows included, is not one.
 */
export function workflowEventOnlyIds(doc: BlueprintDocument, workflowId: string): Set<string> {
  const only = new Set<string>();
  const full = new Set<string>();
  const visiting = new Set<string>();

  const walk = (id: string) => {
    if (visiting.has(id)) return;
    const workflow = workflowById(doc, id);
    if (!workflow) return;
    visiting.add(id);
    for (const step of workflow.steps) {
      if ("event" in step) (step.eventOnly ? only : full).add(step.event);
      else walk(step.workflow);
    }
    visiting.delete(id);
  };

  walk(workflowId);
  for (const id of full) only.delete(id);
  return only;
}

/** Workflows (directly or through calls) that include this event, in document order. */
export function workflowsContainingEvent(doc: BlueprintDocument, eventId: string): Workflow[] {
  return doc.workflows.filter((s) => workflowEventIds(doc, s.id).includes(eventId));
}

/** Workflows that call `workflowId` as a step. */
export function workflowsCalling(doc: BlueprintDocument, workflowId: string): Workflow[] {
  return doc.workflows.filter((s) => s.steps.some((st) => "workflow" in st && st.workflow === workflowId));
}
