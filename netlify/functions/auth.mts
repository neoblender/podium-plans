import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";
import {
  buildClearCookie,
  buildCookie,
  createSession,
  ensurePlansTables,
  getCurrentUser,
  hashPassword,
  jsonResponse,
  parseAllowedIds,
  verifyPassword,
  verifySuiteSsoToken,
} from "./_lib/auth.mts";

function getLoginCors(req: Request): Record<string, string> {
  const origin = (req.headers.get("origin") || "").trim();
  if (!origin) return {};
  const ok =
    origin === "https://cadenceclinical.com" ||
    origin === "https://www.cadenceclinical.com" ||
    origin === "https://cadence-clinical.netlify.app" ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  if (!ok) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Vary": "Origin",
  };
}

function signPeerSsoToken(opts: {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  organization: string;
  isAdmin: boolean;
  isReadOnly?: boolean;
  studyCodes?: string[] | null;
}): string {
  const secret = (Netlify.env.get("CADENCE_SSO_SECRET") || "").trim() || "cadence-clinical-suite-sso-key-2026";
  const payload = {
    sub: opts.id,
    email: opts.email,
    firstName: opts.firstName,
    lastName: opts.lastName,
    organization: opts.organization || "Cadence Clinical",
    suiteRole: opts.isAdmin ? "super_admin" : (opts.isReadOnly ? "viewer" : "member"),
    modules: { source: true, protocol: true, compliance: true, manuals: true, select: true, activate: true, tmf: true },
    studyCodes: opts.isAdmin ? null : (opts.studyCodes && opts.studyCodes.length > 0 ? opts.studyCodes : null),
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 43200,
    nonce: crypto.randomBytes(8).toString("hex"),
  };
  const bodyB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(bodyB64).digest("base64url");
  return `${bodyB64}.${sig}`;
}

