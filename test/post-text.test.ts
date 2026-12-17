import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validatePostText, parsePublishAt } from "../src/post-text.js";

describe("validatePostText", () => {
  it("rejects empty text", () => {
    assert.equal(validatePostText("   ").ok, false);
  });

  it("accepts valid text", () => {
    assert.deepEqual(validatePostText("hello"), { ok: true });
  });
});

describe("parsePublishAt", () => {
  it("parses ISO with offset to UTC", () => {
    const r = parsePublishAt("2026-06-01T12:00:00-07:00");
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.utc, "2026-06-01T19:00:00.000Z");
    }
  });

  it("rejects invalid datetime", () => {
    assert.equal(parsePublishAt("not-a-date").ok, false);
  });
});