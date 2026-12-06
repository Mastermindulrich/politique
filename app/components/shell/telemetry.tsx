"use client";

import { useEffect } from "react";
import { startTelemetry, telemetryUser } from "@/lib/telemetry";

/** Starts error reports and page counts once the page is idle (lib/telemetry.ts). */
export function Telemetry() {
  useEffect(() => {
    const go = () => void startTelemetry();
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(go, { timeout: 4000 });
    else setTimeout(go, 2500);
  }, []);
  return null;
}

/** Tells the reports which member is signed in (internal id only). */
export function TelemetryUser({ id }: { id: string | null }) {
  useEffect(() => {
    telemetryUser(id);
  }, [id]);
  return null;
}
