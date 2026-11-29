import type { IncomingMessage, ServerResponse } from "node:http";
import { ApiError, dispatch } from "../server/service.js";

export default async function handler(
  req: IncomingMessage & { body?: Record<string, unknown> },
  res: ServerResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") {
    res.writeHead(405, { Allow: "POST" });
    res.end();
    return;
  }
  try {
    let body = req.body;
    if (!body) {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (Buffer.byteLength(raw) > 2_000_000)
          throw new ApiError(413, "Request is too large.");
      }
      try {
        body = JSON.parse(raw);
      } catch {
        throw new ApiError(400, "Invalid request.");
      }
    }
    if (
      !body ||
      typeof body !== "object" ||
      Buffer.byteLength(JSON.stringify(body)) > 2_000_000
    )
      throw new ApiError(400, "Invalid request.");
    const token = req.headers.authorization?.replace(/^Bearer /i, "") || "";
    const ip = String(
      req.headers["x-vercel-forwarded-for"] ||
        req.socket.remoteAddress ||
        "local",
    ).split(",")[0];
    const result = await dispatch(body, token, ip);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(result));
  } catch (e) {
    const known = e instanceof ApiError;
    if (!known)
      console.error(
        "Sky API error:",
        (e as { code?: string }).code || (e as Error).name,
      );
    res.writeHead(known ? e.status : 503, {
      "Content-Type": "application/json",
    });
    res.end(
      JSON.stringify({
        error: known
          ? e.message
          : "The secure game service is unavailable. Check the server configuration or try again shortly.",
      }),
    );
  }
}
