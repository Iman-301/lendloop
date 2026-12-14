import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  env,
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
} from "./_generated/server";
import { firstName } from "./lib/auth";
import { signRequest } from "./lib/hmac";

export const MAX_ATTEMPTS = 5;
const BASE_BACKOFF_MS = 30_000;
const REQUEST_TIMEOUT_MS = 10_000;

type LoanEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.returned";

/**
 * Record a pending delivery and schedule it. Called inside the same mutation
 * that changed the loan, so the event is sent only if that change commits.
 */
export async function enqueueLoanEvent(
  ctx: MutationCtx,
  loanId: Id<"loans">,
  type: LoanEventType,
  recipientId: Id<"users">,
): Promise<Id<"webhookDeliveries">> {
  const deliveryId = await ctx.db.insert("webhookDeliveries", {
    loanId,
    type,
    recipientId,
    status: "pending",
    attempts: 0,
  });
  await ctx.scheduler.runAfter(0, internal.notifications.deliver, { deliveryId });
  return deliveryId;
}

/**
 * Build the payload n8n needs, and nothing more: the recipient's first name
 * and email, the tool name and the dates. No addresses, phone numbers or the
 * other party's email.
 */
export const payloadFor = internalQuery({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const delivery = await ctx.db.get("webhookDeliveries", deliveryId);
    if (!delivery || delivery.status !== "pending") return null;
    const loan = await ctx.db.get("loans", delivery.loanId);
    const recipient = await ctx.db.get("users", delivery.recipientId);
    if (!loan || !recipient) return null;
    const otherId = recipient._id === loan.ownerId ? loan.borrowerId : loan.ownerId;
    const other = await ctx.db.get("users", otherId);
    return {
      eventId: deliveryId as string,
      type: delivery.type,
      occurredAt: new Date(delivery._creationTime).toISOString(),
      loan: {
        id: loan._id as string,
        toolName: loan.toolName,
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
      },
      recipient: { firstName: firstName(recipient), email: recipient.email ?? null },
      otherPartyFirstName: firstName(other),
    };
  },
});

export const deliver = internalAction({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const payload = await ctx.runQuery(internal.notifications.payloadFor, { deliveryId });
    if (!payload) return; // already delivered, or the loan/user no longer exists

    const url = env.N8N_LOAN_EVENTS_WEBHOOK_URL;
    const body = JSON.stringify(payload);
    const headers = await signRequest({
      secret: env.LENDLOOP_TO_N8N_SECRET,
      method: "POST",
      path: new URL(url).pathname,
      body,
    });

    let error: string;
    let retryable = true;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-lendloop-event-id": payload.eventId, ...headers },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) {
        await ctx.runMutation(internal.notifications.markDelivered, { deliveryId });
        return;
      }
      error = `n8n responded ${res.status}`;
      // 4xx (other than timeout / rate limit) means a config or signature
      // problem: retrying the same request would fail the same way.
      retryable = res.status >= 500 || res.status === 408 || res.status === 429;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    await ctx.runMutation(internal.notifications.markAttemptFailed, { deliveryId, error, retryable });
  },
});

export const markDelivered = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries") },
  handler: async (ctx, { deliveryId }) => {
    const d = await ctx.db.get("webhookDeliveries", deliveryId);
    if (!d) return;
    await ctx.db.patch("webhookDeliveries", deliveryId, {
      status: "delivered",
      attempts: d.attempts + 1,
      lastError: undefined,
    });
  },
});

export const markAttemptFailed = internalMutation({
  args: { deliveryId: v.id("webhookDeliveries"), error: v.string(), retryable: v.boolean() },
  handler: async (ctx, { deliveryId, error, retryable }) => {
    const d = await ctx.db.get("webhookDeliveries", deliveryId);
    if (!d || d.status !== "pending") return;
    const attempts = d.attempts + 1;
    const giveUp = !retryable || attempts >= MAX_ATTEMPTS;
    await ctx.db.patch("webhookDeliveries", deliveryId, {
      attempts,
      lastError: error.slice(0, 500),
      status: giveUp ? "failed" : "pending",
    });
    if (giveUp) {
      console.error(`Webhook delivery ${deliveryId} failed after ${attempts} attempt(s): ${error}`);
      return;
    }
    // Exponential backoff: 30s, 60s, 120s, 240s.
    const delay = BASE_BACKOFF_MS * 2 ** (attempts - 1);
    await ctx.scheduler.runAfter(delay, internal.notifications.deliver, { deliveryId });
  },
});
