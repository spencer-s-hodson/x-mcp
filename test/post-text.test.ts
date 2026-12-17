import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { validatePostText, parsePublishAt, weightedLength } from "../src/post-text.js";

describe("validatePostText", () => {
  it("rejects empty text", () => {
    assert.equal(validatePostText("   ").ok, false);
  });

  it("accepts valid text", () => {
    assert.deepEqual(validatePostText("hello"), { ok: true });
  });

  it("counts a long URL as 23, so the post fits", () => {
    const url = "https://example.com/" + "a".repeat(300);
    assert.equal(weightedLength(url), 23);
    assert.deepEqual(validatePostText("x".repeat(250) + " " + url), { ok: true });
  });

  it("counts CJK as 2 each, rejecting 141 of them", () => {
    assert.equal(validatePostText("日".repeat(140)).ok, true);
    assert.equal(validatePostText("日".repeat(141)).ok, false);
  });

  it("counts an emoji as 2", () => {
    assert.equal(weightedLength("👍🏽"), 2);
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