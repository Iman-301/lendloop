"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_LABELS, CONDITION_LABELS, type Category } from "@convex/lib/constants";
import {
  Badge,
  Button,
  Card,
  CategoryBadge,
  EmptyState,
  errorMessage,
  formatRange,
  inputClass,
  PageTitle,
  TrustedBadge,
} from "@/components/ui";

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

function RequestForm({ toolId, onDone }: { toolId: Id<"tools">; onDone: () => void }) {
  const request = useMutation(api.loans.request);
  const [start, setStart] = useState(todayIso());
  const [end, setEnd] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await request({ toolId, startDate: start, endDate: end });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2 rounded-lg bg-stone-50 p-3">
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-stone-600">
          From
          <input type="date" required min={todayIso()} value={start} onChange={(e) => setStart(e.target.value)} className={inputClass} />
        </label>
        <label className="text-xs text-stone-600">
          Until
          <input type="date" required min={start} value={end} onChange={(e) => setEnd(e.target.value)} className={inputClass} />
        </label>
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          Send request
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function BrowsePage() {
  const [category, setCategory] = useState<Category | "">("");
  const tools = useQuery(api.tools.list, category ? { category } : {});
  const me = useQuery(api.users.me);
  const removeTool = useMutation(api.tools.remove);
  const [requesting, setRequesting] = useState<Id<"tools"> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title="Browse tools" subtitle="Everything your neighbors are lending." />
        <select
          aria-label="Filter by category"
          value={category}
          onChange={(e) => setCategory(e.target.value as Category | "")}
          className={`${inputClass} mb-5 w-auto`}
        >
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>

      {notice && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p>}

      {tools === undefined ? (
        <p className="text-sm text-stone-500">Loading…</p>
      ) : tools.length === 0 ? (
        <EmptyState>No tools in this category yet.</EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((t) => (
            <Card key={t._id} className="flex flex-col">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{t.name}</h3>
                {t.availability.status === "available" ? (
                  <Badge tone="green">Available</Badge>
                ) : t.availability.status === "on_loan" ? (
                  <Badge tone="amber">On loan</Badge>
                ) : (
                  <Badge tone="gray">Booked from {formatRange(t.availability.from, t.availability.from)}</Badge>
                )}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                <CategoryBadge category={t.category} />
                <Badge>{CONDITION_LABELS[t.condition]}</Badge>
              </div>
              {t.description && <p className="mt-2 text-sm text-stone-600">{t.description}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                Lent by {t.isMine ? "you" : t.ownerFirstName}
                {t.ownerTrusted && <TrustedBadge />}
              </div>
              {t.booked.length > 0 && (
                <p className="mt-1 text-xs text-stone-500">
                  Booked: {t.booked.map((b) => formatRange(b.startDate, b.endDate)).join(", ")}
                </p>
              )}
              <div className="mt-auto pt-3">
                {t.isMine ? (
                  <p className="text-xs text-stone-400">Your listing</p>
                ) : t.hasPendingRequest ? (
                  <Badge tone="amber">Request pending</Badge>
                ) : requesting === t._id ? (
                  <RequestForm
                    toolId={t._id}
                    onDone={() => {
                      setRequesting(null);
                      setNotice(`Request sent for ${t.name}.`);
                    }}
                  />
                ) : (
                  <Button variant="secondary" onClick={() => setRequesting(t._id)}>
                    Request to borrow
                  </Button>
                )}
                {me?.role === "admin" && !t.isMine && (
                  <Button
                    variant="danger"
                    className="ml-2"
                    onClick={async () => {
                      if (!confirm(`Remove "${t.name}" for everyone?`)) return;
                      try {
                        await removeTool({ toolId: t._id });
                      } catch (err) {
                        alert(errorMessage(err));
                      }
                    }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
