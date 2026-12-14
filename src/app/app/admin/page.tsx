"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  errorMessage,
  formatRange,
  LoanStatusBadge,
  PageTitle,
  timeAgo,
} from "@/components/ui";

function AdminPanels() {
  const loans = useQuery(api.loans.adminAll);
  const users = useQuery(api.users.adminList);
  const problems = useQuery(api.loans.adminProblems);
  const setTrusted = useMutation(api.users.setTrustedLender);

  return (
    <div className="space-y-8">
      <section>
        <h2 className="mb-3 font-semibold">Automation health</h2>
        {problems === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : problems.failedDeliveries.length === 0 && problems.workflowErrors.length === 0 ? (
          <EmptyState>No failed deliveries or workflow errors.</EmptyState>
        ) : (
          <Card className="space-y-2 text-sm">
            {problems.failedDeliveries.map((d) => (
              <p key={d._id}>
                <Badge tone="red">Webhook failed</Badge> {d.type} after {d.attempts} attempt(s): {d.lastError} ·{" "}
                {timeAgo(d.at)}
              </p>
            ))}
            {problems.workflowErrors.map((e) => (
              <p key={e._id}>
                <Badge tone="red">n8n error</Badge> {e.detail} · {timeAgo(e.at)}
              </p>
            ))}
          </Card>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">All loans</h2>
        {loans === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : loans.length === 0 ? (
          <EmptyState>No loans yet.</EmptyState>
        ) : (
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-stone-200 text-xs uppercase text-stone-500">
                <tr>
                  <th className="px-4 py-2">Tool</th>
                  <th className="px-4 py-2">Dates</th>
                  <th className="px-4 py-2">Lender → Borrower</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Webhooks</th>
                </tr>
              </thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l._id} className="border-b border-stone-100 last:border-0">
                    <td className="px-4 py-2 font-medium">{l.toolName}</td>
                    <td className="px-4 py-2">{formatRange(l.startDate, l.endDate)}</td>
                    <td className="px-4 py-2">
                      {l.ownerFirstName} → {l.borrowerFirstName}
                    </td>
                    <td className="px-4 py-2">
                      <LoanStatusBadge status={l.status} overdue={l.overdue} />
                    </td>
                    <td className="px-4 py-2 text-xs text-stone-500">
                      {l.deliveries.filter((d) => d.status === "delivered").length}/{l.deliveries.length} delivered
                      {l.deliveries.some((d) => d.status === "failed") && <span className="text-red-700"> · failures</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Lenders</h2>
        {users === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : (
          <Card className="divide-y divide-stone-100 p-0">
            {users.map((u) => (
              <div key={u._id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <div>
                  <span className="font-medium">{u.name}</span>{" "}
                  <span className="text-stone-500">{u.email}</span> {u.role === "admin" && <Badge tone="blue">Admin</Badge>}{" "}
                  {u.trustedLender && <Badge tone="green">★ Trusted Lender</Badge>}
                </div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setTrusted({ userId: u._id, trusted: !u.trustedLender }).catch((e) => alert(errorMessage(e)))
                  }
                >
                  {u.trustedLender ? "Remove Trusted" : "Mark Trusted"}
                </Button>
              </div>
            ))}
          </Card>
        )}
        <p className="mt-2 text-xs text-stone-500">To remove a listing, use the Remove button on the Browse page.</p>
      </section>
    </div>
  );
}

export default function AdminPage() {
  const me = useQuery(api.users.me);
  if (me === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (me?.role !== "admin") {
    return <EmptyState>This page is for admins.</EmptyState>;
  }
  return (
    <>
      <PageTitle title="Admin" subtitle="Moderate listings, review loans and mark Trusted Lenders." />
      <AdminPanels />
    </>
  );
}
