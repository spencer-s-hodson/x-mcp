import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.js";

export type DraftRow = {
  id: number;
  text: string;
  created_at: string;
  updated_at: string;
};

export type ScheduledStatus = "scheduled" | "posting" | "posted" | "cancelled" | "missed" | "failed";

export type ScheduledRow = {
  id: number;
  text: string;
  publish_at: string;
  status: ScheduledStatus;
  x_post_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

export type OAuthTokens = {
  access_token: string;
  refresh_token: string;
  expires_at: string;
  scope: string | null;
};

export type VoiceExampleRow = {
  x_post_id: string;
  text: string;
  posted_at: string | null;
  synced_at: string;
};

let db: DatabaseSync | null = null;
let sqlitePathOverride: string | null = null;

function resolveSqlitePath(): string {
  return sqlitePathOverride ?? config.sqlitePath;
}

function getDb(): DatabaseSync {
  if (!db) {
    const sqlitePath = resolveSqlitePath();
    const dir = path.dirname(sqlitePath);
    fs.mkdirSync(dir, { recursive: true });
    db = new DatabaseSync(sqlitePath);
    migrate(db);
  }
  return db;
}

function runInTransaction<T>(database: DatabaseSync, fn: () => T): T {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    database.exec("COMMIT");
    return result;
  } catch (err) {
    database.exec("ROLLBACK");
    throw err;
  }
}

