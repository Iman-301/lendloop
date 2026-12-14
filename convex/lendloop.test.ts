/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { signRequest, verifyRequest } from "./lib/hmac";
import schema from "./schema";

const modules = import.meta.glob(["./**/*.*s", "!./**/*.test.ts"]);

const TO_N8N = "test-secret-convex-to-n8n";
const TO_LENDLOOP = "test-secret-n8n-to-convex";
const WEBHOOK = "https://n8n.example.test/webhook/lendloop-loan-events";

function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("CLERK_JWT_ISSUER_DOMAIN", "https://example.clerk.accounts.dev");
  vi.stubEnv("N8N_LOAN_EVENTS_WEBHOOK_URL", WEBHOOK);
  vi.stubEnv("LENDLOOP_TO_N8N_SECRET", TO_N8N);
  vi.stubEnv("N8N_TO_LENDLOOP_SECRET", TO_LENDLOOP);
  // No real network in tests: n8n accepts everything unless a test says otherwise.
  vi.stubGlobal("fetch", vi.fn(async () => new Response('{"accepted":true}', { status: 202 })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup() {
  const t = convexTest(schema, modules);
  const as = async (name: string, email: string) => {
    const user = t.withIdentity({ tokenIdentifier: `test|${email}`, subject: email, name, email });
    const id = await user.mutation(api.users.store, {});
    return { client: user, id };
  };
  const alice = await as("Alice Owner", "alice@example.test");
  const bob = await as("Bob Borrower", "bob@example.test");
  const carol = await as("Carol Admin", "carol@example.test");
  await t.mutation(internal.users.setRoleByEmail, { email: "carol@example.test", role: "admin" });

  const drillId = await alice.client.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V, two batteries",
  });
  return { t, alice, bob, carol, drillId };
}

async function requestDrill(s: Awaited<ReturnType<typeof setup>>, from = 1, to = 3) {
  return await s.bob.client.mutation(api.loans.request, {
    toolId: s.drillId,
    startDate: isoDay(from),
    endDate: isoDay(to),
  });
}

describe("public data", () => {
  test("public list exposes name and category only", async () => {
    const { t } = await setup();
    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["_id", "category", "name"]);
  });

  test("signed-out callers can't use member queries or mutations", async () => {
    const { t, drillId } = await setup();
    await expect(t.query(api.tools.list, {})).rejects.toThrow(/signed in/);
    await expect(
      t.mutation(api.loans.request, { toolId: drillId, startDate: isoDay(1), endDate: isoDay(2) }),
    ).rejects.toThrow(/signed in/);
  });

  test("members see only first names of other users", async () => {
    const s = await setup();
    const [drill] = await s.bob.client.query(api.tools.list, {});
    expect(drill.ownerFirstName).toBe("Alice");
    expect(JSON.stringify(drill)).not.toContain("alice@example.test");
  });
});

describe("listing ownership", () => {
  test("users can't edit or delete someone else's listing", async () => {
    const s = await setup();
    await expect(
      s.bob.client.mutation(api.tools.update, {
        toolId: s.drillId,
        name: "Mine now",
        category: "power_tools",
        condition: "good",
        description: "",
      }),
    ).rejects.toThrow(/your own listings/);
    await expect(s.bob.client.mutation(api.tools.remove, { toolId: s.drillId })).rejects.toThrow(
      /your own listings/,
    );
  });

  test("admins can remove any listing, and pending requests are cancelled", async () => {
    const s = await setup();
    const loanId = await requestDrill(s);
    await s.carol.client.mutation(api.tools.remove, { toolId: s.drillId });
    const loan = await s.t.run((ctx) => ctx.db.get("loans", loanId));
    expect(loan?.status).toBe("cancelled");
    expect(await s.t.query(api.tools.listPublic, {})).toHaveLength(0);
  });

  test("a new user can't make themselves admin", async () => {
    const s = await setup();
    const me = await s.bob.client.query(api.users.me, {});
    expect(me?.role).toBe("user");
    await expect(s.bob.client.query(api.users.adminList, {})).rejects.toThrow(/admins/);
    await expect(s.bob.client.query(api.loans.adminAll, {})).rejects.toThrow(/admins/);
    await expect(
      s.bob.client.mutation(api.users.setTrustedLender, { userId: s.bob.id, trusted: true }),
    ).rejects.toThrow(/admins/);
  });

  test("admins can mark a Trusted Lender", async () => {
    const s = await setup();
    await s.carol.client.mutation(api.users.setTrustedLender, { userId: s.alice.id, trusted: true });
    const [drill] = await s.bob.client.query(api.tools.list, {});
    expect(drill.ownerTrusted).toBe(true);
  });
});

