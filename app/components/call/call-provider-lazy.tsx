"use client";
// The calling engine (call-provider.tsx) is only for signed-in members, but a static import from
// the (app) layout put it, and the ~64 KB (gzip) Supabase library it needs, into the first download
// of every page of the app, also for visitors who are not signed in (people arriving from Google on
// a démarche, a pharmacy list or a commune). Loaded this way, it is still rendered on the server
// for members (its chunk is preloaded with the page), and never downloaded for visitors.
import dynamic from "next/dynamic";

export const CallProvider = dynamic(() => import("./call-provider").then((m) => m.CallProvider));
