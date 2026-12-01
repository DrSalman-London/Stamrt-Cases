-- Activities of the built in demonstration LMS (pilot only; enabled with DEMO_LMS=1).
CREATE TABLE demo_lms_links (
  id          text PRIMARY KEY,
  title       text NOT NULL,
  case_id     text NOT NULL,
  position    serial,
  created_at  timestamptz NOT NULL DEFAULT now()
);
