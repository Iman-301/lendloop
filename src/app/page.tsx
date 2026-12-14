"use client";

import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import Link from "next/link";
import { api } from "@convex/_generated/api";
import { CategoryBadge, EmptyState } from "@/components/ui";

export default function Home() {
  const tools = useQuery(api.tools.listPublic);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      <header className="flex items-center justify-between">
        <span className="text-lg font-semibold tracking-tight">
          <span className="text-emerald-700">●</span> LendLoop
        </span>
        <Show when="signed-in">
          <UserButton />
        </Show>
      </header>

      <section className="py-14 text-center">
        <h1 className="text-4xl font-semibold tracking-tight sm:text-5xl">
          Borrow what you need.
          <br />
          <span className="text-emerald-700">Lend what you don&apos;t.</span>
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-stone-600">
          A tool-lending board for neighbors. List the drill you use twice a year, borrow the ladder you need once.
        </p>
        <div className="mt-8">
          <Show when="signed-out">
            <SignInButton mode="modal" forceRedirectUrl="/app" signUpForceRedirectUrl="/app">
              <button className="rounded-lg bg-emerald-700 px-5 py-2.5 font-medium text-white hover:bg-emerald-800">
                Sign in to lend or borrow
              </button>
            </SignInButton>
          </Show>
          <Show when="signed-in">
            <Link
              href="/app"
              className="inline-block rounded-lg bg-emerald-700 px-5 py-2.5 font-medium text-white hover:bg-emerald-800"
            >
              Go to your board
            </Link>
          </Show>
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">Available tools</h2>
        {tools === undefined ? (
          <p className="text-sm text-stone-500">Loading…</p>
        ) : tools.length === 0 ? (
          <EmptyState>No tools listed yet. Be the first to lend one.</EmptyState>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2">
            {tools.map((t) => (
              <li
                key={t._id}
                className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-4 py-3"
              >
                <span className="font-medium">{t.name}</span>
                <CategoryBadge category={t.category} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
