import type { Config, Context } from "@netlify/functions";
import { getDatabase } from "@netlify/database";
import crypto from "node:crypto";
import { ensurePlansTables, getCurrentUser, jsonResponse, verifyPassword } from "./_lib/auth.mts";

const CADENCE_ADMIN_URL = "https://cadenceclinical-admin.netlify.app";

export default async (req: Request, _context: Context) => {
  await ensurePlansTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  const db = getDatabase();
  const url = new URL(req.url);

  try {
    if (req.method === "GET") {
      const studyId = (url.searchParams.get("studyId") || "").trim();
      const planId = (url.searchParams.get("planId") || "").trim();
      const rows = studyId && planId
        ? await db.sql`SELECT * FROM part11_signature_audit_log WHERE study_id = ${studyId} AND plan_id = ${planId} ORDER BY signed_at_utc ASC`
        : studyId
        ? await db.sql`SELECT * FROM part11_signature_audit_log WHERE study_id = ${studyId} ORDER BY signed_at_utc DESC`
        : await db.sql`SELECT * FROM part11_signature_audit_log ORDER BY signed_at_utc DESC LIMIT 100`;
      return jsonResponse({ signatures: rows || [] });
    }

    if (req.method === "POST") {
      const body = (await req.json()) as Record<string, string>;
      const enteredEmail = String(body.email || "").trim().toLowerCase();
      const enteredPassword = String(body.password || "");
      const studyId = String(body.studyId || "").trim();
      const studyCode = String(body.studyCode || "STUDY").trim();
      const planId = String(body.planId || "").trim();
      const planTitle = String(body.planTitle || "").trim();
      const planVersion = String(body.planVersion || "1.0").trim();
      const docSha256 = String(body.docSha256 || "").trim();
      const signerRole = String(body.signerRole || user.functionalTitle || "Approver").trim();
      const signatureMeaning = String(body.signatureMeaning || "Technical & GCP Approval").trim();

      // 21 CFR §11.100 & §11.200(a)(1): Two-component identity re-authentication at moment of signing
      if (!enteredEmail || !enteredPassword) {
        return jsonResponse({ error: "21 CFR §11.200 requires both User ID (Email) and Password re-authentication to execute an electronic signature." }, 400);
      }
      if (enteredEmail !== user.email.toLowerCase()) {
        return jsonResponse({ error: `Signer identity mismatch: logged in as ${user.email}, cannot sign on behalf of ${enteredEmail} (21 CFR §11.100).` }, 403);
      }
      if (!docSha256 || docSha256.length < 32) {
        return jsonResponse({ error: "Missing SHA-256 cryptographic document digest (21 CFR §11.70)." }, 400);
      }

      const uRows = await db.sql`SELECT password_hash FROM users WHERE id = ${user.id} LIMIT 1`;
      const storedHash = String((uRows[0] as Record<string, unknown>)?.password_hash || "");
      let verified = verifyPassword(enteredPassword, storedHash);

      // If user signed in via Cadence Suite SSO, verify against Cadence Admin central credentials
      if (!verified) {
        try {
          const ssoVerify = await fetch(`${CADENCE_ADMIN_URL}/api/auth/login`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ email: enteredEmail, password: enteredPassword }),
          });
          if (ssoVerify.ok) verified = true;
        } catch {
          // ignore network error
        }
      }

      if (!verified) {
        return jsonResponse({ error: "Re-authentication failed: invalid password for electronic signature (21 CFR §11.200)." }, 401);
      }

      const sigId = "sig-" + crypto.randomUUID();
      const printedName = `${user.firstName} ${user.lastName}`.trim();
      const signedAt = new Date().toISOString();

      await db.sql`
        INSERT INTO part11_signature_audit_log (
          id, study_id, study_code, plan_id, plan_title, plan_version, doc_sha256,
          signer_user_id, signer_printed_name, signer_email, signer_role, signature_meaning,
          auth_method, signed_at_utc
        ) VALUES (
          ${sigId}, ${studyId}, ${studyCode}, ${planId}, ${planTitle}, ${planVersion}, ${docSha256},
          ${user.id}, ${printedName}, ${user.email}, ${signerRole}, ${signatureMeaning},
          ${"Dual-Component Email + Password Re-Authentication (21 CFR 11.200)"}, ${signedAt}
        )
      `;

      return jsonResponse({
        ok: true,
        signature: {
          id: sigId,
          printedName,
          email: user.email,
          role: signerRole,
          meaning: signatureMeaning,
          planVersion,
          docSha256,
          authMethod: "Dual-Component Email + Password Re-Authentication (21 CFR 11.200)",
          signedAtUtc: signedAt,
        },
      }, 201);
    }

    return jsonResponse({ error: "Method not allowed" }, 405);
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "Signature error" }, 500);
  }
};

export const config: Config = {
  path: "/api/sign",
};
