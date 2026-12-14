"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";
import type { api } from "@convex/_generated/api";
import { ActivityLine, Card, EmptyState, formatRange, LoanStatusBadge, TrustedBadge } from "@/components/ui";

export type LoanItem = FunctionReturnType<typeof api.loans.myRequests>[number];

export function LoanList({
  loans,
  empty,
  perspective,
  actions,
}: {
  loans: LoanItem[] | undefined;
  empty: string;
  perspective: "borrower" | "lender";
  actions: (loan: LoanItem) => ReactNode;
}) {
  if (loans === undefined) return <p className="text-sm text-stone-500">Loading…</p>;
  if (loans.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="space-y-3">
      {loans.map((loan) => (
        <Card key={loan._id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold">{loan.toolName}</h3>
                <LoanStatusBadge status={loan.status} overdue={loan.overdue} />
              </div>
              <p className="mt-1 text-sm text-stone-600">
                {formatRange(loan.startDate, loan.endDate)} ·{" "}
                {perspective === "borrower" ? (
                  <>
                    from {loan.ownerFirstName} {loan.ownerTrusted && <TrustedBadge />}
                  </>
                ) : (
                  <>requested by {loan.borrowerFirstName}</>
                )}
              </p>
              <ActivityLine activity={loan.activity} />
            </div>
            <div className="flex gap-2">{actions(loan)}</div>
          </div>
        </Card>
      ))}
    </div>
  );
}
