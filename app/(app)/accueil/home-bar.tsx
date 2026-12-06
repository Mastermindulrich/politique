"use client";

import { useEffect, useRef } from "react";

/**
 * The home screen's top bar on phones: one slim row, the logo then the feeds. It steps out of the
 * way while the member reads down the feed and comes back as soon as they scroll up, as on X, so the
 * posts get the whole screen. The status bar area stays frosted (globals.css `.bar-away`).
 *
 * Only on phones and only on this screen. The bar is always shown at the top of the page, when the
 * feed changes, and while the guided tour is open (html.guide-open).
 */
export function HomeBar({ feed, className = "", children, ...rest }: { feed: string; className?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const phone = window.matchMedia("(max-width: 639px)");
    let last = window.scrollY;
    let travel = 0;
    let away = false;
    const set = (v: boolean) => {
      if (v === away) return;
      away = v;
      if (v) el.dataset.away = "";
      else delete el.dataset.away;
    };
    const onScroll = () => {
      const y = window.scrollY;
      const d = y - last;
      last = y;
      if (!phone.matches || y < el.offsetHeight + 8) {
        travel = 0;
        return set(false);
      }
      // A few pixels of a hand at rest are not a direction: the bar moves after a clear 12 px.
      travel = Math.sign(d) === Math.sign(travel) ? travel + d : d;
      if (travel > 12) set(true);
      else if (travel < -12) set(false);
    };
    set(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [feed]);

  return (
    <div ref={ref} className={`bar-away ${className}`} {...rest}>
      {children}
    </div>
  );
}
