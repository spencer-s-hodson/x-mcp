import twitterText from "twitter-text";
import { config } from "./config.js";

/**
 * Count the way X does (X's own twitter-text library): every URL is 23, emoji and
 * CJK characters are 2, text is NFC-normalized. X_MAX_CHARS is compared against this
 * weighted length, so it can be raised for accounts allowed longer posts.
 */
export function weightedLength(text: string): number {
  return twitterText.parseTweet(text).weightedLength;
}

export function validatePostText(text: string): { ok: true } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!trimmed) {
    return { ok: false, error: "Post text cannot be empty" };
  }
  const length = weightedLength(trimmed);
  if (length > config.xMaxChars) {
    return {
      ok: false,
      error: `Post exceeds ${config.xMaxChars} characters as X counts them (${length}; links count as 23, emoji/CJK as 2)`,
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