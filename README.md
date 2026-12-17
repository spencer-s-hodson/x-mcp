# x-mcp

Personal MCP server for Claude: draft X posts in your voice, save drafts, post immediately, and schedule publishes. Runs on Railway with SQLite on a volume.

Claude writes the copy. This server holds your voice guide, example posts, drafts, OAuth tokens, and the scheduler that calls the X API.

## Prerequisites

1. **X developer app** with OAuth 2.0 user authentication (confidential client).
   - Scopes: `tweet.read`, `tweet.write`, `users.read`, `offline.access`
   - Callback URL: `https://<your-railway-host>/auth/callback`
   - Posting consumes [X API credits](https://developer.x.com/) (pay-per-use).

2. **Railway** project with **one replica** and a **volume** mounted at `/data`.

## Environment variables

Copy [.env.example](.env.example). On Railway, set:

| Variable | Purpose |
|----------|---------|
| `MCP_TOKEN` | Secret Claude sends as `Authorization: Bearer …` |
| `AUTH_SETUP_SECRET` | Query param for one-time `/auth?secret=…` |
| `X_CLIENT_ID` / `X_CLIENT_SECRET` | From the X developer portal |
| `PUBLIC_URL` | `https://<your-host>` (no trailing slash) |
| `SQLITE_PATH` | Default `/data/x-mcp.sqlite` on Railway |

Optional: `PORT`, `X_MAX_CHARS` (default 280), `SCHEDULER_POLL_MS` (default 15000), `SCHEDULED_MISSED_AFTER_MS` (default 2h).

## Deploy to Railway

```bash
npm install
npm run build
railway up
```

Or connect the GitHub repo in the Railway dashboard. Attach a volume at `/data` before going live.

Generate secrets:

```bash
openssl rand -hex 32   # MCP_TOKEN
openssl rand -hex 32   # AUTH_SETUP_SECRET
```

## Connect X (once)

After deploy:

```
https://<your-host>/auth?secret=<AUTH_SETUP_SECRET>
```

Approve the app on X. When tokens are stored, `/auth` is disabled.

## Add to Claude

1. Connectors → **Add custom connector**
2. URL: `https://<your-host>/mcp`
3. **API key** → header `Authorization` → value `Bearer <MCP_TOKEN>` (include the word `Bearer` and a space)
4. Enable the connector in chat

## MCP tools

| Tool | What it does |
|------|----------------|
| `draft_in_my_voice` (prompt) | Context for Claude to draft from guide + examples |
| `get_voice_guide` / `update_voice_guide` | Read or replace [voice/guide.md](voice/guide.md) |
| `sync_voice_examples` | Pull your recent original posts from X |
| `save_draft`, `list_drafts`, `update_draft`, `delete_draft` | Draft queue |
| `post_now` | Publish now (`confirm: true` required) |
| `post_draft` | Publish a saved draft (`confirm: true`) |
| `schedule_post`, `schedule_draft`, `list_scheduled`, `reschedule_post`, `cancel_scheduled` | Scheduling |

Resources: `voice://guide`, `voice://examples`

Scheduled posts more than two hours late are marked `missed` and not sent.

## Local development

```bash
cp .env.example .env
# fill values; use SQLITE_PATH=./data/x-mcp.sqlite locally
mkdir -p data
npm run dev
```

Health check: `GET /health`

## Tests

```bash
npm test
```

## Security notes

- Keep `MCP_TOKEN` and X credentials only in Railway/env, not in git.
- Run **one** Railway replica (SQLite is not shared across instances).
- `post_now` and `post_draft` require explicit `confirm: true` after you approve the exact text in chat.