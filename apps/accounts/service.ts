import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import type { DatabaseSync } from "node:sqlite";
import { css } from "./dashboard";
import { routes, type Provider } from "./routes";
export { hash, random, type Provider } from "./routes";

export function accountServer(db: DatabaseSync, publicOrigin?: string, provider?: Provider) {
  if (publicOrigin && (!provider || !/^https:\/\/[a-z0-9.-]+$/.test(publicOrigin))) throw Error("Configure HTTPS and a provider");
  const styles = readFileSync("apps/desktop/renderer/tokens.css", "utf8") + css;
  const mark = readFileSync("build/brand-mark.svg", "utf8");
  let handler: ReturnType<typeof routes>;
  const server = createServer({requestTimeout: 15000, headersTimeout: 10000}, async (req, res) => {
    try {
      const addr = server.address();
      if (!addr || typeof addr === "string") return res.end();
      const origin = publicOrigin || "http://127.0.0.1:" + addr.port;
      if (req.headers.host !== new URL(origin).host || !req.url?.startsWith("/")) return res.writeHead(400).end();
      handler ??= routes((query, ...params) => db.prepare(query).all(...params),
        {origin, provider, preview: !publicOrigin, styles, mark});
      const headers = new Headers();
      for (const key of ["cookie", "origin", "authorization"]) {
        if (req.headers[key]) headers.set(key, String(req.headers[key]));
      }
      const request = new Request(origin + req.url, {
        method: req.method, headers,
        ...(req.method === "POST" ? {body: Readable.toWeb(req) as ReadableStream, duplex: "half"} : {}),
      });
      const reply = await handler(request, req.socket.remoteAddress || "local");
      reply.headers.forEach((value, key) => res.setHeader(key, value));
      res.writeHead(reply.status);
      res.end(await reply.text());
    } catch {
      res.writeHead(400).end();
    }
  });
  return server;
}
