import { memo, useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { SHARED_OUTCOME_COLOR, type OutcomeRow } from "./outcomes";
import { createPortal } from "react-dom";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import {
  AppWindow,
  Circle,
  Cog,
  Globe,
  Server,
  Plug,
  Webhook,
  Command,
  Table,
  Zap,
  MousePointer2,
  Smartphone,
  Route,
  OctagonAlert,
  SquareArrowOutUpRight,
  UserRound,
} from "lucide-react";
import type { DisplayTier } from "./viewMode";

export type BridgeFaces = "person" | "external" | "internal";

/** Which fields cross to the far side; anything else is held by the bridge. */
export type BridgeFieldCategory = "presented" | "collected";

export type BridgeFieldSource =
  | "dataTable"
  | "session"
  | "url"
  | "config"
  | "userInput"
  | "externalApiResponse";

/** Plain names for where a bridge field's value comes from. */
const BRIDGE_FIELD_SOURCE_LABEL: Record<BridgeFieldSource, string> = {
  dataTable: "Data Table Fields",
  session: "Session Fields",
  url: "URL Fields",
  config: "Configuration Fields",
  userInput: "User Input Fields",
  externalApiResponse: "External API Response Fields",
};
const BRIDGE_FIELD_SOURCE_ORDER = Object.keys(BRIDGE_FIELD_SOURCE_LABEL) as BridgeFieldSource[];

export function formatBridgeFieldSourceLabel(source: BridgeFieldSource): string {
  return BRIDGE_FIELD_SOURCE_LABEL[source];
}

export type StickyField = {
  name: string;
  type: string;
  description: string;
  category?: BridgeFieldCategory;
  /** Where the value comes from (bridge fields). */
  source?: BridgeFieldSource;
};

const BRIDGE_FIELD_GROUP_ORDER: BridgeFieldCategory[] = ["presented", "collected"];

const BRIDGE_FIELD_GROUP_LABEL: Record<BridgeFieldCategory, string> = {
  presented: "Data Presented",
  collected: "Data Collected",
};

export function formatBridgeFieldGroupLabel(category: BridgeFieldCategory): string {
  return BRIDGE_FIELD_GROUP_LABEL[category];
}

/**
 * Group titles on an external's card, from the external's side: a person is shown things and
 * fills things in; a system is sent things and returns things.
 */
export function formatExternalGroupLabel(
  category: BridgeFieldCategory,
  kind: "person" | "system" | "api" | "webhook",
): string {
  if (kind === "person") {
    return category === "presented" ? "Info Shown To User" : "Fields Collected From User";
  }
  if (kind === "webhook") {
    return category === "presented" ? "Data Sent To External Webhook" : "Data Received From External Webhook";
  }
  if (kind === "api") {
    return category === "presented" ? "Data Sent To External API" : "Data Received From External API";
  }
  return category === "presented" ? "Data Sent To External System" : "Data Received From External System";
}

/**
 * Bridge fields grouped for display: the ones that cross to the far side first, then the ones the bridge
 * only holds, one group per source (Data Table Data, Session Data, URL Data, ...).
 * Crossing fields show their source on the row; held groups are already named by it.
 */
export function groupBridgeFields(
  fields: StickyField[],
  labelFor: (category: BridgeFieldCategory) => string = formatBridgeFieldGroupLabel,
): { label: string; fields: StickyField[]; showSource: boolean }[] {
  const groups: { label: string; fields: StickyField[]; showSource: boolean }[] =
    BRIDGE_FIELD_GROUP_ORDER.flatMap((category) => {
      const grouped = fields.filter((field) => field.category === category);
      return grouped.length ? [{ label: labelFor(category), fields: grouped, showSource: true }] : [];
    });
  const held = fields.filter((field) => !field.category);
  for (const source of BRIDGE_FIELD_SOURCE_ORDER) {
    const grouped = held.filter((field) => field.source === source);
    if (grouped.length) {
      groups.push({ label: formatBridgeFieldSourceLabel(source), fields: grouped, showSource: false });
    }
  }
  const unsourced = held.filter((field) => !field.source);
  if (unsourced.length) groups.push({ label: "Source Not Set", fields: unsourced, showSource: false });
  return groups;
}

/** A source label worth printing on a crossing field. Input and response are already said by the group. */
export function sourceTag(field: StickyField): string | null {
  if (!field.source || field.source === "userInput" || field.source === "externalApiResponse") return null;
  return formatBridgeFieldSourceLabel(field.source);
}

/** A nested field (request body or response) with its children kept under it. */
export type StickyShapeField = {
  name: string;
  type: string;
  required?: boolean;
  description: string;
  children?: StickyShapeField[];
};

export type StickyApiCase = {
  label: string;
  fields: StickyField[];
};

export type StickyData = {
  kind: string;
  /** An outcome that returns an error and records no event. */
  errorOutcome?: boolean;
  name: string;
  subtitle?: string;
  /**
   * Swim-lane / stream label (Who: for actor lanes; Context: for command/event streams).
   * Always rendered above the fields divider when present.
   */
  laneLabel?: string;
  /**
   * Data tables only: For: (consumer) under the name.
   */
  whoLabel?: string;
  contextLabel?: string;
  /** Command/event: "Stream:" subtag under the name. */
  streamTag?: string;
  fields?: StickyField[];
  /** Timeline: success/error shapes from an API client (command or bridge). */
  apiClientResponse?: StickyApiCase[];
  /** External systems: exact nested shape sent to the system, and each exact response it can return. */
  sentShape?: StickyShapeField[];
  receivedShapes?: { label: string; fields: StickyShapeField[] }[];
  /** Commands: what can happen, one row per outcome. */
  outcomes?: OutcomeRow[];
  /** Bridge: outside system called, shown as External: under the section line. */
  externalName?: string;
  /** Report sticky box size so lane packing can clear expansions. */
  onMeasuredSize?: (nodeId: string, size: { width: number; height: number }) => void;
  isFocusAnchor?: boolean;
  /** Small status pill: an event's version, "Live", or "Dev". Omitted = no pill. */
  pill?: string;
  selected?: boolean;
  displayTier?: DisplayTier;
  previewPhase?: string;
  /** Outside the product boundary — drives External Web Page kind label (no separate badge). */
  external?: boolean;
  /** Bridges: who or what sits on the far side. */
  faces?: BridgeFaces;
  /** External nodes: a person or an outside system. */
  externalKind?: "person" | "system" | "api" | "webhook";
  /** Bridges: reacts to events rather than waiting for a person. Formerly called automations. */
  reactive?: boolean;
  /** Auto-redirect URL bridge — drives Auto-Redirect URL kind label. */
  autoRedirect?: boolean;
  appRoute?: boolean;
  /** Screen/page names this control sits on; grouped with kind in the sticky header band. */
  parents?: string[];
};

/** External line under the section divider. Not a Who. */
export function formatExternalLabel(name: string): string {
  return `External: ${name}`;
}

/** Display label for sticky parent pages (prefix "Location"); singular for one, comma-separated for many. */
export function formatParentsLabel(parents: string[]): string | null {
  if (parents.length === 0) return null;
  const prefix = parents.length === 1 ? "Location" : "Locations";
  return `${prefix}: ${parents.join(", ")}`;
}

/** Object-type name shown with the sticky color code (non-UI kinds). */
export function formatKindLabel(kind: string): string {
  switch (kind) {
    case "dataTable":
      return "Data Table";
    case "event":
      return "Event";
    case "command":
      return "Command";
    case "bridge":
      return "Bridge";
    case "external":
      return "External";
    case "screen":
      return "Screen";
    default:
      return kind;
  }
}

export type StickyKindSource = {
  kind: string;
  name: string;
  /** Bridges: who or what sits on the far side. */
  faces?: BridgeFaces;
  /** External nodes: a person or an outside system. */
  externalKind?: "person" | "system" | "api" | "webhook";
  /** Bridges: reacts to events (watches a view, or faces the inside of the system). */
  reactive?: boolean;
  external?: boolean;
  autoRedirect?: boolean;
  appRoute?: boolean;
  parents?: string[];
};

function isMobileUiName(name: string): boolean {
  return /^Mobile\b/i.test(name.trim());
}

/**
 * UI-band category for screen / bridge stickies.
 * Singular taxonomy: web page, mobile app screen, Component In Web Page, element on mobile, external web page,
 * auto-redirect URL, internal bridge, external bridge.
 */
export function formatUiCategoryLabel(source: StickyKindSource): string | undefined {
  const { kind, name, faces, reactive, external, autoRedirect, appRoute, parents, externalKind } = source;
  if (kind === "external") return externalKind === "person" ? "User" : externalKind === "api" ? "External API" : externalKind === "webhook" ? "External Webhook" : "External System";
  if (kind === "screen") {
    return isMobileUiName(name) ? "Mobile App Screen" : "Web Page";
  }
  if (kind === "bridge") {
    if (appRoute) return "App Route";
    if (reactive) return "Automation";
    if (external) return "External Web Page";
    if (autoRedirect) return "Auto-Redirect URL";
    if (parents && parents.length > 0) {
      const onMobile =
        isMobileUiName(name) || parents.every((p) => isMobileUiName(p));
      return onMobile ? "Element On Mobile App" : "Component In Web Page";
    }
    return "Web Page";
  }
  return undefined;
}

/** Kind line on a sticky: UI category when applicable, else schema type name. */
export function formatStickyKindLabel(source: StickyKindSource): string {
  return formatUiCategoryLabel(source) ?? formatKindLabel(source.kind);
}

/**
 * Icon key for UI-band stickies (screens and bridges).
 * Auto-Redirect URLs split success vs failure by name so each is recognizable.
 */
export type UiKindIconKey =
  | "reactiveBridge"
  | "user"
  | "externalSystem"
  | "externalApi"
  | "externalWebhook"
  | "externalWebPage"
  | "autoRedirect"
  | "appRoute"
  | "errorOutcome"
  | "componentInWebPage"
  | "elementOnMobile"
  | "webPage"
  | "mobileAppScreen"
  | "command"
  | "event"
  | "dataTable";

export function resolveUiKindIconKey(source: StickyKindSource): UiKindIconKey | null {
  if (source.kind === "command") return "command";
  if (source.kind === "event") return "event";
  if (source.kind === "dataTable") return "dataTable";
  const category = formatUiCategoryLabel(source);
  if (!category) return null;
  switch (category) {
    case "Automation":
      return "reactiveBridge";
    case "External Web Page":
      return "externalWebPage";
    case "App Route":
      return "appRoute";
    case "Auto-Redirect URL":
      return "autoRedirect";
    case "Component In Web Page":
      return "componentInWebPage";
    case "Element On Mobile App":
      return "elementOnMobile";
    case "Web Page":
      return "webPage";
    case "Mobile App Screen":
      return "mobileAppScreen";
    case "User":
      return "user";
    case "External System":
      return "externalSystem";
    case "External API":
      return "externalApi";
    case "External Webhook":
      return "externalWebhook";
    default:
      return null;
  }
}

/** Lucide icon names used for each UI kind (for docs/tests). */
export const UI_KIND_LUCIDE_ICONS: Record<UiKindIconKey, string> = {
  reactiveBridge: "Cog",
  user: "UserRound",
  externalSystem: "Server",
  externalApi: "Plug",
  externalWebhook: "Webhook",
  externalWebPage: "Globe",
  /** Outbound corner arrow — shared by success and failure auto-redirect URLs. */
  autoRedirect: "SquareArrowOutUpRight",
  appRoute: "Route",
  errorOutcome: "OctagonAlert",
  componentInWebPage: "MousePointer2",
  elementOnMobile: "Smartphone + Circle",
  webPage: "AppWindow",
  mobileAppScreen: "Smartphone",
  command: "Command",
  event: "Zap",
  dataTable: "Table",
};

const ICON_SIZE = 14;
const ICON_STROKE = 2;

/** Lucide SVG mark next to the kind label — official icon set paths. */
function KindIcon({ iconKey }: { iconKey: UiKindIconKey }) {
  const props = {
    className: "kind-icon",
    size: ICON_SIZE,
    strokeWidth: ICON_STROKE,
    "aria-hidden": true as const,
  };
  switch (iconKey) {
    case "reactiveBridge":
      return <Cog {...props} />;
    case "user":
      return <UserRound {...props} />;
    case "command":
      return <Command {...props} />;
    case "event":
      return <Zap {...props} />;
    case "dataTable":
      return <Table {...props} />;
    case "externalSystem":
      return <Server {...props} />;
    case "externalApi":
      return <Plug {...props} />;
    case "externalWebhook":
      return <Webhook {...props} />;
    case "externalWebPage":
      return <Globe {...props} />;
    case "appRoute":
      return <Route {...props} />;
    case "errorOutcome":
      return <OctagonAlert {...props} />;
    case "autoRedirect":
      return <SquareArrowOutUpRight {...props} />;
    case "componentInWebPage":
      return <MousePointer2 {...props} />;
    case "elementOnMobile":
      return (
        <span className="kind-icon-combo" aria-hidden>
          <Smartphone {...props} />
          <Circle className="kind-icon kind-icon--tap" size={7} strokeWidth={2.5} />
        </span>
      );
    case "webPage":
      return <AppWindow {...props} />;
    case "mobileAppScreen":
      return <Smartphone {...props} />;
  }
}

const RING_INSET = 1.25;
const RING_RX = 8;

function stopCardClick(event: SyntheticEvent) {
  event.stopPropagation();
}

const TIP_MAX_WIDTH = 280;
const TIP_GAP = 6;
const TIP_VIEWPORT_PAD = 8;

function tipStyleForAnchor(anchor: HTMLElement): { top: number; left: number; width: number } {
  const rect = anchor.getBoundingClientRect();
  const width = Math.min(TIP_MAX_WIDTH, Math.max(rect.width, 180));
  const left = Math.min(
    Math.max(TIP_VIEWPORT_PAD, rect.left),
    window.innerWidth - width - TIP_VIEWPORT_PAD,
  );
  const top = rect.bottom + TIP_GAP;
  return { top, left, width };
}

function StickyFieldRow({ field, showSource = false }: { field: StickyField; showSource?: boolean }) {
  const rowRef = useRef<HTMLLIElement>(null);
  const [tip, setTip] = useState<{ top: number; left: number; width: number } | null>(null);

  const showTip = () => {
    const row = rowRef.current;
    if (!row) return;
    setTip(tipStyleForAnchor(row));
  };

  const hideTip = () => setTip(null);

  return (
    <li
      ref={rowRef}
      className="sticky-field"
      tabIndex={0}
      onMouseEnter={showTip}
      onMouseLeave={hideTip}
      onFocus={showTip}
      onBlur={hideTip}
    >
      <div className="sticky-field__line">
        <span className="sticky-fields__name">
          {field.name}
          {showSource && sourceTag(field) ? (
            <span className="sticky-fields__source">{sourceTag(field)}</span>
          ) : null}
        </span>
        <span className="sticky-fields__type">
          {field.type}
          <svg className="sticky-fields__info" viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              fillRule="evenodd"
              d="M8 1.1a6.9 6.9 0 1 0 0 13.8 6.9 6.9 0 0 0 0-13.8zm0 1.7a5.2 5.2 0 1 1 0 10.4 5.2 5.2 0 0 1 0-10.4zM7.15 4.35h1.7v1.7h-1.7zm0 2.65h1.7v4.55h-1.7z"
            />
          </svg>
        </span>
      </div>
      {tip
        ? createPortal(
            <span
              className="sticky-field__tip"
              role="tooltip"
              style={{ top: tip.top, left: tip.left, width: tip.width }}
            >
              {field.source ? `${formatBridgeFieldSourceLabel(field.source)}. ` : ""}
              {field.description}
            </span>,
            document.body,
          )
        : null}
    </li>
  );
}

function FieldRows({ fields, showSource = false }: { fields: StickyField[]; showSource?: boolean }) {
  return (
    <ul>
      {fields.map((field) => (
        <StickyFieldRow key={field.name} field={field} showSource={showSource} />
      ))}
    </ul>
  );
}

function StickyFields({
  fields,
  label = "Fields",
  showSource = false,
}: {
  fields: StickyField[];
  label?: string;
  showSource?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="sticky-fields"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      onClick={stopCardClick}
      onDoubleClick={stopCardClick}
    >
      <summary>{label}</summary>
      <div className="sticky-fields__panel">
        <FieldRows fields={fields} showSource={showSource} />
      </div>
    </details>
  );
}

/** A nested shape: fields with children are collapsible, so every child can be expanded to see its own. */
function ShapeTree({ fields }: { fields: StickyShapeField[] }) {
  return (
    <div className="sticky-shape">
      {fields.map((field) =>
        field.children?.length ? (
          <details key={field.name} className="sticky-api-case sticky-shape__node" onClick={stopCardClick} onDoubleClick={stopCardClick}>
            <summary title={field.description}>
              <span className="sticky-fields__name">{field.name}</span>
              <span className="sticky-fields__type">{field.type}</span>
            </summary>
            <div className="sticky-fields__panel sticky-fields__panel--nested">
              <ShapeTree fields={field.children} />
            </div>
          </details>
        ) : (
          <ul key={field.name} className="sticky-shape__leaf">
            <StickyFieldRow field={{ name: field.name, type: field.type, description: field.description }} />
          </ul>
        ),
      )}
    </div>
  );
}

function StickyShapeGroup({ label, shape, cases }: { label: string; shape?: StickyShapeField[]; cases?: { label: string; fields: StickyShapeField[] }[] }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="sticky-fields sticky-fields--api"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      onClick={stopCardClick}
      onDoubleClick={stopCardClick}
    >
      <summary>{label}</summary>
      <div className="sticky-fields__panel">
        {shape ? <ShapeTree fields={shape} /> : null}
        {cases ? (
          <div className="sticky-api-cases">
            {cases.map((c) => (
              <details key={c.label} className="sticky-api-case" onClick={stopCardClick} onDoubleClick={stopCardClick}>
                <summary>{c.label}</summary>
                <div className="sticky-fields__panel sticky-fields__panel--nested">
                  <ShapeTree fields={c.fields} />
                </div>
              </details>
            ))}
          </div>
        ) : null}
      </div>
    </details>
  );
}

