import { isReactiveBridge } from "../src/bridges.js";
import { alignOutcomeCommands, expandOutcomes, isErrorOutcomeCard } from "./outcomes";
import { bridgeFieldsBySource, externalExchangeFields } from "./bridgeFields";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  Controls,
  MiniMap,
  PanOnScrollMode,
  MarkerType,
  Position,
  ReactFlow,
  type Node,
  type Viewport,
} from "@xyflow/react";

import sample from "../samples/apex-bee.json";
import { BlueprintDocumentSchema, type Workflow } from "@schema/document.js";
import { indexForCanvas } from "@schema/canvas-index.js";
import { buildEdges, SOURCE_STROKE, STROKE_DASH, VERTICAL_ENTRY_EDGE_TYPE } from "./edges";
import { OutcomeBoxNode } from "./OutcomeBoxNode";
import { computeLayout, type DiagramMode } from "./layout";
import { NODE_H, NODE_W } from "./layoutMetrics";
import { packLayout, type NodeSize } from "./packLayout";
import { LAYOUT_MORPH_MS, useLayoutMorph } from "./useLayoutMorph";
import { StickyNode, formatStickyKindLabel, type StickyData } from "./StickyNode";
import { BusFeedEdge, VerticalEntryEdge } from "./VerticalEntryEdge";
import { EventPillNode } from "./EventPillNode";
import { computeGutterEmphasis } from "./gutterEmphasis";
import { StreamGutter } from "./StreamGutter";
import { usePinchZoom } from "./usePinchZoom";
import { useHoverPreview } from "./useHoverPreview";
import { useBlueprintSession } from "./useBlueprintSession";
import { useCameraController } from "./useCameraController";
import { TAP_ACTIONS_ENABLED } from "./tapActions";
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
import { WorkflowBar } from "./WorkflowBar";
import { WorkflowBuilder } from "./WorkflowBuilder";
import { statusPill } from "./statusPill";
import { centerCommandsOverEvents, centerExternalGroups, commandCardIds, placeTablesUnderRoutes, secondaryExternalIds, tidyOutcomeGroups } from "./externalSpread";
import { scopeDocumentToWorkflow, withoutDatalessExternals } from "./workflowScope";
import { workflowById, workflowEventIds } from "../src/workflows.js";
import { nextDiagramMode } from "./diagramMode";
import { streamViewportLooksStale } from "./streamWorkflowCamera";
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
  outcomeBox: OutcomeBoxNode,
  eventPill: EventPillNode,
};

let pillMeasurer: CanvasRenderingContext2D | null | undefined;
/** Real text width of a pill label (0.78rem, semibold), plus its side padding. */
function pillWidth(label: string): number {
  if (pillMeasurer === undefined) pillMeasurer = document.createElement("canvas").getContext("2d");
  if (!pillMeasurer) return Math.round(label.length * 7.4 + 32);
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  pillMeasurer.font = `600 ${0.78 * rem}px ${family}`;
  return Math.ceil(pillMeasurer.measureText(label).width + 0.7 * rem * 2 + 2);
}

const edgeTypes = {
  verticalEntry: VerticalEntryEdge,
  busFeed: BusFeedEdge,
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
          Workflows
        </button>
      </div>
      <div className="view-mode-hint">
        {diagramMode === "design"
          ? (TAP_ACTIONS_ENABLED ? "User categories and screens · M or double-click canvas → Streams" : "User categories and screens · M → Streams")
          : diagramMode === "stream"
            ? (TAP_ACTIONS_ENABLED ? "Click an event or a stream to mark it · Workflows shows that slice · M or double-click → Workflows" : "Workflows shows a slice · M → Workflows")
            : (TAP_ACTIONS_ENABLED ? "One workflow spine · From and To dim events outside the range · M or double-click → Design" : "One workflow spine · From and To dim events outside the range · M → Design")}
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
  if (mode === "timeline") return { type: "FrameWorkflowTimeline" };
  return { type: "FrameWorkflowTimeline" };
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
  return { type: "FrameWorkflowTimeline" };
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
    appRoute: node.type === "bridge" ? Boolean(node.appRoute) : undefined,
    parents: node.type === "bridge" ? node.parents : undefined,
  });
  return `${kind} — ${node.name}`;
}

