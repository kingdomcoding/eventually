import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { BlueprintDocumentSchema, WorkflowSchema } from "./src/document";
import { validateBlueprint } from "./src/validate";

const SAMPLE = path.resolve(__dirname, "samples/apex-bee.json");

/**
 * Dev only: lets the app save a new workflow into samples/apex-bee.json.
 * POST /__api/workflows with one workflow as JSON. Only the `workflows` list is touched; the new
 * model must still validate or nothing is written.
 */
function saveWorkflows(): Plugin {
  return {
    name: "save-workflows",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__api/workflows", async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        };
        if (req.method !== "POST") return send(405, { error: "POST a workflow." });
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const workflow = WorkflowSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));

          const raw = JSON.parse(await readFile(SAMPLE, "utf8"));
          const workflows: unknown[] = Array.isArray(raw.workflows) ? raw.workflows : [];
          if (workflows.some((s) => (s as { id?: string }).id === workflow.id)) {
            return send(409, { error: `A workflow with id "${workflow.id}" already exists.` });
          }
          raw.workflows = [...workflows, workflow];

          const issues = validateBlueprint(BlueprintDocumentSchema.parse(raw));
          if (issues.length) return send(422, { error: issues.map((i) => i.message).join("; ") });

          await writeFile(SAMPLE, `${JSON.stringify(raw, null, 2)}\n`);
          send(200, { workflows: raw.workflows });
        } catch (err) {
          send(400, { error: err instanceof Error ? err.message : "Bad request." });
        }
      });
    },
  };
}

export default defineConfig({
  root: "web",
  plugins: [react(), saveWorkflows()],
  resolve: {
    alias: {
      "@schema": path.resolve(__dirname, "src"),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
