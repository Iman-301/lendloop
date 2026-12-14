"use client";

import { UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@convex/_generated/api";

const LINKS = [
  { href: "/app", label: "Browse" },
  { href: "/app/listings", label: "My listings" },
  { href: "/app/requests", label: "My requests" },
  { href: "/app/incoming", label: "Incoming requests" },
];

/** Creates the Convex user record from the Clerk identity after sign-in. */
function useStoreUser(): boolean {
  const { isAuthenticated } = useConvexAuth();
  const store = useMutation(api.users.store);
  const [stored, setStored] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    let cancelled = false;
    store().then(() => !cancelled && setStored(true));
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, store]);
  return isAuthenticated && stored;
}

export default function AppLayout({ children }: { children: ReactNode }) {
  const ready = useStoreUser();
  const me = useQuery(api.users.me, ready ? {} : "skip");
  const pathname = usePathname();
  const links = me?.role === "admin" ? [...LINKS, { href: "/app/admin", label: "Admin" }] : LINKS;

  return (
    <div className="min-h-screen">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-6 px-4 py-3">
          <Link href="/" className="font-semibold tracking-tight">
            <span className="text-emerald-700">●</span> LendLoop
          </Link>
          <nav className="flex flex-1 gap-1 overflow-x-auto text-sm">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 ${
                  pathname === l.href ? "bg-stone-100 font-medium text-stone-900" : "text-stone-600 hover:bg-stone-50"
                }`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          {me?.trustedLender && <span className="hidden text-xs text-emerald-700 sm:inline">★ Trusted</span>}
          <UserButton />
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        {ready && me ? children : <p className="text-sm text-stone-500">Loading your account…</p>}
      </main>
    </div>
  );
}
