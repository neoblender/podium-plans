import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";

export interface PlansUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: "admin" | "plan_author" | "approver" | "read_only";
  functionalTitle: string;
  organization: string;
  active: boolean;
  allowedStudyIds: string[] | null;
}

const SESSION_COOKIE = "ppm_session";
const SESSION_DAYS = 14;
let _ready = false;

export async function ensurePlansTables(): Promise<void> {
  if (_ready) return;
  const db = getDatabase();
  await db.sql`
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
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS plan_studies (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      sponsor TEXT NOT NULL DEFAULT '',
      payload JSONB NOT NULL,
      updated_by TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db.sql`
    CREATE TABLE IF NOT EXISTS custom_plan_templates (
      id TEXT PRIMARY KEY,
      sponsor TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Custom Plan',
      etmf_artifact TEXT DEFAULT '',
      payload JSONB NOT NULL,
      uploaded_by TEXT DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await db.sql`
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
    )
  `;
  _ready = true;
}

export function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders },
  });
}

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const key = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `scrypt$${salt}$${key}`;
}

export function verifyPassword(pw: string, stored: string): boolean {
  const parts = (stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const derived = crypto.scryptSync(pw, parts[1], 64);
  const expected = Buffer.from(parts[2], "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(t: string): string {
  return crypto.createHash("sha256").update(t).digest("hex");
}

export function parseAllowedIds(role: string, raw: unknown): string[] | null {
  if (role === "admin" || raw == null) return null;
  if (Array.isArray(raw)) return raw.map(String);
  if (typeof raw === "string") {
    try {
      const p = JSON.parse(raw);
      return Array.isArray(p) ? p.map(String) : null;
    } catch { return null; }
  }
  return null;
}

export function canAccessPlanStudy(user: PlansUser, studyId: string, studySponsor: string, studyCode = ""): boolean {
  if (user.role === "admin") return true;
  if (Array.isArray(user.allowedStudyIds) && user.allowedStudyIds.length > 0) {
    const up = user.allowedStudyIds.map((s) => s.toUpperCase());
    if (up.includes(studyId.toUpperCase()) || (studyCode && up.includes(studyCode.toUpperCase()))) return true;
    return false;
  }
  if (user.organization && studySponsor && user.organization.toLowerCase() !== "cadence clinical") {
    return user.organization.toLowerCase() === studySponsor.toLowerCase();
  }
  return true;
}

export function buildCookie(token: string, req: Request): string {
  const isSecure = req.url.startsWith("https://");
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${isSecure ? "; Secure" : ""}`;
}

export function buildClearCookie(req: Request): string {
  const isSecure = req.url.startsWith("https://");
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isSecure ? "; Secure" : ""}`;
}

export async function createSession(userId: string): Promise<string> {
  const db = getDatabase();
  const raw = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  await db.sql`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (${hashToken(raw)}, ${userId}, ${expires})`;
  return raw;
}

export async function getCurrentUser(req: Request): Promise<PlansUser | null> {
  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.split(";").map((s) => s.trim()).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  if (!match) return null;
  const raw = decodeURIComponent(match.slice(SESSION_COOKIE.length + 1));
  if (!raw) return null;

  const db = getDatabase();
  const rows = await db.sql`
    SELECT u.id, u.email, u.first_name, u.last_name, u.role, u.functional_title, u.organization, u.active, u.allowed_study_ids
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${hashToken(raw)}
      AND s.expires_at > NOW()
      AND u.active = TRUE
    LIMIT 1
  `;
  if (!rows || rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  const role = String(r.role || "plan_author") as PlansUser["role"];
  return {
    id: String(r.id),
    email: String(r.email),
    firstName: String(r.first_name),
    lastName: String(r.last_name),
    role,
    functionalTitle: String(r.functional_title || ""),
    organization: String(r.organization || ""),
    active: true,
    allowedStudyIds: parseAllowedIds(role, r.allowed_study_ids),
  };
}

export function verifySuiteSsoToken(rawToken: string): Record<string, unknown> | null {
  const parts = (rawToken || "").split(".");
  if (parts.length !== 2) return null;
  const [bodyB64, sig] = parts;
  const secret = (Netlify.env.get("CADENCE_SSO_SECRET") || "").trim() || "cadence-clinical-suite-sso-key-2026";
  const expectedSig = crypto.createHmac("sha256", secret).update(bodyB64).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(bodyB64, "base64url").toString("utf8")) as Record<string, unknown>;
    if (Number(payload.exp || 0) < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}
