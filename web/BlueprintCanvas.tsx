import { isReactiveBridge } from "../src/bridges.js";
import { bridgeFieldsBySource, externalExchangeFields } from "./bridgeFields";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  PanOnScrollMode,
  Position,
  ReactFlow,
  type Node,
  type Viewport,
} from "@xyflow/react";

import sample from "../samples/apex-bee.json";
import { BlueprintDocumentSchema, type Story } from "@schema/document.js";
import { indexForCanvas } from "@schema/canvas-index.js";
import { buildEdges } from "./edges";
import { computeLayout, type DiagramMode } from "./layout";
import { NODE_H, NODE_W } from "./layoutMetrics";
import { packLayout, type NodeSize } from "./packLayout";
import { LAYOUT_MORPH_MS, useLayoutMorph } from "./useLayoutMorph";
import { StickyNode, formatStickyKindLabel, type StickyData } from "./StickyNode";
import { VerticalEntryEdge } from "./VerticalEntryEdge";
import { computeGutterEmphasis } from "./gutterEmphasis";
import { StreamGutter } from "./StreamGutter";
import { usePinchZoom } from "./usePinchZoom";
import { useHoverPreview } from "./useHoverPreview";
import { useBlueprintSession } from "./useBlueprintSession";
import { useCameraController } from "./useCameraController";
import { useStickyClickDispatch } from "./useStickyClick";
import { sessionToFocusState } from "./sessionState";
import {
  CONTEXT_OPACITY,
  edgeDisplayTier,
  edgeShouldAnimate,
  nodeDisplayTier,
  previewOpacity,
  type DisplayTier,
  type PreviewPhase,
} from "./viewMode";
import { StoryBar } from "./StoryBar";
import { StoryBuilder } from "./StoryBuilder";
import { statusPill } from "./statusPill";
import { scopeDocumentToStory, withoutDatalessExternals } from "./storyScope";
import { storyById, storyEventIds } from "../src/stories.js";
import { nextDiagramMode } from "./diagramMode";
import { streamViewportLooksStale } from "./streamStoryCamera";
import { BAND_LABEL_DESIGN_UI } from "./streamLabels";
import {
  reactiveBridgeActorLabel,
  formatDataTableLaneLabel,
  titleCaseLabel,
  formatLaneLabel,
} from "./laneLabel";

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.5;
const HANDLE_SIZE = 7;

const getFlowPaneSizeFromCanvas = (root: HTMLDivElement | null) => {
  const host = root?.querySelector(".react-flow__renderer") as HTMLElement | null;
  return { width: host?.clientWidth ?? 800, height: host?.clientHeight ?? 600 };
};

