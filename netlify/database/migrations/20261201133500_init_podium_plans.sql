-- Podium Plans & Manuals — Cloud Postgres & 21 CFR Part 11-Ready Signature Audit Trail

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'plan_author',
  functional_title TEXT DEFAULT '',
  organization TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  allowed_study_ids JSONB DEFAULT NULL,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS plan_studies (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  sponsor TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL,
  updated_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS custom_plan_templates (
  id TEXT PRIMARY KEY,
  sponsor TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Custom Plan',
  etmf_artifact TEXT DEFAULT '',
  payload JSONB NOT NULL,
  uploaded_by TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-Only 21 CFR Part 11 (§11.10(e), §11.50, §11.70, §11.200) Signature Manifest & Audit Log
CREATE TABLE IF NOT EXISTS part11_signature_audit_log (
  id TEXT PRIMARY KEY,
  study_id TEXT NOT NULL,
  study_code TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  plan_title TEXT NOT NULL,
  plan_version TEXT NOT NULL,
  doc_sha256 TEXT NOT NULL,
  signer_user_id TEXT NOT NULL,
  signer_printed_name TEXT NOT NULL,
  signer_email TEXT NOT NULL,
  signer_role TEXT NOT NULL,
  signature_meaning TEXT NOT NULL,
  auth_method TEXT NOT NULL DEFAULT 'Password Re-Authentication (21 CFR 11.200)',
  signed_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
