import { memo } from "react";
import type { Story } from "@schema/document.js";

export type StoryBarProps = {
  stories: readonly Story[];
  activeStoryId: string | null;
  /** Events in the active story (calls expanded); null when showing the whole model. */
  eventCount: number | null;
  onSelect: (storyId: string | null) => void;
  onNew: () => void;
};

function StoryBarComponent({ stories, activeStoryId, eventCount, onSelect, onNew }: StoryBarProps) {
  const active = stories.find((s) => s.id === activeStoryId);
  const calls = active
    ? active.steps.flatMap((st) => ("story" in st ? [stories.find((s) => s.id === st.story)?.name ?? st.story] : []))
    : [];

  return (
    <section className="story-bar" aria-label="Stories">
      <div className="story-bar__chips" role="tablist">
        <span className="story-bar__label">Story</span>
        <button
          type="button"
          role="tab"
          aria-selected={activeStoryId === null}
          className={`story-chip${activeStoryId === null ? " story-chip--active" : ""}`}
          onClick={() => onSelect(null)}
        >
          Whole model
        </button>
        {stories.map((story) => (
          <button
            key={story.id}
            type="button"
            role="tab"
            aria-selected={story.id === activeStoryId}
            className={`story-chip${story.id === activeStoryId ? " story-chip--active" : ""}`}
            onClick={() => onSelect(story.id)}
          >
            {story.name}
          </button>
        ))}
        <button type="button" className="story-chip story-bar__new" onClick={onNew}>
          + New story
        </button>
      </div>
      <p className="story-bar__message">
        {active ? (
          <>
            {eventCount} event{eventCount === 1 ? "" : "s"}
            {calls.length ? ` · includes ${calls.join(", ")}` : ""}
            {active.description ? ` · ${active.description}` : ""}
          </>
        ) : (
          "Pick a story to focus the timeline on one path through the model."
        )}
      </p>
    </section>
  );
}

export const StoryBar = memo(StoryBarComponent);
