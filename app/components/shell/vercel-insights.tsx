"use client";

import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import { insightsUrl } from "@/lib/insights-url";

// Vercel Web Analytics (visits, pages, countries, devices) and Speed Insights (how fast pages
// feel on real phones). Both are served from this site's own address (/_vercel/...), so the
// security policy needs no new entry, and both store no cookie.
//
// Only the page path is sent, without search text, codes or conversation ids: see lib/insights-url.ts.
function pathOnly<T extends { url: string }>(event: T): T | null {
  const url = insightsUrl(event.url);
  return url ? { ...event, url } : null;
}

export function VercelInsights() {
  return (
    <>
      <Analytics beforeSend={pathOnly} />
      <SpeedInsights beforeSend={pathOnly} />
    </>
  );
}
