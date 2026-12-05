"use client";

import { usePathname } from "next/navigation";

/** Pages that use the whole width (the owner's command center): no right rail, wider main column. */
const WIDE = ["/controle"];
const isWide = (p: string | null) => Boolean(p && WIDE.some((w) => p === w || p.startsWith(`${w}/`)));

export function MainColumn({ className, children }: { className: string; children: React.ReactNode }) {
  const wide = isWide(usePathname());
  return <main className={`${className} ${wide ? "max-w-[1100px]" : "max-w-[620px]"}`}>{children}</main>;
}

export function HideOnWide({ children }: { children: React.ReactNode }) {
  return isWide(usePathname()) ? null : <>{children}</>;
}
