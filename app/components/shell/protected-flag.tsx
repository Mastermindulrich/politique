"use client";

import { createContext, useContext } from "react";

const ProtectedContext = createContext(false);

/** Whether the signed-in member protects their posts (0036), for what the composer says about who will read. */
export function ProtectedFlag({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <ProtectedContext.Provider value={on}>{children}</ProtectedContext.Provider>;
}
export const useProtected = () => useContext(ProtectedContext);
