import { z } from "zod";

/** Only these relations may exist (Event Modeling rules). */
export const EdgeRelationSchema = z.enum([
  "issues",
  "produces",
  "updates",
  "rendersOn",
  "observes",
  "redirectsTo",
  "exchangesWith",
  "ordersBefore",
  "loopsBack",
]);

export type EdgeRelation = z.infer<typeof EdgeRelationSchema>;

export const BlueprintEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  rel: EdgeRelationSchema,
  /** exchangesWith only: names of the bridge's fields it shows to the external. */
  presents: z.array(z.string().min(1)).optional(),
  /** exchangesWith only: names of the bridge's fields it gets from the external. */
  collects: z.array(z.string().min(1)).optional(),
});

export type BlueprintEdge = z.infer<typeof BlueprintEdgeSchema>;

/** Expected rel for semantic pairs (canvas + validator). */
export const ALLOWED_EDGES: Record<
  EdgeRelation,
  { fromTypes: string[]; toTypes: string[] } | null
> = {
  issues: { fromTypes: ["screen", "bridge"], toTypes: ["command"] },
  produces: { fromTypes: ["command"], toTypes: ["event"] },
  updates: { fromTypes: ["event"], toTypes: ["dataTable"] },
  rendersOn: { fromTypes: ["dataTable"], toTypes: ["screen", "bridge"] },
  /** Read model drives a processor (data table → bridge). */
  observes: { fromTypes: ["dataTable"], toTypes: ["bridge"] },
  /** Automatic UI handoff (e.g. in-app page → hosted checkout). */
  redirectsTo: { fromTypes: ["screen", "bridge"], toTypes: ["screen", "bridge"] },
  /** A bridge faces an external person or system; the link says what crosses. */
  exchangesWith: { fromTypes: ["bridge"], toTypes: ["external"] },
  ordersBefore: { fromTypes: ["event"], toTypes: ["event"] },
  loopsBack: { fromTypes: ["event"], toTypes: ["event"] },
};
