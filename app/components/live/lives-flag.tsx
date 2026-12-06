"use client";

import { createContext, useContext } from "react";

const LivesContext = createContext(false);

/** Whether this member can go live right now (lives connected and not paused), for buttons anywhere in the app. */
export function LivesFlag({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <LivesContext.Provider value={on}>{children}</LivesContext.Provider>;
}
export const useLivesOn = () => useContext(LivesContext);
