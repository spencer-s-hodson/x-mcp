import { config } from "./config.js";

export function validatePostText(text: string): { ok: true } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: "Post text cannot be empty" };
  }
  if (trimmed.length > config.xMaxChars) {
    return {
      ok: false,
      error: `Post exceeds ${config.xMaxChars} characters (${trimmed.length})`,
    };
  }
  return { ok: true };
}

export function parsePublishAt(iso: string): { ok: true; utc: string } | { ok: false; error: string } {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return { ok: false, error: "Invalid ISO-8601 datetime" };
  }
  return { ok: true, utc: new Date(ms).toISOString() };
}