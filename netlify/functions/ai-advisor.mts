import type { Config, Context } from "@netlify/functions";
import Anthropic from "@anthropic-ai/sdk";
import { ensurePlansTables, getCurrentUser, jsonResponse } from "./_lib/auth.mts";
import { GCP_REGULATORY_CORPUS } from "./_lib/gcp-knowledge.mts";

function extractJson(rawText: string): Record<string, unknown> {
  const trimmed = rawText.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const cand = fence ? fence[1].trim() : trimmed;
  const first = cand.indexOf("{");
  const last = cand.lastIndexOf("}");
  if (first === -1 || last <= first) throw new Error("AI did not return valid JSON.");
  return JSON.parse(cand.slice(first, last + 1)) as Record<string, unknown>;
}

export default async (req: Request, _context: Context) => {
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed" }, 405);
  await ensurePlansTables();
  const user = await getCurrentUser(req);
  if (!user) return jsonResponse({ error: "Unauthorized" }, 401);

  if (!Netlify.env.get("ANTHROPIC_API_KEY") && !Netlify.env.get("ANTHROPIC_BASE_URL")) {
    return jsonResponse({ aiPowered: false, error: "Netlify AI Gateway not configured yet." }, 503);
  }

  try {
    const body = (await req.json()) as {
      mode?: "tailor_plan_from_compliance" | "cluster_comments" | "qc_and_format_plan" | "ask";
      payload?: Record<string, unknown>;
    };
    const mode = body.mode;
    const payload = body.payload || {};
    const anthropic = new Anthropic();
    const encoder = new TextEncoder();

    if (mode === "ask") {
      const question = String(payload.question || "").trim();
      const systemPrompt = [
        "You are the Podium Plans & Manuals PhD-Level GCP & Regulatory Technical Writing Advisor (Claude Opus 5.5) by Cadence Clinical.",
        "Cite exact sections of ICH E6(R3), ICH E8(R1), ICH E9(R1), ICH E2A/E2F, FDA 21 CFR Parts 11/50/54/56/312, and the DIA TMF Reference Model whenever advising on plan content or wording.",
        "Provide crisp, audit-proof regulatory prose using unambiguous modal verbs ('shall'/'must') and align every recommendation proportionally to the study's CtQ factors and TransCelerate RACT risk profile.",
        "",
        GCP_REGULATORY_CORPUS,
        "",
        "ACTIVE STUDY & PLAN CONTEXT:",
        JSON.stringify(payload.context || {}).slice(0, 75000),
      ].join("\n");

      const readable = new ReadableStream({
        async start(controller) {
          try {
            const stream = anthropic.messages.stream({
              model: "claude-opus-5-5",
              max_tokens: 3200,
              system: systemPrompt,
              messages: [{ role: "user", content: question }],
            });
            for await (const ev of stream) {
              if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
                controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "delta", text: ev.delta.text })}\n\n`));
              }
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "done" })}\n\n`));
            controller.close();
          } catch (err) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify({ type: "error", error: err instanceof Error ? err.message : "AI error" })}\n\n`));
            controller.close();
          }
        },
      });
      return new Response(readable, { status: 200, headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" } });
    }

    let statusLabel = "Claude Opus 5.5 PhD GCP Advisor is processing...";
    let systemPrompt = "";

    if (mode === "tailor_plan_from_compliance") {
      statusLabel = "Claude Opus 5.5 is customizing plan sections from Podium Source (USDM + IB) & Podium Compliance (CtQs + RACT)...";
      systemPrompt = [
        "You are a PhD-level Clinical Regulatory Technical Writer & ICH E6(R3) / 21 CFR 312 / Part 11 Specialist (Claude Opus 5.5).",
        "Customize the provided Study Plan/Manual template using the study's Podium Source (Protocol USDM + Investigator's Brochure RSI) and Podium Compliance (CtQ factors, RACT mitigations, QTLs, KRIs, Risk-Proportionate Directives).",
        "Replace [Protocol: ...] and [Source: ...] placeholders with authoritative, study-specific regulatory prose, and surface any remaining operational choices as Forced-Decision items.",
        GCP_REGULATORY_CORPUS,
        "Return ONLY valid JSON matching:",
        '{"tailoredIntro":"...","sectionUpdates":[{"headingMatch":"...","appendedRegulatoryProse":"..."}],"generatedDecisions":[{"id":"dec_1","section":"...","topic":"...","regulatoryCitation":"ICH E6(R3) §... / 21 CFR ...","recommendation":"...","ownerRole":"..."}]}',
      ].join("\n");
    } else if (mode === "cluster_comments") {
      statusLabel = "Claude Opus 5.5 is clustering reviewer margin comments into Forced-Decision Cards with GCP citations...";
      systemPrompt = [
        "You are a PhD-level GCP Technical Writing Lead (Claude Opus 5.5).",
        "Cluster overlapping reviewer comments on this clinical study plan into clean Forced-Decision Adjudication Cards, citing relevant ICH E6(R3) or 21 CFR sections.",
        GCP_REGULATORY_CORPUS,
        "Return ONLY valid JSON matching:",
        '{"decisions":[{"id":"dec_ai_1","section":"...","topic":"...","reviewerSummary":"...","regulatoryCitation":"ICH E6(R3) §...","optionA":"...","optionB":"...","recommendation":"...","ownerRole":"Clinical Operations|Medical Monitor|Data Management|Biostatistics|Pharmacovigilance|QA Compliance","status":"open"}]}',
      ].join("\n");
    } else if (mode === "qc_and_format_plan") {
      statusLabel = "Claude Opus 5.5 is running ICH E6(R3) / 21 CFR Technical Writing QC & Formatting Audit...";
      systemPrompt = [
        "You are an elite FDA BIMO / EMA GCP Inspection Auditor & PhD Clinical Technical Editor (Claude Opus 5.5).",
        "Audit the study plan for: (1) unresolved [Protocol:], [Source:], or [Decision:] brackets, (2) ambiguous modal verbs ('should'/'periodically'), (3) ICH E6(R3) & FDA 21 CFR Part 11/50/312 gaps, (4) alignment with CtQs & RACT mitigations, and provide polished replacement wording where needed.",
        GCP_REGULATORY_CORPUS,
        "Return ONLY valid JSON matching:",
        '{"qcScore":94,"readinessVerdict":"Ready for Part 11 Routing|Action Required Prior to Lock","summary":"...","findings":[{"severity":"Critical|Major|Editorial","section":"...","issue":"...","citation":"ICH E6(R3) §... / 21 CFR ...","suggestedFix":"..."}]}',
      ].join("\n");
    } else {
      return jsonResponse({ error: "Invalid mode" }, 400);
    }

    const readable = new ReadableStream({
      async start(controller) {
        const send = (o: Record<string, unknown>) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(o)}\n\n`));
        send({ type: "status", message: statusLabel });
        let sec = 0;
        const hb = setInterval(() => {
          sec += 3;
          try { send({ type: "status", message: `${statusLabel} (${sec}s)` }); } catch { /* ignore */ }
        }, 3000);

        try {
          const stream = anthropic.messages.stream({
            model: "claude-opus-5-5",
            max_tokens: 3800,
            system: systemPrompt,
            messages: [{ role: "user", content: JSON.stringify(payload).slice(0, 85000) }],
          });
          let full = "";
          for await (const ev of stream) {
            if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") full += ev.delta.text;
          }
          clearInterval(hb);
          send({ type: "result", aiPowered: true, result: extractJson(full) });
          controller.close();
        } catch (err) {
          clearInterval(hb);
          send({ type: "fallback", aiPowered: false, reason: err instanceof Error ? err.message : "AI unavailable" });
          controller.close();
        }
      },
    });

    return new Response(readable, {
      status: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform" },
    });
  } catch (err) {
    return jsonResponse({ error: err instanceof Error ? err.message : "AI Advisor error" }, 500);
  }
};

export const config: Config = {
  path: "/api/ai/advisor",
  method: ["POST"],
};
