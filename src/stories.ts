import type { BlueprintDocument, Story } from "./document.js";

export function storyById(doc: BlueprintDocument, id: string): Story | undefined {
  return doc.stories.find((s) => s.id === id);
}

/**
 * Event ids of a story in order, with called stories expanded in place.
 * Cycles are cut (a story already being expanded is skipped) and repeats keep their first position.
 */
export function storyEventIds(doc: BlueprintDocument, storyId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visiting = new Set<string>();

  const walk = (id: string) => {
    if (visiting.has(id)) return;
    const story = storyById(doc, id);
    if (!story) return;
    visiting.add(id);
    for (const step of story.steps) {
      if ("event" in step) {
        if (!seen.has(step.event)) {
          seen.add(step.event);
          out.push(step.event);
        }
      } else {
        walk(step.story);
      }
    }
    visiting.delete(id);
  };

  walk(storyId);
  return out;
}

/** Stories (directly or through calls) that include this event, in document order. */
export function storiesContainingEvent(doc: BlueprintDocument, eventId: string): Story[] {
  return doc.stories.filter((s) => storyEventIds(doc, s.id).includes(eventId));
}

/** Stories that call `storyId` as a step. */
export function storiesCalling(doc: BlueprintDocument, storyId: string): Story[] {
  return doc.stories.filter((s) => s.steps.some((st) => "story" in st && st.story === storyId));
}