async function verifyViaCadenceAdminLogin(email: string, password: string): Promise<{
  email: string;
  firstName: string;
  lastName: string;
  organization: string;
  suiteRole: string;
  studyCodes: string[] | null;
} | null> {
  try {
    const resp = await fetch("https://cadenceclinical-admin.netlify.app/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as Record<string, unknown>;
    const u = (data.user || {}) as Record<string, unknown>;
    const suiteRole = String(u.suiteRole || "member");
    const mods = (u.modules || {}) as Record<string, unknown>;
    if (suiteRole !== "super_admin" && mods.manuals === false) return null;

    let studyCodes: string[] | null = null;
    const launchUrls = (data.launchUrls || {}) as Record<string, string>;
    if (launchUrls.manuals && suiteRole !== "super_admin") {
      try {
        const sso = new URL(launchUrls.manuals).searchParams.get("sso") || "";
        const claims = verifySuiteSsoToken(sso);
        if (claims && Array.isArray(claims.studyCodes)) {
          studyCodes = (claims.studyCodes as unknown[]).map((c) => String(c || "").trim()).filter(Boolean);
        }
      } catch { /* ignore */ }
    }
    return {
      email: String(u.email || email).trim().toLowerCase(),
      firstName: String(u.firstName || "User"),
      lastName: String(u.lastName || ""),
      organization: String(u.companyName || "Cadence Clinical"),
      suiteRole,
      studyCodes,
    };
  } catch {
    return null;
  }
}

export default async (req: Request, _context: Context) => {
  const url = new URL(req.url);
  const path = url.pathname;
  const cors = path === "/api/auth/login" ? getLoginCors(req) : {};

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  try {
    await ensurePlansTables();
    const db = getDatabase();

    if (path === "/api/auth/me" && req.method === "GET") {
      const cntRows = await db.sql`SELECT COUNT(*)::int AS cnt FROM users`;
      const total = Number((cntRows[0] as Record<string, unknown>)?.cnt || 0);
      const user = total > 0 ? await getCurrentUser(req) : null;
      const peerSsoToken = user
        ? signPeerSsoToken({
            id: user.id,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            organization: user.organization,
            isAdmin: user.role === "admin",
            isReadOnly: user.role === "read_only",
            studyCodes: user.allowedStudyIds,
          })
        : "";
      return jsonResponse({
        user,
        peerSsoToken,
        needsSetup: total === 0,
        envStatus: {
          aiConfigured: Boolean(Netlify.env.get("ANTHROPIC_API_KEY") || Netlify.env.get("ANTHROPIC_BASE_URL")),
        },
      });
    }

    if (path === "/api/auth/setup" && req.method === "POST") {
      const cntRows = await db.sql`SELECT COUNT(*)::int AS cnt FROM users`;
      if (Number((cntRows[0] as Record<string, unknown>)?.cnt || 0) > 0) {
        return jsonResponse({ error: "Admin already configured. Please sign in." }, 403);
      }
      const b = (await req.json()) as Record<string, string>;
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const firstName = String(b.firstName || "").trim();
      const lastName = String(b.lastName || "").trim();
      const functionalTitle = String(b.functionalTitle || "VP Clinical Operations").trim();
      const organization = String(b.organization || "Cadence Clinical").trim();
      if (!email || password.length < 8 || !firstName) {
        return jsonResponse({ error: "Valid name, email, and 8+ char password required." }, 400);
      }
      const id = "usr-" + crypto.randomUUID();
      await db.sql`
        INSERT INTO users (id, email, password_hash, first_name, last_name, role, functional_title, organization, active, allowed_study_ids, last_login_at)
        VALUES (${id}, ${email}, ${hashPassword(password)}, ${firstName}, ${lastName}, ${"admin"}, ${functionalTitle}, ${organization}, ${true}, NULL, NOW())
      `;
      const tok = await createSession(id);
      return jsonResponse(
        { user: { id, email, firstName, lastName, role: "admin", functionalTitle, organization, active: true, allowedStudyIds: null } },
        201,
        { "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/login" && req.method === "POST") {
      const b = (await req.json()) as Record<string, unknown>;
      const email = String(b.email || "").trim().toLowerCase();
      const password = String(b.password || "");
      const rows = await db.sql`SELECT * FROM users WHERE LOWER(email) = ${email} LIMIT 1`;
      let r: Record<string, unknown> | null = rows && rows.length > 0 ? (rows[0] as Record<string, unknown>) : null;
      if (r && !r.active) return jsonResponse({ error: "Account deactivated." }, 403, cors);
      if (!r || !verifyPassword(password, String(r.password_hash || ""))) {
        const fed = await verifyViaCadenceAdminLogin(email, password);
        if (!fed) return jsonResponse({ error: "Invalid email or password." }, 401, cors);
        const desiredRole = fed.suiteRole === "super_admin" ? "admin" : (fed.suiteRole === "viewer" ? "read_only" : "plan_author");
        const allowedIds = desiredRole === "admin" ? null : (fed.studyCodes && fed.studyCodes.length > 0 ? fed.studyCodes : null);
        const allowedJson = allowedIds ? JSON.stringify(allowedIds) : null;
        const pwHash = hashPassword(password);
        if (r) {
          const eid = String(r.id);
          await db.sql`UPDATE users SET password_hash = ${pwHash}, first_name = ${fed.firstName}, last_name = ${fed.lastName}, role = ${desiredRole}, organization = ${fed.organization}, allowed_study_ids = ${allowedJson}::jsonb, active = TRUE, last_login_at = NOW() WHERE id = ${eid}`;
          r = { ...r, id: eid, email: fed.email, first_name: fed.firstName, last_name: fed.lastName, role: desiredRole, organization: fed.organization, active: true, allowed_study_ids: allowedIds };
        } else {
          const nid = "usr-" + crypto.randomUUID();
          await db.sql`INSERT INTO users (id, email, password_hash, first_name, last_name, role, functional_title, organization, active, allowed_study_ids, last_login_at) VALUES (${nid}, ${fed.email}, ${pwHash}, ${fed.firstName}, ${fed.lastName}, ${desiredRole}, ${"Clinical Operations"}, ${fed.organization}, ${true}, ${allowedJson}::jsonb, NOW())`;
          r = { id: nid, email: fed.email, first_name: fed.firstName, last_name: fed.lastName, role: desiredRole, functional_title: "Clinical Operations", organization: fed.organization, active: true, allowed_study_ids: allowedIds };
        }
      }
      const id = String(r.id);
      const role = String(r.role);
      await db.sql`UPDATE users SET last_login_at = NOW() WHERE id = ${id}`;
      const tok = await createSession(id);
      const uObj = {
        id,
        email: String(r.email),
        firstName: String(r.first_name),
        lastName: String(r.last_name),
        role,
        functionalTitle: String(r.functional_title || ""),
        organization: String(r.organization || ""),
        active: true,
        allowedStudyIds: parseAllowedIds(role, r.allowed_study_ids),
      };
      return jsonResponse(
        {
          user: uObj,
          peerSsoToken: signPeerSsoToken({ id, email: uObj.email, firstName: uObj.firstName, lastName: uObj.lastName, organization: uObj.organization, isAdmin: role === "admin", isReadOnly: role === "read_only", studyCodes: uObj.allowedStudyIds }),
        },
        200,
        { ...cors, "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/sso-exchange" && req.method === "POST") {
      const b = (await req.json()) as Record<string, string>;
      const claims = verifySuiteSsoToken(String(b.ssoToken || "").trim());
      if (!claims) return jsonResponse({ error: "SSO session expired. Please sign in again." }, 401);

      const suiteRole = String(claims.suiteRole || "member");
      const mods = (claims.modules || {}) as Record<string, unknown>;
      if (suiteRole !== "super_admin" && mods.manuals === false) {
        return jsonResponse({ error: "Podium Plans & Manuals is not enabled on your account." }, 403);
      }

      const email = String(claims.email || "").trim().toLowerCase();
      const firstName = String(claims.firstName || "User");
      const lastName = String(claims.lastName || "");
      const organization = String(claims.organization || "");
      const desiredRole = suiteRole === "super_admin" ? "admin" : "plan_author";
      const claimStudyCodes = Array.isArray(claims.studyCodes)
        ? (claims.studyCodes as unknown[]).map((c) => String(c || "").trim()).filter(Boolean)
        : null;
      let allowedStudyIds: string[] | null = desiredRole === "admin" ? null : (claimStudyCodes && claimStudyCodes.length > 0 ? claimStudyCodes : null);

      const existing = await db.sql`SELECT id, role, functional_title, allowed_study_ids FROM users WHERE LOWER(email) = ${email} LIMIT 1`;
      let userId = "";
      let finalRole = desiredRole;
      let functionalTitle = "Clinical Operations";

      if (existing && existing.length > 0) {
        const er = existing[0] as Record<string, unknown>;
        userId = String(er.id);
        finalRole = suiteRole === "super_admin" ? "admin" : String(er.role || desiredRole);
        functionalTitle = String(er.functional_title || functionalTitle);
        if (finalRole === "admin") allowedStudyIds = null;
        else if (!allowedStudyIds) allowedStudyIds = parseAllowedIds(finalRole, er.allowed_study_ids);
        const allowedJson = allowedStudyIds ? JSON.stringify(allowedStudyIds) : null;
        await db.sql`UPDATE users SET role = ${finalRole}, organization = ${organization}, allowed_study_ids = ${allowedJson}::jsonb, active = TRUE, last_login_at = NOW() WHERE id = ${userId}`;
      } else {
        userId = "usr-" + crypto.randomUUID();
        const allowedJson = allowedStudyIds ? JSON.stringify(allowedStudyIds) : null;
        await db.sql`
          INSERT INTO users (id, email, password_hash, first_name, last_name, role, functional_title, organization, active, allowed_study_ids, last_login_at)
          VALUES (${userId}, ${email}, ${hashPassword(crypto.randomBytes(20).toString("base64url"))}, ${firstName}, ${lastName}, ${finalRole}, ${functionalTitle}, ${organization}, ${true}, ${allowedJson}::jsonb, NOW())
        `;
      }

      const tok = await createSession(userId);
      const peerSsoToken = signPeerSsoToken({ id: userId, email, firstName, lastName, organization, isAdmin: finalRole === "admin", isReadOnly: finalRole === "read_only", studyCodes: allowedStudyIds });
      return jsonResponse(
        { user: { id: userId, email, firstName, lastName, role: finalRole, functionalTitle, organization, active: true, allowedStudyIds }, peerSsoToken },
        200,
        { "set-cookie": buildCookie(tok, req) }
      );
    }

    if (path === "/api/auth/sync-local-profile" && req.method === "POST") {
      const user = await getCurrentUser(req);
      if (!user) return jsonResponse({ error: "Unauthorized" }, 401);
      const b = (await req.json().catch(() => ({}))) as Record<string, string>;
      const firstName = String(b.firstName || "").trim();
      const lastName = String(b.lastName || "").trim();
      const jobTitle = String(b.jobTitle || "").trim();
      const newPassword = String(b.newPassword || "");
      if (firstName && lastName) {
        await db.sql`
          UPDATE users
          SET first_name = ${firstName}, last_name = ${lastName},
              functional_title = CASE WHEN ${jobTitle} <> '' THEN ${jobTitle} ELSE functional_title END
          WHERE id = ${user.id}
        `;
      }
      if (newPassword && newPassword.length >= 8) {
        await db.sql`UPDATE users SET password_hash = ${hashPassword(newPassword)} WHERE id = ${user.id}`;
      }
      return jsonResponse({ ok: true });
    }

    if (path === "/api/auth/logout" && req.method === "POST") {
      return jsonResponse({ ok: true }, 200, { "set-cookie": buildClearCookie(req) });
    }

    return jsonResponse({ error: "Not found" }, 404);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Auth error" }, 500, cors);
  }
};

export const config: Config = {
  path: ["/api/auth/me", "/api/auth/setup", "/api/auth/login", "/api/auth/sso-exchange", "/api/auth/sync-local-profile", "/api/auth/logout"],
};
