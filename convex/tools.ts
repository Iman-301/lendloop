import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type QueryCtx } from "./_generated/server";
import { firstName, requireUser } from "./lib/auth";
import { todayUtc } from "./lib/dates";
import { cleanText, LIMITS } from "./lib/validate";
import { enqueueLoanEvent } from "./notifications";
import { categoryValidator, conditionValidator } from "./schema";

type Availability =
  | { status: "available" }
  | { status: "on_loan"; until: string }
  | { status: "reserved"; from: string };

async function approvedLoans(ctx: QueryCtx, toolId: Id<"tools">) {
  return await ctx.db
    .query("loans")
    .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "approved"))
    .collect();
}

function availabilityFrom(approved: Doc<"loans">[], today: string): Availability {
  const current = approved.find((l) => l.startDate <= today);
  if (current) return { status: "on_loan", until: current.endDate };
  const next = [...approved].sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  if (next) return { status: "reserved", from: next.startDate };
  return { status: "available" };
}

/**
 * Public, unauthenticated list. Data minimization: name and category only,
 * no owner, description or availability.
 */
export const listPublic = query({
  args: {},
  handler: async (ctx) => {
    const tools = await ctx.db.query("tools").order("desc").take(100);
    return tools.map((t) => ({ _id: t._id, name: t.name, category: t.category }));
  },
});

/** Signed-in browse view: all tools with availability, filterable by category. */
export const list = query({
  args: { category: v.optional(categoryValidator) },
  handler: async (ctx, { category }) => {
    const viewer = await requireUser(ctx);
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .take(200)
      : await ctx.db.query("tools").order("desc").take(200);

    const today = todayUtc();
    const owners = new Map<Id<"users">, Doc<"users"> | null>();
    return await Promise.all(
      tools.map(async (t) => {
        if (!owners.has(t.ownerId)) owners.set(t.ownerId, await ctx.db.get("users", t.ownerId));
        const owner = owners.get(t.ownerId) ?? null;
        const approved = await approvedLoans(ctx, t._id);
        const myPending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "pending"))
          .filter((q) => q.eq(q.field("borrowerId"), viewer._id))
          .first();
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          ownerFirstName: firstName(owner),
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: t.ownerId === viewer._id,
          availability: availabilityFrom(approved, today),
          // Booked ranges (dates only, no borrower identity) so the request form can warn early.
          booked: approved
            .filter((l) => l.endDate >= today)
            .map((l) => ({ startDate: l.startDate, endDate: l.endDate })),
          hasPendingRequest: myPending !== null,
        };
      }),
    );
  },
});

/** The viewer's own listings. */
export const mine = query({
  args: {},
  handler: async (ctx) => {
    const viewer = await requireUser(ctx);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", viewer._id))
      .order("desc")
      .collect();
    const today = todayUtc();
    return await Promise.all(
      tools.map(async (t) => {
        const pending = await ctx.db
          .query("loans")
          .withIndex("by_tool_status", (q) => q.eq("toolId", t._id).eq("status", "pending"))
          .collect();
        return {
          _id: t._id,
          name: t.name,
          category: t.category,
          condition: t.condition,
          description: t.description,
          availability: availabilityFrom(await approvedLoans(ctx, t._id), today),
          pendingRequests: pending.length,
        };
      }),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: categoryValidator,
  condition: conditionValidator,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const viewer = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: viewer._id,
      name: cleanText(args.name, "Name", LIMITS.toolName.min, LIMITS.toolName.max),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", LIMITS.description.min, LIMITS.description.max),
    });
  },
});

/** Owners only: admins moderate by removing, not by editing someone's listing. */
export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Listing not found.");
    if (tool.ownerId !== viewer._id) throw new ConvexError("You can only edit your own listings.");
    await ctx.db.patch("tools", toolId, {
      name: cleanText(args.name, "Name", LIMITS.toolName.min, LIMITS.toolName.max),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "Description", LIMITS.description.min, LIMITS.description.max),
    });
  },
});

/**
 * Owners delete their own listings; admins can remove any listing.
 * Pending requests are cancelled (and borrowers notified). An owner can't
 * delete a tool that is currently lent out; an admin can, for moderation.
 */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const viewer = await requireUser(ctx);
    const tool = await ctx.db.get("tools", toolId);
    if (!tool) throw new ConvexError("Listing not found.");
    const isOwner = tool.ownerId === viewer._id;
    const isAdmin = viewer.role === "admin";
    if (!isOwner && !isAdmin) throw new ConvexError("You can only delete your own listings.");

    const approved = await approvedLoans(ctx, toolId);
    if (approved.length > 0 && !isAdmin) {
      throw new ConvexError("This tool has an approved loan. Mark it returned before deleting.");
    }

    const pending = await ctx.db
      .query("loans")
      .withIndex("by_tool_status", (q) => q.eq("toolId", toolId).eq("status", "pending"))
      .collect();
    for (const loan of pending) {
      await ctx.db.patch("loans", loan._id, { status: "cancelled", decidedAt: Date.now() });
      await enqueueLoanEvent(ctx, loan._id, "loan.cancelled", loan.borrowerId);
    }
    await ctx.db.delete("tools", toolId);
  },
});
