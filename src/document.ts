import { z } from "zod";
import { BlueprintEdgeSchema } from "./edges.js";
import { BlueprintNodeSchema } from "./nodes.js";
import { StreamShapeSchema } from "./streamShape.js";

/** Canvas bands; ui/commandView may have multiple streams; events band holds one row per stream. */
export const StreamBandSchema = z.enum(["external", "ui", "commandView", "events"]);

export type StreamBand = z.infer<typeof StreamBandSchema>;

export const StreamSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  band: StreamBandSchema,
  /** Row index within this band (0 = first lane). */
  order: z.number().int().nonnegative(),
  /** EventStore stream id pattern (e.g. subscription-{userId}). Shown in gutter. */
  streamPattern: z.string().min(1).optional(),
  /** The context this stream belongs to, shown as "Context:" on its cards. Defaults to the stream name. */
  context: z.string().min(1).optional(),
  /** Legal append sequences (partial order), not a single spine. */
  streamShape: StreamShapeSchema.optional(),
});

export const BlueprintMetaSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.number().int().positive(),
  modelVersion: z.number().int().positive(),
  /** Global left-to-right workflow order (event node ids) for timeline mode. */
  narrativeOrder: z.array(z.string().min(1)).optional(),
  createdAt: z.string().datetime().optional(),
  updatedAt: z.string().datetime().optional(),
});

/**
 * One step of a workflow: an event (by id) or a call to another workflow.
 * Steps reference model nodes; they never copy them, so one event can sit in many workflows.
 */
export const WorkflowStepSchema = z.union([
  z.object({
    event: z.string().min(1),
    /**
     * Show just this event, without what produces it or what it feeds: an event that comes from somewhere
     * else (another workflow, another part of the app) that this workflow starts from or depends on.
     */
    eventOnly: z.boolean().optional(),
  }),
  z.object({ workflow: z.string().min(1) }),
]);

export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

/** A named, ordered path through the model (e.g. "License purchase"). May call other workflows. */
export const WorkflowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  steps: z.array(WorkflowStepSchema).min(1),
});

export type Workflow = z.infer<typeof WorkflowSchema>;

const BlueprintDocumentObjectSchema = z.object({
  schemaVersion: z.literal(1),
  meta: BlueprintMetaSchema,
  streams: z.array(StreamSchema).min(1),
  nodes: z.array(BlueprintNodeSchema),
  edges: z.array(BlueprintEdgeSchema),
  /** Named workflows. Absent = only the implicit "All" view over meta.narrativeOrder. */
  workflows: z.array(WorkflowSchema).default([]),
});

const OLD_EXTERNAL_KINDS: Record<string, string> = { sharedService: "internalService" };
const OLD_FIELD_SOURCES: Record<string, string> = { sharedServiceResponse: "internalServiceResponse" };

/**
 * Files saved before shared services were called internal services use the old external kind
 * (`sharedService`) and field source (`sharedServiceResponse`). They are read as the new ones, so an old
 * file loads unchanged; saving writes the new names.
 */
function migrateInternalServices(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(doc.nodes)) return doc;
  const nodes = doc.nodes.map((n) => {
    if (!n || typeof n !== "object") return n;
    const node = { ...(n as Record<string, unknown>) };
    if (node.type === "external" && typeof node.kind === "string" && OLD_EXTERNAL_KINDS[node.kind]) node.kind = OLD_EXTERNAL_KINDS[node.kind];
    if (Array.isArray(node.fields)) {
      node.fields = node.fields.map((f) => {
        const field = f as Record<string, unknown> | null;
        const source = field && typeof field.source === "string" ? OLD_FIELD_SOURCES[field.source] : undefined;
        return source ? { ...field, source } : f;
      });
    }
    return node;
  });
  return { ...doc, nodes };
}

/**
 * Files saved before workflows were called stories keep their list under `stories`. It is read as
 * `workflows`, so an old file loads unchanged; saving writes `workflows`.
 */
export const BlueprintDocumentSchema = z.preprocess((raw) => {
  if (!raw || typeof raw !== "object") return raw;
  let doc = raw as Record<string, unknown>;
  if ("stories" in doc && !("workflows" in doc)) {
    const { stories, ...rest } = doc;
    doc = { ...rest, workflows: stories };
  }
  return migrateInternalServices(doc);
}, BlueprintDocumentObjectSchema) as unknown as typeof BlueprintDocumentObjectSchema; // preprocess types its output as unknown; it is the object schema's

export type BlueprintDocument = z.infer<typeof BlueprintDocumentObjectSchema>;

/** Which band a node type must live in. */
export const NODE_BAND: Record<string, StreamBand> = {
  screen: "ui",
  bridge: "ui",
  external: "external",
  command: "commandView",
  dataTable: "commandView",
  event: "events",
};