function StickyApiClientResponse({ cases, label }: { cases: StickyApiCase[]; label: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details
      className="sticky-fields sticky-fields--api"
      open={expanded}
      onToggle={(event) => setExpanded(event.currentTarget.open)}
      onClick={stopCardClick}
      onDoubleClick={stopCardClick}
    >
      <summary>{label}</summary>
      <div className="sticky-fields__panel">
        <div className="sticky-api-cases">
          {cases.map((responseCase) => (
            <details
              key={responseCase.label}
              className="sticky-api-case"
              onClick={stopCardClick}
              onDoubleClick={stopCardClick}
            >
              <summary>{responseCase.label}</summary>
              <div className="sticky-fields__panel sticky-fields__panel--nested">
                <FieldRows fields={responseCase.fields} />
              </div>
            </details>
          ))}
        </div>
      </div>
    </details>
  );
}

function StickySections({
  kind,
  reactive,
  party,
  fields,
  apiClientResponse,
  sentShape,
  receivedShapes,
  outcomes,
}: {
  kind?: string;
  /** Externals only: who the card is, so its groups can read from the external's side. */
  party?: { kind: "person" | "system" | "api" | "webhook"; name: string };
  /** Bridges only: reacts to events (shows External under the line) instead of facing a person. */
  reactive?: boolean;
  fields?: StickyField[];
  apiClientResponse?: StickyApiCase[];
  sentShape?: StickyShapeField[];
  receivedShapes?: { label: string; fields: StickyShapeField[] }[];
  outcomes?: OutcomeRow[];
}) {
  const reactiveBridge = kind === "bridge" && Boolean(reactive);
  const personBridge = kind === "bridge" && !reactive;
  const isBridgeLike = kind === "bridge" || kind === "external";
  const fieldGroups = isBridgeLike && fields?.length
    ? groupBridgeFields(
        fields,
        kind === "external" && party
          ? (category) => formatExternalGroupLabel(category, party.kind)
          : undefined,
      )
    : fields?.length
      ? [{ label: "Fields", fields, showSource: false }]
      : [];
  const hasApi = Boolean(apiClientResponse && apiClientResponse.length > 0);
  const hasShapes = Boolean(sentShape?.length || receivedShapes?.length);
  if (!fieldGroups.length && !hasApi && !hasShapes && !outcomes?.length) {
    return null;
  }
  return (
    <div className="sticky-sections">
      {outcomes?.length ? <StickyOutcomes rows={outcomes} /> : null}
      {sentShape?.length ? (
        <StickyShapeGroup label={formatExternalGroupLabel("presented", party?.kind ?? "system")} shape={sentShape} />
      ) : null}
      {receivedShapes?.length ? (
        <StickyShapeGroup label={formatExternalGroupLabel("collected", party?.kind ?? "system")} cases={receivedShapes} />
      ) : null}
      {fieldGroups.map((group) => (
        <StickyFields key={group.label} fields={group.fields} label={group.label} showSource={group.showSource} />
      ))}
      {hasApi ? <StickyApiClientResponse
          cases={apiClientResponse!}
          label={
            kind === "bridge"
              ? "External System Fields (API Response)"
              : party
                ? formatExternalGroupLabel("collected", party.kind)
                : BRIDGE_FIELD_GROUP_LABEL.collected
          }
        /> : null}
    </div>
  );
}

