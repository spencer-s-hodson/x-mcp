import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDraftPromptContext } from "../src/voice.js";

describe("buildDraftPromptContext", () => {
  it("includes topic and instructions", () => {
    const ctx = buildDraftPromptContext("shipping a feature", "keep it short");
    assert.match(ctx, /shipping a feature/);
    assert.match(ctx, /keep it short/);
    assert.match(ctx, /voice:\/\/guide/);
    assert.match(ctx, /Do not post/);
  });
});