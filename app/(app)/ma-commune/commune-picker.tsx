"use client";

import Form from "next/form";
import { communes, placeName } from "@/lib/ci-geo";
import { haptic } from "@/lib/haptics";

type Lang = "fr" | "en";

/**
 * Switches commune on the daily-service pages (alerts, on-duty pharmacies, jobs). Choosing a
 * name is the whole gesture, so the list submits itself and the OK button is gone; `next/form`
 * fetches the new list without reloading the document. It lives beside "Ma commune" because the
 * daily services are its pages; the jobs board borrows the same picker.
 */
export function CommunePicker({ action, communeId, lang, allLabel, keep }: { action: string; communeId: number | null; lang: Lang; allLabel?: string; /** Other filters of the page, sent along. */ keep?: Record<string, string> }) {
  return (
    <Form action={action}>
      {keep && Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label className="block">
        <span className="sr-only">{lang === "fr" ? "Commune" : "Commune"}</span>
        <select
          name="commune"
          defaultValue={communeId ?? ""}
          onChange={(e) => {
            haptic("selection");
            e.currentTarget.form?.requestSubmit();
          }}
          className="select h-10 text-[16px] sm:text-[14px]"
        >
          <option value="">{allLabel ?? (lang === "fr" ? "Toutes les communes" : "All communes")}</option>
          {[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => (
            <option key={c.id} value={c.id}>{placeName(c.name, lang)}</option>
          ))}
        </select>
      </label>
    </Form>
  );
}
