import type { BlueprintDocument } from "@schema/document.js";
/** Event and table cards render up to this wide (see .sticky max-width); the layout packer adds its own 32px minimum gap. */
const NODE_W = 210;

/** One colour per outcome, in order. Shared events read as gray. */
export const OUTCOME_COLORS = ["#888780"];
export const SHARED_OUTCOME_COLOR = "#888780";

export type OutcomeRow = {
  label: string;
  color: string;
  events: { name: string; shared: boolean }[];
};

type CommandNode = BlueprintDocument["nodes"][number] & { type: "command" };

/** Rows for a command's card: one per outcome, events inside it joined with "and". */
export function commandOutcomeRows(doc: BlueprintDocument, command: CommandNode): OutcomeRow[] {
  const outcomes = command.outcomes ?? [];
  if (outcomes.length < 2 && !outcomes.some((o) => o.produces.length > 1)) return [];
  const names = new Map(doc.nodes.map((n) => [n.id, n.name]));
  const count = new Map<string, number>();
  for (const o of outcomes) for (const id of o.produces) count.set(id, (count.get(id) ?? 0) + 1);
  return outcomes.map((o, i) => ({
    label: o.label,
    color: OUTCOME_COLORS[i % OUTCOME_COLORS.length]!,
    events: o.produces.map((id) => ({ name: names.get(id) ?? id, shared: outcomes.length > 1 && (count.get(id) ?? 0) > 1 })),
  }));
}

/** Label and colour for the link from a command to one of its events. */
export function outcomeLinkStyle(
  doc: BlueprintDocument,
  commandId: string,
  eventId: string,
): { label: string; color: string } | undefined {
  const cmd = doc.nodes.find((n) => n.id === commandId);
  if (cmd?.type !== "command" || !cmd.outcomes || cmd.outcomes.length < 2) return undefined;
  const hit = cmd.outcomes.map((o, i) => ({ o, i })).filter(({ o }) => o.produces.includes(eventId));
  if (!hit.length) return undefined;
  if (hit.length === cmd.outcomes.length) return { label: "every outcome", color: SHARED_OUTCOME_COLOR };
  if (hit.length === 1) return { label: hit[0]!.o.label, color: OUTCOME_COLORS[hit[0]!.i % OUTCOME_COLORS.length]! };
  return { label: hit.map(({ o }) => o.label).join(" / "), color: SHARED_OUTCOME_COLOR };
}

/** Marks the display-only card standing for an error outcome. */
export const ERROR_MARK = "~error~";
export const isErrorOutcomeCard = (id: string) => id.includes(ERROR_MARK);

export type OutcomeBox = {
  id: string;
  commandId: string;
  label: string;
  color: string;
  /** Event node ids drawn inside this box, left to right. A shared event is a copy in every box after its first. */
  eventIds: string[];
};

type EventNode = BlueprintDocument["nodes"][number] & { type: "event" };

/**
 * Turns each command's outcomes into boxes: one box per outcome, holding that outcome's events.
 * An event that appears in several outcomes is shown again (a copy with its own id) in every box after
 * the first, so each box reads on its own. The copies exist only for display; the model keeps one event.
 */
