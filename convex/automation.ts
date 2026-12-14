import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { firstName } from "./lib/auth";
import { daysBetween } from "./lib/dates";
import { automationKindValidator } from "./schema";

/** Key that makes "one overdue reminder per loan per day" idempotent. */
export function reminderKey(loanId: string, date: string): string {
  return `overdue:${loanId}:${date}`;
}

/**
 * Approved, unreturned loans whose end date has passed, minus those already
 * reminded today. Returns only what the reminder needs.
 */
export const overdueLoans = internalQuery({
  args: { today: v.string() },
  handler: async (ctx, { today }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", today))
      .take(500);

    const result = [];
    for (const loan of loans) {
      const key = reminderKey(loan._id, today);
      const already = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("idempotencyKey", key))
        .unique();
      if (already?.status === "sent") continue;
      const borrower = await ctx.db.get("users", loan.borrowerId);
      if (!borrower?.email) continue;
      result.push({
        loanId: loan._id as string,
        reminderKey: key,
        toolName: loan.toolName,
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, today),
        borrower: { firstName: firstName(borrower), email: borrower.email },
      });
    }
    return result;
  },
});

/**
 * Idempotent write-back from n8n. Mutations are transactions, so the
 * lookup-then-insert on idempotencyKey can't race into duplicates.
 * A retry of a failed attempt may upgrade "failed" to "sent", never the reverse.
 */
export const recordEvent = internalMutation({
  args: {
    idempotencyKey: v.string(),
    loanId: v.optional(v.string()),
    kind: automationKindValidator,
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const loanId = args.loanId ? ctx.db.normalizeId("loans", args.loanId) : null;
    if (args.loanId && !loanId) return { ok: false as const, error: "unknown loanId" };

    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("idempotencyKey", args.idempotencyKey))
      .unique();
    if (existing) {
      if (existing.status === "failed" && args.status === "sent") {
        await ctx.db.patch("automationEvents", existing._id, { status: "sent", detail: args.detail });
        return { ok: true as const, duplicate: false, updated: true };
      }
      return { ok: true as const, duplicate: true, updated: false };
    }
    await ctx.db.insert("automationEvents", {
      idempotencyKey: args.idempotencyKey,
      loanId: loanId ?? undefined,
      kind: args.kind,
      status: args.status,
      detail: args.detail?.slice(0, 500),
    });
    return { ok: true as const, duplicate: false, updated: false };
  },
});