describe("loan lifecycle", () => {
  test("you can't borrow your own tool", async () => {
    const s = await setup();
    await expect(
      s.alice.client.mutation(api.loans.request, { toolId: s.drillId, startDate: isoDay(1), endDate: isoDay(2) }),
    ).rejects.toThrow(/your own tool/);
  });

  test("bad date ranges are rejected", async () => {
    const s = await setup();
    const req = (startDate: string, endDate: string) =>
      s.bob.client.mutation(api.loans.request, { toolId: s.drillId, startDate, endDate });
    await expect(req(isoDay(-2), isoDay(1))).rejects.toThrow(/past/);
    await expect(req(isoDay(3), isoDay(1))).rejects.toThrow(/on or after/);
    await expect(req(isoDay(1), isoDay(60))).rejects.toThrow(/at most/);
    await expect(req("2026-02-30x", isoDay(1))).rejects.toThrow();
  });

  test("only the owner can approve, and only the borrower can cancel", async () => {
    const s = await setup();
    const loanId = await requestDrill(s);
    await expect(s.bob.client.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(s.carol.client.mutation(api.loans.approve, { loanId })).rejects.toThrow(/owner/);
    await expect(s.alice.client.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/your own requests/);
    await s.alice.client.mutation(api.loans.approve, { loanId });
    await expect(s.alice.client.mutation(api.loans.approve, { loanId })).rejects.toThrow(/approved/);
  });

  test("overlapping requests are blocked once a loan is approved", async () => {
    const s = await setup();
    const dave = await s.t.withIdentity({ tokenIdentifier: "test|dave", name: "Dave", email: "dave@example.test" });
    await dave.mutation(api.users.store, {});

    const bobLoan = await requestDrill(s, 1, 3);
    const daveLoan = await dave.mutation(api.loans.request, {
      toolId: s.drillId,
      startDate: isoDay(2),
      endDate: isoDay(4),
    });
    await s.alice.client.mutation(api.loans.approve, { loanId: bobLoan });

    // The overlapping pending request was auto-declined...
    expect((await s.t.run((ctx) => ctx.db.get("loans", daveLoan)))?.status).toBe("declined");
    // ...and new overlapping requests are refused.
    await expect(
      dave.mutation(api.loans.request, { toolId: s.drillId, startDate: isoDay(3), endDate: isoDay(5) }),
    ).rejects.toThrow(/already booked/);
    // Non-overlapping dates are fine.
    await dave.mutation(api.loans.request, { toolId: s.drillId, startDate: isoDay(4), endDate: isoDay(5) });
  });

  test("an approved loan blocks owner deletion until it's returned", async () => {
    const s = await setup();
    const loanId = await requestDrill(s);
    await s.alice.client.mutation(api.loans.approve, { loanId });
    await expect(s.alice.client.mutation(api.tools.remove, { toolId: s.drillId })).rejects.toThrow(/returned/);
    await s.alice.client.mutation(api.loans.markReturned, { loanId });
    await s.alice.client.mutation(api.tools.remove, { toolId: s.drillId });
  });

  test("users see only their own loans", async () => {
    const s = await setup();
    await requestDrill(s);
    expect(await s.bob.client.query(api.loans.myRequests, {})).toHaveLength(1);
    expect(await s.alice.client.query(api.loans.incoming, {})).toHaveLength(1);
    expect(await s.carol.client.query(api.loans.myRequests, {})).toHaveLength(0);
    expect(await s.carol.client.query(api.loans.incoming, {})).toHaveLength(0);
    expect(await s.carol.client.query(api.loans.adminAll, {})).toHaveLength(1);
  });
});

describe("webhook delivery to n8n", () => {
  test("each status change sends a signed, minimal payload", async () => {
    const s = await setup();
    const loanId = await requestDrill(s);
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);

    const fetchMock = vi.mocked(fetch);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(WEBHOOK);
    const headers = init.headers as Record<string, string>;
    const body = init.body as string;

    const verified = await verifyRequest({
      secret: TO_N8N,
      method: "POST",
      path: "/webhook/lendloop-loan-events",
      body,
      timestamp: headers["x-lendloop-timestamp"],
      signature: headers["x-lendloop-signature"],
    });
    expect(verified).toEqual({ ok: true });

    const payload = JSON.parse(body);
    expect(payload.type).toBe("loan.requested");
    expect(payload.loan.id).toBe(loanId);
    expect(payload.recipient).toEqual({ firstName: "Alice", email: "alice@example.test" });
    expect(payload.otherPartyFirstName).toBe("Bob");
    expect(body).not.toContain("bob@example.test"); // the other party's email never leaves Convex

    const deliveries = await s.t.run((ctx) => ctx.db.query("webhookDeliveries").collect());
    expect(deliveries.map((d) => d.status)).toEqual(["delivered"]);
  });

  test("5xx responses are retried with backoff, then marked failed", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response("down", { status: 503 }));
    const s = await setup();
    await requestDrill(s);
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(fetch).toHaveBeenCalledTimes(5);
    const [delivery] = await s.t.run((ctx) => ctx.db.query("webhookDeliveries").collect());
    expect(delivery.status).toBe("failed");
    expect(delivery.attempts).toBe(5);
    const problems = await s.carol.client.query(api.loans.adminProblems, {});
    expect(problems.failedDeliveries).toHaveLength(1);
  });

  test("a 401 from n8n is not retried", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response("no", { status: 401 }));
    const s = await setup();
    await requestDrill(s);
    await s.t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("HMAC", () => {
  const base = { secret: "s3cret", method: "POST", path: "/n8n/automation-events", body: '{"a":1}' };

  test("accepts a valid signature", async () => {
    const h = await signRequest(base);
    const r = await verifyRequest({ ...base, timestamp: h["x-lendloop-timestamp"], signature: h["x-lendloop-signature"] });
    expect(r.ok).toBe(true);
  });

  test("rejects a tampered body, wrong path, wrong secret, or missing headers", async () => {
    const h = await signRequest(base);
    const ts = h["x-lendloop-timestamp"];
    const sig = h["x-lendloop-signature"];
    expect((await verifyRequest({ ...base, body: '{"a":2}', timestamp: ts, signature: sig })).ok).toBe(false);
    expect((await verifyRequest({ ...base, path: "/other", timestamp: ts, signature: sig })).ok).toBe(false);
    expect((await verifyRequest({ ...base, secret: "nope", timestamp: ts, signature: sig })).ok).toBe(false);
    expect((await verifyRequest({ ...base, timestamp: null, signature: null })).ok).toBe(false);
  });

  test("rejects stale timestamps (replay protection)", async () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const h = await signRequest({ ...base, now: tenMinutesAgo });
    const r = await verifyRequest({ ...base, timestamp: h["x-lendloop-timestamp"], signature: h["x-lendloop-signature"] });
    expect(r.ok).toBe(false);
  });
});

