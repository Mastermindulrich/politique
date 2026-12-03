"use client";

import Link from "next/link";
import { haptic } from "@/lib/haptics";

/**
 * Underlined tab strip (feed, profile, official). Like X: the green bar is as wide as the
 * label, the strip scrolls sideways instead of wrapping when the labels don't fit.
 */
export function Tabs({ label, items, className = "" }: { label: string; items: { href: string; label: string; on: boolean; phoneOnly?: boolean }[]; className?: string }) {
  return (
    <nav aria-label={label} className={`no-scrollbar flex overflow-x-auto ${className}`}>
      {items.map((x) => (
        <Link key={x.href} href={x.href} replace scroll={false} onClick={() => haptic("selection")} aria-current={x.on ? "page" : undefined} className={`tap-row flex h-[52px] min-w-fit flex-1 items-stretch justify-center whitespace-nowrap px-4 text-[15px] active:scale-100 ${x.phoneOnly ? "sm:hidden" : ""}`}>
          <span className={`relative flex items-center ${x.on ? "font-bold text-ink" : "font-medium text-muted"}`}>
            {x.label}
            <span aria-hidden="true" className={`absolute inset-x-0 bottom-0 h-1 rounded-full transition-colors ${x.on ? "bg-green" : "bg-transparent"}`} />
          </span>
        </Link>
      ))}
    </nav>
  );
}

