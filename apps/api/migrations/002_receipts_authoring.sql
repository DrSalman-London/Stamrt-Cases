-- Signed receipts and faculty authoring with editorial approval.

ALTER TABLE attempts ADD COLUMN receipt text;   -- compact JWS issued by the service

CREATE TABLE authored_cases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  author_id      uuid NOT NULL REFERENCES users(id),
  case_id        text NOT NULL,
  case_version   integer NOT NULL,
  format         text NOT NULL,
  title          text NOT NULL,
  source_yaml    text NOT NULL,
  status         text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','submitted','approved','rejected')),
  review_note    text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  UNIQUE (case_id, case_version)
);
