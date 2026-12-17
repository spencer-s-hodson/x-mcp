import crypto from "node:crypto";
import type { Express, Request, Response } from "express";
import { config } from "../config.js";
import { timingSafeEqualString } from "../auth.js";
import {
  consumePkceState,
  hasOAuthTokens,
  saveOAuthTokens,
  savePkceState,
} from "../store.js";

function basicAuthHeader(): string {
  const creds = Buffer.from(`${config.xClientId}:${config.xClientSecret}`).toString("base64");
  return `Basic ${creds}`;
}

function generatePkce(): { verifier: string; challenge: string } {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto
    .createHash("sha256")
    .update(verifier)
    .digest("base64url");
  return { verifier, challenge };
}

function checkSetupSecret(req: Request, res: Response): boolean {
  const secret = req.query.secret;
  if (typeof secret !== "string" || !config.authSetupSecret) {
    res.status(403).send("Forbidden");
    return false;
  }
  if (!timingSafeEqualString(secret, config.authSetupSecret)) {
    res.status(403).send("Forbidden");
    return false;
  }
  return true;
}

export function registerOAuthRoutes(app: Express): void {
  app.get("/auth", (req, res) => {
    // With a valid secret, allow reconnecting (e.g. after a revoked/expired refresh token).
    if (hasOAuthTokens() && typeof req.query.secret !== "string") {
      res.status(200).send("X is already connected. Pass ?secret=... to reconnect.");
      return;
    }
    if (!checkSetupSecret(req, res)) return;

    if (!config.xClientId || !config.publicUrl) {
      res.status(500).send("X_CLIENT_ID and PUBLIC_URL must be set");
      return;
    }

    const { verifier, challenge } = generatePkce();
    const state = crypto.randomBytes(16).toString("hex");
    savePkceState(state, verifier);

    const redirectUri = `${config.publicUrl}/auth/callback`;
    const params = new URLSearchParams({
      response_type: "code",
      client_id: config.xClientId,
      redirect_uri: redirectUri,
      scope: config.xScopes.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    res.redirect(`https://twitter.com/i/oauth2/authorize?${params}`);
  });

  app.get("/auth/callback", async (req, res) => {
    // Gated by the single-use PKCE state, which only /auth (secret-protected) can mint.
    const code = req.query.code;
    const state = req.query.state;
    const error = req.query.error;

    if (typeof error === "string") {
      res.status(400).send(`OAuth error: ${error}`);
      return;
    }
    if (typeof code !== "string" || typeof state !== "string") {
      res.status(400).send("Missing code or state");
      return;
    }

    const verifier = consumePkceState(state);
    if (!verifier) {
      res.status(400).send("Invalid or expired OAuth state");
      return;
    }

    const redirectUri = `${config.publicUrl}/auth/callback`;
    const body = new URLSearchParams({
      code,
      grant_type: "authorization_code",
      client_id: config.xClientId,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    });

    try {
      const tokenRes = await fetch("https://api.x.com/2/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicAuthHeader(),
        },
        body,
      });

      if (!tokenRes.ok) {
        const text = await tokenRes.text();
        res.status(502).send(`Token exchange failed: ${text}`);
        return;
      }

      const json = (await tokenRes.json()) as {
        access_token: string;
        refresh_token: string;
        expires_in: number;
        scope?: string;
      };

      const expiresAt = new Date(Date.now() + json.expires_in * 1000).toISOString();
      saveOAuthTokens({
        access_token: json.access_token,
        refresh_token: json.refresh_token,
        expires_at: expiresAt,
        scope: json.scope ?? null,
      });

      res.status(200).send("X connected successfully. You can close this tab.");
    } catch (err) {
      res.status(500).send(`OAuth callback error: ${String(err)}`);
    }
  });
}