describe("n8n HTTP endpoints", () => {
  async function signedPost(t: ReturnType<typeof convexTest>, body: unknown, secret = TO_LENDLOOP) {
    const raw = JSON.stringify(body);
    const headers = await signRequest({ secret, method: "POST", path: "/n8n/automation-events", body: raw });
    return t.fetch("/n8n/automation-events", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: raw,
    });
  }

  test("unsigned or wrongly signed requests get 401", async () => {
    const { t } = await setup();
    expect((await t.fetch("/n8n/overdue-loans", { method: "GET" })).status).toBe(401);
    const res = await signedPost(t, { idempotencyKey: "abc", kind: "workflow_error", status: "failed" }, "wrong");
    expect(res.status).toBe(401);
    expect(await t.run((ctx) => ctx.db.query("automationEvents").collect())).toHaveLength(0);
  });

  test("write-backs are idempotent", async () => {
    const s = await setup();
    const loanId = await requestDrill(s);
    const event = { idempotencyKey: `notify:${loanId}`, loanId, kind: "request_notification", status: "sent" };

    const first = await signedPost(s.t, event);
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ ok: true, duplicate: false });
    const second = await signedPost(s.t, event);
    expect(await second.json()).toMatchObject({ ok: true, duplicate: true });

    const events = await s.t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);
    // Shows up as activity on the loan.
    const [loan] = await s.bob.client.query(api.loans.myRequests, {});
    expect(loan.activity[0]).toMatchObject({ kind: "request_notification", status: "sent" });
  });

  test("invalid fields and unknown loans are rejected", async () => {
    const { t } = await setup();
    expect((await signedPost(t, { idempotencyKey: "abc", kind: "hack", status: "sent" })).status).toBe(400);
    expect(
      (await signedPost(t, { idempotencyKey: "abc", loanId: "nope", kind: "overdue_reminder", status: "sent" })).status,
    ).toBe(404);
  });

  test("overdue feed lists each overdue loan once per day", async () => {
    const s = await setup();
    // An approved loan that ended two days ago (inserted directly: the API refuses past dates).
    const loanId: Id<"loans"> = await s.t.run((ctx) =>
      ctx.db.insert("loans", {
        toolId: s.drillId,
        toolName: "Cordless drill",
        ownerId: s.alice.id,
        borrowerId: s.bob.id,
        startDate: isoDay(-5),
        endDate: isoDay(-2),
        status: "approved",
      }),
    );
    const get = async () => {
      const headers = await signRequest({ secret: TO_LENDLOOP, method: "GET", path: "/n8n/overdue-loans", body: "" });
      const res = await s.t.fetch("/n8n/overdue-loans", { method: "GET", headers });
      expect(res.status).toBe(200);
      return (await res.json()) as { date: string; loans: { loanId: string; reminderKey: string; daysOverdue: number; borrower: object }[] };
    };

    const feed = await get();
    expect(feed.loans).toHaveLength(1);
    expect(feed.loans[0]).toMatchObject({ loanId, daysOverdue: 2, borrower: { firstName: "Bob", email: "bob@example.test" } });

    await signedPost(s.t, {
      idempotencyKey: feed.loans[0].reminderKey,
      loanId,
      kind: "overdue_reminder",
      status: "sent",
    });
    expect((await get()).loans).toHaveLength(0); // already reminded today
  });
});
