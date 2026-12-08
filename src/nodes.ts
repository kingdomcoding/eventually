import { z } from "zod";
import { FieldSpecSchema } from "./fields.js";

/** Canvas may read/write layout; semantics ignore it. */
export const LayoutSchema = z
  .object({
    x: z.number(),
    y: z.number(),
  })
  .optional();

const NodeBase = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  streamId: z.string().min(1),
  /** Business area / bounded context (e.g. billing). Not a slice: one context holds many stories and slices. */
  contextId: z.string().min(1).optional(),
  /** In the real codebase yet? "exists" or "new" (not yet). Omitted = unknown. Drives the pill on the card. */
  status: z.enum(["exists", "new"]).optional(),
  layout: LayoutSchema,
  notes: z.string().optional(),
});

/** Prototype field list (name/type/description). Separate from FieldSpec, which traces where a value comes from. */
export const EventFieldSchema = z.object({
  name: z.string().min(1),
  type: z.string().min(1),
  description: z.string().min(1),
});

/**
 * How a bridge field relates to the far side.
 * presented = Data Presented (shown to it); collected = Data Collected (received from it); metadata = sourced another way.
 */
export const BridgeFieldCategorySchema = z.enum(["presented", "collected", "metadata"]);

export const BridgeFieldSchema = EventFieldSchema.extend({
  category: BridgeFieldCategorySchema,
});

/** One outcome shape returned by an API client (e.g. Paystack success vs error). */
export const ApiClientResponseCaseSchema = z.object({
  label: z.string().min(1),
  fields: z.array(EventFieldSchema).min(1),
});

export const EventNodeSchema = NodeBase.extend({
  type: z.literal("event"),
  /** Horizontal order on the timeline (0, 1, 2, …). Canvas uses this for default X. */
  timelineIndex: z.number().int().nonnegative(),
  payload: z.array(FieldSpecSchema),
  fields: z.array(EventFieldSchema).optional(),
  /** Shown under the name as "stream: …". */
  streamTag: z.string().min(1).optional(),
});

export const CommandNodeSchema = NodeBase.extend({
  type: z.literal("command"),
  input: z.array(FieldSpecSchema),
  /** Event ids produced on success. */
  produces: z.array(z.string().min(1)).min(1),
  /** Named rejection outcomes (no event stored). */
  rejections: z
    .array(
      z.object({
        code: z.string().min(1),
        when: z.string().min(1),
      }),
    )
    .default([]),
  /** Prototype fields the UI supplies to this command (shown under Fields). */
  fields: z.array(EventFieldSchema).optional(),
  /** Shapes the internal API client returns (success and error cases). */
  apiClientResponse: z.array(ApiClientResponseCaseSchema).optional(),
  /** Shown under the name as "stream: …". */
  streamTag: z.string().min(1).optional(),
});

export const DataTableNodeSchema = NodeBase.extend({
  type: z.literal("dataTable"),
  fields: z.array(FieldSpecSchema),
  /** Events that feed this projection. Empty for external/catalog tables. */
  fedBy: z.array(z.string().min(1)).default([]),
});

/** Who or what sits on the far side of a bridge. */
export const BridgeFacesSchema = z.enum(["person", "external", "internal"]);

/**
 * A bridge connects the system to something outside it, or one part of the system to another.
 * It does up to three things: presents information, collects information, and issues a command.
 * Faces: person (a human using a page or app), external (another system's API or page),
 * internal (another part of this system, reacting to events through a view).
 */
export const BridgeNodeSchema = NodeBase.extend({
  type: z.literal("bridge"),
  faces: BridgeFacesSchema,
  /** The person on the far side (person bridges). */
  actor: z.string().min(1).optional(),
  /** Data table ids this bridge watches. Non-empty makes it react to events rather than wait for a person. */
  observes: z.array(z.string().min(1)).default([]),
  /** Name of the outside system called (external bridges that call out). Shown as External: under the section line. */
  externalName: z.string().min(1).optional(),
  /** Fields on this bridge, grouped as Data Presented, Data Collected, or Metadata. */
  fields: z.array(BridgeFieldSchema).optional(),
  /** Shapes returned by the external API (success and error cases). */
  apiClientResponse: z.array(ApiClientResponseCaseSchema).optional(),
  /** Hosted outside the product (e.g. Paystack checkout page). Kind label: External Web Page. */
  hostedExternally: z.boolean().optional(),
  /** Paystack (or similar) auto-redirect URL. Kind label: Auto-Redirect URL. */
  autoRedirect: z.boolean().optional(),
  /**
   * Screen/page names this control sits on (display names).
   * Array so a component can belong to multiple pages later.
   */
  parents: z.array(z.string().min(1)).optional(),
});

export const ScreenNodeSchema = NodeBase.extend({
  type: z.literal("screen"),
  actor: z.string().min(1),
  /** Bind UI fields to command inputs or data-table fields. */
  bindings: z.array(
    z.object({
      uiField: z.string().min(1),
      target: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("commandInput"), commandId: z.string(), field: z.string() }),
        z.object({ kind: z.literal("dataTableField"), dataTableId: z.string(), field: z.string() }),
      ]),
    }),
  ),
  wireframeRef: z.string().optional(),
});

export const BlueprintNodeSchema = z.discriminatedUnion("type", [
  EventNodeSchema,
  CommandNodeSchema,
  DataTableNodeSchema,
  ScreenNodeSchema,
  BridgeNodeSchema,
]);

export type BlueprintNode = z.infer<typeof BlueprintNodeSchema>;
