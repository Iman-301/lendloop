"use client";

import { ConvexError } from "convex/values";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CATEGORY_LABELS, type Category } from "@convex/lib/constants";

export function errorMessage(e: unknown): string {
  if (e instanceof ConvexError) return typeof e.data === "string" ? e.data : "Request failed.";
  return "Something went wrong. Please try again.";
}

type Variant = "primary" | "secondary" | "danger" | "ghost";
const VARIANTS: Record<Variant, string> = {
  primary: "bg-emerald-700 text-white hover:bg-emerald-800",
  secondary: "border border-stone-300 bg-white text-stone-800 hover:bg-stone-100",
  danger: "border border-red-200 bg-white text-red-700 hover:bg-red-50",
  ghost: "text-stone-600 hover:bg-stone-100",
};

export function Button({
  variant = "primary",
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${VARIANTS[variant]} ${className}`}
    />
  );
}

const TONES = {
  green: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-red-200",
  blue: "bg-sky-50 text-sky-800 ring-sky-200",
  gray: "bg-stone-100 text-stone-600 ring-stone-200",
} as const;

export function Badge({ tone = "gray", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function CategoryBadge({ category }: { category: Category }) {
  return <Badge tone="blue">{CATEGORY_LABELS[category]}</Badge>;
}

export function TrustedBadge() {
  return <Badge tone="green">★ Trusted Lender</Badge>;
}

const STATUS_TONE = {
  pending: "amber",
  approved: "green",
  declined: "red",
  cancelled: "gray",
  returned: "gray",
} as const;

export function LoanStatusBadge({ status, overdue }: { status: keyof typeof STATUS_TONE; overdue?: boolean }) {
  if (overdue) return <Badge tone="red">Overdue</Badge>;
  const label = status === "approved" ? "On loan" : status[0].toUpperCase() + status.slice(1);
  return <Badge tone={STATUS_TONE[status]}>{label}</Badge>;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-xl border border-stone-200 bg-white p-4 shadow-sm ${className}`}>{children}</div>;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500">
      {children}
    </div>
  );
}

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-5">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-stone-500">{subtitle}</p>}
    </div>
  );
}

export function timeAgo(ms: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export function formatRange(start: string, end: string): string {
  const fmt = (d: string) =>
    new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  return start === end ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
}

const ACTIVITY_LABEL = {
  request_notification: "Notification sent",
  overdue_reminder: "Reminder sent",
  workflow_error: "Automation error",
} as const;

export function ActivityLine({
  activity,
}: {
  activity: { kind: keyof typeof ACTIVITY_LABEL; status: "sent" | "failed"; at: number }[];
}) {
  if (activity.length === 0) return null;
  const latest = activity[0];
  const label = latest.status === "failed" ? `${ACTIVITY_LABEL[latest.kind]} failed` : ACTIVITY_LABEL[latest.kind];
  return (
    <p className="mt-2 text-xs text-stone-500">
      ⚙ {label} {timeAgo(latest.at)}
    </p>
  );
}

export const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";
