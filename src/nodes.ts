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
  /** Business area / bounded context (e.g. billing). Not a slice: one context holds many workflows and slices. */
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
 * A field the bridge has. Which ones cross to the far side lives on the exchangesWith edge
 * (presents / collects); the rest are simply held by the bridge.
 */
/**
 * Where a bridge field's value comes from.
 * dataTable = read from a data table in the system;
 * url = from the page URL (path or query); config = a configured constant;
 * userInput = typed or chosen by a person; externalApiResponse = picked from what an outside API returns;
 * internalServiceResponse = picked from what one of the app's own internal services returns (including the browser session);
 * sentToInternalService = sent by this bridge to an internal service (for example saved into the browser session for a later route);
 * generated = made by this bridge itself (for example a new ID).
 */
export const BridgeFieldSourceSchema = z.enum([
  "dataTable",
  "url",
  "config",
  "userInput",
  "externalApiResponse",
  "internalServiceResponse",
  "sentToInternalService",
  "generated",
]);

export const BridgeFieldSchema = EventFieldSchema.extend({
  source: BridgeFieldSourceSchema.optional(),
  /** A field that holds a map: the entries inside it, shown as a drop-down on the card. */
  children: z.lazy(() => z.array(ShapeFieldSchema)).optional(),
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
  /**
   * What can happen when this command runs: one entry per outcome, side by side (exactly one happens: "or").
   * Inside an outcome, every listed event is recorded ("and"). An event may appear in several outcomes.
   */
  outcomes: z
    .array(
      z.object({
        label: z.string().min(1),
        /** Events recorded in this outcome. Empty for an error outcome. */
        produces: z.array(z.string().min(1)),
        /** Error outcome: nothing is recorded; this is what the user is told (the error returned to them). */
        returns: z.string().min(1).optional(),
      }),
    )
    .optional(),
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
  /** The person on the far side (person bridges). Also reachable through an exchangesWith link. */
  actor: z.string().min(1).optional(),
  /** Data table ids this bridge watches. Non-empty makes it react to events rather than wait for a person. */
  observes: z.array(z.string().min(1)).default([]),
  /** Name of the outside system called (external bridges that call out). Shown as External: under the section line. */
  externalName: z.string().min(1).optional(),
  /** Fields on this bridge, grouped on the card by where their value comes from. */
  fields: z.array(BridgeFieldSchema).optional(),
  /** Shapes returned by the external API (success and error cases). */
  apiClientResponse: z.array(ApiClientResponseCaseSchema).optional(),
  /** Hosted outside the product (e.g. Paystack checkout page). Kind label: External Web Page. */
  hostedExternally: z.boolean().optional(),
  /** An internal route of the app (e.g. GET /auth/google) that a page element calls. Kind label: App Route. */
  appRoute: z.boolean().optional(),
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

/** One field of a nested data shape (a request body or a response), with its children kept nested, not flattened. */
export type ShapeField = {
  name: string;
  type: string;
  required?: boolean;
  description: string;
  children?: ShapeField[];
};

export const ShapeFieldSchema: z.ZodType<ShapeField> = z.lazy(() =>
  z.object({
    name: z.string().min(1),
    type: z.string().min(1),
    required: z.boolean().optional(),
    description: z.string().min(1),
    children: z.array(ShapeFieldSchema).optional(),
  }),
);

/** The person or outside system on the far side of one or more bridges. */
export const ExternalNodeSchema = NodeBase.extend({
  type: z.literal("external"),
  kind: z.enum(["person", "system", "api", "webhook", "internalService"]),
  /** Systems: the exact shape of what the system expects to be sent (nested as the system defines it). */
  sentShape: z.array(ShapeFieldSchema).optional(),
  /** Systems: each response the system can return, with its exact nested shape. */
  receivedShapes: z.array(z.object({ label: z.string().min(1), fields: z.array(ShapeFieldSchema).min(1) })).optional(),
  /**
   * Everything the outside entity sends back, whether or not the app uses it. The bridge's own
   * "gotten from external API response" fields hold only the parts the app uses.
   */
  returnedFields: z.array(EventFieldSchema).optional(),
  /**
   * Sessions: the keys held in the session. Bridges link to the session to write keys into it (the link's
   * writes) and to read them (a field sourced from the session that the link collects).
   */
  sessionKeys: z.array(ShapeFieldSchema).optional(),
});

export const BlueprintNodeSchema = z.discriminatedUnion("type", [
  EventNodeSchema,
  CommandNodeSchema,
  DataTableNodeSchema,
  ScreenNodeSchema,
  BridgeNodeSchema,
  ExternalNodeSchema,
]);

export type BlueprintNode = z.infer<typeof BlueprintNodeSchema>;
