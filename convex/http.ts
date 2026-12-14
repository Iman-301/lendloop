import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { env, httpAction } from "./_generated/server";
import { todayUtc } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyRequest } from "./lib/hmac";

// Endpoints called by n8n. Every request must carry a valid HMAC signature
// over timestamp + method + path + body, made with N8N_TO_LENDLOOP_SECRET.

const http = httpRouter();
const MAX_BODY_BYTES = 10_000;
const KINDS = new Set(["request_notification", "overdue_reminder", "workflow_error"]);

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function authenticate(request: Request, body: string): Promise<Response | null> {
  const result = await verifyRequest({
    secret: env.N8N_TO_LENDLOOP_SECRET,
    method: request.method,
    path: new URL(request.url).pathname,
    body,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
  });
  if (result.ok) return null;
  console.warn(`Rejected n8n request to ${new URL(request.url).pathname}: ${result.reason}`);
  return json(401, { error: "invalid signature" }); // don't tell the caller which check failed
}

http.route({
  path: "/n8n/overdue-loans",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const denied = await authenticate(request, "");
    if (denied) return denied;
    const today = todayUtc();
    const loans = await ctx.runQuery(internal.automation.overdueLoans, { today });
    return json(200, { date: today, loans });
  }),
});

http.route({
  path: "/n8n/automation-events",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES) return json(413, { error: "body too large" });
    const denied = await authenticate(request, body);
    if (denied) return denied;

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(body);
    } catch {
      return json(400, { error: "body must be JSON" });
    }
    const { idempotencyKey, loanId, kind, status, detail } = data;
    if (
      typeof idempotencyKey !== "string" ||
      idempotencyKey.length < 3 ||
      idempotencyKey.length > 200 ||
      typeof kind !== "string" ||
      !KINDS.has(kind) ||
      (status !== "sent" && status !== "failed") ||
      (loanId !== undefined && loanId !== null && typeof loanId !== "string") ||
      (detail !== undefined && detail !== null && typeof detail !== "string")
    ) {
      return json(400, { error: "invalid fields" });
    }

    const result = await ctx.runMutation(internal.automation.recordEvent, {
      idempotencyKey,
      loanId: loanId ?? undefined,
      kind: kind as "request_notification" | "overdue_reminder" | "workflow_error",
      status,
      detail: detail ?? undefined,
    });
    if (!result.ok) return json(404, { error: result.error });
    return json(200, result);
  }),
});

export default http;
