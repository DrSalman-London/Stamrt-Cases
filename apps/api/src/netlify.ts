// Netlify Function handler wrapping the SmartCase Fastify service. Every dynamic
// path (/api, /lti, /.well-known, /lms) is rewritten to it by netlify.toml; the
// Svelte application under /app is served directly by the CDN.
import awsLambdaFastify from "@fastify/aws-lambda";
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createDb } from "./db.js";
import { loadToolKeys } from "./keys.js";

if (!process.env.TOOL_PRIVATE_JWK) {
  throw new Error("TOOL_PRIVATE_JWK must be set: a serverless tool cannot keep its signing key on disk.");
}

const db = createDb(config.databaseUrl);
const keys = await loadToolKeys(config.keysDir);
const app = await buildApp(db, keys);
const proxy = awsLambdaFastify(app, { decorateRequest: false });
await app.ready();

// Rewrites may present either the public path or the function path; Fastify
// routes are defined on the public path, so normalise before dispatching.
const PREFIX = "/.netlify/functions/api";
export const handler = (event: any, context: any) => {
  if (typeof event.path === "string" && event.path.startsWith(PREFIX)) {
    event.path = event.path.slice(PREFIX.length) || "/";
  }
  return proxy(event, context);
};
