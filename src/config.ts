import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, "..");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  mcpToken: process.env.MCP_TOKEN ?? "",
  authSetupSecret: process.env.AUTH_SETUP_SECRET ?? "",
  xClientId: process.env.X_CLIENT_ID ?? "",
  xClientSecret: process.env.X_CLIENT_SECRET ?? "",
  publicUrl: (process.env.PUBLIC_URL ?? "").replace(/\/$/, ""),
  sqlitePath: process.env.SQLITE_PATH ?? "/data/x-mcp.sqlite",
  xMaxChars: Number(process.env.X_MAX_CHARS ?? 280),
  schedulerPollMs: Number(process.env.SCHEDULER_POLL_MS ?? 15_000),
  scheduledMissedAfterMs: Number(process.env.SCHEDULED_MISSED_AFTER_MS ?? 7_200_000),
  // Editable guide lives next to the SQLite file (on the volume) so edits survive redeploys.
  voiceGuidePath:
    process.env.VOICE_GUIDE_PATH ??
    path.join(path.dirname(process.env.SQLITE_PATH ?? "/data/x-mcp.sqlite"), "voice-guide.md"),
  // Bundled default, used until the first update_voice_guide.
  defaultVoiceGuidePath: path.join(projectRoot, "voice", "guide.md"),
  xScopes: ["tweet.read", "tweet.write", "users.read", "offline.access"] as const,
};

export function requireMcpToken(): string {
  if (!config.mcpToken) {
    throw new Error("MCP_TOKEN is required");
  }
  return config.mcpToken;
}