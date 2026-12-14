import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { BlueprintDocumentSchema } from "../src/document.js";
import { computeLayout } from "./layout.js";
import { streamWorkflowViewport } from "./streamWorkflowCamera.js";

const here = dirname(fileURLToPath(import.meta.url));
const apex = BlueprintDocumentSchema.parse(
  JSON.parse(readFileSync(join(here, "../samples/apex-bee.json"), "utf8")),
);

test("stream workflow viewport uses event band height for zoom", () => {
  const layout = computeLayout(apex, "stream");
  const vp = streamWorkflowViewport(layout, apex, 1200, 720, 0.14, 0.3, 1.5);
  assert.ok(vp.zoom >= 0.5, `expected readable zoom, got ${vp.zoom}`);
  assert.ok(vp.zoom <= 0.56, `slightly zoomed out from tight min, got ${vp.zoom}`);
  assert.ok(vp.zoom <= 1.2);
  assert.ok(vp.y < 0, "anchors band top below viewport padding");
});
