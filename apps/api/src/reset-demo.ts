/** Clears demonstration activity (attempts, sessions, drafts) but keeps licensed institutions. */
import { config } from "./config.js";
import { createDb } from "./db.js";

if (process.env.NODE_ENV === "production") throw new Error("Refusing to reset a production database.");
const db = createDb(config.databaseUrl);
await db.query("TRUNCATE attempts, assignments, sessions, oidc_states, authored_cases, audit_log, courses, users CASCADE");
console.log("Demonstration activity cleared.");
await db.end();
