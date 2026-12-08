import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { BlueprintDocumentSchema, StorySchema } from "./src/document";
import { validateBlueprint } from "./src/validate";

const SAMPLE = path.resolve(__dirname, "samples/apex-bee.json");

/**
 * Dev only: lets the app save a new story into samples/apex-bee.json.
 * POST /__api/stories with one story as JSON. Only the `stories` list is touched; the new
 * model must still validate or nothing is written.
 */
function saveStories(): Plugin {
  return {
    name: "save-stories",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__api/stories", async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(body));
        };
        if (req.method !== "POST") return send(405, { error: "POST a story." });
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const story = StorySchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));

          const raw = JSON.parse(await readFile(SAMPLE, "utf8"));
          const stories: unknown[] = Array.isArray(raw.stories) ? raw.stories : [];
          if (stories.some((s) => (s as { id?: string }).id === story.id)) {
            return send(409, { error: `A story with id "${story.id}" already exists.` });
          }
          raw.stories = [...stories, story];

          const issues = validateBlueprint(BlueprintDocumentSchema.parse(raw));
          if (issues.length) return send(422, { error: issues.map((i) => i.message).join("; ") });

          await writeFile(SAMPLE, `${JSON.stringify(raw, null, 2)}\n`);
          send(200, { stories: raw.stories });
        } catch (err) {
          send(400, { error: err instanceof Error ? err.message : "Bad request." });
        }
      });
    },
  };
}

export default defineConfig({
  root: "web",
  plugins: [react(), saveStories()],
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
