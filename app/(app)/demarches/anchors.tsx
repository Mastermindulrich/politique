"use client";

import { haptic } from "@/lib/haptics";

export type Anchor = { id: string; label: string };

/**
 * The topic pills at the top of the procedures page. A plain anchor makes the browser jump the
 * document, which inside the app looks like the screen being replaced; here the click is handled
 * on the spot, the section glides into view under the header, and the address keeps the #id so
 * the place can still be shared. `html { scroll-padding-top }` puts it below the bar.
 */
export function AnchorPills({ label, items }: { label: string; items: Anchor[] }) {
  return (
    <nav
      aria-label={label}
      className="no-scrollbar flex snap-x snap-mandatory gap-2 overflow-x-auto overscroll-x-contain scroll-px-4 border-b border-line px-4 pb-4"
    >
      {items.map((x) => (
        <a
          key={x.id}
          href={`#${x.id}`}
          className="pill flex-none snap-start whitespace-nowrap"
          onClick={(e) => {
            const el = document.getElementById(x.id);
            if (!el) return;
            e.preventDefault();
            haptic("selection");
            el.scrollIntoView({ behavior: "smooth" });
            history.replaceState(history.state, "", `#${x.id}`);
          }}
        >
          {x.label}
        </a>
      ))}
    </nav>
  );
}
