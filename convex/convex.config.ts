import { defineApp } from "convex/server";
import { v } from "convex/values";

// Declared env vars are validated at deploy time, so a missing secret fails the
// deploy instead of failing silently at runtime.
const app = defineApp({
  env: {
    // Clerk Frontend API URL, e.g. https://verb-noun-00.clerk.accounts.dev
    CLERK_JWT_ISSUER_DOMAIN: v.string(),
    // n8n Webhook node URL that receives loan events (Convex -> n8n).
    N8N_LOAN_EVENTS_WEBHOOK_URL: v.string(),
    // HMAC secret for requests Convex sends to n8n.
    LENDLOOP_TO_N8N_SECRET: v.string(),
    // HMAC secret for requests n8n sends to Convex HTTP endpoints.
    N8N_TO_LENDLOOP_SECRET: v.string(),
  },
});

export default app;
