import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { firstName, requireAdmin, requireUser } from "./lib/auth";
import { assertIsoDate, daysBetween, MAX_LOAN_DAYS, rangesOverlap, todayUtc } from "./lib/dates";
import { enqueueLoanEvent } from "./notifications";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function getLoanOrThrow(ctx: QueryCtx, loanId: Id<"loans">): Promise<Doc<"loans">> {
  const loan = await ctx.db.get("loans", loanId);
  if (!loan) throw new ConvexError("Request not found.");
  return loan;
}

function assertOwner(loan: Doc<"loans">, user: Doc<"users">) {
  if (loan.ownerId !== user._id) throw new ConvexError("Only the tool's owner can do this.");
}

function assertStatus(loan: Doc<"loans">, expected: Doc<"loans">["status"]) {
  if (loan.status !== expected) {
    throw new ConvexError(`This request is ${loan.status}, not ${expected}.`);
  }
}

async function findApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  startDate: string,
  endDate: string,
  ignoreLoanId?: Id<"loans">,
) {
  const approved = await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
  return approved.find(
    (l) => l._id !== ignoreLoanId && rangesOverlap(l.startDate, l.endDate, startDate, endDate),
  );
}

/** Recent n8n activity for a loan, e.g. "Reminder sent", for the loan cards. */
async function activityFor(ctx: QueryCtx, loanId: Id<"loans">) {
  const events = await ctx.db
    .query("automationEvents")
    .withIndex("by_loan", (q) => q.eq("loanId", loanId))
    .order("desc")
    .take(3);
  return events.map((e) => ({ kind: e.kind, status: e.status, at: e._creationTime }));
}

async function loanView(ctx: QueryCtx, loan: Doc<"loans">, today: string) {
  const [owner, borrower] = await Promise.all([
    ctx.db.get("users", loan.ownerId),
    ctx.db.get("users", loan.borrowerId),
  ]);
  return {
    _id: loan._id,
    toolName: loan.toolName,
    startDate: loan.startDate,
    endDate: loan.endDate,
    status: loan.status,
    requestedAt: loan._creationTime,
    overdue: loan.status === "approved" && loan.endDate < today,
    ownerFirstName: firstName(owner),
    borrowerFirstName: firstName(borrower),
    ownerTrusted: owner?.trustedLender ?? false,
    activity: await activityFor(ctx, loan._id),
  };
}

// ---------------------------------------------------------------------------
// Borrower actions
// ---------------------------------------------------------------------------

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Listing not found.");
    if (tool.ownerId === viewer._id) throw new ConvexError("You can't borrow your own tool.");

    assertIsoDate(startDate, "Start date");
    assertIsoDate(endDate, "End date");
    if (startDate < todayUtc()) throw new ConvexError("Start date can't be in the past.");
    if (endDate < startDate) throw new ConvexError("End date must be on or after the start date.");
    if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
      throw new ConvexError(`Loans can be at most ${MAX_LOAN_DAYS} days.`);
    }

    const duplicate = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .filter((q) => q.eq(q.field("borrowerId"), viewer._id))
      .first();
    if (duplicate) throw new ConvexError("You already have a pending request for this tool.");

    if (await findApprovedOverlap(ctx, toolId, startDate, endDate)) {
      throw new ConvexError("The tool is already booked for some of those dates.");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      toolName: tool.name,
      ownerId: tool.ownerId,
      borrowerId: viewer._id,
      startDate,
      endDate,
      status: "pending",
    });
    await enqueueLoanEvent(ctx, loanId, "loan.requested", tool.ownerId);
    return loanId;
  },
});

export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireUser(ctx);
    const loan = await getLoanOrThrow(ctx, loanId);
    if (loan.borrowerId !== viewer._id) throw new ConvexError("You can only cancel your own requests.");
    assertStatus(loan, "pending");
    await ctx.db.patch("loans", loanId, { status: "cancelled", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.cancelled", loan.ownerId);
  },
});

// ---------------------------------------------------------------------------
// Owner actions
// ---------------------------------------------------------------------------

async function decline(ctx: MutationCtx, loan: Doc<"loans">) {
  await ctx.db.patch("loans", loan._id, { status: "declined", decidedAt: Date.now() });
  await enqueueLoanEvent(ctx, loan._id, "loan.declined", loan.borrowerId);
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireUser(ctx);
    const loan = await getLoanOrThrow(ctx, loanId);
    assertOwner(loan, viewer);
    assertStatus(loan, "pending");
    if (!(await ctx.db.get("tools", loan.toolId))) throw new ConvexError("This listing was removed.");
    if (await findApprovedOverlap(ctx, loan.toolId, loan.startDate, loan.endDate, loanId)) {
      throw new ConvexError("Another approved loan overlaps these dates.");
    }

    await ctx.db.patch("loans", loanId, { status: "approved", decidedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.approved", loan.borrowerId);

    // Other pending requests for the same dates can no longer be approved.
    const otherPending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", loan.toolId).eq("status", "pending"))
      .collect();
    for (const other of otherPending) {
      if (rangesOverlap(other.startDate, other.endDate, loan.startDate, loan.endDate)) {
        await decline(ctx, other);
      }
    }
  },
});

export const reject = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireUser(ctx);
    const loan = await getLoanOrThrow(ctx, loanId);
    assertOwner(loan, viewer);
    assertStatus(loan, "pending");
    await decline(ctx, loan);
  },
});

/** The lender confirms the tool came back. */
export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const viewer = await requireUser(ctx);
    const loan = await getLoanOrThrow(ctx, loanId);
    assertOwner(loan, viewer);
    assertStatus(loan, "approved");
    await ctx.db.patch("loans", loanId, { status: "returned", returnedAt: Date.now() });
    await enqueueLoanEvent(ctx, loanId, "loan.returned", loan.borrowerId);
  },
});

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/** Requests the viewer made as a borrower. */
export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", viewer._id))
      .order("desc")
      .take(100);
    const today = todayUtc();
    return await Promise.all(loans.map((l) => loanView(ctx, l, today)));
  },
});

/** Requests on the viewer's tools. */
export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .take(100);
    const today = todayUtc();
    return await Promise.all(loans.map((l) => loanView(ctx, l, today)));
  },
});

/** Admin: every loan, plus webhook delivery health. */
export const adminAll = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(200);
    const today = todayUtc();
    return await Promise.all(
      loans.map(async (l) => {
        const deliveries = await ctx.db
          .query("webhookDeliveries")
          .withIndex("by_loan", (q) => q.eq("loanId", l._id))
          .collect();
        return {
          ...(await loanView(ctx, l, today)),
          deliveries: deliveries.map((d) => ({
            type: d.type,
            status: d.status,
            attempts: d.attempts,
            lastError: d.lastError ?? null,
          })),
        };
      }),
    );
  },
});

/** Admin: failed deliveries and n8n workflow errors, so nothing fails silently. */
export const adminProblems = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const failedDeliveries = await ctx.db
      .query("webhookDeliveries")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .order("desc")
      .take(50);
    const workflowErrors = await ctx.db
      .query("automationEvents")
      .withIndex("by_kind", (q) => q.eq("kind", "workflow_error"))
      .order("desc")
      .take(50);
    return {
      failedDeliveries: failedDeliveries.map((d) => ({
        _id: d._id,
        type: d.type,
        attempts: d.attempts,
        lastError: d.lastError ?? null,
        at: d._creationTime,
      })),
      workflowErrors: workflowErrors.map((e) => ({ _id: e._id, detail: e.detail ?? null, at: e._creationTime })),
    };
  },
});
