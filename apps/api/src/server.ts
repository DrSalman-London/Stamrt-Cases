import { buildApp } from "./app.js";
import { config } from "./config.js";
import { createDb, migrate } from "./db.js";
import { loadToolKeys } from "./keys.js";

const db = createDb(config.databaseUrl);
await migrate(db);
const keys = await loadToolKeys(config.keysDir);
const app = await buildApp(db, keys);
await app.listen({ port: config.port, host: "0.0.0.0" });