export function expandOutcomes(doc: BlueprintDocument): { doc: BlueprintDocument; boxes: OutcomeBox[] } {
  const eventById = new Map(
    doc.nodes.filter((n): n is EventNode => n.type === "event").map((n) => [n.id, n]),
  );
  const boxes: OutcomeBox[] = [];
  const clones: EventNode[] = [];
  const extraEdges: BlueprintDocument["edges"] = [];
  const sequenceByCommand = new Map<string, string[]>();

  for (const node of doc.nodes) {
    if (node.type !== "command" || commandOutcomeRows(doc, node).length === 0) continue;
    const outcomes = node.outcomes ?? [];
    const used = new Set<string>();
    const sequence: string[] = [];
    outcomes.forEach((outcome, k) => {
      const ids: string[] = [];
      if (outcome.returns && !outcome.produces.length) {
        // An error outcome records nothing: show a card for the error that is returned to the user.
        const template = eventById.get(node.produces[0] ?? "") ?? [...eventById.values()][0];
        if (template) {
          const errorId = `${node.id}${ERROR_MARK}${k}`;
          clones.push({ ...template, id: errorId, name: outcome.returns.replace(/\b\p{L}/gu, (c) => c.toUpperCase()), fields: [], notes: undefined, streamTag: undefined } as EventNode);
          extraEdges.push({ id: `outcome-copy-${node.id}-${errorId}`, from: node.id, to: errorId, rel: "produces" });
          ids.push(errorId);
        }
      }
      for (const eventId of outcome.produces) {
        const event = eventById.get(eventId);
        if (!event) continue;
        if (!used.has(eventId)) {
          used.add(eventId);
          ids.push(eventId);
          continue;
        }
        const copyId = `${eventId}~${k}`;
        clones.push({ ...event, id: copyId });
        extraEdges.push({ id: `outcome-copy-${node.id}-${copyId}`, from: node.id, to: copyId, rel: "produces" });
        // The copy updates the same tables as the real event.
        for (const upd of doc.edges.filter((e) => e.rel === "updates" && e.from === eventId)) {
          extraEdges.push({ ...upd, id: `${upd.id}~${k}`, from: copyId });
        }
        ids.push(copyId);
      }
      if (!ids.length) return;
      sequence.push(...ids);
      boxes.push({
        id: `outcome-box-${node.id}-${k}`,
        commandId: node.id,
        label: outcome.label,
        color: OUTCOME_COLORS[k % OUTCOME_COLORS.length]!,
        eventIds: ids,
      });
    });
    sequenceByCommand.set(node.id, sequence);
  }
  if (!boxes.length) return { doc, boxes };

  const realIds = new Map<string, string>();
  for (const [commandId, sequence] of sequenceByCommand) {
    for (const id of sequence) realIds.set(id.split("~")[0]!, commandId);
  }
  const emitted = new Set<string>();
  const order: string[] = [];
  for (const id of orderedEventIds(doc)) {
    const commandId = realIds.get(id);
    if (!commandId) {
      order.push(id);
    } else if (!emitted.has(commandId)) {
      emitted.add(commandId);
      order.push(...sequenceByCommand.get(commandId)!);
    }
  }

  return {
    doc: {
      ...doc,
      meta: { ...doc.meta, narrativeOrder: order },
      nodes: [...doc.nodes, ...clones],
      edges: [...doc.edges, ...extraEdges],
    },
    boxes,
  };
}

/** Gaps (px) for outcome groups: between events in a box, between boxes of one command, and between groups. */
export const EVENT_GAP = 32;
export const BOX_GAP = 80;
const GROUP_GAP = 240;
const TABLE_GAP = 56;

/**
 * Packs each command's events tightly: events of one outcome side by side, that command's boxes close together,
 * the command (and whatever issues it) centred above them, and the tables its events feed just after the group.
 * Everything to the right then moves to keep a clear gap between groups.
 */
