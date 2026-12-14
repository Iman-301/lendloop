# LendLoop

> Borrow what you need. Lend what you don't.

A neighborhood tool-lending board. Built with **Next.js (App Router) · Clerk · Convex · n8n · TypeScript**.

- **Public page:** tagline, a read-only list of tools (name and category only), and a Clerk sign-in button.
- **Signed-in users** can:
  - list a tool (name, category, condition, description);
  - request to borrow it for a date range;
  - approve or decline requests for their own tools;
  - mark a loan returned.
- **Views:** Browse (all tools with availability, filtered by category), My listings, My requests, Incoming requests, and an Admin page.
- **Roles, enforced in Convex functions:**
  - `user`: create, edit and delete only their own listings, and act only on their own loans.
  - `admin`: remove any listing, view all loans, and mark a lender as ★ Trusted Lender.
- **n8n automations:**
  1. A **loan event notification** goes out on every request or status change. Convex sends a signed webhook to n8n, n8n verifies it, sends a (mock) notification, and writes the activity back to Convex.
  2. A **daily overdue reminder**: n8n fetches overdue loans from a signed Convex HTTP endpoint, reminds each borrower, and writes the status back. Write-backs are idempotent, so the job never double-records.
  3. An **error workflow** reports any failed run to Convex, where it shows on the Admin page.
- **Automation activity on each loan.** Loan cards show the latest automation activity, for example "⚙ Reminder sent 2 days ago".

---

## Quick start (local)

