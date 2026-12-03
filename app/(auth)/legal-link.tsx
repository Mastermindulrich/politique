"use client";

import Link from "next/link";
import { useState } from "react";
import { Sheet } from "@/app/components/ui/sheet";
import { DocBody } from "@/app/(legal)/doc-body";
import { privacyDoc, rulesDoc } from "@/app/(legal)/docs-data";

/**
 * The rules and the privacy notice, as linked from the sign-up form. On the website that is an
 * ordinary link to the page. Inside the app a link with `target="_blank"` hands the reader to a
 * browser sheet, address bar and all, which breaks the thread of signing up: there the same text
 * rises in one of the app's own sheets instead, and a tap on the back gesture closes it.
 */
export function LegalLink({ doc, lang, children }: { doc: "rules" | "privacy"; lang: "fr" | "en"; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const data = (doc === "rules" ? rulesDoc : privacyDoc)[lang];
  const href = doc === "rules" ? "/regles" : "/confidentialite";
  const cls = "font-semibold text-green-deep hover:underline";

  return (
    <>
      <Link href={href} target="_blank" className={`${cls} [html.in-app_&]:hidden`}>{children}</Link>
      <button type="button" onClick={() => setOpen(true)} className={`${cls} hidden text-left [html.in-app_&]:inline`}>{children}</button>
      <Sheet open={open} onClose={() => setOpen(false)} label={data.title}>
        <div className="px-5 pb-6 pt-1">
          <DocBody doc={data} />
          <button type="button" onClick={() => setOpen(false)} className="btn-ghost mt-8 w-full">{lang === "fr" ? "Fermer" : "Close"}</button>
        </div>
      </Sheet>
    </>
  );
}
