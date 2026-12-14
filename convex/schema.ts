import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { CATEGORIES, CONDITIONS } from "./lib/constants";

export const categoryValidator = v.union(...CATEGORIES.map((c) => v.literal(c)));
export const conditionValidator = v.union(...CONDITIONS.map((c) => v.literal(c)));
export const roleValidator = v.union(v.literal("admin"), v.literal("user"));

// pending -> approved | declined | cancelled ; approved -> returned
export const loanStatusValidator = v.union(
  v.literal("pending"),
  v.literal("approved"),
  v.literal("declined"),
  v.literal("cancelled"),
  v.literal("returned"),
);

export const loanEventTypeValidator = v.union(
  v.literal("loan.requested"),
  v.literal("loan.approved"),
  v.literal("loan.declined"),
  v.literal("loan.cancelled"),
  v.literal("loan.returned"),
);

export const automationKindValidator = v.union(
  v.literal("request_notification"),
  v.literal("overdue_reminder"),
  v.literal("workflow_error"),
);

export default defineSchema({
  users: defineTable({
    // Clerk identity, as verified by Convex. Never taken from client input.
    tokenIdentifier: v.string(),
    name: v.string(),
    email: v.optional(v.string()),
    // Roles are only changed server-side (CLI/dashboard), never by the client.
    role: roleValidator,
    trustedLender: v.boolean(),
  }).index("by_token", ["tokenIdentifier"]),

  tools: defineTable({
    ownerId: v.id("users"),
    name: v.string(),
    category: categoryValidator,
    condition: conditionValidator,
    description: v.string(),
  })
    .index("by_owner", ["ownerId"])
    .index("by_category", ["category"]),

  loans: defineTable({
    toolId: v.id("tools"),
    // Snapshot so loan history stays readable if a listing is removed.
    toolName: v.string(),
    ownerId: v.id("users"),
    borrowerId: v.id("users"),
    // Inclusive date range, "YYYY-MM-DD" (UTC calendar days).
    startDate: v.string(),
    endDate: v.string(),
    status: loanStatusValidator,
    decidedAt: v.optional(v.number()),
    returnedAt: v.optional(v.number()),
  })
    .index("by_tool_status", ["toolId", "status"])
    .index("by_borrower", ["borrowerId"])
    .index("by_owner", ["ownerId"])
    .index("by_status_end", ["status", "endDate"]),

  // Outbound webhook deliveries (Convex -> n8n), with retry state so failures
  // are visible instead of silent.
  webhookDeliveries: defineTable({
    loanId: v.id("loans"),
    type: loanEventTypeValidator,
    recipientId: v.id("users"),
    status: v.union(v.literal("pending"), v.literal("delivered"), v.literal("failed")),
    attempts: v.number(),
    lastError: v.optional(v.string()),
  })
    .index("by_loan", ["loanId"])
    .index("by_status", ["status"]),

  // Write-backs from n8n. idempotencyKey is unique (enforced in the mutation),
  // so retried n8n runs never create duplicate records.
  automationEvents: defineTable({
    idempotencyKey: v.string(),
    loanId: v.optional(v.id("loans")),
    kind: automationKindValidator,
    status: v.union(v.literal("sent"), v.literal("failed")),
    detail: v.optional(v.string()),
  })
    .index("by_key", ["idempotencyKey"])
    .index("by_loan", ["loanId"])
    .index("by_kind", ["kind"]),
});
