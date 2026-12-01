// Netlify Function support for the SmartCase Fastify service. Every dynamic
// path (/api, /lti, /.well-known, /lms) is rewritten to the function by
// netlify.toml; the Svelte application under /app is served by the CDN.
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createDb } from "./db.js";
import { loadToolKeys } from "./keys.js";

let ready: Promise<FastifyInstance> | null = null;

async function init(): Promise<FastifyInstance> {
  if (!process.env.TOOL_PRIVATE_JWK) {
    throw new Error("TOOL_PRIVATE_JWK must be set: a serverless tool cannot keep its signing key on disk.");
  }
  const db = createDb(config.databaseUrl);
  const keys = await loadToolKeys(config.keysDir);
  const app = await buildApp(db, keys);
  await app.ready();
  return app;
}

/** Builds the service once per function instance; a failed start is retried on the next request. */
export function getApp(): Promise<FastifyInstance> {
  if (!ready) ready = init().catch((e) => { ready = null; throw e; });
  return ready;
}

const PREFIX = "/.netlify/functions/api";

/** Translates a web Request into a Fastify injection and returns a web Response. */
export async function handleRequest(req: Request): Promise<Response> {
  const app = await getApp();
  const url = new URL(req.url);
  let path = url.pathname;
  if (path.startsWith(PREFIX)) path = path.slice(PREFIX.length) || "/";
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const res = await app.inject({
    method: req.method as any,
    url: path + url.search,
    headers: Object.fromEntries(req.headers),
    payload: hasBody ? Buffer.from(await req.arrayBuffer()) : undefined,
  });
  const headers = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined || k === "content-length" || k === "transfer-encoding" || k === "connection") continue;
    for (const item of Array.isArray(v) ? v : [v]) headers.append(k, String(item));
  }
  const empty = req.method === "HEAD" || res.statusCode === 204 || res.statusCode === 304;
  return new Response(empty ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers });
}
