-- SmartCase schema v1. Data minimised: no names, emails or device data are stored.
-- Every learner facing row is scoped to a tenant (a licensed institution).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE tenants (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  licence_tier    text NOT NULL CHECK (licence_tier IN ('evaluation','module','department','institution')),
  licence_starts  date NOT NULL,
  licence_ends    date NOT NULL,
  max_learners    integer,                -- null = unlimited
  status          text NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- One LMS registration (LTI 1.3 platform) per tenant; a tenant may have several.
CREATE TABLE lti_platforms (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  issuer          text NOT NULL,
  client_id       text NOT NULL,
  deployment_ids  text[] NOT NULL,
  auth_login_url  text NOT NULL,
  jwks_url        text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer, client_id)
);

CREATE TABLE courses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  platform_id     uuid NOT NULL REFERENCES lti_platforms(id),
  lti_context_id  text NOT NULL,
  title           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_id, lti_context_id)
);

-- Pseudonymous: only the platform's opaque subject identifier is held.
CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  platform_id     uuid NOT NULL REFERENCES lti_platforms(id),
  lti_sub         text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (platform_id, lti_sub)
);

-- A placement of a case in a course, created by deep linking or by an instructor.
CREATE TABLE assignments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         uuid NOT NULL REFERENCES tenants(id),
  course_id         uuid NOT NULL REFERENCES courses(id),
  resource_link_id  text NOT NULL,
  case_id           text NOT NULL,
  case_version      integer NOT NULL,
  attempt_limit     integer NOT NULL DEFAULT 1,
  created_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (course_id, resource_link_id)
);

CREATE TABLE attempts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference        text NOT NULL UNIQUE,     -- opaque, shown to learner, verified by instructor
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  assignment_id    uuid NOT NULL REFERENCES assignments(id),
  user_id          uuid NOT NULL REFERENCES users(id),
  case_id          text NOT NULL,
  case_version     integer NOT NULL,
  scoring_version  text NOT NULL,
  submission       jsonb NOT NULL,           -- accepted choices as submitted
  result           jsonb NOT NULL,           -- server computed scoring detail
  auto_score       numeric NOT NULL,
  auto_max         numeric NOT NULL,
  manual_score     numeric,
  manual_max       numeric NOT NULL,
  manual_feedback  text,
  status           text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','marked')),
  submitted_at     timestamptz NOT NULL DEFAULT now(),
  marked_at        timestamptz
);
CREATE INDEX attempts_assignment_idx ON attempts (assignment_id);
CREATE INDEX attempts_user_idx ON attempts (user_id);

-- Every score change and administrative action is recorded.
CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  tenant_id   uuid REFERENCES tenants(id),
  actor_id    uuid REFERENCES users(id),
  action      text NOT NULL,
  target      text,
  detail      jsonb,
  at          timestamptz NOT NULL DEFAULT now()
);

-- OIDC login state, single use, short lived (replay protection).
CREATE TABLE oidc_states (
  state        text PRIMARY KEY,
  nonce        text NOT NULL UNIQUE,
  platform_id  uuid NOT NULL REFERENCES lti_platforms(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  used_at      timestamptz
);

CREATE TABLE sessions (
  id                 text PRIMARY KEY,
  tenant_id          uuid NOT NULL REFERENCES tenants(id),
  user_id            uuid NOT NULL REFERENCES users(id),
  course_id          uuid NOT NULL REFERENCES courses(id),
  platform_id        uuid NOT NULL REFERENCES lti_platforms(id),
  role               text NOT NULL CHECK (role IN ('learner','instructor')),
  resource_link_id   text,
  deep_link          jsonb,                 -- present for deep linking launches
  created_at         timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL
);

CREATE TABLE schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