/** Command outcomes: one row per outcome (or between rows); events inside a row happen together (and). */
function StickyOutcomes({ rows }: { rows: OutcomeRow[] }) {
  return (
    <div className="sticky-outcomes">
      <div className="sticky-outcomes__title">Outcomes</div>
      {rows.map((row) => (
        <div key={row.label} className="sticky-outcomes__row">
          <div className="sticky-outcomes__strip" aria-hidden>
            {row.events.map((ev, i) => (
              <span
                key={`${ev.name}-${i}`}
                className="sticky-outcomes__square"
                style={{ background: SHARED_OUTCOME_COLOR }}
              />
            ))}
          </div>
          <div className="sticky-outcomes__text">
            <span className="sticky-outcomes__label">{row.label}</span>
            <span className="sticky-outcomes__events">{row.events.map((ev) => ev.name).join(" + ")}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Split "Location:" / "Locations:" / "For:" from the value so only the prefix is weak italic. */
function splitMetaPrefix(label: string): { prefix: string; value: string } | null {
  const match = /^(Locations?|For|Who|External|Context):\s*(.+)$/.exec(label);
  if (!match) return null;
  return { prefix: `${match[1]}:`, value: match[2] };
}

function MetaPrefixLine({ label, className }: { label: string; className: string }) {
  const parts = splitMetaPrefix(label);
  if (!parts) return <div className={className}>{label}</div>;
  return (
    <div className={className}>
      <span className="sticky-meta-prefix">{parts.prefix} </span>
      <span className="sticky-meta-value">{parts.value}</span>
    </div>
  );
}

function StickyNodeComponent({ id, data }: NodeProps) {
  const d = data as StickyData;
  const tier = d.displayTier ?? "full";
  const showRing = Boolean(d.isFocusAnchor && tier !== "hidden");

  const stickyRef = useRef<HTMLDivElement>(null);
  const onMeasuredSizeRef = useRef(d.onMeasuredSize);
  onMeasuredSizeRef.current = d.onMeasuredSize;
  const [ringSize, setRingSize] = useState({ w: 0, h: 0 });

  useLayoutEffect(() => {
    const el = stickyRef.current;
    if (!el) return;

    const update = () => {
      const width = el.offsetWidth;
      const height = el.offsetHeight;
      setRingSize((prev) =>
        showRing && (prev.w !== width || prev.h !== height) ? { w: width, h: height } : showRing ? prev : { w: 0, h: 0 },
      );
      onMeasuredSizeRef.current?.(id, { width, height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id, showRing]);

  const wrapClass = ["sticky-wrap", d.kind, d.kind === "bridge" && d.reactive ? "bridge--reactive" : "", showRing ? "sticky-wrap--focus-anchor" : ""]
    .filter(Boolean)
    .join(" ");

  const classNames = ["sticky", d.kind, d.errorOutcome ? "sticky--error" : ""];
  if (d.kind === "bridge" && d.reactive) classNames.push("bridge--reactive");
  if (d.selected && tier !== "hidden") classNames.push("sticky--selected");
  if (tier === "hidden") classNames.push("sticky--hidden");
  if (tier === "context") classNames.push("sticky--context");
  if (tier === "preview") classNames.push("sticky--preview", `sticky--preview-${d.previewPhase ?? "idle"}`);
  const ringW = ringSize.w - RING_INSET * 2;
  const ringH = ringSize.h - RING_INSET * 2;
  const parentsLabel = d.parents?.length ? formatParentsLabel(d.parents) : null;
  const externalLabel = d.externalName ? formatExternalLabel(d.externalName) : undefined;
  const hasSections = Boolean(
    (d.fields && d.fields.length > 0) ||
      (d.apiClientResponse && d.apiClientResponse.length > 0) ||
      Boolean(d.sentShape?.length || d.receivedShapes?.length) ||
      Boolean(d.outcomes?.length),
  );
  const kindIconKey = d.errorOutcome ? "errorOutcome" : resolveUiKindIconKey(d);
  // Commands/events: Context: in header (quiet meta). Reactive bridges: Who in header
  // under the kind tag. Data tables: For: under the name. No Who line.
  // Person bridges: Location in the header; Who under the section line. Screens: Who below the name.
  const contextInHeader = Boolean(
    d.laneLabel && (d.kind === "command" || d.kind === "event" || d.kind === "dataTable"),
  );
  const reactiveBridge = d.kind === "bridge" && Boolean(d.reactive);
  const personBridge = d.kind === "bridge" && !d.reactive;
  const whoInHeader = Boolean(d.laneLabel && reactiveBridge);
  const dataTableMetaBelow = Boolean(d.kind === "dataTable" && d.contextLabel);
  const isPersonUi = personBridge || d.kind === "screen";
  // Web pages and person bridges: Who sits under the name like For:/Stream: do, above the divider.
  // Bridges and screens: Who / External move up into the header as "Context:"; Location sits under the name.
  const toContext = (l: string) => l.replace(/^(Who|External):\s*/i, "Context: ");
  const contextLines: string[] = [];
  if (d.kind === "bridge" || d.kind === "screen") {
    if (d.laneLabel) {
      contextLines.push(/^(Who|Context):/.test(d.laneLabel) ? toContext(d.laneLabel) : `Context: ${d.laneLabel}`);
    }
  }
  const whoMetaBelow = Boolean(d.kind === "bridge" && parentsLabel);
  const whoBelowName = Boolean(
    d.laneLabel && !contextInHeader && !whoInHeader && !dataTableMetaBelow && contextLines.length === 0,
  );
  const whoLaneClass = [
    isPersonUi ? "sticky-parents" : "sticky-lane",
    whoBelowName && hasSections ? "sticky-lane--before-divider" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const parentsClass = isPersonUi ? "sticky-bridge-location" : "sticky-parents";
  const dataTableMetaClass = [
    "sticky-data-table-meta",
    hasSections ? "sticky-data-table-meta--before-divider" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={wrapClass}>
      <div ref={stickyRef} className={classNames.join(" ")}>
        <Handle id="t-in" type="target" position={Position.Top} />
        <Handle id="t-out" type="source" position={Position.Top} />
        <Handle id="b-in" type="target" position={Position.Bottom} />
        <Handle id="b-out" type="source" position={Position.Bottom} />
        <Handle id="l-in" type="target" position={Position.Left} />
        <Handle id="l-out" type="source" position={Position.Left} />
        <Handle id="r-out" type="source" position={Position.Right} />
        {/* Kind + Context/Who/Location meta as one header band above the name. */}
        <div className="sticky-header">
          <div className="kind">
            {kindIconKey ? <KindIcon iconKey={kindIconKey} /> : null}
            {d.errorOutcome ? "Error" : formatStickyKindLabel(d)}
            {d.pill ? (
              <span
                className={`sticky-pill${d.pill === "Dev" ? " sticky-pill--dev" : ""}`}
                title={d.pill === "Dev" ? "Not in ApexBee yet" : "In ApexBee"}
              >
                {d.pill}
              </span>
            ) : null}
          </div>
          {contextInHeader ? <div className="sticky-parents">{d.laneLabel}</div> : null}
          {contextLines.map((l) => (
            <div key={l} className="sticky-parents">{l}</div>
          ))}
          {parentsLabel && d.kind !== "bridge" ? (
            <div className={parentsClass}>{parentsLabel}</div>
          ) : null}
        </div>
        <div className="name">{d.name}</div>
        {d.streamTag ? (
          <div className={dataTableMetaClass}>
            <div className="sticky-data-table-context">
              <span className="sticky-meta-prefix">Stream: </span>
              <span className="sticky-meta-value">{d.streamTag}</span>
            </div>
          </div>
        ) : null}
        {dataTableMetaBelow ? (
          <div className={dataTableMetaClass}>
            {d.contextLabel ? (
              <MetaPrefixLine className="sticky-data-table-context" label={d.contextLabel} />
            ) : null}
          </div>
        ) : null}
        {whoMetaBelow ? (
          <div className={dataTableMetaClass}>
            <MetaPrefixLine className="sticky-data-table-context" label={parentsLabel!} />
          </div>
        ) : null}
        {whoBelowName ? <div className={whoLaneClass}>{d.laneLabel}</div> : null}
        {!d.laneLabel && !dataTableMetaBelow && d.subtitle ? (
          <div className="sticky-subtitle">{d.subtitle}</div>
        ) : null}
        <StickySections
          kind={d.kind}
          reactive={d.reactive}
          party={d.externalKind ? { kind: d.externalKind, name: d.name } : undefined}
          fields={d.fields}
          apiClientResponse={d.apiClientResponse}
          sentShape={d.sentShape}
          receivedShapes={d.receivedShapes}
          outcomes={d.outcomes}
        />
      </div>
      {showRing && ringSize.w > 0 && ringSize.h > 0 && ringW > 0 && ringH > 0 ? (
        <svg
          className="sticky-focus-ring"
          width={ringSize.w}
          height={ringSize.h}
          aria-hidden
        >
          <rect
            className="sticky-focus-ring__rect"
            x={RING_INSET}
            y={RING_INSET}
            width={ringW}
            height={ringH}
            rx={RING_RX}
            ry={RING_RX}
            vectorEffect="nonScalingStroke"
          />
        </svg>
      ) : null}
    </div>
  );
}

export const StickyNode = memo(StickyNodeComponent);