Requirements: Node 20+, Docker, and a free [Clerk](https://clerk.com) account. You don't need a Convex account: `npx convex dev` can run a local backend.

### 1. Install

```bash
npm install
```

### 2. Clerk

1. Create a Clerk application with Email (and/or Google) sign-in. Under **User & authentication**, turn on **First and last name** so people have a display name.
2. In the Clerk dashboard, open **Developer → Integrations → Convex** and activate it. Convex then accepts Clerk session tokens (audience `convex`).
3. Add the profile claims LendLoop needs to the session token: **Sessions → Customize session token**:

   ```json
   {
     "email": "{{user.primary_email_address}}",
     "name": "{{user.full_name}}"
   }
   ```

   Without this, Clerk's default session token has no email or name, so users are stored without an email. Notifications, overdue reminders and `setRoleByEmail` depend on that email.
4. Copy your **Frontend API URL** (Developer → API keys), which looks like `https://your-app.clerk.accounts.dev`. This is your `CLERK_JWT_ISSUER_DOMAIN`.
5. Copy `.env.example` to `.env.local` and fill in `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`.

> For local testing, Clerk dev instances have **test mode**: any email containing `+clerk_test` (for example `bob+clerk_test@example.com`) verifies with code `424242` and no email is sent. That makes a second "borrower" account easy to create.

### 3. Convex

```bash
npx convex dev          # first run: choose a cloud dev deployment or a local one
```

This writes `CONVEX_DEPLOYMENT`, `NEXT_PUBLIC_CONVEX_URL` and `NEXT_PUBLIC_CONVEX_SITE_URL` to `.env.local`. Next, set the server-side variables on the deployment. They are declared and type-checked in `convex/convex.config.ts`, so pushes fail until all of them are set.

```bash
# 32-byte random secrets, one per direction
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
npx convex env set N8N_LOAN_EVENTS_WEBHOOK_URL http://127.0.0.1:5678/webhook/lendloop-loan-events
npx convex env set LENDLOOP_TO_N8N_SECRET <secret A>
npx convex env set N8N_TO_LENDLOOP_SECRET <secret B>
```

### 4. n8n

```bash
cp .env.n8n.example .env.n8n    # put the same secret A and secret B here
docker compose up -d
docker compose exec n8n n8n import:workflow --separate --input=/workflows
docker compose exec n8n n8n publish:workflow --id=llLoanEvents0001
docker compose exec n8n n8n publish:workflow --id=llOverdueRemind1
docker compose exec n8n n8n publish:workflow --id=llErrorHandler01
docker compose restart n8n
```

> On Windows Git Bash, prefix the `exec` commands with `MSYS_NO_PATHCONV=1` so `/workflows` isn't rewritten to a Windows path.

Open http://localhost:5678 to create the n8n owner account and look at the workflows and executions. You can also import the JSON files through the UI (**Workflows → Import from file**). Import `3-error-handler.json` first, then activate all three.

To test the overdue job without waiting for 08:00 UTC, open **LendLoop: daily overdue reminders** and click *Execute workflow* (it has a "Run now" manual trigger), or run `docker compose exec -e N8N_RUNNERS_BROKER_PORT=5690 n8n n8n execute --id=llOverdueRemind1`.

**Networking.** n8n runs in Docker, and the Convex backend must be able to reach it (and the reverse).

| Convex deployment | `N8N_LOAN_EVENTS_WEBHOOK_URL` (Convex → n8n) | `LENDLOOP_CONVEX_SITE_URL` (n8n → Convex) |
|---|---|---|
| Local (`npx convex dev`, local) | `http://127.0.0.1:5678/webhook/lendloop-loan-events` | `http://host.docker.internal:3211` |
| Cloud dev | a public tunnel to n8n, e.g. `cloudflared tunnel --url http://localhost:5678` → `https://xyz.trycloudflare.com/webhook/lendloop-loan-events` | `https://<deployment>.convex.site` |

### 5. Run the app

```bash
npm run dev      # http://localhost:3000   (keep `npx convex dev` running too)
```

### 6. Make yourself admin

Sign in once so your user record exists, then run:

```bash
npx convex run users:setRoleByEmail '{"email":"you@example.com","role":"admin"}'
```

Roles can only be changed with the deployment's admin key (CLI or dashboard). No client-callable function can grant a role.

### Checks

```bash
npm test          # Convex tests: access rules, overlap, HMAC, HTTP endpoints, retries, idempotency
npm run typecheck
npm run lint
npm run build
```

---

## Environment variables

| Where | Variable | Purpose |
|---|---|---|
| `.env.local` (Next.js) | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL, written by `npx convex dev` |
| | `CONVEX_DEPLOYMENT` | Which deployment the CLI targets |
| | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| Convex deployment (`npx convex env set`) | `CLERK_JWT_ISSUER_DOMAIN` | Clerk issuer that Convex trusts for JWTs |
| | `N8N_LOAN_EVENTS_WEBHOOK_URL` | n8n webhook for loan events |
| | `LENDLOOP_TO_N8N_SECRET` | HMAC key Convex uses to sign webhooks **to** n8n |
| | `N8N_TO_LENDLOOP_SECRET` | HMAC key n8n uses to sign calls **to** Convex |
| n8n container (`.env.n8n`) | `LENDLOOP_TO_N8N_SECRET`, `N8N_TO_LENDLOOP_SECRET` | Same two values as above |
| | `LENDLOOP_CONVEX_SITE_URL` | Convex HTTP actions base URL |

All `.env*` files are gitignored except the two `*.example` templates. The exported workflow JSON contains **no secrets or URLs**: workflows read everything through `$env` at runtime.

---

## Architecture

```
                 ┌──────────────── Clerk (auth, JWT "convex") ────────────────┐
                 │                                                             │
  Browser ── Next.js (App Router) ── Convex React client ── Convex queries / mutations
              proxy.ts: /app/* needs sign-in                  │  (all authorization here)
                                                              │
                         mutation commits loan change + inserts webhookDeliveries row
                                                              │  scheduler.runAfter(0)
                                                              ▼
                                               notifications.deliver (action)
                                               HMAC-signed POST, retry w/ backoff
                                                              │
                                                              ▼
   ┌──────────────────────────── n8n (docker-compose) ────────────────────────────┐
   │ 1. Webhook → verify HMAC (raw body) → 202 → mock notify → signed write-back  │
   │ 2. Cron 08:00 UTC → signed GET overdue-loans → remind each → signed write-back│
   │ 3. Error Trigger → signed POST workflow_error                                 │
   └──────────────────────────────────────────────────────────────────────────────┘
                                                              │
                                                              ▼
                         Convex HTTP actions (convex/http.ts), HMAC-verified
                         GET  /n8n/overdue-loans      POST /n8n/automation-events
                                                              │
                                     automationEvents (idempotencyKey unique)
                                     → "⚙ Reminder sent 2 days ago" on the loan card
```

**Code map**

| Path | What |
|---|---|
| `convex/schema.ts` | Tables: `users`, `tools`, `loans`, `webhookDeliveries`, `automationEvents`, with indexes |
| `convex/lib/auth.ts` | `requireUser` / `requireAdmin`, the single place identity is resolved |
| `convex/tools.ts`, `convex/loans.ts`, `convex/users.ts` | Public API, with ownership and role checks in every function |
| `convex/notifications.ts` | Outbound webhooks: delivery rows, signing, retries |
| `convex/http.ts`, `convex/automation.ts` | Inbound n8n endpoints and idempotent write-back |
| `convex/lib/hmac.ts` | Signing and verification (Web Crypto, constant-time compare) |
| `convex/lendloop.test.ts` | Tests (convex-test + vitest) |
| `n8n/workflows/*.json` | Exported workflows |
| `src/app` | Pages: `/` (public), `/app`, `/app/listings`, `/app/requests`, `/app/incoming`, `/app/admin` |

**Loan states:** `pending → approved → returned`, or `pending → declined` (by the owner), or `pending → cancelled` (by the borrower, or when the listing is removed). A loan is shown as **overdue** when it is `approved` and its `endDate` is in the past.

Booking rules, enforced in the mutation:
- no past start dates;
- at most 30 days;
- no borrowing your own tool;
- one pending request per borrower per tool;
- no overlap with an approved loan.

Approving a request auto-declines the other pending requests that overlap it, and notifies those borrowers.

---

## Security decisions

**Authorization lives in Convex, not the UI.** Every public query and mutation resolves the caller from the verified Clerk JWT (`ctx.auth`) and checks ownership or role on the server. The Next.js `proxy.ts` only gates pages for UX, and the admin nav link is cosmetic. Tests cover the bypass attempts: editing someone else's listing, approving someone else's loan, a non-admin calling admin queries, and borrowing your own tool.

**Roles can't be self-assigned.** `users.store` always creates `role: "user"`. Promotion is an `internalMutation`, which can only be run by someone holding the deployment admin key.

**HMAC both ways, with a separate secret per direction.** A leak of one secret doesn't let an attacker forge traffic in the other direction.
- The signed string is `timestamp.METHOD.path.rawBody`, sent in `x-lendloop-timestamp` and `x-lendloop-signature: sha256=<hex>`.
- Binding the method and path stops a valid signature being replayed against a different endpoint.
- Timestamps more than ±5 minutes old are rejected, which limits replay.
- Comparisons are constant-time.
- n8n verifies over the **raw** request bytes (`rawBody: true`), not re-serialized JSON.
- A failed check returns a generic `401 invalid signature`, and the reason is logged server-side only.

**Input limits on the inbound endpoint:**
- 10 KB body cap;
- strict field allow-list and types;
- `kind` from a fixed enum;
- `loanId` validated with `normalizeId`.

**Secrets never in code or workflow JSON.** Convex reads secrets from deployment env vars, declared and type-checked in `convex.config.ts`. n8n reads them from container env (`$env`), with `N8N_BLOCK_ENV_ACCESS_IN_NODE=false` and only `crypto` allowed as a builtin. The n8n port is bound to `127.0.0.1`.

**Reliability:**
- *Outbound:* each event is a `webhookDeliveries` row written **in the same transaction** as the loan change, so an event can't be lost or sent for a change that rolled back. Delivery retries with exponential backoff (30s, 60s, 120s, 240s; 5 attempts). 4xx responses other than 408 and 429 are not retried, because resending a bad signature won't help. Failures end in `failed` and appear on the Admin page.
- *n8n side:* HTTP nodes use `retryOnFail` (4 tries, 3s apart), and every workflow names the error workflow, which reports to Convex.
- *Idempotent write-backs:*
  - every write-back carries an `idempotencyKey` (`notify:<deliveryId>`, `overdue:<loanId>:<YYYY-MM-DD>`, `error:<workflow>:<execution>`);
  - `recordEvent` inserts once and treats repeats as no-ops;
  - a `failed` record may be upgraded to `sent`, never the reverse;
  - Convex mutations are serializable transactions, so two concurrent retries can't both insert;
  - the overdue feed also skips loans already reminded today, so a re-run sends no second reminder.

## Data minimization

| Audience | Sees |
|---|---|
| Public (signed out) | Tool **name and category** only. No owner, description, condition or availability |
| Signed-in members | Tool details and availability, plus other users' **first name** only. No emails or full names |
| Lender / borrower | Their own loans; the other party's first name only |
| Admin | All loans, plus users' name and email (needed to moderate and assign Trusted Lender) |
| n8n (loan event) | Event id and type, tool name, dates, status, the **recipient's** first name and email, the other party's first name |
| n8n (overdue feed) | Only overdue loans: tool name, end date, days overdue, the **borrower's** first name and email |

- The tool name is copied onto the loan, so history survives a listing being deleted without joining back to it.
- The mock notifier masks emails in n8n logs (`a***@example.com`).
- n8n stores execution data; in production, set `EXECUTIONS_DATA_PRUNE=true` and `EXECUTIONS_DATA_MAX_AGE` to a short window.

---

## Production notes

- **Real notifications.** Replace the "Send notification (mock)" and "Send reminder (mock)" Code nodes with Gmail, SMTP, SES or Slack nodes using n8n credentials, so tokens stay in n8n's encrypted credential store. Add an unsubscribe and notification-preference field on `users`.
- **n8n hosting.** Run n8n with Postgres (not SQLite) and queue mode with workers if volume grows. Run task runners in external mode. Put it behind TLS with a stable public hostname, and set `N8N_ENCRYPTION_KEY` explicitly so credentials survive container rebuilds. Back up the database. Remove `N8N_SECURE_COOKIE=false`.
- **Lock down n8n.** Expose only `/webhook/*` publicly; keep the editor behind SSO or a VPN. Enable execution pruning.
- **Secret rotation.** Support two active keys per direction (verify against `current` or `previous`) so secrets can rotate without downtime. Store them in a secrets manager.
- **Clerk → Convex user sync.** Today the user row is created on first sign-in (`users.store`). In production, also handle Clerk `user.updated` and `user.deleted` webhooks (Svix-signed) so renames and deletions propagate, and so deleting an account deletes or anonymizes the user's loans.
- **Scale.**
  - Browse is capped at 200 tools and the admin views at 200 rows. Switch to Convex pagination (`usePaginatedQuery`) and add search.
  - The overdue feed takes 500 per run; paginate it, or have Convex push overdue events instead.
  - Delivery retries run on the Convex scheduler; at higher volume, consider the Convex Workpool or Action Retrier components for concurrency limits.
- **Time zones.** Dates are whole days in UTC. A real product should store each user's time zone and decide "overdue" in the borrower's local day.
- **Abuse.** Add rate limits (for example `@convex-dev/rate-limiter`) on `loans.request` and `tools.create`, plus a report-listing flow for admins.
- **Observability.** Send Convex logs (log streams) and n8n execution failures to Datadog, Sentry or a similar service. Alert on `failed` deliveries and on `workflow_error` events, not just show them on the Admin page.
- **Admin audit.** Record who removed which listing and who granted Trusted Lender (an `auditLog` table).
