import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getViewer, requireAdmin } from "./lib/auth";
import { roleValidator } from "./schema";

/**
 * Create or refresh the signed-in user's record from their verified Clerk
 * identity. Called by the client right after sign-in. New users are always
 * "user"; nothing the client sends can grant a role.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("You need to be signed in.");
    const name = (identity.name ?? identity.givenName ?? identity.nickname ?? "Neighbor").slice(0, 80);
    const email = identity.email;

    const existing = await ctx.db
      .query("users")
      .withIndex("by_token", (q) => q.eq("tokenIdentifier", identity.tokenIdentifier))
      .unique();
    if (existing) {
      if (existing.name !== name || existing.email !== email) {
        await ctx.db.patch("users", existing._id, { name, email });
      }
      return existing._id;
    }
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email,
      role: "user",
      trustedLender: false,
    });
  },
});

/** The viewer's own profile (no other users' data). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getViewer(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

/** Admin: list users to manage the Trusted Lender badge. */
export const adminList = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").take(500);
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email ?? null,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

/** Admin: mark or unmark a lender as Trusted Lender. */
export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get("users", userId);
    if (!target) throw new ConvexError("User not found.");
    await ctx.db.patch("users", userId, { trustedLender: trusted });
  },
});

/**
 * Grant or revoke admin. Internal only: run from the Convex dashboard or CLI,
 * e.g. `npx convex run users:setRoleByEmail '{"email":"you@x.com","role":"admin"}'`.
 * Keeping this off the public API means no client can escalate privileges.
 */
export const setRoleByEmail = internalMutation({
  args: { email: v.string(), role: roleValidator },
  handler: async (ctx, { email, role }) => {
    const matches = (await ctx.db.query("users").take(1000)).filter(
      (u) => u.email?.toLowerCase() === email.toLowerCase(),
    );
    if (matches.length === 0) throw new ConvexError("No user with that email. Sign in once first.");
    for (const u of matches) await ctx.db.patch("users", u._id, { role });
    return matches.length;
  },
});
