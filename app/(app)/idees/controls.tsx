"use client";

import Form from "next/form";
import Link from "next/link";
import { haptic } from "@/lib/haptics";

export type Commune = { id: number; name: string };

/**
 * Choosing the commune whose reports and ideas are shown. The choice is the whole gesture, so
 * the list submits itself and the OK button is gone; `next/form` brings back the new list
 * without reloading the document.
 */
export function CommuneFilter({ communes, communeId, label, kind }: { communes: Commune[]; communeId: number | null; label: string; kind?: string }) {
  return (
    <Form action="/idees" className="mt-3">
      {kind && <input type="hidden" name="type" value={kind} />}
      <label className="block">
        <span className="sr-only">{label}</span>
        <select
          name="commune"
          defaultValue={communeId ?? ""}
          onChange={(e) => {
            haptic("selection");
            e.currentTarget.form?.requestSubmit();
          }}
          className="select h-10 text-[16px] sm:text-[14px]"
        >
          <option value="" disabled>{label}</option>
          {communes.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </label>
    </Form>
  );
}

/** Everything, problems or ideas: the three tabs of the page, each change felt in the hand. */
export function FilterTabs({ label, items }: { label: string; items: { href: string; label: string; on: boolean }[] }) {
  return (
    <nav className="flex border-b border-line" aria-label={label}>
      {items.map((x) => (
        <Link
          key={x.href}
          href={x.href}
          aria-current={x.on ? "page" : undefined}
          onClick={() => haptic("selection")}
          className={`tap-row flex flex-1 items-center justify-center py-3 text-center text-[14px] font-semibold ${x.on ? "border-b-2 border-green text-ink" : "text-muted"}`}
        >
          {x.label}
        </Link>
      ))}
    </nav>
  );
}