function migrate(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduled_posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      publish_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      x_post_id TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scheduled_publish_status
      ON scheduled_posts (status, publish_at);

    CREATE TABLE IF NOT EXISTS oauth_tokens (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      access_token TEXT NOT NULL,
      refresh_token TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      scope TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS voice_examples (
      x_post_id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      posted_at TEXT,
      synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS oauth_pkce_state (
      state TEXT PRIMARY KEY,
      code_verifier TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export function closeStore(): void {
  if (db) {
    db.close();
    db = null;
  }
}

/** @internal test hook */
export function openStoreAt(sqlitePath: string): DatabaseSync {
  if (db) {
    db.close();
    db = null;
  }
  sqlitePathOverride = sqlitePath;
  return getDb();
}

export function resetStoreForTests(): void {
  if (db) {
    db.close();
    db = null;
  }
  sqlitePathOverride = null;
}

// --- Drafts ---

export function createDraft(text: string): DraftRow {
  const now = new Date().toISOString();
  const database = getDb();
  const result = database
    .prepare(
      `INSERT INTO drafts (text, created_at, updated_at) VALUES (?, ?, ?) RETURNING *`
    )
    .get(text, now, now) as DraftRow;
  return result;
}

export function listDrafts(): DraftRow[] {
  return getDb()
    .prepare(`SELECT * FROM drafts ORDER BY updated_at DESC`)
    .all() as DraftRow[];
}

export function getDraft(id: number): DraftRow | undefined {
  return getDb().prepare(`SELECT * FROM drafts WHERE id = ?`).get(id) as DraftRow | undefined;
}

export function updateDraft(id: number, text: string): DraftRow | undefined {
  const now = new Date().toISOString();
  getDb()
    .prepare(`UPDATE drafts SET text = ?, updated_at = ? WHERE id = ?`)
    .run(text, now, id);
  return getDraft(id);
}

export function deleteDraft(id: number): boolean {
  const result = getDb().prepare(`DELETE FROM drafts WHERE id = ?`).run(id);
  return (result.changes ?? 0) > 0;
}

// --- Scheduled ---

export function createScheduled(text: string, publishAtUtc: string): ScheduledRow {
  const now = new Date().toISOString();
  const row = getDb()
    .prepare(
      `INSERT INTO scheduled_posts (text, publish_at, status, created_at, updated_at)
       VALUES (?, ?, 'scheduled', ?, ?) RETURNING *`
    )
    .get(text, publishAtUtc, now, now) as ScheduledRow;
  return row;
}

export function listScheduled(status?: ScheduledStatus): ScheduledRow[] {
  if (status) {
    return getDb()
      .prepare(`SELECT * FROM scheduled_posts WHERE status = ? ORDER BY publish_at ASC`)
      .all(status) as ScheduledRow[];
  }
  return getDb()
    .prepare(`SELECT * FROM scheduled_posts ORDER BY publish_at ASC`)
    .all() as ScheduledRow[];
}

export function getScheduled(id: number): ScheduledRow | undefined {
  return getDb()
    .prepare(`SELECT * FROM scheduled_posts WHERE id = ?`)
    .get(id) as ScheduledRow | undefined;
}

export function reschedule(id: number, publishAtUtc: string): ScheduledRow | undefined {
  const row = getScheduled(id);
  if (!row || row.status !== "scheduled") return undefined;
  const now = new Date().toISOString();
  getDb()
    .prepare(`UPDATE scheduled_posts SET publish_at = ?, updated_at = ? WHERE id = ?`)
    .run(publishAtUtc, now, id);
  return getScheduled(id);
}

export function cancelScheduled(id: number): ScheduledRow | undefined {
  const row = getScheduled(id);
  if (!row || row.status !== "scheduled") return undefined;
  const now = new Date().toISOString();
  getDb()
    .prepare(`UPDATE scheduled_posts SET status = 'cancelled', updated_at = ? WHERE id = ?`)
    .run(now, id);
  return getScheduled(id);
}

export function claimDueScheduled(nowUtc: string, stalePostingBefore: string): ScheduledRow | null {
  const database = getDb();
  return runInTransaction(database, () => {
    // A row stuck in 'posting' means the process died mid-request: X may or may not have
    // published it, and X has no idempotency key to ask. Never auto-retry a public post;
    // fail it and let the owner check their profile and reschedule if needed.
    database
      .prepare(
        `UPDATE scheduled_posts SET status = 'failed', error = ?, updated_at = ?
         WHERE status = 'posting' AND updated_at < ?`
      )
      .run(
        "Interrupted while posting; it may or may not be live. Check your X profile and reschedule if it is not.",
        nowUtc,
        stalePostingBefore
      );

    const due = database
      .prepare(
        `SELECT id FROM scheduled_posts
         WHERE status = 'scheduled' AND publish_at <= ?
         ORDER BY publish_at ASC LIMIT 1`
      )
      .get(nowUtc) as { id: number } | undefined;

    if (!due) return null;

    const claim = database
      .prepare(
        `UPDATE scheduled_posts SET status = 'posting', updated_at = ? WHERE id = ? AND status = 'scheduled'`
      )
      .run(nowUtc, due.id);

    if (Number(claim.changes ?? 0) === 0) return null;

    return database
      .prepare(`SELECT * FROM scheduled_posts WHERE id = ?`)
      .get(due.id) as ScheduledRow;
  });
}

export function markScheduledMissed(beforeUtc: string, nowUtc: string): number {
  const result = getDb()
    .prepare(
      `UPDATE scheduled_posts SET status = 'missed', updated_at = ?
       WHERE status = 'scheduled' AND publish_at < ?`
    )
    .run(nowUtc, beforeUtc);
  return Number(result.changes ?? 0);
}

export function markScheduledPosted(id: number, xPostId: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE scheduled_posts SET status = 'posted', x_post_id = ?, error = NULL, updated_at = ? WHERE id = ?`
    )
    .run(xPostId, now, id);
}

export function markScheduledFailed(id: number, error: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE scheduled_posts SET status = 'failed', error = ?, updated_at = ? WHERE id = ?`
    )
    .run(error.slice(0, 2000), now, id);
}

export function resetScheduledToScheduled(id: number): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(`UPDATE scheduled_posts SET status = 'scheduled', updated_at = ? WHERE id = ?`)
    .run(now, id);
}

// --- OAuth tokens ---

export function saveOAuthTokens(tokens: OAuthTokens): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO oauth_tokens (id, access_token, refresh_token, expires_at, scope, updated_at)
       VALUES (1, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         access_token = excluded.access_token,
         refresh_token = excluded.refresh_token,
         expires_at = excluded.expires_at,
         scope = excluded.scope,
         updated_at = excluded.updated_at`
    )
    .run(
      tokens.access_token,
      tokens.refresh_token,
      tokens.expires_at,
      tokens.scope,
      now
    );
}

export function getOAuthTokens(): OAuthTokens | undefined {
  const row = getDb()
    .prepare(`SELECT access_token, refresh_token, expires_at, scope FROM oauth_tokens WHERE id = 1`)
    .get() as OAuthTokens | undefined;
  return row;
}

export function hasOAuthTokens(): boolean {
  return getOAuthTokens() !== undefined;
}

export function savePkceState(state: string, codeVerifier: string): void {
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO oauth_pkce_state (state, code_verifier, created_at) VALUES (?, ?, ?)`
    )
    .run(state, codeVerifier, now);
}

export function consumePkceState(state: string): string | undefined {
  const row = getDb()
    .prepare(`SELECT code_verifier FROM oauth_pkce_state WHERE state = ?`)
    .get(state) as { code_verifier: string } | undefined;
  if (!row) return undefined;
  getDb().prepare(`DELETE FROM oauth_pkce_state WHERE state = ?`).run(state);
  getDb()
    .prepare(`DELETE FROM oauth_pkce_state WHERE created_at < datetime('now', '-1 hour')`)
    .run();
  return row.code_verifier;
}

// --- Voice examples ---

export function upsertVoiceExamples(
  examples: { x_post_id: string; text: string; posted_at: string | null }[]
): number {
  const database = getDb();
  const now = new Date().toISOString();
  const stmt = database.prepare(
    `INSERT INTO voice_examples (x_post_id, text, posted_at, synced_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(x_post_id) DO UPDATE SET
       text = excluded.text,
       posted_at = excluded.posted_at,
       synced_at = excluded.synced_at`
  );
  return runInTransaction(database, () => {
    let count = 0;
    for (const ex of examples) {
      stmt.run(ex.x_post_id, ex.text, ex.posted_at, now);
      count++;
    }
    return count;
  });
}

export function listVoiceExamples(limit = 40): VoiceExampleRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM voice_examples ORDER BY COALESCE(posted_at, '') DESC, synced_at DESC LIMIT ?`
    )
    .all(limit) as VoiceExampleRow[];
}