"use client";
// The calls context on its own, without the calling engine (call-provider.tsx): what the rest of
// the app reads (call buttons, the tour) to know whether calls are on and to start one.
// Kept apart so that importing useCalls never pulls the engine, WebRTC and the Supabase library
// into a page's first download.
import { createContext, useContext } from "react";
import type { Peer } from "@/lib/call-actions";

export type CallsCtx = {
  enabled: boolean;
  busy: boolean;
  call: (conversationId: string, video: boolean, peer: Peer) => void;
  callGroup: (conversationId: string, video: boolean, title: string | null) => void;
};
export const CallContext = createContext<CallsCtx>({ enabled: false, busy: false, call: () => {}, callGroup: () => {} });
export const useCalls = () => useContext(CallContext);
