"use client";

import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import { LoanList } from "@/components/LoanList";
import { Button, errorMessage, PageTitle } from "@/components/ui";

export default function MyRequestsPage() {
  const loans = useQuery(api.loans.myRequests);
  const cancel = useMutation(api.loans.cancel);

  return (
    <>
      <PageTitle title="My requests" subtitle="Tools you asked to borrow." />
      <LoanList
        loans={loans}
        perspective="borrower"
        empty="You haven't requested anything yet. Find a tool on the Browse page."
        actions={(loan) =>
          loan.status === "pending" ? (
            <Button
              variant="ghost"
              onClick={() => cancel({ loanId: loan._id }).catch((e) => alert(errorMessage(e)))}
            >
              Cancel request
            </Button>
          ) : null
        }
      />
    </>
  );
}
