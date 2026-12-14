"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanList } from "@/components/LoanList";
import { Button, errorMessage, PageTitle } from "@/components/ui";

export default function IncomingPage() {
  const loans = useQuery(api.loans.incoming);
  const approve = useMutation(api.loans.approve);
  const reject = useMutation(api.loans.reject);
  const markReturned = useMutation(api.loans.markReturned);
  const run = (p: Promise<unknown>) => p.catch((e) => alert(errorMessage(e)));

  return (
    <>
      <PageTitle title="Incoming requests" subtitle="Requests to borrow your tools." />
      <LoanList
        loans={loans}
        perspective="lender"
        empty="No requests yet. They'll show up here when a neighbor asks to borrow."
        actions={(loan) => {
          if (loan.status === "pending") {
            return (
              <>
                <Button onClick={() => run(approve({ loanId: loan._id }))}>Approve</Button>
                <Button variant="secondary" onClick={() => run(reject({ loanId: loan._id }))}>
                  Decline
                </Button>
              </>
            );
          }
          if (loan.status === "approved") {
            return (
              <Button variant="secondary" onClick={() => run(markReturned({ loanId: loan._id }))}>
                Mark returned
              </Button>
            );
          }
          return null;
        }}
      />
    </>
  );
}