export function alignOutcomeCommands<P extends { x: number; y: number }>(
  doc: BlueprintDocument,
  positions: Map<string, P>,
  boxes: OutcomeBox[],
): Map<string, P> {
  const next = new Map(positions);
  const byCommand = new Map<string, OutcomeBox[]>();
  for (const box of boxes) byCommand.set(box.commandId, [...(byCommand.get(box.commandId) ?? []), box]);
  const startOf = (list: OutcomeBox[]) =>
    Math.min(...list.flatMap((b) => b.eventIds).map((id) => positions.get(id)?.x ?? Infinity));
  const groups = [...byCommand.entries()].sort((a, b) => startOf(a[1]) - startOf(b[1]));

  /** Everything already placed by an earlier group stays where that group put it. */
  const placed = new Set<string>();
  for (const [commandId, list] of groups) {
    const eventIds = list.flatMap((b) => b.eventIds);
    const startX = Math.min(...eventIds.map((id) => next.get(id)?.x ?? Infinity));
    if (!Number.isFinite(startX)) continue;
    // Keep a clear gap between this group and whatever sits to its left.
    const leftEnd = Math.max(
      -Infinity,
      ...[...next.entries()]
        .filter(
          ([id, p]) =>
            !eventIds.includes(id) &&
            id !== commandId &&
            ["event", "command", "dataTable"].includes(doc.nodes.find((n) => n.id === id)?.type ?? "event") &&
            (p.x < startX - 1 || placed.has(id)),
        )
        .map(([, p]) => p.x + NODE_W),
    );
    if (Number.isFinite(leftEnd) && startX - leftEnd < GROUP_GAP) {
      const delta = leftEnd + GROUP_GAP - startX;
      for (const [id, p] of [...next.entries()]) if (p.x >= startX - 1 && !placed.has(id)) next.set(id, { ...p, x: p.x + delta });
    }
    const groupStart = Math.min(...eventIds.map((id) => next.get(id)?.x ?? Infinity));
    const realIds = new Set(eventIds.map((id) => id.split("~")[0]!));
    // A table sits after the first group that feeds it; later groups that also feed it leave it where it is.
    const tableIds = [...new Set(doc.edges.filter((e) => e.rel === "updates" && realIds.has(e.from)).map((e) => e.to))].filter(
      (id) => next.has(id) && !placed.has(id),
    );
    const issuerIds = doc.edges.filter((e) => e.rel === "issues" && e.to === commandId).map((e) => e.from);
    const members = new Set<string>([commandId, ...eventIds, ...tableIds, ...issuerIds]);
    for (const id of members) placed.add(id);
    const oldEnd = Math.max(
      ...eventIds.map((id) => (next.get(id)?.x ?? 0) + NODE_W),
      ...tableIds.map((id) => (next.get(id)?.x ?? 0) + NODE_W),
    );

    let x = groupStart;
    for (const box of list) {
      box.eventIds.forEach((id, i) => {
        const p = next.get(id);
        if (p) next.set(id, { ...p, x: x + i * (NODE_W + EVENT_GAP) });
      });
      x += box.eventIds.length * (NODE_W + EVENT_GAP) - EVENT_GAP + BOX_GAP;
    }
    const eventsEnd = x - BOX_GAP;
    // Sit over the event column nearest the middle, so the command shares a column with an event instead of pushing the next one away.
    const middle = (groupStart + eventsEnd) / 2 - NODE_W / 2;
    const centre = eventIds
      .map((id) => next.get(id)?.x ?? middle)
      .reduce((best, ex) => (Math.abs(ex - middle) < Math.abs(best - middle) ? ex : best), Infinity);
    for (const id of [commandId, ...issuerIds]) {
      const p = next.get(id);
      if (p) next.set(id, { ...p, x: centre });
    }
    let tableX = eventsEnd + TABLE_GAP;
    for (const id of tableIds) {
      const p = next.get(id);
      if (p) next.set(id, { ...p, x: tableX });
      tableX += NODE_W + TABLE_GAP;
    }
    const newEnd = tableIds.length ? tableX - TABLE_GAP : eventsEnd;

    const rest = [...next.entries()].filter(([id, p]) => !members.has(id) && !placed.has(id) && p.x >= oldEnd - 1);
    if (rest.length) {
      const typeOf = new Map(doc.nodes.map((n) => [n.id, n.type]));
      const anchors = rest.filter(([id]) => typeOf.get(id) !== "bridge" && typeOf.get(id) !== "external");
      const shift = newEnd + GROUP_GAP - Math.min(...(anchors.length ? anchors : rest).map(([, p]) => p.x));
      for (const [id, p] of rest) next.set(id, { ...p, x: p.x + shift });
    }
  }

  // Outside entities stay above the bridge they face.
  for (const e of doc.edges) {
    if (e.rel !== "exchangesWith") continue;
    const bridge = next.get(e.from);
    const outside = next.get(e.to);
    if (bridge && outside && byCommand.size) next.set(e.to, { ...outside, x: bridge.x });
  }
  return next;
}

function orderedEventIds(doc: BlueprintDocument): string[] {
  const order = doc.meta.narrativeOrder;
  const ids = doc.nodes.filter((n) => n.type === "event").map((n) => n.id);
  if (order?.length) return [...order.filter((id) => ids.includes(id)), ...ids.filter((id) => !order.includes(id))];
  return doc.nodes
    .filter((n): n is EventNode => n.type === "event")
    .sort((a, b) => a.timelineIndex - b.timelineIndex || a.id.localeCompare(b.id))
    .map((n) => n.id);
}
