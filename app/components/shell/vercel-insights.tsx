"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";

// Vercel Web Analytics (visits, pages, countries, devices) and Speed Insights (how fast pages
// feel on real phones). Both are served from this site's own address (/_vercel/...), so the
// security policy needs no new entry, and both store no cookie.
//
// Only the page path is sent: the part after "?" or "#" can hold a sign-in code, a search or a
// conversation id, so it is cut off before anything leaves the phone.
function pathOnly<T extends { url: string }>(event: T): T {
  try {
    const u = new URL(event.url);
    return { ...event, url: u.origin + u.pathname };
  } catch {
    return event;
  }
}

export function VercelInsights() {
  return (
    <>
      <Analytics beforeSend={pathOnly} />
      <SpeedInsights beforeSend={pathOnly} />
    </>
  );
}
