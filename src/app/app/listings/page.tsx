"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  CONDITIONS,
  CONDITION_LABELS,
  type Category,
  type Condition,
} from "@convex/lib/constants";
import { Badge, Button, Card, CategoryBadge, EmptyState, errorMessage, inputClass, PageTitle } from "@/components/ui";

type ToolInput = { name: string; category: Category; condition: Condition; description: string };
const EMPTY: ToolInput = { name: "", category: "power_tools", condition: "good", description: "" };

function ToolForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: ToolInput;
  submitLabel: string;
  onSubmit: (v: ToolInput) => Promise<void>;
  onCancel?: () => void;
}) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof ToolInput>(k: K, v: ToolInput[K]) => setValues((s) => ({ ...s, [k]: v }));

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await onSubmit(values);
          if (!onCancel) setValues(EMPTY);
        } catch (err) {
          setError(errorMessage(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input
        required
        maxLength={80}
        placeholder="Tool name, e.g. Cordless drill"
        value={values.name}
        onChange={(e) => set("name", e.target.value)}
        className={inputClass}
      />
      <div className="grid grid-cols-2 gap-3">
        <select aria-label="Category" value={values.category} onChange={(e) => set("category", e.target.value as Category)} className={inputClass}>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
        <select aria-label="Condition" value={values.condition} onChange={(e) => set("condition", e.target.value as Condition)} className={inputClass}>
          {CONDITIONS.map((c) => (
            <option key={c} value={c}>
              {CONDITION_LABELS[c]}
            </option>
          ))}
        </select>
      </div>
      <textarea
        maxLength={500}
        rows={2}
        placeholder="Short description (optional)"
        value={values.description}
        onChange={(e) => set("description", e.target.value)}
        className={inputClass}
      />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export default function ListingsPage() {
  const tools = useQuery(api.tools.mine);
  const create = useMutation(api.tools.create);
  const update = useMutation(api.tools.update);
  const remove = useMutation(api.tools.remove);
  const [editing, setEditing] = useState<Id<"tools"> | null>(null);

  return (
    <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
      <div>
        <PageTitle title="List a tool" subtitle="Neighbors can request it for specific dates." />
        <Card>
          <ToolForm initial={EMPTY} submitLabel="Add listing" onSubmit={async (v) => void (await create(v))} />
        </Card>
      </div>
      <div>
        <PageTitle title="My listings" />
        {tools === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <EmptyState>You haven&apos;t listed anything yet.</EmptyState>
        ) : (
          <div className="space-y-3">
            {tools.map((t) => (
              <Card key={t._id}>
                {editing === t._id ? (
                  <ToolForm
                    initial={{ name: t.name, category: t.category, condition: t.condition, description: t.description }}
                    submitLabel="Save"
                    onCancel={() => setEditing(null)}
                    onSubmit={async (v) => {
                      await update({ toolId: t._id, ...v });
                      setEditing(null);
                    }}
                  />
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold">{t.name}</h3>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        <CategoryBadge category={t.category} />
                        <Badge>{CONDITION_LABELS[t.condition]}</Badge>
                        {t.availability.status === "on_loan" && <Badge tone="amber">On loan</Badge>}
                        {t.pendingRequests > 0 && (
                          <Badge tone="amber">
                            {t.pendingRequests} pending request{t.pendingRequests > 1 ? "s" : ""}
                          </Badge>
                        )}
                      </div>
                      {t.description && <p className="mt-2 text-sm text-stone-600">{t.description}</p>}
                    </div>
                    <div className="flex gap-2">
                      <Button variant="secondary" onClick={() => setEditing(t._id)}>
                        Edit
                      </Button>
                      <Button
                        variant="danger"
                        onClick={async () => {
                          if (!confirm(`Delete "${t.name}"? Pending requests will be cancelled.`)) return;
                          try {
                            await remove({ toolId: t._id });
                          } catch (err) {
                            alert(errorMessage(err));
                          }
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