export function BlueprintCanvas() {
  const canvasRef = useRef<HTMLDivElement>(null);
  const viewportRestored = useRef(false);

  const sampleDoc = useMemo(() => BlueprintDocumentSchema.parse(sample), []);
  /** Workflows can be added at runtime (saved back to the sample file by the dev server). */
  const [workflows, setWorkflows] = useState<Workflow[]>(() => sampleDoc.workflows);
  const fullDoc = useMemo(() => ({ ...sampleDoc, workflows }), [sampleDoc, workflows]);
  const [builderOpen, setBuilderOpen] = useState(false);

  const cameraIntentRef = useRef<((intent: import("./sessionState").CameraIntent) => void) | null>(null);
  const { session, dispatch, setViewport } = useBlueprintSession((intent) => {
    cameraIntentRef.current?.(intent);
  });

  const diagramMode = session.board.diagramMode;
  // A saved workflow id can outlive the workflow (renamed or removed); fall back to the whole model.
  const activeWorkflowId = workflowById(fullDoc, session.board.activeWorkflowId ?? "") ? session.board.activeWorkflowId : null;
  /** Streams and Design always show the whole model; Timeline shows the active workflow (or everything). */
  const scopedDoc = useMemo(
    () => (diagramMode === "timeline" ? withoutDatalessExternals(scopeDocumentToWorkflow(fullDoc, activeWorkflowId)) : fullDoc),
    [fullDoc, diagramMode, activeWorkflowId],
  );
  /** Timeline: each command's outcomes become boxes of events (shared events shown again in each box). */
  const { doc, boxes: outcomeBoxes } = useMemo(
    () => (diagramMode === "timeline" ? expandOutcomes(scopedDoc) : { doc: scopedDoc, boxes: [] }),
    [scopedDoc, diagramMode],
  );
  const layout = useMemo(() => {
    const base = computeLayout(doc, diagramMode);
    return outcomeBoxes.length ? { ...base, positions: alignOutcomeCommands(doc, base.positions, outcomeBoxes) } : base;
  }, [doc, diagramMode, outcomeBoxes]);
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
    const floating = new Set([...secondaryExternalIds(doc), ...commandCardIds(doc, outcomeBoxes)]);
    const packedBase = packLayout({ positions: morphPositions, streamRows: layout.streamRows }, nodeSizes, floating);
    const tidied = tidyOutcomeGroups(packedBase.positions, nodeSizes, outcomeBoxes);
    const centred = centerCommandsOverEvents(doc, tidied, nodeSizes, outcomeBoxes);
    return { ...packedBase, positions: placeTablesUnderRoutes(doc, centerExternalGroups(doc, centred, nodeSizes), nodeSizes) };
  }, [isMorphing, morphPositions, layout.streamRows, nodeSizes, doc, outcomeBoxes]);
  const displayPositions = packed.positions;
  const packedStreamRows = packed.streamRows;
  /** A shared event shown in several boxes: one pill on a level bus under the copies, one line rising beside the group to the table. */
  const sharedFeeds = useMemo(() => {
    const groups = new Map<string, { tableId: string; baseId: string; edges: typeof doc.edges }>();
    for (const e of doc.edges) {
      if (e.rel !== "updates" || !e.from.includes("~")) continue;
      const baseId = e.from.split("~")[0]!;
      const key = `${e.to}|${baseId}`;
      if (!groups.has(key)) groups.set(key, { tableId: e.to, baseId, edges: [] });
    }
    for (const e of doc.edges) {
      if (e.rel !== "updates") continue;
      const g = groups.get(`${e.to}|${e.from.split("~")[0]}`);
      if (g) g.edges.push(e);
    }
    const out: Array<{
      key: string;
      pillId: string;
      label: string;
      width: number;
      x: number;
      y: number;
      tableId: string;
      edges: typeof doc.edges;
    }> = [];
    for (const [key, g] of groups) {
      const table = displayPositions.get(g.tableId);
      const feederBottoms = g.edges
        .map((e) => {
          const p = displayPositions.get(e.from);
          return p ? p.y + (nodeSizes.get(e.from)?.height ?? NODE_H) : undefined;
        })
        .filter((y): y is number => y !== undefined);
      if (!table || !feederBottoms.length) continue;
      const tableSize = nodeSizes.get(g.tableId);
      const cx = table.x + (tableSize?.width ?? NODE_W) / 2;
      // The copies gather on a level line under the events row; one line then rises beside the group to the table.
      const busY = Math.max(...feederBottoms) + 64;
      const label = doc.nodes.find((n) => n.id === g.baseId)?.name ?? "";
      const width = pillWidth(label);
      out.push({ key, pillId: `shared-pill-${key}`, label, width, x: cx - width / 2, y: busY - 13, tableId: g.tableId, edges: g.edges });
    }
    return out;
  }, [doc, displayPositions, nodeSizes]);

  /** The events lane grows at the bottom so a shared-event pill and its gathering line sit inside the band. */
  const displayStreamRows = useMemo(() => {
    if (!sharedFeeds.length) return packedStreamRows;
    return packedStreamRows.map((row) => {
      if (row.band !== "events") return row;
      const bottom = Math.max(
        ...sharedFeeds.filter((s) => s.y >= row.y && s.y <= row.yLine + 200).map((s) => s.y + 26 + 24),
        row.yLine,
      );
      return bottom > row.yLine ? { ...row, height: row.height + (bottom - row.yLine), yLine: bottom } : row;
    });
  }, [packedStreamRows, sharedFeeds]);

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
            activeWorkflowId: null,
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

  const activeWorkflow = activeWorkflowId ? workflowById(fullDoc, activeWorkflowId) : undefined;

  // A new workflow changes the layout, so hand the camera to the layout-morph machinery above:
  // it frames the board once the scoped positions exist (the reducer cannot know them yet).
  const framedWorkflowRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!session.hydrated || diagramMode !== "timeline") return;
    if (framedWorkflowRef.current === undefined) {
      framedWorkflowRef.current = activeWorkflowId;
      return;
    }
    if (framedWorkflowRef.current === activeWorkflowId) return;
    framedWorkflowRef.current = activeWorkflowId;
    layoutCameraPending.current = true;
    morphSyncCameraFired.current = false;
  }, [session.hydrated, diagramMode, activeWorkflowId]);

  const saveWorkflow = useCallback(
    async (workflow: Workflow): Promise<string | null> => {
      try {
        const res = await fetch("/__api/workflows", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(workflow),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; workflows?: Workflow[] };
        if (!res.ok || !body.workflows) return body.error ?? `Could not save (HTTP ${res.status}).`;
        setWorkflows(body.workflows);
        setBuilderOpen(false);
        dispatch({ type: "SET_WORKFLOW", workflowId: workflow.id });
        return null;
      } catch {
        return "Could not reach the dev server. Run `npm run dev` to save workflows.";
      }
    },
    [dispatch],
  );

  const { openEventIds, focusAnchorId } = {
    openEventIds: new Set(session.board.openEventIds),
    focusAnchorId: session.board.focusAnchorId,
  };

  /** Disable hover only during workflow + focus-hold (no pinned slices). */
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
        handleCameraIntent({ type: "FrameWorkflowTimeline" });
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
        const stream = streamById.get(streamId);
        return formatLaneLabel(stream?.band, stream?.context ?? streamNameById.get(streamId));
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
            errorOutcome: isErrorOutcomeCard(n.id) || undefined,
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
      activeWorkflowId,
      diagramMode,
      openEventIds,
      onMeasuredSize,
      nodeSizes,
    ],
  );

  /** Where each outcome box sits: around its events, with room for the label above. */
  const outcomeBoxNodes = useMemo((): Node[] => {
    const PAD = 16;
    const TOP = 14;
    const BOTTOM = 30;
    const out: Node[] = [];
    // The boxes of one command share a top and a bottom, set by its tallest card.
    const rows = new Map<string, { minY: number; maxY: number }>();
    for (const box of outcomeBoxes) {
      for (const id of box.eventIds) {
        const p = displayPositions.get(id);
        if (!p) continue;
        const row = rows.get(box.commandId) ?? { minY: Infinity, maxY: -Infinity };
        row.minY = Math.min(row.minY, p.y);
        row.maxY = Math.max(row.maxY, p.y + (nodeSizes.get(id)?.height ?? NODE_H));
        rows.set(box.commandId, row);
      }
    }
    for (const box of outcomeBoxes) {
      const placed = box.eventIds
        .map((id) => ({ p: displayPositions.get(id), size: nodeSizes.get(id) }))
        .filter((x): x is { p: { x: number; y: number }; size: NodeSize | undefined } => Boolean(x.p));
      if (!placed.length) continue;
      const minX = Math.min(...placed.map((x) => x.p.x));
      const maxX = Math.max(...placed.map((x) => x.p.x + (x.size?.width ?? NODE_W)));
      const row = rows.get(box.commandId)!;
      const minY = row.minY;
      const maxY = row.maxY;
      const width = maxX - minX + PAD * 2;
      const height = maxY - minY + TOP + BOTTOM;
      out.push({
        id: box.id,
        type: "outcomeBox",
        position: { x: minX - PAD, y: minY - TOP },
        measured: { width, height },
        width,
        height,
        handles: stickyHandles(width, height),
        zIndex: 1,
        draggable: false,
        selectable: false,
        focusable: false,
        className: "nopan",
        data: { label: box.label, color: box.color },
      });
    }
    return out;
  }, [outcomeBoxes, displayPositions, nodeSizes]);

  const allEdges = useMemo(() => {
    const outcomeCommandIds = new Set(outcomeBoxes.map((b) => b.commandId));
    // Links from a command to its events are drawn as one link per outcome box instead.
    const sharedEdgeIds = new Set(sharedFeeds.flatMap((s) => s.edges.map((e) => e.id)));
    const shown =
      outcomeCommandIds.size || sharedEdgeIds.size
        ? {
            ...doc,
            edges: doc.edges.filter(
              (e) => !(e.rel === "produces" && outcomeCommandIds.has(e.from)) && !sharedEdgeIds.has(e.id),
            ),
          }
        : doc;
    const base = buildEdges(shown, displayPositions, {
      includeStreamEdges: diagramMode === "stream",
      includeEmEdges: diagramMode !== "design",
    });
    const boxEdges = outcomeBoxes.map((box) => {
      const tierEdge = doc.edges.find((e) => e.rel === "produces" && e.from === box.commandId && e.to === box.eventIds[0]);
      return {
        id: `outcome-link-${box.id}`,
        source: box.commandId,
        target: box.id,
        sourceHandle: "b-out",
        targetHandle: "t-in",
        type: VERTICAL_ENTRY_EDGE_TYPE,
        zIndex: 6,
        markerEnd: { type: MarkerType.ArrowClosed, orient: "auto" as const, color: SOURCE_STROKE.command },
        animated: false,
        data: { tierEdgeId: tierEdge?.id },
        style: { stroke: SOURCE_STROKE.command, strokeWidth: 2.5, strokeDasharray: STROKE_DASH, opacity: 0.95 },
      };
    });
    const yellow = SOURCE_STROKE.event;
    const sharedEdges = sharedFeeds.flatMap((s) => {
      const cx = s.x + s.width / 2;
      const feeds = s.edges.map((e) => ({
        id: `shared-feed-${e.id}`,
        source: e.from,
        target: s.pillId,
        sourceHandle: "b-out",
        targetHandle: (displayPositions.get(e.from)?.x ?? 0) < cx ? "l-in" : "r-in",
        type: "busFeed",
        zIndex: 6,
        animated: false,
        data: { tierEdgeId: e.id },
        style: { stroke: yellow, strokeWidth: 2.5, strokeDasharray: STROKE_DASH, opacity: 0.95 },
      }));
      const onward = {
        id: `shared-out-${s.key}`,
        source: s.pillId,
        target: s.tableId,
        sourceHandle: "t-out",
        targetHandle: "b-in",
        type: VERTICAL_ENTRY_EDGE_TYPE,
        zIndex: 6,
        animated: false,
        markerEnd: { type: MarkerType.ArrowClosed, orient: "auto" as const, color: yellow },
        data: { tierEdgeId: s.edges[0]!.id },
        style: { stroke: yellow, strokeWidth: 2.5, strokeDasharray: STROKE_DASH, opacity: 0.95 },
      };
      return [...feeds, onward];
    });
    return [...base, ...boxEdges, ...sharedEdges];
  }, [doc, displayPositions, diagramMode, outcomeBoxes, sharedFeeds]);

  const nodes = useMemo(() => {
    const boxes = outcomeBoxNodes.map((n) => {
      const commandId = outcomeBoxes.find((b) => b.id === n.id)?.commandId;
      const tier = commandId ? nodeDisplayTier(doc, commandId, focusState, previewPhase) : "full";
      return { ...n, hidden: tier === "hidden" };
    });
    const pills = sharedFeeds.map((s) => ({
      id: s.pillId,
      type: "eventPill",
      position: { x: s.x, y: s.y },
      measured: { width: s.width, height: 26 },
      width: s.width,
      height: 26,
      handles: [
        { id: "l-in", type: "target" as const, position: Position.Left, x: -HANDLE_SIZE / 2, y: 13 - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE },
        { id: "r-in", type: "target" as const, position: Position.Right, x: s.width - HANDLE_SIZE / 2, y: 13 - HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE },
        { id: "t-out", type: "source" as const, position: Position.Top, x: s.width / 2 - HANDLE_SIZE / 2, y: -HANDLE_SIZE / 2, width: HANDLE_SIZE, height: HANDLE_SIZE },
      ],
      zIndex: 7,
      draggable: false,
      selectable: false,
      focusable: false,
      className: "nopan",
      hidden: edgeDisplayTier(doc, s.edges[0]!.id, focusState, previewPhase) === "hidden",
      data: { label: s.label },
    }));
    const stickies = baseStickyNodes.map((n) => {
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
    return [...boxes, ...stickies, ...pills];
  }, [baseStickyNodes, outcomeBoxNodes, outcomeBoxes, sharedFeeds, doc, focusState, previewPhase]);

  const edges = useMemo(() => {
    return allEdges.map((e) => {
      const tierEdgeId = (e.data as { tierEdgeId?: string } | undefined)?.tierEdgeId ?? e.id;
      const tier = edgeDisplayTier(doc, tierEdgeId, focusState, previewPhase);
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
      ? (TAP_ACTIONS_ENABLED ? "Design — screens by user category (double-click canvas to cycle views)" : "Design — screens by user category (M to cycle views)")
      : diagramMode === "timeline"
        ? focusAnchorId
          ? `Workflows · focus — ${formatFocusLabel(doc, focusAnchorId)}`
          : openEventIds.size > 0
            ? `Workflows · ${openEventIds.size} open slice(s)`
            : activeWorkflow
              ? `Workflows · ${activeWorkflow.name}`
              : "Workflows — whole model on one spine (pick a workflow to focus)"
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
                <i style={{ background: "#c5d4e8" }} /> Interface
              </span>
              <span>
                <i style={{ background: "#3a2314" }} /> Outside Entity (user)
              </span>
              <span>
                <i style={{ background: "#3b2358" }} /> Outside Entity (system)
              </span>
            </div>
          ) : null}
      </div>
      <div className="app-body">
        {diagramMode === "timeline" ? (
          <WorkflowBar
            workflows={fullDoc.workflows}
            activeWorkflowId={activeWorkflowId}
            eventCount={activeWorkflow ? workflowEventIds(fullDoc, activeWorkflow.id).length : null}
            onSelect={(workflowId) => dispatch({ type: "SET_WORKFLOW", workflowId })}
            onNew={() => setBuilderOpen(true)}
          />
        ) : null}
        {builderOpen ? (
          <WorkflowBuilder
            doc={fullDoc}
            initialAnchorId={session.board.openEventIds[0] ?? null}
            onSave={saveWorkflow}
            onCancel={() => setBuilderOpen(false)}
          />
        ) : null}
        <div
          className={`canvas-wrap canvas-wrap--${diagramMode}${isMorphing ? " canvas-wrap--morphing" : ""}`}
          ref={canvasRef}
          onDoubleClick={TAP_ACTIONS_ENABLED ? onBoardDoubleClick : undefined}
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
            onNodeClick={TAP_ACTIONS_ENABLED ? onNodeClick : undefined}
            onNodeDoubleClick={TAP_ACTIONS_ENABLED ? onNodeDoubleClick : undefined}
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
