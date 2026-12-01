# SmartCase

Licensed, evidence grounded micro cases on AI in business, delivered inside the university's own learning management system through LTI 1.3.

## What it does

| Area | Implemented |
| --- | --- |
| Formats | AI audit, decision sprint, evidence triage, twin region comparison |
| Cases | AUD-LOG-MYS-01, ESC-FIN-NGA-02, TRI-HRM-POL-03, TWN-HLT-UK-UAE-04 (from the verified review of 1 December 2026) |
| Access | LTI 1.3 launch (OIDC login, RS256 id_token, nonce and single use state), Deep Linking, role mapping, tenant licence checks |
| Assessment | Server side scoring from versioned rules; answer keys never sent to learners; attempt limits; lecturer marking with feedback release policy; audit log of every score change |
| Records | Opaque attempt references; signed receipts (JWS) with a public verification page; CSV export |
| Authoring | Faculty draft cases in the CaseEnvelope format with live validation and learner preview; submission to an editorial board that approves into the licensed catalogue |
| Privacy | Only the LMS's pseudonymous subject identifier is stored; no names, emails or device data |
| Evidence | Every figure labelled as published observation, derived calculation, scenario assumption or simulation output; snapshot tool for World Bank indicators |

## Run it locally

Requirements: Node 22, pnpm 10, PostgreSQL 16.

```bash
cp .env.example .env            # adjust DATABASE_URL if needed
pnpm install
pnpm --filter @smartcase/web build
pnpm db:seed                    # applies migrations
export EDITOR_TOKEN=a-long-random-editor-token DEMO_LMS=1
pnpm --filter @smartcase/api start       # http://localhost:3000
```

Open http://localhost:3000, which redirects to the built in demonstration LMS at `/lms/`. It performs genuine LTI 1.3 launches as two learners and an instructor, and lets the instructor add activities by Deep Linking. The editorial board is at `/app/#/editor` (sign in with `EDITOR_TOKEN`); receipts are verified at `/verify`. Leave `DEMO_LMS` unset in any installation that serves real institutions.

`pnpm --filter @smartcase/api demo:reset` clears demonstration activity.

With Docker: `EDITOR_TOKEN=... docker compose up --build`.

## Pilot deployment: Netlify and Supabase

The pilot runs as a static application on Netlify's CDN (`/app`) with one Netlify Function (`netlify/functions/api.mts`) serving the API, the LTI endpoints and the demonstration LMS; `netlify.toml` holds the build and routing. The database is a dedicated `smartcase` schema in a London (eu-west-2) Supabase project, reached by its own `smartcase_app` role whose search path is fixed to that schema, so SmartCase shares nothing with other data in the project. Migrations are applied ahead of deployment; the function never alters the schema.

Environment variables on the Netlify site:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Supabase transaction pooler string (port 6543) for user `smartcase_app.<project ref>` |
| `TOOL_PRIVATE_JWK`, `MOCK_LMS_PRIVATE_JWK` | RS256 private JWKs (JSON or base64 JSON); generate once and keep stable |
| `EDITOR_TOKEN` | long random string for the editorial board |
| `DEMO_LMS` | `1` for the pilot |
| `PUBLIC_BASE_URL` | optional; defaults to Netlify's site URL |

`DATABASE_SSL=1`, `DB_POOL_MAX=1` and `NODE_ENV=production` are set in `netlify.toml`.

## Tests

```bash
pnpm --filter @smartcase/core test   # schema, scoring, exhaustive sprint paths, key leakage
pnpm --filter @smartcase/api test    # real PostgreSQL + signed LTI launches (needs the smartcase_test database)
pnpm -r typecheck
```

The API suite covers nonce mismatch, state replay, unregistered platforms, expired licences, learner and instructor role separation, tenant and course isolation, attempt limits, receipt tampering, deep linking and the authoring workflow.

## Registering a real institution

1. In Moodle (Site administration, Plugins, External tool, Manage tools), add a tool with LTI 1.3, tool URL `https://<host>/lti/launch`, initiate login URL `https://<host>/lti/login`, redirection URI `https://<host>/lti/launch`, public keyset URL `https://<host>/.well-known/jwks.json`, Deep Linking enabled, and the custom parameter support left on. Canvas and Blackboard use the same four URLs.
2. Insert a row in `tenants` (licence tier and dates) and in `lti_platforms` with the platform issuer, client id, deployment id, authorisation endpoint and keyset URL shown by the LMS.
3. Lecturers add activities through "Add a SmartCase activity"; learners open them from the course page.

## Layout

```
content/cases/          CaseEnvelope YAML, one file per case
packages/core/          Zod schema, scoring for all formats, learner bundle stripping
apps/api/               Fastify service: LTI, sessions, attempts, receipts, authoring, editorial, demonstration LMS (DEMO_LMS=1)
apps/api/migrations/    PostgreSQL schema
apps/web/               Svelte 5 single page app (learner, instructor, author, editor, verify)
netlify/functions/      Netlify Function entry point for the pilot
tools/evidence/         Evidence snapshot tool (standard library Python)
```

## Production notes

Host the API and PostgreSQL in a UK or EU region behind HTTPS, set `PUBLIC_BASE_URL`, `DATABASE_URL`, `EDITOR_TOKEN` and `NODE_ENV=production`, and keep the signing key out of the image (mount `KEYS_DIR` from a secret store, or replace `keys.ts` with a KMS signer). In production only cases with `editorial_status: verified` are served.
