import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  openStoreAt,
  resetStoreForTests,
  createScheduled,
  claimDueScheduled,
  markScheduledPosted,
  getScheduled,
} from "../src/store.js";

describe("scheduled claim", () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = path.join(os.tmpdir(), `x-mcp-test-${Date.now()}.sqlite`);
    openStoreAt(dbPath);
  });

  afterEach(() => {
    resetStoreForTests();
    fs.unlinkSync(dbPath);
  });

  it("claims due scheduled row exclusively", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const row = createScheduled("hello", past);
    const now = new Date().toISOString();
    const stale = new Date(Date.now() - 600_000).toISOString();

    const claimed = claimDueScheduled(now, stale);
    assert.ok(claimed);
    assert.equal(claimed!.id, row.id);
    assert.equal(claimed!.status, "posting");

    const second = claimDueScheduled(now, stale);
    assert.equal(second, null);

    markScheduledPosted(row.id, "999");
  });

  it("fails a row stuck in posting instead of retrying it", () => {
    const longAgo = new Date(Date.now() - 3_600_000).toISOString();
    const row = createScheduled("stuck", longAgo);
    claimDueScheduled(longAgo, new Date(Date.now() - 7_200_000).toISOString());

    const now = new Date().toISOString();
    const stale = new Date(Date.now() - 600_000).toISOString();
    assert.equal(claimDueScheduled(now, stale), null);

    const after = getScheduled(row.id)!;
    assert.equal(after.status, "failed");
    assert.match(after.error ?? "", /Interrupted/);
  });
});