"use client";

import { useRouter } from "next/navigation";

/** In the apps there is no browser toolbar, so the rules and privacy pages get their own way back. */
export function BackButton({ label }: { label: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      aria-label={label}
      onClick={() => (window.history.length > 1 ? router.back() : router.push("/accueil"))}
      className="icon-btn -ml-2 mr-1 hidden text-ink [html.in-app_&]:inline-flex"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5" /><path d="m11 18-6-6 6-6" /></svg>
    </button>
  );
}
