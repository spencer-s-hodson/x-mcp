import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { validatePostText, parsePublishAt } from "./post-text.js";
import {
  createDraft,
  listDrafts,
  getDraft,
  updateDraft,
  deleteDraft,
  createScheduled,
  listScheduled,
  getScheduled,
  reschedule,
  cancelScheduled,
  upsertVoiceExamples,
} from "./store.js";
import {
  readVoiceGuide,
  writeVoiceGuide,
  formatVoiceExamplesForResource,
  buildDraftPromptContext,
} from "./voice.js";
import { createPost, getAuthenticatedUser, fetchOriginalPosts } from "./x/client.js";

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

export function createMcpServer(): McpServer {
  const server = new McpServer(
    { name: "x-voice-mcp", version: "1.0.0" },
    { capabilities: { logging: {} } }
  );

  server.registerResource(
    "voice-guide",
    "voice://guide",
    { mimeType: "text/markdown", description: "Owner voice and tone guide for drafting X posts" },
    async () => ({
      contents: [
        {
          uri: "voice://guide",
          mimeType: "text/markdown",
          text: await readVoiceGuide(),
        },
      ],
    })
  );

  server.registerResource(
    "voice-examples",
    "voice://examples",
    { mimeType: "text/plain", description: "Recent original posts synced from X as style examples" },
    async () => ({
      contents: [
        {
          uri: "voice://examples",
          mimeType: "text/plain",
          text: formatVoiceExamplesForResource(),
        },
      ],
    })
  );

  server.registerPrompt(
    "draft_in_my_voice",
    {
      description:
        "Load the voice guide and examples, then draft one X post (does not publish). Claude writes the text.",
      argsSchema: {
        topic: z.string().describe("What the post should be about"),
        notes: z.string().optional().describe("Optional angles, links, or constraints"),
      },
    },
    async ({ topic, notes }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: buildDraftPromptContext(topic, notes),
          },
        },
      ],
    })
  );

  server.registerTool(
    "get_voice_guide",
    {
      description: "Read the current voice/tone guide markdown",
      inputSchema: {},
    },
    async () => textResult(await readVoiceGuide())
  );

  server.registerTool(
    "update_voice_guide",
    {
      description: "Replace the voice guide markdown used for drafting",
      inputSchema: {
        content: z.string().describe("Full markdown content for the guide"),
      },
    },
    async ({ content }) => {
      await writeVoiceGuide(content);
      return textResult("Voice guide updated.");
    }
  );

  server.registerTool(
    "sync_voice_examples",
    {
      description: "Pull recent original posts from X (no replies/reposts) into the example bank",
      inputSchema: {
        max_posts: z.number().int().min(1).max(100).optional().describe("Max posts to sync (default 50)"),
      },
    },
    async ({ max_posts }) => {
      const user = await getAuthenticatedUser();
      const posts = await fetchOriginalPosts(user.id, max_posts ?? 50);
      const count = upsertVoiceExamples(posts);
      return textResult(`Synced ${count} posts for @${user.username ?? user.id}.`);
    }
  );

  server.registerTool(
    "save_draft",
    {
      description: "Save post text as a draft",
      inputSchema: {
        text: z.string().describe("Draft post text"),
      },
    },
    async ({ text }) => {
      const v = validatePostText(text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const draft = createDraft(text.trim());
      return textResult(`Draft #${draft.id} saved.`);
    }
  );

  server.registerTool(
    "list_drafts",
    {
      description: "List saved drafts",
      inputSchema: {},
    },
    async () => {
      const drafts = listDrafts();
      if (drafts.length === 0) return textResult("No drafts.");
      const body = drafts
        .map((d) => `#${d.id} (${d.updated_at})\n${d.text}`)
        .join("\n\n---\n\n");
      return textResult(body);
    }
  );

  server.registerTool(
    "update_draft",
    {
      description: "Update a draft by id",
      inputSchema: {
        id: z.number().int().describe("Draft id"),
        text: z.string().describe("New draft text"),
      },
    },
    async ({ id, text }) => {
      const v = validatePostText(text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const updated = updateDraft(id, text.trim());
      if (!updated) return textResult(`Draft #${id} not found.`);
      return textResult(`Draft #${id} updated.`);
    }
  );

  server.registerTool(
    "delete_draft",
    {
      description: "Delete a draft by id",
      inputSchema: {
        id: z.number().int().describe("Draft id"),
      },
    },
    async ({ id }) => {
      const ok = deleteDraft(id);
      return textResult(ok ? `Draft #${id} deleted.` : `Draft #${id} not found.`);
    }
  );

  server.registerTool(
    "post_now",
    {
      description:
        "Publish post text to X immediately. Requires confirm: true and exact text the user approved.",
      inputSchema: {
        text: z.string().describe("Exact post text to publish"),
        confirm: z.boolean().describe("Must be true to publish"),
      },
    },
    async ({ text, confirm }) => {
      if (!confirm) {
        return textResult("Not posted: set confirm to true after the user approves this exact text.");
      }
      const v = validatePostText(text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const { url } = await createPost(text.trim());
      return textResult(`Posted: ${url}`);
    }
  );

  server.registerTool(
    "schedule_post",
    {
      description: "Schedule a post for a future time (ISO-8601 with timezone offset)",
      inputSchema: {
        text: z.string().describe("Post text"),
        publish_at: z.string().describe("When to publish, ISO-8601 e.g. 2026-01-15T15:00:00-07:00"),
      },
    },
    async ({ text, publish_at }) => {
      const v = validatePostText(text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const parsed = parsePublishAt(publish_at);
      if (!parsed.ok) return textResult(`Error: ${parsed.error}`);
      if (Date.parse(parsed.utc) <= Date.now()) {
        return textResult("Error: publish_at must be in the future");
      }
      const row = createScheduled(text.trim(), parsed.utc);
      return textResult(`Scheduled #${row.id} for ${row.publish_at} (UTC).`);
    }
  );

  server.registerTool(
    "list_scheduled",
    {
      description: "List scheduled posts (optional status filter)",
      inputSchema: {
        status: z
          .enum(["scheduled", "posting", "posted", "cancelled", "missed", "failed"])
          .optional()
          .describe("Filter by status"),
      },
    },
    async ({ status }) => {
      const rows = listScheduled(status);
      if (rows.length === 0) return textResult("No scheduled posts.");
      const body = rows
        .map(
          (r) =>
            `#${r.id} [${r.status}] ${r.publish_at}\n${r.text}${
              r.x_post_id ? `\n→ https://x.com/i/status/${r.x_post_id}` : ""
            }${r.error ? `\nError: ${r.error}` : ""}`
        )
        .join("\n\n---\n\n");
      return textResult(body);
    }
  );

  server.registerTool(
    "reschedule_post",
    {
      description: "Change publish time for a scheduled (not yet posted) item",
      inputSchema: {
        id: z.number().int().describe("Scheduled post id"),
        publish_at: z.string().describe("New time, ISO-8601 with offset"),
      },
    },
    async ({ id, publish_at }) => {
      const parsed = parsePublishAt(publish_at);
      if (!parsed.ok) return textResult(`Error: ${parsed.error}`);
      if (Date.parse(parsed.utc) <= Date.now()) {
        return textResult("Error: publish_at must be in the future");
      }
      const row = reschedule(id, parsed.utc);
      if (!row) return textResult(`#${id} not found or not in scheduled status.`);
      return textResult(`#${id} rescheduled to ${row.publish_at} (UTC).`);
    }
  );

  server.registerTool(
    "cancel_scheduled",
    {
      description: "Cancel a scheduled post that has not been published yet",
      inputSchema: {
        id: z.number().int().describe("Scheduled post id"),
      },
    },
    async ({ id }) => {
      const row = cancelScheduled(id);
      if (!row) return textResult(`#${id} not found or not cancellable.`);
      return textResult(`#${id} cancelled.`);
    }
  );

  server.registerTool(
    "post_draft",
    {
      description: "Publish a saved draft (still requires confirm: true)",
      inputSchema: {
        id: z.number().int().describe("Draft id"),
        confirm: z.boolean().describe("Must be true to publish"),
      },
    },
    async ({ id, confirm }) => {
      if (!confirm) {
        return textResult("Not posted: set confirm to true after user approval.");
      }
      const draft = getDraft(id);
      if (!draft) return textResult(`Draft #${id} not found.`);
      const v = validatePostText(draft.text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const { url } = await createPost(draft.text);
      deleteDraft(id);
      return textResult(`Posted draft #${id}: ${url}`);
    }
  );

  server.registerTool(
    "schedule_draft",
    {
      description: "Schedule a saved draft for a future time",
      inputSchema: {
        id: z.number().int().describe("Draft id"),
        publish_at: z.string().describe("ISO-8601 datetime with offset"),
      },
    },
    async ({ id, publish_at }) => {
      const draft = getDraft(id);
      if (!draft) return textResult(`Draft #${id} not found.`);
      const v = validatePostText(draft.text);
      if (!v.ok) return textResult(`Error: ${v.error}`);
      const parsed = parsePublishAt(publish_at);
      if (!parsed.ok) return textResult(`Error: ${parsed.error}`);
      if (Date.parse(parsed.utc) <= Date.now()) {
        return textResult("Error: publish_at must be in the future");
      }
      const row = createScheduled(draft.text, parsed.utc);
      deleteDraft(id);
      return textResult(`Draft #${id} scheduled as #${row.id} at ${row.publish_at} (UTC).`);
    }
  );

  return server;
}