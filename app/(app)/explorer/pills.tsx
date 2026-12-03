"use client";

import Link from "next/link";
import { haptic } from "@/lib/haptics";

export type Pill = { href: string; label: string; on: boolean };

/**
 * The row of filter pills the browse pages share: cities here, institutions on the officials
 * directory, districts on Découvertes, kinds of offer on the jobs board. One copy lives beside
 * the explore page, where the pattern started, so the whole app behaves the same way: the row
 * stops on a pill instead of drifting, and every change is felt in the hand.
 */
export function Pills({ label, items, className = "" }: { label: string; items: Pill[]; className?: string }) {
  return (
    <nav
      aria-label={label}
      className={`no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-px-4 ${className}`}
    >
      {items.map((x) => (
        <Link
          key={x.href}
          href={x.href}
          aria-current={x.on ? "page" : undefined}
          onClick={() => haptic("selection")}
          className={`snap-start ${x.on ? "pill-on" : "pill"}`}
        >
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