/** Explicit handle bounds so edges keep endpoints when node object identity churns. */
function stickyHandles(width: number, height: number) {
  const hw = HANDLE_SIZE;
  const hh = HANDLE_SIZE;
  const cx = width / 2 - hw / 2;
  const cy = height / 2 - hh / 2;
  return [
    { id: "t-in", type: "target" as const, position: Position.Top, x: cx, y: -hh / 2, width: hw, height: hh },
    { id: "t-out", type: "source" as const, position: Position.Top, x: cx, y: -hh / 2, width: hw, height: hh },
    { id: "b-in", type: "target" as const, position: Position.Bottom, x: cx, y: height - hh / 2, width: hw, height: hh },
    { id: "b-out", type: "source" as const, position: Position.Bottom, x: cx, y: height - hh / 2, width: hw, height: hh },
    { id: "l-in", type: "target" as const, position: Position.Left, x: -hw / 2, y: cy, width: hw, height: hh },
    { id: "l-out", type: "source" as const, position: Position.Left, x: -hw / 2, y: cy, width: hw, height: hh },
    { id: "r-out", type: "source" as const, position: Position.Right, x: width - hw / 2, y: cy, width: hw, height: hh },
  ];
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const nodeTypes = {
  sticky: StickyNode,
};

const edgeTypes = {
  verticalEntry: VerticalEntryEdge,
};

function tierStrokeOpacity(
  tier: DisplayTier,
  previewPhase: PreviewPhase,
  base: number,
): number {
  if (tier === "context") return CONTEXT_OPACITY * base;
  if (tier === "preview") return Math.min(0.48, previewOpacity(previewPhase) * base);
  return base;
}

function BoardControls({
  diagramMode,
  onSetDiagramMode,
}: {
  diagramMode: DiagramMode;
  onSetDiagramMode: (mode: DiagramMode) => void;
}) {
  return (
    <div className="app-header-actions">
      <div className="view-mode-toggle" role="group" aria-label="Diagram layout">
        <button
          type="button"
          className={diagramMode === "design" ? "is-active" : ""}
          aria-pressed={diagramMode === "design"}
          onClick={() => onSetDiagramMode("design")}
        >
          Design
        </button>
        <button
          type="button"
          className={diagramMode === "stream" ? "is-active" : ""}
          aria-pressed={diagramMode === "stream"}
          onClick={() => onSetDiagramMode("stream")}
        >
          Streams
        </button>
        <button
          type="button"
          className={diagramMode === "timeline" ? "is-active" : ""}
          aria-pressed={diagramMode === "timeline"}
          onClick={() => onSetDiagramMode("timeline")}
        >
          Stories
        </button>
      </div>
      <div className="view-mode-hint">
        {diagramMode === "design"
          ? "User categories and screens · M or double-click canvas → Streams"
          : diagramMode === "stream"
            ? "Click an event or a stream to mark it · Stories shows that slice · M or double-click → Stories"
            : "One story spine · From and To dim events outside the range · M or double-click → Design"}
      </div>
    </div>
  );
}

function cameraIntentForLayoutMorph(
  mode: DiagramMode,
  focusAnchorId: string | null,
): import("./sessionState").CameraIntent {
  if (focusAnchorId) {
    return { type: "FrameFocusClosure", anchorId: focusAnchorId };
  }
  if (mode === "design") return { type: "FrameDesignBoard" };
  if (mode === "timeline") return { type: "FrameStoryTimeline" };
  return { type: "FrameStoryTimeline" };
}

function cameraIntentForPostMorph(
  mode: DiagramMode,
  focusAnchorId: string | null,
): import("./sessionState").CameraIntent {
  if (focusAnchorId) {
    return { type: "FrameFocusClosure", anchorId: focusAnchorId };
  }
  if (mode === "design") return { type: "FrameDesignBoard" };
  if (mode === "timeline") return { type: "FrameFullBoard" };
  return { type: "FrameStoryTimeline" };
}

function formatFocusLabel(doc: ReturnType<typeof BlueprintDocumentSchema.parse>, anchorId: string): string {
  const node = doc.nodes.find((n) => n.id === anchorId);
  if (!node) return anchorId;
  const kind = formatStickyKindLabel({
    kind: node.type,
    name: node.name,
    faces: node.type === "bridge" ? node.faces : undefined,
    reactive: node.type === "bridge" ? isReactiveBridge(node) : undefined,
    external: node.type === "bridge" ? Boolean(node.hostedExternally) : undefined,
    autoRedirect: node.type === "bridge" ? Boolean(node.autoRedirect) : undefined,
    appRoute: node.type === "bridge" ? Boolean(node.appRoute) : undefined,
    parents: node.type === "bridge" ? node.parents : undefined,
  });
  return `${kind} — ${node.name}`;
}

export function BlueprintCanvas() {
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewportRestored = useRef(false);

  const sampleDoc = useMemo(() => BlueprintDocumentSchema.parse(sample), []);
  /** Stories can be added at runtime (saved back to the sample file by the dev server). */
  const [stories, setStories] = useState<Story[]>(() => sampleDoc.stories);
  const fullDoc = useMemo(() => ({ ...sampleDoc, stories }), [sampleDoc, stories]);
  const [builderOpen, setBuilderOpen] = useState(false);

  const cameraIntentRef = useRef<((intent: import("./sessionState").CameraIntent) => void) | null>(null);
  const { session, dispatch, setViewport } = useBlueprintSession((intent) => {
    cameraIntentRef.current?.(intent);
  });

  const diagramMode = session.board.diagramMode;
  // A saved story id can outlive the story (renamed or removed); fall back to the whole model.
  const activeStoryId = storyById(fullDoc, session.board.activeStoryId ?? "") ? session.board.activeStoryId : null;
  /** Streams and Design always show the whole model; Timeline shows the active story (or everything). */
  const doc = useMemo(
    () => (diagramMode === "timeline" ? withoutDatalessExternals(scopeDocumentToStory(fullDoc, activeStoryId)) : fullDoc),
    [fullDoc, diagramMode, activeStoryId],
  );
  const layout = useMemo(() => computeLayout(doc, diagramMode), [doc, diagramMode]);
  const { positions: morphPositions, isMorphing } = useLayoutMorph(layout.positions);
  const [nodeSizes, setNodeSizes] = useState<Map<string, NodeSize>>(() => new Map());
  const onMeasuredSize = useCallback((nodeId: string, size: NodeSize) => {
    setNodeSizes((prev) => {
      const cur = prev.get(nodeId);
      if (
        cur &&
        Math.round(cur.width) === Math.round(size.width) &&
        Math.round(cur.height) === Math.round(size.height)
      ) {
        return prev;
      }
      const next = new Map(prev);
      next.set(nodeId, {
        width: Math.round(size.width),
        height: Math.round(size.height),
      });
      return next;
    });
  }, []);
  const packed = useMemo(() => {
    // During mode morph, keep base geometry so incomplete interpolations are not re-binned into lanes.
    if (isMorphing) {
      return { positions: morphPositions, streamRows: layout.streamRows };
    }
    return packLayout({ positions: morphPositions, streamRows: layout.streamRows }, nodeSizes);
  }, [isMorphing, morphPositions, layout.streamRows, nodeSizes]);
  const displayPositions = packed.positions;
  const displayStreamRows = packed.streamRows;
  const layoutCameraPending = useRef(false);
  const morphSyncCameraFired = useRef(false);
  const pendingTimelineFullFitRef = useRef(false);
  const diagramModeRef = useRef(diagramMode);
  diagramModeRef.current = diagramMode;

  /** Hide timeline stack + upper gutter bands until stream→timeline morph completes. */
  const [timelineStackDeferred, setTimelineStackDeferred] = useState(false);
  const layoutMorphStartedRef = useRef(false);

  useEffect(() => {
    if (!timelineStackDeferred) return;
    if (isMorphing) {
      layoutMorphStartedRef.current = true;
      return;
    }
    if (!layoutMorphStartedRef.current) return;
    layoutMorphStartedRef.current = false;
    setTimelineStackDeferred(false);
  }, [isMorphing, timelineStackDeferred]);

  const [flowViewport, setFlowViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [gutterHeight, setGutterHeight] = useState(600);
  const gutterRef = useRef<HTMLDivElement>(null);

  const focusStateRef = useRef<ReturnType<typeof sessionToFocusState> | null>(null);
  const previewPhaseRef = useRef<PreviewPhase>("idle");

  const getFlowPaneSize = useCallback(
    () => getFlowPaneSizeFromCanvas(canvasRef.current),
    [],
  );

  const { handleCameraIntent, restoreViewport, onMoveEnd } = useCameraController({
    doc,
    layout,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    getFlowPaneSize,
    getFocusState: () =>
      focusStateRef.current ??
      sessionToFocusState(
        {
          board: {
            diagramMode: "design",
            showAll: false,
            openEventIds: [],
            openOrder: [],
            focusAnchorId: null,
            activeStoryId: null,
          },
          viewport: null,
          hydrated: true,
        },
        null,
      ),
    getPreviewPhase: () => previewPhaseRef.current,
  });

  useEffect(() => {
    cameraIntentRef.current = handleCameraIntent;
  }, [handleCameraIntent]);

  useEffect(() => {
    if (!layoutCameraPending.current) return;

    if (isMorphing) {
      if (!morphSyncCameraFired.current) {
        morphSyncCameraFired.current = true;
        const mode = diagramModeRef.current;
        handleCameraIntent(cameraIntentForLayoutMorph(mode, session.board.focusAnchorId), {
          duration: prefersReducedMotion() ? 0 : LAYOUT_MORPH_MS,
          debounce: false,
        });
      }
      return;
    }

    layoutCameraPending.current = false;
    const mode = diagramModeRef.current;
    const anchorId = session.board.focusAnchorId;

    if (mode === "timeline") {
      if (anchorId) {
        if (!morphSyncCameraFired.current) {
          handleCameraIntent({ type: "FrameFocusClosure", anchorId });
        }
        return;
      }
      pendingTimelineFullFitRef.current = true;
      return;
    }

    if (!morphSyncCameraFired.current) {
      handleCameraIntent(cameraIntentForPostMorph(mode, anchorId));
    }
  }, [isMorphing, handleCameraIntent, session.board.focusAnchorId]);

  useEffect(() => {
    if (!pendingTimelineFullFitRef.current) return;
    if (diagramMode !== "timeline") return;
    if (timelineStackDeferred) return;
    if (session.board.focusAnchorId) return;
    pendingTimelineFullFitRef.current = false;
    handleCameraIntent({ type: "FrameFullBoard" });
  }, [
    diagramMode,
    timelineStackDeferred,
    handleCameraIntent,
    session.board.focusAnchorId,
  ]);

  const activeStory = activeStoryId ? storyById(fullDoc, activeStoryId) : undefined;

  // A new story changes the layout, so hand the camera to the layout-morph machinery above:
  // it frames the board once the scoped positions exist (the reducer cannot know them yet).
  const framedStoryRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!session.hydrated || diagramMode !== "timeline") return;
    if (framedStoryRef.current === undefined) {
      framedStoryRef.current = activeStoryId;
      return;
    }
    if (framedStoryRef.current === activeStoryId) return;
    framedStoryRef.current = activeStoryId;
    layoutCameraPending.current = true;
    morphSyncCameraFired.current = false;
  }, [session.hydrated, diagramMode, activeStoryId]);

  const saveStory = useCallback(
    async (story: Story): Promise<string | null> => {
      try {
        const res = await fetch("/__api/stories", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(story),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; stories?: Story[] };
        if (!res.ok || !body.stories) return body.error ?? `Could not save (HTTP ${res.status}).`;
        setStories(body.stories);
        setBuilderOpen(false);
        dispatch({ type: "SET_STORY", storyId: story.id });
        return null;
      } catch {
        return "Could not reach the dev server. Run `npm run dev` to save stories.";
      }
    },
    [dispatch],
  );

  const { openEventIds, focusAnchorId } = {
    openEventIds: new Set(session.board.openEventIds),
    focusAnchorId: session.board.focusAnchorId,
  };

  /** Disable hover only during story + focus-hold (no pinned slices). */
  const hoverPreviewEnabled =
    diagramMode === "timeline" && !(focusAnchorId !== null && openEventIds.size === 0);

  const eventTargets = useMemo(
    () =>
      doc.nodes
        .filter((n) => n.type === "event")
        .map((n) => ({
          id: n.id,
          position: displayPositions.get(n.id) ?? { x: 0, y: 0 },
        })),
    [doc.nodes, displayPositions],
  );

  const {
    hoverExpandedId,
    previewPhase,
    onPaneMouseMove,
    onPaneMouseLeave,
    clearHover,
  } = useHoverPreview(doc, displayPositions, eventTargets, hoverPreviewEnabled);

  previewPhaseRef.current = previewPhase;

  const focusState = useMemo(
    () => ({
      ...sessionToFocusState(session, hoverExpandedId),
      timelineStackDeferred,
    }),
    [session, hoverExpandedId, timelineStackDeferred],
  );
  focusStateRef.current = focusState;

  usePinchZoom(canvasRef, { minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM });

  useEffect(() => {
    if (!session.hydrated || viewportRestored.current) return;
    viewportRestored.current = true;
    if (session.board.diagramMode === "timeline") {
      return;
    }
    if (session.board.diagramMode === "design") {
      if (session.viewport) restoreViewport(session.viewport);
      else handleCameraIntent({ type: "FrameDesignBoard" });
      return;
    }
    if (session.viewport) {
      const { height } = getFlowPaneSizeFromCanvas(canvasRef.current);
      if (
        streamViewportLooksStale(
          session.viewport.zoom,
          layout,
          doc,
          height,
          MIN_ZOOM,
          MAX_ZOOM,
        )
      ) {
        handleCameraIntent({ type: "FrameStoryTimeline" });
      } else {
        restoreViewport(session.viewport);
      }
    }
  }, [
    session.hydrated,
    session.viewport,
    session.board.diagramMode,
    doc,
    layout,
    restoreViewport,
    handleCameraIntent,
  ]);

  useEffect(() => {
    const el = gutterRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      setGutterHeight(el.clientHeight);
    });
    ro.observe(el);
    setGutterHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  const gutterExpanded = diagramMode === "timeline" && !timelineStackDeferred;

  const beginDiagramModeChange = useCallback(
    (next: DiagramMode) => {
      if (next === diagramMode) return;
      clearHover();
      if (next === "timeline" && (diagramMode === "stream" || diagramMode === "design")) {
        layoutMorphStartedRef.current = false;
        if (!prefersReducedMotion()) {
          setTimelineStackDeferred(true);
        }
      } else if (next !== "timeline") {
        layoutMorphStartedRef.current = false;
        setTimelineStackDeferred(false);
        pendingTimelineFullFitRef.current = false;
      }
      diagramModeRef.current = next;
      layoutCameraPending.current = true;
      morphSyncCameraFired.current = false;
      dispatch({
        type: "SET_DIAGRAM_MODE",
        mode: next,
      });
    },
    [clearHover, dispatch, diagramMode],
  );

  const gutterEmphasis = useMemo(
    () => computeGutterEmphasis(doc, displayStreamRows, focusState, previewPhase),
    [doc, displayStreamRows, focusState, previewPhase],
  );

  const onFlowMove = useCallback((_: unknown, viewport: Viewport) => {
    setFlowViewport(viewport);
  }, []);

  const cycleDiagramMode = useCallback(() => {
    beginDiagramModeChange(nextDiagramMode(diagramMode));
  }, [beginDiagramModeChange, diagramMode]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "m" && event.key !== "M") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
      event.preventDefault();
      cycleDiagramMode();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cycleDiagramMode]);

  const onBoardDoubleClick = useCallback(
    (event: React.MouseEvent) => {
      const el = event.target as HTMLElement;
      if (el.closest(".react-flow__node")) return;
      if (el.closest(".react-flow__controls")) return;
      if (el.closest(".react-flow__minimap")) return;
      if (el.closest(".lane-gutter-host")) return;
      const gutter = gutterRef.current?.getBoundingClientRect();
      if (
        gutter &&
        event.clientX >= gutter.left &&
        event.clientX <= gutter.right &&
        event.clientY >= gutter.top &&
        event.clientY <= gutter.bottom
      ) {
        return;
      }
      cycleDiagramMode();
    },
    [cycleDiagramMode],
  );

  const handleMoveEnd = useCallback(() => {
    onMoveEnd(setViewport);
  }, [onMoveEnd, setViewport]);

  const index = useMemo(() => indexForCanvas(doc), [doc]);

  const baseStickyNodes: Node[] = useMemo(
    () => {
      const streamNameById = new Map(doc.streams.map((s) => [s.id, s.name]));
      const nodeById = new Map(doc.nodes.map((node) => [node.id, node]));
      const streamById = new Map(doc.streams.map((stream) => [stream.id, stream]));
      const laneForStream = (streamId: string | undefined) => {
        if (!streamId) return undefined;
        return formatLaneLabel(streamById.get(streamId)?.band, streamNameById.get(streamId));
      };
      const commandStreamId = (commandId: string): string | undefined => {
        const streamIds = new Set<string>();
        for (const edge of doc.edges) {
          if (edge.rel !== "produces" || edge.from !== commandId) continue;
          const produced = nodeById.get(edge.to);
          if (produced?.type === "event") streamIds.add(produced.streamId);
        }
        if (streamIds.size !== 1) return undefined;
        return [...streamIds][0];
      };
      const reactiveBridgeContext = (bridgeId: string): string | undefined => {
        const streamIds = new Set<string>();
        for (const edge of doc.edges) {
          if (edge.rel !== "issues" || edge.from !== bridgeId) continue;
          const sid = nodeById.get(edge.to)?.type === "command" ? commandStreamId(edge.to) : undefined;
          if (sid) streamIds.add(sid);
        }
        return streamIds.size === 1 ? laneForStream([...streamIds][0]) : undefined;
      };
      return doc.nodes.map((n) => {
        const p = displayPositions.get(n.id) ?? { x: 0, y: 0 };
        let subtitle: string | undefined;
        let laneLabel: string | undefined;
        let contextLabel: string | undefined;
        if (diagramMode === "timeline") {
          if (n.type === "event" || n.type === "screen" || (n.type === "bridge" && (!isReactiveBridge(n) || n.appRoute))) {
            laneLabel = laneForStream(n.streamId);
          } else if (n.type === "command") {
            laneLabel = laneForStream(commandStreamId(n.id) ?? n.streamId);
          } else if (n.type === "dataTable") {
            contextLabel = formatDataTableLaneLabel(doc, n.id);
            // Same context as what this table feeds into: the actor of the screens and bridges that show or watch it.
            const feeders = new Set<string>();
            for (const edge of doc.edges) {
              const ui =
                (edge.rel === "rendersOn" || edge.rel === "observes") && edge.from === n.id
                  ? nodeById.get(edge.to)
                  : undefined;
              if (!ui || (ui.type !== "screen" && ui.type !== "bridge")) continue;
              const reactiveContext = ui.type === "bridge" && isReactiveBridge(ui) && !ui.appRoute ? reactiveBridgeContext(ui.id) : undefined;
              const name = reactiveContext ? reactiveContext.replace(/^Context:\s*/, "") : streamNameById.get(ui.streamId);
              if (name) feeders.add(titleCaseLabel(name));
            }
            if (feeders.size) laneLabel = `Context: ${[...feeders].join(", ")}`;
          } else if (n.type === "bridge") {
            // An automation's context is the context of what it triggers.
            laneLabel = reactiveBridgeContext(n.id) ?? reactiveBridgeActorLabel(n.id, laneForStream(n.streamId));
          }
        } else if (n.type === "command" && n.rejections.length) {
          subtitle = `${n.rejections.length} rejection(s)`;
        }
        const isFocusAnchor = focusAnchorId !== null && n.id === focusAnchorId;
        const selected =
          diagramMode === "stream" && n.type === "event" && openEventIds.has(n.id);
        // Seed size + handles so React Flow can place edges without DOM measurement.
        // Node object identity churns on focus/hover; without measured/handles, adoptUserNodes
        // clears handleBounds and every edge endpoint becomes null → empty edge layer.
        const size = nodeSizes.get(n.id);
        const width = size?.width ?? NODE_W;
        const height = size?.height ?? NODE_H;
        return {
          id: n.id,
          type: "sticky",
          position: p,
          // measured + handles only — avoid width/height so expanded stickies are not clipped.
          measured: { width, height },
          handles: stickyHandles(width, height),
          zIndex: isFocusAnchor ? 5 : 2,
          className: "nopan",
          data: {
            kind: n.type,
            name: n.name,
            subtitle,
            laneLabel,
            contextLabel,
            streamTag:
              (n.type === "command" || n.type === "event") && n.streamTag
                ? n.streamTag
                : undefined,
            fields:
              diagramMode === "timeline" && n.type === "bridge" && n.fields?.length
                ? bridgeFieldsBySource(n)
                : diagramMode === "timeline" && n.type === "external"
                  ? n.sentShape || n.receivedShapes
                    ? undefined
                    : externalExchangeFields(doc, n)
                  : diagramMode === "timeline" &&
              (n.type === "event" ||
                n.type === "bridge" ||
                n.type === "command") &&
              "fields" in n &&
              n.fields?.length
                ? n.fields
                : diagramMode === "timeline" && n.type === "dataTable" && n.fields.length
                  ? n.fields.map((field) => ({
                      name: field.name,
                      type: field.type,
                      description:
                        field.source.kind === "fromEvent"
                          ? `From ${field.source.eventId}.${field.source.field}.${
                              field.source.note ? ` ${field.source.note}` : ""
                            }`
                          : field.source.kind === "derived"
                            ? field.source.note ?? "Derived for this data table."
                            : field.source.kind === "user"
                              ? "Supplied by the user."
                              : field.source.kind === "generated"
                                ? "Generated value."
                                : field.source.note ?? "External value.",
                    }))
                  : undefined,
            apiClientResponse:
              diagramMode === "timeline" &&
              (n.type === "command" || n.type === "bridge") &&
              n.apiClientResponse?.length
                ? n.apiClientResponse
                : undefined,
            sentShape: diagramMode === "timeline" && n.type === "external" ? n.sentShape : undefined,
            receivedShapes: diagramMode === "timeline" && n.type === "external" ? n.receivedShapes : undefined,
            externalName:
              diagramMode === "timeline" && n.type === "bridge" && n.externalName
                ? n.externalName
                : undefined,
            onMeasuredSize,
            isFocusAnchor,
            pill: statusPill(n) ?? undefined,
            selected,
            faces: n.type === "bridge" ? n.faces : undefined,
            externalKind: n.type === "external" ? n.kind : undefined,
            reactive: n.type === "bridge" ? isReactiveBridge(n) : undefined,
            external: n.type === "bridge" && Boolean(n.hostedExternally),
            autoRedirect: n.type === "bridge" && Boolean(n.autoRedirect),
            appRoute: n.type === "bridge" && Boolean(n.appRoute),
            parents:
              n.type === "bridge" && n.parents?.length ? n.parents : undefined,
          } satisfies StickyData,
        };
      });
    },
    [
      doc.nodes,
      doc.streams,
      doc.edges,
      displayPositions,
      focusAnchorId,
      fullDoc,
      activeStoryId,
      diagramMode,
      openEventIds,
      onMeasuredSize,
      nodeSizes,
    ],
  );

  const allEdges = useMemo(
    () =>
      buildEdges(doc, displayPositions, {
        includeStreamEdges: diagramMode === "stream",
        includeEmEdges: diagramMode !== "design",
      }),
    [doc, displayPositions, diagramMode],
  );

  const nodes = useMemo(() => {
    return baseStickyNodes.map((n) => {
      const displayTier = nodeDisplayTier(doc, n.id, focusState, previewPhase);
      return {
        ...n,
        data: {
          ...(n.data as StickyData),
          displayTier,
          previewPhase,
        },
      };
    });
  }, [baseStickyNodes, doc, focusState, previewPhase]);

  const edges = useMemo(() => {
    return allEdges.map((e) => {
      const tier = edgeDisplayTier(doc, e.id, focusState, previewPhase);
      const baseOp = typeof e.style?.opacity === "number" ? e.style.opacity : 0.95;

      if (tier === "hidden") {
        return { ...e, hidden: true };
      }

      const strokeOp = tierStrokeOpacity(tier, previewPhase, baseOp);
      const animate = edgeShouldAnimate(doc, e.id, focusState, previewPhase);

      const classNames = tier === "preview" || tier === "context" ? "preview-edge" : "";

      const stroke = e.style?.stroke;
      const markerEnd =
        e.markerEnd && typeof e.markerEnd === "object"
          ? { ...e.markerEnd, color: typeof stroke === "string" ? stroke : undefined }
          : e.markerEnd;

      return {
        ...e,
        hidden: false,
        animated: animate,
        zIndex: e.zIndex,
        className: classNames || undefined,
        markerEnd,
        style: {
          ...e.style,
          stroke,
          strokeWidth: e.style?.strokeWidth,
          opacity: strokeOp,
          transition: "opacity 0.22s ease, stroke 0.22s ease",
        },
      };
    });
  }, [allEdges, doc, focusState, previewPhase]);

  const onEventClickToggle = useCallback(
    (eventId: string) => {
      clearHover();
      dispatch({ type: "EVENT_CLICK", eventId });
    },
    [clearHover, dispatch],
  );

  const onFocusAnchorToggle = useCallback(
    (nodeId: string) => {
      clearHover();
      dispatch({ type: "FOCUS_ANCHOR_TOGGLE", nodeId });
    },
    [clearHover, dispatch],
  );

  const { onNodeClick, onNodeDoubleClick } = useStickyClickDispatch({
    previewPhase,
    onEventClick: onEventClickToggle,
    onFocusAnchorToggle,
  });

  const showLegend =
    diagramMode !== "design" &&
    (diagramMode === "timeline" ||
      openEventIds.size > 0 ||
      hoverExpandedId !== null ||
      focusAnchorId !== null);

  const metaLine =
    diagramMode === "design"
      ? "Design — screens by user category (double-click canvas to cycle views)"
      : diagramMode === "timeline"
        ? focusAnchorId
          ? `Stories · focus — ${formatFocusLabel(doc, focusAnchorId)}`
          : openEventIds.size > 0
            ? `Stories · ${openEventIds.size} open slice(s)`
            : activeStory
              ? `Stories · ${activeStory.name}`
              : "Stories — whole model on one spine (pick a story to focus)"
        : openEventIds.size > 0
          ? `Streams · ${openEventIds.size} selected`
          : "Streams — click an event or a stream to inspect it";

  const selectedStreamIds = useMemo(() => {
    const ids = new Set<string>();
    if (diagramMode !== "stream") return ids;
    for (const n of doc.nodes) {
      if (n.type === "event" && openEventIds.has(n.id)) ids.add(n.streamId);
    }
    return ids;
  }, [diagramMode, doc.nodes, openEventIds]);

  const onSelectStream = useCallback(
    (streamId: string) => {
      const eventIds = doc.nodes
        .filter((n) => n.type === "event" && n.streamId === streamId)
        .map((n) => n.id);
      dispatch({ type: "TOGGLE_STREAM_SELECTION", eventIds });
    },
    [dispatch, doc.nodes],
  );

  return (
    <>
      <div className="app-top">
        <header className="app-header">
          <div>
            <h1>{index.meta.name}</h1>
            <div className="meta">{metaLine}</div>
          </div>
          <div className="app-header-end">
            <BoardControls diagramMode={diagramMode} onSetDiagramMode={beginDiagramModeChange} />
          </div>
        </header>
          {showLegend ? (
            <div className="legend" role="group" aria-label="Node type key">
              <span className="legend__title">Key</span>
              <span>
                <i style={{ background: "#f5c542" }} /> Event
              </span>
              <span>
                <i style={{ background: "#4a8fd4" }} /> Command
              </span>
              <span>
                <i style={{ background: "#5cb85c" }} /> Data Table
              </span>
              <span>
                <i style={{ background: "#c5d4e8" }} /> Bridge
              </span>
              <span>
                <i style={{ background: "#3a2314" }} /> Outside Entity
              </span>
            </div>
          ) : null}
      </div>
      <div className="app-body">
        {diagramMode === "timeline" ? (
          <StoryBar
            stories={fullDoc.stories}
            activeStoryId={activeStoryId}
            eventCount={activeStory ? storyEventIds(fullDoc, activeStory.id).length : null}
            onSelect={(storyId) => dispatch({ type: "SET_STORY", storyId })}
            onNew={() => setBuilderOpen(true)}
          />
        ) : null}
        {builderOpen ? (
          <StoryBuilder
            doc={fullDoc}
            initialAnchorId={session.board.openEventIds[0] ?? null}
            onSave={saveStory}
            onCancel={() => setBuilderOpen(false)}
          />
        ) : null}
        <div
          className={`canvas-wrap canvas-wrap--${diagramMode}${isMorphing ? " canvas-wrap--morphing" : ""}`}
          ref={canvasRef}
          onDoubleClick={onBoardDoubleClick}
        >
        <div
          ref={gutterRef}
          className="lane-gutter-host"
          onDoubleClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <StreamGutter
            rows={displayStreamRows}
            viewport={flowViewport}
            gutterHeight={gutterHeight}
            emphasis={gutterEmphasis}
            showAll={gutterExpanded}
            bandLabelOverrides={diagramMode === "design" ? { ui: BAND_LABEL_DESIGN_UI } : undefined}
            hideBandLabels={diagramMode === "timeline"}
            selectedStreamIds={selectedStreamIds}
            onSelectStream={diagramMode === "stream" ? onSelectStream : undefined}
          />
        </div>
        <div className="react-flow-host">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            nodesDraggable={false}
            nodesConnectable={false}
            defaultEdgeOptions={{ type: "verticalEntry" }}
            zoomOnScroll={false}
            zoomOnPinch={false}
            zoomOnDoubleClick={false}
            panOnScroll
            panOnScrollMode={PanOnScrollMode.Free}
            panOnScrollSpeed={0.75}
            onPaneMouseMove={onPaneMouseMove}
            onPaneMouseLeave={onPaneMouseLeave}
            onNodeClick={onNodeClick}
            onNodeDoubleClick={onNodeDoubleClick}
            onMove={onFlowMove}
            onMoveEnd={handleMoveEnd}
            onInit={(instance) => setFlowViewport(instance.getViewport())}
            noPanClassName="nopan"
          >
            <Background color="#1e2a3a" gap={24} size={1.2} />
            <Controls showInteractive={false} />
            <MiniMap
              nodeColor={(n) => {
                const k = (n.data as { kind?: string }).kind;
                if (k === "event") return "#f5c542";
                if (k === "command") return "#4a8fd4";
                if (k === "dataTable") return "#5cb85c";
                if (k === "screen") return "#eceff4";
                if (k === "bridge") return "#c5d4e8";
                if (k === "external") return "#3a2314";
                return "#243044";
              }}
              maskColor="rgba(15, 20, 25, 0.88)"
              pannable
              zoomable
            />
          </ReactFlow>
        </div>
        </div>
      </div>
    </>
  );
}
