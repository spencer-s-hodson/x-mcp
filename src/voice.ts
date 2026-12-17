import fs from "node:fs/promises";
import { config } from "./config.js";
import { listVoiceExamples } from "./store.js";

export async function readVoiceGuide(): Promise<string> {
  try {
    return await fs.readFile(config.voiceGuidePath, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      return "# Voice guide\n\n(No guide file yet. Use update_voice_guide to create one.)\n";
    }
    throw err;
  }
}

export async function writeVoiceGuide(content: string): Promise<void> {
  const dir = config.voiceGuidePath.replace(/\/[^/]+$/, "");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(config.voiceGuidePath, content, "utf8");
}

export function formatVoiceExamplesForResource(): string {
  const examples = listVoiceExamples();
  if (examples.length === 0) {
    return "No synced examples yet. Run sync_voice_examples after connecting X.";
  }
  return examples
    .map((ex, i) => {
      const when = ex.posted_at ? ` (${ex.posted_at})` : "";
      return `${i + 1}. ${ex.text}${when}`;
    })
    .join("\n\n");
}

export function buildDraftPromptContext(topic: string, notes?: string): string {
  return [
    `Topic or intent: ${topic}`,
    notes ? `Additional notes: ${notes}` : "",
    "",
    "Read the voice guide (voice://guide) and example posts (voice://examples).",
    "Draft one X post in the owner's voice. Do not post. Return only the draft text.",
    `Stay within ${config.xMaxChars} characters.`,
  ]
    .filter(Boolean)
    .join("\n");
}