import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/** Repository root: works from source (tsx), from a container, and inside a bundled Netlify Function. */
function findRoot(): string {
  const candidates = [
    process.env.SMARTCASE_ROOT,
    import.meta.dirname ? join(import.meta.dirname, "../../..") : undefined,
    process.env.LAMBDA_TASK_ROOT,
    process.cwd(),
  ].filter(Boolean) as string[];
  return resolve(candidates.find((c) => existsSync(join(c, "content/cases"))) ?? process.cwd());
}
const root = findRoot();

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? "postgres://smartcase:smartcase@localhost:5432/smartcase",
  databaseSsl: process.env.DATABASE_SSL === "1",
  dbPoolMax: Number(process.env.DB_POOL_MAX ?? 10),
  publicBaseUrl: (process.env.PUBLIC_BASE_URL ?? process.env.URL ?? "http://localhost:3000").replace(/\/$/, ""),
  casesDir: process.env.CASES_DIR ?? join(root, "content/cases"),
  migrationsDir: join(root, "apps/api/migrations"),
  webDist: process.env.WEB_DIST ?? join(root, "apps/web/dist"),
  keysDir: process.env.KEYS_DIR ?? join(root, ".keys"),
  demoLms: process.env.DEMO_LMS === "1",
  sessionHours: 8,
  oidcStateMinutes: 10,
};
