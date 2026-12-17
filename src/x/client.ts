import { config } from "../config.js";
import {
  getOAuthTokens,
  saveOAuthTokens,
  type OAuthTokens,
} from "../store.js";

const X_API = "https://api.x.com/2";

type TokenResponse = {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope?: string;
  token_type?: string;
};

type MeResponse = {
  data?: { id: string; username?: string; name?: string };
};

type TweetsResponse = {
  data?: { id: string; text: string; created_at?: string }[];
  meta?: { next_token?: string };
};

function basicAuthHeader(): string {
  const creds = Buffer.from(`${config.xClientId}:${config.xClientSecret}`).toString("base64");
  return `Basic ${creds}`;
}

async function refreshAccessToken(refreshToken: string): Promise<OAuthTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: config.xClientId,
  });

  const res = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: basicAuthHeader(),
    },
    body,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token refresh failed (${res.status}): ${text}`);
  }

  const json = (await res.json()) as TokenResponse;
  const expiresAt = new Date(Date.now() + json.expires_in * 1000).toISOString();
  const tokens: OAuthTokens = {
    access_token: json.access_token,
    refresh_token: json.refresh_token ?? refreshToken,
    expires_at: expiresAt,
    scope: json.scope ?? null,
  };
  saveOAuthTokens(tokens);
  return tokens;
}

// X refresh tokens are single-use: two concurrent refreshes (e.g. scheduler + a tool call)
// would invalidate each other and disconnect the account. Share one in-flight refresh.
let refreshInFlight: Promise<OAuthTokens> | null = null;

export async function getValidAccessToken(): Promise<string> {
  const stored = getOAuthTokens();
  if (!stored) {
    throw new Error("X not connected. Visit /auth?secret=... once to link your account.");
  }
  const expiresMs = Date.parse(stored.expires_at);
  const bufferMs = 60_000;
  if (Date.now() + bufferMs >= expiresMs) {
    refreshInFlight ??= refreshAccessToken(stored.refresh_token).finally(() => {
      refreshInFlight = null;
    });
    const refreshed = await refreshInFlight;
    return refreshed.access_token;
  }
  return stored.access_token;
}

async function xFetch(path: string, init?: RequestInit): Promise<Response> {
  const token = await getValidAccessToken();
  return fetch(`${X_API}${path}`, {
    ...init,
    headers: {
      ...init?.headers,
      Authorization: `Bearer ${token}`,
    },
  });
}

export async function createPost(text: string): Promise<{ id: string; url: string }> {
  const res = await xFetch("/tweets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`X create post failed (${res.status}): ${body}`);
  }

  const json = (await res.json()) as { data?: { id: string } };
  const id = json.data?.id;
  if (!id) {
    throw new Error("X create post returned no id");
  }
  return { id, url: `https://x.com/i/status/${id}` };
}

export async function getAuthenticatedUser(): Promise<{ id: string; username?: string }> {
  const res = await xFetch("/users/me?user.fields=username");
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`X users/me failed (${res.status}): ${body}`);
  }
  const json = (await res.json()) as MeResponse;
  if (!json.data?.id) {
    throw new Error("X users/me returned no user id");
  }
  return { id: json.data.id, username: json.data.username };
}

export async function fetchOriginalPosts(
  userId: string,
  maxPosts = 50
): Promise<{ x_post_id: string; text: string; posted_at: string | null }[]> {
  const collected: { x_post_id: string; text: string; posted_at: string | null }[] = [];
  let paginationToken: string | undefined;

  while (collected.length < maxPosts) {
    const params = new URLSearchParams({
      max_results: "100",
      exclude: "replies,retweets",
      "tweet.fields": "created_at",
    });
    if (paginationToken) {
      params.set("pagination_token", paginationToken);
    }

    const res = await xFetch(`/users/${userId}/tweets?${params}`);
    if (!res.ok) {
      const body = await res.text();
      throw new Error(`X user tweets failed (${res.status}): ${body}`);
    }

    const json = (await res.json()) as TweetsResponse;
    for (const tweet of json.data ?? []) {
      if (collected.length >= maxPosts) break;
      collected.push({
        x_post_id: tweet.id,
        text: tweet.text,
        posted_at: tweet.created_at ?? null,
      });
    }

    paginationToken = json.meta?.next_token;
    if (!paginationToken || !json.data?.length) break;
  }

  return collected;
}