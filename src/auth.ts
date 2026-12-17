import { timingSafeEqual } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { requireMcpToken } from "./config.js";

function normalizeBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1] : header.trim();
}

export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function mcpAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  let expected: string;
  try {
    expected = requireMcpToken();
  } catch {
    res.status(500).json({ error: "Server misconfigured: MCP_TOKEN not set" });
    return;
  }
  const provided = normalizeBearer(req.headers.authorization);
  if (!provided || !timingSafeEqualString(provided, expected)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}