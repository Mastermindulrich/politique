"use client";

import Link from "next/link";
import { haptic } from "@/lib/haptics";
import { Tabs } from "@/app/components/shell/tabs";

export type Pill = { href: string; label: string; on: boolean };

/**
 * The row of filter pills the browse pages share: cities here, institutions on the officials
 * directory, districts on Découvertes, kinds of offer on the jobs board. One copy lives beside
 * the explore page, where the pattern started, so the whole app behaves the same way: the row
 * stops on a pill instead of drifting, and every change is felt in the hand.
 *
 * With `swipe`, the content below also swipes from one pill to the next, the way the home feeds
 * do (the strip is then drawn by Tabs). Only where the page has no other tab strip: two strips
 * would both answer the same finger.
 */
export function Pills({ label, items, className = "", swipe = false }: { label: string; items: Pill[]; className?: string; swipe?: boolean }) {
  if (swipe) return <Tabs look="pills" pager preview={false} label={label} items={items} className={className} />;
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
