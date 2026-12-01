/**
 * Prepares a database for local use. The built in demonstration LMS (DEMO_LMS=1)
 * registers "Demonstration University" itself on first start, so seeding only
 * needs to apply migrations. Real institutions are registered with a row in
 * tenants and lti_platforms, using the issuer, client id, deployment ids and
 * endpoints from their Moodle, Canvas or Blackboard tool registration.
 */
import { config } from "./config.js";
import { createDb, migrate } from "./db.js";

const db = createDb(config.databaseUrl);
const applied = await migrate(db);
console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
console.log("Start the API with DEMO_LMS=1 to register the demonstration institution and open /lms/.");
await db.end();
